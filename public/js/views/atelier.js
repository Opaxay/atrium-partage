/* Atelier — projets d'impression 3D .
   À gauche les projets ; pour le projet choisi : son nom, puis côte à côte la présentation 3D (modèle assemblé) et l'atelier circuits,
   de même taille, et dessous les pièces à acheter. Le détail des modèles (un par un) et les réglages CAO sont dans la CAO plein écran.
   Données : ~/Atrium/data/atelier/ (un JSON par projet + un dossier de modèles), via /api/atelier (lib/atelier.js). */
import { h, icon, eur, toast, empty, formModal, confirmBox, rel } from '../ui.js';
import { get, send } from '../api.js';

const A = '/api/atelier';
const STATUTS = [['idee', 'Idée'], ['conception', 'Conception'], ['impression', 'Impression'], ['montage', 'Montage'], ['fini', 'Terminé']];
const LIB_STATUT = Object.fromEntries(STATUTS);
const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const taille = o => o < 1048576 ? Math.max(1, Math.round(o / 1024)) + ' Ko' : nf1.format(o / 1048576) + ' Mo';
const brut = (p, f, extra = '') => `${A}/${p.id}/brut?f=${encodeURIComponent(f)}${extra}`;

let etat = { liste: [], imprimante: null, cao: false, projet: null };
let vue3d = null, ctxVue = null;

const choisi = () => sessionStorage.getItem('atl-projet');
const choisir = id => { if (id) sessionStorage.setItem('atl-projet', id); else sessionStorage.removeItem('atl-projet'); };

export async function render(root, ctx) {
  ctxVue = ctx;
  const l = await get(A);
  etat.liste = l.items; etat.imprimante = l.imprimante; etat.cao = l.cao;
  let id = choisi();
  if (!l.items.some(x => x.id === id)) id = l.items[0]?.id || null;
  choisir(id);
  etat.projet = id ? await get(`${A}/${id}`) : null;

  root.className = 'atl';
  root.append(
    h('div', { class: 'head atl-head' },
      h('div', null, h('h1', null, 'Atelier')),
      h('div', { class: 'actions' },
        h('button', { class: 'atl-imp', title: 'Imprimante et volume d\'impression', onclick: () => imprimanteForm() },
          h('i', { class: 'led' }), h('span', null, h('b', null, etat.imprimante.court || ''), ' ', etat.imprimante.nom),
          h('small', null, etat.imprimante.volume.join(' × ') + ' mm')),
        h('button', { class: 'btn pri atl-pri', onclick: () => projetForm(null) }, icon('plus', 'sm'), 'Projet'))));

  if (!etat.liste.length) {
    root.append(h('div', { class: 'card atl-vide' },
      h('div', { class: 'atl-peg' }),
      empty('Aucun projet dans l\'atelier', 'Crée ton premier projet : modèle 3D, pièces à acheter, CAO et circuits au même endroit.'),
      h('button', { class: 'btn pri atl-pri', onclick: () => projetForm(null) }, icon('plus', 'sm'), 'Nouveau projet')));
    return;
  }

  const p = etat.projet;
  root.append(h('div', { class: 'atl-wrap' },
    h('aside', { class: 'card atl-projets', id: 'atl-projets' }, listeProjets()),
    h('section', { class: 'atl-centre' },
      h('div', { class: 'atl-titre atl-ptitre', id: 'atl-ptitre' }, titreProjet(p)),
      h('div', { class: 'atl-duo' },
        h('div', { class: 'card atl-vue' }, vueProjet(p)),
        h('div', { class: 'card atl-outil circ', id: 'atl-circ' }, carteCircuits(p))),
      h('div', { class: 'card atl-bom', id: 'atl-bom' }, nomenclature(p)))));
  chargerModele();
}

/* ======================= projets (sous-onglets à gauche) ======================= */
function listeProjets() {
  const id = etat.projet?.id;
  return [
    h('div', { class: 'ch' }, h('h3', null, 'Projets'), h('span', { class: 'sub' }, String(etat.liste.length))),
    h('nav', { class: 'atl-tabs' }, etat.liste.map(x => h('button', {
      class: 'atl-tab' + (x.id === id ? ' on' : ''), title: x.nom,
      onclick: () => { if (x.id !== id) { choisir(x.id); ctxVue.refresh(); } } },
      h('i', { class: 'led', style: { '--c': x.couleur || null } }),
      h('span', { class: 'main' }, h('span', { class: 't' }, x.nom),
        h('span', { class: 'm' }, LIB_STATUT[x.statut] || 'Idée', x.aAcheter ? ` · ${x.aAcheter} à acheter` : '')),
      x.id === id ? h('span', { class: 'acts' },
        h('span', { class: 'btn sm icon ghost', role: 'button', title: 'Renommer / modifier', onclick: e => { e.stopPropagation(); projetForm(etat.projet); } }, icon('edit', 'sm'))) : null))),
    h('button', { class: 'btn block atl-add', onclick: () => projetForm(null) }, icon('plus', 'sm'), 'Nouveau projet'),
  ];
}

function projetForm(p) {
  const m = formModal({
    title: p ? 'Modifier le projet' : 'Nouveau projet',
    values: p ? { nom: p.nom, statut: p.statut || 'idee', couleur: p.couleur || '' } : { nom: '', statut: 'idee', couleur: '' },
    fields: [
      { key: 'nom', label: 'Nom', required: true, placeholder: 'ex. Bras robot 4 axes' },
      { key: 'statut', label: 'Étape', type: 'seg', options: STATUTS },
      { key: 'couleur', label: 'Couleur du filament (repère)', type: 'select', options: [['', 'Turquoise'], ['#D9DCE0', 'Blanc'], ['#3A3D42', 'Noir'], ['#9A6A45', 'Bois'], ['#F2994A', 'Orange'], ['#8C7BF0', 'Violet']] },
    ],
    onSubmit: async v => {
      if (p) { await send('PUT', `${A}/${p.id}`, { nom: v.nom, statut: v.statut, couleur: v.couleur || null }, 'atelier'); toast('Projet mis à jour'); }
      else {
        const n = await send('POST', A, { nom: v.nom }, 'atelier');
        if (v.statut !== 'idee' || v.couleur) await send('PUT', `${A}/${n.id}`, { statut: v.statut, couleur: v.couleur || null }, 'atelier');
        choisir(n.id); toast(`« ${n.nom} » créé`);
      }
      ctxVue.refresh();
    },
  });
  // suppression : bouton à part, qui montre le contenu exact de ce qui part à la corbeille
  if (p) m.box.querySelector('.foot')?.prepend(h('button', { type: 'button', class: 'btn ghost danger', onclick: () => supprimerProjet(p, m) }, icon('trash', 'sm'), 'Supprimer'));
}

async function supprimerProjet(p, m) {
  const pieces = p.pieces || [], fichiers = p.fichiers || [], comp = (p.circuit?.composants || []).length;
  const ok = await confirmBox(`Supprimer « ${p.nom} » ?`, h('div', null,
    h('p', null, 'Le projet part dans la corbeille de l\'atelier (~/Atrium/data/atelier/.corbeille) : rien n\'est effacé du disque. Il contient :'),
    h('ul', null,
      h('li', null, `${fichiers.length} modèle${fichiers.length > 1 ? 's' : ''} 3D${fichiers.length ? ' : ' + fichiers.map(f => f.nom).join(', ') : ''}`),
      h('li', null, `${pieces.length} pièce${pieces.length > 1 ? 's' : ''} à acheter${pieces.length ? ' : ' + pieces.map(x => x.nom).join(', ') : ''}`),
      h('li', null, `script CAO (${(p.cad?.script || '').split('\n').length} lignes)`),
      h('li', null, `circuit : ${comp} composant${comp > 1 ? 's' : ''}`))), { ok: 'Mettre à la corbeille', danger: true });
  if (!ok) return;
  await send('DELETE', `${A}/${p.id}`, {}, 'atelier');
  m.close();
  choisir(null);
  toast(`« ${p.nom} » mis à la corbeille de l'atelier`);
  ctxVue.refresh();
}

function imprimanteForm() {
  const i = etat.imprimante;
  formModal({
    title: 'Imprimante',
    values: { nom: i.nom, x: i.volume[0], y: i.volume[1], z: i.volume[2], buse: i.buse },
    fields: [
      { key: 'nom', label: 'Modèle', required: true },
      { key: 'x', label: 'Volume X (mm)', type: 'number', half: true }, { key: 'y', label: 'Volume Y (mm)', type: 'number', half: true },
      { key: 'z', label: 'Volume Z (mm)', type: 'number', half: true }, { key: 'buse', label: 'Buse (mm)', type: 'number', half: true },
    ],
    onSubmit: async v => {
      etat.imprimante = await send('PUT', `${A}/imprimante`, { nom: v.nom, volume: [+v.x, +v.y, +v.z], buse: +v.buse }, 'atelier');
      ctxVue.refresh();
    },
  });
}

/* ======================= vue 3D du projet ======================= */
function sources(p) {
  const s = [];
  if (p.cad?.dernier?.ok && p.cad.visible !== false) s.push({ nom: 'Modèle CAO', url: brut(p, 'cad/modele.glb', '&t=' + encodeURIComponent(p.cad.dernier.le)), type: 'glb', cao: true });
  for (const f of p.fichiers || []) if (f.visible !== false) s.push({ nom: f.nom, url: brut(p, f.vue || f.fichier), type: f.vue ? 'glb' : f.type, couleur: f.couleur, rx: f.rx || 0 });
  return s;
}

function titreProjet(p) {
  return [h('i', { class: 'led', style: { '--c': p.couleur || null } }), h('h2', null, p.nom), h('span', { class: 'tag atl-tag' }, LIB_STATUT[p.statut] || 'Idée')];
}

function vueProjet(p) {
  const zone = h('div', { class: 'atl-3d', id: 'atl-3d' });
  zone.addEventListener('dragover', e => { e.preventDefault(); zone.classList.add('drop'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('drop'));
  zone.addEventListener('drop', e => { e.preventDefault(); zone.classList.remove('drop'); televerser([...e.dataTransfer.files], { charge: document.getElementById('atl-charge'), apres: redessinerVue }); });
  const bouton = (ic, titre, fn) => h('button', { class: 'atl-ib', title: titre, onclick: fn }, icon(ic, 'sm'));
  const vide = !sources(p).length;
  zone.append(
    h('div', { class: 'atl-hud tl' },
      bouton('fit', 'Recadrer', () => vue3d?.cadrer()),
      h('span', { class: 'atl-sep' }),
      ...[['iso', 'Iso'], ['face', 'Face'], ['dessus', 'Dessus'], ['droite', 'Côté']].map(([k, l]) => h('button', { class: 'atl-ib txt', onclick: () => vue3d?.vue(k) }, l))),
    h('div', { class: 'atl-hud tr' }, h('button', { class: 'atl-ib txt atl-cao-go', title: 'CAO de précision : modèles un par un, coupes, mesures, paramètres', onclick: () => ouvrirCao() }, icon('expand', 'sm'), 'CAO')),
    h('div', { class: 'atl-charge', id: 'atl-charge' }, vide ? 'Glisse un STL, 3MF, OBJ, GLB ou STEP ici, ou ouvre la CAO.' : ''));
  return [zone];
}

/* liste des modèles un par un (dans la CAO plein écran) : afficher / masquer, pivoter, couleur, télécharger, retirer, importer */
function listeModeles(conteneur, { charge, apres }) {
  const dessiner = () => {
    const p = etat.projet, fichiers = p.fichiers || [];
    const suite = async () => { dessiner(); await apres?.(); };
    const input = h('input', { type: 'file', multiple: true, accept: '.stl,.3mf,.obj,.glb,.gltf,.step,.stp', hidden: true,
      onchange: e => { televerser([...e.target.files], { charge, apres: suite }); e.target.value = ''; } });
    conteneur.replaceChildren(
      h('div', { class: 'atl-prow' }, input, h('button', { class: 'btn sm atl-pri', onclick: () => input.click() }, icon('plus', 'sm'), 'Importer'),
        h('span', { class: 'hint' }, 'STL, 3MF, OBJ, GLB, STEP')),
      p.cad?.dernier?.ok ? puce({ nom: 'Modèle CAO', cao: true, visible: p.cad.visible !== false, meta: `${p.cad.dernier.pieces?.length || 1} pièce(s) · régénéré ${rel(p.cad.dernier.le.slice(0, 10))}` }, p, suite) : null,
      ...fichiers.map(f => puce(f, p, suite)),
      !fichiers.length && !p.cad?.dernier?.ok ? h('p', { class: 'hint' }, 'Aucun modèle pour l\'instant : importe un fichier ou génère le script (onglet Paramètres).') : null);
  };
  dessiner();
  return dessiner;
}

function puce(f, p, apres) {
  const maj = async champs => {
    if (f.cao) await send('PUT', `${A}/${p.id}`, { cadVisible: champs.visible }, 'atelier');
    else await send('PUT', `${A}/${p.id}`, { fichiers: { [f.id]: champs } }, 'atelier');
    etat.projet = await get(`${A}/${p.id}`); apres();
  };
  const couleur = h('input', { type: 'color', value: f.couleur || '#2FD3C6', title: 'Couleur dans la vue', onchange: e => maj({ couleur: e.target.value }) });
  return h('div', { class: 'atl-puce' + (f.visible === false ? ' off' : '') + (f.cao ? ' cao' : '') },
    f.cao ? h('i', { class: 'atl-ic cao' }, 'CAO') : h('label', { class: 'atl-ic', style: { background: f.couleur || '#2FD3C6' } }, couleur),
    h('span', { class: 'main' }, h('span', { class: 't' }, f.nom),
      h('span', { class: 'm' }, f.cao ? f.meta : `${(f.type || '').toUpperCase()} · ${taille(f.taille || 0)}${f.vue ? ' · converti' : ''}`)),
    h('button', { class: 'btn sm icon ghost', title: f.visible === false ? 'Afficher' : 'Masquer', onclick: () => maj({ visible: f.visible === false }) }, icon(f.visible === false ? 'unlock' : 'lock', 'sm')),
    f.cao ? null : h('button', { class: 'btn sm icon ghost', title: 'Pivoter de 90° (axe X)', onclick: () => maj({ rx: ((f.rx || 0) + 90) % 360 }) }, icon('refresh', 'sm')),
    h('a', { class: 'btn sm icon ghost', title: 'Télécharger', href: f.cao ? brut(p, 'cad/modele.stl', '&dl=1') : brut(p, f.fichier, '&dl=1') }, icon('link', 'sm')),
    f.cao ? null : h('button', { class: 'btn sm icon ghost danger', title: 'Retirer ce fichier', onclick: async () => {
      if (!await confirmBox('Retirer ce modèle ?', `« ${f.nom} » (${(f.type || '').toUpperCase()}, ${taille(f.taille || 0)}) part dans la corbeille de l'atelier.`, { ok: 'Retirer', danger: true })) return;
      etat.projet = await send('DELETE', `${A}/${p.id}/fichiers/${f.id}`, {}, 'atelier'); apres();
    } }, icon('trash', 'sm')));
}

function redessinerVue() {
  const c = document.querySelector('.atl-vue');
  if (!c) return;
  vue3d?.liberer?.();
  c.replaceChildren(...vueProjet(etat.projet));
  document.getElementById('atl-ptitre')?.replaceChildren(...titreProjet(etat.projet));
  majOutils();
  chargerModele();
}

async function chargerModele(essai = 0) {
  const zone = document.getElementById('atl-3d');
  // au premier rendu, la vue n'est pas encore dans la page (app.js l'y place après render) : on attend qu'elle y soit
  if (!document.getElementById('atl-3d')) { if (essai < 120 && etat.projet) requestAnimationFrame(() => chargerModele(essai + 1)); return; }
  if (!zone || !etat.projet) return;
  const charge = document.getElementById('atl-charge');
  try {
    const { Atelier3D } = await import('../atelier/scene.js');
    if (!zone.isConnected) return;
    vue3d = new Atelier3D(zone, { imprimante: etat.imprimante });
    const s = sources(etat.projet);
    if (s.length) charge.textContent = 'Chargement du modèle…';
    await vue3d.charger(s);
    if (s.length) charge.textContent = '';
  } catch (e) {
    console.error(e);
    if (charge) charge.textContent = 'Vue 3D indisponible : ' + e.message;
  }
}

/* envoi des modèles (corps binaire brut ; STEP converti en GLB sur le serveur) */
async function televerser(files, { charge, apres } = {}) {
  const p = etat.projet; if (!p || !files.length) return;
  for (const f of files) {
    try {
      await new Promise((ok, ko) => {
        const x = new XMLHttpRequest();
        x.open('POST', `${A}/${p.id}/fichiers?nom=${encodeURIComponent(f.name)}`);
        x.setRequestHeader('Content-Type', 'application/octet-stream');
        x.upload.onprogress = e => { if (charge && e.lengthComputable) charge.textContent = `Envoi de ${f.name} : ${Math.round(e.loaded / e.total * 100)} %`; };
        x.upload.onload = () => { if (charge && /\.(step|stp)$/i.test(f.name)) charge.textContent = `Conversion STEP de ${f.name}…`; };
        x.onload = () => { let j = null; try { j = JSON.parse(x.responseText); } catch {} x.status < 300 ? ok(j) : ko(new Error((j && j.error) || 'Erreur ' + x.status)); };
        x.onerror = () => ko(new Error('Serveur injoignable'));
        x.send(f);
      });
      toast(`${f.name} ajouté`);
    } catch (e) { toast(`${f.name} : ${e.message}`, { bad: true }); }
  }
  if (charge) charge.textContent = '';
  etat.projet = await get(`${A}/${p.id}`);
  await apres?.();
  rafraichirListe();
}

async function rafraichirListe() {
  const l = await get(A); etat.liste = l.items;
  document.getElementById('atl-projets')?.replaceChildren(...listeProjets());
}

/* ======================= pièces à acheter ======================= */
function nomenclature(p) {
  const pieces = p.pieces || [];
  const total = pieces.reduce((a, x) => a + (x.prix || 0) * x.qte, 0);
  const reste = pieces.filter(x => !x.achete).reduce((a, x) => a + (x.prix || 0) * x.qte, 0);
  const faites = pieces.filter(x => x.achete).length;
  const enregistrer = async liste => {
    etat.projet = await send('PUT', `${A}/${p.id}`, { pieces: liste }, 'atelier');
    document.getElementById('atl-bom')?.replaceChildren(...nomenclature(etat.projet));
    rafraichirListe();
  };
  const hote = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return 'lien'; } };
  return [
    h('div', { class: 'ch' }, h('h3', null, 'Pièces à acheter'),
      h('div', { class: 'r' }, h('span', { class: 'sub' }, pieces.length ? `${faites}/${pieces.length} achetée${faites > 1 ? 's' : ''}` : 'aucune pour l\'instant'),
        h('button', { class: 'btn sm', onclick: () => pieceForm(null, pieces, enregistrer) }, icon('plus', 'sm'), 'Pièce'))),
    pieces.length ? h('div', { class: 'atl-bom-kpi' },
      h('div', null, h('span', null, 'Budget total'), h('b', null, eur(total))),
      h('div', null, h('span', null, 'Reste à acheter'), h('b', { class: reste ? 'atl-cyan' : '' }, eur(reste))),
      h('div', { class: 'atl-bom-bar' }, h('i', { style: { width: (pieces.length ? faites / pieces.length * 100 : 0) + '%' } })),
      h('button', { class: 'btn sm ghost', title: 'Copier la liste des pièces restantes', onclick: () => {
        const t = pieces.filter(x => !x.achete).map(x => `${x.qte} x ${x.nom}${x.prix != null ? ' (' + nf2.format(x.prix) + ' €)' : ''}${x.lien ? ' ' + x.lien : ''}`).join('\n');
        navigator.clipboard?.writeText(t).then(() => toast('Liste copiée'), () => toast('Copie impossible', { bad: true }));
      } }, 'Copier la liste')) : null,
    pieces.length ? h('div', { class: 'atl-table' },
      h('div', { class: 'atl-tr th' }, h('span'), h('span', null, 'Pièce'), h('span', { class: 'num' }, 'Qté'), h('span', { class: 'num' }, 'Prix u.'), h('span', { class: 'num' }, 'Total'), h('span'), h('span')),
      pieces.map(x => h('div', { class: 'atl-tr' + (x.achete ? ' fait' : '') },
        h('button', { class: 'tick' + (x.achete ? ' done' : ''), title: x.achete ? 'Marquer « à acheter »' : 'Marquer « acheté »',
          onclick: () => enregistrer(pieces.map(y => y.id === x.id ? Object.assign({}, y, { achete: !y.achete }) : y)) }),
        h('span', { class: 'nom' }, h('span', { class: 't' }, x.nom), x.note ? h('span', { class: 'm' }, x.note) : null),
        h('span', { class: 'num' }, '× ' + x.qte),
        h('span', { class: 'num' }, x.prix == null ? '—' : eur(x.prix)),
        h('span', { class: 'num b' }, x.prix == null ? '—' : eur(x.prix * x.qte)),
        x.lien ? h('a', { class: 'atl-lien', href: x.lien, target: '_blank', rel: 'noopener noreferrer', title: x.lien }, icon('link', 'sm'), hote(x.lien)) : h('span'),
        h('button', { class: 'btn sm icon ghost', title: 'Modifier', onclick: () => pieceForm(x, pieces, enregistrer) }, icon('edit', 'sm'))))) : null,
  ];
}

function pieceForm(x, pieces, enregistrer) {
  const lue = v => ({ nom: v.nom.trim(), qte: +v.qte || 1, prix: v.prix === '' || v.prix == null ? null : +v.prix, lien: (v.lien || '').trim(), note: v.note || '', achete: !!v.achete });
  formModal({
    title: x ? 'Pièce à acheter' : 'Nouvelle pièce à acheter',
    values: x ? { nom: x.nom, qte: x.qte, prix: x.prix ?? '', lien: x.lien || '', note: x.note || '', achete: !!x.achete } : { nom: '', qte: 1, prix: '', lien: '', note: '', achete: false },
    fields: [
      { key: 'nom', label: 'Pièce', required: true, placeholder: 'ex. servo MG996R, roulement 608ZZ' },
      { key: 'qte', label: 'Quantité', type: 'number', half: true }, { key: 'prix', label: 'Prix unitaire (€)', type: 'number', half: true },
      { key: 'lien', label: 'Lien' }, { key: 'note', label: 'Note', placeholder: 'référence, variante, fournisseur…' },
      { key: 'achete', label: 'Déjà achetée', type: 'check' },
    ],
    onSubmit: v => enregistrer(x ? pieces.map(y => y.id === x.id ? Object.assign({}, y, lue(v)) : y) : [...pieces, lue(v)]),
    onDelete: x ? () => enregistrer(pieces.filter(y => y.id !== x.id)) : undefined,
  });
}

/* ======================= outils à droite : CAO de précision + atelier circuits ======================= */
const PARAM = /^([A-Za-z_]\w*)\s*=\s*(-?[\d.]+)\s*#\s*@param\s*(\S*)\s*(?:(-?[\d.]+)\s*\.\.\s*(-?[\d.]+))?/;
export const params = script => (script || '').split('\n').map((l, i) => { const m = l.match(PARAM); return m && { ligne: i, nom: m[1], val: +m[2], unite: m[3] || '', min: m[4] != null ? +m[4] : null, max: m[5] != null ? +m[5] : null }; }).filter(Boolean);

function carteCircuits(p) {
  const c = p.circuit || {};
  const apercu = h('button', { class: 'atl-circ-apercu', id: 'atl-circ-apercu', title: 'Ouvrir l\'atelier circuits', onclick: () => ouvrirCircuits() });
  const poser = (essai = 0) => {   // l'image est faite à la taille de la carte : on attend qu'elle soit dans la page
    if (!apercu.isConnected || !apercu.clientWidth) { if (essai < 120) requestAnimationFrame(() => poser(essai + 1)); return; }
    import('../atelier/lab.js').then(m => m.apercuCircuit(c, apercu)).then(el => apercu.replaceChildren(el)).catch(e => console.error(e));
  };
  poser();
  return [
    h('div', { class: 'atl-outil-h' }, h('span', { class: 'atl-badge' }, icon('spark', 'sm')), h('h3', null, 'Atelier circuits'),
      h('button', { class: 'btn sm atl-pri', onclick: () => ouvrirCircuits() }, icon('expand', 'sm'), 'Ouvrir')),
    apercu,
  ];
}
function majOutils() { document.getElementById('atl-circ')?.replaceChildren(...carteCircuits(etat.projet)); }

async function ouvrirCao() {
  const p = etat.projet; if (!p) return;
  const m = await import('../atelier/cao.js');
  m.ouvrirCao(p, {
    imprimante: etat.imprimante, moteur: etat.cao, sources: () => sources(etat.projet), params,
    enregistrer: async script => { etat.projet = await send('PUT', `${A}/${p.id}`, { cadScript: script }, 'atelier'); },
    regenerer: async script => { const r = await send('POST', `${A}/${p.id}/cad`, { script }, 'atelier'); etat.projet = await get(`${A}/${p.id}`); return r; },
    brut: f => brut(etat.projet, f, '&dl=1'),
    modeles: (conteneur, opts) => listeModeles(conteneur, opts),
    fermer: () => { redessinerVue(); rafraichirListe(); },
  });
}

async function ouvrirCircuits() {
  const p = etat.projet; if (!p) return;
  const m = await import('../atelier/lab.js');
  m.ouvrirCircuits(p, {
    enregistrer: async circuit => { etat.projet = await send('PUT', `${A}/${p.id}`, { circuit }, 'atelier'); },
    fermer: () => { majOutils(); rafraichirListe(); },
  });
}

