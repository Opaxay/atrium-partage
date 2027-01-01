/* Atrium — notifications sur le téléphone via ntfy (appli ntfy, abonnement au sujet secret).
   Réglage du serveur ntfy hors du dépôt : ~/.config/atrium/ntfy.json { "serveur": "https://ntfy.sh", "sujet": "<sujet secret>" }.
   Sans ce fichier : aucune notification, rien ne casse.

   Chaque notification a un TYPE (catalogue TYPES ci-dessous). Chaque type se règle dans Réglages › Notifications
   (data/notifs.json) : activée ou non, emoji, modèle de titre et de texte avec des {variables}, priorité, moment d'envoi :
     direct  → tout de suite, même la nuit
     calme   → tout de suite, sauf pendant les heures calmes : gardée et envoyée à leur fin
     resume  → gardée et regroupée dans le résumé, aux heures choisies
   Les notifications gardées attendent dans data/.notif-file.json ; le serveur Atrium les vide chaque minute (start).
   Les 80 dernières (envoyées, gardées, coupées, en échec) sont dans data/.notif-journal.json, affichées dans l'écran.

   Utilisable hors du serveur (agent mail, scripts banque via node -e) : envoyer() lit le réglage à chaque appel.
   Une erreur réseau est seulement journalisée : une notification ratée ne bloque jamais le reste d'Atrium.
   Confidentialité : avec un serveur ntfy public, le texte y passe en clair ; un sujet long et secret, ou ton propre serveur ntfy, l'évite. */
const fs = require('fs'), path = require('path'), os = require('os');

const FICHIER = path.join(process.env.ATRIUM_CLES || path.join(os.homedir(), '.config', 'atrium'), 'ntfy.json');
const DATA = process.env.BB_DATA || path.join(os.homedir(), 'Atrium', 'data');
const CONF = path.join(DATA, 'notifs.json');
const FILE = path.join(DATA, '.notif-file.json');
const JOURNAL = path.join(DATA, '.notif-journal.json');
const ETAT = path.join(DATA, '.notif-etat.json');

/* catalogue : réglage par défaut = comportement d'avant l'écran (titres identiques, envoi direct) */
const TYPES = {
  colis:        { groupe: 'Colis', nom: 'Nouvelle étape d\'un colis', titre: 'Colis : {nom}', texte: '{statut}', priorite: 3,
                  vars: { nom: 'Casque audio', statut: 'En cours de livraison' } },
  colis_livre:  { groupe: 'Colis', nom: 'Colis livré', titre: 'Colis livré : {nom}', texte: 'Livré {quand}', priorite: 4,
                  vars: { nom: 'Casque audio', quand: 'le 16/12' } },
  colis_mail:   { groupe: 'Colis', nom: 'Info de livraison trouvée dans un mail', titre: 'Colis : {nom}', texte: '{info}', priorite: 3,
                  vars: { nom: 'Casque audio', info: 'Livraison prévue mardi entre 08:30 et 12:30', expediteur: 'La Poste-Colissimo' } },
  propositions: { groupe: 'Atrium', nom: 'Propositions à valider (mails)', titre: 'À valider : {nombre} proposition{s}', texte: '{liste}', priorite: 3,
                  vars: { nombre: '2', s: 's', liste: 'Payer la facture · Suivre le colis' } },
  todo_argent:  { groupe: 'Argent', nom: 'Nouvelle to-do Argent', titre: 'Argent : {titre}', texte: '{notes}', priorite: 3,
                  vars: { titre: 'Payer l\'assurance', notes: 'Échéance le 10/01' } },
  compta:       { groupe: 'Argent', nom: 'Opérations de la banque à compléter', titre: 'Compta : {nombre} opération{s} à compléter', texte: '{liste}', priorite: 3,
                  vars: { nombre: '2', s: 's', liste: 'Parking · Courses', montants: '−4,70 € Parking · −49,99 € Courses' } },   // montants : seulement si tu l'ajoutes au texte
  fixe:         { groupe: 'Argent', nom: 'Prélèvement fixe non vu à la banque', titre: 'Prélèvement non vu : {libelle}', texte: 'Attendu le {date}, absent du compte', priorite: 3,
                  vars: { libelle: 'Salle de sport', date: '23/12' } },
  banque:       { groupe: 'Argent', nom: 'Lecture de la banque', titre: '{titre}', texte: '{texte}', priorite: 3,
                  vars: { titre: 'Banque : validation nécessaire', texte: 'Lecture en pause.' } },
  panne:        { groupe: 'Serveur', nom: 'Service en panne', titre: 'Panne : {service}', texte: '{detail}', priorite: 4,
                  vars: { service: 'Mon service', detail: 'arrêté' } },
  retabli:      { groupe: 'Serveur', nom: 'Service rétabli', titre: 'Rétabli : {service}', texte: '{detail}', priorite: 2,
                  vars: { service: 'Mon service', detail: 'actif, après 12 min' } },
  claude:       { groupe: 'Atrium', nom: 'Commande Claude terminée (plus d\'une minute)', titre: 'Claude : {statut}', texte: '{extrait}', priorite: 3,
                  vars: { statut: 'terminé', duree: '3 min 12 s', demande: 'Trie mes mails de la semaine', extrait: '4 mails importants : facture, rendez-vous…' } },
  autre:        { groupe: 'Atrium', nom: 'Autres notifications', titre: '{titre}', texte: '{texte}', priorite: 3,
                  vars: { titre: 'Atrium', texte: 'Message' } },
};
const TIMINGS = ['direct', 'calme', 'resume'];
const DEFAUT_GLOBAL = { prefixe: 'Atrium · ', calme: { debut: '23:00', fin: '08:00' }, resume: ['08:00', '19:00'] };

const lireJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function ecrireJson(f, v) {   // écriture atomique (le serveur et l'agent mail peuvent écrire)
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = f + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1)); fs.renameSync(tmp, f);
}

function reglage() {
  try {
    const r = JSON.parse(fs.readFileSync(FICHIER, 'utf8'));
    return r.sujet ? { serveur: String(r.serveur || 'https://ntfy.sh').replace(/\/+$/, ''), sujet: String(r.sujet) } : null;
  } catch { return null; }
}

/* réglage complet : défauts du catalogue + ce qui a été changé */
function lireConf() {
  const c = lireJson(CONF, {});
  const g = Object.assign({}, DEFAUT_GLOBAL, c.global || {});
  g.calme = Object.assign({}, DEFAUT_GLOBAL.calme, (c.global || {}).calme || {});
  const types = {};
  for (const [id, t] of Object.entries(TYPES)) {
    const u = (c.types || {})[id] || {};
    types[id] = { actif: u.actif !== false, emoji: u.emoji || '', titre: u.titre ?? t.titre, texte: u.texte ?? t.texte,
      priorite: +u.priorite || t.priorite, timing: TIMINGS.includes(u.timing) ? u.timing : 'direct' };
  }
  return { global: g, types };
}

const hhmm = s => /^\d{2}:\d{2}$/.test(String(s || '')) ? String(s) : null;
function ecrireConf(c) {
  const actuel = lireConf();
  const g = c.global || {};
  const global = {
    prefixe: String(g.prefixe ?? actuel.global.prefixe).slice(0, 40),
    calme: { debut: hhmm(g.calme?.debut) || actuel.global.calme.debut, fin: hhmm(g.calme?.fin) || actuel.global.calme.fin },
    resume: [...new Set((Array.isArray(g.resume) ? g.resume : actuel.global.resume).map(hhmm).filter(Boolean))].sort().slice(0, 6),
  };
  const types = {};
  for (const id of Object.keys(TYPES)) {
    const u = (c.types || {})[id] || actuel.types[id];
    types[id] = { actif: u.actif !== false, emoji: String(u.emoji || '').slice(0, 8), titre: String(u.titre ?? '').slice(0, 200),
      texte: String(u.texte ?? '').slice(0, 500), priorite: Math.min(5, Math.max(1, +u.priorite || 3)), timing: TIMINGS.includes(u.timing) ? u.timing : 'direct' };
  }
  ecrireJson(CONF, { global, types });
  return lireConf();
}

/* « Colis : {nom} » + { nom: 'X' } → « Colis : X » ; variable inconnue ou vide → rien */
const remplir = (modele, v) => String(modele || '').replace(/\{(\w+)\}/g, (_, k) => v[k] == null ? '' : String(v[k])).replace(/[ \t]{2,}/g, ' ').trim();

const maintenant = () => new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false });
const jourParis = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
function enHeuresCalmes(g, h = maintenant()) {
  const { debut, fin } = g.calme;
  if (!debut || !fin || debut === fin) return false;
  return debut < fin ? (h >= debut && h < fin) : (h >= debut || h < fin);
}

function noter(entree) {
  const j = lireJson(JOURNAL, []);
  j.unshift(Object.assign({ le: new Date().toISOString() }, entree));
  try { ecrireJson(JOURNAL, j.slice(0, 80)); } catch (e) { console.error('notif : journal : ' + e.message); }
}

async function publier(corps) {
  const r = reglage();
  if (!r) return false;
  try {
    const rep = await fetch(r.serveur + '/', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.assign({ topic: r.sujet }, corps)), signal: AbortSignal.timeout(15000) });
    if (!rep.ok) { console.error(`notif : ntfy a répondu ${rep.status}`); return false; }
    return true;
  } catch (e) { console.error('notif : ' + e.message); return false; }
}

/* met en forme selon le réglage du type → { titre, texte, priorite, ... } prêt pour ntfy */
function composer(type, { titre, texte, vars, lien, tags, priorite }, conf = lireConf()) {
  const t = conf.types[type] || conf.types.autre;
  const v = Object.assign({ titre: titre || '', texte: texte || '' }, vars || {});
  const tt = remplir(t.titre, v) || String(titre || '').trim();
  const corps = {
    title: (conf.global.prefixe + (t.emoji ? t.emoji + ' ' : '') + tt).trim().slice(0, 200) || 'Atrium',
    message: (remplir(t.texte, v) || String(texte || '')).slice(0, 1000),
    priority: t.priorite || priorite || 3,
  };
  if (lien) corps.click = lien;
  if (tags?.length) corps.tags = tags;
  return { corps, t };
}

/* envoyer({ type?, vars?, titre, texte, lien?, tags?, priorite? }) → true si envoyée tout de suite, false sinon (jamais d'exception) */
async function envoyer(n = {}) {
  try {
    const type = TYPES[n.type] ? n.type : 'autre';
    const conf = lireConf();
    const { corps, t } = composer(type, n, conf);
    if (!t.actif) { noter({ type, titre: corps.title, texte: corps.message, statut: 'coupée' }); return false; }
    const garder = t.timing === 'resume' ? 'resume' : t.timing === 'calme' && enHeuresCalmes(conf.global) ? 'calme' : null;
    if (garder) {
      const f = lireJson(FILE, []);
      f.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), type, mode: garder, corps, le: new Date().toISOString() });
      ecrireJson(FILE, f.slice(-200));
      noter({ type, titre: corps.title, texte: corps.message, statut: garder === 'resume' ? 'gardée pour le résumé' : 'gardée (heures calmes)' });
      return false;
    }
    if (!reglage()) { noter({ type, titre: corps.title, texte: corps.message, statut: 'ntfy non réglé' }); return false; }
    const ok = await publier(corps);
    noter({ type, titre: corps.title, texte: corps.message, statut: ok ? 'envoyée' : 'échec' });
    return ok;
  } catch (e) { console.error('notif : ' + e.message); return false; }
}

/* plusieurs notifications gardées → une seule (au-delà de 3) */
async function envoyerGroupe(liste, titreGroupe, conf) {
  if (!liste.length) return true;
  if (liste.length <= 3) {
    let ok = true;
    for (const x of liste) ok = (await publier(x.corps)) && ok;
    return ok;
  }
  const pre = conf.global.prefixe;
  const lignes = liste.map(x => '• ' + x.corps.title.replace(pre, '') + (x.corps.message ? ' : ' + x.corps.message : ''));
  return publier({ title: (pre + titreGroupe).trim(), message: lignes.join('\n').slice(0, 1000),
    priority: Math.max(...liste.map(x => x.corps.priority || 3)) });
}

/* chaque minute (serveur) : fin des heures calmes → envoi ; heure de résumé atteinte → résumé */
async function vider() {
  const conf = lireConf();
  let f = lireJson(FILE, []);
  if (!f.length) return;
  const etat = lireJson(ETAT, {});
  const h = maintenant(), jour = jourParis();
  if (!enHeuresCalmes(conf.global, h)) {
    const calmes = f.filter(x => x.mode === 'calme');
    if (calmes.length && await envoyerGroupe(calmes, `${calmes.length} notifications de la nuit`, conf)) {
      noter({ type: 'resume', titre: 'Fin des heures calmes', texte: `${calmes.length} notification(s) envoyée(s)`, statut: 'envoyée' });
      const ids = new Set(calmes.map(x => x.id)); f = lireJson(FILE, []).filter(x => !ids.has(x.id)); ecrireJson(FILE, f);
    }
  }
  const creneau = [...conf.global.resume].reverse().find(x => x <= h);
  const cle = creneau ? jour + ' ' + creneau : null;
  if (cle && etat.dernierResume !== cle) {
    const resumes = f.filter(x => x.mode === 'resume');
    if (!resumes.length || await envoyerGroupe(resumes, `Résumé de ${creneau} · ${resumes.length} notification${resumes.length > 1 ? 's' : ''}`, conf)) {
      if (resumes.length) {
        noter({ type: 'resume', titre: 'Résumé de ' + creneau, texte: `${resumes.length} notification(s) envoyée(s)`, statut: 'envoyée' });
        const ids = new Set(resumes.map(x => x.id)); ecrireJson(FILE, lireJson(FILE, []).filter(x => !ids.has(x.id)));
      }
      etat.dernierResume = cle; ecrireJson(ETAT, etat);
    }
  }
}

/* écran Réglages › Notifications */
function vue() {
  const conf = lireConf();
  return {
    actif: !!reglage(), conf, heure: maintenant(), calmeMaintenant: enHeuresCalmes(conf.global),
    catalogue: Object.fromEntries(Object.entries(TYPES).map(([id, t]) => [id, { groupe: t.groupe, nom: t.nom, titre: t.titre, texte: t.texte, priorite: t.priorite, vars: t.vars }])),
    file: lireJson(FILE, []).map(x => ({ type: x.type, mode: x.mode, titre: x.corps.title, texte: x.corps.message, le: x.le })),
    journal: lireJson(JOURNAL, []).slice(0, 40),
  };
}

/* essai : la notification d'exemple du type, envoyée tout de suite quel que soit son moment d'envoi */
async function essai(type) {
  if (!TYPES[type]) throw Object.assign(new Error('type inconnu'), { status: 400 });
  if (!reglage()) throw Object.assign(new Error('ntfy n\'est pas réglé sur le serveur'), { status: 409 });
  const { corps } = composer(type, { vars: TYPES[type].vars });
  const ok = await publier(corps);
  noter({ type, titre: corps.title, texte: corps.message, statut: ok ? 'essai envoyé' : 'échec de l\'essai' });
  return { ok, titre: corps.title, texte: corps.message };
}

/* « 2026-12-18 » ou ISO complet → « 18/12 » (dates courtes dans les notifications) */
const date = s => { const m = String(s || '').match(/^\d{4}-(\d{2})-(\d{2})/); return m ? `${m[2]}/${m[1]}` : String(s || ''); };

module.exports = {
  envoyer, date, actif: () => !!reglage(), TYPES, lireConf, ecrireConf, vue, essai, vider, remplir,
  start() { const tour = () => vider().catch(e => console.error('notif : ' + e.message)); setTimeout(tour, 15000).unref(); setInterval(tour, 60 * 1000).unref(); },
};
