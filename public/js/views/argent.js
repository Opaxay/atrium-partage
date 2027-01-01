/* Argent — compte courant (Argent.csv) et épargne (objectif, paliers). */
import { h, icon, eur, num, today, dShort, ym, ymLabel, monthShort, seg, empty, toast, formModal, parseDay, days, iso, cssVar } from '../ui.js';
import { get, send, doc, addItem, updItem, delItem, patchDoc } from '../api.js';
import { lineChart, barChart, hbars, ring, tipBox } from '../charts.js';
import { monthly, soldeSeries, monthKeys, fixesDuMois, DEP_CATS, CAT_COLORS } from '../lib.js';
import { CONFIG } from '../config.js';
import { quickExpense } from '../quick.js';
import { analyse } from './analyse.js';

let sub = 'courant', month = null, catF = null, q = '', range = 'all';
let monthFor = null;   // mois civil au moment où « month » a été fixé, pour détecter un onglet laissé ouvert

export async function render(root, ctx) {
  const [arg, regl, epa, det] = await Promise.all([get('/api/argent'), doc('reglages'), doc('epargne'), doc('dettes')]);
  const TITRES = { courant: ['Compte courant', CONFIG.banque + ' · registre Argent.csv'], analyse: ['Analyse', 'Rythme, tendances et dépenses qui reviennent · registre'], epargne: ['Épargne', CONFIG.epargne] };
  root.append(
    h('div', { class: 'head' }, h('div', null, h('div', { class: 'eyebrow' }, 'Argent'), h('h1', null, TITRES[sub][0]), h('p', null, TITRES[sub][1])),
      h('div', { class: 'actions' }, sub === 'courant' ? h('button', { class: 'btn pri', onclick: () => quickExpense(ctx.refresh) }, icon('plus', 'sm'), 'Opération') : null, sub !== 'epargne' ? h('a', { class: 'btn', href: '#/reglages', onclick: () => { sessionStorage.setItem('bb-mem-tab', 'reglages'); } }, 'Budgets') : null)),
    h('div', { class: 'tabs' }, [['courant', 'Compte courant'], ['analyse', 'Analyse'], ['epargne', 'Épargne & objectif']].map(([k, l]) =>
      h('button', { class: sub === k ? 'on' : '', onclick: () => { sub = k; ctx.refresh(); } }, l))));
  if (sub === 'courant') courant(root, arg.rows, regl, ctx, arg.histo || [], arg.banque || null, arg.courant || []);
  else if (sub === 'analyse') {
    if (!arg.rows.length) root.append(empty('Registre vide', 'Ajoute ta première opération.'));
    else analyse(root, [...(arg.histo || []).filter(r => r.date < arg.rows[0].date), ...arg.rows], arg.rows, regl, ctx);
  }
  else epargne(root, epa, ctx, det?.items || []);
}

/* ====================== compte courant ====================== */
function courant(root, rows, regl, ctx, histo, bq, cour = []) {
  if (!rows.length) { root.append(empty('Registre vide', 'Ajoute ta première opération.')); return; }
  // « all » = historique reconstitué depuis les relevés (lecture seule) + registre. Seul le registre s'édite.
  const debut = rows[0].date, all = [...histo.filter(r => r.date < debut), ...rows];
  const mon = monthly(all), keys = [...mon.keys()].sort();
  const curKey = ym(today());
  if (monthFor && monthFor !== curKey) month = null;   // le mois a tourné depuis le dernier rendu : repartir sur le mois courant
  if (!month || (!mon.has(month) && month !== curKey)) month = mon.has(curKey) ? curKey : keys.at(-1);
  monthFor = curKey;
  const m = mon.get(month) || { dep: 0, rev: 0, cats: {}, n: 0 };
  const last = rows.at(-1);

  // Navigation mois par mois sur TOUT l'historique : relevés bancaires compris.
  const nav = monthKeys(keys[0], keys.at(-1) > curKey ? keys.at(-1) : curKey);
  const pos = nav.indexOf(month);
  const goMonth = k => { month = k; catF = null; ctx.refresh(); };
  root.append(h('div', { class: 'mnav mb' },
    h('button', { class: 'btn icon', disabled: pos <= 0, title: 'Mois précédent', onclick: () => goMonth(nav[pos - 1]) }, icon('left', 'sm')),
    h('span', { class: 'lab' }, ymLabel(month)),
    h('button', { class: 'btn icon', disabled: pos < 0 || pos >= nav.length - 1, title: 'Mois suivant', onclick: () => goMonth(nav[pos + 1]) }, icon('right', 'sm')),
    month !== curKey ? h('button', { class: 'btn sm', onclick: () => goMonth(curKey) }, 'Ce mois-ci') : null,
    h('span', { class: 'hint' }, m.n ? `${m.n} opération${m.n > 1 ? 's' : ''}` : 'aucune opération')));

  // Deux colonnes : tout le contenu à gauche, les prélèvements fixes tout à droite
  const main = h('div', { class: 'ar-main' });
  // KPI
  main.append(h('div', { class: 'grid mb' },
    soldeCard(bq, last),
    kpi('Dépenses · ' + ymLabel(month), eur(m.dep), `${m.n} opérations`),
    kpi('Revenus · ' + ymLabel(month), eur(m.rev), m.rev ? '' : 'aucun revenu saisi'),
    kpi('Net du mois', (m.rev - m.dep >= 0 ? '+' : '−') + eur(Math.abs(m.rev - m.dep)), m.rev - m.dep >= 0 ? 'positif' : 'négatif', false, m.rev - m.dep >= 0 ? 'up' : 'down')));

  // Graphiques
  let pts = cour.length ? cour.map(c => ({ x: parseDay(c.date), y: c.solde })) : soldeSeries(all);
  if (range !== 'all') {
    const from = new Date(); from.setHours(0, 0, 0, 0);
    if (range === '7j') from.setDate(from.getDate() - 7); else from.setMonth(from.getMonth() - ({ '1m': 1, '3m': 3, '6m': 6, '1a': 12 })[range]);
    // on garde le dernier point d'avant la période : la courbe part du solde réel au début de la fenêtre, pas de la première opération
    const avant = pts.filter(p => p.x < from).at(-1);
    pts = pts.filter(p => p.x >= from);
    if (avant) pts.unshift({ x: from, y: avant.y });
  }
  const mk = monthKeys(keys[0], keys.at(-1) > curKey ? keys.at(-1) : curKey);   // tout l'historique
  const pas = Math.max(1, Math.ceil(mk.length / 6));   // 6 étiquettes au plus : la carte est plus étroite depuis la colonne des fixes
  main.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, cour.length ? 'Compte courant' : 'Solde'),
      seg([['7j', '7 j'], ['1m', '1 m'], ['3m', '3 m'], ['6m', '6 m'], ['1a', '1 an'], ['all', 'Tout']], range, v => { range = v; ctx.refresh(); })),
      lineChart({ series: [{ name: 'Solde', color: cssVar('--accent'), points: pts }], height: 240,
        tipFmt: p => tipBox(eur(p.y), [[p.x.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }), '']]) })),
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Dépenses par mois'), null),
      barChart({ height: 240, selected: month, onClick: k => { month = k; catF = null; ctx.refresh(); },
        bars: mk.map((k, i) => { const o = mon.get(k) || { cats: {}, dep: 0, rev: 0 };
          return { key: k, label: i % pas ? '' : monthShort(+k.slice(5) - 1) + (pas > 1 ? ' ' + k.slice(2, 4) : ''), segs: DEP_CATS.map(c => ({ name: c, v: o.cats[c] || 0, color: CAT_COLORS[c] })),
            tip: () => tipBox(eur(o.dep), [...DEP_CATS.filter(c => o.cats[c]).map(c => [c, eur(o.cats[c], false), CAT_COLORS[c]]), ['Revenus', eur(o.rev, false)]]) }; }) }))));

  // Catégories + prélèvements fixes
  const budgets = regl.budgets || {};
  const cote = month < ym(debut)
    ? h('div', { class: 'card fx-side' }, h('div', { class: 'ch' }, h('h3', null, 'Mois reconstitué')), null)
    : fixesCard(rows, regl.fixes || [], ctx, bq);
  main.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s12' }, h('div', { class: 'ch' }, h('h3', null, 'Catégories · ' + monthShort(+month.slice(5) - 1)), h('span', { class: 'sub' }, 'trait = budget')),
      hbars(DEP_CATS.map(c => ({ label: c, v: m.cats[c] || 0, color: CAT_COLORS[c], budget: budgets[c] || null,
        sub: m.dep ? Math.round((m.cats[c] || 0) / m.dep * 100) + ' %' : '', onClick: () => { catF = catF === c ? null : c; ctx.refresh(); } }))))));

  // Opérations arrivées de la banque, à compléter (nom + catégorie)
  const aFaire = rows.filter(r => r.aClasser);
  if (aFaire.length) main.append(aCompleter(aFaire, rows, ctx));

  // Transactions
  const term = q.trim().toLowerCase();
  let list = term ? all.filter(r => r.lib.toLowerCase().includes(term)) : all.filter(r => ym(r.date) === month);
  if (catF) list = list.filter(r => r.cat === catF);
  list = list.slice().reverse();
  const search = h('input', { placeholder: 'Rechercher un libellé (tous les mois)…', value: q, style: { maxWidth: '280px' },
    oninput: e => { q = e.target.value; clearTimeout(search._t); search._t = setTimeout(() => { ctx.refresh(); setTimeout(() => { const s = document.querySelector('#bb-search'); s && (s.focus(), s.setSelectionRange(q.length, q.length)); }, 0); }, 250); } });
  search.id = 'bb-search';
  main.append(h('div', { class: 'card ar-ops' },
    h('div', { class: 'ch' }, h('h3', null, term ? `Recherche « ${q} »` : 'Opérations · ' + ymLabel(month)),
      h('div', { class: 'row', style: { flex: '0 1 auto', alignItems: 'center' } },
        h('div', { class: 'chips' }, [...DEP_CATS, 'Revenu'].map(c => h('button', { class: 'chip' + (catF === c ? ' on' : ''), onclick: () => { catF = catF === c ? null : c; ctx.refresh(); } }, h('i', { style: { background: CAT_COLORS[c] } }), c))),
        search)),
    list.length ? h('div', { class: 'tx-wrap' }, h('table', { class: 'tx' },
      h('thead', null, h('tr', null, h('th', null, 'Date'), h('th', null, 'Libellé'), h('th', null, 'Catégorie'), h('th', { class: 'num' }, 'Montant'), h('th', { class: 'num' }, 'Solde'))),
      h('tbody', null, list.slice(0, 300).map(r => h('tr', { class: r.aClasser ? 'pend' : null, onclick: () => r.histo ? toast('Opération reprise des relevés : lecture seule') : r.aClasser ? completer(r, rows, ctx) : editRow(r, rows, ctx) },
        h('td', { class: 'd' }, dShort(r.date)), h('td', null, r.lib, r.aClasser ? h('span', { class: 'tag', style: { marginLeft: '8px' } }, 'à compléter') : null),
        h('td', null, h('span', { class: 'chip', style: { pointerEvents: 'none' } }, h('i', { style: { background: CAT_COLORS[r.cat] } }), r.cat)),
        h('td', { class: 'num ' + (r.type === 'Revenu' ? 'up' : '') }, (r.type === 'Revenu' ? '+' : '−') + eur(r.montant)),
        h('td', { class: 'num', style: { color: 'var(--mut)' } }, eur(r.solde)))))))
      : empty('Aucune opération', term ? 'Rien ne correspond.' : 'Rien de saisi pour ce mois.')));
  root.append(h('div', { class: 'grid ar-cols' }, main, h('div', { class: 'ar-side' }, cote)));
}

/* Prélèvements fixes du mois, en colonne — AFFICHAGE SEUL.
   L'état vient de la lecture bancaire (lib/banque.js), s'il y en a une : chaque fixe est rapproché des opérations
   du compte (mot-clé + montant, ou montant exact, autour du jour prévu) → « prélevé » avec la date et le montant réels,
   « non vu » s'il manque quelques jours après sa date. Pour les mois que la banque n'a pas rendus, on garde la détection
   par le registre (lib.js).
   Le crayon ne sert qu'à gérer la liste des prélèvements (libellé, montant, jour, mots-clés). */
let fxEdit = false;

function etatFixe(x, b, cur) {
  const { f, paye } = x;
  if (b?.etat === 'preleve') return { cls: 'tombe', ico: 'check', ok: true, amt: b.montant,
    meta: 'prélevé le ' + dShort(b.date) + (Math.abs(b.montant - f.montant) > .005 ? ' · prévu ' + eur(f.montant) : '') + (b.aSaisir && !paye ? ' · à saisir' : ''),
    tip: 'Vu à la banque : ' + b.libelle + (b.aSaisir && !paye ? ' — sera écrite dans la compta à la prochaine lecture' : '') };
  if (paye) return { cls: 'tombe', ico: 'check', ok: true, amt: paye.montant, meta: dShort(paye.date) + ' · registre' + (Math.abs(paye.montant - f.montant) > .005 ? ' · prévu ' + eur(f.montant) : ''), tip: 'Trouvé dans le registre Argent.csv' };
  if (b?.etat === 'non_vu') return { cls: 'retard', ico: 'x', ok: false, amt: f.montant, meta: 'non vu · attendu le ' + dShort(b.due), tip: 'Absent du compte quelques jours après la date prévue' };
  if (b?.etat === 'attendu') return { cls: 'avenir', ico: 'lock', ok: false, amt: f.montant, meta: 'attendu le ' + dShort(b.due), tip: 'Pas encore vu sur le compte' };
  if (month < cur) return { cls: 'manque', ico: 'lock', ok: false, amt: f.montant, meta: 'pas trouvé', tip: 'Ni dans le registre, ni dans la dernière lecture bancaire' };
  return { cls: 'avenir', ico: 'lock', ok: false, amt: f.montant, meta: 'attendu le ' + dShort(x.attendu || x.due), tip: 'Attendu' };
}

function fixesCard(rows, fixes, ctx, bq) {
  const cur = ym(today()), fx = fixesDuMois(rows, fixes, month), last = rows.at(-1);
  const bk = new Map(((bq?.fixes || {})[month] || []).map(b => [b.id, b]));
  const items = fx.items.map(x => Object.assign({ x }, etatFixe(x, bk.get(x.f.id), cur)));
  const nOk = items.filter(i => i.ok).length, reste = items.filter(i => !i.ok).reduce((s, i) => s + i.x.f.montant, 0);
  const nonVu = items.filter(i => i.cls === 'retard').length;
  const head = h('div', { class: 'ch' }, h('h3', null, 'Fixes · ' + monthShort(+month.slice(5) - 1)),
    h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px' } },
      items.length ? h('span', { class: 'sub' + (reste ? ' due' : '') }, nonVu ? `${nonVu} non vu${nonVu > 1 ? 's' : ''}` : reste ? (month < cur ? 'manque ' : 'reste ') + eur(reste) : 'tout est prélevé') : null,
      h('button', { class: 'btn icon ghost sm' + (fxEdit ? ' on' : ''), title: fxEdit ? 'Terminer' : 'Gérer la liste des prélèvements', onclick: () => { fxEdit = !fxEdit; ctx.refresh(); } }, icon(fxEdit ? 'x' : 'edit', 'sm'))));
  const add = h('button', { class: 'btn sm ghost', onclick: () => editFixe(null, ctx) }, icon('plus', 'sm'), 'Ajouter');
  if (!items.length) return h('div', { class: 'card s4 fx-side' }, head,
    h('p', { class: 'hint', style: { marginTop: 0 } }, fixes.length ? 'Rien d\'attendu ce mois-ci.' : 'Loyer, téléphone, assurance… : ajoute ce qui tombe chaque mois.'), h('div', null, add));
  const solde = bq?.courant ?? bq?.totalSuivi ?? last?.solde;   // les fixes tombent sur le compte courant
  const lu = bq?.lu ? `banque lue le ${dShort(bq.lu.slice(0, 10))} à ${bq.lu.slice(11, 16)}` : 'banque non lue';
  return h('div', { class: 'card s4 fx-side' + (fxEdit ? ' edit' : '') }, head,
    h('div', { class: 'bar' }, h('i', { style: { width: nOk / items.length * 100 + '%' } })),
    h('div', null, items.map(i => fixeRow(i, ctx))),
    h('div', { class: 'fx-foot' }, fxEdit ? add : h('span', { class: 'hint' }, `${nOk}/${items.length} prélevés · ${lu}`
      + (month === cur && reste && solde != null ? ` · solde après ${eur(solde - reste)}` : ''))));
}

function fixeRow(i, ctx) {
  const f = i.x.f;
  const props = fxEdit
    ? { class: 'fxr ' + i.cls, role: 'button', tabindex: '0', title: 'Modifier', onclick: () => editFixe(f, ctx), onkeydown: e => { if (e.key === 'Enter') editFixe(f, ctx); } }
    : { class: 'fxr ro ' + i.cls, title: i.tip };
  return h('div', props,
    icon(fxEdit ? 'edit' : i.ico, 'sm'),
    h('div', { class: 'main' }, h('div', { class: 't' }, f.lib), h('div', { class: 'm' }, i.meta)),
    h('span', { class: 'amt' }, eur(i.amt)));
}

function editFixe(f, ctx) {
  formModal({
    title: f ? 'Modifier le prélèvement' : 'Nouveau prélèvement fixe',
    values: f ? { lib: f.lib, montant: String(f.montant), jour: String(f.jour), cat: f.cat || 'Obligation', motsCles: f.motsCles || '' }
      : { lib: '', montant: '', jour: '1', cat: 'Obligation', motsCles: '' },
    fields: [
      { key: 'lib', label: 'Libellé', required: true, placeholder: 'Loyer, téléphone…', hint: 'Nom donné à la ligne de compta quand le prélèvement est vu à la banque.' },
      { key: 'montant', label: 'Montant (€)', type: 'number', required: true, half: true },
      { key: 'jour', label: 'Jour du mois', type: 'number', required: true, half: true },
      { key: 'cat', label: 'Catégorie', type: 'select', options: DEP_CATS },
      { key: 'motsCles', label: 'Autres libellés reconnus', placeholder: 'ex. Assurance', hint: 'Séparés par des virgules : une opération bancaire (ou une ligne de la compta) qui en contient un, au bon montant, compte comme prélevée.' },
    ],
    onSubmit: async v => {
      const fields = { lib: v.lib.replace(/[;\r\n]+/g, ' ').trim().slice(0, 80), montant: Math.round(parseFloat(String(v.montant).replace(',', '.')) * 100) / 100,
        jour: Math.min(31, Math.max(1, parseInt(v.jour, 10) || 1)), cat: v.cat, motsCles: v.motsCles.trim() };
      if (!fields.lib || !(fields.montant > 0)) throw new Error('Libellé et montant requis.');
      if (f) await updItem('reglages', 'fixes', f.id, fields); else await addItem('reglages', 'fixes', fields);
      toast(f ? 'Prélèvement modifié' : 'Prélèvement ajouté'); ctx.refresh();
    },
    onDelete: f ? async () => { await delItem('reglages', 'fixes', f.id); toast('Prélèvement retiré'); ctx.refresh(); } : null,
  });
}

/* Solde actuel = dernière lecture bancaire, avec la date et l'heure. Tant que des opérations manquent au registre, on montre
   son solde et l'écart. Sans lecture bancaire : solde du registre. */
function soldeCard(bq, last) {
  if (bq?.totalSuivi == null) return kpi('Solde actuel', eur(last.solde), `registre au ${dShort(last.date)}`, true);
  const court = c => /courant|c\/c|ch[eè]ques?/i.test(c.compte) ? 'Courant' : c.compte.replace(/\s+M(me|lle)?\.?\s.*$/, '');
  const vieux = Date.now() - Date.parse(bq.lu) > 36 * 3600e3;
  const ecart = Math.round((bq.totalSuivi - last.solde) * 100) / 100;
  const cpt = bq.comptes || [];
  return h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, 'Solde actuel'),
    h('div', { class: 'v grad' }, eur(bq.courant ?? bq.totalSuivi)),
    h('div', { class: 'd', title: 'Dernière lecture de la banque' }, h('span', { class: vieux ? 'bad' : '' }, `banque, lue le ${dShort(bq.lu.slice(0, 10))} à ${bq.lu.slice(11, 16)}`)),
    bq.courant == null ? h('div', { class: 'd' }, cpt.filter(c => c.suivi && c.solde != null).map(c => `${court(c)} ${eur(c.solde)}`).join(' + ')) : null,
    ...cpt.filter(c => c.suivi && c.attente?.length).map(c => h('div', { class: 'd', title: 'La banque liste ces opérations mais ne les a pas encore comptées dans son solde : Atrium les déduit déjà' },
      `${court(c)} : ${c.attente.map(x => (x.montant < 0 ? '−' : '+') + eur(Math.abs(x.montant))).join(', ')} du ${dShort(c.attente[0].date)} déjà déduit (pas encore compté par la banque)`)),
    Math.abs(ecart) >= .01
      ? h('div', { class: 'd', title: 'Écart entre la banque et Argent.csv : opérations lues par la banque, écrites à la prochaine lecture' },
          h('span', { class: 'down' }, `écart ${ecart < 0 ? '−' : '+'}${eur(Math.abs(ecart))} avec le registre (${dShort(last.date)})`
            + (bq.aSaisir ? ` · ${bq.aSaisir} op. en cours d\'import` : '')))
      : h('div', { class: 'd' }, 'registre à jour'),
    ...cpt.filter(c => c.suivi && c.solde != null && court(c) !== 'Courant' && bq.courant != null).map(c => h('div', { class: 'd' }, `${court(c)} ${eur(c.solde)} · hors solde`)),
    ...cpt.filter(c => !c.suivi && c.solde != null).map(c => h('div', { class: 'd' }, `${court(c)} ${eur(c.solde)} · hors registre`)));
}

const kpi = (label, v, d, grad, cls) => h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, label),
  h('div', { class: 'v' + (grad ? ' grad' : '') + (cls ? ' ' + cls : '') }, v), h('div', { class: 'd' }, d));

/* Opérations importées de la banque (bb.js argent-banque) : déjà dans la compta avec un nom et une catégorie devinés.
   Les enregistrer, même sans rien changer, valide la ligne et la retire de la liste. */
function aCompleter(liste, rows, ctx) {
  return h('div', { class: 'card mb a-completer' },
    h('div', { class: 'ch' }, h('h3', null, `À compléter · ${liste.length} opération${liste.length > 1 ? 's' : ''} de la banque`),
      h('span', { class: 'sub' }, 'déjà comptées dans le solde · touche une ligne pour lui donner un nom et une catégorie')),
    h('div', { class: 'list' }, liste.slice().reverse().map(r => h('div', { class: 'li', style: { cursor: 'pointer' }, onclick: () => completer(r, rows, ctx) },
      h('div', { class: 'main' }, h('div', null, r.lib), h('div', { class: 'meta' }, dShort(r.date) + ' · ' + r.aClasser.banque)),
      h('span', { class: 'chip', style: { pointerEvents: 'none' } }, h('i', { style: { background: CAT_COLORS[r.cat] } }), r.cat),
      h('span', { class: 'num ' + (r.type === 'Revenu' ? 'up' : ''), style: { minWidth: '90px', textAlign: 'right' } }, (r.type === 'Revenu' ? '+' : '−') + eur(r.montant))))));
}

function completer(r, rows, ctx) {
  const CATS = [...DEP_CATS, 'Transfert'];
  formModal({
    title: 'Compléter l\'opération',
    values: { type: r.type, cat: CATS.includes(r.cat) ? r.cat : 'Plaisir', lib: r.lib },
    fields: [
      { key: 'lib', label: 'Nom', type: 'list', required: true, options: [...new Set(rows.slice().reverse().map(x => x.lib))].slice(0, 300),
        hint: 'À la banque : ' + r.aClasser.banque + (r.aClasser.note ? ' · ' + r.aClasser.note : '') },
      { key: 'type', label: 'Type', type: 'seg', options: ['Dépense', 'Revenu'] },
      { key: 'cat', label: 'Catégorie', type: 'select', options: CATS, show: v => v.type === 'Dépense' },
    ],
    preview: () => h('span', null, `${dShort(r.date)} · ${r.type === 'Revenu' ? '+' : '−'}${eur(r.montant)} · montant et date viennent de la banque`),
    onSubmit: async v => {
      await send('PUT', '/api/argent/' + r.i, { sig: r.sig, entry: { date: r.date, type: v.type, cat: v.type === 'Revenu' ? 'Revenu' : v.cat, lib: v.lib.trim(), montant: String(r.montant) } }, 'argent');
      toast('Opération complétée'); ctx.refresh();
    },
    onDelete: async () => { await send('DELETE', '/api/argent/' + r.i, { sig: r.sig }, 'argent'); toast('Opération supprimée'); ctx.refresh(); },
  });
}

function editRow(r, rows, ctx) {
  formModal({
    title: 'Modifier l\'opération',
    values: { type: r.type, date: r.date, cat: r.cat === 'Revenu' ? 'Bouffe' : r.cat, lib: r.lib, montant: String(r.montant) },
    fields: [
      { key: 'type', label: 'Type', type: 'seg', options: ['Dépense', 'Revenu'] },
      { key: 'date', label: 'Date', type: 'date', required: true, half: true },
      { key: 'montant', label: 'Montant (€)', type: 'number', required: true, half: true },
      { key: 'cat', label: 'Catégorie', type: 'select', options: [...DEP_CATS, 'Transfert'], show: v => v.type === 'Dépense' },
      { key: 'lib', label: 'Libellé', required: true },
    ],
    preview: () => h('span', null, `Solde actuel de la ligne : ${eur(r.solde)}. Les soldes suivants seront recalculés.`),
    onSubmit: async v => {
      await send('PUT', '/api/argent/' + r.i, { sig: r.sig, entry: { date: v.date, type: v.type, cat: v.type === 'Revenu' ? 'Revenu' : v.cat, lib: v.lib, montant: String(v.montant).replace(',', '.') } }, 'argent');
      toast('Opération modifiée'); ctx.refresh();
    },
    onDelete: async () => { await send('DELETE', '/api/argent/' + r.i, { sig: r.sig }, 'argent'); toast('Opération supprimée'); ctx.refresh(); },
  });
}

/* ====================== épargne ====================== */
function epargne(root, epa, ctx, dettes = []) {
  const o = Object.assign({ cible: 10000, depart: 0, debut: today(), echeance: iso(new Date(new Date().getFullYear() + 2, new Date().getMonth(), 1)) }, epa.objectif || {});
  const rel = (epa.releves || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const lastR = rel.at(-1);
  const val = lastR ? lastR.valeur : o.depart;
  const pct = val / o.cible * 100, reste = Math.max(0, o.cible - val);
  const moisRestants = Math.max(1, days(today(), o.echeance) / 30.44);
  const total = days(o.debut, o.echeance) || 1;
  const planAt = d => o.depart + (o.cible - o.depart) * Math.min(1, Math.max(0, days(o.debut, d) / total));
  const ecart = lastR ? val - planAt(lastR.date) : 0;
  const dca = epa.dca || {};
  // paliers sans date (epargne.json › paliers, ancien champ « palier » accepté) : points au-dessus du dernier relevé
  const pals = (epa.paliers || (epa.palier ? [epa.palier] : [])).filter(p => +p.cible > 0).sort((a, b) => a.cible - b.cible);
  const pal = pals[0] || null;
  const xPal = parseDay(lastR ? lastR.date : today());
  const prochain = pals.find(p => p.cible > val);
  // courbe « avec dettes » : chaque relevé + ce qu'on te doit − ce que tu dois, à cette date
  const netDettes = d => dettes.reduce((t, it) => {
    if (!it.date || it.date > d || (it.soldeLe && it.soldeLe <= d)) return t;
    const reste = (+it.montant || 0) - (it.versements || []).filter(v => v.date <= d).reduce((a, v) => a + (+v.montant || 0), 0);
    return t + (it.sens === 'du' ? reste : -reste);
  }, 0);
  const avecDettes = rel.map(r => ({ x: parseDay(r.date), y: r.valeur + netDettes(r.date) }));
  const montreDettes = avecDettes.some((p, i) => p.y !== rel[i].valeur);
  const tipPal = p => tipBox(`${p.nom || 'Palier'} · ${eur(p.cible, false)} d'épargne`, [
    p.info ? [p.info, ''] : null,
    p.cible > val ? ['Il manque', eur(p.cible - val, false)] : ['Atteint', '+' + eur(val - p.cible, false)]].filter(Boolean));

  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s4', style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '16px' } },
      h('div', { class: 'ch', style: { width: '100%' } }, h('h3', null, 'Objectif'), h('button', { class: 'btn sm ghost', onclick: () => editObjectif(o, pals, ctx) }, icon('edit', 'sm'), 'Modifier')),
      ring(pct, { label: `de ${num(o.cible)} €`, value: pct.toFixed(1).replace('.', ',') + ' %' }),
      h('div', { class: 'list', style: { width: '100%' } },
        line('Valeur actuelle', eur(val, false)), line('Reste à constituer', eur(reste, false)),
        line('Effort mensuel requis', eur(reste / moisRestants, false) + ' / mois'), line('Échéance', dShort(o.echeance) + ' ' + o.echeance.slice(0, 4)),
        lastR ? line('Écart vs trajectoire', h('span', { class: ecart >= 0 ? 'up' : 'down' }, (ecart >= 0 ? '+' : '−') + eur(Math.abs(ecart), false))) : null,
        ...pals.map(p => line(`${p.nom || 'Palier'} · ${eur(p.cible, false)}`, h('span', { class: p.cible <= val ? 'up' : '', title: p.info || '' },
          p.cible <= val ? 'atteint (+' + eur(val - p.cible, false) + ')' : 'il manque ' + eur(p.cible - val, false)))))),
    h('div', { class: 'card s8' }, h('div', { class: 'ch' }, h('h3', null, 'Trajectoire'), h('span', { class: 'sub' }, montreDettes ? '— relevés · ░ avec ce qu\'on te doit · - - plan linéaire' : '— relevés · - - plan linéaire')),
      lineChart({ height: 300, series: [
        { name: 'Relevés', color: cssVar('--accent'), dots: true, points: rel.map(r => ({ x: parseDay(r.date), y: r.valeur, note: r.note })) },
        { name: 'Plan', color: cssVar('--orange'), dash: true, fill: false, points: [{ x: parseDay(o.debut), y: o.depart }, { x: parseDay(o.echeance), y: o.cible }] },
        ...(montreDettes ? [{ name: 'Avec dettes', color: cssVar('--accent'), behind: true, opacity: .3, fill: false, points: avecDettes }] : []),
        ...(prochain ? [{ name: 'Écart palier', color: cssVar('--accent'), dash: true, fill: false, points: [{ x: xPal, y: val }, { x: xPal, y: prochain.cible }] }] : []),
        ...pals.map(p => ({ name: p.nom || 'Palier', color: cssVar('--accent'), fill: false,
          marker: { label: `${p.nom || 'Palier'} · ${num(p.cible)} €`, tip: () => tipPal(p) }, points: [{ x: xPal, y: p.cible }] })),
      ], xFmt: d => d.getMonth() === 0 ? String(d.getFullYear()) : d.toLocaleDateString('fr-FR', { month: 'short' }),
      tipFmt: p => tipBox(eur(p.y, false), [[p.x.toLocaleDateString('fr-FR'), ''], ['Plan à cette date', eur(planAt(iso8(p.x)), false)], montreDettes ? ['Avec ce qu\'on te doit', eur(p.y + netDettes(iso8(p.x)), false)] : null, p.note ? [p.note, ''] : null].filter(Boolean)) }))));

  // saisie + historique
  const d = h('input', { type: 'date', value: today() }), v = h('input', { type: 'number', step: 'any', placeholder: 'Valeur totale' }), n = h('input', { placeholder: 'Note (optionnel)' });
  const err = h('div', { class: 'err' });
  const add = async () => {
    if (!(parseFloat(v.value) > 0)) { err.textContent = 'Valeur requise.'; return; }
    await addItem('epargne', 'releves', { date: d.value, valeur: parseFloat(v.value), note: n.value.trim() });
    toast('Relevé ajouté'); ctx.refresh();
  };
  v.addEventListener('keydown', e => { if (e.key === 'Enter') add(); });
  root.append(h('div', { class: 'grid' },
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Nouveau relevé')),
      h('div', { class: 'form' }, h('div', { class: 'row' }, h('label', { class: 'f' }, 'Date', d), h('label', { class: 'f' }, 'Valeur (€)', v)),
        h('label', { class: 'f' }, 'Note', n), err, h('div', { style: { display: 'flex', justifyContent: 'flex-end' } }, h('button', { class: 'btn pri', onclick: add }, 'Ajouter'))),
      h('div', { class: 'list', style: { marginTop: '18px' } },
        line('Plan d\'investissement', `${dca.etf || '—'} · ${dca.montant ? eur(dca.montant, false) : '—'} ${dca.frequence || ''}`),
        dca.repartition ? line('Répartition', dca.repartition) : null),
      null),
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Relevés')),
      rel.length ? h('div', { class: 'list' }, rel.slice().reverse().map((r, i, arr) => {
        const prev = arr[i + 1];
        return h('div', { class: 'li' }, h('div', { class: 'main' }, h('div', { class: 't' }, dShort(r.date) + ' ' + r.date.slice(0, 4)), h('div', { class: 'm' }, r.note || '')),
          prev ? h('span', { class: 'hint ' + (r.valeur >= prev.valeur ? 'up' : 'down') }, (r.valeur >= prev.valeur ? '+' : '−') + eur(Math.abs(r.valeur - prev.valeur), false)) : null,
          h('span', { class: 'amt' }, eur(r.valeur, false)),
          h('div', { class: 'acts' }, h('button', { class: 'btn icon ghost', title: 'Supprimer', onclick: async () => { await delItem('epargne', 'releves', r.id); ctx.refresh(); } }, icon('trash', 'sm'))));
      })) : empty('Aucun relevé', 'Note la valeur de ton épargne de temps en temps.'))));
}

const iso8 = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const line = (k, v) => h('div', { class: 'li', style: { padding: '9px 0' } }, h('div', { class: 'main', style: { color: 'var(--txt2)' } }, k), h('span', null, v));

function editObjectif(o, pals, ctx) {
  const vals = Object.assign({}, o);
  pals.forEach((p, i) => { vals['pal' + i] = p.cible; });
  formModal({
    title: 'Objectif d\'épargne', values: vals,
    fields: [
      { key: 'cible', label: 'Cible (€)', type: 'number', required: true, half: true },
      { key: 'depart', label: 'Montant de départ (€)', type: 'number', required: true, half: true },
      { key: 'debut', label: 'Début', type: 'date', required: true, half: true },
      { key: 'echeance', label: 'Échéance', type: 'date', required: true, half: true },
      ...pals.map((p, i) => ({ key: 'pal' + i, label: `${p.nom || 'Palier'} (€, vide = retirer)`, type: 'number', half: true })),
      { key: 'palNew', label: 'Nouveau palier sans date (€)', type: 'number', half: true },
    ],
    onSubmit: async v => {
      const paliers = pals.map((p, i) => Object.assign({}, p, { cible: parseFloat(v['pal' + i]) })).filter(p => p.cible > 0);
      const n = parseFloat(v.palNew);
      if (n > 0) paliers.push({ nom: 'Point ' + paliers.length, cible: n, creeLe: today() });
      await patchDoc('epargne', { objectif: { cible: +v.cible, depart: +v.depart, debut: v.debut, echeance: v.echeance }, paliers, palier: null });
      ctx.refresh();
    },
  });
}
