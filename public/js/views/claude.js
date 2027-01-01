/* Claude — envoyer des commandes à Claude Code (Atrium) qui tourne sur le serveur, depuis le téléphone ou le PC.
   Serveur : lib/claude-cmd.js (claude -p dans ~/Atrium, sortie stream-json relayée en SSE par /api/claude/flux).
   Deux modes : « Lecture seule » (rien ne s'écrit, rien ne part) et « Actions ». En mode Actions, envois, suppressions et
   écritures d'argent restent bloqués jusqu'au message de confirmation (bouton « Confirmer », ou « oui », « vas-y »…).
   L'état vit dans ce module : changer d'onglet et revenir ne coupe pas le suivi en direct. */
import { h, icon, toast } from '../ui.js';
import { get, send, CLOUD } from '../api.js';

const S = {
  etat: null,            // GET /api/claude
  convId: sessionStorage.getItem('atrium-claude-conv') || null,
  conv: null,            // conversation affichée { id, titre, tours: [...] }
  live: null,            // tour en cours { run, session, items, debut, statut, … }
  es: null,              // EventSource du tour en cours
  mode: 'lecture',       // repart en lecture seule à chaque ouverture de l'appli (sécurité)
  modele: localStorage.getItem('atrium-claude-modele') || 'sonnet',
  mcp: localStorage.getItem('atrium-claude-mcp') !== '0',   // serveurs mails + WhatsApp (démarrage plus long)
  histo: false,
  brouillon: '',
};
let E = {};              // éléments de la vue affichée
let raf = 0, tic = null;

const STATUTS = { ok: 'terminé', erreur: 'erreur', arrete: 'arrêté', delai: 'délai dépassé', interrompu: 'interrompu', en_cours: 'en cours' };
const ETAPES = { demarrage: 'démarrage de Claude…', reflexion: 'réflexion…' };
const duree = s => s == null ? '' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
const heure = iso => { const d = new Date(iso); return d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
const setConv = id => { S.convId = id; id ? sessionStorage.setItem('atrium-claude-conv', id) : sessionStorage.removeItem('atrium-claude-conv'); };

/* même logique que appliquer() dans lib/claude-cmd.js */
function appliquer(items, ev) {
  if (ev.k === 'texte') { const d = items.at(-1); if (d && d.t === 'texte') d.v += ev.v; else items.push({ t: 'texte', v: ev.v }); }
  else if (ev.k === 'outil') items.push({ t: 'outil', id: ev.id, nom: ev.nom, detail: ev.detail, ok: null });
  else if (ev.k === 'outil_fin') { const o = items.find(x => x.t === 'outil' && x.id === ev.id); if (o) { o.ok = ev.ok; if (ev.extrait) o.extrait = ev.extrait; } }
  else if (ev.k === 'info') items.push({ t: 'info', v: ev.v });
}

/* ---------- markdown lisible (DOM construit à la main, jamais d'innerHTML) ---------- */
function inline(node, s) {
  const re = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g; let last = 0, m;
  while ((m = re.exec(s))) {
    node.append(s.slice(last, m.index));
    const t = m[0];
    if (t.startsWith('**')) node.append(h('b', null, t.slice(2, -2)));
    else if (t.startsWith('`')) node.append(h('code', null, t.slice(1, -1)));
    else { const [, lab, url] = t.match(/^\[([^\]]+)\]\((.+)\)$/); node.append(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, lab)); }
    last = m.index + t.length;
  }
  node.append(s.slice(last));
  return node;
}
function markdown(text) {
  const box = h('div', { class: 'cc-md' });
  const lignes = String(text || '').split('\n');
  let liste = null, para = null;
  const fin = () => { liste = null; para = null; };
  for (let i = 0; i < lignes.length; i++) {
    const raw = lignes[i], l = raw.trim();
    if (l.startsWith('```')) {   // bloc de code
      const code = [];
      while (++i < lignes.length && !lignes[i].trim().startsWith('```')) code.push(lignes[i]);
      box.append(h('pre', { class: 'cc-code' }, h('code', null, code.join('\n')))); fin(); continue;
    }
    if (!l) { fin(); continue; }
    if (/^\|.*\|$/.test(l)) {      // tableau
      const rows = [];
      for (; i < lignes.length && /^\|.*\|$/.test(lignes[i].trim()); i++) rows.push(lignes[i].trim());
      i--;
      const cells = r => r.slice(1, -1).split('|').map(c => c.trim());
      const corps = rows.filter(r => !/^\|[\s:|-]+\|$/.test(r));
      box.append(h('div', { class: 'cc-tab' }, h('table', null, corps.map((r, k) => h('tr', null, cells(r).map(c => inline(h(k === 0 ? 'th' : 'td'), c)))))));
      fin(); continue;
    }
    let m;
    if ((m = l.match(/^(#{1,4})\s+(.*)$/))) { box.append(inline(h('div', { class: 'cc-h' }), m[2])); fin(); continue; }
    if (/^(-{3,}|\*{3,})$/.test(l)) { box.append(h('hr')); fin(); continue; }
    if ((m = l.match(/^>\s?(.*)$/))) { box.append(inline(h('div', { class: 'cc-cite' }), m[1])); fin(); continue; }
    const puce = l.match(/^[-*•]\s+(.*)$/), num = l.match(/^(\d+)[.)]\s+(.*)$/);
    if (puce || num) {
      const tag = num ? 'ol' : 'ul';
      if (!liste || liste.tagName.toLowerCase() !== tag) { liste = h(tag, num && num[1] !== '1' ? { start: num[1] } : null); box.append(liste); }
      liste.append(inline(h('li'), puce ? puce[1] : num[2])); para = null; continue;
    }
    if (para) { para.append(h('br')); inline(para, l); }
    else { para = inline(h('p'), l); box.append(para); liste = null; }
  }
  return box;
}

/* ---------- rendu d'un tour ---------- */
function outils(list, enCours) {
  const ligne = o => h('div', { class: 'cc-outil ' + (o.ok === false ? 'err' : o.ok ? 'ok' : 'run'), title: o.extrait || '' },
    h('i'), h('b', null, o.nom), h('span', null, o.detail || ''), o.ok === false && o.extrait ? h('small', null, o.extrait) : null);
  if (enCours || list.length <= 3) return h('div', { class: 'cc-outils' }, list.map(ligne));
  const err = list.filter(o => o.ok === false).length;
  return h('details', { class: 'cc-outils' }, h('summary', null, `${list.length} outils utilisés` + (err ? ` · ${err} en erreur` : '')), list.map(ligne));
}

function corps(items, enCours) {
  const out = []; let grp = [];
  const vider = () => { if (grp.length) { out.push(outils(grp, enCours)); grp = []; } };
  for (const it of items) {
    if (it.t === 'outil') { grp.push(it); continue; }
    vider();
    if (it.t === 'texte') out.push(markdown(it.v));
    else if (it.t === 'info') out.push(h('div', { class: 'cc-info' }, it.v));
  }
  vider();
  return out;
}

function tourEl(t, live) {
  const enCours = !!live;
  const tag = t.mode === 'actions' ? (t.confirme ? 'actions · confirmé' : 'actions') : 'lecture seule';
  const items = live ? live.items : t.items || [];
  const refus = t.refus || [];
  return h('div', { class: 'cc-tour', 'data-run': t.run },
    h('div', { class: 'cc-moi' }, h('div', { class: 'cc-bulle' }, t.prompt),
      h('div', { class: 'cc-qui' }, heure(t.debut), ' · ', h('span', { class: 'cc-mode ' + t.mode }, tag))),
    h('div', { class: 'cc-rep' + (enCours ? ' en-cours' : '') },
      corps(items, enCours),
      enCours ? h('div', { class: 'cc-attente' }, h('span', { class: 'cc-pts' }, h('i'), h('i'), h('i')),
        h('span', { class: 'cc-chrono' }, chrono(live)), live.arret ? ' · arrêt en cours…' : null) : null,
      !enCours && refus.length ? h('div', { class: 'cc-refus' },
        h('b', null, refus.length > 1 ? `${refus.length} actions bloquées` : 'Action bloquée'),
        refus.map(r => h('div', null, `${r.nom}${r.detail ? ' · ' + r.detail : ''}`)),
        h('small', null, t.mode === 'actions' ? 'Envoi, suppression ou écriture d\'argent : réponds « oui » ou touche Confirmer pour l\'autoriser.'
          : 'Mode lecture seule : passe en mode Actions pour l\'exécuter.')) : null,
      !enCours && t.erreur ? h('div', { class: 'cc-err' }, t.erreur) : null,
      !enCours ? h('div', { class: 'cc-pied' }, h('span', { class: 'cc-st ' + t.statut }, STATUTS[t.statut] || t.statut),
        t.duree != null ? ' · ' + duree(t.duree) : '', t.modele ? ' · ' + (S.etat?.modeles?.[t.modele] || t.modele) : '') : null));
}

function chrono(live) {
  const s = Math.max(0, Math.round((Date.now() - Date.parse(live.debut)) / 1000));
  const etape = live.items.length ? 'en cours' : ETAPES[live.etape] || 'en cours';
  return `${etape} · ${duree(s)}`;
}

/* ---------- direct ---------- */
function suivre(run) {
  S.es?.close();
  const es = S.es = new EventSource('/api/claude/flux?run=' + encodeURIComponent(run));
  es.onmessage = e => {
    const ev = JSON.parse(e.data);
    if (ev.k === 'absent') { es.close(); if (S.es === es) S.es = null; return finir(); }
    if (!S.live || S.live.run !== run) return;
    if (ev.k === 'etat') { S.live.etape = ev.v; if (ev.v === 'arret') S.live.arret = true; }
    else if (ev.k === 'fin') { es.close(); if (S.es === es) S.es = null; return finir(); }
    else appliquer(S.live.items, ev);
    peindre();
  };
  es.onerror = () => { /* EventSource se reconnecte seul (Last-Event-ID) ; si le serveur est tombé, app.js affiche « hors ligne » */ };
}

async function finir() {
  S.live = null;
  clearInterval(tic); tic = null;
  try { S.etat = await get('/api/claude'); } catch {}
  if (S.convId) try { S.conv = await get('/api/claude/conv/' + S.convId); } catch {}
  repeindreTout();
}

function peindre() {   // repeint seulement le tour en direct (une fois par image)
  if (raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    if (!E.fil?.isConnected || !S.live) return;
    const bas = nearBottom();
    const ancien = E.fil.querySelector(`.cc-tour[data-run="${S.live.run}"]`);
    const nouveau = tourEl(S.live.tour, S.live);
    if (ancien) ancien.replaceWith(nouveau); else E.fil.append(nouveau);
    if (bas) defiler();
  });
}
const nearBottom = () => innerHeight + scrollY >= document.documentElement.scrollHeight - 160;
const defiler = () => requestAnimationFrame(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: 'smooth' }));

/* ---------- actions ---------- */
async function envoyer(texte, confirme = false) {
  texte = String(texte || '').trim();
  if (!texte || S.live) return;
  let r;
  try {
    r = await send('POST', '/api/claude/run', { prompt: texte, session: S.convId || undefined, mode: S.mode, modele: S.modele, confirme, mcp: S.mcp });
  } catch (e) {
    if (e.status === 409 && e.data?.run) { toast('Une commande est déjà en cours : je l\'affiche.'); setConv(e.data.session); return ouvrir(e.data.session); }
    toast(e.message, { bad: true }); return;
  }
  S.brouillon = ''; if (E.ta) E.ta.value = '';
  if (S.convId !== r.session) { setConv(r.session); S.conv = { id: r.session, titre: texte.slice(0, 80), tours: [] }; }
  const tour = { run: r.run, prompt: texte, mode: r.mode, modele: r.modele, confirme: r.confirme, debut: new Date().toISOString(), statut: 'en_cours', items: [] };
  S.conv.tours = (S.conv.tours || []).filter(t => t.run !== r.run).concat(tour);
  demarrerLive(tour);
  repeindreTout();
  defiler();
}

function demarrerLive(tour) {
  S.live = { run: tour.run, tour, items: [], debut: tour.debut, etape: 'demarrage', arret: false };
  suivre(tour.run);
  clearInterval(tic);
  tic = setInterval(() => {
    const c = E.fil?.isConnected && E.fil.querySelector(`.cc-tour[data-run="${S.live?.run}"] .cc-chrono`);
    if (c && S.live) c.textContent = chrono(S.live);
  }, 1000);
}

async function arreter() {
  try { await send('POST', '/api/claude/stop', {}); if (S.live) { S.live.arret = true; peindre(); } }
  catch (e) { toast(e.message, { bad: true }); }
}

async function ouvrir(id) {
  setConv(id); S.histo = false;
  try { S.etat = await get('/api/claude'); } catch {}
  try { S.conv = id ? await get('/api/claude/conv/' + id) : null; }
  catch (e) { S.conv = null; setConv(null); toast(e.message, { bad: true }); }
  rattacher();
  repeindreTout();
  defiler();
}

function nouvelle() { if (S.live) return; setConv(null); S.conv = null; S.histo = false; repeindreTout(); E.ta?.focus(); }

/* un tour tourne sur le serveur (lancé d'un autre appareil, ou page rechargée) : on le suit */
function rattacher() {
  const a = S.etat?.actif;
  if (!a || (S.live && S.live.run === a.run)) return;
  if (S.convId && S.convId !== a.session) return;
  if (!S.convId) { setConv(a.session); }
  const tour = S.conv?.tours?.find(t => t.run === a.run) || { run: a.run, prompt: a.prompt, mode: a.mode, debut: a.debut, statut: 'en_cours', items: [] };
  if (S.conv && !S.conv.tours.some(t => t.run === a.run)) S.conv.tours.push(tour);
  demarrerLive(tour);
}

/* ---------- vue ---------- */
let racine = null, ctxRef = null;
function repeindreTout() { if (racine?.isConnected) { const r = h('div'); dessiner(r); racine.replaceChildren(...r.childNodes); } }

export async function render(root, ctx) {
  racine = root; ctxRef = ctx;
  if (CLOUD) {
    root.append(h('div', { class: 'head' }, h('div', null, h('div', { class: 'eyebrow' }, 'Claude'), h('h1', null, 'Commandes'))),
      h('div', { class: 'card' }, h('div', { class: 'empty' }, h('b', null, 'Disponible en accès direct seulement'),
        'Ouvre Atrium par le serveur (Tailscale) pour envoyer des commandes à Claude.')));
    return;
  }
  S.etat = await get('/api/claude');
  if (S.etat.actif && !S.convId) setConv(S.etat.actif.session);
  if (S.convId && (!S.conv || S.conv.id !== S.convId || !S.live)) {
    try { S.conv = await get('/api/claude/conv/' + S.convId); } catch { S.conv = null; setConv(null); }
  }
  if (!S.etat.actif && S.live) { S.live = null; S.es?.close(); S.es = null; }
  rattacher();
  dessiner(root);
}

function dessiner(root) {
  const conv = S.conv, et = S.etat || {};
  const titre = conv?.titre || 'Nouvelle conversation';
  E = {};

  const tete = h('div', { class: 'head cc-head' },
    h('div', null, h('div', { class: 'eyebrow' }, 'Claude · serveur'), h('h1', { class: 'cc-titre' }, titre),
      h('p', null, conv ? `${conv.tours.length} message${conv.tours.length > 1 ? 's' : ''} · Claude Code dans ~/Atrium` : 'Claude Code dans ~/Atrium : mails, WhatsApp, fichiers, to-do…')),
    h('div', { class: 'actions' },
      h('button', { class: 'btn' + (S.histo ? ' pri' : ''), onclick: () => { S.histo = !S.histo; repeindreTout(); } }, icon('note', 'sm'), 'Historique'),
      h('button', { class: 'btn', disabled: !!S.live, onclick: nouvelle }, icon('plus', 'sm'), 'Nouvelle')));

  const histo = S.histo ? h('div', { class: 'card cc-histo' },
    (et.conversations || []).length ? h('div', { class: 'list' }, et.conversations.map(c =>
      h('div', { class: 'li click' + (c.id === S.convId ? ' open' : ''), onclick: () => ouvrir(c.id) },
        h('div', { class: 'main' }, h('div', { class: 't' }, c.titre || '(sans titre)'),
          h('div', { class: 'm' }, h('span', null, heure(c.maj || c.cree)), h('span', null, `${c.tours} message${c.tours > 1 ? 's' : ''}`))),
        c.dernier && c.dernier !== 'ok' ? h('span', { class: 'tag ' + (c.dernier === 'en_cours' ? '' : 'mut') }, STATUTS[c.dernier] || c.dernier) : null)))
      : h('div', { class: 'empty' }, h('b', null, 'Aucune conversation'), 'Les commandes envoyées d\'ici apparaîtront ici.')) : null;

  E.fil = h('div', { class: 'cc-fil' },
    conv?.tours?.length ? conv.tours.map(t => tourEl(t, S.live && S.live.run === t.run ? S.live : null))
      : h('div', { class: 'cc-vide' },
        h('b', null, 'Une commande pour Atrium'),
        h('p', null, 'Claude tourne sur le serveur avec ta mémoire et tes outils. Il répond ici, au fil de l\'eau.'),
        h('div', { class: 'cc-idees' }, ['Résume mes mails non lus d\'aujourd\'hui', 'Quelles sont mes to-do urgentes ?', 'Où en est l\'entretien de ma voiture ?']
          .map(x => h('button', { class: 'chip', onclick: () => { E.ta.value = x; E.ta.focus(); auto(E.ta); } }, x)))));

  // saisie
  E.ta = h('textarea', { class: 'cc-ta', rows: 1, placeholder: S.live ? 'Claude travaille…' : conv ? 'Répondre à Claude…' : 'Demande quelque chose à Claude…',
    value: S.brouillon, disabled: !et.disponible,
    oninput: e => { S.brouillon = e.target.value; auto(e.target); },
    onkeydown: e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !matchMedia('(hover: none)').matches) { e.preventDefault(); envoyer(E.ta.value); }
    } });
  const modeSeg = h('div', { class: 'seg cc-seg', role: 'group', 'aria-label': 'Mode' },
    Object.entries(et.modes || { lecture: 'Lecture seule', actions: 'Actions' }).map(([k, lab]) =>
      h('button', { class: S.mode === k ? 'on' : '', title: k === 'actions' ? 'Écritures et commandes autorisées ; envois, suppressions et argent seulement après ta confirmation' : 'Lire, chercher, résumer : rien ne s\'écrit, rien ne part',
        onclick: () => { S.mode = k; repeindreTout(); } }, k === 'actions' ? icon('unlock', 'sm') : icon('lock', 'sm'), h('span', { class: 'cc-lab' }, lab))));
  const modele = h('select', { class: 'cc-modele', 'aria-label': 'Modèle', onchange: e => { S.modele = e.target.value; localStorage.setItem('atrium-claude-modele', S.modele); } },
    Object.entries(et.modeles || { sonnet: 'Sonnet' }).map(([k, lab]) => h('option', { value: k, selected: S.modele === k }, lab)));
  const peutConfirmer = S.mode === 'actions' && conv?.tours?.length && !S.live;
  const saisie = h('div', { class: 'cc-saisie' + (S.mode === 'actions' ? ' actions' : '') },
    h('div', { class: 'cc-reglages' }, modeSeg, modele,
      h('button', { class: 'chip cc-mcp' + (S.mcp ? ' on' : ''), title: S.mcp ? 'Mails et WhatsApp chargés (démarrage plus long)' : 'Sans mails ni WhatsApp : démarrage plus rapide',
        onclick: () => { S.mcp = !S.mcp; localStorage.setItem('atrium-claude-mcp', S.mcp ? '1' : '0'); repeindreTout(); } }, icon('mail', 'sm'), h('span', { class: 'cc-lab' }, 'Mails + WhatsApp')),
      peutConfirmer ? h('button', { class: 'btn sm cc-confirmer', title: 'Autorise l\'envoi, la suppression ou l\'écriture que Claude vient de montrer',
        onclick: () => envoyer(E.ta.value.trim() || 'Je confirme : exécute exactement ce que tu viens de montrer.', true) }, icon('check', 'sm'), 'Confirmer') : null),
    h('div', { class: 'cc-ligne' }, E.ta,
      S.live ? h('button', { class: 'btn cc-stop', onclick: arreter, title: 'Arrêter la commande', disabled: S.live.arret }, h('i', { class: 'cc-carre' }), h('span', { class: 'cc-lab' }, 'Stop'))
        : h('button', { class: 'btn pri cc-go', onclick: () => envoyer(E.ta.value), disabled: !et.disponible, title: 'Envoyer' }, icon('right', 'sm'), h('span', { class: 'cc-lab' }, 'Envoyer'))),
    !et.disponible ? h('div', { class: 'hint' }, 'Claude Code est introuvable sur le serveur.')
      : h('div', { class: 'hint cc-aide' }, S.mode === 'actions'
        ? 'Actions : Claude peut modifier et lancer des commandes. Envois, suppressions et argent : il montre d\'abord, tu confirmes.'
        : 'Lecture seule : Claude lit et prépare, rien n\'est modifié ni envoyé.'));

  root.append(...[tete, histo, E.fil, saisie].filter(Boolean));
  requestAnimationFrame(() => auto(E.ta));
}

function auto(ta) { if (!ta) return; ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(innerHeight * 0.4)) + 'px'; }
