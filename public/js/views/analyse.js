/* Argent › Analyse — lecture budgétaire : rythme du mois, reste à vivre, cash-flow, tendances, calendrier, récurrents.
   Lecture seule : tout est calculé à partir du registre (+ historique des relevés), rien n'est écrit.
   Les lignes « Transfert » (argent parti vers les placements) sont ignorées partout. */
import { h, eur, today, parseDay, iso, ym, ymLabel, monthShort, dShort, seg, cssVar } from '../ui.js';
import { hbars, ring, sparkline, showTip, hideTip, tipBox } from '../charts.js';
import { monthly, monthKeys, fixesDuMois, DEP_CATS, CAT_COLORS } from '../lib.js';

let win = 6;   // fenêtre d'analyse en mois pleins (0 = tout)

const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, attrs = {}, text) => { const el = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v); if (text != null) el.textContent = text; return el; };
const onResize = (el, draw) => { let w = 0; new ResizeObserver(() => { const nw = el.clientWidth; if (nw && Math.abs(nw - w) > 2) { w = nw; draw(nw); } }).observe(el); return el; };
// Couleurs système lues à chaque rendu (suivent le thème clair / sombre).
const C = { get accent() { return cssVar('--accent'); }, get rev() { return cssVar('--green'); }, get dep() { return cssVar('--red'); }, get mut() { return cssVar('--gray'); }, get card() { return cssVar('--card'); } };
const accentA = a => `color-mix(in srgb, var(--accent) ${Math.round(a * 100)}%, transparent)`;
const isDep = r => r.type !== 'Revenu' && r.cat !== 'Transfert';
const sum = a => a.reduce((x, y) => x + y, 0);
const median = a => { if (!a.length) return 0; const t = a.slice().sort((x, y) => x - y), m = t.length >> 1; return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2; };
const daysIn = k => { const [y, m] = k.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const pct = (a, b) => b ? Math.round((a - b) / b * 100) : 0;
const signe = n => (n >= 0 ? '+' : '−') + eur(Math.abs(n), false);
const norm = s => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim();
const k0 = n => Math.abs(n) >= 1000 ? (n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' k' : Math.round(n).toLocaleString('fr-FR');

export function analyse(root, all, rows, regl, ctx) {
  const t = today(), cur = ym(t), jour = +t.slice(8), N = daysIn(cur);
  const mon = monthly(all), keys = monthKeys(ym(all[0].date), cur);
  const pleins = keys.filter(k => k < cur);                       // mois terminés
  const W = win ? pleins.slice(-win) : pleins;                    // fenêtre d'analyse
  const get = k => mon.get(k) || { dep: 0, rev: 0, cats: {}, n: 0 };
  const debutRegistre = ym(rows[0].date);
  const deps = all.filter(isDep);

  /* ---------- mois en cours : rythme, projection, reste à vivre ---------- */
  const cum = k => { const a = new Array(32).fill(0); for (const r of deps) if (ym(r.date) === k) a[+r.date.slice(8)] += r.montant; for (let i = 1; i < 32; i++) a[i] += a[i - 1]; return a; };
  const ceMois = cum(cur);
  const ref = pleins.filter(k => k >= debutRegistre).slice(-6);    // mois de référence : ceux du registre (dates d'achat fiables)
  const refCum = ref.map(cum);
  const typ = d => refCum.length ? sum(refCum.map(a => a[Math.min(d, 31)])) / refCum.length : 0;
  const depense = ceMois[jour];
  const fx = fixesDuMois(rows, regl.fixes || [], cur);
  const projection = Math.max(depense + (typ(31) - typ(jour)), depense + (fx.reste || 0));
  const medDep = median(W.map(k => get(k).dep));
  const revMois = get(cur).rev, revRef = revMois > 0 ? revMois : (regl.revenuMensuel || 0);
  const resteAVivre = revRef - depense - (fx.reste || 0);
  const joursRestants = N - jour + 1;

  root.append(h('div', { class: 'an-top mb' },
    seg([[3, '3 mois'], [6, '6 mois'], [12, '12 mois'], [0, 'Tout']], win, v => { win = v; ctx.refresh(); }),
    h('span', { class: 'hint' }, `Comparaisons sur ${W.length} mois terminé${W.length > 1 ? 's' : ''}` + (W.length ? ` · ${ymLabel(W[0])} → ${ymLabel(W.at(-1))}` : ''))));

  const ecartRythme = depense - typ(jour);
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s8' },
      h('div', { class: 'ch' }, h('h3', null, 'Rythme de ' + ymLabel(cur)), h('span', { class: 'sub' }, `jour ${jour} sur ${N}`)),
      h('div', { class: 'an-stats' },
        stat('Dépensé', eur(depense), ''),
        stat('Rythme habituel à cette date', eur(typ(jour)), ref.length ? (Math.abs(ecartRythme) < 5 ? 'dans le rythme' : (ecartRythme > 0 ? `${eur(ecartRythme, false)} au-dessus` : `${eur(-ecartRythme, false)} en dessous`)) : 'pas encore de référence', ecartRythme > 5 ? 'down' : 'up'),
        stat('Projection fin de mois', eur(projection, false), medDep ? `${pct(projection, medDep) >= 0 ? '+' : '−'}${Math.abs(pct(projection, medDep))} % vs médiane ${eur(medDep, false)}` : '')),
      paceChart({ N, jour, ceMois, typ, projection, hasRef: ref.length > 0 })),
    h('div', { class: 'card s4 an-rav' },
      h('div', { class: 'ch' }, h('h3', null, 'Reste à vivre'), h('span', { class: 'sub' }, revMois > 0 ? 'revenus du mois' : 'revenu de référence')),
      ring(revRef ? Math.max(0, Math.min(100, (depense + (fx.reste || 0)) / revRef * 100)) : 0, { size: 150, label: 'engagé', value: revRef ? Math.round((depense + (fx.reste || 0)) / revRef * 100) + ' %' : '—' }),
      h('div', { class: 'big ' + (resteAVivre < 0 ? 'bad' : '') }, signe(resteAVivre).replace('+', '')),
      h('div', { class: 'hint' }, resteAVivre > 0 ? `soit ${eur(resteAVivre / joursRestants)} par jour pendant ${joursRestants} jour${joursRestants > 1 ? 's' : ''}` : 'les revenus du mois sont déjà dépassés'),
      h('div', { class: 'an-eq' },
        eq('Revenus', eur(revRef, false)), eq('Dépensé', '− ' + eur(depense, false)), eq('Fixes à venir', '− ' + eur(fx.reste || 0, false)))),
  ));

  /* ---------- à retenir ---------- */
  const typCat = c => ref.length ? sum(ref.map(k => sum(deps.filter(r => ym(r.date) === k && r.cat === c && +r.date.slice(8) <= jour).map(r => r.montant)))) / ref.length : 0;
  const catMois = c => sum(deps.filter(r => ym(r.date) === cur && r.cat === c).map(r => r.montant));
  const inW = r => W.includes(ym(r.date));
  const depW = deps.filter(inW);
  const notes = [];
  if (medDep) notes.push([projection > medDep * 1.1 ? 'bad' : 'ok', `Au rythme habituel, ${ymLabel(cur)} finira vers ${eur(projection, false)} de dépenses, contre une médiane de ${eur(medDep, false)} par mois.`]);
  const ecarts = DEP_CATS.map(c => ({ c, e: catMois(c) - typCat(c) })).sort((a, b) => Math.abs(b.e) - Math.abs(a.e));
  if (ref.length && Math.abs(ecarts[0].e) >= 20) notes.push([ecarts[0].e > 0 ? 'bad' : 'ok', `${ecarts[0].c} : ${eur(catMois(ecarts[0].c), false)} ce mois-ci, soit ${eur(Math.abs(ecarts[0].e), false)} ${ecarts[0].e > 0 ? 'de plus' : 'de moins'} que d'habitude à cette date.`]);
  const petites = depW.filter(r => r.montant < 10);
  if (petites.length && W.length) notes.push(['', `${petites.length} achats de moins de 10 € sur la période : ${eur(sum(petites.map(r => r.montant)), false)} au total, soit ${eur(sum(petites.map(r => r.montant)) / W.length, false)} par mois.`]);
  const rec = recurrents(deps, keys.slice(-6), regl.fixes || []);
  const nonSuivis = rec.filter(x => !x.suivi);
  if (rec.length) notes.push([nonSuivis.length ? 'bad' : '', `${rec.length} dépenses reviennent chaque mois : ${eur(sum(rec.map(x => x.montant)) * 12, false)} par an` + (nonSuivis.length ? `, dont ${nonSuivis.length} absente${nonSuivis.length > 1 ? 's' : ''} de tes prélèvements fixes.` : '.')]);
  const frais = deps.filter(r => keys.slice(-12).includes(ym(r.date)) && /commission|frais|impay|rejet/i.test(r.lib));
  if (frais.length) notes.push(['bad', `${eur(sum(frais.map(r => r.montant)), false)} de frais bancaires d'incident sur 12 mois (${frais.length} opération${frais.length > 1 ? 's' : ''}) : évitables avec un petit matelas sur le compte courant.`]);

  /* ---------- indicateurs ---------- */
  const revW = sum(W.map(k => get(k).rev)), dW = sum(W.map(k => get(k).dep));
  const totalFixes = sum((regl.fixes || []).map(f => +f.montant || 0));
  const solde = rows.at(-1).solde;
  root.append(h('div', { class: 'grid mb' },
    kpi("Taux d'épargne", revW ? String(Math.round((revW - dW) / revW * 100)).replace('-', '−') + ' %' : '—', W.length ? `${signe((revW - dW) / W.length)} par mois en moyenne` : '', revW - dW >= 0 ? 'up' : 'bad'),
    kpi('Dépense mensuelle médiane', eur(medDep, false), W.length ? `de ${eur(Math.min(...W.map(k => get(k).dep)), false)} à ${eur(Math.max(...W.map(k => get(k).dep)), false)}` : ''),
    kpi('Part contrainte', revRef ? Math.round(totalFixes / revRef * 100) + ' %' : '—', `${eur(totalFixes)} de fixes par mois`),
    kpi('Autonomie', medDep ? (solde / medDep).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' mois' : '—', `solde ${eur(solde, false)} au rythme médian`)));

  if (notes.length) root.append(h('div', { class: 'card mb' }, h('div', { class: 'ch' }, h('h3', null, 'À retenir')),
    h('div', { class: 'an-notes' }, notes.map(([tone, txt]) => h('div', { class: 'n ' + tone }, h('i'), h('span', null, txt))))));

  /* ---------- cash-flow + tendances ---------- */
  const serie = [...W, cur];
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Net par mois'), h('span', { class: 'sub' }, 'revenus − dépenses')),
      netChart(serie.map(k => ({ key: k, label: monthShort(+k.slice(5) - 1), long: ymLabel(k) + (k === cur ? ' (en cours)' : ''), rev: get(k).rev, dep: get(k).dep, cur: k === cur })))),
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Tendance par catégorie'), h('span', { class: 'sub' }, 'vs habitude')),
      h('div', { class: 'an-trend' }, DEP_CATS.map(c => {
        const v = catMois(c), ty = typCat(c), e = v - ty;
        return h('div', { class: 'r' },
          h('span', { class: 'l' }, h('i', { style: { background: CAT_COLORS[c] } }), c),
          sparkline(serie.map(k => get(k).cats[c] || 0), { height: 26, color: CAT_COLORS[c] }),
          h('span', { class: 'v' }, eur(v, false)),
          h('span', { class: 'd ' + (Math.abs(e) < 5 ? '' : e > 0 ? 'bad' : 'up') }, !ref.length ? '' : Math.abs(e) < 5 ? '=' : signe(e)));
      })))));

  /* ---------- calendrier + jours de la semaine ---------- */
  const parJour = new Map(); for (const r of deps) { const o = parJour.get(r.date) || { v: 0, top: r }; o.v += r.montant; if (r.montant > o.top.montant) o.top = r; parJour.set(r.date, o); }
  const jours = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
  const wd = jours.map(() => ({ v: 0, n: 0 }));
  if (W.length) { const d = parseDay(W[0] + '-01'), fin = parseDay(cur + '-01'); while (d < fin) { const i = (d.getDay() + 6) % 7; wd[i].n++; wd[i].v += (parJour.get(iso(d)) || { v: 0 }).v; d.setDate(d.getDate() + 1); } }
  const moyJ = wd.map(x => x.n ? x.v / x.n : 0), maxJ = Math.max(...moyJ);
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Calendrier des dépenses'), h('span', { class: 'sub' }, '26 dernières semaines')),
      heatmap(parJour, t)),
    h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'Jour de la semaine'), h('span', { class: 'sub' }, 'moyenne')),
      hbars(jours.map((j, i) => ({ label: j, v: moyJ[i], color: moyJ[i] === maxJ && maxJ > 0 ? C.accent : accentA(.38) })), { fmt: v => eur(v) }))));

  /* ---------- récurrents + premiers postes ---------- */
  const postes = new Map(); for (const r of depW) { const k = norm(r.lib) || r.lib; const o = postes.get(k) || { lib: r.lib, v: 0, n: 0, cat: r.cat }; o.v += r.montant; o.n++; postes.set(k, o); }
  const top = [...postes.values()].sort((a, b) => b.v - a.v).slice(0, 8);
  root.append(h('div', { class: 'grid mb' },
    h('div', { class: 'card s6' }, h('div', { class: 'ch' }, h('h3', null, 'Dépenses qui reviennent'), h('span', { class: 'sub' }, rec.length ? `${eur(sum(rec.map(x => x.montant)))} / mois` : '')),
      rec.length ? h('div', { class: 'an-rec' }, rec.map(x => h('div', { class: 'r' },
        h('div', { class: 'main' }, h('div', { class: 't' }, x.lib), h('div', { class: 'm' }, `${x.mois} mois sur 6 · ${eur(x.montant * 12, false)} par an`, x.suivi ? null : h('em', null, 'non suivi'))),
        h('span', { class: 'amt' }, eur(x.montant)))))
        : h('p', { class: 'hint' }, 'Aucune dépense régulière détectée sur les 6 derniers mois.')),
    h('div', { class: 'card s6' }, h('div', { class: 'ch' }, h('h3', null, 'Où part l\'argent'), null),
      hbars(top.map(o => ({ label: o.lib, v: o.v, color: CAT_COLORS[o.cat], sub: o.n + '×' }))))));

}

const stat = (l, v, d, cls) => h('div', null, h('div', { class: 'eyebrow' }, l), h('div', { class: 'v' }, v), h('div', { class: 'd ' + (d && cls ? cls : '') }, d));
const eq = (l, v) => h('div', null, h('span', null, l), h('b', null, v));
const kpi = (label, v, d, cls) => h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, label), h('div', { class: 'v ' + (cls || '') }, v), h('div', { class: 'd' }, d));

/* Dépenses régulières : même libellé, montant proche (±12 %), présentes au moins 3 mois sur les 6 derniers, et au plus ~1 fois par mois. */
function recurrents(deps, mois, fixes) {
  const g = new Map();
  for (const r of deps) { if (!mois.includes(ym(r.date))) continue; const k = norm(r.lib); if (!k) continue; (g.get(k) || g.set(k, []).get(k)).push(r); }
  const out = [];
  for (const list of g.values()) {
    const reste = list.slice().sort((a, b) => a.montant - b.montant);
    while (reste.length) {
      const base = reste[0].montant, grp = reste.filter(r => r.montant <= base * 1.12 + .01);
      reste.splice(0, grp.length);
      const m = new Set(grp.map(r => ym(r.date)));
      if (m.size < 3 || grp.length > m.size * 1.34) continue;
      const montant = median(grp.map(r => r.montant)), dern = grp.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1);
      const suivi = fixes.some(f => Math.abs((+f.montant || 0) - montant) <= .05 || Math.abs((+f.montant || 0) - montant) <= Math.max(.5, montant * .2) && (f.cat === dern.cat || norm(dern.lib).includes(norm(f.lib)) || norm(f.lib).includes(norm(dern.lib))));
      // hors prélèvements déjà suivis : un vrai abonnement a un prix fixe et tombe à peu près le même jour ; l'essence ou les courses, non
      if (!suivi) {
        const js = grp.map(r => +r.date.slice(8)), ecart = Math.min(...[0, 15].map(o => { const a = js.map(x => (x + o) % 31); return Math.max(...a) - Math.min(...a); }));
        const ms = grp.map(r => r.montant);
        if (ecart > 6 || (Math.max(...ms) - Math.min(...ms)) > montant * .03) continue;
      }
      out.push({ lib: dern.lib, montant, mois: m.size, suivi });
    }
  }
  return out.sort((a, b) => b.montant - a.montant);
}

/* Cumul des dépenses du mois, jour par jour, face au rythme habituel et à la projection. */
function paceChart({ N, jour, ceMois, typ, projection, hasRef }) {
  const el = h('div', { class: 'chart' });
  return onResize(el, Wd => {
    const H = 230, L = 46, R = 12, T = 14, B = 26;
    const top = Math.max(ceMois[jour], typ(31), projection, 1);
    const mag = Math.pow(10, Math.floor(Math.log10(top))), yMax = Math.ceil(top / mag * 2) / 2 * mag;
    const X = d => L + (Wd - L - R) * ((d - 1) / (N - 1)), Y = v => T + (H - T - B) * (1 - v / yMax);
    const svg = sv('svg', { viewBox: `0 0 ${Wd} ${H}`, height: H });
    for (let i = 0; i <= 4; i++) { const v = yMax * i / 4; svg.append(sv('line', { class: 'gl', x1: L, x2: Wd - R, y1: Y(v), y2: Y(v) }), sv('text', { class: 'ax', x: L - 10, y: Y(v) + 3.5, 'text-anchor': 'end' }, k0(v))); }
    for (const d of [1, 5, 10, 15, 20, 25, N]) svg.append(sv('text', { class: 'ax', x: X(d), y: H - 6, 'text-anchor': 'middle' }, String(d)));
    const path = (from, to, f) => { let p = ''; for (let d = from; d <= to; d++) p += (d === from ? 'M' : 'L') + X(d).toFixed(1) + ' ' + Y(f(d)).toFixed(1); return p; };
    if (hasRef) svg.append(sv('path', { d: path(1, N, typ), fill: 'none', stroke: C.mut, 'stroke-width': 1.2, 'stroke-dasharray': '4 4' }));
    const id = 'pc' + Math.random().toString(36).slice(2, 7);
    const grad = sv('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }); grad.append(sv('stop', { offset: '0%', 'stop-color': C.accent, 'stop-opacity': .22 }), sv('stop', { offset: '100%', 'stop-color': C.accent, 'stop-opacity': 0 }));
    const defs = sv('defs'); defs.append(grad); svg.append(defs);
    const dCur = path(1, jour, d => ceMois[d]);
    svg.append(sv('path', { d: `${dCur} L${X(jour)} ${Y(0)} L${X(1)} ${Y(0)} Z`, fill: `url(#${id})` }));
    if (jour < N) svg.append(sv('path', { d: `M${X(jour)} ${Y(ceMois[jour])} L${X(N)} ${Y(projection)}`, fill: 'none', stroke: C.accent, 'stroke-width': 1.2, 'stroke-dasharray': '2 5', opacity: .8 }),
      sv('circle', { cx: X(N), cy: Y(projection), r: 3, fill: C.card, stroke: C.accent, 'stroke-width': 1.5 }));
    svg.append(sv('path', { d: dCur, fill: 'none', stroke: C.accent, 'stroke-width': 1.8, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }),
      sv('circle', { cx: X(jour), cy: Y(ceMois[jour]), r: 4, fill: C.accent }));
    const hair = sv('line', { class: 'xh', y1: T, y2: H - B, visibility: 'hidden' }), hit = sv('rect', { x: L, y: 0, width: Wd - L - R, height: H, fill: 'transparent' });
    hit.addEventListener('mousemove', e => {
      const r = svg.getBoundingClientRect(), d = Math.max(1, Math.min(N, Math.round(1 + ((e.clientX - r.left) * (Wd / r.width) - L) / (Wd - L - R) * (N - 1))));
      hair.setAttribute('x1', X(d)); hair.setAttribute('x2', X(d)); hair.setAttribute('visibility', 'visible');
      showTip(e, tipBox('Jour ' + d, [d <= jour ? ['Dépensé', eur(ceMois[d], false), C.accent] : ['Projection', eur(ceMois[jour] + (projection - ceMois[jour]) * (d - jour) / (N - jour), false), C.accent], hasRef ? ['Rythme habituel', eur(typ(d), false), C.mut] : null].filter(Boolean)));
    });
    hit.addEventListener('mouseleave', () => { hair.setAttribute('visibility', 'hidden'); hideTip(); });
    svg.append(hair, hit);
    el.replaceChildren(svg, h('div', { class: 'an-leg' }, h('span', null, h('i', { style: { background: C.accent } }), 'ce mois-ci'), h('span', null, h('i', { class: 'dash' }), 'rythme habituel'), h('span', null, h('i', { class: 'dot' }), 'projection')));
  });
}

/* Net mensuel autour de zéro : barre vers le haut = mois excédentaire, vers le bas = déficitaire. */
function netChart(items) {
  const el = h('div', { class: 'chart' });
  return onResize(el, Wd => {
    const H = 240, L = 46, R = 6, T = 12, B = 26;
    const m0 = Math.max(1, ...items.map(x => Math.abs(x.rev - x.dep))), mag = Math.pow(10, Math.floor(Math.log10(m0))), M = Math.ceil(m0 / mag * 2) / 2 * mag;
    const Y = v => T + (H - T - B) * (1 - (v + M) / (2 * M)), bw = (Wd - L - R) / items.length, gap = Math.min(18, bw * .38), pas = Math.ceil(items.length / 12);
    const svg = sv('svg', { viewBox: `0 0 ${Wd} ${H}`, height: H });
    for (const v of [-M, -M / 2, 0, M / 2, M]) svg.append(sv('line', { class: 'gl', x1: L, x2: Wd - R, y1: Y(v), y2: Y(v), style: v === 0 ? 'stroke:var(--mut2)' : null }), sv('text', { class: 'ax', x: L - 10, y: Y(v) + 3.5, 'text-anchor': 'end' }, (v > 0 ? '+' : '') + k0(v)));
    items.forEach((it, i) => {
      const net = it.rev - it.dep, x = L + i * bw + gap / 2, w = bw - gap, y = Math.min(Y(net), Y(0)), hh = Math.max(1.5, Math.abs(Y(net) - Y(0)));
      const g = sv('g', { style: 'cursor:default', opacity: it.cur ? .55 : 1 });
      g.append(sv('rect', { x, y, width: w, height: hh, rx: 2, fill: net >= 0 ? C.rev : C.dep }), sv('rect', { x: L + i * bw, y: T, width: bw, height: H - T - B, fill: 'transparent' }));
      if (!(i % pas)) g.append(sv('text', { class: 'ax', x: x + w / 2, y: H - 6, 'text-anchor': 'middle' }, it.label));
      g.addEventListener('mousemove', e => showTip(e, tipBox(it.long, [['Revenus', eur(it.rev, false), C.rev], ['Dépenses', eur(it.dep, false), C.dep], ['Net', signe(net)]])));
      g.addEventListener('mouseleave', hideTip);
      svg.append(g);
    });
    el.replaceChildren(svg);
  });
}

/* Une case par jour sur 26 semaines (colonnes = semaines, lignes = lundi → dimanche) ; plus c'est clair, plus la journée a coûté. */
function heatmap(parJour, t) {
  const fin = parseDay(t), debut = new Date(fin); debut.setDate(debut.getDate() - ((fin.getDay() + 6) % 7) - 25 * 7);
  const vals = []; for (const d = new Date(debut); d <= fin; d.setDate(d.getDate() + 1)) { const o = parJour.get(iso(d)); if (o && o.v > 0) vals.push(o.v); }
  const tri = vals.slice().sort((a, b) => a - b), p90 = tri.length ? tri[Math.min(tri.length - 1, Math.floor(tri.length * .9))] : 1;
  const grid = h('div', { class: 'an-heat' });
  let dernierMois = -1;
  for (let w = 0; w < 26; w++) {
    const col = h('div', { class: 'col' });
    const lundi = new Date(debut); lundi.setDate(lundi.getDate() + w * 7);
    col.append(h('span', { class: 'mo' }, lundi.getMonth() !== dernierMois && lundi.getDate() <= 7 ? monthShort(lundi.getMonth()) : ''));
    if (lundi.getDate() <= 7) dernierMois = lundi.getMonth();
    for (let j = 0; j < 7; j++) {
      const d = new Date(lundi); d.setDate(d.getDate() + j);
      if (d > fin) { col.append(h('i', { class: 'off' })); continue; }
      const k = iso(d), o = parJour.get(k), v = o ? o.v : 0;
      const cell = h('i', { style: { background: v > 0 ? accentA(.12 + .88 * Math.min(1, v / p90)) : null } });
      cell.addEventListener('mousemove', e => showTip(e, tipBox(eur(v), [[parseDay(k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }), ''], o ? ['Plus gros poste : ' + o.top.lib, eur(o.top.montant, false)] : ['Aucune dépense', '']])));
      cell.addEventListener('mouseleave', hideTip);
      col.append(cell);
    }
    grid.append(col);
  }
  return h('div', null, grid, h('div', { class: 'an-leg' }, h('span', null, 'moins'), h('span', { class: 'scale' }, [.12, .35, .6, .85, 1].map(a => h('i', { style: { background: accentA(a) } }))), h('span', null, `plus (${eur(p90, false)} et au-delà)`)));
}
