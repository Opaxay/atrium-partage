/* Voiture — fiche du véhicule, statut carte grise, kilométrage, entretien, codes, pièces, contacts. */
import { h, icon, eur, num, today, dShort, rel, days, parseDay, empty, formModal, seg, cssVar } from '../ui.js';
import { doc, addItem, updItem, delItem, patchDoc } from '../api.js';
import { lineChart, tipBox } from '../charts.js';
import { kmPoints, PRIO } from '../lib.js';

let entF = 'ouverts';

export async function render(root, ctx) {
  const v = await doc('voiture');
  const info = v.infos || {}, st = v.statut || {};
  const kms = kmPoints(v), km = kms.at(-1);
  const ctMois = info.ctValideJusqua ? Math.round(days(today(), info.ctValideJusqua) / 30.44) : null;

  root.append(h('div', { class: 'card mb' }, h('div', { class: 'hero' },
    h('div', null, h('div', { class: 'eyebrow' }, 'Voiture'),
      h('h2', null, `${info.modele || 'Voiture'} `, h('span', { style: { color: 'var(--mut)', fontWeight: '400' } }, info.generation || '')),
      h('p', null, [info.moteur, info.couleur, info.miseEnCirculation ? 'MEC ' + info.miseEnCirculation.slice(0, 4) : null].filter(Boolean).join(' · ')),
      h('div', { class: 'row', style: { marginTop: '16px', alignItems: 'center', flexWrap: 'wrap' } },
        h('span', { class: 'plate', style: { flex: 'none' } }, h('i'), h('span', null, info.plaque || '—'), h('i')),
        h('span', { class: 'status' + (st.roulable ? ' ok' : ''), style: { flex: 'none' } }, h('i'), st.roulable ? 'Roulable' : st.roulable === false ? 'Immobilisée' : 'À renseigner'))),
    h('div', { style: { minWidth: '280px', flex: '0 1 380px' } },
      h('div', { class: 'ch' }, h('h3', null, 'Carte grise'), h('button', { class: 'btn sm ghost', onclick: () => editStatut(st, ctx) }, icon('edit', 'sm'), 'Mettre à jour')),
      h('div', { style: { font: '600 17px var(--sans)' } }, st.carteGrise || '—'),
      h('div', { class: 'hint', style: { marginTop: '4px' } }, [st.dossier ? 'Dossier n° ' + st.dossier : null, st.depuis ? `depuis le ${dShort(st.depuis)} (${days(st.depuis, today())} j)` : null].filter(Boolean).join(' · ')),
      st.note ? h('p', { class: 'hint', style: { margin: '10px 0 0', color: 'var(--txt2)' } }, st.note) : null))));

  root.append(h('div', { class: 'grid mb' },
    kpi('Kilométrage', km ? num(km.km) + ' km' : '—', '', 'gauge'),
    kpi('Contrôle technique', info.ctValideJusqua ? dShort(info.ctValideJusqua) + ' ' + info.ctValideJusqua.slice(0, 4) : '—', ctMois != null ? `valide encore ${ctMois} mois` : '', 'check'),
    kpi('Assurance', info.assurance?.fin ? dShort(info.assurance.fin) + ' ' + info.assurance.fin.slice(0, 4) : '—', [info.assurance?.assureur, info.assurance?.formule].filter(Boolean).join(' · '), 'note')));

  // entretien + codes
  const ent = (v.entretien || []).filter(e => entF === 'ouverts' ? e.etat !== 'fait' : e.etat === 'fait')
    .sort((a, b) => (PRIO[a.priorite] ?? 1) - (PRIO[b.priorite] ?? 1) || String(b.date || '').localeCompare(String(a.date || '')));
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Entretien'),
      h('div', { class: 'row', style: { flex: '0 0 auto', alignItems: 'center' } }, seg([['ouverts', 'À faire'], ['faits', 'Faits']], entF, x => { entF = x; ctx.refresh(); }),
        h('button', { class: 'btn sm icon', title: 'Ajouter', onclick: () => entForm(null, ctx) }, icon('plus', 'sm')))),
      ent.length ? h('div', { class: 'list' }, ent.map(e => h('div', { class: 'li click', onclick: () => entForm(e, ctx) },
        h('button', { class: 'tick' + (e.etat === 'fait' ? ' done' : e.priorite === 'haute' ? ' hi' : ''), title: e.etat === 'fait' ? 'Rouvrir' : 'Marquer fait', onclick: async ev => {
          ev.stopPropagation(); await updItem('voiture', 'entretien', e.id, e.etat === 'fait' ? { etat: 'à faire' } : { etat: 'fait', date: today(), km: km ? km.km : null }); ctx.refresh(); } }),
        h('div', { class: 'main' }, h('div', { class: 't' + (e.etat === 'fait' ? ' done-t' : '') }, e.titre), h('div', { class: 'm' }, [e.etat === 'fait' && e.date ? 'fait le ' + dShort(e.date) : null, e.notes].filter(Boolean).join(' · '))),
        e.etat === 'en cours' ? h('span', { class: 'tag champ' }, 'en cours') : null,
        e.estimation ? h('span', { class: 'hint' }, e.estimation) : null))) : empty('Rien ici', '')),
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Codes défaut'), h('button', { class: 'btn sm icon', title: 'Ajouter', onclick: () => codeForm(null, ctx) }, icon('plus', 'sm'))),
      h('div', { class: 'codes' }, (v.codes || []).slice().sort((a, b) => (a.etat === 'résolu') - (b.etat === 'résolu')).map(cd => h('div', { class: 'code' + (cd.etat === 'résolu' ? ' res' : ''), onclick: () => codeForm(cd, ctx) },
        h('b', null, cd.code), h('p', null, cd.desc),
        h('span', { class: 'tag ' + (cd.etat === 'actif' ? 'bad' : cd.etat === 'résolu' ? 'mut' : '') }, cd.etat)))))));

  // kilométrage (sous l'entretien et les codes défaut)
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s12' }, h('div', { class: 'ch' }, h('h3', null, 'Kilométrage'), h('button', { class: 'btn sm', onclick: () => kmForm(km, ctx) }, icon('plus', 'sm'), 'Relevé')),
      lineChart({ height: 220, series: [{ name: 'km', color: cssVar('--accent'), dots: true, points: kms.map(p => ({ x: parseDay(p.date), y: p.km })) }],
        tipFmt: p => tipBox(num(p.y) + ' km', [[p.x.toLocaleDateString('fr-FR'), '']]) }),
      kms.length >= 2 ? h('p', { class: 'hint', style: { margin: '10px 0 0' } }, rythme(kms)) : null)));

  // pièces + contacts
  root.append(h('div', { class: 'grid' },
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Pièces'), h('button', { class: 'btn sm icon', title: 'Ajouter', onclick: () => pieceForm(null, ctx) }, icon('plus', 'sm'))),
      h('div', { class: 'list' }, (v.pieces || []).map(p => h('div', { class: 'li click', onclick: () => pieceForm(p, ctx) },
        h('div', { class: 'main' }, h('div', { class: 't' }, p.nom), p.notes ? h('div', { class: 'm' }, p.notes) : null),
        h('span', { class: 'tag ' + (p.etat === 'à acheter' ? '' : p.etat === 'posée' ? 'champ' : 'mut') }, p.etat),
        h('span', { class: 'amt' }, p.prix != null ? eur(+p.prix, false) : '—'))))),
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Contacts'), h('button', { class: 'btn sm icon', title: 'Ajouter', onclick: () => contactForm(null, ctx) }, icon('plus', 'sm'))),
      h('div', { class: 'list' }, (v.contacts || []).map(ct => h('div', { class: 'li click', onclick: () => contactForm(ct, ctx) },
        h('div', { class: 'main' }, h('div', { class: 't' }, ct.nom), h('div', { class: 'm' }, ct.role)),
        ct.tel ? h('a', { class: 'btn sm ghost', href: 'tel:' + ct.tel, onclick: e => e.stopPropagation() }, icon('phone', 'sm'), fmtTel(ct.tel)) : null))))));
}

const kpi = (label, v, d, ic) => h('div', { class: 'card s4 kpi' }, h('div', { class: 'eyebrow', style: { display: 'flex', gap: '8px', alignItems: 'center' } }, icon(ic, 'sm'), label),
  h('div', { class: 'v', style: { fontSize: '25px' } }, v), h('div', { class: 'd' }, d));
const fmtTel = t => t.replace(/^\+33/, '0').replace(/(\d{2})(?=\d)/g, '$1 ').trim();

function rythme(kms) {
  const a = kms[0], b = kms.at(-1), d = days(a.date, b.date);
  return d > 0 ? `≈ ${num((b.km - a.km) / d * 30.44)} km/mois en moyenne depuis le ${dShort(a.date)}.` : '';
}

function editStatut(st, ctx) {
  formModal({
    title: 'Statut voiture & carte grise', values: Object.assign({ roulable: false, carteGrise: '', dossier: '', depuis: '', note: '' }, st),
    fields: [
      { key: 'roulable', label: 'La voiture peut rouler', type: 'check' },
      { key: 'carteGrise', label: 'État de la carte grise', type: 'list', options: ['En instruction', 'Validée — plaques à commander', 'Reçue'] },
      { key: 'dossier', label: 'N° de dossier', half: true },
      { key: 'depuis', label: 'Depuis le', type: 'date', half: true },
      { key: 'note', label: 'Note', type: 'textarea' },
    ],
    onSubmit: async v => { await patchDoc('voiture', { statut: v }); ctx.refresh(); },
  });
}

function kmForm(km, ctx) {
  formModal({
    title: 'Relevé kilométrique', values: { date: today(), km: '', note: '' },
    fields: [
      { key: 'date', label: 'Date', type: 'date', required: true, half: true },
      { key: 'km', label: 'Compteur (km)', type: 'number', required: true, half: true, placeholder: km ? String(km.km) : '' },
      { key: 'note', label: 'Note' },
    ],
    onSubmit: async v => {
      if (km && +v.km < km.km && v.date >= km.date) throw new Error(`Inférieur au dernier relevé (${num(km.km)} km).`);
      await addItem('voiture', 'km', { date: v.date, km: +v.km, note: v.note }); ctx.refresh();
    },
  });
}

function entForm(e, ctx) {
  formModal({
    title: e ? 'Entretien' : 'Nouvel entretien', values: e ? Object.assign({}, e) : { titre: '', etat: 'à faire', priorite: 'normale', estimation: '', date: '', notes: '' },
    fields: [
      { key: 'titre', label: 'Intervention', required: true },
      { key: 'etat', label: 'État', type: 'seg', options: ['à faire', 'en cours', 'fait'] },
      { key: 'priorite', label: 'Priorité', type: 'seg', options: [['haute', 'Haute'], ['normale', 'Normale'], ['basse', 'Basse']] },
      { key: 'estimation', label: 'Coût estimé', half: true, placeholder: '450 €' },
      { key: 'date', label: 'Date (si fait)', type: 'date', half: true },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async v => { if (e) await updItem('voiture', 'entretien', e.id, v); else await addItem('voiture', 'entretien', v); ctx.refresh(); },
    onDelete: e ? async () => { await delItem('voiture', 'entretien', e.id); ctx.refresh(); } : null,
  });
}

function codeForm(cd, ctx) {
  formModal({
    title: cd ? 'Code ' + cd.code : 'Nouveau code défaut', values: cd ? Object.assign({}, cd) : { code: '', desc: '', etat: 'actif', importance: 'moyenne' },
    fields: [
      { key: 'code', label: 'Code', required: true, half: true },
      { key: 'importance', label: 'Importance', type: 'select', options: ['grave', 'moyenne', 'faible'], half: true },
      { key: 'desc', label: 'Description', required: true },
      { key: 'etat', label: 'État', type: 'seg', options: ['actif', 'persistant', 'à surveiller', 'résolu'] },
    ],
    onSubmit: async v => { if (cd) await updItem('voiture', 'codes', cd.id, v); else await addItem('voiture', 'codes', v); ctx.refresh(); },
    onDelete: cd ? async () => { await delItem('voiture', 'codes', cd.id); ctx.refresh(); } : null,
  });
}

function pieceForm(p, ctx) {
  formModal({
    title: p ? 'Pièce' : 'Nouvelle pièce', values: p ? Object.assign({}, p, { prix: p.prix ?? '' }) : { nom: '', prix: '', etat: 'à acheter', notes: '' },
    fields: [
      { key: 'nom', label: 'Pièce', required: true },
      { key: 'prix', label: 'Prix (€)', type: 'number', half: true },
      { key: 'etat', label: 'État', type: 'list', options: ['à acheter', 'en stock', 'posée', 'reporté', 'à identifier'], half: true },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async v => { const f = Object.assign({}, v, { prix: v.prix === '' ? null : +v.prix }); if (p) await updItem('voiture', 'pieces', p.id, f); else await addItem('voiture', 'pieces', f); ctx.refresh(); },
    onDelete: p ? async () => { await delItem('voiture', 'pieces', p.id); ctx.refresh(); } : null,
  });
}

function contactForm(ct, ctx) {
  formModal({
    title: ct ? ct.nom : 'Nouveau contact', values: ct ? Object.assign({}, ct) : { nom: '', role: '', tel: '', mail: '' },
    fields: [
      { key: 'nom', label: 'Nom', required: true },
      { key: 'role', label: 'Rôle' },
      { key: 'tel', label: 'Téléphone', half: true },
      { key: 'mail', label: 'Mail', half: true },
    ],
    onSubmit: async v => { if (ct) await updItem('voiture', 'contacts', ct.id, v); else await addItem('voiture', 'contacts', v); ctx.refresh(); },
    onDelete: ct ? async () => { await delItem('voiture', 'contacts', ct.id); ctx.refresh(); } : null,
  });
}
