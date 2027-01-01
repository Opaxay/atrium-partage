/* Atelier circuits — l'établi plein écran : pièces à gauche, établi 3D au centre, étapes / code / moniteur à droite.
   Câbler : une broche, puis celle où elle doit aller. « Lancer » met le montage sous tension (essai du câblage, cf. essai.js).
   Look : papier crème, tapis bleu quadrillé, cartes réalistes. Code et modèles écrits pour Atrium. */
import { h, icon, toast, confirmBox } from '../ui.js';
import { panneau } from './panneau.js';
import { editeurCode } from './code.js';
import { CATALOGUE, CATEGORIES } from './composants.js';
import { analyser, genererCode, apercuCircuit as apercuPlan, pinDe, boiteComp, snap, rid, ident, DEBUT, NOMS_CARTE } from './circuits.js';
import { Etabli, vignettes, photoCircuit, teinte } from './etabli.js';
import { departs, etats, MODES, CAPTEURS } from './essai.js';

const FILS = ['#E5484D', '#4A4F55', '#FFD43B', '#3FD468', '#3D8BFF', '#F2994A', '#F2F4F7', '#C77DFF', '#3EF0E2', '#FF7AB6'];
const FAMILLE = p => p.k === 'gnd' || p.rail === 'GND' ? 'gnd' : ['v5', 'v3', 'vcc', 'vext', 'v5o'].includes(p.k) || p.rail ? 'pwr' : p.adc || p.k === 'adc' ? 'ana' : ['sda', 'scl'].includes(p.k) || p.sda || p.scl ? 'com' : p.k === 'en' ? 'ctl' : p.gpio != null || ['out', 'in', 'pwm', 'sig'].includes(p.k) ? 'dig' : 'pas';
const ROLE = p => p.rail ? `rail ${p.lib}` : { gnd: 'masse', v5: 'alimentation 5 V', v3: 'sortie 3,3 V', vext: 'alimentation externe', v5o: 'sortie 5 V', en: 'redémarrage', p: 'borne' }[p.k]
  || (p.k === 'vcc' ? `alimentation${p.v ? ' ' + String(p.v).replace('.', ',') + ' V' : ''}` : p.gpio != null ? [`GPIO ${p.gpio}`, p.k === 'in' ? 'entrée seule' : '', p.adc ? 'analogique' : '', p.sda ? 'SDA' : p.scl ? 'SCL' : ''].filter(Boolean).join(' · ') : { out: 'commande', in: 'lecture', pwm: 'commande PWM', adc: 'lecture analogique', sda: 'données I2C', scl: 'horloge I2C', sig: 'données' }[p.k] || '');
const lireNom = k => CATALOGUE[k.type].carte ? NOMS_CARTE[k.type].replace(/ (DevKit V1|R3)$/, '') : k.nom;

/* image du circuit pour la page projet (gardée tant que le montage ne change pas) ; plan SVG si la 3D manque */
let photo = null;
export async function apercuCircuit(circuit, boite) {
  const comps = (circuit?.composants || []).filter(c => CATALOGUE[c.type]);
  if (!comps.length) return h('div', { class: 'lab-vide' }, h('b', null, 'Établi vide'), h('span', null, 'Pose une carte et tire tes premiers fils.'));
  const w = Math.max(240, Math.round(boite?.clientWidth || 640)), ht = Math.max(200, Math.round(boite?.clientHeight || 520));
  const sig = JSON.stringify([comps, circuit.fils, w, ht]);
  try { if (photo?.sig !== sig) photo = { sig, url: photoCircuit(circuit, w, ht) }; return h('img', { class: 'lab-photo', src: photo.url, alt: 'Le circuit sur l\'établi' }); }
  catch (e) { console.warn('établi 3D indisponible, plan simple', e); return apercuPlan(circuit); }
}

export function ouvrirCircuits(p, o) {
  const c = Object.assign({ carte: 'esp32', composants: [], fils: [], code: null, vue: null }, structuredClone(p.circuit || {}));
  c.composants = (c.composants || []).filter(x => CATALOGUE[x.type]);
  let sel = null, onglet = 'etapes', sale = false, minuteur = null, an = analyser(c), ouvert = true, dessus = false;
  let marche = false, pilote = {}, capteurs = {}, journal = [], tEssai = 0, tLog = 0, brocheChoisie = null;
  const pile = [], refaire = [];
  const instant = () => JSON.stringify({ composants: c.composants, fils: c.fils });
  const memoriser = () => { pile.push(instant()); if (pile.length > 60) pile.shift(); refaire.length = 0; };
  const restaurer = (de, vers) => { if (!de.length) return; vers.push(instant()); const x = JSON.parse(de.pop()); c.composants = x.composants; c.fils = x.fils; sel = null; annulerFil(); changer(); };
  const comp = id => c.composants.find(x => x.id === id);

  /* ---------- palette ---------- */
  const palette = h('aside', { class: 'lab-palette', 'aria-label': 'Pièces' });
  const images = {};
  function dessinerPalette() {
    palette.replaceChildren(...CATEGORIES.flatMap(cat => [h('h4', null, cat), ...Object.entries(CATALOGUE).filter(([, d]) => d.cat === cat).map(([t, d]) => {
      const im = images[t] = h('i'), [nom, ...suite] = d.nom.split(/ [·(]/), sous = d.carte ? (t === 'esp32' ? 'logique 3,3 V' : 'logique 5 V') : suite.join(' · ').replace(/\)$/, '');
      return h('button', { class: 'lab-part', draggable: true, title: d.lib || d.nom, onclick: () => poser(t), ondragstart: e => { e.dataTransfer.setData('text/x-atelier', t); e.dataTransfer.effectAllowed = 'copy'; } }, im, h('span', null, h('b', null, nom), sous ? h('small', null, sous) : null));
    })]), h('button', { class: 'lab-btn lab-clear', onclick: async () => {
      if (!c.composants.length || !await confirmBox('Vider l\'établi ?', 'Tous les composants et les fils de ce circuit sont retirés. Tu peux encore annuler tant que l\'établi reste ouvert.', { ok: 'Vider', danger: true })) return;
      memoriser(); c.composants = []; c.fils = []; sel = null; changer();
    } }, 'Vider l\'établi'));
  }

  /* ---------- établi ---------- */
  const scene = h('div', { class: 'lab-canvas' }), indice = h('div', { class: 'lab-hint' }), bulle = h('div', { class: 'lab-tip', hidden: true });
  const outils = h('div', { class: 'lab-seltools', hidden: true }), reglages = h('div', { class: 'lab-controls', hidden: true }), attente = h('div', { class: 'lab-loading' }, 'Installation de l\'établi…');
  const repere = cls => h('div', { class: 'lab-pt ' + cls, hidden: true }, h('b'), h('i')), rDepart = repere('dep'), rSurvol = repere('');
  const etage = h('div', { class: 'lab-stage' }, scene, rSurvol, rDepart, outils, bulle, indice, reglages, attente);
  let et = null;
  const placer = (el, ref) => { const v = ref && et.point(ref.c, ref.p); el.hidden = !v; if (!v) return; v.z += 18; const q = et.ecran(v); el.style.transform = `translate(${q.x}px, ${q.y}px)`; el.firstChild.textContent = pinDe(comp(ref.c), ref.p).lib.split(' (')[0]; };
  function superposer() {
    if (!et) return;
    placer(rDepart, et.depart); placer(rSurvol, et.survol && !(et.depart && et.survol.c === et.depart.c && et.survol.p === et.depart.p) ? et.survol : null);
    let pt = null; const k = sel?.c && comp(sel.c), f = sel?.f && c.fils.find(x => x.id === sel.f);
    if (k) { const b = boiteComp(k), q = [[b.x0, b.y0], [b.x1, b.y0]].map(([x, y]) => et.ecran(et.camera.position.clone().set(x, -y, 70))); pt = { x: (q[0].x + q[1].x) / 2, y: Math.min(q[0].y, q[1].y) - 44 }; }
    else if (f) { const a = et.point(f.a.c, f.a.p), b = et.point(f.b.c, f.b.p); if (a && b) { a.add(b).multiplyScalar(.5); a.z += 150; const q = et.ecran(a); pt = { x: q.x, y: q.y - 40 }; } }
    outils.hidden = !pt; if (pt) { const l = outils.offsetWidth / 2 + 8; outils.style.left = Math.max(l, Math.min(et.w - l, pt.x)) + 'px'; outils.style.top = Math.max(54, Math.min(et.h - 50, pt.y)) + 'px'; }
  }
  function dire(txt, alerte) { indice.textContent = txt || ''; indice.classList.toggle('warn', !!alerte); }
  function conseil() {
    if (marche) return dire('Sous tension · touche une broche de la carte pour la piloter');
    if (et?.depart) return dire(`${pinDe(comp(et.depart.c), et.depart.p).lib} · touche maintenant la broche où elle doit aller`);
    dire(!c.composants.length ? 'Choisis une carte à gauche pour commencer' : !c.fils.length ? 'Touche une broche, puis celle où elle doit aller' : '');
  }
  function annulerFil() { if (!et) return; et.depart = null; et.apercuFil(null); et.salete = true; conseil(); }
  function couleurAuto(a, b) {
    const pp = [a, b].map(x => pinDe(comp(x.c), x.p)), ks = pp.map(x => x.k), rail = pp.find(x => x.rail)?.rail;
    if (rail) return { '12V': '#E5484D', '5V': '#F2994A', '3V3': '#FFD43B', GND: '#4A4F55' }[rail];
    if (ks.includes('gnd')) return '#4A4F55'; if (ks.some(k => ['v5', 'vext', 'v5o'].includes(k))) return '#E5484D'; if (ks.includes('v3')) return '#F2994A'; if (ks.includes('vcc')) return '#E5484D';
    const suite = ['#FFD43B', '#3FD468', '#3D8BFF', '#F2994A', '#F2F4F7', '#C77DFF']; return suite[c.fils.filter(f => suite.includes(f.couleur)).length % suite.length];
  }
  function toucherBroche(b) {
    if (marche) {   // sous tension : une broche de la carte se pilote
      const k = comp(b.c), q = pinDe(k, b.p); brocheChoisie = k === an.carte && q.gpio != null && q.k !== 'in' ? b.p : null; sel = null; onglet = 'etapes'; et.afficher(c, null); dessinerOutils(); dessinerVolet();
      if (!brocheChoisie) dire('Seules les broches de sortie de la carte se pilotent', true); else conseil(); return;
    }
    if (!et.depart) { et.depart = b; sel = null; et.afficher(c, null); dessinerOutils(); dessinerVolet(); return conseil(); }
    const a = et.depart, meme = (x, y) => x.c === y.c && x.p === y.p; annulerFil(); if (meme(a, b)) return;
    if (c.fils.some(f => (meme(f.a, a) && meme(f.b, b)) || (meme(f.a, b) && meme(f.b, a)))) return dire('Ce fil existe déjà', true);
    memoriser(); const f = { id: rid(), a, b, couleur: couleurAuto(a, b) }; c.fils.push(f); sel = { f: f.id }; changer();
  }
  function choisir(x) { sel = x; brocheChoisie = null; et.afficher(c, sel); dessinerOutils(); dessinerVolet(); }

  /* pose : au centre de ce qu'on regarde, décalée si la place est prise */
  function poser(type, pt) {
    const d = CATALOGUE[type]; if (d.carte && c.composants.some(k => CATALOGUE[k.type].carte)) toast('Il y a déjà une carte : la première sert au code.');
    if (marche) arreter(); memoriser();
    const base = d.pref || type; let n = 1, nom = d.carte ? type : base + '_1'; const noms = new Set(c.composants.map(k => k.nom)); while (noms.has(nom)) nom = base + '_' + (++n);
    const m = pt || (c.composants.length && et ? { x: et.controls.target.x, y: -et.controls.target.y } : { x: 450, y: 280 });
    const k = { id: rid(), type, nom, x: snap(m.x - d.w / 2), y: snap(m.y - d.h / 2), rot: 0, props: Object.fromEntries(Object.entries(d.props || {}).map(([q, v]) => [q, v[0]])) };
    if (!pt) {
      const libre = () => { const a = boiteComp(k); return !c.composants.some(z => { const b = boiteComp(z); return a.x0 - 50 < b.x1 && a.x1 + 50 > b.x0 && a.y0 - 50 < b.y1 && a.y1 + 60 > b.y0; }); };
      const x0 = k.x, y0 = k.y; cherche: for (let r = 0; r < 40; r++) for (let i = 0; i < Math.max(1, r * 8); i++) { const q = i / Math.max(1, r * 8) * Math.PI * 2; k.x = snap(x0 + Math.cos(q) * r * 50); k.y = snap(y0 + Math.sin(q) * r * 50); if (libre()) break cherche; }
    }
    c.composants.push(k); if (d.carte && !c.composants.some(x => x !== k && CATALOGUE[x.type].carte)) c.carte = type;
    sel = { c: k.id }; changer(); if (!pt) et?.cadrer(dessus);
  }
  function supprimerSel() {
    if (!sel) return; if (marche) arreter(); memoriser();
    if (sel.c) { c.composants = c.composants.filter(k => k.id !== sel.c); c.fils = c.fils.filter(f => f.a.c !== sel.c && f.b.c !== sel.c); } else c.fils = c.fils.filter(f => f.id !== sel.f);
    sel = null; changer(); toast('Retiré', { action: { label: 'Annuler', fn: () => restaurer(pile, refaire) } });
  }
  const tourner = (s = 90) => { const k = comp(sel?.c); if (!k) return; memoriser(); k.rot = ((k.rot || 0) + s + 360) % 360; changer(); };
  const dupliquer = () => { const k = comp(sel?.c); if (!k) return; const d = CATALOGUE[k.type]; poser(k.type, { x: k.x + d.w / 2 + 40, y: k.y + d.h + 100 }); const n = c.composants.at(-1); n.props = { ...k.props }; n.rot = k.rot; changer(); };
  function dessinerOutils() {
    const k = comp(sel?.c), f = sel?.f && c.fils.find(x => x.id === sel.f);
    outils.replaceChildren(...(k ? [h('span', null, lireNom(k)), h('button', { title: 'Tourner (R)', onclick: () => tourner() }, 'Tourner'), CATALOGUE[k.type].carte ? null : h('button', { title: 'Dupliquer (D)', onclick: dupliquer }, 'Dupliquer'), h('button', { title: 'Retirer (Suppr)', onclick: supprimerSel }, 'Retirer')]
      : f ? [h('span', null, 'Fil'), ...FILS.map(x => h('button', { class: 'lab-sw' + (f.couleur === x ? ' on' : ''), style: { '--c': teinte(x) }, title: 'Couleur du fil', onclick: () => { memoriser(); f.couleur = x; changer(); } })), h('button', { onclick: supprimerSel }, 'Retirer')] : []).filter(Boolean));
    superposer();
  }

  /* ---------- volet de droite ---------- */
  const onglets = h('div', { class: 'lab-tabs' }), vEtapes = h('div', { class: 'lab-pane' }), vMon = h('div', { class: 'lab-pane' });
  const ed = editeurCode({ valeur: c.code || '', langue: 'cpp', onChange: v => { c.code = v; planifier(); }, onSave: () => sauver(true) });
  const vCode = h('div', { class: 'lab-pane lab-pcode' },
    h('div', { class: 'lab-row' },
      h('button', { class: 'lab-btn', title: 'Réécrit seulement le bloc des broches', onclick: () => { c.code = genererCode(c, p.nom, c.code); ed.valeur = c.code; planifier(); toast('Bloc des broches mis à jour'); } }, 'Depuis le câblage'),
      h('button', { class: 'lab-btn', onclick: () => navigator.clipboard?.writeText(ed.valeur).then(() => toast('Code copié'), () => toast('Copie impossible', { bad: true })) }, 'Copier'),
      h('button', { class: 'lab-btn', onclick: () => { const a = h('a', { href: URL.createObjectURL(new Blob([ed.valeur], { type: 'text/plain' })), download: ident(p.nom) + '.ino' }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); } }, '.ino')), ed.el);
  const volet = h('aside', { class: 'lab-side' }, onglets, vEtapes, vCode, vMon);
  const bout = r => { const k = comp(r.c), q = k && pinDe(k, r.p); return [lireNom(k) + ' ', h('em', null, q.lib.split(' (')[0])]; };
  const rang = f => { const F = [f.a, f.b].map(r => FAMILLE(pinDe(comp(r.c), r.p))); return F.includes('gnd') ? 1 : F.includes('pwr') ? 0 : 2; };

  function dessinerVolet() {
    onglets.replaceChildren(...[['etapes', 'Étapes'], ['code', 'Code'], ['mon', 'Moniteur']].map(([k, l]) => h('button', { class: onglet === k ? 'on' : '', onclick: () => { onglet = k; dessinerVolet(); } }, l)));
    vEtapes.hidden = onglet !== 'etapes'; vCode.hidden = onglet !== 'code'; vMon.hidden = onglet !== 'mon';
    if (onglet === 'mon') return dessinerMoniteur();
    if (onglet !== 'etapes') return;
    const k = comp(sel?.c), alertes = an.avert.filter(a => a.niv !== 'info'), kids = [h('p', { class: 'lab-goal' }, p.nom)];
    if (marche && brocheChoisie) kids.push(cartePilote());
    if (k) kids.push(ficheComposant(k));
    alertes.forEach(a => kids.push(h('button', { class: 'lab-erc ' + a.niv, onclick: () => a.c && choisir({ c: a.c }) }, a.txt)));
    if (!alertes.length && c.fils.length) kids.push(h('p', { class: 'lab-erc ok' }, 'Câblage vérifié, rien à signaler.'));
    if (c.fils.length) kids.push(h('h6', null, `${c.fils.length} fil${c.fils.length > 1 ? 's' : ''} à brancher`), h('ol', { class: 'lab-steps' }, [...an.fils].sort((a, b) => rang(a) - rang(b)).map(f =>
      h('li', { class: sel?.f === f.id ? 'cur' : '', onclick: () => choisir({ f: f.id }) }, h('span', { class: 'dot', style: { '--c': teinte(f.couleur) } }), h('b', null, bout(f.a), ' → ', bout(f.b))))));
    else kids.push(h('p', { class: 'lab-intro' }, c.composants.length ? 'Touche une broche, puis celle où elle doit aller : chaque fil devient une étape ici.' : 'Pose une carte, puis des composants depuis la colonne de gauche.'));
    vEtapes.replaceChildren(...kids);
    vEtapes.querySelector('.lab-steps .cur')?.scrollIntoView({ block: 'nearest' });
  }
  function ficheComposant(k) {
    const d = CATALOGUE[k.type], pris = d.pins.filter(q => q.k !== 'nc').map(q => [q, c.fils.filter(w => (w.a.c === k.id && w.a.p === q.id) || (w.b.c === k.id && w.b.p === q.id)).map(w => w.a.c === k.id && w.a.p === q.id ? w.b : w.a)]);
    return h('div', { class: 'lab-pin' }, h('b', null, d.nom),
      d.carte ? null : h('label', null, 'Nom', h('input', { value: k.nom, onchange: e => { memoriser(); k.nom = ident(e.target.value); changer(); } })),
      Object.entries(d.props || {}).map(([q, l]) => h('label', null, q[0].toUpperCase() + q.slice(1), h('select', { onchange: e => { memoriser(); k.props = Object.assign({}, k.props, { [q]: e.target.value }); changer(); } }, l.map(v => h('option', { value: v, selected: k.props?.[q] === v }, v))))),
      h('div', { class: 'lab-broches' }, pris.filter(([, v]) => v.length || d.pins.length < 12).map(([q, v]) => h('div', null, h('b', { class: 'k-' + FAMILLE(q) }, q.lib), h('span', null, v.length ? v.map(r => `${lireNom(comp(r.c))} ${pinDe(comp(r.c), r.p).lib}`).join(', ') : 'libre')))));
  }

  /* ---------- essai sous tension ---------- */
  function cartePilote() {
    const x = pilote[brocheChoisie] ||= { mode: 'off', val: .5 };
    return h('div', { class: 'lab-pin' }, h('b', { class: 'k-dig' }, brocheChoisie), h('div', { class: 'lab-drive' }, h('small', null, 'Piloter cette broche'),
      MODES.map(([m, l]) => h('button', { class: x.mode === m ? 'on' : '', onclick: () => { x.mode = m; noter(lireNom(an.carte), `${brocheChoisie} → ${l}${m === 'pwm' ? ' ' + Math.round(x.val * 100) + ' %' : ''}`); dessinerVolet(); } }, l)),
      x.mode === 'pwm' ? h('input', { type: 'range', min: 0, max: 100, value: Math.round(x.val * 100), 'aria-label': 'Rapport PWM', oninput: e => { x.val = e.target.value / 100; } }) : null));
  }
  function noter(qui, txt) { journal.push({ t: tEssai, qui, txt }); if (journal.length > 120) journal.shift(); if (onglet === 'mon') dessinerMoniteur(); }
  function dessinerMoniteur() {
    const bas = vMon.firstChild ? vMon.firstChild.scrollHeight - vMon.firstChild.scrollTop - vMon.firstChild.clientHeight < 40 : true;
    const l = h('div', { class: 'lab-serial' }, journal.length ? journal.map(x => h('div', null, h('i', null, x.t.toFixed(1).replace('.', ',') + ' s'), h('b', null, x.qui), h('span', null, x.txt))) : h('p', { class: 'lab-muted' }, 'Appuie sur Lancer pour mettre le montage sous tension.'));
    vMon.replaceChildren(l, h('p', { class: 'lab-muted' }, 'Essai du câblage : ton code Arduino n\'est pas exécuté ici.')); if (bas) l.scrollTop = l.scrollHeight;
  }
  function dessinerReglages() {
    const l = marche ? an.comps.filter(k => CAPTEURS[k.type]) : []; reglages.hidden = !l.length; if (!l.length) return;
    reglages.replaceChildren(h('h5', null, 'Capteurs'), ...l.map(k => { const [nom, u, min, max] = CAPTEURS[k.type]; const out = h('output', null, `${capteurs[k.id]} ${u}`);
      return max === 1 ? h('label', null, h('span', null, k.nom), h('button', { class: 'lab-press' + (capteurs[k.id] ? ' is-down' : ''), onclick: e => { capteurs[k.id] = capteurs[k.id] ? 0 : 1; e.currentTarget.classList.toggle('is-down', !!capteurs[k.id]); noter(k.nom, `${nom} : ${capteurs[k.id] ? 'oui' : 'non'}`); } }, nom[0].toUpperCase() + nom.slice(1)))
        : h('label', null, h('span', null, `${k.nom} · ${nom}`), h('input', { type: 'range', min, max, value: capteurs[k.id], 'aria-label': k.nom, oninput: e => { capteurs[k.id] = +e.target.value; out.textContent = `${e.target.value} ${u}`; } }), out); }));
  }
  function lancer() {
    if (marche) return arreter();
    const err = an.avert.filter(a => a.niv === 'err');
    if (!an.carte) return dire('Pose d\'abord une carte', true);
    if (err.length) { onglet = 'etapes'; dessinerVolet(); return dire(`${err.length} erreur${err.length > 1 ? 's' : ''} de câblage à corriger avant de mettre sous tension`, true); }
    annulerFil(); marche = true; tEssai = 0; tLog = 0; journal = []; pilote = departs(an); capteurs = Object.fromEntries(an.comps.filter(k => CAPTEURS[k.type]).map(k => [k.id, CAPTEURS[k.type][4]]));
    noter(lireNom(an.carte), `sous tension · ${an.comps.length - 1} composant${an.comps.length > 2 ? 's' : ''}`);
    for (const [b, x] of Object.entries(pilote)) if (x.mode !== 'low') noter(lireNom(an.carte), `${b} → ${MODES.find(m => m[0] === x.mode)[1]}${x.mode === 'pwm' ? ' ' + Math.round(x.val * 100) + ' %' : ''}`);
    et.anim = (t, dt) => {
      tEssai += dt; const E = etats(an, pilote, capteurs, tEssai); et.animer(E, dt);
      if (tEssai - tLog >= 1.5) { tLog = tEssai; for (const k of an.comps) { const s = CAPTEURS[k.type]; if (s && s[3] > 1 && Object.values(an.liaisons[k.id] || {}).some(l => l.broche)) noter(k.nom, `${s[0]} : ${capteurs[k.id]} ${s[1]}`); } }
    };
    majLancer(); dessinerReglages(); dessinerVolet(); conseil();
  }
  function arreter() { if (!marche) return; marche = false; brocheChoisie = null; et.anim = null; et.animer({}, 0); noter(an.carte ? lireNom(an.carte) : 'Établi', 'hors tension'); majLancer(); dessinerReglages(); dessinerVolet(); conseil(); }

  /* ---------- barre et enregistrement ---------- */
  const bLancer = h('button', { class: 'lab-btn lab-primary', onclick: lancer }, 'Lancer');
  function majLancer() { bLancer.textContent = marche ? 'Arrêter' : 'Lancer'; bLancer.classList.toggle('is-stop', marche); bLancer.classList.toggle('is-ready', !marche && !!an.carte && c.fils.length > 0 && !an.avert.some(a => a.niv === 'err')); }
  const bVue = h('button', { class: 'lab-btn', onclick: () => { dessus = !dessus; bVue.textContent = dessus ? 'Vue 3D' : 'Vue de dessus'; et?.cadrer(dessus); } }, 'Vue de dessus');
  const etatSauv = h('span', { class: 'lab-sauv' }, 'enregistré');
  function changer() {
    if (marche) arreter(); an = analyser(c);
    if (c.code?.includes(DEBUT)) { const n = genererCode(c, p.nom, c.code); if (n !== c.code) { c.code = n; ed.valeur = n; } }
    et?.afficher(c, sel); dessinerOutils(); dessinerVolet(); majLancer(); conseil(); planifier();
  }
  function planifier() { sale = true; clearTimeout(minuteur); minuteur = setTimeout(() => sauver(), 900); etatSauv.textContent = 'modifié…'; }
  async function sauver(dit) {
    clearTimeout(minuteur); if (!sale && !dit) return; c.carte = c.composants.find(k => CATALOGUE[k.type].carte)?.type || c.carte; sale = false;
    try { await o.enregistrer({ carte: c.carte, composants: c.composants, fils: c.fils, code: c.code, vue: c.vue }); if (!sale) etatSauv.textContent = 'enregistré'; if (dit) toast('Circuit enregistré'); }
    catch (e) { sale = true; etatSauv.textContent = 'échec de l\'enregistrement'; toast(e.message, { bad: true }); }
  }

  const { ov } = panneau({
    classe: 'lab-ov', badge: 'Circuits', titre: p.nom,
    actions: [etatSauv, bLancer,
      h('button', { class: 'lab-btn', onclick: async () => { if (!c.fils.length || !await confirmBox('Retirer tous les fils ?', `${c.fils.length} fils de ce circuit sont retirés, les composants restent.`, { ok: 'Retirer', danger: true })) return; memoriser(); c.fils = []; sel = null; changer(); } }, 'Retirer les fils'),
      bVue, h('button', { class: 'lab-btn', title: 'Tout voir (F)', onclick: () => et?.cadrer(dessus) }, 'Tout voir'),
      h('button', { class: 'lab-btn rond', title: 'Annuler (Ctrl+Z)', onclick: () => restaurer(pile, refaire) }, '↶'), h('button', { class: 'lab-btn rond', title: 'Rétablir (Ctrl+Maj+Z)', onclick: () => restaurer(refaire, pile) }, '↷')],
    corps: h('div', { class: 'lab-main' }, palette, etage, volet),
    onKey: e => {
      const k = e.key.toLowerCase(), mod = e.metaKey || e.ctrlKey;
      if (mod && k === 'z') { e.preventDefault(); e.shiftKey ? restaurer(refaire, pile) : restaurer(pile, refaire); } else if (mod && k === 's') { e.preventDefault(); sauver(true); } else if (mod) return;
      else if (k === 'delete' || k === 'backspace') { e.preventDefault(); supprimerSel(); } else if (k === 'r') tourner(e.shiftKey ? -90 : 90); else if (k === 'd') dupliquer(); else if (k === 'f') et?.cadrer(dessus);
    },
    onClose: () => { ouvert = false; sauver(); et?.detruire(); o.fermer?.(); },
  });

  if (!c.code) { c.code = genererCode(c, p.nom, null); ed.valeur = c.code; }
  dessinerPalette(); dessinerVolet(); majLancer();
  requestAnimationFrame(() => setTimeout(() => {   // l'interface d'abord, la 3D juste après
    if (!ouvert) return;
    try {
      et = new Etabli(scene, {
        onChoix: x => { if (et.depart) annulerFil(); choisir(x); }, onVide: () => { if (et.depart) annulerFil(); else if (sel || brocheChoisie) choisir(null); }, onAnnule: annulerFil, onBroche: toucherBroche,
        onDebutDeplace: memoriser, onDeplace: () => changer(), onDepose: (t, s) => poser(t, s), onRendu: superposer,
        onSurvol: (b, x, y) => { bulle.hidden = !b; if (!b) return; const k = comp(b.c), q = pinDe(k, b.p); bulle.replaceChildren(h('b', { class: 'k-' + FAMILLE(q) }, q.lib), h('span', null, ROLE(q)), h('i', null, lireNom(k))); bulle.style.left = Math.min(x + 18, et.w - 190) + 'px'; bulle.style.top = Math.min(y + 18, et.h - 90) + 'px'; },
      });
      et.afficher(c, null); et.cadrer(false, false); et.rendre(); attente.remove(); conseil(); ov.dataset.pret = '1'; ov.etabli = et;
      setTimeout(() => vignettes(Object.keys(CATALOGUE), (t, u) => { const i = images[t]; if (i) { i.style.backgroundImage = `url(${u})`; i.classList.add('has-img'); } }, () => ouvert).catch(e => console.warn(e)), 300);
    } catch (e) { console.error(e); attente.textContent = 'La 3D n\'est pas disponible sur cet appareil : ' + e.message; }
  }, 30));
}
