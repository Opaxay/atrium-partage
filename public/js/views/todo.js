/* To-do — chaque tâche porte une échéance (date ou conditionnelle) et une condition. */
import { h, icon, today, rel, dShort, md, toast, empty } from '../ui.js';
import { doc, updItem } from '../api.js';
import { todoBuckets } from '../lib.js';
import { todoForm } from '../quick.js';

const CATEGORIES = ['Voiture', 'Perso', 'Argent'];   // catégories de base
let domF = null, openId = null, showDone = false;

export async function render(root, ctx) {
  const { items = [] } = await doc('todo');
  const autres = [...new Set(items.map(i => i.domaine).filter(Boolean))].filter(d => !CATEGORIES.includes(d)).sort();
  const doms = [...CATEGORIES, ...autres];   // catégories fixes toujours affichées, puis les autres domaines utilisés
  const filtered = domF ? items.filter(i => i.domaine === domF) : items;
  const b = todoBuckets(filtered);
  const open = items.filter(i => !i.fait);

  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, 'To-do'), h('h1', null, `${open.length} tâche${open.length > 1 ? 's' : ''} ouverte${open.length > 1 ? 's' : ''}`),
        h('p', null, b.retard.length ? h('span', { class: 'bad' }, `${b.retard.length} en retard`) : 'Rien en retard', ` · ${b.semaine.length} cette semaine · ${b.cond.length} conditionnelles`)),
      h('div', { class: 'actions' }, h('button', { class: 'btn pri', onclick: () => todoForm(ctx.refresh, null, doms) }, icon('plus', 'sm'), 'Nouvelle tâche'))),
    h('div', { class: 'chips mb' },
      h('button', { class: 'chip' + (!domF ? ' on' : ''), onclick: () => { domF = null; ctx.refresh(); } }, 'Tout'),
      doms.map(d => h('button', { class: 'chip' + (domF === d ? ' on' : ''), onclick: () => { domF = domF === d ? null : d; ctx.refresh(); } }, d, h('span', { style: { opacity: .6 } }, String(items.filter(i => i.domaine === d && !i.fait).length))))));

  const card = h('div', { class: 'card' });
  const group = (title, list, cls) => list.length ? [h('div', { class: 'group-t ' + (cls || '') }, title, h('span', null, String(list.length))), h('div', { class: 'list' }, list.map(it => row(it, ctx, doms)))] : [];
  card.append(
    ...group('En retard', b.retard, 'bad'),
    ...group('Cette semaine', b.semaine),
    ...group('Plus tard', b.plusTard),
    ...group('Conditionnelles', b.cond));
  if (!filtered.some(i => !i.fait)) card.append(domF ? empty('Rien dans ' + domF, 'Ajoute une tâche avec T.') : empty('Tout est fait', 'Ajoute une tâche avec T.'));
  if (b.faites.length) {
    card.append(h('div', { class: 'group-t', style: { cursor: 'pointer' }, onclick: () => { showDone = !showDone; ctx.refresh(); } },
      (showDone ? '▾ ' : '▸ ') + 'Faites', h('span', null, String(b.faites.length))));
    if (showDone) card.append(h('div', { class: 'list' }, b.faites.slice(0, 30).map(it => row(it, ctx, doms))));
  }
  root.append(card);
}

function row(it, ctx, doms) {
  const t = today(), isOpen = openId === it.id;
  const toggle = async e => {
    e.stopPropagation();
    const fait = !it.fait;
    await updItem('todo', 'items', it.id, { fait, faitLe: fait ? t : null });
    if (fait) toast('« ' + it.titre + ' » faite', { action: { label: 'Annuler', fn: async () => { await updItem('todo', 'items', it.id, { fait: false, faitLe: null }); ctx.refresh(); } } });
    ctx.refresh();
  };
  const due = it.echeance
    ? h('span', { class: !it.fait && it.echeance < t ? 'bad' : '' }, `${dShort(it.echeance)} · ${rel(it.echeance)}`)
    : h('span', null, 'conditionnelle');
  const el = h('div', null,
    h('div', { class: 'li click' + (isOpen ? ' open' : ''), onclick: () => { openId = isOpen ? null : it.id; ctx.refresh(); } },
      h('button', { class: 'tick' + (it.fait ? ' done' : it.priorite === 'haute' ? ' hi' : ''), onclick: toggle, title: it.fait ? 'Rouvrir' : 'Marquer fait' }),
      h('div', { class: 'main' },
        h('div', { class: 't' + (it.fait ? ' done-t' : '') }, it.titre),
        h('div', { class: 'm' }, due, it.condition ? h('span', null, 'si : ' + it.condition) : null)),
      it.priorite === 'haute' && !it.fait ? h('span', { class: 'tag' }, 'haute') : it.priorite === 'basse' ? h('span', { class: 'tag mut' }, 'basse') : null,
      h('span', { class: 'tag mut' }, it.domaine || '—'),
      h('div', { class: 'acts' }, h('button', { class: 'btn icon ghost', title: 'Modifier', onclick: e => { e.stopPropagation(); todoForm(ctx.refresh, it, doms); } }, icon('edit', 'sm')))),
    isOpen ? h('div', { style: { padding: '0 4px 12px' } },
      it.notes ? md(it.notes) : h('div', { class: 'notes hint' }, 'Pas de notes.'),
      h('div', { class: 'notes hint' }, `Créée le ${it.creeLe || '—'}${it.faitLe ? ' · faite le ' + it.faitLe : ''}`)) : null);
  return el;
}
