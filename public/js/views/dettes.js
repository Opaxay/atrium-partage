/* Dû & dettes — ce qu'on te doit et ce que tu dois encore, remboursements partiels compris. */
import { h, icon, eur, today, dShort, md, toast, empty, formModal } from '../ui.js';
import { doc, addItem, updItem, delItem } from '../api.js';

let openId = null, showSoldes = false;
const SENS = { du: 'On me doit', dette: 'Je dois' };

const num = v => +String(v ?? '').replace(',', '.');
const verse = it => (it.versements || []).reduce((a, v) => a + (+v.montant || 0), 0);
const reste = it => Math.max(0, Math.round(((+it.montant || 0) - verse(it)) * 100) / 100);
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

export async function render(root, ctx) {
  const { items = [] } = await doc('dettes');
  const ouverts = items.filter(i => reste(i) > 0), soldes = items.filter(i => reste(i) <= 0);
  const du = ouverts.filter(i => i.sens === 'du'), dette = ouverts.filter(i => i.sens !== 'du');
  const sum = l => l.reduce((a, i) => a + reste(i), 0);
  const tDu = sum(du), tDette = sum(dette), net = tDu - tDette;
  const gens = l => new Set(l.map(i => i.nom)).size;
  const noms = [...new Set(items.map(i => i.nom).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'fr'));
  const retard = ouverts.filter(i => i.echeance && i.echeance < today());
  const byNom = (a, b) => a.nom.localeCompare(b.nom, 'fr') || String(a.date).localeCompare(String(b.date));

  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, 'Dû & dettes'), h('h1', null, 'Qui doit quoi'),
        h('p', null, retard.length ? h('span', { class: 'bad' }, plural(retard.length, 'échéance') + ' dépassée' + (retard.length > 1 ? 's' : '')) : 'Aucune échéance dépassée',
          ` · ${plural(ouverts.length, 'ligne')} ouverte${ouverts.length > 1 ? 's' : ''}`)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn pri', onclick: () => itemForm(null, 'du', noms, ctx) }, icon('plus', 'sm'), 'On me doit'),
        h('button', { class: 'btn', onclick: () => itemForm(null, 'dette', noms, ctx) }, icon('plus', 'sm'), 'Je dois'))),
    h('div', { class: 'grid mb' },
      h('div', { class: 'card s4 kpi' }, h('div', { class: 'eyebrow' }, 'On me doit'), h('div', { class: 'v grad' }, eur(tDu)),
        h('div', { class: 'd' }, du.length ? `${plural(gens(du), 'personne')} · ${plural(du.length, 'ligne')}` : 'personne')),
      h('div', { class: 'card s4 kpi' }, h('div', { class: 'eyebrow' }, 'Je dois encore'), h('div', { class: 'v' }, eur(tDette)),
        h('div', { class: 'd' }, dette.length ? `${plural(gens(dette), 'personne')} · ${plural(dette.length, 'ligne')}` : 'rien')),
      h('div', { class: 'card s4 kpi' }, h('div', { class: 'eyebrow' }, 'Net'),
        h('div', { class: 'v ' + (net > 0 ? 'up' : net < 0 ? 'bad' : '') }, (net > 0 ? '+' : net < 0 ? '−' : '') + eur(Math.abs(net))),
        h('div', { class: 'd' }, net > 0 ? 'en ta faveur' : net < 0 ? 'à ta charge' : 'équilibré'))));

  const side = (sens, list, total, vide) => h('div', { class: 'card s6' },
    h('div', { class: 'ch' }, h('h3', null, SENS[sens]), h('span', { class: 'sub' }, eur(total))),
    list.length ? h('div', { class: 'list' }, list.sort(byNom).map(it => row(it, noms, ctx))) : vide);

  root.append(h('div', { class: 'grid' },
    side('du', du, tDu, empty('Personne ne te doit rien', 'Ajoute une ligne avec « On me doit ».')),
    side('dette', dette, tDette, empty('Aucune dette', 'Rien à rembourser.')),
    soldes.length ? h('div', { class: 'card s12' },
      h('div', { class: 'group-t', style: { cursor: 'pointer' }, onclick: () => { showSoldes = !showSoldes; ctx.refresh(); } },
        (showSoldes ? '▾ ' : '▸ ') + 'Soldés', h('span', null, String(soldes.length))),
      showSoldes ? h('div', { class: 'list' }, soldes.sort((a, b) => String(b.soldeLe || '').localeCompare(String(a.soldeLe || ''))).map(it => row(it, noms, ctx, true))) : null) : null));
}

function row(it, noms, ctx, withSens) {
  const r = reste(it), paid = verse(it), isOpen = openId === it.id, t = today();
  const late = r > 0 && it.echeance && it.echeance < t;
  return h('div', null,
    h('div', { class: 'li click' + (isOpen ? ' open' : ''), onclick: () => { openId = isOpen ? null : it.id; ctx.refresh(); } },
      h('div', { class: 'main' },
        h('div', { class: 't' + (r > 0 ? '' : ' done-t') }, it.nom),
        h('div', { class: 'm' },
          it.motif ? h('span', null, it.motif) : null,
          it.date ? h('span', null, dShort(it.date)) : null,
          r > 0 && it.echeance ? h('span', { class: late ? 'bad' : '' }, (late ? 'en retard depuis le ' : 'avant le ') + dShort(it.echeance)) : null,
          r > 0 && paid > 0 ? h('span', null, `${eur(paid)} rendus sur ${eur(+it.montant)}`) : null,
          r <= 0 && it.soldeLe ? h('span', null, 'soldé le ' + dShort(it.soldeLe)) : null)),
      withSens ? h('span', { class: 'tag mut' }, it.sens === 'du' ? 'on me devait' : 'je devais') : null,
      h('span', { class: 'amt' }, eur(r > 0 ? r : +it.montant)),
      h('div', { class: 'acts' },
        r > 0
          ? h('button', { class: 'btn sm', onclick: e => { e.stopPropagation(); payForm(it, ctx); } }, it.sens === 'du' ? 'Remboursé' : 'Payé')
          : h('button', { class: 'btn sm ghost', title: 'Annule le dernier remboursement', onclick: e => { e.stopPropagation(); reopen(it, ctx); } }, 'Rouvrir'),
        h('button', { class: 'btn icon ghost', title: 'Modifier', onclick: e => { e.stopPropagation(); itemForm(it, it.sens, noms, ctx); } }, icon('edit', 'sm')))),
    isOpen ? h('div', { style: { padding: '0 4px 12px' } },
      it.notes ? md(it.notes) : null,
      (it.versements || []).length
        ? h('div', { class: 'notes', style: { paddingLeft: '4px' } }, h('ul', null, it.versements.map(v => h('li', null, `${dShort(v.date)} · ${eur(+v.montant)}`))))
        : h('div', { class: 'notes hint', style: { paddingLeft: '4px' } }, 'Aucun remboursement pour l\'instant.'),
      h('div', { class: 'notes hint', style: { paddingLeft: '4px' } }, `Montant initial ${eur(+it.montant)} · ajouté le ${it.creeLe || '—'}`)) : null);
}

function payForm(it, ctx) {
  const r = reste(it);
  formModal({
    title: (it.sens === 'du' ? 'Remboursé par ' : 'Je rembourse ') + it.nom,
    values: { montant: r, date: today() },
    fields: [
      { key: 'montant', label: 'Montant (€)', type: 'number', required: true, half: true, hint: 'Reste : ' + eur(r) },
      { key: 'date', label: 'Date', type: 'date', required: true, half: true },
    ],
    preview: v => {
      const m = num(v.montant);
      if (!(m > 0)) return null;
      const after = Math.round((r - m) * 100) / 100;
      return after > 0 ? h('span', null, 'Reste après : ', h('b', null, eur(after))) : h('span', null, h('b', null, 'Soldé'), after < 0 ? ` · ${eur(-after)} de plus que le reste` : '');
    },
    submit: 'Valider',
    onSubmit: async v => {
      const m = num(v.montant);
      if (!(m > 0)) throw new Error('Montant invalide.');
      const avant = { versements: it.versements || [], soldeLe: it.soldeLe || null };
      const solde = m >= r;
      await updItem('dettes', 'items', it.id, { versements: [...avant.versements, { date: v.date, montant: m }], soldeLe: solde ? v.date : null });
      toast(solde ? `${it.nom} : soldé` : `${it.nom} : reste ${eur(Math.round((r - m) * 100) / 100)}`,
        { action: { label: 'Annuler', fn: async () => { await updItem('dettes', 'items', it.id, avant); ctx.refresh(); } } });
      ctx.refresh();
    },
  });
}

async function reopen(it, ctx) {
  await updItem('dettes', 'items', it.id, { versements: (it.versements || []).slice(0, -1), soldeLe: null });
  toast(`${it.nom} : rouvert`);
  ctx.refresh();
}

function itemForm(it, sens, noms, ctx) {
  formModal({
    title: it ? 'Modifier' : SENS[sens],
    values: it ? Object.assign({}, it, { echeance: it.echeance || '' }) : { sens, nom: '', montant: '', motif: '', date: today(), echeance: '', notes: '' },
    fields: [
      { key: 'sens', label: 'Sens', type: 'seg', options: [['du', 'On me doit'], ['dette', 'Je dois']] },
      { key: 'nom', label: 'Nom', type: 'list', options: noms, required: true, half: true },
      { key: 'montant', label: 'Montant (€)', type: 'number', required: true, half: true, hint: it && verse(it) ? `${eur(verse(it))} déjà rendus` : null },
      { key: 'motif', label: 'Pour quoi', placeholder: 'ex. resto, avance essence…' },
      { key: 'date', label: 'Date', type: 'date', half: true },
      { key: 'echeance', label: 'À rendre avant', type: 'date', half: true },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    preview: v => {
      const m = num(v.montant), n = (v.nom || '').trim();
      if (!n || !(m > 0)) return null;
      return v.sens === 'du' ? h('span', null, h('b', null, n), ' te doit ', h('b', null, eur(m))) : h('span', null, 'Tu dois ', h('b', null, eur(m)), ' à ', h('b', null, n));
    },
    onSubmit: async v => {
      const montant = num(v.montant);
      if (!(montant > 0)) throw new Error('Montant invalide.');
      const f = { sens: v.sens === 'du' ? 'du' : 'dette', nom: v.nom.trim(), montant, motif: (v.motif || '').trim(), date: v.date || today(), echeance: v.echeance || null, notes: v.notes || '' };
      if (it) {
        const soldeAvant = reste(it) <= 0, soldeApres = verse(it) >= montant;
        if (soldeAvant !== soldeApres) f.soldeLe = soldeApres ? today() : null;
        await updItem('dettes', 'items', it.id, f);
      } else await addItem('dettes', 'items', Object.assign(f, { versements: [], soldeLe: null }));
      ctx.refresh();
    },
    onDelete: it ? async () => { await delItem('dettes', 'items', it.id); ctx.refresh(); } : null,
  });
}
