/* Fichiers — un dossier du serveur vu comme un coffre Obsidian (serveur : lib/coffre.js).
   Arborescence à gauche (dépliée dossier par dossier, à la demande), recherche par titre, et à droite :
   note .md → éditeur en rendu direct (js/editeur.js) + rétroliens ; dossier → liste ; image / vidéo / PDF / texte → aperçu ;
   autre → infos + téléchargement.
   Adresses : #/fichiers, #/fichiers/f/<chemin encodé>, #/fichiers/corbeille.
   Rien n'est gardé sur l'appareil : l'état (dossiers dépliés, brouillon non encore enregistré) ne vit qu'en mémoire de la page. */
import { h, icon, toast, empty, confirmBox, modal, formModal, rel, today } from '../ui.js';
import { get, send, CLOUD } from '../api.js';
import { editeur } from '../editeur.js';
import { typeExt } from '../graphe.js';
import { barreOnglets } from './reglages.js';

const API = '/api/fichiers/';
const enc = encodeURIComponent;
const brut = (p, dl) => API + 'brut?p=' + enc(p) + (dl ? '&dl=1' : '');
const TEXTE = /^(txt|json|js|mjs|cjs|ts|css|html?|xml|svg|csv|tsv|ya?ml|toml|ini|conf|cfg|log|sh|bash|py|rb|go|rs|java|c|h|cpp|hpp|sql|gcode|nfo|srt|vtt)$/;
const AUDIO = /^(mp3|m4a|aac|wav|ogg|flac)$/;
const ext = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
const nomDe = p => p.slice(p.lastIndexOf('/') + 1);
const parentDe = p => p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '';
const sansMd = n => /\.md$/i.test(n) ? n.slice(0, -3) : n;
const genre = nom => { const e = ext(nom); if (e === 'md') return 'note'; if (TEXTE.test(e)) return 'texte'; if (AUDIO.test(e)) return 'audio'; return typeExt(e); };
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const taille = n => n == null ? '' : n < 1024 ? n + ' o' : n < 1048576 ? (n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',') + ' Ko' : n < 1073741824 ? (n / 1048576).toFixed(1).replace('.', ',') + ' Mo' : (n / 1073741824).toFixed(2).replace('.', ',') + ' Go';
const quand = ms => { if (!ms) return ''; const d = new Date(ms), j = d.toISOString().slice(0, 10); return j === today() ? 'aujourd\'hui ' + d.toTimeString().slice(0, 5) : rel(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`); };
function cheminRelatif(dir, c) {
  const segs = c.startsWith('/') ? [] : dir.split('/').filter(Boolean);
  for (const s of c.split('/')) { if (s === '..') segs.pop(); else if (s && s !== '.') segs.push(s); }
  return segs.join('/');
}

/* ---------- icônes propres à l'onglet ---------- */
const IC = {
  dossier: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.2A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
  dossierPlus: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.2A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5zM12 10.5v5.5M9.25 13.25h5.5',
  fichier: 'M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4',
  note: 'M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9.5 12h5M9.5 15.5h5',
  texte: 'M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9.5 12.5l-1.5 1.5 1.5 1.5M14.5 12.5l1.5 1.5-1.5 1.5',
  image: 'M4 5.5h16v13H4zM4 15.5l4.5-4.5 4 4 2.5-2.5 5 5M15.5 9.5h.01',
  video: 'M4 6.5h11v11H4zM15 10.5l5-3v9l-5-3',
  audio: 'M9 17.5V6l10-2v11.5M9 17.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0zM19 15.5a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z',
  pdf: 'M6.5 3.5h7.5l4 4v13h-11.5zM14 3.5v4h4M9 13.5h1.5a1.25 1.25 0 0 1 0 2.5H9v-2.5zM9 16v1.5',
  d3: 'M12 3.5l8 4.5v8l-8 4.5-8-4.5V8zM4 8l8 4.5L20 8M12 12.5V21',
  chev: 'M9.5 6.5l5.5 5.5-5.5 5.5',
  more: 'M6 12h.01M12 12h.01M18 12h.01',
  graphe: 'M8 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM20 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM14 18a2 2 0 1 1-4 0 2 2 0 1 1 4 0zM7 8.8l4 7.4M17 7.8l-4 8.4M8 6.8l8-.6',
  dl: 'M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14',
  deplacer: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.2A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5zM9 13.5h6M12.5 11l2.5 2.5-2.5 2.5',
  source: 'M9 7.5l-4.5 4.5L9 16.5M15 7.5l4.5 4.5-4.5 4.5',
  oeil: 'M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
};
function ic(nom, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('class', 'ico sm ' + cls);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', IC[nom] || IC.fichier); svg.append(p);
  return svg;
}
const icFichier = e => { const g = e.dir ? 'dossier' : genre(e.nom); return h('span', { class: 'fi-ic ' + g }, ic(g === 'autre' ? 'fichier' : g)); };

/* ---------- état (mémoire de la page seulement) ---------- */
const ouverts = new Set(['Documents', 'Documents/Notes']);
const listes = new Map();
const brouillons = new Map();   // chemin → { contenu, hash } : texte pas encore enregistré (coupure réseau, conflit)
let idx = { notes: [], fichiers: [], dossiers: [], rw: ['Documents', 'Impression3D'], racineNotes: 'Documents/Notes' };
let courant = null, recherche = '', focusTitre = false;

const modifiable = p => idx.rw.includes(p.split('/')[0]) && p.includes('/');
const creable = d => !!d && idx.rw.includes(d.split('/')[0]);
export const aller = p => { location.hash = p ? '#/fichiers/f/' + enc(p) : '#/fichiers'; };
function route() {
  const r = location.hash.replace(/^#\/?fichiers\/?/, '');
  if (r.startsWith('f/')) { let p = r.slice(2); try { p = decodeURIComponent(p); } catch {} return { type: 'f', p }; }
  if (r === 'corbeille') return { type: r };
  return { type: 'accueil' };
}

addEventListener('visibilitychange', () => { if (document.hidden) courant?.flush(); });
addEventListener('pagehide', () => courant?.flush());

export async function render(root, ctx) {
  if (courant) { const c = courant; courant = null; await c.fermer(); }
  if (CLOUD) { root.append(h('div', { class: 'card' }, empty('Disponible sur le serveur', 'Ouvre Atrium par l\'adresse Tailscale du serveur pour parcourir le disque.'))); return; }
  const rt = route();
  if (rt.type === 'f') { const s = rt.p.split('/'); for (let i = 1; i < s.length; i++) ouverts.add(s.slice(0, i).join('/')); }
  const [ix] = await Promise.all([get(API + 'index'), chargerArbre()]);
  idx = ix;
  const ouvert = rt.type !== 'accueil';
  const principal = h('div', { class: 'fi-main' });
  const estDossier = rt.type === 'f' && idx.dossiers.includes(rt.p);
  const ici = rt.type === 'f' ? (estDossier ? rt.p : parentDe(rt.p)) : '';
  root.append(
    h('div', { class: ouvert ? 'fi-cache-mobile' : '' }, barreOnglets('fichiers', null, { ligne: true })),
    h('div', { class: 'head fi-head' + (ouvert ? ' fi-cache-mobile' : '') },
      h('div', null, h('div', { class: 'eyebrow' }, 'Réglages › Fichiers'), h('h1', null, 'Fichiers du serveur'),
        h('p', null, `${idx.notes.length} note${idx.notes.length > 1 ? 's' : ''} · ${idx.rw.join(' et ')} modifiables, le reste en lecture seule`)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn pri', onclick: () => nouvelleNote(creable(ici) ? ici : idx.racineNotes) }, icon('plus', 'sm'), 'Nouvelle note'))),
    h('div', { class: 'fi' + (ouvert ? ' ouvert' : '') }, panneauArbre(ctx, rt), principal));
  try {
    if (rt.type === 'corbeille') await vueCorbeille(principal, ctx);
    else if (rt.type === 'f') await vueChemin(principal, rt.p, ctx);
    else vueAccueil(principal);
  } catch (e) {
    principal.replaceChildren(h('div', { class: 'card' }, retour(), empty('Impossible d\'ouvrir', e.message)));
  }
}

async function chargerArbre() {
  await Promise.all(['', ...ouverts].map(async p => {
    try { listes.set(p, await get(API + 'liste?p=' + enc(p))); } catch (e) { if (e.status) { ouverts.delete(p); listes.delete(p); } else throw e; }
  }));
}

/* ---------- arborescence + recherche ---------- */
function panneauArbre(ctx, rt) {
  const actuel = rt.type === 'f' ? rt.p : null;
  const arbre = h('div', { class: 'fi-arbre' });
  const res = h('div', { class: 'fi-arbre fi-res' });
  const champ = h('input', { type: 'search', placeholder: 'Rechercher un titre…', value: recherche, enterkeyhint: 'go',
    oninput: () => { recherche = champ.value; chercher(); },
    onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); res.querySelector('.fi-row')?.click(); } else if (e.key === 'Escape') { champ.value = recherche = ''; chercher(); } } });
  const dessiner = () => arbre.replaceChildren(...branche('', 0));
  function branche(p, prof) {
    const l = listes.get(p);
    if (!l) return [];
    const out = [];
    for (const e of l.entrees) {
      const o = e.dir && ouverts.has(e.p);
      out.push(ligne(e, prof, o));
      if (o) out.push(...branche(e.p, prof + 1));
    }
    if (!l.entrees.length && prof) out.push(h('div', { class: 'fi-row vide', style: { paddingLeft: 26 + prof * 14 + 'px' } }, 'Vide'));
    return out;
  }
  function ligne(e, prof, o) {
    return h('div', { class: 'fi-row' + (e.p === actuel ? ' on' : '') + (o ? ' open' : ''), style: { paddingLeft: 4 + prof * 14 + 'px' }, title: e.p,
      onclick: async () => {
        if (!e.dir) return aller(e.p);
        if (o) ouverts.delete(e.p);
        else {
          try { listes.set(e.p, await get(API + 'liste?p=' + enc(e.p))); ouverts.add(e.p); }
          catch (err) { toast(err.message, { bad: true }); }
        }
        dessiner();
      } },
      e.dir ? ic('chev', 'chev') : h('span', { class: 'chev' }),
      icFichier(e),
      h('span', { class: 'nom' }, e.dir ? e.nom : genre(e.nom) === 'note' ? sansMd(e.nom) : e.nom),
      h('button', { class: 'plus', title: 'Actions', 'aria-label': 'Actions', onclick: ev => { ev.stopPropagation(); actions(e.p, e.dir, ctx); } }, ic('more')));
  }
  function chercher() {
    const brutQ = recherche.trim(), q = norm(brutQ);
    arbre.hidden = !!q; res.hidden = !q;
    if (!q) return;
    const sc = [];
    const voir = (p, dir) => { const n = norm(sansMd(nomDe(p))), i = n.indexOf(q); if (i >= 0) sc.push({ p, dir, s: (i === 0 ? 0 : 1) + (dir ? .7 : /\.md$/i.test(p) ? 0 : .4) + n.length / 1000 }); };
    for (const n of idx.notes) voir(n.p, false);
    for (const f of idx.fichiers) voir(f, false);
    for (const d of idx.dossiers) voir(d, true);
    sc.sort((a, b) => a.s - b.s);
    res.replaceChildren(
      ...(sc.length ? [] : [h('div', { class: 'hint fi-aucun' }, 'Aucun titre ne correspond.')]),
      ...sc.slice(0, 60).map(r => h('div', { class: 'fi-row' + (r.p === actuel ? ' on' : ''), title: r.p, onclick: () => aller(r.p) },
        icFichier({ dir: r.dir, nom: nomDe(r.p) }), h('span', { class: 'nom' }, sansMd(nomDe(r.p)), h('small', null, parentDe(r.p))))),
      h('div', { class: 'fi-row fi-creer', onclick: () => nouvelleNote(idx.racineNotes, brutQ) }, icon('plus', 'sm'), h('span', { class: 'nom' }, `Créer « ${brutQ} »`)));
  }
  dessiner(); chercher();
  // l'élément ouvert reste visible dans l'arbre (qui défile seul sur ordinateur)
  requestAnimationFrame(() => { const on = arbre.querySelector('.on'), s = on?.closest('.fi-side'); if (on && s && s.scrollHeight > s.clientHeight) s.scrollTop = on.offsetTop - s.clientHeight / 2; });
  return h('aside', { class: 'card fi-side' },
    h('label', { class: 'fi-cherche' }, icon('search', 'sm'), champ),
    res, arbre,
    h('div', { class: 'fi-pied' },
      h('a', { href: '#/fichiers/corbeille' }, icon('trash', 'sm'), 'Corbeille'),
      h('button', { class: 'btn sm ghost icon', title: 'Nouveau dossier dans ' + idx.racineNotes.split('/')[0], onclick: () => nouveauDossier(idx.racineNotes.split('/')[0], ctx) }, ic('dossierPlus'))));
}

/* ---------- opérations ---------- */
async function nouvelleNote(dossier, nom) {
  try {
    await courant?.flush();
    const n = await send('POST', API + 'note', { dossier: dossier || idx.racineNotes, nom: nom || 'Sans titre', unique: true }, 'fichiers');
    focusTitre = !nom;
    recherche = '';
    aller(n.p);
  } catch (e) { toast(e.message, { bad: true }); }
}
function nouveauDossier(parent, ctx) {
  formModal({ title: 'Nouveau dossier', submit: 'Créer', fields: [{ key: 'nom', label: 'Nom du dossier dans ' + parent, required: true }],
    onSubmit: async v => {
      const r = await send('POST', API + 'dossier', { p: parent + '/' + v.nom.trim() }, 'fichiers');
      ouverts.add(parent); ouverts.add(r.p);
      ctx.refresh();
    } });
}
/* choix à trois issues : true / false / null (annuler) */
function choix(titre, message, oui, non) {
  return new Promise(res => {
    let m;
    const fin = v => { m.close(); res(v); };
    m = modal({ title: titre, body: h('div', { class: 'preview' }, message),
      foot: h('div', { class: 'fi-choix' }, h('button', { class: 'btn pri block', onclick: () => fin(true) }, oui),
        h('button', { class: 'btn block', onclick: () => fin(false) }, non), h('button', { class: 'btn ghost block', onclick: () => fin(null) }, 'Annuler')) });
  });
}
async function renommerFlux(de, vers, ctx) {
  if (de === vers) return;
  const rl = await get(API + 'retroliens?p=' + enc(de));
  let liens = false;
  if (rl.length) {
    const noms = rl.slice(0, 5).map(x => sansMd(nomDe(x.p))).join(', ') + (rl.length > 5 ? '…' : '');
    const c = await choix('Mettre à jour les liens ?',
      `${rl.length} note${rl.length > 1 ? 's pointent' : ' pointe'} vers « ${sansMd(nomDe(de))} » (${noms}). Remplacer ces liens [[ ]] par le nouveau nom « ${sansMd(nomDe(vers))} » ?`,
      'Renommer et mettre à jour', 'Renommer sans toucher aux liens');
    if (c === null) return false;
    liens = c;
  }
  await courant?.flush();
  const r = await send('POST', API + 'renommer', { de, vers, liens }, 'fichiers');
  toast((nomDe(de) === nomDe(vers) ? 'Déplacé' : 'Renommé') + (r.notesMaj ? ` · liens mis à jour dans ${r.notesMaj} note${r.notesMaj > 1 ? 's' : ''}` : ''));
  for (const o of [...ouverts]) if (o === de || o.startsWith(de + '/')) { ouverts.delete(o); ouverts.add(r.p + o.slice(de.length)); }
  const avant = location.hash;
  const rt = route();
  if (rt.type === 'f' && (rt.p === de || rt.p.startsWith(de + '/'))) aller(r.p + rt.p.slice(de.length));
  if (location.hash === avant) ctx.refresh();
  return true;
}
function renommerDialogue(p, dir, ctx) {
  const n = nomDe(p), note = !dir && /\.md$/i.test(n);
  formModal({ title: 'Renommer', submit: 'Renommer',
    fields: [{ key: 'nom', label: dir ? 'Nom du dossier' : note ? 'Titre de la note' : 'Nom du fichier', required: true, hint: !dir && !note ? 'L\'extension .' + ext(n) + ' doit rester.' : null }],
    values: { nom: note ? sansMd(n) : n },
    onSubmit: async v => { let x = v.nom.trim(); if (note && !/\.md$/i.test(x)) x += '.md'; await renommerFlux(p, parentDe(p) + '/' + x, ctx); } });
}
function deplacerDialogue(p, dir, ctx) {
  const options = idx.dossiers.filter(d => creable(d) && !(dir && (d === p || d.startsWith(p + '/'))));
  formModal({ title: 'Déplacer « ' + sansMd(nomDe(p)) + ' »', submit: 'Déplacer',
    fields: [{ key: 'dossier', label: 'Vers le dossier', type: 'list', options, required: true, hint: 'Dans Documents ou Impression3D.' }],
    values: { dossier: parentDe(p) },
    onSubmit: async v => { const d = v.dossier.trim().replace(/^\/+|\/+$/g, ''); await renommerFlux(p, d + '/' + nomDe(p), ctx); } });
}
async function jeter(p, dir, ctx) {
  if (!await confirmBox('Mettre à la corbeille ?', `« ${sansMd(nomDe(p))} »${dir ? ' et tout son contenu' : ''} part dans la corbeille du disque. Rien n'est supprimé définitivement : Fichiers › Corbeille pour le restaurer.`, { ok: 'Mettre à la corbeille', danger: true })) return;
  try {
    if (courant?.p === p) { const c = courant; courant = null; await c.fermer(); }
    const r = await send('POST', API + 'corbeille', { p }, 'fichiers');
    toast('Mis à la corbeille', { action: { label: 'Annuler', fn: async () => { try { const x = await send('POST', API + 'restaurer', { id: r.id }, 'fichiers'); aller(x.p); } catch (e) { toast(e.message, { bad: true }); } } } });
    const rt = route();
    if (rt.type === 'f' && (rt.p === p || rt.p.startsWith(p + '/'))) aller(parentDe(p)); else ctx.refresh();
  } catch (e) { toast(e.message, { bad: true }); }
}
function actions(p, dir, ctx) {
  const rw = modifiable(p), ici = dir && creable(p);
  let m;
  const b = (lib, ico, fn, cls = '') => h('button', { class: 'btn block ' + cls, onclick: () => { m.close(); fn(); } }, ico, lib);
  m = modal({ title: (dir ? nomDe(p) : sansMd(nomDe(p))) || 'Disque',
    body: h('div', { class: 'fi-menu' },
      h('div', { class: 'hint' }, p),
      b(dir ? 'Ouvrir le dossier' : 'Ouvrir', ic(dir ? 'dossier' : 'fichier'), () => aller(p)),
      ici ? b('Nouvelle note ici', ic('note'), () => nouvelleNote(p)) : null,
      ici ? b('Nouveau dossier ici', ic('dossierPlus'), () => nouveauDossier(p, ctx)) : null,
      rw ? b('Renommer', icon('edit', 'sm'), () => renommerDialogue(p, dir, ctx)) : null,
      rw ? b('Déplacer', ic('deplacer'), () => deplacerDialogue(p, dir, ctx)) : null,
      !dir ? h('a', { class: 'btn block', href: brut(p, true), download: nomDe(p), onclick: () => m.close() }, ic('dl'), 'Télécharger') : null,
      rw ? b('Mettre à la corbeille', icon('trash', 'sm'), () => jeter(p, dir, ctx), 'ghost danger') : null,
      null),
    foot: h('div', { class: 'foot' }, h('div', { class: 'r' }, h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Fermer'))) });
}

/* ---------- en-têtes ---------- */
const retour = () => h('a', { class: 'btn sm ghost fi-retour', href: '#/fichiers' }, icon('left', 'sm'), 'Fichiers');
function fil(p) {
  const s = p.split('/');
  const out = [h('a', { href: '#/fichiers' }, 'Disque')];
  s.forEach((x, i) => {
    out.push(h('span', { class: 'sep' }, '/'));
    out.push(i < s.length - 1 ? h('a', { href: '#/fichiers/f/' + enc(s.slice(0, i + 1).join('/')) }, x) : h('b', null, i === s.length - 1 && /\.md$/i.test(x) ? sansMd(x) : x));
  });
  return h('div', { class: 'fi-fil' }, ...out);
}
const boutonActions = (p, dir, ctx) => h('button', { class: 'btn sm ghost icon', title: 'Actions', 'aria-label': 'Actions', onclick: () => actions(p, dir, ctx) }, ic('more'));

async function vueChemin(principal, p, ctx) {
  if (/\.md$/i.test(p)) return vueNote(principal, p, ctx);
  const st = await get(API + 'etat?p=' + enc(p));
  return st.dir ? vueDossier(principal, p, ctx) : vueFichier(principal, p, st, ctx);
}

/* ---------- accueil : notes récentes ---------- */
function vueAccueil(principal) {
  const rec = [...idx.notes].sort((a, b) => b.m - a.m).slice(0, 14);
  principal.append(h('div', { class: 'card' },
    h('div', { class: 'ch' }, h('h3', null, 'Notes récentes'), h('span', { class: 'sub' }, idx.racineNotes)),
    rec.length ? h('div', { class: 'list' }, rec.map(n => h('a', { class: 'li click fi-li', href: '#/fichiers/f/' + enc(n.p) },
      h('span', { class: 'fi-ic note' }, ic('note')),
      h('div', { class: 'main' }, h('div', { class: 't' }, sansMd(nomDe(n.p))), h('div', { class: 'm' }, parentDe(n.p))),
      h('span', { class: 'hint' }, quand(n.m)))))
      : empty('Aucune note', 'Crée la première avec « Nouvelle note ».'),
    h('p', { class: 'hint fi-aide' }, 'Les notes sont de simples fichiers Markdown (.md), lisibles par Obsidian. ',
      'Écris [[Nom d\'une note]] pour la relier ; les rétroliens apparaissent sous chaque note.')));
}

/* ---------- dossier ---------- */
async function vueDossier(principal, p, ctx) {
  const l = await get(API + 'liste?p=' + enc(p));
  const ici = creable(p);
  principal.append(h('div', { class: 'card' },
    h('div', { class: 'fi-barre' }, retour(), fil(p), h('div', { class: 'fi-actions' },
      ici ? h('button', { class: 'btn sm', onclick: () => nouvelleNote(p) }, icon('plus', 'sm'), 'Note') : null,
      ici ? h('button', { class: 'btn sm', onclick: () => nouveauDossier(p, ctx) }, ic('dossierPlus'), 'Dossier') : null,
      boutonActions(p, true, ctx))),
    h('div', { class: 'hint fi-meta' }, `${l.entrees.length} élément${l.entrees.length > 1 ? 's' : ''}` + (ici ? '' : ' · lecture seule')),
    l.entrees.length ? h('div', { class: 'list' }, l.entrees.map(e => h('a', { class: 'li click fi-li', href: '#/fichiers/f/' + enc(e.p) },
      icFichier(e),
      h('div', { class: 'main' }, h('div', { class: 't' }, e.dir ? e.nom : genre(e.nom) === 'note' ? sansMd(e.nom) : e.nom)),
      h('span', { class: 'hint fi-taille' }, e.dir ? '' : taille(e.taille)),
      h('span', { class: 'hint fi-date' }, quand(e.mtime))))) : empty('Dossier vide', ici ? 'Crée une note ou un dossier ici.' : '')));
}

/* ---------- fichier (aperçu) ---------- */
async function vueFichier(principal, p, st, ctx) {
  const nom = nomDe(p), g = genre(nom), url = brut(p);
  const sans = msg => h('div', { class: 'fi-info' }, ic(g === 'autre' ? 'fichier' : g, 'gros'), h('p', null, msg));
  let ap;
  if (g === 'image') ap = h('img', { class: 'fi-img', src: url, alt: nom, onerror: e => e.target.replaceWith(sans(ext(nom).startsWith('hei') ? 'Ce navigateur n\'affiche pas le HEIC (Safari oui). Télécharge-le pour le voir.' : 'Aperçu impossible pour cette image.')) });
  else if (g === 'video') ap = h('video', { class: 'fi-video', src: url, controls: true, playsinline: true, preload: 'metadata', onerror: e => e.target.replaceWith(sans('Ce navigateur ne lit pas ce format vidéo (les .mov HEVC passent sur Safari). Télécharge-la pour la voir.')) });
  else if (g === 'audio') ap = h('audio', { class: 'fi-audio', src: url, controls: true, preload: 'metadata' });
  else if (g === 'pdf') ap = h('div', null, h('iframe', { class: 'fi-pdf', src: url, title: nom }), h('p', { class: 'hint' }, h('a', { href: url, target: '_blank', rel: 'noopener' }, 'Ouvrir le PDF dans un onglet')));
  else if (g === 'texte') {
    try { const t = await get(API + 'texte?p=' + enc(p)); ap = h('pre', { class: 'fi-texte' }, t.texte + (t.tronque ? '\n\n… (fichier tronqué à l\'affichage)' : '')); }
    catch (e) { ap = sans(e.message); }
  } else ap = sans('Pas d\'aperçu pour ce type de fichier.');
  principal.append(h('div', { class: 'card' },
    h('div', { class: 'fi-barre' }, retour(), fil(p), h('div', { class: 'fi-actions' },
      h('a', { class: 'btn sm', href: brut(p, true), download: nom }, ic('dl'), 'Télécharger'), boutonActions(p, false, ctx))),
    h('div', { class: 'hint fi-meta' }, `${taille(st.taille)} · modifié ${quand(st.mtime)}` + (modifiable(p) ? '' : ' · lecture seule')),
    h('div', { class: 'fi-apercu' }, ap)));
}

/* ---------- note : éditeur + rétroliens + enregistrement auto + conflits ---------- */
async function vueNote(principal, p, ctx) {
  const n = await get(API + 'note?p=' + enc(p));
  const st = { hash: n.hash, sale: false, enCours: false, encore: false, t: null, conflit: false, vivant: true };
  const indic = h('span', { class: 'fi-etat ok' }, n.rw ? 'Enregistré' : 'Lecture seule');
  const etat = (t, cls = '') => { indic.textContent = t; indic.className = 'fi-etat ' + cls; };
  const bandeau = h('div', { class: 'fi-conflit', hidden: true });
  let contenu = n.contenu, conflitAuDepart = false;
  const br = brouillons.get(p);
  if (br && n.rw && br.contenu !== n.contenu) { contenu = br.contenu; st.sale = true; conflitAuDepart = br.hash !== n.hash; }

  const ed = editeur({ contenu, rw: n.rw, liens: n.liens, onChange: modifie, onLien: l => suivreLien(l, p).catch(e => toast(e.message, { bad: true })),
    brut: q => brut(q), resoudreChemin: c => cheminRelatif(parentDe(p), c) });

  function modifie() {
    st.sale = true;
    brouillons.set(p, { contenu: ed.valeur(), hash: st.hash });
    if (st.conflit) return;
    etat('Modifié…');
    clearTimeout(st.t);
    st.t = setTimeout(enregistrer, 700);
  }
  async function enregistrer(force) {
    clearTimeout(st.t); st.t = null;
    if (st.enCours) { st.encore = true; return; }
    if (!st.sale && !force) return;
    st.enCours = true; st.sale = false;
    etat('Enregistrement…');
    const texte = ed.valeur();
    try {
      const r = await send('PUT', API + 'note', { p, contenu: texte, hash: st.hash, force: !!force }, 'fichiers');
      st.hash = r.hash; st.conflit = false; bandeau.hidden = true;
      if (st.sale) brouillons.set(p, { contenu: ed.valeur(), hash: st.hash }); else brouillons.delete(p);
      ed.setLiens(r.liens);
      if (force) toast('Ta version est enregistrée ; celle du disque est dans la corbeille.');
      etat(st.sale ? 'Modifié…' : 'Enregistré', st.sale ? '' : 'ok');
    } catch (e) {
      st.sale = true;
      if (e.data?.conflit) conflit(e.message, e.data.hash === null);
      else { etat('Échec, nouvel essai…', 'bad'); if (st.vivant && carte.isConnected) st.t = setTimeout(enregistrer, 5000); }
    } finally {
      st.enCours = false;
      if (st.encore) { st.encore = false; if (!st.conflit) enregistrer(); }
    }
  }
  function conflit(msg, disparue) {
    st.conflit = true;
    clearTimeout(st.t);
    etat('Conflit', 'bad');
    bandeau.replaceChildren(icon('x'),
      h('div', { class: 'main' }, h('b', null, msg), h('div', null, 'Ton texte reste affiché ici tant que tu n\'as pas choisi.')),
      h('div', { class: 'fi-actions' },
        disparue ? null : h('button', { class: 'btn sm', onclick: recharger }, 'Prendre la version du disque'),
        h('button', { class: 'btn sm pri', title: 'La version du disque part dans la corbeille', onclick: () => enregistrer(true) }, disparue ? 'Recréer avec mon texte' : 'Garder la mienne')));
    bandeau.hidden = false;
  }
  async function recharger() {
    if (!await confirmBox('Prendre la version du disque ?', 'Tes modifications non enregistrées de cette note seront perdues.', { ok: 'Prendre la version du disque', danger: true })) return;
    const x = await get(API + 'note?p=' + enc(p));
    st.hash = x.hash; st.sale = false; st.conflit = false; brouillons.delete(p);
    ed.remplacer(x.contenu, x.liens);
    bandeau.hidden = true; etat('Enregistré', 'ok');
  }

  // relecture du disque : la note peut être modifiée depuis un autre programme (Obsidian…) pendant qu'elle est ouverte ici
  const tic = setInterval(async () => {
    if (!carte.isConnected) { clearInterval(tic); return; }
    if (document.hidden || st.sale || st.enCours || st.conflit) return;
    try {
      const e = await get(API + 'etat?p=' + enc(p));
      if (e.hash === st.hash || st.sale || st.enCours) return;
      const x = await get(API + 'note?p=' + enc(p));
      if (st.sale || st.enCours) return;
      st.hash = x.hash;
      ed.remplacer(x.contenu, x.liens);
      toast('Note rechargée : elle a été modifiée ailleurs');
    } catch (e) {
      if (e.status === 404 && !st.conflit) { st.sale = true; brouillons.set(p, { contenu: ed.valeur(), hash: st.hash }); conflit('Cette note n\'existe plus sur le disque (supprimée ou renommée ailleurs).', true); }
    }
  }, 4000);

  courant = {
    p,
    async flush() {
      for (let i = 0; i < 100 && (st.enCours || (st.sale && !st.conflit)); i++) {
        if (!st.enCours) await enregistrer(); else await new Promise(r => setTimeout(r, 50));
        if (st.t && !st.enCours) break;   // échec : le brouillon reste en mémoire, nouvel essai à la réouverture
      }
    },
    async fermer() { await this.flush(); st.vivant = false; clearInterval(tic); clearTimeout(st.t); },
  };

  const titre = h('input', { class: 'fi-titre', value: sansMd(nomDe(p)), readOnly: !n.rw, spellcheck: false, 'aria-label': 'Titre de la note',
    onkeydown: e => {
      if (e.key === 'Enter') { e.preventDefault(); titre.blur(); }
      else if (e.key === 'Escape') { titre.value = sansMd(nomDe(p)); titre.blur(); }
    },
    onchange: async () => {
      const v = titre.value.trim();
      if (!v || v === sansMd(nomDe(p))) { titre.value = sansMd(nomDe(p)); return; }
      try { if (!await renommerFlux(p, parentDe(p) + '/' + v + '.md', ctx)) titre.value = sansMd(nomDe(p)); }
      catch (e) { toast(e.message, { bad: true }); titre.value = sansMd(nomDe(p)); }
    } });
  let enSource = false;
  const bSource = h('button', { class: 'btn sm ghost', title: 'Basculer entre le rendu direct et le Markdown brut (sélection de plusieurs lignes, gros copier-coller)',
    onclick: () => { enSource = ed.source(!enSource); bSource.replaceChildren(ic(enSource ? 'oeil' : 'source'), enSource ? 'Aperçu' : 'Source'); } }, ic('source'), 'Source');

  const retro = h('div', { class: 'fi-retro' }, h('div', { class: 'group-t' }, 'Rétroliens'), h('div', { class: 'hint' }, 'Chargement…'));
  get(API + 'retroliens?p=' + enc(p)).then(rl => {
    retro.replaceChildren(h('div', { class: 'group-t' }, 'Rétroliens', h('span', null, String(rl.length))),
      rl.length ? h('div', { class: 'list' }, rl.map(x => h('a', { class: 'li click fi-li', href: '#/fichiers/f/' + enc(x.p) },
        h('span', { class: 'fi-ic note' }, ic('note')),
        h('div', { class: 'main' }, h('div', { class: 't' }, sansMd(nomDe(x.p))), ...x.extraits.map(t => h('div', { class: 'm fi-extrait' }, t))))))
        : h('div', { class: 'hint' }, 'Aucune note ne pointe vers celle-ci. Écris [[' + sansMd(nomDe(p)) + ']] dans une autre note pour la relier.'));
  }).catch(() => retro.replaceChildren());

  const carte = h('div', { class: 'card fi-note' },
    h('div', { class: 'fi-barre' }, retour(), fil(p), h('div', { class: 'fi-actions' }, indic, bSource, boutonActions(p, false, ctx))),
    bandeau, titre, ed.el, retro);
  principal.append(carte);
  if (conflitAuDepart) conflit('Cette note a changé sur le disque pendant que ton texte attendait d\'être enregistré.', false);
  else if (st.sale) { etat('Modifié…'); st.t = setTimeout(enregistrer, 300); }
  if (focusTitre && n.rw) { focusTitre = false; requestAnimationFrame(() => { titre.focus(); titre.select(); }); }
}

async function suivreLien(l, depuis) {
  if (typeof l === 'object') return aller(cheminRelatif(parentDe(depuis), l.chemin));
  const r = await get(API + 'resoudre?l=' + enc(l) + '&depuis=' + enc(depuis));
  if (r.p) return aller(r.p);
  return creerDepuisLien(l);
}
async function creerDepuisLien(l) {
  const nom = nomDe(String(l).replace(/\.md$/i, '')).trim();
  if (!nom) return;
  if (!await confirmBox('Créer la note ?', `« ${nom} » n'existe pas encore. La créer dans ${idx.racineNotes} ?`, { ok: 'Créer la note' })) return;
  await courant?.flush();
  const n = await send('POST', API + 'note', { dossier: idx.racineNotes, nom }, 'fichiers');
  aller(n.p);
}

/* ---------- corbeille ---------- */
async function vueCorbeille(principal, ctx) {
  const items = await get(API + 'corbeille');
  principal.append(h('div', { class: 'card' },
    h('div', { class: 'fi-barre' }, retour(), h('h3', null, 'Corbeille'), h('span', { class: 'hint' }, String(items.length))),
    h('p', { class: 'hint fi-meta' }, 'Tout ce qu\'Atrium retire du disque reste ici (dossier caché .corbeille-atrium à la racine du disque). Rien n\'est supprimé définitivement.'),
    items.length ? h('div', { class: 'list' }, items.map(x => h('div', { class: 'li' },
      icFichier({ dir: !/\.[^/]+$/.test(x.p), nom: nomDe(x.p) }),
      h('div', { class: 'main' }, h('div', { class: 't' }, x.p), h('div', { class: 'm' }, (x.motif === 'conflit' ? 'ancienne version (conflit d\'enregistrement) · ' : '') + new Date(x.le).toLocaleString('fr-FR'))),
      h('button', { class: 'btn sm', onclick: async () => {
        try { const r = await send('POST', API + 'restaurer', { id: x.id }, 'fichiers'); toast('Restauré : ' + r.p); ctx.refresh(); }
        catch (e) { toast(e.message, { bad: true }); }
      } }, 'Restaurer')))) : empty('Corbeille vide', '')));
}
