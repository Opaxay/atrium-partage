/* Atrium — moteur de figures interactives (ici : la scène 3D de Réglages › État du serveur).
   Il reçoit du HTML SANS AUCUN SCRIPT, nettoyé ici (liste blanche),
   que ce moteur rend interactif d'après des attributs data-* :
     - niveaux de détail : data-niveau="1..4" (visible à partir de ce niveau), data-niveau-max="n" ;
     - schémas zoomables : figure.cx-schema > svg[viewBox], zones à survoler [data-titre][data-info][data-detail],
       data-zoom sur une zone (clic = plonger dedans), zoom sémantique data-zoom-min / data-zoom-max ;
     - étapes animées : figure.cx-etapes + ol.cx-legendes, data-etape="n | =n | a-b", data-actif="n a-b" ;
     - glossaire : <dfn data-def="…">terme</dfn>, liste automatique dans div.cx-glossaire ;
     - échelles : ol.cx-echelle[data-unite][data-log] > li[data-valeur] ;
     - calculateurs : div.cx-calcul > label[data-var] + output[data-formule] + button[data-preset] ;
     - course de parallélisme : div.cx-course[data-taches] > div[data-nom][data-ouvriers][data-duree] ;
     - onglets : div.cx-onglets > [data-onglet].
   */
import { h, icon, seg, cssVar } from './ui.js';
import { showTip, hideTip } from './charts.js';

export const NIVEAUX = [[1, 'Essentiel'], [2, 'Comprendre'], [3, 'Technique'], [4, 'Expert']];
const REDUIT = matchMedia('(prefers-reduced-motion: reduce)');
const TACTILE = matchMedia('(hover: none)');
const GESTES = typeof window !== 'undefined' && 'ongesturestart' in window;   // Safari : pincement natif (GestureEvent)
const SVGNS = 'http://www.w3.org/2000/svg';
const COUL = { bleu: '--blue', vert: '--green', orange: '--orange', rouge: '--red', violet: '--purple', indigo: '--indigo', rose: '--pink', sarcelle: '--teal', jaune: '--yellow', gris: '--gray' };
const varCoul = n => `var(${COUL[n] || '--accent'})`;
const nf = (v, dec = 2) => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: dec });

/* ---------- nettoyage : liste blanche, aucun script ne passe ---------- */
const BANNIS = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'link', 'meta', 'base',
  'form', 'input', 'textarea', 'select', 'option', 'noscript', 'template', 'audio', 'video', 'source', 'track', 'portal',
  'foreignobject', 'set', 'animate', 'animatemotion', 'animatetransform', 'discard', 'handler', 'listener', 'canvas', 'dialog', 'slot']);
const URL_EXT = /^(https?:|mailto:)/i;
const IMG_OK = /^data:image\/(png|jpe?g|gif|webp|svg\+xml)[;,]/i;
const URL_CSS_EXT = /url\(\s*['"]?(?!#)/i;

function nettoyer(html) {
  const doc = new DOMParser().parseFromString(String(html), 'text/html');
  for (const el of [...doc.body.querySelectorAll('*')]) {
    if (!el.isConnected) continue;
    const nom = el.localName.toLowerCase(), svg = el.namespaceURI === SVGNS;
    if (BANNIS.has(nom)) { el.remove(); continue; }
    for (const a of [...el.attributes]) {
      const n = a.name.toLowerCase(), v = a.value.trim();
      if (n.startsWith('on') || ['srcdoc', 'formaction', 'action', 'target', 'ping', 'autofocus'].includes(n)) el.removeAttribute(a.name);
      else if (n === 'href' || n === 'xlink:href') {
        const ok = v.startsWith('#') || (nom === 'a' && URL_EXT.test(v)) || (svg && nom === 'image' && IMG_OK.test(v));
        if (!ok) el.removeAttribute(a.name);
      } else if (n === 'src') { if (!(nom === 'img' && IMG_OK.test(v))) el.removeAttribute(a.name); }
      else if ((n === 'style' || /^(fill|stroke|filter|clip-path|mask|marker-(start|mid|end))$/.test(n)) && URL_CSS_EXT.test(v)) el.removeAttribute(a.name);
    }
    if (nom === 'a' && URL_EXT.test(el.getAttribute('href') || '')) { el.setAttribute('target', '_blank'); el.setAttribute('rel', 'noopener noreferrer'); }
    if (nom === 'img' && !el.hasAttribute('src')) el.remove();
    if (nom === 'button') el.setAttribute('type', 'button');
  }
  return doc.body;
}

/* Identifiants préfixés par la page : pas de collision avec l'appli ni entre deux pages (dégradés, marqueurs, ancres). */
function prefixer(racine, slug) {
  const pre = 'cx-' + slug + '-', map = new Map();
  for (const el of racine.querySelectorAll('[id]')) { map.set(el.id, pre + el.id); el.id = pre + el.id; }
  if (!map.size) return;
  const urls = v => v.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q, id) => map.has(id) ? `url(#${map.get(id)})` : m);
  for (const el of racine.querySelectorAll('*')) for (const a of el.attributes) {
    const n = a.name.toLowerCase();
    if ((n === 'href' || n === 'xlink:href') && a.value.startsWith('#')) { const id = a.value.slice(1); if (map.has(id)) a.value = '#' + map.get(id); }
    else if (a.value.includes('url(')) a.value = urls(a.value);
    else if (['aria-labelledby', 'aria-describedby', 'for'].includes(n)) a.value = a.value.split(/\s+/).map(id => map.get(id) || id).join(' ');
  }
}

/* ---------- infobulles : [data-info] et dfn[data-def], partout dans la page ---------- */
const CIBLE = '[data-info], dfn[data-def]';
function contenuInfo(el) {
  const titre = el.dataset.titre || (el.localName === 'dfn' ? el.textContent.trim() : '');
  const txt = el.dataset.info || el.dataset.def || '';
  return h('div', { class: 'cx-tipc' }, titre ? h('b', null, titre) : null, txt ? h('p', null, txt) : null);
}
let tipMinuterie = 0;
function brancherInfos(zone, { sauf } = {}) {
  let chaud = null;
  const cible = e => { const c = e.target.closest && e.target.closest(CIBLE); return c && zone.contains(c) && !(sauf && c.closest(sauf) && !zone.matches(sauf)) ? c : null; };
  zone.addEventListener('mouseover', e => {
    if (TACTILE.matches) return;
    const c = cible(e);
    if (c === chaud) return;
    if (chaud) chaud.classList.remove('cx-hot');
    chaud = c;
    if (c) c.classList.add('cx-hot'); else hideTip();
  });
  zone.addEventListener('mousemove', e => { if (chaud && !TACTILE.matches) showTip(e, contenuInfo(chaud)); });
  zone.addEventListener('mouseleave', () => { if (chaud) chaud.classList.remove('cx-hot'); chaud = null; hideTip(); });
  // tactile : une touche montre l'explication quelques secondes (les schémas l'épinglent aussi dans leur fiche)
  zone.addEventListener('click', e => {
    if (!TACTILE.matches) return;
    const c = cible(e); if (!c || c.closest('figure.cx-schema svg')) return;   // dans un schéma zoomable, c'est la fiche qui explique
    showTip(e, contenuInfo(c)); clearTimeout(tipMinuterie); tipMinuterie = setTimeout(hideTip, 4000);
  });
}

/* ---------- schémas : zoom (molette + ⌘/Ctrl, pincement, boutons, double-clic), glisser, zoom sémantique, fiche ---------- */
function schema(fig) {
  const svg = fig.querySelector('svg');
  const vb0 = svg && svg.viewBox && svg.viewBox.baseVal;
  if (!vb0 || !vb0.width || !vb0.height) return null;
  const base = { x: vb0.x, y: vb0.y, w: vb0.width, h: vb0.height }, ratio = base.w / base.h;
  const zmax = Math.max(1, Math.min(80, +fig.dataset.zoomMax || 12));
  let vb = { ...base }, anim = 0;
  svg.removeAttribute('width'); svg.removeAttribute('height');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.aspectRatio = `${base.w} / ${base.h}`;
  const vue = h('div', { class: 'cx-vue' });
  svg.replaceWith(vue); vue.append(svg);
  const zones = [...svg.querySelectorAll('[data-zoom-min],[data-zoom-max]')];
  const bouton = (ic, titre, fn) => h('button', { type: 'button', class: 'btn icon sm', title: titre, 'aria-label': titre, onclick: fn }, icon(ic, 'sm'));
  const zval = h('span', { class: 'cx-zval' }, '×1');
  const bMoins = bouton('zout', 'Dézoomer', () => zoomCentre(1 / 1.7));
  const bPlus = bouton('zin', 'Zoomer', () => zoomCentre(1.7));
  const bFit = bouton('fit', "Vue d'ensemble", () => aller(base));
  const bPlein = bouton('expand', 'Agrandir', () => plein());
  const outils = h('div', { class: 'cx-outils' }, bMoins, zval, bPlus, bFit, bPlein);   // sous le dessin : ne masque jamais rien
  const indice = h('div', { class: 'cx-indice' }, navigator.platform.startsWith('Mac') ? '⌘ + molette ou pincer pour zoomer' : 'Ctrl + molette ou pincer pour zoomer');
  vue.append(indice);
  const aide = fig.dataset.aide || (TACTILE.matches ? 'Touche un élément pour l’expliquer · pince pour zoomer.'
    : 'Survole un élément pour l’expliquer, clique pour l’épingler. Zoom : ⌘ + molette, pincement ou boutons.');
  const fiche = h('div', { class: 'cx-fiche' });
  vue.after(h('div', { class: 'cx-pied' }, fiche, outils));
  const ficheVide = () => { fiche.classList.remove('on'); fiche.replaceChildren(h('span', { class: 'cx-fiche-aide' }, icon('spark', 'sm'), aide)); };
  ficheVide();

  const echelle = () => base.w / vb.w;
  const borne = v => {
    const w = Math.min(base.w, Math.max(base.w / zmax, v.w)), hh = w / ratio;
    return { x: Math.min(Math.max(v.x, base.x), base.x + base.w - w), y: Math.min(Math.max(v.y, base.y), base.y + base.h - hh), w, h: hh };
  };
  function poser(v) {
    vb = v; svg.setAttribute('viewBox', `${v.x} ${v.y} ${v.w} ${v.h}`);
    const s = echelle();
    zval.textContent = '×' + (s < 9.95 ? nf(s, 1) : Math.round(s));
    bMoins.disabled = bFit.disabled = s <= 1.001; bPlus.disabled = s >= zmax - 0.001;
    vue.classList.toggle('zoome', s > 1.001);
    for (const el of zones) el.classList.toggle('cx-zcache', s < (+el.dataset.zoomMin || 0) || s > (+el.dataset.zoomMax || Infinity));
  }
  function aller(cible, duree = 380) {
    cible = borne(cible); cancelAnimationFrame(anim);
    if (REDUIT.matches || !duree) return poser(cible);
    const de = { ...vb }, t0 = performance.now(), c0 = [de.x + de.w / 2, de.y + de.h / 2], c1 = [cible.x + cible.w / 2, cible.y + cible.h / 2];
    const pas = t => {
      const k = Math.min(1, (t - t0) / duree), e = 1 - Math.pow(1 - k, 3);
      const w = Math.exp(Math.log(de.w) + (Math.log(cible.w) - Math.log(de.w)) * e), hh = w / ratio;
      poser(borne({ x: c0[0] + (c1[0] - c0[0]) * e - w / 2, y: c0[1] + (c1[1] - c0[1]) * e - hh / 2, w, h: hh }));
      if (k < 1) anim = requestAnimationFrame(pas);
    };
    anim = requestAnimationFrame(pas);
  }
  // écran → coordonnées du schéma (tient compte d'un éventuel cadrage « meet »)
  function versSvg(cx, cy, v = vb) {
    const r = svg.getBoundingClientRect(), k = Math.min(r.width / v.w, r.height / v.h);
    return { x: v.x + (cx - r.left - (r.width - v.w * k) / 2) / k, y: v.y + (cy - r.top - (r.height - v.h * k) / 2) / k };
  }
  const zoomDepuis = (v, f, p) => borne({ x: p.x - (p.x - v.x) / f, y: p.y - (p.y - v.y) / f, w: v.w / f, h: v.h / f });
  function zoomCentre(f) { aller(zoomDepuis(vb, f, { x: vb.x + vb.w / 2, y: vb.y + vb.h / 2 })); }
  function zoomSur(el, facteur) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return;
    const a = versSvg(r.left, r.top), b = versSvg(r.right, r.bottom);
    const bw = Math.abs(b.x - a.x), bh = Math.abs(b.y - a.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
    const w = facteur > 0 ? base.w / facteur : Math.max(bw, bh * ratio) * 1.35, hh = w / ratio;
    hideTip();
    aller({ x: cx - w / 2, y: cy - hh / 2, w, h: hh }, 520);
  }

  // molette : ⌘/Ctrl + molette (ou pincement du pavé, que Chrome traduit en Ctrl + molette) ; sinon la page défile
  let geste = 0, indiceT = 0;
  vue.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) {
      if (Math.abs(e.deltaY) > 2 && !TACTILE.matches) { indice.classList.add('on'); clearTimeout(indiceT); indiceT = setTimeout(() => indice.classList.remove('on'), 1200); }
      return;
    }
    e.preventDefault();
    if (Date.now() - geste < 400) return;
    const d = Math.max(-60, Math.min(60, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
    cancelAnimationFrame(anim);
    poser(zoomDepuis(vb, Math.exp(-d * 0.0125), versSvg(e.clientX, e.clientY)));
  }, { passive: false });
  // Safari (Mac et iPhone) : pincement natif
  let g0 = null;
  vue.addEventListener('gesturestart', e => { e.preventDefault(); cancelAnimationFrame(anim); geste = Date.now(); g0 = { v: { ...vb }, p: versSvg(e.clientX, e.clientY) }; });
  vue.addEventListener('gesturechange', e => { e.preventDefault(); geste = Date.now(); if (g0) poser(zoomDepuis(g0.v, Math.max(.05, e.scale), g0.p)); });
  vue.addEventListener('gestureend', e => { e.preventDefault(); g0 = null; });
  // glisser pour se déplacer (une fois zoomé) ; deux doigts = pincement (hors Safari)
  const pts = new Map(); let drag = null, bouge = false, pince = null;
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
  svg.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, v: { ...vb } }; bouge = false; }
    else if (pts.size === 2 && !GESTES) { const [a, b] = [...pts.values()]; pince = { d: dist(a, b) || 1, v: { ...vb }, p: versSvg((a.x + b.x) / 2, (a.y + b.y) / 2) }; drag = null; }
  });
  svg.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pince && pts.size === 2) { const [a, b] = [...pts.values()]; bouge = true; poser(zoomDepuis(pince.v, dist(a, b) / pince.d, pince.p)); return; }
    if (!drag || echelle() <= 1.001) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!bouge && Math.hypot(dx, dy) < 5) return;
    if (!bouge) { bouge = true; cancelAnimationFrame(anim); try { svg.setPointerCapture(e.pointerId); } catch {} vue.classList.add('glisse'); hideTip(); }
    const r = svg.getBoundingClientRect(), k = drag.v.w / r.width;
    poser(borne({ x: drag.v.x - dx * k, y: drag.v.y - dy * k, w: drag.v.w, h: drag.v.h }));
  });
  const fin = e => { pts.delete(e.pointerId); if (pts.size < 2) pince = null; if (!pts.size) { drag = null; vue.classList.remove('glisse'); } };
  svg.addEventListener('pointerup', fin); svg.addEventListener('pointercancel', fin);
  svg.addEventListener('click', e => { if (bouge) { e.stopPropagation(); e.preventDefault(); bouge = false; } }, true);
  svg.addEventListener('dblclick', e => {
    e.preventDefault();
    if (echelle() >= zmax - 0.01) aller(base); else aller(zoomDepuis(vb, 2, versSvg(e.clientX, e.clientY)));
  });
  // clic sur une zone : fiche épinglée sous le schéma, et plongée si data-zoom
  svg.addEventListener('click', e => {
    const z = e.target.closest('[data-info],[data-titre]');
    for (const x of svg.querySelectorAll('.cx-epingle')) x.classList.remove('cx-epingle');
    if (!z || !svg.contains(z)) { ficheVide(); return; }
    z.classList.add('cx-epingle');
    fiche.replaceChildren(
      h('div', { class: 'cx-fiche-t' }, h('b', null, z.dataset.titre || ''),
        h('button', { type: 'button', class: 'btn icon sm ghost', title: 'Fermer', 'aria-label': 'Fermer', onclick: ev => { ev.stopPropagation(); z.classList.remove('cx-epingle'); ficheVide(); } }, icon('x', 'sm'))),
      z.dataset.info ? h('p', null, z.dataset.info) : null,
      z.dataset.detail ? h('p', { class: 'cx-fiche-d' }, z.dataset.detail) : null,
      z.hasAttribute('data-zoom') ? h('button', { type: 'button', class: 'btn sm', onclick: () => zoomSur(z, +z.dataset.zoom || 0) }, icon('zin', 'sm'), 'Plonger dedans') : null);
    fiche.classList.add('on');
    if (z.hasAttribute('data-zoom')) zoomSur(z, +z.dataset.zoom || 0);
  });
  brancherInfos(fig);

  // agrandir : le schéma passe dans un calque au-dessus de l'appli (déplacé dans <body>, il garde son état)
  let place = null, calque = null;
  const echap = e => { if (e.key === 'Escape') plein(); };
  function cadrer() {
    if (!calque) { svg.style.width = ''; return; }
    const autour = fig.offsetHeight - vue.offsetHeight;
    const dispoW = calque.clientWidth - 48, dispoH = calque.clientHeight - 48 - autour;
    svg.style.width = Math.max(240, Math.min(dispoW, dispoH * ratio)) + 'px';
  }
  function plein() {
    if (calque) {
      place.replaceWith(fig); place = null; calque.remove(); calque = null;
      fig.classList.remove('cx-fig-plein'); svg.style.width = ''; bPlein.title = 'Agrandir';
      document.removeEventListener('keydown', echap); removeEventListener('resize', cadrer);
      return;
    }
    const art = fig.closest('.cx');
    place = document.createComment('schéma');
    fig.before(place);
    calque = h('div', { class: 'cx cx-plein', onmousedown: e => { if (e.target === calque) plein(); } });
    if (art) calque.dataset.lvl = art.dataset.lvl;
    document.body.append(calque); calque.append(fig);
    fig.classList.add('cx-fig-plein'); bPlein.title = 'Réduire';
    document.addEventListener('keydown', echap); addEventListener('resize', cadrer);
    requestAnimationFrame(cadrer);
  }
  poser(vb);
  return { fig, plein: () => !!calque, fermer: () => { if (calque) plein(); } };
}

/* ---------- étapes animées ---------- */
function plage(spec, N, exact) {
  if (spec == null) return null;
  const s = new Set();
  for (const part of String(spec).split(/[\s,;]+/).filter(Boolean)) {
    let m;
    if ((m = part.match(/^=(\d+)$/))) s.add(+m[1]);
    else if ((m = part.match(/^(\d+)-(\d+)$/))) for (let i = +m[1]; i <= +m[2]; i++) s.add(i);
    else if ((m = part.match(/^(\d+)\+?$/))) { if (exact) s.add(+m[1]); else for (let i = +m[1]; i <= N; i++) s.add(i); }
  }
  return s;
}
function etapes(fig) {
  const ol = [...fig.children].find(x => x.localName === 'ol' && x.classList.contains('cx-legendes'));
  if (!ol) return;
  const items = [...ol.children].filter(x => x.localName === 'li'), N = items.length;
  if (!N) return;
  ol.hidden = true;
  const elems = [...fig.querySelectorAll('[data-etape],[data-actif]')].map(el => ({ el, vis: plage(el.dataset.etape, N, false), act: plage(el.dataset.actif, N, true) }));
  let n = 1, minuterie = 0;
  const legende = h('div', { class: 'cx-legende', 'aria-live': 'polite' });
  const points = h('div', { class: 'cx-points' }, items.map((_, i) => h('button', { type: 'button', title: 'Étape ' + (i + 1), 'aria-label': 'Étape ' + (i + 1), onclick: () => { stop(); aller(i + 1); } })));
  const bPrec = h('button', { type: 'button', class: 'btn icon sm', title: 'Étape précédente', 'aria-label': 'Étape précédente', onclick: () => { stop(); aller(n - 1); } }, icon('left', 'sm'));
  const bSuiv = h('button', { type: 'button', class: 'btn icon sm', title: 'Étape suivante', 'aria-label': 'Étape suivante', onclick: () => { stop(); aller(n + 1); } }, icon('right', 'sm'));
  const bLire = h('button', { type: 'button', class: 'btn sm', onclick: () => minuterie ? stop() : lire() });
  const etiquetteLire = () => bLire.replaceChildren(icon(minuterie ? 'pause' : 'play', 'sm'), minuterie ? 'Pause' : 'Lecture');
  const barre = h('div', { class: 'cx-etapes-barre' }, bPrec, points, bSuiv, bLire);
  const vue = fig.querySelector(':scope > .cx-vue') || fig.querySelector('svg');
  vue.after(barre, legende);
  function aller(k) {
    n = Math.max(1, Math.min(N, k));
    for (const x of elems) {
      if (x.vis) x.el.classList.toggle('cx-ecache', !x.vis.has(n));
      if (x.act) x.el.classList.toggle('cx-actif', x.act.has(n));
    }
    legende.replaceChildren(h('span', { class: 'cx-num' }, `${n} / ${N}`), h('div', null, [...items[n - 1].cloneNode(true).childNodes]));
    [...points.children].forEach((b, i) => b.classList.toggle('on', i === n - 1));
    bPrec.disabled = n === 1; bSuiv.disabled = n === N;
  }
  function stop() { clearInterval(minuterie); minuterie = 0; etiquetteLire(); }
  function lire() {
    if (n >= N) aller(1);
    minuterie = setInterval(() => { if (!fig.isConnected || n >= N) return stop(); aller(n + 1); }, Math.max(1.5, +fig.dataset.auto || 4) * 1000);
    etiquetteLire();
  }
  fig.tabIndex = 0;
  fig.addEventListener('keydown', e => {
    if (e.target !== fig) return;
    if (e.key === 'ArrowRight') { e.preventDefault(); stop(); aller(n + 1); }
    if (e.key === 'ArrowLeft') { e.preventDefault(); stop(); aller(n - 1); }
  });
  etiquetteLire(); aller(1);
}

/* ---------- glossaire automatique ---------- */
function glossaire(racine) {
  const vus = new Map();
  for (const d of racine.querySelectorAll('dfn[data-def]')) {
    const terme = d.textContent.trim(), k = terme.toLowerCase();
    if (terme && !vus.has(k)) vus.set(k, { terme, def: d.dataset.def });
  }
  const liste = [...vus.values()].sort((a, b) => a.terme.localeCompare(b.terme, 'fr'));
  for (const boite of racine.querySelectorAll('.cx-glossaire'))
    boite.replaceChildren(h('dl', null, liste.map(x => [h('dt', null, x.terme), h('dd', null, x.def)])));
}

/* ---------- échelles (barres proportionnelles ou logarithmiques) ---------- */
function echelle(ol) {
  const items = [...ol.children].filter(li => li.localName === 'li' && +li.dataset.valeur > 0);
  if (!items.length) return;
  const log = ol.hasAttribute('data-log'), unite = ol.dataset.unite || '';
  const vals = items.map(li => +li.dataset.valeur), mn = Math.min(...vals), mx = Math.max(...vals);
  const pos = v => log ? (mx === mn ? 1 : (Math.log10(v) - Math.log10(mn)) / (Math.log10(mx) - Math.log10(mn))) : v / mx;
  for (const li of items) {
    const v = +li.dataset.valeur;
    const barre = h('i', { style: { width: '0%', background: varCoul(li.dataset.couleur || ol.dataset.couleur) } });
    li.replaceChildren(h('span', { class: 'cx-e-l' }, [...li.childNodes]), h('span', { class: 'cx-e-t' }, barre),
      h('span', { class: 'cx-e-v' }, li.dataset.affiche || nf(v, 3) + (unite ? ' ' + unite : '')));
    requestAnimationFrame(() => requestAnimationFrame(() => { barre.style.width = (4 + 96 * pos(v)).toFixed(1) + '%'; }));
  }
  if (log && !ol.nextElementSibling?.classList.contains('cx-e-note'))
    ol.after(h('p', { class: 'cx-e-note' }, ol.dataset.note || 'Échelle logarithmique : à chaque même longueur de barre, la valeur est multipliée par le même facteur.'));
}

/* ---------- calculateurs : formule sûre (nombres, variables, + − × ÷ ^, parenthèses, quelques fonctions) ---------- */
const FN = { min: Math.min, max: Math.max, sqrt: Math.sqrt, log10: Math.log10, log2: Math.log2, ln: Math.log, exp: Math.exp, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil, pow: Math.pow, sin: Math.sin, cos: Math.cos, tanh: Math.tanh };
export function evaluer(src, vars) {
  const toks = String(src).match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|[A-Za-z_]\w*|[-+*/^(),]|\S/g) || [];
  let i = 0;
  const peek = () => toks[i], next = () => toks[i++];
  const expr = () => { let v = terme(); while (peek() === '+' || peek() === '-') v = next() === '+' ? v + terme() : v - terme(); return v; };
  const terme = () => { let v = facteur(); while (peek() === '*' || peek() === '/') v = next() === '*' ? v * facteur() : v / facteur(); return v; };
  const facteur = () => { const v = unaire(); if (peek() === '^') { next(); return Math.pow(v, facteur()); } return v; };
  const unaire = () => { if (peek() === '-') { next(); return -unaire(); } if (peek() === '+') { next(); return unaire(); } return atome(); };
  function atome() {
    const t = next();
    if (t === '(') { const v = expr(); if (next() !== ')') throw new Error('parenthèse manquante'); return v; }
    if (t && /^\d/.test(t)) return parseFloat(t);
    if (t && /^[A-Za-z_]/.test(t)) {
      if (peek() === '(') {
        next(); const args = [expr()];
        while (peek() === ',') { next(); args.push(expr()); }
        if (next() !== ')' || !FN[t]) throw new Error('fonction inconnue : ' + t);
        return FN[t](...args);
      }
      if (!(t in vars)) throw new Error('variable inconnue : ' + t);
      return vars[t];
    }
    throw new Error('formule illisible');
  }
  const v = expr();
  if (i < toks.length) throw new Error('formule illisible');
  return v;
}
const EXP = '⁰¹²³⁴⁵⁶⁷⁸⁹';
function formater(v, { dec = 2, format = '' } = {}) {
  if (!isFinite(v)) return '—';
  if (format === 'sci' && v !== 0 && (Math.abs(v) >= 1e6 || Math.abs(v) < 1e-3)) {
    const e = Math.floor(Math.log10(Math.abs(v))), m = v / Math.pow(10, e);
    return nf(m, Math.min(dec, 2)) + ' × 10' + (e < 0 ? '⁻' : '') + String(Math.abs(e)).split('').map(c => EXP[+c]).join('');
  }
  return nf(v, dec);
}
const decimalesDe = pas => { const s = String(pas); return s.includes('.') ? s.split('.')[1].length : 0; };
function calcul(box) {
  const vars = {}, curseurs = [];
  for (const lab of [...box.querySelectorAll('label[data-var]')]) {
    const nom = lab.dataset.var;
    if (!/^[A-Za-z_]\w*$/.test(nom)) continue;
    const mn = +(lab.dataset.min ?? 0), mx = +(lab.dataset.max ?? 100), pas = lab.dataset.pas || 'any';
    const v0 = Math.min(mx, Math.max(mn, +(lab.dataset.valeur ?? mn)));
    const dec = lab.dataset.decimales != null ? +lab.dataset.decimales : decimalesDe(pas === 'any' ? 0.01 : pas);
    const unite = lab.dataset.unite || '';
    const sortie = h('output', { class: 'cx-c-v' });
    const inp = h('input', { type: 'range', min: mn, max: mx, step: pas, 'aria-label': lab.textContent.trim() });
    inp.value = v0;
    const remplir = () => inp.style.setProperty('--p', ((+inp.value - mn) / ((mx - mn) || 1) * 100).toFixed(2) + '%');
    const maj = () => { vars[nom] = +inp.value; sortie.textContent = nf(+inp.value, dec) + (unite ? ' ' + unite : ''); remplir(); recalc(); };
    lab.replaceWith(h('div', { class: 'cx-c-r' }, h('span', { class: 'cx-c-l' }, [...lab.childNodes]), inp, sortie));
    vars[nom] = v0;
    inp.addEventListener('input', maj);
    curseurs.push({ nom, inp, maj });
  }
  let sorties = [...box.querySelectorAll('output[data-formule]')];
  if (!sorties.length && box.dataset.formule) {
    const o = h('output', { 'data-formule': box.dataset.formule, 'data-unite': box.dataset.unite || '', 'data-decimales': box.dataset.decimales || '2', 'data-format': box.dataset.format || '' }, box.dataset.resultat || 'Résultat');
    box.append(o); sorties = [o];
  }
  const res = sorties.map(o => {
    const b = h('b'), bloc = h('div', { class: 'cx-c-res' }, h('span', null, [...o.childNodes]), b);
    o.replaceWith(bloc);
    return { b, f: o.dataset.formule, u: o.dataset.unite || '', dec: o.dataset.decimales != null ? +o.dataset.decimales : 2, format: o.dataset.format || '' };
  });
  const groupe = h('div', { class: 'cx-c-resultats' }, res.map(r => r.b.parentNode));
  if (res.length) box.append(groupe);
  function recalc() {
    for (const r of res) {
      let t; try { t = formater(evaluer(r.f, vars), r) + (r.u ? ' ' + r.u : ''); } catch { t = '—'; }
      r.b.textContent = t;
    }
  }
  const presets = [...box.querySelectorAll('button[data-preset]')];
  if (presets.length) {
    const chips = h('div', { class: 'chips cx-c-presets' });
    presets[0].before(chips);
    for (const b of presets) {
      b.className = 'chip'; chips.append(b);
      b.addEventListener('click', () => {
        let p; try { p = JSON.parse(b.dataset.preset); } catch { return; }
        for (const c of curseurs) if (c.nom in p && isFinite(+p[c.nom])) { c.inp.value = +p[c.nom]; c.maj(); }
        for (const x of presets) x.classList.toggle('on', x === b);
      });
    }
  }
  for (const c of curseurs) c.maj();
  recalc();
}

/* ---------- course de parallélisme : mêmes tâches, peu d'ouvriers rapides contre beaucoup d'ouvriers lents ---------- */
function course(box) {
  const T = Math.max(16, Math.min(65536, Math.round(+box.dataset.taches || 4096)));
  const lignes = [...box.children].filter(d => d.dataset && d.dataset.ouvriers).map(d => ({
    nom: d.dataset.nom || '', ouv: Math.max(1, Math.round(+d.dataset.ouvriers)), duree: Math.max(0.01, +d.dataset.duree || 1),
    coul: d.dataset.couleur || 'bleu', note: d.textContent.trim() }));
  if (!lignes.length) return;
  for (const l of lignes) l.total = Math.ceil(T / l.ouv) * l.duree;
  const tmax = Math.max(...lignes.map(l => l.total)), reel = Math.max(1, +box.dataset.secondes || 6) * 1000;
  const cols = Math.ceil(Math.sqrt(T)), rows = Math.ceil(T / cols);
  let t = 0, anim = 0, t0 = 0;
  const unite = box.dataset.unite || 'unités de temps';
  for (const l of lignes) {
    l.cv = h('canvas', { class: 'cx-k-cv', 'aria-hidden': 'true' });
    l.etat = h('span', { class: 'cx-k-e' }, 'prêt');
    l.el = h('div', { class: 'cx-k-l' }, h('div', { class: 'cx-k-t' }, h('i', { style: { background: varCoul(l.coul) } }), h('b', null, l.nom), l.etat),
      l.cv, l.note ? h('p', { class: 'cx-k-n' }, l.note) : null);
  }
  const bilan = h('p', { class: 'cx-k-b' });
  const bouton = h('button', { type: 'button', class: 'btn pri', onclick: () => lancer() }, icon('play', 'sm'), 'Lancer la course');
  box.replaceChildren(
    h('div', { class: 'cx-k-tete' }, h('div', null, h('b', null, box.dataset.titre || `${nf(T)} tâches identiques`),
      h('span', null, `Chaque case est une tâche (par exemple un pixel à calculer).`)), bouton),
    h('div', { class: 'cx-k-grille' }, lignes.map(l => l.el)), bilan);
  function dessiner(l) {
    const cv = l.cv, w = cv.clientWidth; if (!w) return;
    const dpr = devicePixelRatio || 1, c = w / cols, hh = c * rows;
    if (cv.width !== Math.round(w * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(hh * dpr); cv.style.height = hh + 'px'; }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const fini = Math.min(T, Math.floor(t / l.duree + 1e-9) * l.ouv), enCours = t >= l.total ? fini : Math.min(T, fini + l.ouv);
    const coul = cssVar(COUL[l.coul] || '--accent') || '#0A84FF';
    g.clearRect(0, 0, w, hh);
    g.fillStyle = cssVar('--fill2') || 'rgba(127,127,127,.15)'; g.fillRect(0, 0, w, hh);
    const bande = (a, b, style) => {   // cases a..b-1, rangées en lignes
      if (b <= a) return; g.fillStyle = style;
      const ra = Math.floor(a / cols), rb = Math.floor((b - 1) / cols);
      if (ra === rb) { g.fillRect((a % cols) * c, ra * c, (b - a) * c, c); return; }
      g.fillRect((a % cols) * c, ra * c, (cols - a % cols) * c, c);
      if (rb > ra + 1) g.fillRect(0, (ra + 1) * c, w, (rb - ra - 1) * c);
      g.fillRect(0, rb * c, ((b - 1) % cols + 1) * c, c);
    };
    bande(0, fini, coul);
    g.globalAlpha = .38; bande(fini, enCours, coul); g.globalAlpha = 1;
    if (c >= 3) {   // quadrillage léger
      g.strokeStyle = cssVar('--glass-strong') || 'rgba(255,255,255,.5)'; g.lineWidth = Math.min(1, c * .18);
      g.beginPath();
      for (let i = 1; i < cols; i++) { g.moveTo(i * c, 0); g.lineTo(i * c, hh); }
      for (let j = 1; j < rows; j++) { g.moveTo(0, j * c); g.lineTo(w, j * c); }
      g.stroke();
    }
    l.etat.textContent = t <= 0 ? 'prêt' : t >= l.total ? `terminé en ${nf(l.total)} ${unite}` : `${Math.floor(fini / T * 100)} %`;
  }
  const tout = () => lignes.forEach(dessiner);
  function lancer() {
    cancelAnimationFrame(anim); bilan.textContent = '';
    if (REDUIT.matches) { t = tmax; tout(); conclure(); return; }
    t0 = performance.now();
    const pas = now => {
      t = Math.min(tmax, (now - t0) / reel * tmax); tout();
      if (t < tmax && box.isConnected) anim = requestAnimationFrame(pas); else conclure();
    };
    anim = requestAnimationFrame(pas);
    bouton.replaceChildren(icon('refresh', 'sm'), 'Rejouer');
  }
  function conclure() {
    if (lignes.length < 2) return;
    const tri = [...lignes].sort((a, b) => a.total - b.total), r = tri[tri.length - 1].total / tri[0].total;
    bilan.textContent = box.dataset.conclusion || `${tri[0].nom} termine ${r >= 10 ? nf(Math.round(r)) : nf(r, 1)} fois plus vite que ${tri[tri.length - 1].nom}, alors que chacun de ses ouvriers est ${nf(tri[0].duree / tri[tri.length - 1].duree, 1)} fois plus lent.`;
  }
  new ResizeObserver(tout).observe(box);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', tout);
}

/* ---------- onglets ---------- */
function onglets(box) {
  const panneaux = [...box.children].filter(x => x.dataset && x.dataset.onglet);
  if (!panneaux.length) return;
  const montrer = i => panneaux.forEach((p, j) => { p.hidden = j !== i; });
  box.prepend(h('div', { class: 'cx-onglets-tete' }, seg(panneaux.map((p, i) => [i, p.dataset.onglet]), 0, i => montrer(+i))));
  montrer(0);
}

/* ---------- scènes 3D holographiques : figure.cx-holo > ol.cx-3d (données seulement), dessin sur canvas ----------
   La page décrit la scène (points, liens, chemins, anneaux, sphères, boîtes, surfaces, textes, grille) ; le moteur
   la projette en perspective, la fait tourner, l'éclaire en mode additif et gère survol, épingle, zoom et plein écran. */
const HOLO = { cyan: [80, 232, 255], bleu: [70, 150, 255], indigo: [118, 118, 255], violet: [186, 112, 255], rose: [255, 96, 176],
  orange: [255, 168, 72], jaune: [255, 222, 96], vert: [92, 240, 166], rouge: [255, 92, 96], blanc: [232, 244, 255] };
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a < 0 ? 0 : a > 1 ? 1 : a})`;
const melange = (a, b, t) => a.map((v, i) => Math.round(v + (b[i] - v) * t));
const entre = (v, a, b) => (v < a ? a : v > b ? b : v);
const LUEURS = new Map();
function lueur(nom) {   // halo lumineux pré-rendu, dessiné par drawImage (bien plus rapide qu'un flou)
  if (LUEURS.has(nom)) return LUEURS.get(nom);
  const c = HOLO[nom] || HOLO.cyan, s = 64, cv = document.createElement('canvas');
  cv.width = cv.height = s;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(.14, rgba(c, 1)); gr.addColorStop(.38, rgba(c, .32)); gr.addColorStop(1, rgba(c, 0));
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
  LUEURS.set(nom, cv);
  return cv;
}
const lireListe = (s, n) => String(s || '').split(',').map(g => g.trim().split(/\s+/).filter(Boolean).map(Number)).filter(g => g.length === n && g.every(isFinite));
const lireVec = (s, d) => { const v = String(s || '').trim().split(/\s+/).map(Number); return v.length === 3 && v.every(isFinite) ? v : d; };
const ARETES = [[0, 1], [0, 2], [0, 4], [1, 3], [1, 5], [2, 3], [2, 6], [3, 7], [4, 5], [4, 6], [5, 7], [6, 7]];
const FACES = [[0, 1, 3, 2], [4, 5, 7, 6], [0, 1, 5, 4], [2, 3, 7, 6], [0, 2, 6, 4], [1, 3, 7, 5]];

function scene3d(ol) {
  const items = [];
  let nPts = 0, nSeg = 0, R = 1;
  const etend = p => { R = Math.max(R, Math.abs(p[0]), Math.abs(p[1]), Math.abs(p[2])); };
  for (const li of ol.children) {
    const d = li.dataset;
    const it = { type: d.type, coul: HOLO[d.couleur] ? d.couleur : 'cyan', op: d.opacite != null && isFinite(+d.opacite) ? entre(+d.opacite, 0, 1) : 1,
      titre: d.titre || '', info: d.info || '', detail: d.detail || '', ref: d.ref || '' };
    if (it.type === 'points') {
      it.pts = lireListe(d.pos, 3).slice(0, Math.max(0, 20000 - nPts)); nPts += it.pts.length;
      it.taille = entre(+d.taille || 3, .5, 30); it.etiq = d.etiquettes ? d.etiquettes.split('|') : [];
      it.etiqVis = 'etiquettesVisibles' in d; it.pulse = 'pulse' in d;
      it.phases = it.pts.map(() => Math.random() * 6.283);
      it.pts.forEach(etend);
    } else if (it.type === 'liens') {
      it.segs = lireListe(d.pos, 6).slice(0, Math.max(0, 8000 - nSeg)); nSeg += it.segs.length;
      it.flux = +d.flux || 0;
      const part = d.part != null && isFinite(+d.part) ? entre(+d.part, 0, 1) : .25;
      it.impulsions = it.flux ? it.segs.map(() => (Math.random() < part ? Math.random() : -1)) : null;
      it.segs.forEach(s => { etend(s); etend(s.slice(3)); });
    } else if (it.type === 'chemin') {
      it.pts = lireListe(d.pos, 3); it.flux = +d.flux || 0;
      if (it.pts.length < 2) continue;
      it.cum = [0];
      for (let i = 1; i < it.pts.length; i++) it.cum.push(it.cum[i - 1] + Math.hypot(it.pts[i][0] - it.pts[i - 1][0], it.pts[i][1] - it.pts[i - 1][1], it.pts[i][2] - it.pts[i - 1][2]));
      it.pts.forEach(etend);
    } else if (it.type === 'anneau') {
      it.c = lireVec(d.centre, [0, 0, 0]); it.r = Math.abs(+d.rayon) || 1; it.axe = ['x', 'y', 'z'].includes(d.axe) ? d.axe : 'y';
      it.tirets = 'tirets' in d; it.rot = +d.rotation || 0;
      etend(it.c.map(v => Math.abs(v) + it.r));
    } else if (it.type === 'sphere') {
      const c = lireVec(d.centre, [0, 0, 0]), r = Math.abs(+d.rayon) || 1, M = entre(Math.round(+d.meridiens || 16), 2, 48), P = entre(Math.round(+d.paralleles || 9), 1, 40);
      const pt = (a, b) => [c[0] + r * Math.cos(b) * Math.cos(a), c[1] + r * Math.sin(b), c[2] + r * Math.cos(b) * Math.sin(a)];
      it.lignes = [];
      for (let m = 0; m < M; m++) { const a = m / M * 6.2832, l = []; for (let k = 0; k <= 32; k++) l.push(pt(a, -1.5708 + k / 32 * 3.1416)); it.lignes.push(l); }
      for (let p = 1; p <= P; p++) { const b = -1.5708 + p / (P + 1) * 3.1416, l = []; for (let k = 0; k <= 48; k++) l.push(pt(k / 48 * 6.2832, b)); it.lignes.push(l); }
      it.c = c; etend(c.map(v => Math.abs(v) + r));
    } else if (it.type === 'boite') {
      const c = lireVec(d.centre, [0, 0, 0]), t = lireVec(d.taille, [1, 1, 1]);
      it.c = c; it.coins = [];
      for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) it.coins.push([c[0] + sx * t[0] / 2, c[1] + sy * t[1] / 2, c[2] + sz * t[2] / 2]);
      it.coins.forEach(etend);
    } else if (it.type === 'surface') {
      const bx = String(d.x || '-2 2').trim().split(/\s+/).map(Number), bz = String(d.z || '-2 2').trim().split(/\s+/).map(Number);
      const [x0, x1] = bx.length === 2 && bx.every(isFinite) ? bx : [-2, 2], [z0, z1] = bz.length === 2 && bz.every(isFinite) ? bz : [-2, 2];
      const n = entre(Math.round(+d.pas || 30), 4, 60), grille = [];
      let ymin = Infinity, ymax = -Infinity;
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) {
        const x = x0 + (x1 - x0) * i / n, z = z0 + (z1 - z0) * j / n;
        let y; try { y = evaluer(d.formule || '0', { x, z }); } catch { y = 0; }
        if (!isFinite(y)) y = 0;
        grille.push([x, y, z]); ymin = Math.min(ymin, y); ymax = Math.max(ymax, y);
      }
      Object.assign(it, { n, grille, ymin, ymax: ymax > ymin ? ymax : ymin + 1 });
      grille.forEach(etend);
      it.c = [(x0 + x1) / 2, (ymin + ymax) / 2, (z0 + z1) / 2];
    } else if (it.type === 'texte') {
      it.p = lireVec(d.pos, [0, 0, 0]); it.taille = entre(+d.taille || 14, 8, 40); it.label = li.textContent.trim(); etend(it.p);
    } else if (it.type === 'grille') {
      it.y = isFinite(+d.y) && d.y != null ? +d.y : -1.5; it.e = Math.abs(+d.etendue) || 3; it.pas = Math.max(it.e / 40, Math.abs(+d.pas) || .5);
    } else continue;
    items.push(it);
  }
  return { items, R };
}

function holo(fig) {
  const ol = fig.querySelector(':scope > ol.cx-3d');
  if (!ol) return;
  const { items, R } = scene3d(ol);
  for (const x of fig.querySelectorAll('.cx-holo-repli')) x.remove();
  const ratio = entre(+fig.dataset.ratio || 1.8, .6, 3);
  const vitesse = fig.dataset.rotation != null && isFinite(+fig.dataset.rotation) ? +fig.dataset.rotation : .15;
  const D = entre(+fig.dataset.distance || 5, 2, 40);
  let place = null, calque = null;
  const P0 = { yaw: .6, pitch: entre(isFinite(+fig.dataset.inclinaison) && fig.dataset.inclinaison != null ? +fig.dataset.inclinaison : 18, -80, 80) * Math.PI / 180,
    zoom: entre(+fig.dataset.zoom || 1, .3, 6) };
  let { yaw, pitch, zoom } = P0, temps = 0, pause = REDUIT.matches || 'pause' in fig.dataset,   // data-pause : scène immobile au départ (bouton lecture pour tourner)
    repos = 0, raf = 0, visible = false, besoin = true, tPrec = 0;
  const cv = h('canvas', { class: 'cx-holo-cv', role: 'img', 'aria-label': fig.querySelector('figcaption')?.textContent.trim() || 'Scène 3D' });
  const etat = h('span', { class: 'cx-holo-etat' });
  const indice = h('div', { class: 'cx-indice' }, (navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl') + ' + molette ou pincer pour zoomer · glisser pour tourner');
  const ratioVu = () => (innerWidth < 640 && !calque ? Math.min(ratio, 1.3) : ratio);   // téléphone : scène moins écrasée
  const vue = h('div', { class: 'cx-holo-vue', style: { aspectRatio: String(ratioVu()) } }, cv,
    h('div', { class: 'cx-holo-hud' }, h('span', null, '◉ ' + (fig.dataset.titre || 'Scène 3D')), etat), indice);
  ol.before(vue);
  const g = cv.getContext('2d');

  const bouton = (ic, titre, fn) => h('button', { type: 'button', class: 'btn icon sm', title: titre, 'aria-label': titre, onclick: fn }, icon(ic, 'sm'));
  const bLire = bouton('pause', 'Mettre en pause', () => { pause = !pause; majLire(); demander(); });
  const majLire = () => { bLire.replaceChildren(icon(pause ? 'play' : 'pause', 'sm')); bLire.title = pause ? 'Reprendre la rotation' : 'Mettre en pause'; bLire.setAttribute('aria-label', bLire.title); };
  const bPlein = bouton('expand', 'Agrandir', () => plein());
  const outils = h('div', { class: 'cx-outils' }, bLire,
    bouton('zout', 'Dézoomer', () => { zoom = entre(zoom / 1.4, .3, 6); demander(); }),
    bouton('zin', 'Zoomer', () => { zoom = entre(zoom * 1.4, .3, 6); demander(); }),
    bouton('fit', 'Recentrer', () => { ({ yaw, pitch, zoom } = P0); demander(); }), bPlein);
  const aide = fig.dataset.aide || (TACTILE.matches ? 'Fais glisser pour tourner, pince pour zoomer, touche un élément pour l’expliquer.'
    : 'Fais glisser pour tourner la scène, survole un élément pour l’expliquer, clique pour l’épingler.');
  const fiche = h('div', { class: 'cx-fiche' });
  const ficheVide = () => { fiche.classList.remove('on'); fiche.replaceChildren(h('span', { class: 'cx-fiche-aide' }, icon('spark', 'sm'), aide)); };
  ficheVide(); majLire();
  vue.after(h('div', { class: 'cx-pied' }, fiche, outils));

  /* ---- projection ---- */
  let W = 0, H = 0, dpr = 1, cyw = 1, syw = 0, cp = 1, sp = 0, F = 1, CX = 0, CY = 0;
  /* data-centrer : la caméra vise le centre de la boîte qui contient toute la scène (mesurée au premier dessin)
     au lieu de l'origine ; utile quand la scène est posée sous l'origine et qu'on la regarde de haut. */
  const T = [0, 0, 0], bmin = [Infinity, Infinity, Infinity], bmax = [-Infinity, -Infinity, -Infinity];
  let aMesurer = 'centrer' in fig.dataset;
  const P = (x, y, z, o) => {
    if (aMesurer) { bmin[0] = Math.min(bmin[0], x); bmin[1] = Math.min(bmin[1], y); bmin[2] = Math.min(bmin[2], z);
      bmax[0] = Math.max(bmax[0], x); bmax[1] = Math.max(bmax[1], y); bmax[2] = Math.max(bmax[2], z); }
    x -= T[0]; y -= T[1]; z -= T[2];
    const x1 = x * cyw + z * syw, z1 = -x * syw + z * cyw, y2 = y * cp - z1 * sp, z2 = y * sp + z1 * cp, k = F / Math.max(.25, D - z2);
    o[0] = CX + x1 * k; o[1] = CY - y2 * k; o[2] = z2; o[3] = k; return o;
  };
  const fondu = z => entre(.3 + .7 * (z + R) / (2 * R), .16, 1);
  let cibles = [], survol = null, epingle = null;
  const memeCible = (a, b) => a && b && a.it === b.it && a.i === b.i;

  function dessiner() {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = Math.round(vue.clientWidth * dpr); H = Math.round(vue.clientHeight * dpr);
    if (!W || !H) return;
    if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; }
    cyw = Math.cos(yaw); syw = Math.sin(yaw); cp = Math.cos(pitch); sp = Math.sin(pitch);
    F = .15 * Math.min(H, W / ratio * 1.2) * D * zoom; CX = W / 2; CY = H / 2;   // cadre plus haut que prévu : on garde la scène entière en largeur
    const k0 = F / D, A = [0, 0, 0, 0], B = [0, 0, 0, 0], textes = [];
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.setLineDash([]); g.shadowBlur = 0;
    g.globalCompositeOperation = 'source-over';
    const fondG = g.createRadialGradient(CX, CY * .85, 0, CX, CY, Math.max(W, H) * .72);
    fondG.addColorStop(0, '#0c2550'); fondG.addColorStop(.55, '#061531'); fondG.addColorStop(1, '#020713');
    g.fillStyle = fondG; g.fillRect(0, 0, W, H);
    g.globalCompositeOperation = 'lighter'; g.lineCap = 'round'; g.lineJoin = 'round';
    cibles = [];
    const cible = (x, y, it, i) => cibles.push({ x, y, it, i });
    // segments regroupés par profondeur (4 paquets) pour limiter les changements de style
    const paquets = (coul, alpha, largeur, ajouter) => {
      const ps = [[], [], [], []];
      ajouter((x1, y1, x2, y2, z) => ps[Math.min(3, Math.floor(fondu(z) * 4))].push(x1, y1, x2, y2));
      g.lineWidth = largeur * dpr;
      ps.forEach((p, b) => {
        if (!p.length) return;
        g.strokeStyle = rgba(coul, alpha * (b + 1.2) / 4.2);
        g.beginPath();
        for (let i = 0; i < p.length; i += 4) { g.moveTo(p[i], p[i + 1]); g.lineTo(p[i + 2], p[i + 3]); }
        g.stroke();
      });
    };
    const polyligne = (pts, coul, alpha, largeur) => paquets(coul, alpha, largeur, push => {
      for (let i = 1; i < pts.length; i++) { P(...pts[i - 1], A); P(...pts[i], B); push(A[0], A[1], B[0], B[1], (A[2] + B[2]) / 2); }
    });

    for (const it of items) {
      const c = HOLO[it.coul];
      if (it.type === 'grille') {
        paquets(c, .16 * it.op, 1, push => {
          for (let v = -it.e; v <= it.e + 1e-9; v += it.pas) {
            P(v, it.y, -it.e, A); P(v, it.y, it.e, B); push(A[0], A[1], B[0], B[1], (A[2] + B[2]) / 2);
            P(-it.e, it.y, v, A); P(it.e, it.y, v, B); push(A[0], A[1], B[0], B[1], (A[2] + B[2]) / 2);
          }
        });
      } else if (it.type === 'liens') {
        paquets(c, .55 * it.op, 1, push => { for (const s of it.segs) { P(s[0], s[1], s[2], A); P(s[3], s[4], s[5], B); push(A[0], A[1], B[0], B[1], (A[2] + B[2]) / 2); } });
        if (it.impulsions) {
          const img = lueur(it.coul);
          it.segs.forEach((s, i) => {
            const ph = it.impulsions[i]; if (ph < 0) return;
            const t = (temps * it.flux + ph) % 1;
            P(s[0] + (s[3] - s[0]) * t, s[1] + (s[4] - s[1]) * t, s[2] + (s[5] - s[2]) * t, A);
            const sz = 7 * dpr * A[3] / k0;
            g.globalAlpha = fondu(A[2]) * Math.sin(t * Math.PI); g.drawImage(img, A[0] - sz / 2, A[1] - sz / 2, sz, sz);
          });
          g.globalAlpha = 1;
        }
      } else if (it.type === 'points') {
        const img = lueur(it.coul), cliquable = it.titre || it.info || it.etiq.length;
        it.pts.forEach((p, i) => {
          P(p[0], p[1], p[2], A);
          const f = fondu(A[2]), sz = it.taille * 4.4 * dpr * A[3] / k0;
          g.globalAlpha = it.op * f * (it.pulse ? .62 + .38 * Math.sin(temps * 2.3 + it.phases[i]) : 1);
          g.drawImage(img, A[0] - sz / 2, A[1] - sz / 2, sz, sz);
          if (cliquable) cible(A[0], A[1], it, i);
          if (it.etiqVis && it.etiq[i]) textes.push({ x: A[0], y: A[1] - (it.taille * 1.6 + 7) * dpr, z: A[2], s: it.etiq[i], c, a: .55 + .45 * f, taille: 11.5, halo: false });
        });
        g.globalAlpha = 1;
      } else if (it.type === 'chemin') {
        polyligne(it.pts, c, .7 * it.op, 1.8);
        if (it.flux) {
          const L = it.cum[it.cum.length - 1] || 1, u = (temps * it.flux % 1) * L;
          const ou = d => { let i = 1; while (i < it.cum.length - 1 && it.cum[i] < d) i++; const a = it.pts[i - 1], b = it.pts[i], t = (d - it.cum[i - 1]) / ((it.cum[i] - it.cum[i - 1]) || 1); return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; };
          const queue = .2 * L, n = 22;
          g.lineWidth = 3 * dpr;
          for (let k = 0; k < n; k++) {
            const d1 = u - queue * (1 - k / n), d2 = u - queue * (1 - (k + 1) / n);
            if (d2 <= 0) continue;
            P(...ou(Math.max(0, d1)), A); P(...ou(d2), B);
            g.strokeStyle = rgba(c, (k + 1) / n * .9); g.beginPath(); g.moveTo(A[0], A[1]); g.lineTo(B[0], B[1]); g.stroke();
          }
          P(...ou(u), A);
          const sz = 22 * dpr * A[3] / k0; g.drawImage(lueur(it.coul), A[0] - sz / 2, A[1] - sz / 2, sz, sz);
          if (it.titre || it.info) cible(A[0], A[1], it, -1);
        }
        if (it.titre || it.info) { P(...it.pts[0], A); cible(A[0], A[1], it, 0); P(...it.pts[it.pts.length - 1], A); cible(A[0], A[1], it, it.pts.length - 1); }
      } else if (it.type === 'anneau') {
        const a0 = temps * it.rot, pts = [], ticks = [];
        const pt = (t, r) => { const x = r * Math.cos(t), y = r * Math.sin(t); return it.axe === 'y' ? [it.c[0] + x, it.c[1], it.c[2] + y] : it.axe === 'x' ? [it.c[0], it.c[1] + x, it.c[2] + y] : [it.c[0] + x, it.c[1] + y, it.c[2]]; };
        for (let k = 0; k <= 120; k++) pts.push(pt(a0 + k / 120 * 6.2832, it.r));
        if (it.tirets) g.setLineDash([9 * dpr, 7 * dpr]);
        polyligne(pts, c, .75 * it.op, 1.3);
        g.setLineDash([]);
        paquets(c, .5 * it.op, 1, push => { for (let k = 0; k < 72; k++) { const t = a0 + k / 72 * 6.2832; P(...pt(t, it.r * 1.03), A); P(...pt(t, it.r * (k % 6 ? 1.06 : 1.11)), B); push(A[0], A[1], B[0], B[1], (A[2] + B[2]) / 2); } });
        if (it.titre || it.info) { P(...pt(a0, it.r), A); cible(A[0], A[1], it, 0); }
      } else if (it.type === 'sphere') {
        for (const l of it.lignes) polyligne(l, c, .42 * it.op, 1);
        if (it.titre || it.info) { P(...it.c, A); cible(A[0], A[1], it, 0); }
      } else if (it.type === 'boite') {
        const q = it.coins.map(p => P(p[0], p[1], p[2], [0, 0, 0, 0]));
        const f = fondu(q.reduce((s, p) => s + p[2], 0) / 8);
        g.fillStyle = rgba(c, .045 * it.op * f);
        for (const fa of FACES) { g.beginPath(); g.moveTo(q[fa[0]][0], q[fa[0]][1]); for (let k = 1; k < 4; k++) g.lineTo(q[fa[k]][0], q[fa[k]][1]); g.closePath(); g.fill(); }
        g.lineWidth = 1.1 * dpr; g.strokeStyle = rgba(c, .78 * it.op * f); g.beginPath();
        for (const [a, b] of ARETES) { g.moveTo(q[a][0], q[a][1]); g.lineTo(q[b][0], q[b][1]); }
        g.stroke();
        if (it.titre || it.info) { P(...it.c, A); cible(A[0], A[1], it, 0); }
      } else if (it.type === 'surface') {
        const n = it.n, ecr = it.grille.map(p => { P(p[0], p[1], p[2], A); return [A[0], A[1], A[2]]; });
        const niv = [[], [], [], [], []], bas = HOLO.indigo;
        const seg = (a, b) => { const t = ((it.grille[a][1] + it.grille[b][1]) / 2 - it.ymin) / (it.ymax - it.ymin); niv[Math.min(4, Math.floor(t * 5))].push(a, b); };
        for (let i = 0; i <= n; i++) for (let j = 0; j <= n; j++) { const k = i * (n + 1) + j; if (j < n) seg(k, k + 1); if (i < n) seg(k, k + n + 1); }
        g.lineWidth = dpr;
        niv.forEach((l, b) => {
          if (!l.length) return;
          g.strokeStyle = rgba(melange(bas, c, b / 4), (.26 + .1 * b) * it.op);
          g.beginPath();
          for (let m = 0; m < l.length; m += 2) { const p = ecr[l[m]], q = ecr[l[m + 1]]; g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
          g.stroke();
        });
        if (it.titre || it.info) { P(...it.c, A); cible(A[0], A[1], it, 0); }
      } else if (it.type === 'texte') {
        P(...it.p, A);
        textes.push({ x: A[0], y: A[1], z: A[2], s: it.label, c, a: fondu(A[2]) * it.op, taille: it.taille, halo: true });
        if (it.titre || it.info) cible(A[0], A[1], it, 0);
      }
    }

    // textes (par-dessus, sans mélange additif). Pas de chevauchement : les textes de la scène passent d'abord
    // (dans l'ordre de la page), puis les étiquettes du plus proche au plus lointain ; un texte qui en recouvre un autre attend
    // qu'une rotation le dégage (le survol le montre toujours).
    g.globalCompositeOperation = 'source-over'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const poses = [[0, 0, W, 40 * dpr]], ordre = textes.map((t, i) => ({ t, i })).sort((a, b) => (b.t.halo - a.t.halo) || (a.t.halo ? a.i - b.i : b.t.z - a.t.z));
    for (const { t } of ordre) {
      g.font = `600 ${t.taille * dpr}px -apple-system, "SF Pro Text", "Segoe UI", system-ui, sans-serif`;
      const lw = g.measureText(t.s).width / 2 + 3 * dpr, lh = t.taille * dpr * .62;
      const r = [t.x - lw, t.y - lh, t.x + lw, t.y + lh];
      if (poses.some(q => r[0] < q[2] && r[2] > q[0] && r[1] < q[3] && r[3] > q[1])) continue;
      poses.push(r);
      if (t.halo) { g.shadowColor = rgba(t.c, .9); g.shadowBlur = 10 * dpr; } else g.shadowBlur = 0;
      g.fillStyle = rgba(melange(t.c, [255, 255, 255], .45), t.a);
      g.fillText(t.s, t.x, t.y);
    }
    g.shadowBlur = 0;

    // réticule sur l'élément survolé ou épinglé
    for (const [sel, plein_] of [[epingle, true], [survol, false]]) {
      if (!sel) continue;
      const c = cibles.find(x => memeCible(x, sel));
      if (!c) continue;
      const r = 13 * dpr, a = temps * 1.4, col = HOLO[c.it.coul];
      g.globalCompositeOperation = 'lighter'; g.lineWidth = 1.4 * dpr; g.strokeStyle = rgba(HOLO.blanc, .95);
      g.beginPath(); g.arc(c.x, c.y, r, 0, 6.2832); g.stroke();
      g.strokeStyle = rgba(col, .9); g.setLineDash(plein_ ? [] : [5 * dpr, 4 * dpr]);
      g.beginPath(); g.arc(c.x, c.y, r * 1.55, a, a + 4.2); g.stroke(); g.setLineDash([]);
      for (let k = 0; k < 4; k++) { const t = a * -.6 + k * 1.5708; g.beginPath(); g.moveTo(c.x + Math.cos(t) * r * 1.8, c.y + Math.sin(t) * r * 1.8); g.lineTo(c.x + Math.cos(t) * r * 2.3, c.y + Math.sin(t) * r * 2.3); g.stroke(); }
    }

    // habillage façon écran tête haute : coins, ligne de balayage
    g.globalCompositeOperation = 'lighter';
    const m = 12 * dpr, l = 26 * dpr;
    g.strokeStyle = rgba(HOLO.cyan, .55); g.lineWidth = 1.5 * dpr; g.beginPath();
    for (const [x, y, sx, sy] of [[m, m, 1, 1], [W - m, m, -1, 1], [m, H - m, 1, -1], [W - m, H - m, -1, -1]]) { g.moveTo(x, y + sy * l); g.lineTo(x, y); g.lineTo(x + sx * l, y); }
    g.stroke();
    if (!REDUIT.matches) { const y = (temps * 46 * dpr) % (H + 80 * dpr) - 40 * dpr, sc = g.createLinearGradient(0, y - 40 * dpr, 0, y + 8 * dpr); sc.addColorStop(0, rgba(HOLO.cyan, 0)); sc.addColorStop(.83, rgba(HOLO.cyan, .045)); sc.addColorStop(1, rgba(HOLO.cyan, 0)); g.fillStyle = sc; g.fillRect(0, y - 40 * dpr, W, 48 * dpr); }
    g.globalCompositeOperation = 'source-over';
    const txt = (pause ? 'rotation figée' : 'rotation auto') + ' · ×' + nf(zoom, 1);
    if (etat.textContent !== txt) etat.textContent = txt;
    if (aMesurer && isFinite(bmin[0])) {   // premier dessin mesuré : on vise le centre de la scène et on redessine
      aMesurer = false;
      for (let i = 0; i < 3; i++) T[i] = (bmin[i] + bmax[i]) / 2;
      demander();
    }
  }

  /* ---- boucle d'animation : seulement quand la scène est visible ---- */
  function boucle(t) {
    raf = 0;
    if (!fig.isConnected || !visible || document.hidden) { tPrec = 0; return; }
    const dt = tPrec ? Math.min(.05, (t - tPrec) / 1000) : 0; tPrec = t;
    if (!pause) { temps += dt; if (!glisse && performance.now() > repos) yaw += vitesse * dt; }
    if (!pause || besoin) { besoin = false; dessiner(); }
    if (!pause) raf = requestAnimationFrame(boucle); else tPrec = 0;
  }
  const demander = () => { besoin = true; if (!raf) raf = requestAnimationFrame(boucle); };
  new IntersectionObserver(es => { visible = es.some(e => e.isIntersecting); if (visible) demander(); }).observe(vue);
  new ResizeObserver(() => { if (!calque) { const r = String(ratioVu()); if (vue.style.aspectRatio !== r) vue.style.aspectRatio = r; } demander(); }).observe(vue);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && fig.isConnected) demander(); });

  /* ---- survol, épingle ---- */
  const trouver = e => {
    const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) * dpr, y = (e.clientY - r.top) * dpr;
    let best = null, bd = (16 * dpr) ** 2;
    for (const c of cibles) { const d = (c.x - x) ** 2 + (c.y - y) ** 2; if (d < bd) { bd = d; best = c; } }
    return best;
  };
  const textesDe = c => {
    const et = c.it.etiq && c.i >= 0 ? c.it.etiq[c.i] : '';
    return { titre: et || c.it.titre || c.it.label || '', sous: et && c.it.titre ? c.it.titre : '', info: c.it.info, detail: c.it.detail };
  };
  const contenu = c => { const t = textesDe(c); return h('div', { class: 'cx-tipc' }, h('b', null, t.titre), t.sous ? h('small', null, t.sous) : null, t.info ? h('p', null, t.info) : null); };
  function survoler(e) {
    const c = trouver(e);
    if (!c) { if (survol) { survol = null; hideTip(); demander(); } return; }
    if (!memeCible(c, survol)) { survol = { it: c.it, i: c.i }; demander(); }
    showTip(e, contenu(c));
  }

  /* ---- glisser pour tourner, pincer / molette pour zoomer ---- */
  const pts = new Map();
  let glisse = null, bouge = false, pince = null;
  cv.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { glisse = { x: e.clientX, y: e.clientY, yaw, pitch }; bouge = false; }
    else if (pts.size === 2 && !GESTES) { const [a, b] = [...pts.values()]; pince = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: zoom }; glisse = null; }
  });
  cv.addEventListener('pointermove', e => {
    if (pts.has(e.pointerId)) {
      pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pince && pts.size === 2) { const [a, b] = [...pts.values()]; zoom = entre(pince.z * Math.hypot(a.x - b.x, a.y - b.y) / pince.d, .3, 6); bouge = true; demander(); return; }
      if (glisse) {
        const dx = e.clientX - glisse.x, dy = e.clientY - glisse.y;
        if (!bouge && Math.hypot(dx, dy) < 4) return;
        if (!bouge) { bouge = true; try { cv.setPointerCapture(e.pointerId); } catch {} vue.classList.add('glisse'); hideTip(); survol = null; }
        yaw = glisse.yaw + dx * .008; pitch = entre(glisse.pitch + dy * .006, -1.35, 1.35);
        repos = performance.now() + 2500; demander(); return;
      }
    }
    if (e.pointerType === 'mouse') survoler(e);
  });
  const fin = e => { pts.delete(e.pointerId); if (pts.size < 2) pince = null; if (!pts.size) { glisse = null; vue.classList.remove('glisse'); repos = performance.now() + 2500; } };
  cv.addEventListener('pointerup', fin); cv.addEventListener('pointercancel', fin);
  cv.addEventListener('pointerleave', () => { if (survol) { survol = null; hideTip(); demander(); } });
  cv.addEventListener('click', e => {
    if (bouge) { bouge = false; return; }
    const c = trouver(e);
    if (!c) { epingle = null; ficheVide(); demander(); return; }
    epingle = { it: c.it, i: c.i };
    if (TACTILE.matches) { showTip(e, contenu(c)); clearTimeout(tipMinuterie); tipMinuterie = setTimeout(hideTip, 3500); }
    const t = textesDe(c);
    fiche.replaceChildren(...[
      h('div', { class: 'cx-fiche-t' }, h('b', null, t.titre),
        h('button', { type: 'button', class: 'btn icon sm ghost', title: 'Fermer', 'aria-label': 'Fermer', onclick: ev => { ev.stopPropagation(); epingle = null; ficheVide(); demander(); } }, icon('x', 'sm'))),
      t.sous ? h('p', { class: 'cx-fiche-d' }, t.sous) : null,
      t.info ? h('p', null, t.info) : null,
      t.detail ? h('p', { class: 'cx-fiche-d' }, t.detail) : null].filter(Boolean));
    fiche.classList.add('on'); demander();
    // élément marqué data-ref : la page hôte peut réagir (ex. Réglages › État du serveur ouvre le panneau des services)
    if (c.it.ref) fig.dispatchEvent(new CustomEvent('cx-choix', { bubbles: true, detail: { ref: c.it.ref, titre: t.titre } }));
  });
  let indiceT = 0, geste = 0, z0 = 1;
  vue.addEventListener('wheel', e => {
    if (!(e.ctrlKey || e.metaKey)) {
      if (Math.abs(e.deltaY) > 2 && !TACTILE.matches) { indice.classList.add('on'); clearTimeout(indiceT); indiceT = setTimeout(() => indice.classList.remove('on'), 1300); }
      return;
    }
    e.preventDefault();
    if (Date.now() - geste < 400) return;
    zoom = entre(zoom * Math.exp(-entre(e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY, -60, 60) * .01), .3, 6); demander();
  }, { passive: false });
  vue.addEventListener('gesturestart', e => { e.preventDefault(); geste = Date.now(); z0 = zoom; });
  vue.addEventListener('gesturechange', e => { e.preventDefault(); geste = Date.now(); zoom = entre(z0 * e.scale, .3, 6); demander(); });
  vue.addEventListener('gestureend', e => e.preventDefault());

  /* ---- plein écran (la figure passe dans un calque au-dessus de l'appli, puis revient à sa place) ---- */
  const echap = e => { if (e.key === 'Escape') plein(); };
  function cadrer() {
    if (!calque) { vue.style.width = ''; return; }
    const autour = fig.offsetHeight - vue.offsetHeight;
    const dispoW = calque.clientWidth - 48, dispoH = calque.clientHeight - 48 - autour;
    const rp = entre(dispoW / Math.max(1, dispoH), .6, ratio);   // plein écran : la scène prend la forme de l'écran (haute sur un téléphone)
    vue.style.aspectRatio = String(rp);
    vue.style.width = Math.max(240, Math.min(dispoW, dispoH * rp)) + 'px';
    demander();
  }
  function plein() {
    if (calque) {
      place.replaceWith(fig); place = null; calque.remove(); calque = null;
      fig.classList.remove('cx-fig-plein'); vue.style.width = ''; vue.style.aspectRatio = String(ratioVu()); bPlein.title = 'Agrandir';
      document.removeEventListener('keydown', echap); removeEventListener('resize', cadrer); demander();
      return;
    }
    const art = fig.closest('.cx');
    place = document.createComment('scène 3D'); fig.before(place);
    calque = h('div', { class: 'cx cx-plein', onmousedown: e => { if (e.target === calque) plein(); } });
    if (art) calque.dataset.lvl = art.dataset.lvl;
    document.body.append(calque); calque.append(fig);
    fig.classList.add('cx-fig-plein'); bPlein.title = 'Réduire';
    document.addEventListener('keydown', echap); addEventListener('resize', cadrer);
    requestAnimationFrame(cadrer);
  }
  demander();
}

/* ---------- liens internes : défilement doux, sans toucher à la route de l'appli ---------- */
function liens(racine) {
  racine.addEventListener('click', e => {
    const a = e.target.closest('a[href^="#"]');
    if (!a) return;
    e.preventDefault();
    const cible = document.getElementById(decodeURIComponent(a.getAttribute('href').slice(1)));
    if (cible) cible.scrollIntoView({ behavior: REDUIT.matches ? 'auto' : 'smooth', block: 'start' });
  });
}

/* ---------- assemblage ---------- */
export function construire(html, { slug, niveau = 2 } = {}) {
  const corps = nettoyer(html);
  prefixer(corps, slug);
  let art = corps.querySelector('article.cx');
  if (!art) { art = document.createElement('article'); art.className = 'cx'; art.append(...corps.childNodes); }
  art = document.adoptNode(art);
  art.dataset.lvl = String(niveau);
  for (const f of art.querySelectorAll('figure.cx-schema')) schema(f);
  for (const f of art.querySelectorAll('figure.cx-etapes')) etapes(f);
  for (const o of art.querySelectorAll('ol.cx-echelle')) echelle(o);
  for (const c of art.querySelectorAll('div.cx-calcul')) calcul(c);
  for (const c of art.querySelectorAll('div.cx-course')) course(c);
  for (const o of art.querySelectorAll('div.cx-onglets')) onglets(o);
  for (const f of art.querySelectorAll('figure.cx-holo')) holo(f);
  glossaire(art);
  liens(art);
  brancherInfos(art, { sauf: 'figure.cx-schema' });
  const sections = [...art.querySelectorAll(':scope > section')].filter(s => s.id);
  return {
    el: art, sections,
    niveau: n => { art.dataset.lvl = String(n); for (const c of document.querySelectorAll('.cx-plein')) c.dataset.lvl = String(n); },
    visible: s => !(+s.dataset.niveau > +art.dataset.lvl),
  };
}
