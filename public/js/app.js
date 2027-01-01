/* Atrium — coque de l'application : navigation, raccourcis, temps réel. */
import { h, icon, modalOpen, closeModals, toast } from './ui.js';
import { get, localWrites, CLOUD, DIRECT } from './api.js';
import { CONFIG, rechargerConfig } from './config.js';
import { quickExpense, quickNote, todoForm } from './quick.js';

const cloud = CLOUD ? await import('./cloud.js') : null;
/* Mode direct : l'appareil n'est qu'un écran. On efface ce qu'une ancienne version aurait pu laisser sur cette origine
   (service worker et son cache, copie IndexedDB du mode cloud) ; rien de tout cela n'est recréé ici. */
if (DIRECT) {
  navigator.serviceWorker?.getRegistrations().then(rs => rs.forEach(r => r.unregister())).catch(() => {});
  if (self.caches) caches.keys().then(ks => ks.forEach(k => caches.delete(k))).catch(() => {});
  try { indexedDB.deleteDatabase('atrium'); } catch {}
}

// Ordre de la barre latérale = raccourcis clavier 1 à 9 ; 0 = l'onglet du bas (Réglages) ; touche : raccourci lettre en plus.
// bas : à part, calé en bas de la barre.
// Les onglets masqués (config « masques ») et Claude (config « claude.actif ») sont retirés ici.
const ROUTES = [
  { id: 'accueil', label: 'Accueil', icon: 'home', deps: ['*'] },
  { id: 'claude', label: 'Claude', icon: 'claude', deps: [], calme: true, touche: 'c' },   // commandes à Claude Code sur le serveur ; se met à jour lui-même (SSE)
  { id: 'argent', label: 'Argent', icon: 'wallet', deps: ['argent', 'epargne', 'reglages'] },
  { id: 'projets', label: 'Projets', icon: 'layers', deps: ['projets', 'depots'] },
  { id: 'atelier', label: 'Atelier', icon: 'cube', deps: [], calme: true, touche: 'a' },   // projets d'impression 3D : vue 3D, CAO build123d, circuits ; se recharge lui-même
  { id: 'achats', label: 'Wishlist', icon: 'bag', deps: ['achats', 'argent'] },
  { id: 'todo', label: 'To-do', icon: 'check', deps: ['todo'] },
  { id: 'voiture', label: 'Voiture', icon: 'car', deps: ['voiture'] },
  { id: 'agenda', label: 'Calendrier', icon: 'calendar', deps: [] },
  { id: 'dettes', label: 'Dû & dettes', icon: 'swap', deps: ['dettes'] },
  { id: 'fichiers', label: 'Fichiers', icon: 'folder', deps: [], calme: true, touche: 'f', parent: 'reglages' },   // disque du serveur en coffre Obsidian ; se recharge lui-même. Rangé dans Réglages (pas dans la barre)
  { id: 'reglages', label: 'Réglages', icon: 'gear', deps: ['memo', 'reglages', 'epargne', 'memoire', 'journal'], bas: true },
].filter(r => r.id === 'claude' ? CONFIG.claude : r.id === 'accueil' || r.id === 'reglages' || !CONFIG.masques.includes(r.id));
const ALIAS = { memoire: 'reglages' };   // ancienne adresse
const raccourci = r => r.bas ? '0' : r.touche ? r.touche.toUpperCase() : (i => i >= 0 && i < 9 ? String(i + 1) : '')(ROUTES.filter(x => !x.bas && !x.touche).indexOf(r));

const view = document.getElementById('view');
const side = document.getElementById('side');
let current = null, token = 0, stale = null;

const routeId = () => (location.hash.replace(/^#\/?/, '').split('/')[0]) || 'accueil';
const ctx = { refresh: () => render(true), go: id => { location.hash = '#/' + id; } };

/* ---------- barre latérale ---------- */
// Symbole Atrium (grille 24) : « Colonnade », un fronton et quatre colonnes sur un socle, en graphite.
const SYMBOLE = '<path d="M12 2.6 21.4 8H2.6Z" fill="currentColor"/><rect x="3.6" y="9.6" width="2.4" height="9" rx="1.2" fill="currentColor" fill-opacity=".7"/><rect x="8.2" y="9.6" width="2.4" height="9" rx="1.2" fill="currentColor" fill-opacity=".7"/><rect x="13.4" y="9.6" width="2.4" height="9" rx="1.2" fill="currentColor" fill-opacity=".7"/><rect x="18" y="9.6" width="2.4" height="9" rx="1.2" fill="currentColor" fill-opacity=".7"/><rect x="2.4" y="19.6" width="19.2" height="2.2" rx="1.1" fill="currentColor"/>';
function buildSide() {
  const logo = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  logo.setAttribute('viewBox', '0 0 24 24'); logo.setAttribute('class', 'logo');
  logo.innerHTML = SYMBOLE;
  const lien = r => h('a', { href: '#/' + r.id, 'data-id': r.id, title: r.label }, icon(r.icon), h('span', null, r.label));   // icône + nom, sans raccourci affiché
  const nav = h('nav', { class: 'nav' }, ROUTES.filter(r => !r.bas && !r.parent).map(lien));
  const bas = h('nav', { class: 'nav nav-bas' }, ROUTES.filter(r => r.bas).map(lien));
  side.replaceChildren(
    h('div', { class: 'brand' }, logo),
    nav,
    bas,
    h('div', { class: 'foot' }, h('div', { class: 'usage', id: 'usage' }), h('div', { class: 'live', id: 'live' }, h('i'), 'hors ligne'),
      CLOUD ? h('button', { class: 'btn sm ghost', style: { marginTop: '10px' }, title: 'Verrouiller cet appareil (efface la clé du téléphone)', onclick: () => cloud.lock() }, 'Verrouiller') : null));
}

function markNav() {
  const actif = ROUTES.find(r => r.id === current)?.parent || current;   // une page rangée dans un autre onglet allume celui-ci
  for (const a of side.querySelectorAll('.nav a')) a.classList.toggle('on', a.dataset.id === actif);
}

async function usage() {
  const box = document.getElementById('usage');
  try {
    const u = await get('/api/usage');
    if (!u) { box.replaceChildren(); return; }
    const row = (lab, p) => h('div', { class: 'u' }, h('div', null, h('span', null, lab), h('span', null, p + ' %')),
      h('div', { class: 'track' }, h('i', { style: { width: Math.min(100, p) + '%' } })));
    box.replaceChildren(row('Claude · 5 h', u.h5), row('Claude · semaine', u.week));
  } catch { box.replaceChildren(); }
}

/* ---------- rendu ---------- */
async function render(keep) {
  if (horsLigne) return;
  let id = routeId();
  if (ALIAS[id]) { id = ALIAS[id]; history.replaceState(null, '', '#/' + id); }
  const r = ROUTES.find(x => x.id === id) || ROUTES[0];
  const changed = current !== r.id; current = r.id; markNav();
  document.body.dataset.page = r.id;   // pour le CSS
  stale?.remove(); stale = null;
  const my = ++token, y = scrollY;
  const root = h('div');
  try {
    const mod = await import(`./views/${r.id}.js`);
    await mod.render(root, { ...ctx, arrivee: changed });   // arrivee : premier rendu après un changement d'onglet (faux quand la vue se redessine)
  } catch (e) {
    console.error(e);
    root.replaceChildren(h('div', { class: 'banner' }, icon('x'), 'Erreur : ' + e.message));
  }
  if (my !== token || horsLigne) return;
  view.replaceChildren(root);
  document.title = r.label + ' — Atrium';
  scrollTo(0, keep && !changed ? y : 0);
  if (changed) entree(root);
}

/* ---------- arrivée d'une page : au changement d'onglet seulement (jamais quand la vue se redessine après une synchro).
   Les blocs montent de quelques pixels en fondu, l'un après l'autre ; le titre sort d'un léger flou (cf. .entre dans app.css).
   On anime les panneaux de verre eux-mêmes, jamais un de leurs parents : une opacité ou un filtre sur un parent couperait
   le flou d'arrière-plan des cartes pendant l'animation. */
const VERRE = '.card, .cal';
function entree(root) {
  const blocs = [];
  const visite = (el, prof) => {
    if (el.matches(VERRE) || prof > 2 || !el.querySelector(VERRE)) blocs.push(el);
    else for (const c of el.children) visite(c, prof + 1);
  };
  for (const c of root.children) visite(c, 0);
  blocs.forEach((el, i) => { el.style.setProperty('--i', Math.min(i, 6)); el.classList.add('entre'); });
  setTimeout(() => { for (const el of blocs) { el.classList.remove('entre'); el.style.removeProperty('--i'); } }, 700);
}

/* ---------- nouvelle version publiée : rechargement automatique (Mac, PC, iPhone) ----------
   La version, c'est le nom du cache de sw.js. Servi par le serveur Atrium, il vaut l'empreinte du contenu de public/
   (lib/maj.js) : toute modification de l'interface change la version, sans rien augmenter à la main. Vérifiée toutes les 5 minutes et au retour
   sur la fenêtre ; appliquée au premier moment calme : aucune fenêtre de saisie ouverte, rien en cours de frappe,
   aucune modification en attente d'envoi. La clé reste dans l'appareil : le rechargement ne redemande rien. */
let version = null, verif = false;
async function versionPubliee() {
  try { return ((await (await fetch('/sw.js', { cache: 'no-store' })).text()).match(/const CACHE = '([^']+)'/) || [])[1] || null; }
  catch { return null; }
}
async function surveillerVersion() {
  if (verif) return;
  verif = true;
  try {
    const v = await versionPubliee();
    if (!v || v === version) return;
    if (!version) { version = v; return; }
    const occupe = modalOpen() || /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '') || (CLOUD && cloud.enAttente());
    if (occupe) { setTimeout(surveillerVersion, 20000); return; }
    sessionStorage.setItem('atrium-maj', v);
    location.reload();
  } finally { verif = false; }
}

/* ---------- temps réel : un fichier a changé (moi, Atrium, ou le Mac vu du téléphone) ---------- */
function live() {
  const dot = document.getElementById('live');
  if (CLOUD) {
    cloud.subscribe(changed, s => { dot.className = 'live' + (s.ok ? ' ok' : ''); dot.lastChild.textContent = s.text; dot.title = s.title; });
    return;
  }
  flux();
  addEventListener('atrium:coupure', e => couper(e.detail));
  addEventListener('offline', () => couper('reseau'));
  addEventListener('online', () => { if (horsLigne) sonder(); else verifier(); });
  // retour sur l'appli (iPhone : le flux est coupé en arrière-plan) : on revérifie, et on redessine si on avait décroché
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (horsLigne) sonder(); else verifier(); } });
  // flux muet (connexion morte sans fermeture, changement de réseau) : le serveur envoie un signe de vie toutes les 25 s
  setInterval(() => { if (es && Date.now() - vu > 65000) decrocher(); }, 10000);
}

/* ---------- mode direct : flux temps réel et écran « hors ligne » ----------
   Le serveur est le seul endroit où vivent les données. S'il ne répond plus (flux /api/live coupé, appel en échec),
   on retire tout de l'écran et on affiche « Hors ligne — serveur injoignable » ; on le resonde tout seul et on revient
   dès qu'il répond (nouveau rendu complet : rien n'a été gardé). */
let es = null, vu = 0, horsLigne = false, essai = null, tic = null, delai = 0, raison = 'reseau';
function flux() {
  const dot = document.getElementById('live');
  es?.close();
  es = new EventSource('/api/live');
  vu = Date.now();
  es.onopen = () => { vu = Date.now(); if (dot) { dot.className = 'live ok'; dot.lastChild.textContent = 'en direct'; } };
  // EventSource se reconnecterait seul, mais pas après une réponse d'erreur (502 du proxy) : on gère nous-mêmes
  es.onerror = decrocher;
  es.addEventListener('ka', () => { vu = Date.now(); });
  es.onmessage = e => {
    vu = Date.now();
    const { domaine } = JSON.parse(e.data);
    if (Date.now() - (localWrites[domaine] || 0) < 2500) return;
    changed(domaine);
  };
}
function decrocher() {
  const dot = document.getElementById('live');
  es?.close(); es = null;
  if (dot) { dot.className = 'live'; dot.lastChild.textContent = 'reconnexion…'; }
  setTimeout(verifier, 1000);
}
async function ping() {
  try { const r = await fetch('/api/ping', { cache: 'no-store' }); return r.ok ? 'ok' : r.status === 403 || r.status === 421 ? 'refus' : 'reseau'; }
  catch { return 'reseau'; }
}
/* le serveur répond-il ? Non : hors ligne. Oui et le flux avait décroché : on rebranche et on redessine (des changements ont pu passer). */
async function verifier() {
  if (horsLigne) return;
  const r = await ping();
  if (horsLigne) return;
  if (r !== 'ok') return couper(r);
  if (!es) { flux(); render(true); }
}

const ecran = (() => {
  const logo = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  logo.setAttribute('viewBox', '0 0 24 24'); logo.setAttribute('class', 'logo');
  logo.innerHTML = SYMBOLE;
  return h('div', { class: 'lock hors-ligne', role: 'status' }, logo,
    h('h1', null, 'Hors ligne'), h('p', { class: 'msg' }), h('p', { class: 'essai' }, h('i'), h('span')),
    h('button', { class: 'btn block', onclick: () => sonder() }, 'Réessayer maintenant'));
})();
function couper(r = 'reseau') {
  if (CLOUD) return;
  raison = r;
  ecran.querySelector('.msg').textContent = r === 'refus'
    ? 'Accès refusé par le serveur. Vérifie que cet appareil est connecté à Tailscale avec ton compte.'
    : 'Serveur injoignable. Aucune donnée n\'est gardée sur cet appareil : tout revient dès que le serveur répond.';
  if (horsLigne) return;
  horsLigne = true; token++;
  es?.close(); es = null;
  closeModals();
  stale?.remove(); stale = null;
  document.getElementById('toasts').replaceChildren();
  document.getElementById('tip').style.display = 'none';
  document.getElementById('usage')?.replaceChildren();
  side.hidden = true; document.body.classList.add("sans-serveur");
  view.replaceChildren(ecran);
  document.title = 'Hors ligne — Atrium';
  delai = 0;
  planifier();
}
function planifier() {
  clearTimeout(essai); clearInterval(tic);
  delai = Math.min(15, delai ? Math.ceil(delai * 1.6) : 2);   // 2 s, 4 s, 7 s, 12 s, 15 s, 15 s…
  let reste = delai;
  const txt = ecran.querySelector('.essai span');
  const maj = () => { txt.textContent = `Nouvel essai dans ${reste} s`; };
  maj();
  tic = setInterval(() => { reste = Math.max(0, reste - 1); maj(); }, 1000);
  essai = setTimeout(sonder, delai * 1000);
}
let sondage = false;
async function sonder() {
  if (!horsLigne || sondage) return;
  sondage = true; clearTimeout(essai); clearInterval(tic);
  ecran.querySelector('.essai span').textContent = 'Connexion au serveur…';
  const r = await ping();
  sondage = false;
  if (!horsLigne) return;
  if (r !== 'ok') { if (r !== raison) couper(r); planifier(); return; }
  horsLigne = false;
  document.getElementById('tip').style.display = '';
  side.hidden = false; document.body.classList.remove("sans-serveur");
  view.replaceChildren();
  current = null;   // rendu comme une arrivée sur l'onglet
  render(false);
  flux();
  usage();
  surveillerVersion();   // le serveur a pu redémarrer sur une nouvelle version pendant la coupure
}

function changed(domaine) {
  if (domaine === 'config') { rechargerConfig(); return; }   // nom, banque, onglets : la page se recharge
  const r = ROUTES.find(x => x.id === current);
  if (!r || !(domaine === '*' || r.deps.includes('*') || r.deps.includes(domaine))) return;
  if (domaine === '*' && r.calme) return;
  const typing = document.activeElement && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if (modalOpen() || typing) {
    if (!stale) {
      stale = h('div', { class: 'pillbar' }, h('button', { class: 'btn sm', onclick: () => render(true) }, icon('spark', 'sm'), 'Données mises à jour — actualiser'));
      document.body.append(stale);
    }
  } else render(true);
}

/* ---------- raccourcis clavier ---------- */
document.addEventListener('keydown', e => {
  if (e.metaKey || e.ctrlKey || e.altKey || modalOpen() || horsLigne) return;
  if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || document.activeElement?.closest('.xterm')) return;
  const r = ROUTES.find(x => raccourci(x) && raccourci(x) === e.key.toUpperCase());
  if (r) { ctx.go(r.id); e.preventDefault(); }
  else if (e.key === 'n') { e.preventDefault(); quickExpense(ctx.refresh); }
  else if (e.key === 'm') { e.preventDefault(); quickNote(ctx.refresh); }
  else if (e.key === 't') { e.preventDefault(); todoForm(ctx.refresh); }
});

window.addEventListener('hashchange', () => render(false));
window.addEventListener('unhandledrejection', e => { if (!horsLigne) toast(e.reason?.message || String(e.reason), { bad: true }); });

if (CLOUD) { side.hidden = true; await cloud.unlock(view); side.hidden = false; }
buildSide();
render(false);
live();
surveillerVersion();
setInterval(surveillerVersion, 300000);
window.addEventListener('focus', surveillerVersion);
document.addEventListener('visibilitychange', () => { if (!document.hidden) surveillerVersion(); });
if (sessionStorage.getItem('atrium-maj')) { sessionStorage.removeItem('atrium-maj'); toast('Atrium mis à jour'); }
// Apparence du système (clair / sombre) : les couleurs des graphiques sont lues au rendu, on redessine la vue.
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render(true));
if (!CLOUD) { usage(); setInterval(usage, 600000); }
