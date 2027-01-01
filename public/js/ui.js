/* Atrium — briques d'interface : DOM, formats, icônes, modales, toasts, formulaires. */

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) { if (x == null) continue; p.startsWith('--') ? el.style.setProperty(p, x) : (el.style[p] = x); }
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'value') el.value = v;
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/* ---------- thème : couleurs système lues dans app.css (clair / sombre) au moment du rendu ---------- */
let rootStyle = null;
export const cssVar = name => (rootStyle ||= getComputedStyle(document.documentElement)).getPropertyValue(name).trim();

/* ---------- formats ---------- */
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const nf0 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 });
export const eur = (n, dec = true) => n == null || isNaN(n) ? '—' : (dec ? nf2 : nf0).format(n) + ' €';
export const num = n => nf0.format(n);
export const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const days = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
const MOIS_L = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
export const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
export const monthShort = m => MOIS[m];
export const monthLong = m => MOIS_L[m];
export const dShort = s => { const d = parseDay(s); return `${d.getDate()} ${MOIS[d.getMonth()]}`; };
export const dLong = s => { const d = parseDay(s); return `${JOURS[d.getDay()]} ${d.getDate()} ${MOIS_L[d.getMonth()]}`; };
export const ym = s => s.slice(0, 7);
export const ymLabel = k => { const [y, m] = k.split('-').map(Number); return `${MOIS_L[m - 1]} ${y}`; };
export const hm = isoStr => { const d = new Date(isoStr); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
export function rel(s) {
  const n = days(today(), s);
  if (n === 0) return "aujourd'hui";
  if (n === 1) return 'demain';
  if (n === -1) return 'hier';
  if (n > 0) return n < 60 ? `dans ${n} j` : `dans ${Math.round(n / 30)} mois`;
  return -n < 60 ? `il y a ${-n} j` : `il y a ${Math.round(-n / 30)} mois`;
}

/* ---------- icônes (traits 1.5) ---------- */
const P = {
  home: 'M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6H9v6H4.5a1 1 0 0 1-1-1z',
  wallet: 'M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3.5M4 7.5V18a2 2 0 0 0 2 2h14V8.5H6.5A2.5 2.5 0 0 1 4 7.5zM16.5 14.5h.01',
  check: 'M8.5 11.5l3 3 8-8M20 12.5V19a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h9',
  bag: 'M5.5 8h13l1 12.5h-15zM9 8V6.5a3 3 0 0 1 6 0V8',
  swap: 'M4.5 8.5h15L16 5M19.5 15.5h-15L8 19',
  car: 'M4 16.5h16M5 16.5V13l1.8-4.6A2 2 0 0 1 8.7 7h6.6a2 2 0 0 1 1.9 1.4L19 13v3.5M7 16.5V19M17 16.5V19M5 13h14M8 15h.01M16 15h.01',
  calendar: 'M4.5 6.5h15V20h-15zM4.5 10.5h15M8.5 3.5v4M15.5 3.5v4',
  brain: 'M12 5a3.5 3.5 0 0 0-6.5 1.8A3.2 3.2 0 0 0 4 12.5 3.3 3.3 0 0 0 6.5 18 3 3 0 0 0 12 19M12 5a3.5 3.5 0 0 1 6.5 1.8 3.2 3.2 0 0 1 1.5 5.7 3.3 3.3 0 0 1-2.5 5.5A3 3 0 0 1 12 19M12 5v14',
  terminal: 'M4 5h16v14H4zM8 10l2.5 2L8 14M13 14.5h3.5',
  layers: 'M12 4l8.5 4.25L12 12.5 3.5 8.25zM3.5 12.25L12 16.5l8.5-4.25M3.5 16.25L12 20.5l8.5-4.25',
  plus: 'M12 5v14M5 12h14',
  folder: 'M3.5 7a1.5 1.5 0 0 1 1.5-1.5h4.2l2 2.3H19a1.5 1.5 0 0 1 1.5 1.5v8.2A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5z',
  x: 'M6.5 6.5l11 11M17.5 6.5l-11 11',
  trash: 'M4.5 7h15M10 11v6M14 11v6M6.5 7l1 13h9l1-13M9.5 7V4.5h5V7',
  edit: 'M4.5 19.5h4l10-10-4-4-10 10zM13 7l4 4',
  left: 'M14.5 6l-6 6 6 6',
  right: 'M9.5 6l6 6-6 6',
  link: 'M14 4.5h5.5V10M19.5 4.5l-8.5 8.5M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  phone: 'M5 4.5h3.5l1.8 4.5-2.3 1.4a11 11 0 0 0 5.6 5.6l1.4-2.3 4.5 1.8V19a1.5 1.5 0 0 1-1.5 1.5A15.5 15.5 0 0 1 3.5 6 1.5 1.5 0 0 1 5 4.5z',
  note: 'M5 4.5h10l4 4V19.5H5zM15 4.5v4h4M8.5 12.5h7M8.5 16h5',
  bulb: 'M9 18h6M10 21h4M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.4 1.1 2.2v.5h5v-.5c0-.8.4-1.6 1.1-2.2A6 6 0 0 0 12 3z',
  zin: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5M10.5 8v5M8 10.5h5',
  zout: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5M8 10.5h5',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  expand: 'M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7',
  play: 'M8 5.5v13l10.5-6.5z',
  pause: 'M8.5 5.5v13M15.5 5.5v13',
  search: 'M10.5 4.5a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM15 15l5 5',
  refresh: 'M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v4h-4',
  claude: 'M4.5 5.5h15v10h-8l-4.5 3.5v-3.5H4.5zM12 7.6l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z',   // bulle + étincelle (onglet Claude)
    spark: 'M12 3.5l1.8 5.2 5.2 1.8-5.2 1.8L12 17.5l-1.8-5.2L5 10.5l5.2-1.8z',
  fuel: 'M5 20V5.5A1.5 1.5 0 0 1 6.5 4h6A1.5 1.5 0 0 1 14 5.5V20M4 20h11M14 9h2.5a1.5 1.5 0 0 1 1.5 1.5v6a1.5 1.5 0 0 0 3 0V8l-2.5-2.5M7.5 8h4',
  gauge: 'M4 16a8 8 0 1 1 16 0M12 16l3.5-4.5M7 16h.01M17 16h.01',
  lock: 'M6.5 10.5h11V20h-11zM8.75 10.5V8a3.25 3.25 0 0 1 6.5 0v2.5M12 14v2.5',
  unlock: 'M6.5 10.5h11V20h-11zM8.75 10.5V6a3.25 3.25 0 0 1 6.5 0v.5M12 14v2.5',
  // engrenage à 8 dents (dents : arcs de rayon 9, creux : arcs de rayon 6,9) + moyeu
  // soleil et interrupteur
  lampe: 'M12 8.25a3.75 3.75 0 1 1 0 7.5 3.75 3.75 0 0 1 0-7.5zM12 2.75v2.5M12 18.75v2.5M2.75 12h2.5M18.75 12h2.5M5.46 5.46l1.77 1.77M16.77 16.77l1.77 1.77M5.46 18.54l1.77-1.77M16.77 7.23l1.77-1.77',
  power: 'M12 3.5v8M7.05 6.4a7.25 7.25 0 1 0 9.9 0',
  disque: 'M4 7.5C4 5.6 7.6 4 12 4s8 1.6 8 3.5v9c0 1.9-3.6 3.5-8 3.5s-8-1.6-8-3.5zM4 7.5C4 9.4 7.6 11 12 11s8-1.6 8-3.5M4 12c0 1.9 3.6 3.5 8 3.5s8-1.6 8-3.5',
  mail: 'M3.5 6.5h17v11h-17zM3.5 7l8.5 6.5L20.5 7',
  bouclier: 'M12 3.5l7 2.6v5.4c0 4.4-3 7.6-7 9-4-1.4-7-4.6-7-9V6.1zM9 12l2 2 4-4',
  bulle: 'M4.5 5.5h15v10h-8l-4.5 3.5v-3.5H4.5z',
  haltere: 'M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11',
  photo: 'M3.5 6.5h17v12h-17zM3.5 15.5l5-5 4 4 2.5-2.5 5.5 5.5M15.5 9.5h.01',
  cube: 'M12 3.5l8 4.5v8l-8 4.5-8-4.5v-8zM4 8l8 4.5L20 8M12 12.5v8',
  bell: 'M6.5 16.5V11a5.5 5.5 0 0 1 11 0v5.5l1.5 1.5H5zM10 20.5a2.2 2.2 0 0 0 4 0',
  gear: 'M10.51 5.26L10.83 3.08A9 9 0 0 1 13.17 3.08L13.49 5.26A6.9 6.9 0 0 1 15.71 6.18L17.48 4.86A9 9 0 0 1 19.14 6.52L17.82 8.29A6.9 6.9 0 0 1 18.74 10.51L20.92 10.83A9 9 0 0 1 20.92 13.17L18.74 13.49A6.9 6.9 0 0 1 17.82 15.71L19.14 17.48A9 9 0 0 1 17.48 19.14L15.71 17.82A6.9 6.9 0 0 1 13.49 18.74L13.17 20.92A9 9 0 0 1 10.83 20.92L10.51 18.74A6.9 6.9 0 0 1 8.29 17.82L6.52 19.14A9 9 0 0 1 4.86 17.48L6.18 15.71A6.9 6.9 0 0 1 5.26 13.49L3.08 13.17A9 9 0 0 1 3.08 10.83L5.26 10.51A6.9 6.9 0 0 1 6.18 8.29L4.86 6.52A9 9 0 0 1 6.52 4.86L8.29 6.18A6.9 6.9 0 0 1 10.51 5.26ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0z',
};
export function icon(name, cls = '') {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ico ' + cls);
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', P[name] || '');
  svg.append(p);
  return svg;
}

/* ---------- markdown très léger (notes) ---------- */
export function md(text) {
  const box = h('div', { class: 'notes' });
  let ul = null;
  for (const raw of String(text || '').split('\n')) {
    const line = raw.trim();
    if (!line) { ul = null; continue; }
    const li = line.match(/^[-•]\s+(.*)$/);
    const node = h(li ? 'li' : 'p');
    inline(node, li ? li[1] : line);
    if (li) { if (!ul) { ul = h('ul'); box.append(ul); } ul.append(node); }
    else { ul = null; box.append(node); }
  }
  return box;
}
function inline(node, s) {
  const re = /(\*\*[^*]+\*\*|`[^`]+`)/g; let last = 0, m;
  while ((m = re.exec(s))) {
    node.append(s.slice(last, m.index));
    node.append(m[0].startsWith('**') ? h('b', null, m[0].slice(2, -2)) : h('code', null, m[0].slice(1, -1)));
    last = m.index + m[0].length;
  }
  node.append(s.slice(last));
}

/* ---------- toasts ---------- */
export function toast(msg, { action, bad, ms = 4500 } = {}) {
  const t = h('div', { class: 'toast' + (bad ? ' bad' : '') }, h('span', null, msg));
  if (action) t.append(h('button', { onclick: () => { action.fn(); t.remove(); } }, action.label));
  document.getElementById('toasts').append(t);
  setTimeout(() => t.remove(), action ? ms + 2500 : ms);
}

/* ---------- modales ---------- */
let openCount = 0;
const ouvertes = new Set();
export const modalOpen = () => openCount > 0;
/* ferme toutes les modales (écran « hors ligne » : plus aucune donnée à l'écran) */
export function closeModals() { for (const c of [...ouvertes]) c(); }
export function modal({ title, body, wide, foot }) {
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') }, h('h2', null, title), body, foot);
  const ov = h('div', { class: 'ov', onmousedown: e => { if (e.target === ov) close(); } }, box);
  const onKey = e => { if (e.key === 'Escape') close(); };
  function close() { if (!ov.isConnected) return; ov.remove(); openCount--; ouvertes.delete(close); document.removeEventListener('keydown', onKey); }
  document.addEventListener('keydown', onKey);
  document.body.append(ov); openCount++; ouvertes.add(close);
  setTimeout(() => box.querySelector('input:not([type=checkbox]),textarea,select')?.focus(), 30);
  return { close, box };
}

export function confirmBox(title, message, { ok = 'Confirmer', danger = false } = {}) {
  return new Promise(res => {
    let m;
    const done = v => { m.close(); res(v); };
    m = modal({
      title, body: h('div', { class: 'preview' }, message),
      foot: h('div', { class: 'foot' }, h('div', { class: 'r' },
        h('button', { class: 'btn ghost', onclick: () => done(false) }, 'Annuler'),
        h('button', { class: 'btn ' + (danger ? 'danger' : 'pri'), onclick: () => done(true) }, ok))),
    });
  });
}

export function seg(options, value, onChange) {
  const box = h('div', { class: 'seg' });
  const draw = v => { box.replaceChildren(...options.map(o => {
    const [val, lab] = Array.isArray(o) ? o : [o, o];
    return h('button', { type: 'button', class: val === v ? 'on' : '', onclick: () => { draw(val); onChange(val); } }, lab);
  })); };
  draw(value);
  return box;
}

/* ---------- formulaire générique en modale ----------
   fields : [{ key, label, type: text|number|date|time|textarea|select|seg|check|list, options, required, placeholder, show(values), hint }]
   onSubmit(values) -> Promise ; onDelete() optionnel ; preview(values) -> Node|string optionnel */
export function formModal({ title, fields, values = {}, submit = 'Enregistrer', onSubmit, onDelete, preview, wide }) {
  const v = Object.assign({}, values);
  const err = h('div', { class: 'err' });
  const prev = preview ? h('div', { class: 'preview' }) : null;
  const rows = [];
  const refresh = () => {
    for (const r of rows) r.el.style.display = r.f.show && !r.f.show(v) ? 'none' : '';
    if (prev) { const p = preview(v); prev.replaceChildren(...(p ? [p] : [])); prev.style.display = p ? '' : 'none'; }
  };
  const set = (k, val) => { v[k] = val; refresh(); };

  for (const f of fields) {
    let ctl;
    const cur = v[f.key] ?? '';
    if (f.type === 'textarea') ctl = h('textarea', { placeholder: f.placeholder || '', value: cur, oninput: e => set(f.key, e.target.value) });
    else if (f.type === 'select') ctl = h('select', { onchange: e => set(f.key, e.target.value) },
      f.options.map(o => { const [val, lab] = Array.isArray(o) ? o : [o, o]; return h('option', { value: val, selected: val === cur }, lab); }));
    else if (f.type === 'seg') ctl = seg(f.options, cur, val => set(f.key, val));
    else if (f.type === 'check') ctl = h('label', { class: 'check-line' },
      h('input', { type: 'checkbox', checked: !!v[f.key], onchange: e => set(f.key, e.target.checked) }), f.label);
    else {
      const id = 'dl-' + Math.random().toString(36).slice(2);
      ctl = h('input', { type: f.type === 'list' ? 'text' : (f.type || 'text'), placeholder: f.placeholder || '', value: cur,
        step: f.step || (f.type === 'number' ? 'any' : null), list: f.type === 'list' ? id : null,
        oninput: e => set(f.key, e.target.value) });
      if (f.type === 'list') ctl = [ctl, h('datalist', { id }, (f.options || []).map(o => h('option', { value: o })))];
    }
    // seg : pas de <label> autour (Safari renvoie sinon chaque clic sur le premier bouton)
    const el = f.type === 'check' ? h('div', null, ctl) : h(f.type === 'seg' ? 'div' : 'label', { class: 'f' }, f.label + (f.required ? ' *' : ''), ctl, f.hint ? h('span', { class: 'hint' }, f.hint) : null);
    rows.push({ f, el });
  }

  const body = h('form', { class: 'form', onsubmit: e => { e.preventDefault(); go(); } }, layout(rows, fields), prev, err);
  let busy = false;
  async function go() {
    for (const f of fields) {
      if (f.required && !(f.show && !f.show(v)) && (v[f.key] === '' || v[f.key] == null)) { err.textContent = `« ${f.label} » est requis.`; return; }
    }
    if (busy) return; busy = true; err.textContent = '';
    try { await onSubmit(v); m.close(); }
    catch (e) { err.textContent = e.message; }
    finally { busy = false; }
  }
  const foot = h('div', { class: 'foot' },
    onDelete ? h('button', { type: 'button', class: 'btn ghost danger', onclick: async () => {
      if (await confirmBox('Supprimer ?', 'Cette action est définitive (le journal en garde la trace).', { ok: 'Supprimer', danger: true })) {
        try { await onDelete(); m.close(); } catch (e) { err.textContent = e.message; }
      } } }, icon('trash', 'sm'), 'Supprimer') : null,
    h('div', { class: 'r' }, h('button', { type: 'button', class: 'btn ghost', onclick: () => m.close() }, 'Annuler'),
      h('button', { type: 'button', class: 'btn pri', onclick: go }, submit)));
  const m = modal({ title, body, foot, wide });
  refresh();
  return m;
}

function layout(rows, fields) {
  // Les champs marqués `half` se rangent par deux
  const out = []; let pair = null;
  rows.forEach((r, i) => {
    if (fields[i].half) { if (!pair) { pair = h('div', { class: 'row' }); out.push(pair); } pair.append(r.el); if (pair.children.length === 2) pair = null; }
    else { pair = null; out.push(r.el); }
  });
  return out;
}

export const empty = (title, text) => h('div', { class: 'empty' }, h('b', null, title), text);
