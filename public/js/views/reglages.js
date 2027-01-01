/* Réglages — budgets, puis la mémoire : boîte à notes pour Atrium, fiches mémoire éditables, journal des modifications,
   et l'état du serveur maison (scène 3D + dernier relevé de lib/serveur.js).
   (Ancien onglet « Mémoire » : l'adresse #/memoire renvoie ici.) */
import { h, icon, eur, rel, today, toast, empty, confirmBox } from '../ui.js';
import { get, send, doc, addItem, delItem, patchDoc } from '../api.js';
import { CONFIG, rechargerConfig } from '../config.js';
import { DEP_CATS, CAT_COLORS } from '../lib.js';

/* sous-onglets rangés par usage : [groupe, [[id, libellé, icône], …]] (« reglages » = Budgets, gardé pour les liens existants) */
const GROUPES = [
  ['Atrium', [['general', 'Général', 'gear']]],
  ['Argent', [['reglages', 'Budgets', 'wallet']]],
  ['Maison', [['reveil', 'Réveil du PC', 'power']]],
  ['Téléphone', [['notifs', 'Notifications', 'bell'], ['note', 'Note iPhone', 'phone']]],
  ['Serveur', [['serveur', 'État du serveur', 'gauge'], ['coffre', 'Coffre', 'lock'], ['fichiers', 'Fichiers', 'folder']]],
  ['Historique', [['fiches', 'Fiches mémoire', 'brain'], ['journal', 'Journal', 'terminal']]],
].map(([g, l]) => [g, l.filter(([k]) => k === 'fiches' ? CONFIG.claude : !(k === 'fichiers' && CONFIG.masques.includes('fichiers')))]);   // fiches : mémoire de Claude Code
const TABS = GROUPES.flatMap(([, l]) => l);
let tab = 'general', selFile = 'MEMORY.md';

/* colonne des sous-onglets, même dessin que le menu principal (rond d'icône + libellé), par groupes d'usage.
   « Fichiers » est une page à part (#/fichiers, avec ses propres adresses) qui l'affiche aussi, en rangée (ligne: true). */
export function barreOnglets(actif, choisir, { ligne = false } = {}) {
  return h('nav', { class: 'nav reg-nav' + (ligne ? ' reg-ligne' : '') }, GROUPES.flatMap(([g, liste]) => [
    h('div', { class: 'reg-grp' }, g),
    ...liste.map(([k, l, ic]) => h('a', { href: k === 'fichiers' ? '#/fichiers' : '#/reglages', class: actif === k ? 'on' : '', onclick: ev => {
      if (k === 'fichiers') return;
      ev.preventDefault();
      if (choisir) return choisir(k);
      sessionStorage.setItem('bb-mem-tab', k); location.hash = '#/reglages';
    } }, icon(ic), h('span', null, l))),
  ]));
}
const drafts = {};

export async function render(root, ctx) {
  if (ctx.arrivee) tab = 'reglages';   // en arrivant sur l'onglet : les réglages d'abord (un lien peut viser un autre sous-onglet, ci-dessous)
  const forced = sessionStorage.getItem('bb-mem-tab');
  if (forced) { tab = TABS.some(([k]) => k === forced) ? forced : 'general'; sessionStorage.removeItem('bb-mem-tab'); }
  root.append(
    h('div', { class: 'head' }, h('div', null, h('div', { class: 'eyebrow' }, 'Réglages'), h('h1', null, 'Réglages'),
      h('p', null, 'Tout reste sur le serveur : cet appareil ne garde rien.'))),
  );
  if (tab === 'fichiers') { tab = 'reglages'; location.hash = '#/fichiers'; return; }
  const contenu = h('div', { class: 'reg-main' });
  root.append(h('div', { class: 'reg' }, barreOnglets(tab, k => { tab = k; ctx.refresh(); }), contenu));
  root = contenu;   // chaque sous-onglet se dessine dans la colonne de droite
  if (tab === 'reglages') return reglages(root, ctx);
  if (tab === 'reveil') { const c = await reveilCard(); root.append(h('div', { class: 'grid' }, c || h('div', { class: 'card s12' }, h('p', { class: 'hint' }, 'Réglage disponible seulement sur le serveur Atrium.')))); return; }
  if (tab === 'fiches') return fiches(root, ctx);
  if (tab === 'serveur') return etatServeur(root, ctx);
  if (tab === 'coffre') return coffre(root, ctx);
  if (tab === 'general') return general(root);
  if (tab === 'note') return noteIphone(root, ctx);
  if (tab === 'notifs') return (await import('./notifs.js')).render(root, ctx);
  return journal(root);
}

/* ---------- note iPhone → to-do ----------
   Page d'aide du Raccourci iOS qui envoie la note « À faire » à POST /api/note-iphone (lib/note-iphone.js), puis la vide.
   Le jeton de l'en-tête X-Atrium-Note n'est affiché qu'ici (identité Tailscale ou appli).
   « Tester » passe par /api/note-iphone/essai : même découpage, rien n'est écrit dans la to-do. */
const EXEMPLE_NOTE = 'acheter du lait, appeler le garage demain matin\ndéposer colis vinted avant vendredi';
async function noteIphone(root, ctx) {
  let c;
  try { c = await get('/api/note-iphone'); }
  catch (e) { root.append(h('div', { class: 'card' }, empty('Indisponible ici', e.message))); return; }
  const url = c.url || location.origin + '/api/note-iphone';
  const code = t => h('code', { style: { font: '12.5px var(--mono)', background: 'var(--fill)', padding: '2px 6px', borderRadius: '6px', wordBreak: 'break-all' } }, t);
  const b = t => h('b', { style: { color: 'var(--txt)', fontWeight: 600 } }, t);
  const copier = (t, quoi) => h('button', { class: 'btn ghost', style: { flexShrink: 0 }, onclick: async () => {
    try { await navigator.clipboard.writeText(t); toast(quoi + ' copié'); } catch { toast('Copie impossible : sélectionne le texte à la main', { bad: true }); }
  } }, 'Copier');
  const champ = (lib, val, quoi) => h('div', { style: { display: 'grid', gap: '4px' } }, h('span', { class: 'hint' }, lib),
    h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('div', { style: { flex: 1, minWidth: 0 } }, code(val)), copier(val, quoi)));
  const ol = (...li) => h('ol', { style: { margin: '0', paddingLeft: '22px', display: 'grid', gap: '10px', color: 'var(--txt2)', fontSize: '14px', lineHeight: 1.55 } }, li.map(x => h('li', null, x)));
  const p = (...x) => h('p', { class: 'hint', style: { margin: '0 0 12px', color: 'var(--txt2)', lineHeight: 1.55 } }, ...x);
  const carte = (cls, titre, sous, ...x) => h('div', { class: 'card ' + cls, style: { alignSelf: 'start' } },
    h('div', { class: 'ch' }, h('h3', null, titre), sous ? h('span', { class: 'sub' }, sous) : null), ...x);

  // essai : même découpage que le vrai envoi, sans rien écrire
  const ta = h('textarea', { style: { minHeight: '96px' } }); ta.value = EXEMPLE_NOTE;
  const resultat = h('div', { style: { display: 'grid', gap: '8px' } });
  const tester = h('button', { class: 'btn pri', onclick: async () => {
    tester.disabled = true; tester.textContent = 'Découpage…'; resultat.replaceChildren(h('span', { class: 'hint' }, 'Claude découpe la note (jusqu\'à 45 s)…'));
    try {
      const r = await send('POST', '/api/note-iphone/essai', { texte: ta.value });
      resultat.replaceChildren(
        h('span', { class: 'hint' }, r.mode === 'claude' ? 'Découpé par Claude — voici ce qui serait ajouté (rien n\'a été écrit) :'
          : r.mode === 'vide' ? 'Note vide : rien à ajouter.' : 'Claude indisponible (' + (r.erreur || '?') + ') : repli une to-do par ligne. Rien n\'a été écrit.'),
        ...r.taches.map(t => h('div', { class: 'li' }, h('div', { class: 'main' }, h('div', { class: 't' }, t.titre),
          h('div', { class: 'm' }, h('span', null, t.echeance ? 'pour le ' + new Date(t.echeance + 'T12:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : 'sans date'),
            t.notes ? h('span', null, t.notes) : null)),
          t.priorite !== 'normale' ? h('span', { class: 'tag' + (t.priorite === 'basse' ? ' mut' : '') }, t.priorite) : null, h('span', { class: 'tag mut' }, t.domaine))));
    } catch (e) { resultat.replaceChildren(h('span', { class: 'hint bad' }, 'Échec : ' + e.message)); }
    tester.disabled = false; tester.textContent = 'Tester';
  } }, 'Tester');

  const quand = iso => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
  root.append(h('div', { class: 'grid' },
    carte('s7', 'Note iPhone → to-do', 'un Raccourci iOS',
      p('Tu écris ce que tu dois faire dans ', b('une seule note'), ' de l\'app Notes, intitulée ', b('« ' + c.titreNote + ' »'),
        '. Un Raccourci envoie son texte à Atrium par Tailscale ; Atrium le découpe en tâches (titre, échéance si tu cites un jour, priorité, domaine), les ajoute à la to-do, puis le Raccourci vide la note — seulement si Atrium a bien répondu.'),
      p('Exemple : « acheter du lait, appeler le garage demain matin » donne deux tâches, la seconde datée de demain. Une ligne qui est déjà une tâche ouverte n\'est pas recréée ; un même texte envoyé deux fois n\'ajoute rien la deuxième fois.'),
      h('div', { style: { display: 'grid', gap: '12px', marginTop: '6px' } },
        champ('Adresse (URL)', url, 'Adresse'), champ('Nom de l\'en-tête', c.entete, 'Nom de l\'en-tête'), champ('Valeur de l\'en-tête (secret : ne la partage pas)', c.jeton, 'Jeton')),
      p(h('br'), 'L\'iPhone doit être connecté à Tailscale (VPN actif). Le jeton est rangé sur le serveur dans ', code('~/.config/atrium/note.token'),
        ' ; pour en changer, supprime ce fichier et redémarre Atrium, puis recopie le nouveau dans le Raccourci.')),
    carte('s5', 'Tester', 'rien n\'est écrit',
      h('div', { class: 'form' }, ta, h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' } },
        h('span', { class: 'hint' }, 'Simule l\'envoi du Raccourci'), tester), resultat),
      c.derniers.length ? [h('div', { class: 'group-t', style: { marginTop: '22px' } }, 'Derniers envois', h('span', null, String(c.derniers.length))),
        ...c.derniers.map(d => h('div', { class: 'hint', style: { padding: '6px 0', color: 'var(--txt2)' } }, b(quand(d.le)), ' · ',
          d.ajoutees.length ? d.ajoutees.length + ' ajoutée' + (d.ajoutees.length > 1 ? 's' : '') + ' : ' + d.ajoutees.join(', ') : 'rien de nouveau',
          d.ignorees.length ? ' · déjà ouvertes : ' + d.ignorees.join(', ') : '', d.mode === 'repli' ? ' · (sans Claude)' : ''))]
        : p(h('br'), 'Aucun envoi reçu pour l\'instant.')),
    carte('s12', '1. Créer le Raccourci', 'app Raccourcis › onglet Raccourcis › +',
      p('Nomme-le ', b('« Note vers Atrium »'), '. Ajoute les actions dans cet ordre (tape leur nom dans « Rechercher des actions ») :'),
      ol(
        [b('Rechercher des notes'), ' — touche « Ajouter un filtre » : ', b('Nom'), ' ', b('est'), ' ', b(c.titreNote), '. Active ', b('Limiter'), ' et mets ', b('1'), ' note.'],
        [b('Si'), ' — Entrée : ', b('Notes'), ' (résultat de l\'étape 1), condition ', b('a une valeur'), '. Tout ce qui suit va dans ce « Si », avant « Sinon ».'],
        [b('Obtenir le contenu de l\'URL'), ' — URL : colle l\'adresse ci-dessus. Touche la flèche › pour déplier : ', b('Méthode'), ' : ', b('POST'), ' ; ',
          b('En-têtes'), ' : « Ajouter un nouvel en-tête », clé ', code(c.entete), ', valeur : colle le jeton ; ', b('Corps de la requête'), ' : ', b('JSON'),
          ', « Ajouter un nouveau champ » › ', b('Texte'), ', clé ', code('texte'), ', valeur : la variable ', b('Notes'), ' (toute la note, titre compris : Atrium ignore la ligne « ' + c.titreNote + ' »).'],
        [b('Obtenir la valeur du dictionnaire'), ' — Obtenir ', b('Valeur'), ' pour ', code('statut'), ' dans ', b('Contenu de l\'URL'), '.'],
        [b('Si'), ' (un second, imbriqué) — ', b('Valeur du dictionnaire'), ' ', b('est'), ' ', code('ok'), ' :'],
        [b('Supprimer les notes'), ' — Notes : la variable ', b('Notes'), ' de l\'étape 1. La note part dans « Suppressions récentes » (récupérable 30 jours). Si l\'action demande une confirmation, désactive « Confirmer » en dépliant l\'action (›) si l\'option existe.'],
        [b('Créer une note'), ' — texte : ', code(c.titreNote), ' suivi d\'un retour à la ligne ; dossier : celui de ta note (Notes). La note vide est recréée avec le même nom, prête pour la suite.'],
        [b('Sinon'), ' (du second « Si ») : ', b('Afficher la notification'), ' « Atrium n\'a pas pris la note, elle est gardée ». La note n\'est pas touchée : rien n\'est perdu, le prochain envoi la reprendra.'],
        ['Laisse les deux ', b('Fin de si'), ' tels quels. Option : après « Créer une note », ', b('Afficher la notification'), ' avec la valeur ', code('ajoutees'), ' du dictionnaire pour voir les tâches ajoutées.']),
      p(h('br'), 'Pourquoi supprimer puis recréer : Raccourcis ne sait pas effacer le texte d\'une note (« Ajouter à la note » ne fait qu\'ajouter à la fin). Supprimer + « Créer une note » du même nom revient au même, et la version supprimée reste 30 jours dans « Suppressions récentes ». Atrium garde de toute façon une copie brute de chaque envoi sur le serveur.')),
    carte('s12', '2. Le lancer tout seul', 'app Raccourcis › onglet Automatisation › +',
      ol(
        [b('Quand je ferme Notes'), ' : choisis ', b('App'), ' › App : ', b('Notes'), ' › coche ', b('Est fermée'), ' (décoche « Est ouverte ») › choisis ', b('Exécuter immédiatement'),
          ' et désactive ', b('Notifier lors de l\'exécution'), ' › Suivant › choisis le raccourci ', b('« Note vers Atrium »'), '.'],
        [b('En filet de sécurité'), ' (facultatif) : une seconde automatisation ', b('Heure de la journée'), ' (ex. 21:00, tous les jours) › ', b('Exécuter immédiatement'), ' › même raccourci.'],
        ['Premier essai : écris « acheter du lait » dans la note, ferme Notes, attends quelques secondes : la tâche apparaît dans la to-do (journal : source « iphone ») et la note est vidée.']),
      p(h('br'), 'Si l\'iPhone n\'est pas sur Tailscale ou si le serveur ne répond pas, Atrium ne dit pas « ok » : la note reste intacte et repartira au prochain lancement. Le découpage prend quelques secondes (Claude) ; s\'il échoue, chaque ligne devient une tâche telle quelle.'))));
}

/* ---------- état du serveur ----------
   Le serveur maison est le centre unique : il relève son état toutes les 5 minutes (lib/serveur.js → data/serveur.json)
   et les appareils (iPhone, PC, Mac), simples écrans reliés par Tailscale, lisent ce relevé en direct. La scène 3D est une
   figure générée ici (figure.cx-holo, moteur ../cx.js) : le serveur au centre avec un voyant par service,
   les appareils du tailnet autour (en ligne ou non), le point vert au-dessus de l'appareil qui l'affiche.
   Sous la scène, la liste de tous les services (une tuile chacun, dépliable) ; toucher le serveur y descend. */
const FRAIS = 15 * 60000;   // au-delà : plus de nouvelles du serveur (éteint, sans réseau)
const APPAREILS = { serveur: 'le serveur maison', mac: 'le Mac', pc: 'le PC Windows', iphone: 'l\'iPhone' };
const TYPES = { pc: { nom: 'PC Windows', os: 'Windows', coul: 'bleu' }, iphone: { nom: 'iPhone', os: 'iOS', coul: 'violet' },
  mac: { nom: 'Mac', os: 'macOS', coul: 'blanc' }, telephone: { nom: 'Téléphone', os: 'Android', coul: 'rose' }, autre: { nom: 'Appareil', os: '', coul: 'indigo' } };
let scene = null;           // { sig, el } : la scène garde sa rotation quand seuls les chiffres changent
let suiviServeur = 0, suiviGardien = 0;
let rafraichir = null;   // ctx.refresh de la vue (le bouton « Coffre » d'une tuile change de sous-onglet)

function appareilCourant(m) {
  const ua = navigator.userAgent;
  // interface locale (127.0.0.1) : on est sur la machine qui fait tourner Atrium ; via Tailscale, c'est l'appareil qui regarde
  if (/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return m && m.plateforme === 'darwin' ? 'mac' : 'serveur';
  if (ua.includes('AtriumWin/') || /Windows NT/.test(ua)) return 'pc';
  if (/iPhone|iPad|iPod|Android/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'iphone';
  if (/Macintosh|Mac OS X/.test(ua)) return 'mac';
  return null;
}

const ilYa = iso => {
  if (!iso) return 'jamais';
  const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
  return m < 1 ? "à l'instant" : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.round(m / 60)} h` : `il y a ${Math.round(m / 1440)} j`;
};
const duree = iso => {
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000), j = Math.floor(s / 86400), hh = Math.floor(s % 86400 / 3600), mm = Math.floor(s % 3600 / 60);
  return j ? `${j} j ${hh} h` : hh ? `${hh} h ${mm} min` : `${mm} min`;
};
const go = o => (o / 1073741824).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' Go';
const quand = iso => new Date(iso).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
const heure = iso => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const perime = m => !m || Date.now() - Date.parse(m.mesureLe) > FRAIS;
/* voyant d'un service : relevé trop ancien = on ne sait plus (gris) ; ancien format (etat seul) toléré */
const voyant = (s, m) => perime(m) ? 'inconnu' : s.voyant || (s.etat === 'actif' ? 'on' : s.etat === 'inconnu' ? 'inconnu' : 'off');
const VOYANT = { on: 'var(--green)', off: 'var(--red)', inconnu: 'var(--mut)' };
const VOYANT3D = { on: 'vert', off: 'rouge', inconnu: 'blanc' };
const ligneDetail = s => [s.detail, s.quand?.le ? `${s.quand.quoi} ${ilYa(s.quand.le)}` : '', s.depuis ? 'depuis ' + duree(s.depuis) : ''].filter(Boolean).join(' · ');

/* bilan : ok / alerte / silence / inconnu, avec les raisons */
function bilan(m) {
  if (!m) return { etat: 'inconnu', raisons: ['aucun relevé reçu'] };
  if (perime(m)) return { etat: 'silence', raisons: [`dernier relevé ${ilYa(m.mesureLe)}`] };
  const r = [];
  for (const s of m.services || []) if (voyant(s, m) === 'off') r.push(`${s.nom} : ${s.etat}`);
  if (m.cpu && m.cpu.usage > 90) r.push('processeur saturé');
  if (m.ram && m.ram.utilise / m.ram.total > .9) r.push('mémoire presque pleine');
  if (m.disque && m.disque.libre / m.disque.total < .1) r.push('disque presque plein');
  if (m.temperature > 85) r.push('processeur très chaud');
  return { etat: r.length ? 'alerte' : 'ok', raisons: r };
}

/* appareils à dessiner : ceux du tailnet, plus un emplacement « pas sur Tailscale » pour le PC, l'iPhone et le Mac absents */
const PLACES = { pc: [-2.6, 1.1], iphone: [2.6, 1.1], mac: [0, 2.6] };
const PLACES_EN_PLUS = [[-2.4, -1.6], [2.4, -1.6], [-1.3, 2.35], [1.3, 2.35], [0, -2.7], [-2.85, -.2], [2.85, -.2]];
function disposer(m) {
  const liste = Array.isArray(m?.appareils) ? m.appareils : null, perim = perime(m), places = [], prises = new Set();
  const enPlus = [...PLACES_EN_PLUS];
  for (const a of liste || []) {
    const t = TYPES[a.type] ? a.type : 'autre';
    const pos = PLACES[t] && !prises.has(t) ? (prises.add(t), PLACES[t]) : enPlus.shift();
    if (pos) places.push({ type: t, nom: a.nom, os: a.os, etat: perim ? 'inconnu' : a.enLigne ? 'on' : 'off', vuLe: a.vuLe, pos });
  }
  for (const t of ['pc', 'iphone', 'mac']) if (!prises.has(t))
    places.push({ type: t, nom: TYPES[t].nom, os: TYPES[t].os, etat: liste && !perim ? 'absent' : 'inconnu', pos: PLACES[t] });
  return places;
}

/* scène : données seulement (ol.cx-3d), dessinée par ../cx.js */
function sceneHtml(m, b, ici) {
  const Y = .5, p = (x, y, z) => `${x} ${+(y - Y).toFixed(2)} ${z}`;   // tout descendu d'un cran pour centrer la scène
  const svcs = m?.services || [], ts = svcs.find(s => s.id === 'tailscale');
  const coulServeur = { ok: 'cyan', alerte: 'orange', silence: 'rouge', inconnu: 'blanc' }[b.etat];
  const li = (attrs, txt = '') => `<li ${Object.entries(attrs).filter(([, v]) => v != null && v !== false)
    .map(([k, v]) => v === true ? 'data-' + k : `data-${k}="${esc(v)}"`).join(' ')}>${esc(txt)}</li>`;
  const nOn = svcs.filter(s => voyant(s, m) === 'on').length;
  const lignes = [
    li({ type: 'grille', y: -1.25 - Y, etendue: 3.6, pas: .45, couleur: 'cyan', opacite: .8 }),
    // le réseau privé Tailscale : un anneau au sol qui relie tout
    li({ type: 'anneau', centre: p(0, -1.2, 0), rayon: 2.85, axe: 'y', tirets: true, rotation: -.12, couleur: ts && voyant(ts, m) === 'off' ? 'rouge' : 'cyan', opacite: .4,
      titre: 'Réseau privé Tailscale', info: 'Chaque appareil est relié au serveur par ce réseau privé chiffré ; Atrium n\'est publié que dessus.' + (ts ? ` ${ts.detail}.` : '') }),
    li({ type: 'texte', pos: p(2.05, -1.2, -2.05), taille: 10, couleur: 'cyan' }, 'Tailscale'),
    // le serveur maison : la tour, une rangée de voyants (un par service)
    li({ type: 'boite', centre: p(0, -.35, 0), taille: '1 1.8 1.1', couleur: coulServeur, titre: 'Serveur maison', ref: 'serveur',
      info: `${m?.systeme || 'Linux'} · ${m?.cpu?.modele || 'processeur'} · ${m ? go(m.ram.total) : ''} — le centre : toutes les données sont ici. ${svcs.length ? `${nOn} service${nOn > 1 ? 's' : ''} sur ${svcs.length} en marche.` : ''}`,
      detail: (b.raisons.length ? 'À voir : ' + b.raisons.join(' · ') + '. ' : 'Tout va bien au dernier relevé. ') + 'Touche le serveur pour descendre à la liste des services.' }),
    li({ type: 'anneau', centre: p(0, -1.1, 0), rayon: 1.05, axe: 'y', tirets: true, rotation: .5, couleur: b.etat === 'silence' || b.etat === 'inconnu' ? 'rouge' : 'cyan',
      opacite: .8, titre: 'Service Atrium', info: 'Panel + API, publié par tailscale serve.', ref: 'serveur' }),
    // voyants en façade : du haut vers le bas, un par service
    // trois colonnes de six voyants
    ...svcs.slice(0, 18).map((s, i) => {
      const v = voyant(s, m);
      return li({ type: 'points', pos: p(-.38 + Math.floor(i / 6) * .16, .38 - (i % 6) * .22, .56), taille: 4, couleur: VOYANT3D[v], opacite: v === 'inconnu' ? .55 : 1, pulse: v === 'off', ref: 'serveur',
        titre: s.nom, info: `${{ on: 'En marche', off: 'Arrêté ou en panne', inconnu: 'État inconnu' }[v]} — ${s.etat}${ligneDetail(s) ? ' · ' + ligneDetail(s) : ''}` });
    }),
  ];
  // appareils autour, reliés au serveur ; le haut de chacun sert au point vert
  const places = disposer(m), hauts = {};
  for (const a of places) {
    const [x, z] = a.pos, T = TYPES[a.type];
    const coul = a.etat === 'on' ? T.coul : a.etat === 'off' ? 'rouge' : 'blanc', op = a.etat === 'on' ? (a.type === 'mac' ? .8 : 1) : a.etat === 'off' ? .5 : .25;
    const titre = a.nom + (a.os ? ` (${a.os})` : '');
    const info = { on: 'En ligne sur Tailscale : un écran du serveur, il ne garde rien.', off: `Hors ligne${a.vuLe ? ' — vu ' + ilYa(a.vuLe) : ''}.`,
      absent: 'Pas encore relié au réseau Tailscale.', inconnu: 'État inconnu (pas de relevé récent).' }[a.etat];
    let haut;
    if (a.type === 'pc') {
      lignes.push(li({ type: 'boite', centre: p(x, -.3, z), taille: '1.2 .75 .08', couleur: coul, opacite: op, titre, info }),
        li({ type: 'boite', centre: p(x, -.82, z), taille: '.45 .06 .35', couleur: coul, opacite: op * .7 }));
      haut = [x, .12, z];
    } else if (a.type === 'iphone' || a.type === 'telephone') {
      lignes.push(li({ type: 'boite', centre: p(x, -.62, z), taille: '.4 .8 .07', couleur: coul, opacite: op, titre, info }));
      haut = [x, -.2, z];
    } else if (a.type === 'mac') {
      lignes.push(li({ type: 'boite', centre: p(x, -.82, z + .15), taille: '1.15 .06 .75', couleur: coul, opacite: op * .6, titre, info }),
        li({ type: 'boite', centre: p(x, -.47, z - .23), taille: '1.15 .7 .04', couleur: coul, opacite: op * .6 }));
      haut = [x, -.1, z - .23];
    } else {
      lignes.push(li({ type: 'boite', centre: p(x, -.75, z), taille: '.5 .5 .5', couleur: coul, opacite: op, titre, info }));
      haut = [x, -.45, z];
    }
    hauts[a.type] ||= []; hauts[a.type].push({ haut, en: a.etat === 'on' });
    if (a.etat === 'on' || a.etat === 'off') {   // le lien vers le serveur : flux s'il est en ligne
      const k = Math.hypot(x, z), ax = x / k * .62, az = z / k * .62;
      lignes.push(li({ type: 'liens', pos: `${p(ax, -.9, az)} ${p(x * .88, -.9, z * .88)}`, couleur: a.etat === 'on' ? 'cyan' : 'rouge',
        opacite: a.etat === 'on' ? .7 : .3, flux: a.etat === 'on' ? .45 : 0, part: 1, titre: 'Tailscale · ' + a.nom, info: a.etat === 'on' ? 'Relié au serveur.' : 'Lien coupé : appareil hors ligne.' }));
    }
    lignes.push(li({ type: 'texte', pos: p(x, -1.02, z + (a.type === 'mac' ? .5 : 0)), taille: 12, couleur: 'blanc' }, a.nom),
      li({ type: 'texte', pos: p(x, -1.2, z + (a.type === 'mac' ? .5 : 0)), taille: 9, couleur: { on: 'vert', off: 'rouge', absent: 'blanc', inconnu: 'blanc' }[a.etat] },
        { on: 'en ligne', off: 'hors ligne', absent: 'pas sur Tailscale', inconnu: '?' }[a.etat]));
  }
  lignes.push(li({ type: 'texte', pos: p(0, -1.02, .75), taille: 12, couleur: 'blanc' }, 'Serveur maison'));
  // le point vert : « tu es ici »
  const cible = ici === 'serveur' ? [0, .6, 0] : (hauts[ici] || []).sort((a, b) => b.en - a.en)[0]?.haut;
  if (cible) {
    const [x, y, z] = cible, yp = y + .55;
    lignes.push(
      li({ type: 'liens', pos: `${p(x, y + .05, z)} ${p(x, yp - .08, z)}`, couleur: 'vert', opacite: .7 }),
      li({ type: 'points', pos: p(x, yp, z), taille: 7, couleur: 'vert', pulse: true, etiquettes: 'Tu es ici', 'etiquettes-visibles': true,
        titre: 'Cet appareil', info: `Tu consultes Atrium depuis ${APPAREILS[ici]}.` }));
  }
  return `<article class="cx"><figure class="cx-holo" data-titre="Atrium · ${esc(m?.hote || 'serveur')}" data-ratio="1.9" data-distance="9.5" data-zoom="1.05" data-inclinaison="38" data-rotation=".08" data-pause data-centrer
    data-aide="Glisse pour tourner, survole un élément pour l'expliquer, touche le serveur pour aller à la liste des services. Le point vert : l'appareil sur lequel tu es.">
    <ol class="cx-3d">${lignes.join('')}</ol></figure></article>`;
}

/* ---------- liste des services, toujours visible sous la scène (lecture seule) ----------
   Une tuile par service : voyant + nom + « ok » / « off » / « ? ». Toucher une tuile la déplie sur toute la largeur
   avec toutes ses infos (état, détail, dates, sous-éléments, adresse). Les tuiles ouvertes restent ouvertes au rafraîchissement. */
const puce = v => h('i', { class: 'srv-v', style: { '--v': VOYANT[v] }, title: { on: 'en marche', off: 'arrêté ou en panne', inconnu: 'inconnu' }[v] });
const MOT = { on: 'ok', off: 'off', inconnu: '?' };
/* icône de chaque service (colonne des services) ; service inconnu ici → engrenage */
const ICONE_SVC = { atrium: 'layers', tailscale: 'link', maj: 'refresh', 'disque-0': 'disque', disques: 'disque', reveilpc: 'power',
  reseau: 'link', docker: 'cube', ntfy: 'bell', gardien: 'bouclier' };
const iconeSvc = s => ICONE_SVC[s.id] || (s.id.startsWith('disque') ? 'disque' : s.id.startsWith('mcp-') ? 'spark' : 'gear');
const RANG = { off: 0, inconnu: 1, on: 2 };   // arrêtés en tête, puis inconnus, puis ceux qui marchent
const ouverts = new Set(), fermees = new Set();

/* ---------- gardien des services (gardien/index.js) : ce qu'il fait, ce qu'il attend de toi, et les commandes ---------- */
const gardienCmd = async (action, corps, bt) => {
  if (bt) bt.disabled = true;
  try { const r = await send('POST', '/api/gardien/' + action, corps, 'gardien'); toast(r.detail || { verifier: 'Vérifié', reparer: 'Réparation lancée', reconnecter: 'Reconnexion lancée', reponse: 'Réponse envoyée' }[action]); }
  catch (x) { toast(x.message, { bad: true }); }
  finally { if (bt) bt.disabled = false; }
};
function gardienTuile(s, v, bref) {   // bref : service en panne → la question du gardien, puis un seul bouton ; le reste est dans « Détails »
  const d = s.demande, inc = s.incident;
  let champ = null;
  const repondre = async (bt, annuler) => gardienCmd('reponse', { id: s.id, demande: d.id, ...(annuler ? { annuler: true } : { valeur: champ.value.trim() }) }, bt);
  if (d) champ = h('input', { type: d.type === 'code' ? 'text' : 'url', inputmode: d.type === 'code' ? 'numeric' : 'url', autocomplete: 'one-time-code', placeholder: d.type === 'code' ? 'code' : 'colle l\'adresse ici',
    onkeydown: e => { if (e.key === 'Enter' && champ.value.trim()) repondre(null); } });
  return h('div', { class: 'gd' },
    s.enCours ? h('div', { class: 'gd-cours' }, h('i', { class: 'gd-roue' }), s.enCours) : null,
    s.attend && !bref ? h('div', { class: 'srv-l-d mut' }, `En attente de « ${s.attend} » : le gardien répare d'abord la cause.`) : null,
    s.info && !bref ? h('div', { class: 'srv-l-d' }, s.info) : null,
    d ? h('div', { class: 'gd-demande' }, h('b', null, 'Le gardien a besoin de toi'), h('p', null, d.question),
      d.lien ? h('a', { class: 'btn sm', href: d.lien, target: '_blank', rel: 'noopener noreferrer' }, icon('right', 'sm'), d.lienTexte || 'Ouvrir') : null,
      h('div', { class: 'gd-rep' }, champ, h('button', { class: 'btn pri sm', onclick: e => champ.value.trim() && repondre(e.currentTarget) }, 'Envoyer'),
        h('button', { class: 'btn ghost sm', onclick: e => repondre(e.currentTarget, true) }, 'Annuler'))) : null,
    inc && !bref ? h('div', { class: 'gd-inc' }, h('small', null, `Incident depuis ${ilYa(inc.debut)}${inc.issue ? ' · ' + inc.issue : ''}`),
      inc.actions.map(a => h('div', { class: 'gd-act' + (a.ok ? '' : ' ko') }, h('span', null, a.ok ? '✓' : '✕'), a.nom, a.detail ? h('small', null, ' — ' + a.detail) : null))) : null,
    bref ? boutonPanne(s, v) : h('div', { class: 'gd-btns' },
      h('button', { class: 'btn sm', onclick: e => gardienCmd('verifier', { id: s.id }, e.currentTarget) }, icon('refresh', 'sm'), 'Vérifier'),
      v === 'off' && (s.reparations?.length) && !s.enCours ? h('button', { class: 'btn sm', onclick: e => gardienCmd('reparer', { id: s.id }, e.currentTarget) }, icon('gear', 'sm'), 'Réparer') : null,
      s.connexion && !s.enCours ? h('button', { class: 'btn sm', onclick: e => gardienCmd('reconnecter', { id: s.id }, e.currentTarget) }, icon('unlock', 'sm'), s.connexion) : null,
      s.secrets?.length ? h('a', { class: 'btn ghost sm', href: '#/reglages', onclick: e => { e.preventDefault(); tab = 'coffre'; rafraichir?.(); } }, icon('lock', 'sm'), 'Coffre') : null));
}

/* le seul bouton utile d'un service en panne : se reconnecter, sinon réparer, sinon revérifier ; aucun s'il dépend d'un autre */
function boutonPanne(s, v) {
  if (s.attend || s.enCours || s.demande) return null;
  const [action, ic, txt] = s.connexion ? ['reconnecter', 'unlock', s.connexion]
    : s.reparations?.length ? ['reparer', 'gear', 'Réparer'] : ['verifier', 'refresh', 'Vérifier'];
  return h('div', { class: 'gd-btns' }, h('button', { class: 'btn sm', onclick: e => gardienCmd(action, { id: s.id }, e.currentTarget) }, icon(ic, 'sm'), txt));
}
/* service en panne, version courte : une phrase, un bouton, et « Détails » replié pour le reste */
const detailles = new Set();
function tuilePanne(s, v, reste) {
  const phrase = s.attend ? `Repartira avec « ${s.attend} »` : (s.panne?.texte || s.etat || 'En panne').replace(/\s*\([^()]*\)\s*$/, '');
  return h('div', { class: 'srv-t-d' },
    h('div', { class: 'srv-l-d srv-phrase' }, phrase.charAt(0).toUpperCase() + phrase.slice(1)),
    gardienTuile(s, v, true),
    h('details', { class: 'srv-plus', open: detailles.has(s.id), ontoggle: e => { e.currentTarget.open ? detailles.add(s.id) : detailles.delete(s.id); } },
      h('summary', null, 'Détails'), h('div', { class: 'srv-t-d' }, reste)));
}

/* ---------- coffre : les mots de passe dont les services ont besoin pour se reconnecter seuls ----------
   Saisie masquée, envoyée une fois au serveur qui la chiffre ; ensuite seulement « renseigné le … » : jamais la valeur. */
async function coffre(root, ctx) {
  const g = await doc('gardien');
  const liste = g.coffre || [];
  const n = liste.filter(x => x.renseigneLe).length;
  const ligne = x => {
    const champ = h('input', { type: 'password', autocomplete: 'new-password', spellcheck: 'false', placeholder: x.renseigneLe ? 'nouvelle valeur pour remplacer' : 'à saisir' });
    const ok = async bt => {
      if (!champ.value) return;
      bt.disabled = true;
      try { await send('PUT', '/api/secrets/' + x.nom, { valeur: champ.value }, 'gardien'); champ.value = ''; toast(x.libelle + ' enregistré'); ctx.refresh(); }
      catch (e) { toast(e.message, { bad: true }); bt.disabled = false; }
    };
    champ.addEventListener('keydown', e => { if (e.key === 'Enter') ok(e.currentTarget.parentElement.querySelector('.btn.pri')); });
    return h('div', { class: 'cf-l' },
      h('span', { class: 'cf-ico' + (x.renseigneLe ? ' on' : '') }, icon('lock', 'sm')),
      h('div', { class: 'cf-t' }, h('b', null, x.libelle), h('small', null, x.service + (x.aide ? ' · ' + x.aide : '')),
        h('small', { class: x.renseigneLe ? 'ok' : 'mut' }, x.renseigneLe ? `renseigné ${ilYa(x.renseigneLe)}` + (x.utiliseLe ? ` · utilisé ${ilYa(x.utiliseLe)}` : ' · pas encore utilisé') : 'vide')),
      h('div', { class: 'cf-s' }, champ, h('button', { class: 'btn pri sm', onclick: e => ok(e.currentTarget) }, 'Enregistrer'),
        x.renseigneLe ? h('button', { class: 'btn ghost sm', title: 'Effacer', onclick: async () => {
          if (!await confirmBox('Effacer ' + x.libelle + ' ?', 'Le service ne pourra plus se reconnecter seul.', { ok: 'Effacer', danger: true })) return;
          await send('DELETE', '/api/secrets/' + x.nom, {}, 'gardien'); ctx.refresh();
        } }, icon('trash', 'sm')) : null));
  };
  root.append(h('div', { class: 'grid' }, h('div', { class: 'card s12' },
    h('div', { class: 'ch' }, h('h3', null, 'Coffre'), h('span', { class: 'sub' }, liste.length ? `${n} renseigné${n > 1 ? 's' : ''} sur ${liste.length}` : '')),
    h('p', { class: 'hint', style: { marginTop: 0 } }, 'Les mots de passe et PIN dont les services ont besoin pour se reconnecter seuls. Chiffrés sur le serveur ; une fois enregistrés, ils ne sont plus jamais affichés, ni ici ni à Claude. Le gardien les colle lui-même quand un programme les demande.'),
    liste.length ? h('div', { class: 'cf' }, liste.map(ligne)) : empty('Rien à renseigner', 'Le gardien n\'a pas encore démarré, ou aucun service n\'a besoin de mot de passe.'))));
}
function tuile(s, m) {
  if (s.demande && !fermees.has(s.id)) ouverts.add(s.id);   // le gardien attend une réponse : la tuile s'ouvre d'elle-même
  const v = voyant(s, m), ouvert = ouverts.has(s.id);
  const tete = h('button', { type: 'button', class: 'srv-t-h', 'aria-expanded': String(ouvert), title: ouvert ? 'Replier' : 'Voir le détail',
    onclick: e => { ouverts.has(s.id) ? (ouverts.delete(s.id), fermees.add(s.id)) : (ouverts.add(s.id), fermees.delete(s.id)); e.currentTarget.closest('.srv-t').replaceWith(tuile(s, m)); } },
    h('span', { class: 'srv-ico', style: { '--v': VOYANT[v] } }, icon(iconeSvc(s), 'sm')), h('b', null, s.nom),
    h('span', { class: 'srv-mot', style: { '--v': VOYANT[v] } }, s.court && v !== 'inconnu' ? h('small', null, s.court) : null, puce(v), MOT[v]));
  if (!ouvert) return h('div', { class: 'srv-t' }, tete);
  const app = s.id === 'tailscale' && Array.isArray(m.appareils) ? m.appareils : null;
  const infos = [
    s.quand?.le ? `${s.quand.quoi} ${ilYa(s.quand.le)} (${quand(s.quand.le)})` : '',
    s.depuis ? `en marche depuis ${duree(s.depuis)}` : '',
  ].filter(Boolean);
  const enPanne = s.gere && v === 'off';
  const corps = [
      h('div', { class: 'srv-t-l' }, h('span', { class: 'srv-etat', style: { '--v': VOYANT[v] } }, s.etat), h('small', null, s.role)),
      s.gere && v === 'off' && s.panne?.texte ? h('div', { class: 'srv-l-d bad' }, s.panne.texte) : null,
      s.detail ? h('div', { class: 'srv-l-d' }, s.detail) : null,
      infos.length ? h('div', { class: 'srv-l-d mut' }, infos.join(' · ')) : null,
      s.gere ? gardienTuile(enPanne ? Object.assign({}, s, { demande: null, enCours: null }) : s, v) : null,
      s.lien?.url ? h('a', { class: 'srv-lien', href: s.lien.url, target: '_blank', rel: 'noopener noreferrer' }, icon('right', 'sm'), (s.lien.texte || 'ouvrir') + ' — ' + s.lien.url.replace(/^https:\/\//, '')) : null,
      s.sous?.length ? h('div', { class: 'srv-sous' }, s.sous.map(x => h('span', null, puce(perime(m) ? 'inconnu' : x.voyant), x.nom,
        h('small', null, x.etat + (x.quand?.le ? ' · ' + ilYa(x.quand.le) : ''))))) : null,
      app ? h('div', { class: 'srv-sous' }, app.map(a => h('span', null, puce(perime(m) ? 'inconnu' : a.enLigne ? 'on' : 'off'), a.nom,
        h('small', null, (a.os ? a.os + ' · ' : '') + (a.enLigne ? 'en ligne' : 'hors ligne' + (a.vuLe ? ', vu ' + ilYa(a.vuLe) : '')))))) : null];
  return h('div', { class: 'srv-t ouvert' }, tete, enPanne ? tuilePanne(s, v, corps) : h('div', { class: 'srv-t-d' }, corps));
}
function listeServices(m) {
  if (!m) return null;
  const svcs = m.services || [], n = { on: 0, off: 0, inconnu: 0 };
  for (const s of svcs) n[voyant(s, m)]++;
  const tries = svcs.map((s, i) => [s, i]).sort((a, b) => RANG[voyant(a[0], m)] - RANG[voyant(b[0], m)] || a[1] - b[1]).map(([s]) => s);
  return h('div', { class: 'card s4 srv-liste srv-col', id: 'srv-liste' },
    h('div', { class: 'ch' }, h('h3', null, 'Services'),
      h('span', { class: 'sub', title: quand(m.mesureLe) }, [`${n.on} ok sur ${svcs.length}`, n.off ? `${n.off} off` : '', n.inconnu ? `${n.inconnu} ?` : ''].filter(Boolean).join(' · '))),
    perime(m) ? h('p', { class: 'hint bad', style: { margin: '0 0 10px' } }, 'Relevé trop ancien : le serveur ne donne plus de nouvelles, les voyants sont grisés.') : null,
    h('div', { class: 'srv-grille' }, tries.map(s => tuile(s, m))),
    null);
}
/* toucher la tour : on sort du plein écran et on descend jusqu'à la liste */
function allerAuxServices() {
  if (document.querySelector('.cx-plein')) document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  setTimeout(() => document.getElementById('srv-liste')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 30);
}

async function etatServeur(root, ctx) {
  rafraichir = ctx.refresh;
  const [{ mesure: m = null }, gd] = await Promise.all([doc('serveur'), doc('gardien').catch(() => ({}))]);
  // le gardien écrit en continu : ses services, s'ils sont frais, remplacent ceux du dernier relevé (toutes les 5 min)
  if (m && gd.majLe && Date.now() - Date.parse(gd.majLe) < 3 * 60000 && gd.services?.length) {
    const vus = new Set(gd.services.map(x => x.id));
    const anciens = Object.fromEntries((m.services || []).map(x => [x.id, x]));
    m.services = [...gd.services.map(x => Object.assign({}, anciens[x.id] || {}, x, { lien: x.lien || anciens[x.id]?.lien || null, sous: x.sous?.length ? x.sous : anciens[x.id]?.sous || [] })),
      ...(m.services || []).filter(x => !vus.has(x.id) && x.id !== 'gardien')];
  }
  const b = bilan(m), ici = appareilCourant(m);
  const sig = JSON.stringify([b.etat, ici, m?.hote, (m?.services || []).map(s => voyant(s, m) + s.etat), (m?.appareils || []).map(a => a.nom + a.enLigne)]);
  if (!scene || scene.sig !== sig) {
    const { construire } = await import('../cx.js');
    const el = construire(sceneHtml(m, b, ici), { slug: 'etat-serveur', niveau: 4 }).el;
    scene = { sig, el, m };
    // toucher le serveur (tour, voyants) : on descend à la liste des services
    el.querySelector('figure')?.addEventListener('cx-choix', e => { if (e.detail?.ref === 'serveur') allerAuxServices(); });
  }
  scene.m = m;

  const ton = { ok: 'var(--green)', alerte: 'var(--orange)', silence: 'var(--red)', inconnu: 'var(--mut)' }[b.etat];
  const titre = { ok: 'En ligne, tout va bien', alerte: 'En ligne, à surveiller', silence: 'Pas de nouvelles du serveur', inconnu: 'Aucun relevé pour l\'instant' }[b.etat];
  const age = h('span', null, m ? ilYa(m.mesureLe) : '—');
  const barre = (lab, pct, val, sous) => h('div', { class: 'r' }, h('span', { class: 'l' }, lab),
    h('div', { class: 'track' }, h('i', { style: { width: Math.max(2, Math.min(100, pct)) + '%', background: pct > 90 ? 'var(--red)' : pct > 75 ? 'var(--orange)' : 'var(--green)' } })),
    h('span', { class: 'v' }, val, sous ? h('small', null, sous) : null));
  const app = Array.isArray(m?.appareils) ? m.appareils : [];

  const infos = !m ? h('div', { class: 'card' }, empty('Aucun relevé', 'Premier relevé dans quelques secondes.'))
    : h('div', { class: 'card srv' },
      h('div', { class: 'ch' }, h('h3', null, 'Dernier relevé'), h('span', { class: 'sub', title: quand(m.mesureLe) }, age)),
      h('div', { class: 'srv-bilan', style: { '--c': ton } }, h('i'), h('div', null, h('b', null, titre),
        h('small', null, b.raisons.length ? b.raisons.join(' · ') : `${m.hote} · ${m.systeme}`))),
      h('div', { class: 'hb' },
        barre('Processeur', m.cpu.usage, Math.round(m.cpu.usage) + ' %', `charge ${m.cpu.charge.map(x => x.toLocaleString('fr-FR')).join(' / ')}`),
        barre('Mémoire', 100 * m.ram.utilise / m.ram.total, go(m.ram.utilise), 'sur ' + go(m.ram.total)),
        m.disque ? barre('Disque', 100 * (1 - m.disque.libre / m.disque.total), go(m.disque.total - m.disque.libre), 'sur ' + go(m.disque.total)) : null,
        m.temperature != null ? barre('Température', m.temperature, m.temperature.toLocaleString('fr-FR') + ' °C') : null),
      h('div', { class: 'hint srv-pied' },
        h('div', null, `Allumé depuis ${duree(m.demarreLe)} · ${m.cpu.modele}, ${m.cpu.coeurs} fils`),
        app.length ? h('div', null, `Tailscale : ${app.filter(a => a.enLigne).length} appareil(s) en ligne sur ${app.length}`) : null,
        h('div', null, `Relevé du ${quand(m.mesureLe)} — nouveau relevé toutes les 5 minutes.`)),
      h('button', { class: 'btn sm', style: { marginTop: '4px', justifySelf: 'start' }, onclick: async e => {
        const bt = e.currentTarget; bt.disabled = true;
        try { await send('POST', '/api/serveur/now', {}, 'serveur'); ctx.refresh(); } catch (x) { toast(x.message, { bad: true }); bt.disabled = false; }
      } }, icon('refresh', 'sm'), 'Actualiser'));

  // à gauche la scène puis le dernier relevé, à droite la colonne des services (arrêtés en tête)
  root.append(h('div', { class: 'grid' },
    h('div', { class: 's8 srv-gauche' },
      h('div', { class: 'card srv-scene' }, h('div', { class: 'ch' }, h('h3', null, 'Le serveur et ses écrans'),
        h('span', { class: 'sub' }, ici ? 'point vert : ' + APPAREILS[ici] : 'appareil non reconnu')), scene.el),
      infos),
    listeServices(m)));

  // l'onglet se tient à jour tout seul (la vue Réglages ne suit pas ce document) : âge du relevé chaque minute, nouveau relevé → redessin
  clearInterval(suiviServeur);
  suiviServeur = setInterval(async () => {
    if (!age.isConnected) { clearInterval(suiviServeur); return; }
    if (m) age.textContent = ilYa(m.mesureLe);
    try { const d = await doc('serveur'); if (d.mesure?.mesureLe !== m?.mesureLe && tab === 'serveur') ctx.refresh(); } catch {}
  }, 60000);
  // le gardien : redessin dès qu'un service change d'état, qu'une réparation commence ou finit, ou qu'il pose une question
  const sigG = d => JSON.stringify((d.services || []).map(x => [x.id, x.voyant, x.etat, x.enCours, x.info, x.demande?.id, x.incident?.actions?.length, x.attend]));
  let avantG = sigG(gd);
  clearInterval(suiviGardien);
  suiviGardien = setInterval(async () => {
    if (!age.isConnected || tab !== 'serveur') { clearInterval(suiviGardien); return; }
    if (document.activeElement?.closest?.('.gd-demande')) return;   // réponse en cours de frappe : on ne redessine pas
    try { const d = await doc('gardien'); const sg = sigG(d); if (sg !== avantG) { avantG = sg; ctx.refresh(); } } catch {}
  }, 5000);
}

/* ---------- réglages ---------- */
async function reglages(root, ctx) {
  const r = await doc('reglages');
  const budgets = Object.assign({}, r.budgets || {});
  const inputs = DEP_CATS.map(c => {
    const inp = h('input', { type: 'number', step: 'any', placeholder: 'aucun', value: budgets[c] ?? '' });
    return { c, inp, el: h('label', { class: 'f' }, h('span', { style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('i', { style: { width: '7px', height: '7px', borderRadius: '50%', background: CAT_COLORS[c], display: 'inline-block' } }), c), inp) };
  });
  const rev = h('input', { type: 'number', step: 'any', value: r.revenuMensuel ?? '' });
  const save = async () => {
    const b = {}; for (const { c, inp } of inputs) b[c] = inp.value === '' ? null : +inp.value;
    await patchDoc('reglages', { budgets: b, revenuMensuel: rev.value === '' ? null : +rev.value });
    toast('Réglages enregistrés'); ctx.refresh();
  };
  const total = Object.values(budgets).reduce((a, x) => a + (+x || 0), 0);
  root.append(h('div', { class: 'grid' },
    h('div', { class: 'card s12' }, h('div', { class: 'ch' }, h('h3', null, 'Budgets mensuels'), null),
      // une seule grille : les champs restent alignés en colonnes, quelle que soit la largeur
      h('div', { class: 'form' }, h('div', { class: 'bud-grille' }, inputs.map(x => x.el), h('label', { class: 'f' }, 'Revenu mensuel net', rev)),
        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
          h('span', { class: 'hint' }, `Total budgété : ${eur(total, false)}${r.revenuMensuel ? ' · reste ' + eur(r.revenuMensuel - total, false) : ''}`),
          h('button', { class: 'btn pri', onclick: save }, 'Enregistrer'))))));
}

/* ---------- réveil du PC (lib/maison.js) : minuterie systemd sur le serveur, réglée ici ----------
   Heure, jours, activé ; bouton « Allumer le PC maintenant » ; dernier résultat (rafraîchi pendant la vérification). */
const JOURS_PC = [['lun', 'Lun'], ['mar', 'Mar'], ['mer', 'Mer'], ['jeu', 'Jeu'], ['ven', 'Ven'], ['sam', 'Sam'], ['dim', 'Dim']];
async function reveilCard() {
  let e;
  try { e = await get('/api/maison/reveil'); } catch { return null; }   // réglage disponible seulement sur le serveur Atrium
  const card = h('div', { class: 'card s12' });
  const quand = iso => new Date(iso).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
  const court = iso => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const SOURCES = { minuterie: 'programmé', atrium: 'bouton', raccourci: 'Raccourci iPhone' };
  let r = Object.assign({}, e.reglage), jours = new Set(r.jours), timer = null;

  const draw = () => {
    if (!e.pc.configure) return card.replaceChildren(h('div', { class: 'ch' }, h('h3', null, 'Réveil du PC')),
      empty('PC non configuré', 'Ajoute l\'adresse MAC de ton PC dans ~/.config/atrium/maison.json (voir INSTALLATION.md).'));
    const actif = h('input', { type: 'checkbox', checked: r.actif, onchange: ev => { r.actif = ev.target.checked; } });
    const heure = h('input', { type: 'time', value: r.heure, step: 60, style: { maxWidth: '140px' }, onchange: ev => { r.heure = ev.target.value; } });
    const chips = h('div', { class: 'chips' }, JOURS_PC.map(([k, l]) => h('button', { type: 'button', class: 'chip' + (jours.has(k) ? ' on' : ''),
      onclick: ev => { jours.has(k) ? jours.delete(k) : jours.add(k); ev.currentTarget.classList.toggle('on', jours.has(k)); } }, l)));
    const enregistrer = h('button', { class: 'btn pri', onclick: async () => {
      enregistrer.disabled = true;
      try { e = await send('PUT', '/api/maison/reveil', { actif: r.actif, heure: r.heure, jours: [...jours] }); r = Object.assign({}, e.reglage); jours = new Set(r.jours);
        toast(e.prochain ? 'Réveil enregistré : ' + quand(e.prochain) : 'Réveil programmé désactivé'); draw(); }
      catch (x) { toast(x.message, { bad: true }); enregistrer.disabled = false; }
    } }, 'Enregistrer');
    const allumer = h('button', { class: 'btn', disabled: !e.pc.configure, onclick: async () => {
      allumer.disabled = true; allumer.textContent = 'Envoi…';
      try { const x = await send('POST', '/api/maison/reveil', {}); toast(x.pc === 'déjà allumé' ? 'Le PC est déjà allumé' : 'Paquet envoyé : vérification pendant 3 min');
        e = await get('/api/maison/reveil'); draw(); }
      catch (x) { toast(x.message, { bad: true }); allumer.disabled = false; allumer.textContent = 'Allumer le PC maintenant'; }
    } }, 'Allumer le PC maintenant');
    const d = e.dernier;
    const ligne = x => h('div', { class: 'hint', style: { padding: '4px 0', color: 'var(--txt2)', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
      h('span', { class: 'tag' + (x.resultat === 'allumé' || x.resultat === 'déjà allumé' ? ' champ' : x.resultat === 'pas de réponse' || x.resultat === 'manqué' || x.resultat === 'erreur' ? ' bad' : ' mut') }, x.resultat),
      h('span', null, court(x.le) + ' · ' + (SOURCES[x.source] || x.source) + (x.apres ? ` · répond après ${x.apres} s` : '') + (x.detail ? ' · ' + x.detail : '')));
    card.replaceChildren(
      h('div', { class: 'ch' }, h('h3', null, 'Réveil du PC'), h('span', { class: 'sub' }, e.prochain ? 'prochain : ' + quand(e.prochain) : 'désactivé')),
      h('div', { class: 'form' },
        
        h('div', { class: 'row', style: { alignItems: 'center' } },
          h('label', { class: 'check-line', style: { flex: '0 0 auto' } }, actif, 'Allumer le PC automatiquement'),
          h('label', { class: 'f', style: { flex: '0 0 auto' } }, 'Heure', heure)),
        h('div', { class: 'f' }, 'Jours', chips),
        h('div', { style: { display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' } }, enregistrer, allumer,
          e.minuterie === false && r.actif ? h('span', { class: 'hint bad' }, 'minuterie arrêtée sur le serveur') : null,
          e.test ? h('span', { class: 'hint' }, 'serveur de test : minuterie non modifiée') : null)),
      h('div', { class: 'group-t', style: { marginTop: '18px' } }, 'Dernier résultat'),
      ...(d ? e.historique.slice(0, 4).map(ligne) : [h('p', { class: 'hint', style: { margin: '4px 0 0' } }, 'Aucun réveil enregistré pour l\'instant.')]));
    // pendant la vérification (3 min), relire le résultat toutes les 15 s tant que la carte est affichée
    clearTimeout(timer);
    if (d && d.resultat === 'vérification…') timer = setTimeout(async () => {
      if (!card.isConnected) return;
      try { e = await get('/api/maison/reveil'); draw(); } catch {}
    }, 15000);
  };
  draw();
  return card;
}

/* ---------- fiches mémoire ---------- */
async function fiches(root, ctx) {
  const list = await get('/api/memoire');
  if (!list.length) { root.append(empty('Aucune fiche', 'Claude Code n\'a encore rien noté pour le dossier ~/Atrium.')); return; }
  if (!list.find(f => f.file === selFile)) selFile = list[0]?.file;
  const cur = selFile ? await get('/api/memoire/' + selFile) : null;
  const value = drafts[selFile] ?? cur?.content ?? '';
  const ed = h('textarea', { class: 'editor', spellcheck: false, value });
  const saveBtn = h('button', { class: 'btn pri', disabled: drafts[selFile] == null || drafts[selFile] === cur.content }, 'Enregistrer');
  ed.addEventListener('input', () => { drafts[selFile] = ed.value; saveBtn.disabled = ed.value === cur.content; });
  saveBtn.addEventListener('click', async () => {
    if (!await confirmBox('Écrire dans la mémoire de Claude ?', `La fiche ${selFile} sera remplacée. Une copie de la version actuelle est gardée dans ~/Atrium/data/backups/memoire/.`, { ok: 'Écrire' })) return;
    await send('PUT', '/api/memoire/' + selFile, { content: ed.value }, 'memoire');
    delete drafts[selFile]; toast('Fiche enregistrée'); ctx.refresh();
  });
  root.append(h('div', { class: 'split' },
    h('div', { class: 'card', style: { padding: '12px' } }, h('div', { class: 'files' }, list.map(f => h('button', { class: f.file === selFile ? 'on' : '', onclick: () => { selFile = f.file; ctx.refresh(); } },
      f.name + (drafts[f.file] != null ? ' •' : ''), h('small', null, f.description || f.file), h('small', null, 'modifiée ' + rel(f.modified.slice(0, 10))))))),
    h('div', { class: 'card' }, h('div', { class: 'ch' }, h('h3', { style: { textTransform: 'none', letterSpacing: 0, fontFamily: 'var(--mono)' } }, selFile || '—'),
      h('div', { class: 'row', style: { flex: '0 0 auto', alignItems: 'center' } },
        drafts[selFile] != null ? h('button', { class: 'btn ghost', onclick: () => { delete drafts[selFile]; ctx.refresh(); } }, 'Annuler les modifs') : null, saveBtn)),
      
      ed)));
}

/* ---------- journal ---------- */
async function journal(root) {
  const jr = await get('/api/journal?limit=200');
  root.append(h('div', { class: 'card' }, h('div', { class: 'ch' }, h('h3', null, 'Journal des modifications'), null),
    jr.length ? jr.map(j => h('div', { class: 'jr' },
      h('time', null, new Date(j.ts).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })),
      h('span', { class: 'tag ' + (j.source === 'claude' ? '' : 'mut') }, j.source === 'claude' ? 'Atrium' : 'Toi'),
      h('span', null, j.domaine + ' · ' + j.action), h('span', { style: { color: 'var(--txt)' } }, j.resume))) : empty('Journal vide', '')));
}

/* ---------- général : ce qui rend cette installation personnelle (lib/config.js) ---------- */
const MASQUABLES = [['argent', 'Argent'], ['projets', 'Projets'], ['atelier', 'Atelier'], ['achats', 'Wishlist'], ['todo', 'To-do'], ['voiture', 'Voiture'],
  ['agenda', 'Calendrier'], ['dettes', 'Dû & dettes'], ['fichiers', 'Fichiers']];
function general(root) {
  const champ = (lab, val, ph) => { const i = h('input', { value: val || '', placeholder: ph, maxlength: 60 }); return [h('label', { class: 'f' }, lab, i), i]; };
  const [lNom, nom] = champ('Ton prénom', CONFIG.nom, 'affiché sur l\'Accueil');
  const [lBanque, banque] = champ('Nom de ta banque', CONFIG.banque, 'Ma banque');
  const [lEpargne, epargne] = champ('Nom de ton épargne', CONFIG.epargne, 'Épargne');
  const visibles = new Set(MASQUABLES.map(([k]) => k).filter(k => !CONFIG.masques.includes(k)));
  const chips = h('div', { class: 'chips' }, MASQUABLES.map(([k, l]) => h('button', { type: 'button', class: 'chip' + (visibles.has(k) ? ' on' : ''),
    onclick: ev => { visibles.has(k) ? visibles.delete(k) : visibles.add(k); ev.currentTarget.classList.toggle('on', visibles.has(k)); } }, l)));
  const claude = h('input', { type: 'checkbox', checked: CONFIG.claude });
  const ok = h('button', { class: 'btn pri', onclick: async () => {
    ok.disabled = true;
    try {
      await send('PUT', '/api/config', { nom: nom.value, banque: banque.value, epargne: epargne.value,
        masques: MASQUABLES.map(([k]) => k).filter(k => !visibles.has(k)), claude: claude.checked }, 'config');
      rechargerConfig();
    } catch (e) { toast(e.message, { bad: true }); ok.disabled = false; }
  } }, 'Enregistrer');
  root.append(h('div', { class: 'grid' }, h('div', { class: 'card s12' }, h('div', { class: 'ch' }, h('h3', null, 'Général')),
    h('div', { class: 'form' }, h('div', { class: 'bud-grille' }, lNom, lBanque, lEpargne),
      h('div', { class: 'f' }, 'Onglets affichés', chips),
      h('label', { class: 'check-line' }, claude, 'Onglet Claude'),
      h('p', { class: 'hint', style: { margin: 0 } }, 'Il faut Claude Code installé et connecté sur le serveur. Toute personne qui ouvre ton Atrium peut alors lui faire lancer des commandes sur ce serveur.'),
      h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, ok)))));
}
