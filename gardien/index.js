#!/usr/bin/env node
/* Atrium — le gardien des services (atrium-gardien.service).
   Un bloc par service dans gardien/blocs/ (contrat : gardien/modeles.js), plus les services déclarés dans la config. Le gardien, en boucle :
     1. vérifie chaque bloc à son rythme (plus souvent quand il est en panne) ;
     2. panne confirmée (2 vérifications de suite, ou tout de suite si elle demande une connexion) → ouvre un incident ;
     3. répare dans l'ordre : les réparations du bloc (redémarrer, relancer…), une à une, en revérifiant après chacune ;
        connexion perdue → reconnexion automatique avec les secrets du coffre (lib/secrets.js), entre 8 h et 22 h ;
     4. ne prévient que s'il a besoin de toi (code à taper, validation dans une app, réparation impossible).
   Il respecte les dépendances (pas de « réparation » d'un service en ligne quand Internet est coupé) et les arrêts voulus (nuit).
   État lisible par Atrium : data/gardien.json (sans aucun secret). Commandes : HTTP 127.0.0.1:4321, jeton
   ~/.config/atrium/gardien.token (Atrium seul le lit) — Atrium relaie l'écran Serveur et les réponses. */
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const o = require('./outils');
const store = require('../lib/store');
const notif = require('../lib/notif');
const secrets = require('../lib/secrets');

const PORT = +(process.env.BB_GARDIEN_PORT || 4321);
const JETON_F = path.join(o.HOME, '.config', 'atrium', 'gardien.token');
const ORDRE = ['reseau', 'docker', 'tailscale', 'atrium', 'disques', 'maj', 'reveilpc'];
const TOUR = 15000, DELAI_VERIF = 90000, ATTENTE_REPONSE = 30 * 60000, MAX_INCIDENTS = 80;
/* --essai : vérifie et dit ce qu'il ferait, sans rien réparer ni notifier ; --une-fois : un seul tour puis bilan */
const ESSAI = process.argv.includes('--essai'), UNE_FOIS = process.argv.includes('--une-fois');
const essai = (b, quoi) => { console.log(`[${b.id}] (essai) ferait : ${quoi}`); };

/* ---------- blocs ---------- */
const BLOCS = fs.readdirSync(path.join(__dirname, 'blocs')).filter(f => f.endsWith('.js')).map(f => {
  try { return require('./blocs/' + f); } catch (e) { console.error(`bloc ${f} illisible : ${e.message}`); return null; }
}).concat(require('./declares')()).filter(b => b && b.id && b.verifier).sort((a, b) => (ORDRE.indexOf(a.id) + 1 || 99) - (ORDRE.indexOf(b.id) + 1 || 99));
const parId = Object.fromEntries(BLOCS.map(b => [b.id, b]));

/* ---------- état ---------- */
const ancien = store.read('gardien') || {};
const S = {};   // par bloc : { res, verifieLe, prochainLe, echecs, occupe, incident, demande, info }
for (const b of BLOCS) S[b.id] = { res: null, verifieLe: 0, prochainLe: 0, echecs: 0, occupe: null, incident: null, demande: null, info: null };
let incidents = Array.isArray(ancien.incidents) ? ancien.incidents : [];
for (const i of incidents) if (!i.finLe && S[i.service]) { S[i.service].incident = i; i.essais ||= []; }   // incidents ouverts avant un redémarrage

const maintenant = () => new Date().toISOString();
const hhmm = () => new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const dans = ([debut, fin]) => { const h = hhmm(); return debut <= fin ? h >= debut && h < fin : h >= debut || h < fin; };
const enPause = b => b.pause && dans([b.pause.debut, b.pause.fin]);
const nid = () => Date.now().toString(36) + crypto.randomBytes(2).toString('hex');

function lienAtrium() {
  try { const m = store.read('serveur').mesure; const u = m?.services?.find(s => s.id === 'atrium')?.lien?.url; if (u) return u.replace(/\/?$/, '/') + '#/reglages'; } catch {}
  return null;
}
async function prevenir(b, titre, texte, { priorite = 4, type = 'panne' } = {}) {
  if (ESSAI) return essai(b, `notifier « ${titre} — ${texte} »`);
  const lien = lienAtrium();
  return notif.envoyer({ type, vars: { service: b.nom, detail: texte }, titre, texte, priorite, ...(lien ? { lien } : {}) });
}

/* ---------- écriture de l'état (data/gardien.json) ---------- */
let ecrireMinuteur = null;
function publier() {
  clearTimeout(ecrireMinuteur);
  ecrireMinuteur = setTimeout(() => {
    const services = BLOCS.map(b => {
      const s = S[b.id], r = s.res || { voyant: 'inconnu', etat: 'pas encore vérifié', detail: '' };
      const inc = s.incident;
      return {
        id: b.id, nom: b.nom, role: b.role, categorie: b.categorie || 'systeme', gere: true,
        voyant: r.voyant, etat: r.etat, detail: r.detail || '', depuis: r.depuis || null, quand: r.quand || null, sous: r.sous || [], lien: r.lien || null,
        verifieLe: s.verifieLe ? new Date(s.verifieLe).toISOString() : null, attend: r.attend || null, pause: !!r.pause,
        panne: r.panne ? { code: r.panne.code, texte: r.panne.texte, besoin: r.panne.besoin || null } : null,
        enCours: s.occupe, info: s.info,
        demande: s.demande ? { id: s.demande.id, question: s.demande.question, type: s.demande.type, lien: s.demande.lien || null, lienTexte: s.demande.lienTexte || null, le: s.demande.le } : null,
        incident: inc ? { id: inc.id, debut: inc.debut, actions: inc.actions.slice(-8), issue: inc.issue || null } : null,
        reparations: (b.reparations || []).map(x => x.nom), connexion: b.connexion?.nom || null,
        secrets: (b.secrets || []).map(x => x.nom),
      };
    });
    const sec = secrets.etat();
    const coffre = BLOCS.flatMap(b => (b.secrets || []).map(x => ({ nom: x.nom, libelle: x.libelle, aide: x.aide || '', service: b.nom, renseigneLe: sec[x.nom]?.le || null, utiliseLe: sec[x.nom]?.utiliseLe || null })));
    if (ESSAI) return;   // un essai ne touche pas à l'état réel (sinon « déjà prévenu » resterait collé)
    try { store.write('gardien', { majLe: maintenant(), pid: process.pid, services, incidents: incidents.slice(-MAX_INCIDENTS), coffre }); }
    catch (e) { console.error('gardien : écriture impossible :', e.message); }
  }, 300);
}

/* ---------- incidents ---------- */
function ouvrir(b, panne) {
  const i = { id: nid(), service: b.id, nom: b.nom, debut: maintenant(), panne: { code: panne.code, texte: panne.texte, besoin: panne.besoin || null }, actions: [], essais: [], notifie: false, issue: null, finLe: null };
  incidents.push(i); incidents = incidents.slice(-MAX_INCIDENTS);
  S[b.id].incident = i;
  console.log(`[${b.id}] panne : ${panne.texte}`);
  return i;
}
function action(i, nom, ok, detail) { i.actions.push({ le: maintenant(), nom, ok, detail: String(detail || '').slice(0, 300) }); console.log(`[${i.service}] ${nom} → ${ok ? 'OK' : 'échec'} ${detail || ''}`); }
async function fermer(b, i, r) {
  i.finLe = maintenant(); i.issue = i.actions.length ? 'réparé' : 'revenu seul';
  S[b.id].incident = null;
  console.log(`[${b.id}] rétabli (${i.issue})`);
  if (i.notifie) await prevenir(b, 'Rétabli : ' + b.nom, `${r.etat}${i.actions.length ? ' · ' + i.actions[i.actions.length - 1].nom.toLowerCase() : ''}`, { priorite: 2, type: 'retabli' });
}

/* ---------- questions (connexions) ---------- */
function demander(b, muet) {   // muet : demandé depuis l'écran, la personne est devant
  return (question, opts = {}) => new Promise((res, rej) => {
    const d = { id: nid(), question, type: opts.type || 'texte', lien: opts.lien, lienTexte: opts.lienTexte, le: maintenant(), res, rej };
    d.minuteur = setTimeout(() => { if (S[b.id].demande === d) { S[b.id].demande = null; publier(); } rej(new Error('pas de réponse en 30 min')); }, ATTENTE_REPONSE);
    S[b.id].demande = d; publier();
    if (!muet) prevenir(b, 'Atrium a besoin de toi : ' + b.nom, question.split('.')[0] + '. Réponds dans Atrium (Réglages › Serveur).');
  });
}
const signaler = b => async texte => { S[b.id].info = texte; publier(); await prevenir(b, b.nom + ' : à confirmer', texte); };

/* ---------- vérification ---------- */
async function verifier(b) {
  let r;
  try { r = await Promise.race([b.verifier(o), o.attendre(DELAI_VERIF).then(() => ({ voyant: 'inconnu', etat: 'vérification trop lente', detail: '' }))]); }
  catch (e) { r = { voyant: 'inconnu', etat: 'vérification en erreur', detail: o.nettoyer(e.message, 200) }; }
  r = r || { voyant: 'inconnu', etat: 'inconnu' };
  const s = S[b.id];
  s.verifieLe = Date.now();
  if (r.voyant === 'off' && enPause(b)) r = Object.assign(r, { voyant: 'inconnu', etat: 'arrêt de nuit', pause: true, panne: null });
  const dep = (b.depend || []).map(id => parId[id]).find(d => d && S[d.id].res?.voyant === 'off' && !S[d.id].res?.pause);
  if (r.voyant === 'off' && dep) r.attend = dep.nom;
  s.res = r;
  s.prochainLe = Date.now() + (r.voyant === 'off' ? Math.min(b.periode || 60000, 60000) : b.periode || 60000);
  return r;
}

/* ---------- réparation ---------- */
async function soigner(b) {
  const s = S[b.id], r = s.res;
  if (!r || r.voyant !== 'off' || !r.panne) {
    s.echecs = 0;
    if (s.incident && r?.voyant === 'on') await fermer(b, s.incident, r);
    return;
  }
  if (r.attend) return;   // la cause est ailleurs : on attend que le bloc dont il dépend revienne
  s.echecs++;
  const p = r.panne;
  if (!s.incident) { if (s.echecs < 2 && !p.besoin) return; ouvrir(b, p); }
  const i = s.incident;
  i.panne = { code: p.code, texte: p.texte, besoin: p.besoin || null };

  if (p.besoin === 'humain') {
    if (!i.notifie) { i.notifie = true; i.issue = 'besoin de toi'; await prevenir(b, 'Panne : ' + b.nom, p.texte); }
    return;
  }
  if (p.besoin === 'connexion') return reconnecter(b, i, false);

  const suivante = (b.reparations || []).find(x => !i.essais.includes(x.id) && (!x.quand || x.quand(p)));
  if (suivante) {
    if (suivante.heures && !dans(suivante.heures)) { s.info = `${suivante.nom.toLowerCase()} à partir de ${suivante.heures[0]}`; return; }
    if (ESSAI) return essai(b, suivante.nom);
    i.essais.push(suivante.id);
    s.occupe = suivante.nom; publier();
    let x; try { x = await suivante.faire(o, p); } catch (e) { x = { ok: false, detail: e.message }; }
    action(i, suivante.nom, !!x?.ok, x?.detail);
    s.occupe = null; s.info = null;
    s.prochainLe = Date.now() + (suivante.attente || 15000);
    return publier();
  }
  if (!i.notifie) {
    i.notifie = true; i.issue = 'besoin de toi';
    const faits = i.actions.map(a => a.nom.toLowerCase()).join(', ');
    await prevenir(b, 'Panne : ' + b.nom, `${p.texte}${faits ? '. Déjà essayé : ' + faits : ''}. Réparation automatique impossible.`);
  }
}

async function reconnecter(b, i, force) {
  const s = S[b.id], c = b.connexion;
  if (!c) { if (!i.notifie) { i.notifie = true; i.issue = 'besoin de toi'; await prevenir(b, 'Panne : ' + b.nom, i.panne.texte); } return; }
  const dernier = i.connexionLe || i.actions.filter(a => a.nom === c.nom).pop()?.le;   // gardé dans l'incident : survit à un redémarrage
  if (!force && dernier && Date.now() - Date.parse(dernier) < 6 * 3600000) return;   // une tentative automatique toutes les 6 h au plus
  if (!force && c.heures && !dans(c.heures)) { s.info = `reconnexion automatique à partir de ${c.heures[0]}`; return publier(); }
  for (const x of b.secrets || []) if (!secrets.etat()[x.nom]) {
    s.info = `${x.libelle} absent du coffre`;
    if (!i.notifie) { i.notifie = true; i.issue = 'besoin de toi'; await prevenir(b, b.nom + ' : mot de passe manquant', `${i.panne.texte}. Ajoute « ${x.libelle} » dans Réglages › Coffre : le gardien se reconnectera seul.`); }
    return publier();
  }
  if (ESSAI) return essai(b, c.nom);
  i.connexionLe = maintenant();
  s.occupe = c.nom; s.info = null; publier();
  let x; try { x = await c.lancer(o, demander(b, force), signaler(b)); } catch (e) { x = { ok: false, detail: e.message }; }
  if (s.demande) { clearTimeout(s.demande.minuteur); s.demande = null; }
  action(i, c.nom, !!x?.ok, x?.detail);
  s.occupe = null; s.info = x?.ok ? null : x?.detail || null;
  if (!x?.ok && !i.notifie) { i.notifie = true; i.issue = 'besoin de toi'; await prevenir(b, b.nom + ' : reconnexion impossible', x?.detail || 'échec'); }
  s.prochainLe = Date.now() + 5000;
  publier();
}

/* ---------- boucle ---------- */
const profondeur = (b, vus = new Set()) => vus.has(b.id) ? 0 : (vus.add(b.id), Math.max(0, ...(b.depend || []).map(id => parId[id] ? 1 + profondeur(parId[id], vus) : 0)));
async function tour() {
  const dus = BLOCS.filter(b => !S[b.id].occupe && Date.now() >= S[b.id].prochainLe);
  // par étages de dépendance (Internet et Docker, puis ce qui en dépend…) ; chaque étage en parallèle
  const etages = [];
  for (const b of dus) (etages[profondeur(b)] ||= []).push(b);
  for (const groupe of etages.filter(Boolean)) {
    await Promise.all(groupe.map(async b => {
      await verifier(b);
      soigner(b).catch(e => console.error(`[${b.id}] ${e.message}`)).finally(publier);
    }));
  }
  publier();
}

/* ---------- commandes (Atrium, 127.0.0.1 seulement, avec jeton) ---------- */
function jeton() {
  try { const t = fs.readFileSync(JETON_F, 'utf8').trim(); if (t.length >= 32) return t; } catch {}
  const t = crypto.randomBytes(24).toString('hex');
  fs.mkdirSync(path.dirname(JETON_F), { recursive: true, mode: 0o700 });
  fs.writeFileSync(JETON_F, t, { mode: 0o600 });
  return t;
}
const JETON = jeton();
function corps(req) { return new Promise((res, rej) => { let d = ''; req.on('data', x => { d += x; if (d.length > 1e5) req.destroy(); }); req.on('end', () => { try { res(d ? JSON.parse(d) : {}); } catch (e) { rej(e); } }); }); }
const repondre = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };

if (UNE_FOIS) {
  (async () => {
    for (const b of BLOCS) S[b.id].echecs = 1;   // un seul tour : la panne compte comme confirmée
    await tour(); await o.attendre(1500);
    for (const b of BLOCS) { const r = S[b.id].res || {}; console.log(`${r.voyant === 'on' ? '●' : r.voyant === 'off' ? '✕' : '○'} ${b.nom.padEnd(22)} ${r.etat || ''}${r.attend ? ' (attend ' + r.attend + ')' : ''}${r.panne ? ' — ' + r.panne.texte : r.detail ? ' — ' + r.detail : ''}`); }
    process.exit(0);
  })();
} else http.createServer(async (req, res) => {
  try {
    const t = String(req.headers.authorization || '').replace(/^Bearer /, '');
    if (t.length !== JETON.length || !crypto.timingSafeEqual(Buffer.from(t), Buffer.from(JETON))) return repondre(res, 401, { error: 'jeton' });
    if (req.method === 'GET' && req.url === '/etat') return repondre(res, 200, { ok: true, pid: process.pid, blocs: BLOCS.length });
    if (req.method !== 'POST') return repondre(res, 404, { error: 'inconnu' });
    const q = await corps(req), b = parId[q.id];
    if (!b) return repondre(res, 404, { error: 'service inconnu' });
    const s = S[b.id];
    if (req.url === '/verifier') { if (!s.occupe) { await verifier(b); await soigner(b); publier(); } return repondre(res, 200, { ok: true }); }
    if (req.url === '/reparer') {
      if (s.occupe) return repondre(res, 409, { error: 'déjà en cours : ' + s.occupe });
      await verifier(b);
      if (s.res.voyant !== 'off') { publier(); return repondre(res, 200, { ok: true, detail: 'le service fonctionne' }); }
      if (s.incident) { s.incident.essais = []; s.incident.notifie = false; }   // relance demandée : on repart du début de l'échelle
      s.echecs = 1; soigner(b).finally(publier);
      return repondre(res, 200, { ok: true });
    }
    if (req.url === '/reconnecter') {
      if (!b.connexion) return repondre(res, 400, { error: 'pas de reconnexion pour ce service' });
      if (s.occupe) return repondre(res, 409, { error: 'déjà en cours : ' + s.occupe });
      const i = s.incident || ouvrir(b, { code: 'manuel', texte: 'reconnexion demandée', besoin: 'connexion' });
      reconnecter(b, i, true).finally(publier);
      return repondre(res, 200, { ok: true });
    }
    if (req.url === '/reponse') {
      const d = s.demande;
      if (!d || (q.demande && q.demande !== d.id)) return repondre(res, 409, { error: 'plus de question en attente' });
      clearTimeout(d.minuteur); s.demande = null; publier();
      if (q.annuler) d.rej(new Error('annulé')); else d.res(String(q.valeur ?? ''));
      return repondre(res, 200, { ok: true });
    }
    return repondre(res, 404, { error: 'inconnu' });
  } catch (e) { repondre(res, 500, { error: e.message }); }
}).listen(PORT, '127.0.0.1', () => console.log(`gardien : ${BLOCS.length} blocs, commandes sur 127.0.0.1:${PORT}`));

if (!UNE_FOIS) {
  publier();
  setTimeout(tour, 3000);
  setInterval(() => tour().catch(e => console.error('tour :', e.message)), TOUR);
}
process.on('SIGTERM', () => { publier(); setTimeout(() => process.exit(0), 500); });
