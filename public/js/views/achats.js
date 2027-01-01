/* Achats — liste d'envies / courses. Marquer « Acheté » n'écrit rien dans la compta : elle ne suit que les relevés de banque. */
import { h, icon, eur, today, dShort, toast, empty, formModal, seg, modal } from '../ui.js';
import { doc, addItem, updItem, delItem } from '../api.js';
import { hbars, PALETTE } from '../charts.js';

let sort = 'priorite', showBought = false;
const PR = { haute: 0, normale: 1, basse: 2 };

export async function render(root, ctx) {
  const { items = [] } = await doc('achats');
  const todo = items.filter(i => !i.achete), done = items.filter(i => i.achete);
  const cats = [...new Set(items.map(i => i.categorie || 'Divers'))].sort();
  const total = todo.reduce((a, i) => a + (+i.prix || 0), 0);
  const unknown = todo.filter(i => i.prix == null || i.prix === '').length;

  const byCat = cats.map((c, k) => ({ c, k, list: todo.filter(i => (i.categorie || 'Divers') === c) })).filter(x => x.list.length);
  const sorter = sort === 'prix' ? (a, b) => (+b.prix || 0) - (+a.prix || 0) : (a, b) => (PR[a.priorite] ?? 1) - (PR[b.priorite] ?? 1) || (+b.prix || 0) - (+a.prix || 0);
  const top = todo.slice().sort((a, b) => (+b.prix || 0) - (+a.prix || 0))[0];

  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, 'Wishlist'), h('h1', null, 'Wishlist'), h('p', null, 'Rien n\'est commandé tout seul : c\'est ta liste.')),
      h('div', { class: 'actions' }, h('button', { class: 'btn pri', onclick: () => itemForm(null, cats, ctx) }, icon('plus', 'sm'), 'Ajouter'))),
    // Deux colonnes : le résumé et les catégories à gauche (collés en haut), la liste à droite — plus de vide sous les catégories
    h('div', { class: 'grid wl-cols' },
      h('div', { class: 'wl-side' },
        h('div', { class: 'card kpi' }, h('div', { class: 'eyebrow' }, 'Total à acheter'), h('div', { class: 'v grad' }, eur(total, false)),
          h('div', { class: 'd' }, unknown ? `${unknown} prix inconnu${unknown > 1 ? 's' : ''}` : 'tous les prix renseignés'),
          top ? h('div', { class: 'd' }, 'plus gros poste : ', h('b', null, top.nom), ' · ' + eur(+top.prix || 0, false)) : null),
        h('div', { class: 'card' }, h('div', { class: 'ch' }, h('h3', null, 'Par catégorie')),
          hbars(byCat.map(x => ({ label: x.c, v: x.list.reduce((a, i) => a + (+i.prix || 0), 0), color: PALETTE[x.k % PALETTE.length], sub: String(x.list.length) }))))),
      h('div', { class: 'card wl-main' },
        h('div', { class: 'ch' }, h('h3', null, 'À acheter'), seg([['priorite', 'Priorité'], ['prix', 'Prix']], sort, v => { sort = v; ctx.refresh(); })),
        byCat.length ? byCat.map(x => [h('div', { class: 'group-t' }, x.c, h('span', null, eur(x.list.reduce((a, i) => a + (+i.prix || 0), 0), false))),
          h('div', { class: 'list' }, x.list.sort(sorter).map(i => row(i, cats, ctx)))]) : empty('Liste vide', 'Ajoute ce qui te fait envie.'),
        done.length ? [h('div', { class: 'group-t', style: { cursor: 'pointer' }, onclick: () => { showBought = !showBought; ctx.refresh(); } }, (showBought ? '▾ ' : '▸ ') + 'Achetés', h('span', null, String(done.length))),
          showBought ? h('div', { class: 'list' }, done.sort((a, b) => String(b.acheteLe).localeCompare(String(a.acheteLe))).map(i => row(i, cats, ctx))) : null] : null)));
}

/* ---------- image de l'article : carré 160 px en PNG/JPEG dans achats.json (champ « image ») ; à défaut, l'initiale ---------- */
function vignette(i, ctx) {
  const props = { class: 'wl-img', title: 'Changer l\'image', onclick: e => { e.stopPropagation(); choisirImage(i, ctx); } };
  if (String(i.image || '').startsWith('data:image/')) return h('span', props, h('img', { src: i.image, alt: '' }));
  return h('span', Object.assign(props, { class: 'wl-img vide' }), ([...String(i.nom || '?')][0] || '?').toUpperCase());
}
function carre(fichier, taille = 160) {
  return new Promise((res, rej) => {
    if (!/^image\//.test(fichier.type)) return rej(new Error('Choisis une image.'));
    const url = URL.createObjectURL(fichier), img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = taille;
      const k = Math.max(taille / img.width, taille / img.height), w = img.width * k, hh = img.height * k;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, taille, taille);
      g.drawImage(img, (taille - w) / 2, (taille - hh) / 2, w, hh);
      URL.revokeObjectURL(url); res(c.toDataURL('image/jpeg', .85));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image illisible.')); };
    img.src = url;
  });
}
function choisirImage(i, ctx) {
  let val = i.image || '';
  const apercu = h('div', { class: 'wl-apercu' });
  const dessiner = () => apercu.replaceChildren(val ? h('img', { src: val, alt: '' }) : h('span', { class: 'hint' }, 'Pas d\'image'));
  const fichier = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onchange: async e => {
    const f = e.target.files?.[0]; if (!f) return;
    try { val = await carre(f); dessiner(); } catch (err) { toast(err.message, { bad: true }); }
  } });
  dessiner();
  const m = modal({ title: 'Image · ' + i.nom,
    body: h('div', { class: 'form' }, apercu,
      h('div', { class: 'row', style: { justifyContent: 'center' } }, h('button', { type: 'button', class: 'btn', onclick: () => fichier.click() }, icon('photo', 'sm'), 'Importer une image'), fichier)),
    foot: h('div', { class: 'foot' },
      h('button', { class: 'btn ghost', onclick: async () => { await updItem('achats', 'items', i.id, { image: '' }); m.close(); ctx.refresh(); } }, 'Retirer'),
      h('div', { class: 'r' }, h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Annuler'),
        h('button', { class: 'btn pri', onclick: async () => { await updItem('achats', 'items', i.id, { image: val }); m.close(); toast('Image enregistrée'); ctx.refresh(); } }, 'Enregistrer'))) });
}

function dots(p) {
  return h('span', { title: 'priorité ' + p, style: { display: 'inline-flex', gap: '3px' } },
    [0, 1, 2].map(k => h('i', { style: { width: '5px', height: '5px', borderRadius: '50%', background: k < 3 - (PR[p] ?? 1) ? 'var(--accent)' : 'var(--mut2)' } })));
}

function row(i, cats, ctx) {
  return h('div', { class: 'li wl-li' },
    vignette(i, ctx),
    h('div', { class: 'main' }, h('div', { class: 't' + (i.achete ? ' done-t' : '') }, i.nom),
      h('div', { class: 'm' }, i.achete ? `acheté le ${dShort(i.acheteLe)}` : dots(i.priorite), i.notes ? h('span', null, i.notes) : null,
        i.lien ? h('a', { href: i.lien, target: '_blank', rel: 'noopener', onclick: e => e.stopPropagation() }, icon('link', 'sm')) : null)),
    h('span', { class: 'amt' }, i.prix == null || i.prix === '' ? h('span', { class: 'hint' }, 'prix ?') : (i.estime ? '≈ ' : '') + eur(+(i.achete && i.prixPaye ? i.prixPaye : i.prix), false)),
    h('div', { class: 'acts' },
      !i.achete ? h('button', { class: 'btn sm', onclick: () => buy(i, ctx) }, 'Acheté') : h('button', { class: 'btn sm ghost', onclick: async () => { await updItem('achats', 'items', i.id, { achete: false, acheteLe: null }); ctx.refresh(); } }, 'Remettre'),
      h('button', { class: 'btn icon ghost', title: 'Modifier', onclick: () => itemForm(i, cats, ctx) }, icon('edit', 'sm'))));
}

function buy(i, ctx) {
  formModal({
    title: 'Acheté : ' + i.nom,
    values: { prix: i.prix ?? '', date: today() },
    fields: [
      { key: 'prix', label: 'Prix payé (€)', type: 'number', required: true, half: true },
      { key: 'date', label: 'Date', type: 'date', required: true, half: true },
    ],
    preview: () => h('span', null, 'Rien n\'est écrit dans la compta, le solde ne bouge pas.'),
    submit: 'Valider l\'achat',
    onSubmit: async v => {
      await updItem('achats', 'items', i.id, { achete: true, acheteLe: v.date, prixPaye: +v.prix });
      toast(i.nom + ' marqué acheté');
      ctx.refresh();
    },
  });
}

function itemForm(i, cats, ctx) {
  formModal({
    title: i ? 'Modifier' : 'Ajouter à la wishlist',
    values: i ? Object.assign({}, i, { prix: i.prix ?? '' }) : { nom: '', prix: '', estime: false, categorie: 'Perso', priorite: 'normale', lien: '', notes: '' },
    fields: [
      { key: 'nom', label: 'Article', required: true },
      { key: 'prix', label: 'Prix (€)', type: 'number', half: true },
      { key: 'categorie', label: 'Catégorie', type: 'list', options: [...new Set(['Perso', 'Maison', 'Voiture', 'Parfum', ...cats])], half: true },
      { key: 'estime', label: 'Prix estimé (≈)', type: 'check' },
      { key: 'priorite', label: 'Priorité', type: 'seg', options: [['haute', 'Haute'], ['normale', 'Normale'], ['basse', 'Basse']] },
      { key: 'lien', label: 'Lien', placeholder: 'https://…' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async v => {
      const f = { nom: v.nom.trim(), prix: v.prix === '' ? null : +String(v.prix).replace(',', '.'), estime: !!v.estime, categorie: (v.categorie || 'Divers').trim(),
        priorite: v.priorite || 'normale', lien: (v.lien || '').trim(), notes: v.notes || '' };
      if (i) await updItem('achats', 'items', i.id, f); else await addItem('achats', 'items', Object.assign(f, { achete: false }));
      ctx.refresh();
    },
    onDelete: i ? async () => { await delItem('achats', 'items', i.id); ctx.refresh(); } : null,
  });
}
