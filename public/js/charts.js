/* Atrium — graphiques SVG faits main (aucune dépendance) : ligne, barres empilées, barres horizontales, anneau, sparkline. */
import { h, cssVar } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}, ...kids) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  for (const c of kids) if (c) el.append(c);
  return el;
};
let gid = 0;

// Couleurs système, résolues à la lecture (PALETTE[i]) pour suivre le thème clair / sombre.
export const PALETTE = [];
['--blue', '--orange', '--green', '--purple', '--teal', '--pink'].forEach((v, i) => Object.defineProperty(PALETTE, i, { get: () => cssVar(v), enumerable: true }));

/* ---------- infobulle partagée ---------- */
const tip = () => document.getElementById('tip');
export function showTip(e, content) {
  const t = tip(); t.replaceChildren(content); t.classList.add('on');
  const w = t.offsetWidth, hgt = t.offsetHeight;
  let x = e.clientX + 16, y = e.clientY - hgt - 12;
  if (x + w > innerWidth - 10) x = e.clientX - w - 16;
  if (y < 10) y = e.clientY + 18;
  t.style.left = x + 'px'; t.style.top = y + 'px';
}
export const hideTip = () => tip().classList.remove('on');
export const tipBox = (title, rows = []) => h('div', null, h('b', null, title),
  rows.map(([lab, val, color]) => h('div', { class: 'r' }, h('span', null, color ? h('i', { style: { background: color } }) : null, lab), h('span', null, val))));

/* ---------- échelles ---------- */
function niceTicks(min, max, n = 4) {
  if (min === max) { min -= 1; max += 1; }
  const step0 = (max - min) / n, mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(m => m >= step0);
  const lo = Math.floor(min / step) * step, hi = Math.ceil(max / step) * step;
  const out = []; for (let v = lo; v <= hi + step / 2; v += step) out.push(+v.toFixed(10));
  return out;
}
const compact = v => Math.abs(v) >= 1000 ? (v / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' k' : v.toLocaleString('fr-FR', { maximumFractionDigits: 0 });

function responsive(el, draw) {
  let w = 0;
  const ro = new ResizeObserver(() => { const nw = el.clientWidth; if (nw && Math.abs(nw - w) > 2) { w = nw; draw(nw); } });
  ro.observe(el);
  return el;
}

/* ---------- courbe ----------
   series : [{ name, color, points:[{x:Date, y}], fill, dash }] ; la 1re série pilote l'infobulle */
export function lineChart({ series, height = 230, yFmt = compact, tipFmt, xFmt }) {
  const el = h('div', { class: 'chart' });
  return responsive(el, W => {
    const H = height, L = 46, R = 10, T = 12, B = 26;
    const all = series.flatMap(sr => sr.points);
    if (all.length < 2) { el.replaceChildren(h('div', { class: 'empty' }, 'Pas encore assez de points.')); return; }
    const xs = all.map(p => +p.x), ys = all.map(p => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    const ticks = niceTicks(Math.min(...ys), Math.max(...ys));
    const y0 = ticks[0], y1 = ticks[ticks.length - 1];
    const X = v => L + (W - L - R) * ((+v - x0) / ((x1 - x0) || 1));
    const Y = v => T + (H - T - B) * (1 - (v - y0) / ((y1 - y0) || 1));
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
    const id = 'g' + (++gid);
    svg.append(s('defs', {}, s('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 },
      s('stop', { offset: '0%', 'stop-color': series[0].color, 'stop-opacity': .22 }),
      s('stop', { offset: '100%', 'stop-color': series[0].color, 'stop-opacity': 0 }))));
    for (const t of ticks) {
      svg.append(s('line', { class: 'gl', x1: L, x2: W - R, y1: Y(t), y2: Y(t) }));
      const tx = s('text', { class: 'ax', x: L - 10, y: Y(t) + 3.5, 'text-anchor': 'end' }); tx.textContent = yFmt(t); svg.append(tx);
    }
    // repères de mois
    const d = new Date(x0); d.setDate(1); d.setMonth(d.getMonth() + 1); d.setHours(0, 0, 0, 0);
    const months = []; while (+d <= x1) { months.push(new Date(d)); d.setMonth(d.getMonth() + 1); }
    const every = Math.ceil(months.length / Math.max(1, Math.floor((W - L) / 70)));
    months.forEach((m, i) => {
      if (i % every) return;
      const tx = s('text', { class: 'ax', x: X(m), y: H - 6, 'text-anchor': 'middle' });
      tx.textContent = xFmt ? xFmt(m) : m.toLocaleDateString('fr-FR', { month: 'short' }); svg.append(tx);
    });
    // `behind: true` : série dessinée sous les autres (courbe fantôme), sans toucher à l'ordre logique (series[0] reste la principale)
    const marques = [];
    series.map((sr, k) => [sr, k]).sort((a, b) => (b[0].behind ? 1 : 0) - (a[0].behind ? 1 : 0)).forEach(([sr, k]) => {
      if (sr.points.length < 1) return;
      const dPath = sr.points.map((p, i) => (i ? 'L' : 'M') + X(p.x).toFixed(1) + ' ' + Y(p.y).toFixed(1)).join(' ');
      if (sr.behind && sr.points.length > 1) svg.append(s('path', { d: `${dPath} L${X(sr.points.at(-1).x)} ${H - B} L${X(sr.points[0].x)} ${H - B} Z`, fill: sr.color, 'fill-opacity': .07 }));
      if (k === 0 && sr.fill !== false) svg.append(s('path', { d: `${dPath} L${X(sr.points.at(-1).x)} ${H - B} L${X(sr.points[0].x)} ${H - B} Z`, fill: `url(#${id})` }));
      const path = s('path', { d: dPath, fill: 'none', stroke: sr.color, 'stroke-width': sr.dash ? 1.2 : 1.7, 'stroke-dasharray': sr.dash ? '4 4' : null, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', 'stroke-opacity': sr.opacity ?? null });
      if (k === 0) { const len = 4000; path.style.strokeDasharray = sr.dash ? '' : len; path.style.strokeDashoffset = sr.dash ? '' : len; path.style.transition = 'stroke-dashoffset 1s cubic-bezier(.2,.8,.2,1)'; requestAnimationFrame(() => requestAnimationFrame(() => { path.style.strokeDashoffset = 0; })); }
      svg.append(path);
      if (sr.dots) for (const p of sr.points) svg.append(s('circle', { cx: X(p.x), cy: Y(p.y), r: 2.6, fill: sr.color }));
      // repère isolé (ex. palier d'épargne) : posé au-dessus de la zone de survol, avec sa propre info-bulle (marker.tip)
      if (sr.marker) for (const p of sr.points) marques.push([sr, p]);
    });
    // survol
    const hair = s('line', { class: 'xh', y1: T, y2: H - B, visibility: 'hidden' });
    const dot = s('circle', { r: 4, fill: cssVar('--card'), stroke: series[0].color, 'stroke-width': 2, visibility: 'hidden' });
    const hit = s('rect', { x: L, y: 0, width: W - L - R, height: H, fill: 'transparent' });
    svg.append(hair, dot, hit);
    for (const [sr, p] of marques) {
      const g = s('g', { style: 'cursor:help' });
      g.append(s('circle', { cx: X(p.x), cy: Y(p.y), r: 12, fill: 'transparent' }),
        s('circle', { cx: X(p.x), cy: Y(p.y), r: 5, fill: cssVar('--card'), stroke: sr.color, 'stroke-width': 2 }));
      if (sr.marker.label) {
        const aDroite = X(p.x) < W - R - 120;
        const tx = s('text', { class: 'ax', x: X(p.x) + (aDroite ? 9 : -9), y: Y(p.y) + 4, 'text-anchor': aDroite ? 'start' : 'end', fill: sr.color, style: 'font-weight:600' });
        tx.textContent = sr.marker.label; g.append(tx);
      }
      if (sr.marker.tip) {
        const voir = e => showTip(e, sr.marker.tip(p));
        g.addEventListener('mousemove', voir); g.addEventListener('click', voir); g.addEventListener('mouseleave', hideTip);
      }
      svg.append(g);
    }
    const pts = series[0].points;
    hit.addEventListener('mousemove', e => {
      const r = svg.getBoundingClientRect(), mx = (e.clientX - r.left) * (W / r.width);
      let best = pts[0]; for (const p of pts) if (Math.abs(X(p.x) - mx) < Math.abs(X(best.x) - mx)) best = p;
      hair.setAttribute('x1', X(best.x)); hair.setAttribute('x2', X(best.x)); hair.setAttribute('visibility', 'visible');
      dot.setAttribute('cx', X(best.x)); dot.setAttribute('cy', Y(best.y)); dot.setAttribute('visibility', 'visible');
      showTip(e, tipFmt ? tipFmt(best) : tipBox(yFmt(best.y), [[new Date(best.x).toLocaleDateString('fr-FR'), '']]));
    });
    hit.addEventListener('mouseleave', () => { hair.setAttribute('visibility', 'hidden'); dot.setAttribute('visibility', 'hidden'); hideTip(); });
    el.replaceChildren(svg);
  });
}

/* ---------- barres empilées ----------
   bars : [{ key, label, segs:[{ name, v, color }], tip }] ; onClick(key) ; selected */
export function barChart({ bars, height = 230, yFmt = compact, onClick, selected }) {
  const el = h('div', { class: 'chart' });
  return responsive(el, W => {
    const H = height, L = 46, R = 6, T = 12, B = 26;
    if (!bars.length) { el.replaceChildren(h('div', { class: 'empty' }, 'Aucune donnée.')); return; }
    const tot = bars.map(b => b.segs.reduce((a, x) => a + x.v, 0));
    const ticks = niceTicks(0, Math.max(...tot, 1));
    const y1 = ticks.at(-1);
    const Y = v => T + (H - T - B) * (1 - v / y1);
    const bw = (W - L - R) / bars.length, gap = Math.min(18, bw * .38);
    const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, height: H });
    for (const t of ticks) {
      svg.append(s('line', { class: 'gl', x1: L, x2: W - R, y1: Y(t), y2: Y(t) }));
      const tx = s('text', { class: 'ax', x: L - 10, y: Y(t) + 3.5, 'text-anchor': 'end' }); tx.textContent = yFmt(t); svg.append(tx);
    }
    bars.forEach((b, i) => {
      const x = L + i * bw + gap / 2, w = bw - gap;
      const g = s('g', { style: `cursor:${onClick ? 'pointer' : 'default'};transition:opacity .2s`, opacity: selected && selected !== b.key ? .38 : 1 });
      let acc = 0;
      b.segs.forEach(sg => {
        if (sg.v <= 0) return;
        const yTop = Y(acc + sg.v), hh = Y(acc) - yTop;
        const r = s('rect', { x, y: Y(acc), width: w, height: 0, fill: sg.color, rx: 2 });
        r.style.transition = 'y .6s cubic-bezier(.2,.8,.2,1), height .6s cubic-bezier(.2,.8,.2,1)';
        requestAnimationFrame(() => requestAnimationFrame(() => { r.setAttribute('y', yTop); r.setAttribute('height', Math.max(0, hh - .8)); }));
        g.append(r); acc += sg.v;
      });
      g.append(s('rect', { x: L + i * bw, y: T, width: bw, height: H - T - B, fill: 'transparent' }));
      const tx = s('text', { class: 'ax', x: x + w / 2, y: H - 6, 'text-anchor': 'middle', style: selected === b.key ? 'fill:var(--txt);font-weight:600' : null }); tx.textContent = b.label;
      g.addEventListener('mousemove', e => showTip(e, b.tip ? b.tip() : tipBox(yFmt(tot[i]), b.segs.filter(x => x.v > 0).map(x => [x.name, yFmt(x.v), x.color]))));
      g.addEventListener('mouseleave', hideTip);
      if (onClick) g.addEventListener('click', () => { hideTip(); onClick(b.key); });
      svg.append(g, tx);
    });
    el.replaceChildren(svg);
  });
}

/* ---------- barres horizontales (HTML) ----------
   items : [{ label, v, color, budget, onClick, sub }] */
export function hbars(items, { fmt = v => v.toLocaleString('fr-FR', { maximumFractionDigits: 0 }) + ' €' } = {}) {
  const max = Math.max(1, ...items.map(i => Math.max(i.v, i.budget || 0)));
  const box = h('div', { class: 'hb' });
  for (const it of items) {
    const bar = h('i', { style: { width: '0%', background: it.color || 'var(--accent)' } });
    const over = it.budget && it.v > it.budget;
    box.append(h('div', { class: 'r' + (it.onClick ? ' click' : '') + (over ? ' over' : ''), onclick: it.onClick, title: it.budget ? `Budget ${fmt(it.budget)}` : null },
      h('span', { class: 'l' }, it.label),
      h('div', { class: 'track' }, bar, it.budget ? h('u', { style: { left: (it.budget / max * 100) + '%' } }) : null),
      h('span', { class: 'v' }, fmt(it.v), it.sub ? h('small', null, it.sub) : null)));
    requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.width = (it.v / max * 100) + '%'; }));
  }
  if (!items.length) box.append(h('div', { class: 'empty' }, 'Rien sur la période.'));
  return box;
}

/* ---------- anneau de progression ---------- */
export function ring(pct, { size = 168, label = '', value } = {}) {
  const r = size / 2 - 9, c = 2 * Math.PI * r;
  const arc = s('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: cssVar('--accent'), 'stroke-width': 7, 'stroke-linecap': 'round',
    'stroke-dasharray': c, 'stroke-dashoffset': c, transform: `rotate(-90 ${size / 2} ${size / 2})` });
  arc.style.transition = 'stroke-dashoffset 1.1s cubic-bezier(.2,.8,.2,1)';
  const svg = s('svg', { viewBox: `0 0 ${size} ${size}`, width: size, height: size },
    s('circle', { cx: size / 2, cy: size / 2, r, fill: 'none', stroke: cssVar('--fill2'), 'stroke-width': 7 }), arc);
  requestAnimationFrame(() => requestAnimationFrame(() => arc.setAttribute('stroke-dashoffset', c * (1 - Math.min(1, Math.max(0, pct / 100))))));
  return h('div', { class: 'ring', style: { width: size + 'px', height: size + 'px' } }, svg,
    h('div', { class: 'c' }, h('b', null, value ?? (Math.round(pct) + ' %')), h('span', null, label)));
}

/* ---------- sparkline ---------- */
export function sparkline(values, { height = 34, color = cssVar('--accent') } = {}) {
  const el = h('div', { class: 'spark' });
  return responsive(el, W => {
    if (values.length < 2) { el.replaceChildren(); return; }
    const mn = Math.min(...values), mx = Math.max(...values);
    const X = i => i / (values.length - 1) * W, Y = v => 3 + (height - 6) * (1 - (v - mn) / ((mx - mn) || 1));
    const d = values.map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1)).join(' ');
    const id = 'sp' + (++gid);
    el.replaceChildren(s('svg', { viewBox: `0 0 ${W} ${height}`, height, preserveAspectRatio: 'none' },
      s('defs', {}, s('linearGradient', { id, x1: 0, y1: 0, x2: 0, y2: 1 }, s('stop', { offset: '0%', 'stop-color': color, 'stop-opacity': .18 }), s('stop', { offset: '100%', 'stop-color': color, 'stop-opacity': 0 }))),
      s('path', { d: `${d} L${W} ${height} L0 ${height} Z`, fill: `url(#${id})` }),
      s('path', { d, fill: 'none', stroke: color, 'stroke-width': 1.4 })));
  });
}
