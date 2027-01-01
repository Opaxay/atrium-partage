/* Atrium — saisies rapides accessibles partout (dépense, note pour Atrium, tâche). */
import { h, eur, today, toast, formModal } from './ui.js';
import { get, send, addItem, updItem, delItem } from './api.js';
import { DEP_CATS } from './lib.js';

export async function quickExpense(done, preset = {}) {
  const { rows } = await get('/api/argent');
  const last = rows.at(-1);
  const libs = [...new Set(rows.slice().reverse().map(r => r.lib))].slice(0, 300);
  formModal({
    title: 'Nouvelle opération',
    values: Object.assign({ type: 'Dépense', date: today(), cat: 'Bouffe', lib: '', montant: '' }, preset),
    fields: [
      { key: 'type', label: 'Type', type: 'seg', options: ['Dépense', 'Revenu'] },
      { key: 'date', label: 'Date', type: 'date', required: true, half: true },
      { key: 'montant', label: 'Montant (€)', type: 'number', required: true, half: true, placeholder: '0,00' },
      { key: 'cat', label: 'Catégorie', type: 'select', options: DEP_CATS, show: v => v.type === 'Dépense' },
      { key: 'lib', label: 'Libellé', type: 'list', options: libs, required: true, placeholder: 'Leclerc, Essence, Salaire…' },
    ],
    preview: v => previewLine(rows, last, v),
    submit: 'Écrire dans la compta',
    onSubmit: async v => {
      const entry = { date: v.date, type: v.type, cat: v.type === 'Revenu' ? 'Revenu' : v.cat, lib: v.lib, montant: String(v.montant).replace(',', '.') };
      const res = await send('POST', '/api/argent', entry, 'argent');
      offerUndo(res, entry, done);
      done && done();
    },
  });
}

export function previewLine(rows, last, v) {
  const m = parseFloat(String(v.montant).replace(',', '.'));
  if (!(m > 0) || !last) return null;   // premier enregistrement : rien à comparer
  const sign = v.type === 'Revenu' ? 1 : -1;
  if (v.date >= last.date) return h('span', null, 'Solde après écriture : ', h('b', null, eur(last.solde + sign * m)), `  (${eur(last.solde)} ${sign > 0 ? '+' : '−'} ${eur(m)})`);
  return h('span', null, `Ligne datée avant la dernière saisie (${last.date}) : les soldes suivants seront décalés de ${sign > 0 ? '+' : '−'}${eur(m)}.`);
}

export function offerUndo(res, entry, done) {
  const lib = entry.lib.replace(/[;\r\n]+/g, ' ').trim().slice(0, 80), m = parseFloat(entry.montant);
  const row = res.rows.slice().reverse().find(r => r.date === entry.date && r.lib === lib && Math.abs(r.montant - m) < .005);
  toast(`${entry.lib} · ${eur(+entry.montant)} enregistré`, row ? { action: { label: 'Annuler', fn: async () => {
    try { await send('DELETE', '/api/argent/' + row.i, { sig: row.sig }, 'argent'); toast('Écriture annulée'); done && done(); }
    catch (e) { toast(e.message, { bad: true }); }
  } } } : {});
}

export const MEMO_DOMAINES = ['Général', 'Argent', 'Voiture', 'To-do', 'Achats', 'Profil', 'Sport', 'Projets', 'Travail'];

export function quickNote(done) {
  formModal({
    title: 'Note pour Atrium',
    values: { texte: '', domaine: 'Général' },
    fields: [
      { key: 'texte', label: 'À retenir', type: 'textarea', required: true, placeholder: 'Ex. : la salle a augmenté à 39 €/mois à partir de novembre.' },
      { key: 'domaine', label: 'Domaine', type: 'select', options: MEMO_DOMAINES },
    ],
    submit: 'Déposer',
    onSubmit: async v => {
      await addItem('memo', 'items', { texte: v.texte.trim(), domaine: v.domaine, date: new Date().toISOString(), traite: false });
      toast('Note déposée — je la rangerai à la prochaine session');
      done && done();
    },
  });
}

export function todoForm(done, item, domaines = []) {
  const v = item ? Object.assign({}, item, { mode: item.echeance ? 'date' : 'cond' })
    : { titre: '', mode: 'date', echeance: today(), condition: '', priorite: 'normale', domaine: 'Perso', notes: '' };
  formModal({
    title: item ? 'Modifier la tâche' : 'Nouvelle tâche',
    values: v,
    fields: [
      { key: 'titre', label: 'Tâche', required: true },
      { key: 'mode', label: 'Échéance', type: 'seg', options: [['date', 'Date'], ['cond', 'Conditionnelle']] },
      { key: 'echeance', label: 'Date', type: 'date', required: true, show: x => x.mode === 'date' },
      { key: 'condition', label: 'Condition (ce qui la débloque ou la déclenche)', required: true, placeholder: 'Aucune — à faire dès que possible' },
      { key: 'priorite', label: 'Priorité', type: 'seg', options: [['haute', 'Haute'], ['normale', 'Normale'], ['basse', 'Basse']], half: true },
      { key: 'domaine', label: 'Domaine', type: 'list', options: [...new Set(['Perso', 'Voiture', 'Argent', 'Travail', 'Tech', ...domaines])], half: true },
      { key: 'notes', label: 'Notes', type: 'textarea', placeholder: 'Détails, étapes, contacts… (**gras** et listes « - » acceptés)' },
    ],
    onSubmit: async x => {
      const fields = { titre: x.titre.trim(), echeance: x.mode === 'date' ? x.echeance : null, condition: x.condition.trim(),
        priorite: x.priorite, domaine: (x.domaine || 'Perso').trim(), notes: x.notes || '' };
      if (item) await updItem('todo', 'items', item.id, fields);
      else await addItem('todo', 'items', Object.assign(fields, { fait: false }));
      done && done();
    },
    onDelete: item ? async () => { await delItem('todo', 'items', item.id); done && done(); } : null,
  });
}
