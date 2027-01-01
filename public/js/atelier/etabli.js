/* Atelier circuits — l'établi en 3D : tapis quadrillé, composants posés, fils souples de broche à broche, caméra, sélection.
   Ne connaît ni l'interface ni l'enregistrement (lab.js) : il dessine un circuit { composants, fils } et dit ce qu'on touche.
   Plan : x du circuit = X ; y du circuit = −Y ; Z vers le haut ; 80 unités = 10 mm environ (un carreau du tapis). */
import * as THREE from '/vendor/three/three.module.js';
import { OrbitControls } from '/vendor/three/addons/OrbitControls.js';
import { CATALOGUE } from './composants.js';
import { pinPos, pinDe, sortie, boiteComp } from './circuits.js';
import { modele, liberer } from './modeles.js';

const CARREAU = 80, FICHE = 62;
/* couleurs enregistrées (choisies pour le plan sombre d'avant) → vraies couleurs de fils */
export const TEINTES = { '#3EF0E2': '#1a9fb0', '#FFD43B': '#f1c21b', '#3D8BFF': '#1f6fd6', '#3FD468': '#2e9e4f', '#C77DFF': '#8a48b8', '#FF7AB6': '#df6a9d', '#F2F4F7': '#ecebe6', '#F2994A': '#ee7a1c', '#E5484D': '#d3302b', '#4A4F55': '#1f1f22' };
export const teinte = c => TEINTES[c] || c || '#1a9fb0';

function rectTapis(w, h, r) { const s = new THREE.Shape(); s.moveTo(r, 0); s.lineTo(w - r, 0); s.absarc(w - r, r, r, -Math.PI / 2, 0); s.lineTo(w, h - r); s.absarc(w - r, h - r, r, 0, Math.PI / 2); s.lineTo(r, h); s.absarc(r, h - r, r, Math.PI / 2, Math.PI); s.lineTo(0, r); s.absarc(r, r, r, Math.PI, Math.PI * 1.5); return s; }

/* lumière d'ambiance : une petite pièce claire (fenêtre à gauche, plafonnier, murs crème) → reflets des métaux */
function ambiance(renderer) {
  const s = new THREE.Scene(), gen = new THREE.PMREMGenerator(renderer);
  const mur = (c, i) => new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.BackSide });
  s.add(new THREE.Mesh(new THREE.BoxGeometry(20, 20, 12), mur('#e9e0cf', .75)));
  const p = (w, h, x, y, z, i, c = '#fff') => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(i), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  p(9, 5, -9, 2, 3, 7, '#f4f8ff'); p(7, 7, 1, 1, 5.8, 5, '#fff6e6'); p(5, 3, 9, -4, 2, 2.4, '#ffe3ba'); p(12, 3, 0, -9.5, -1, .5, '#7a6a52');
  const t = gen.fromScene(s, .03).texture; gen.dispose();
  s.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
  return t;
}
function moteurRendu(w, h, dpr) {
  const r = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  r.setPixelRatio(dpr); r.setSize(w, h, false); r.setClearColor(0, 0);
  r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1;
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
  return r;
}
function eclairer(scene, renderer) {
  scene.environment = ambiance(renderer); scene.environmentIntensity = .62;
  const cle = new THREE.DirectionalLight('#fff4e2', 2.5); cle.castShadow = true; cle.shadow.mapSize.set(2048, 2048); cle.shadow.bias = -.0004; cle.shadow.normalBias = 1.5; cle.shadow.radius = 5;
  scene.add(cle, cle.target, new THREE.HemisphereLight('#ffffff', '#b8ab94', .55));
  return cle;
}
function orienter(cle, b) {   // l'ombre couvre juste la zone utile
  const cx = (b.x0 + b.x1) / 2, cy = -(b.y0 + b.y1) / 2, r = Math.hypot(b.x1 - b.x0, b.y1 - b.y0) / 2 + 120;
  cle.target.position.set(cx, cy, 0); cle.position.set(cx - r * .75, cy + r * .5, r * 1.5); cle.target.updateMatrixWorld();
  Object.assign(cle.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: r * 4 }); cle.shadow.camera.updateProjectionMatrix();
}
export function boite(comps) {
  if (!comps.length) return { x0: 0, y0: 0, x1: 900, y1: 560, z: 80 };
  const b = { x0: 1e9, y0: 1e9, x1: -1e9, y1: -1e9, z: 150 };
  for (const c of comps) { const q = boiteComp(c); b.x0 = Math.min(b.x0, q.x0); b.y0 = Math.min(b.y0, q.y0); b.x1 = Math.max(b.x1, q.x1); b.y1 = Math.max(b.y1, q.y1); }
  return b;
}

export class Etabli {
  /* o : { taille:[w,h] (image fixe), dpr, onChoix(sel), onSurvol(info|null, x, y), onBroche(cle), onFil(a, b), onDeplace(c), onDebutDeplace(), onDepose(type, pt), onVue(), onRendu() } */
  constructor(box, o = {}) {
    this.box = box; this.o = o; this.c = { composants: [], fils: [] }; this.objets = new Map(); this.fils = new Map(); this.sel = null; this.depart = null; this.salete = true; this.t0 = performance.now();
    const [w, h] = o.taille || [box.clientWidth || 800, box.clientHeight || 600];
    this.w = w; this.h = h;
    this.renderer = moteurRendu(w, h, o.dpr || Math.min(devicePixelRatio || 1, 2));
    this.scene = new THREE.Scene(); this.cle = eclairer(this.scene, this.renderer);
    this.camera = new THREE.PerspectiveCamera(30, w / h, 20, 30000); this.camera.up.set(0, 0, 1);
    this.plan = new THREE.Group(); this.gFils = new THREE.Group(); this.gComps = new THREE.Group(); this.gAides = new THREE.Group(); this.scene.add(this.plan, this.gFils, this.gComps, this.gAides);
    this.ray = new THREE.Raycaster();
    if (o.taille) return;
    const el = this.renderer.domElement; el.className = 'lab-gl'; box.append(el);
    this.evenements(el);
    this.controls = new OrbitControls(this.camera, el);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: .12, maxPolarAngle: 1.36, minDistance: 160, maxDistance: 9000, zoomToCursor: true, screenSpacePanning: false });
    this.controls.addEventListener('change', () => { this.salete = true; });
    this.controls.addEventListener('start', () => { this.vol = null; });
    this.controls.addEventListener('end', () => o.onVue?.());
    this.ro = new ResizeObserver(() => this.taille()); this.ro.observe(box);
    const boucle = () => {
      if (this.mort) return;
      this.raf = requestAnimationFrame(boucle);
      const t = (performance.now() - this.t0) / 1000, dt = Math.min(.05, t - (this.tp || 0)); this.tp = t;
      this.voler(dt); if (!this.vol) this.controls.update();
      if (this.anim) { this.anim(t, dt); this.salete = true; }
      if (this.salete) { this.salete = false; this.rendre(); }
    };
    this.raf = requestAnimationFrame(boucle);
  }
  rendre() { this.renderer.render(this.scene, this.camera); this.o.onRendu?.(); }
  taille() {
    const w = this.box.clientWidth, h = this.box.clientHeight; if (!w || !h || (w === this.w && h === this.h)) return;
    this.w = w; this.h = h; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); this.rendre();   // tout de suite : redimensionner vide l'image
  }

  /* ---------- tapis ---------- */
  tapis() {
    const b = boite(this.c.composants), m = 9 * CARREAU, bas = v => Math.floor(v / CARREAU) * CARREAU, hautv = v => Math.ceil(v / CARREAU) * CARREAU;
    let [x0, y0, x1, y1] = [bas(b.x0 - m), bas(b.y0 - m), hautv(b.x1 + m), hautv(b.y1 + m)];
    const mw = 30 * CARREAU, mh = Math.max(22 * CARREAU, bas((x1 - x0) * Math.min(2.2, 1.25 * this.h / this.w)));   // le tapis remplit la vue, écran haut compris
    if (x1 - x0 < mw) { x0 = bas((x0 + x1 - mw) / 2); x1 = x0 + mw; } if (y1 - y0 < mh) { y0 = bas((y0 + y1 - mh) / 2); y1 = y0 + mh; }
    const q = this.zone;
    if (q && x0 >= q.x0 - 1 && y0 >= q.y0 - 1 && x1 <= q.x1 + 1 && y1 <= q.y1 + 1 && (q.x1 - q.x0) <= (x1 - x0) * 1.6) return;   // le tapis actuel suffit : il ne bouge pas à chaque geste
    this.zone = { x0, y0, x1, y1 };
    for (const o of [...this.plan.children]) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); this.plan.remove(o); }
    const w = x1 - x0, h = y1 - y0, k = Math.min(1, 4096 / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d'); g.scale(k, k); g.fillStyle = '#64798a'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) { g.fillStyle = `rgba(${i % 2 ? '255,255,255' : '12,22,32'},${Math.random() * .05})`; g.fillRect(Math.random() * w, Math.random() * h, 3, 3); }
    const nx = Math.round(w / CARREAU), ny = Math.round(h / CARREAU);
    for (const [n, v] of [[nx, 0], [ny, 1]]) for (let i = 1; i < n; i++) { const gros = i % 5 === 0; g.fillStyle = `rgba(236,243,247,${gros ? .4 : .17})`; const e = gros ? 2.6 : 1.5; v ? g.fillRect(0, i * CARREAU - e / 2, w, e) : g.fillRect(i * CARREAU - e / 2, 0, e, h); }
    g.fillStyle = 'rgba(236,243,247,.6)'; g.font = '600 20px ui-monospace, Consolas, monospace'; g.fillText('TAPIS ANTISTATIQUE · 1 CARREAU = 10 MM', 26, 34);
    g.font = '600 16px ui-monospace, Consolas, monospace'; for (let i = 5; i < nx; i += 5) g.fillText(String(i), i * CARREAU + 6, h - 12);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const geo = new THREE.ShapeGeometry(rectTapis(w, h, 34), 8), p = geo.attributes.position, uv = geo.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w, p.getY(i) / h);
    const f = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: t, roughness: .95 })); f.position.set(x0, -y1, 0); f.receiveShadow = true;
    const tr = new THREE.Mesh(new THREE.ExtrudeGeometry(rectTapis(w, h, 34), { depth: 14, bevelEnabled: false }), new THREE.MeshStandardMaterial({ color: '#46586a', roughness: .95 })); tr.position.set(x0, -y1, -14.6);
    const om = document.createElement('canvas'); om.width = om.height = 128; const og = om.getContext('2d'); og.filter = 'blur(9px)'; og.fillStyle = 'rgba(70,48,18,.5)'; og.fillRect(22, 22, 84, 84);   // ombre portée du tapis sur la table
    const ot = new THREE.Mesh(new THREE.PlaneGeometry(w * 128 / 84, h * 128 / 84), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(om), transparent: true, depthWrite: false })); ot.position.set((x0 + x1) / 2 + 14, -(y0 + y1) / 2 - 22, -16);
    this.plan.add(ot, tr, f);
  }

  /* ---------- circuit → objets ---------- */
  afficher(c, sel = this.sel) {
    this.c = c; this.sel = sel; this.tapis(); orienter(this.cle, this.zone);
    const vus = new Set();
    for (const k of c.composants) {
      vus.add(k.id); const sig = k.type + JSON.stringify(k.props || {}); let ob = this.objets.get(k.id);
      if (ob && ob.sig !== sig) { this.gComps.remove(ob.groupe); liberer(ob.groupe); ob = null; }
      if (!ob) { ob = Object.assign(modele(k.type, k.props), { sig }); ob.groupe.userData.id = k.id; this.gComps.add(ob.groupe); this.objets.set(k.id, ob); }
      const d = CATALOGUE[k.type]; ob.groupe.position.set(k.x + d.w / 2, -(k.y + d.h / 2), 0); ob.groupe.rotation.z = -(k.rot || 0) * Math.PI / 180;
      this.etiquette(k, ob);
    }
    for (const [id, ob] of this.objets) if (!vus.has(id)) { this.gComps.remove(ob.groupe); liberer(ob.groupe); if (ob.nom) this.oterNom(ob); this.objets.delete(id); }
    this.tracerFils(); this.aides(); this.salete = true;
  }
  /* nom du composant, imprimé en blanc sur le tapis */
  etiquette(k, ob) {
    const nom = CATALOGUE[k.type].carte ? CATALOGUE[k.type].nom : k.nom, q = boiteComp(k), cote = ['moteur', 'pompe'].includes(k.type) && !(k.rot || 0), rails = k.type === 'rails';   // moteurs : nom à droite (ils sont souvent empilés)
    if (ob.nomTxt !== nom) {
      if (ob.nom) this.oterNom(ob);
      const c = document.createElement('canvas'), g = c.getContext('2d'), f = '600 44px system-ui, sans-serif'; g.font = f; const w = Math.ceil(g.measureText(nom).width) + 16; c.width = w; c.height = 60; g.font = f; g.textBaseline = 'middle'; g.fillStyle = 'rgba(244,248,250,.9)'; g.fillText(nom, 8, 31);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
      ob.nom = new THREE.Mesh(new THREE.PlaneGeometry(w * .46, 27.6), new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false })); ob.nomTxt = nom; ob.nomL = w * .46; this.gComps.add(ob.nom);
    }
    ob.nom.visible = !rails; cote ? ob.nom.position.set(q.x1 + 34 + ob.nomL / 2, -(q.y0 + q.y1) / 2, .8) : ob.nom.position.set((q.x0 + q.x1) / 2, -(q.y1 + 36), .8);
  }
  oterNom(ob) { this.gComps.remove(ob.nom); ob.nom.geometry.dispose(); ob.nom.material.map.dispose(); ob.nom.material.dispose(); ob.nom = null; }
  /* point haut de la broche (monde) */
  point(id, pid) { const k = this.c.composants.find(x => x.id === id), p = k && pinDe(k, pid), ob = this.objets.get(id); if (!p || !ob) return null; const q = pinPos(k, p); return new THREE.Vector3(q.x, -q.y, ob.zp[pid] ?? 40); }

  tracerFils() {
    const vus = new Set(), charge = {};
    this.c.fils.forEach((f, i) => {
      const a = this.point(f.a.c, f.a.p), b = this.point(f.b.c, f.b.p); if (!a || !b) return; vus.add(f.id);
      // plusieurs fiches sur la même broche : empilées
      const na = charge[f.a.c + f.a.p] = (charge[f.a.c + f.a.p] || 0) + 1, nb = charge[f.b.c + f.b.p] = (charge[f.b.c + f.b.p] || 0) + 1; a.z += (na - 1) * 26; b.z += (nb - 1) * 26;
      const sig = [...a.toArray(), ...b.toArray(), f.couleur].join(); let ob = this.fils.get(f.id);
      if (ob?.sig === sig) return;
      if (ob) this.oterFil(ob);
      const so = (x, y) => { const k = this.c.composants.find(z => z.id === x), s = sortie(k, pinDe(k, y)); return new THREE.Vector3(s.x, -s.y, 0); };
      const A = a.clone().setZ(a.z + FICHE), B = b.clone().setZ(b.z + FICHE), d = A.distanceTo(B), l = 46 + Math.min(200, d * .3) + (i % 5) * 9;
      const ec = Math.min(70, d * .14), lat = new THREE.Vector3(B.y - A.y, A.x - B.x, 0).normalize().multiplyScalar(((i % 5) - 2) * Math.min(12, d * .03));
      const courbe = new THREE.CubicBezierCurve3(A, A.clone().addScaledVector(so(f.a.c, f.a.p), ec).add(lat).setZ(A.z + l), B.clone().addScaledVector(so(f.b.c, f.b.p), ec).add(lat).setZ(B.z + l), B);
      const g = new THREE.Group(), mat = new THREE.MeshPhysicalMaterial({ color: teinte(f.couleur), roughness: .42, clearcoat: .3 }), fiche = new THREE.MeshStandardMaterial({ color: '#17181a', roughness: .55 });
      const tube = new THREE.Mesh(new THREE.TubeGeometry(courbe, Math.max(20, Math.min(56, Math.round(d / 16))), 5.2, 9), mat); tube.castShadow = tube.receiveShadow = true; g.add(tube);
      for (const p of [a, b]) { const m = new THREE.Mesh(GEO_FICHE, fiche); m.position.set(p.x, p.y, p.z + FICHE / 2); m.castShadow = true; const col = new THREE.Mesh(GEO_COL, mat); col.position.set(p.x, p.y, p.z + FICHE + 2); g.add(m, col); }
      g.userData.fil = f.id; this.gFils.add(g); this.fils.set(f.id, { sig, g, tube, mat, fiche });
    });
    for (const [id, ob] of this.fils) if (!vus.has(id)) { this.oterFil(ob); this.fils.delete(id); }
    for (const [id, ob] of this.fils) { const on = this.sel?.f === id; ob.mat.emissive.set(on ? '#d9572a' : '#000'); ob.mat.emissiveIntensity = on ? .55 : 0; }
  }
  oterFil(ob) { this.gFils.remove(ob.g); ob.tube.geometry.dispose(); ob.mat.dispose(); ob.fiche.dispose(); }
  /* cadre orange du composant choisi */
  aides() {
    for (const o of [...this.gAides.children]) { o.geometry.dispose(); o.material.dispose(); this.gAides.remove(o); }
    const k = this.sel?.c && this.c.composants.find(x => x.id === this.sel.c); if (!k) return;
    const q = boiteComp(k), m = 26, w = q.x1 - q.x0 + 2 * m, h = q.y1 - q.y0 + 2 * m, s = rectTapis(w, h, 16), tr = new THREE.Path(); const e = 4.5;
    tr.moveTo(e, 16); tr.lineTo(e, h - 16); tr.quadraticCurveTo(e, h - e, 16, h - e); tr.lineTo(w - 16, h - e); tr.quadraticCurveTo(w - e, h - e, w - e, h - 16); tr.lineTo(w - e, 16); tr.quadraticCurveTo(w - e, e, w - 16, e); tr.lineTo(16, e); tr.quadraticCurveTo(e, e, e, 16); s.holes.push(tr);
    const o = new THREE.Mesh(new THREE.ShapeGeometry(s, 6), new THREE.MeshBasicMaterial({ color: '#e8622c', toneMapped: false, transparent: true, opacity: .95 })); o.position.set(q.x0 - m, -(q.y1 + m), 1.4); this.gAides.add(o);
  }

  /* ---------- caméra ---------- */
  viser(dessus = false) {
    const b = boite(this.c.composants), cible = new THREE.Vector3((b.x0 + b.x1) / 2, -(b.y0 + b.y1) / 2, 20), dir = dessus ? new THREE.Vector3(0, -.001, 1) : new THREE.Vector3(0, -.8, 1);
    dir.normalize(); const cam = this.camera.clone(), coins = []; for (const x of [b.x0 - 50, b.x1 + 50]) for (const y of [b.y0 - 50, b.y1 + 60]) for (const z of [0, b.z]) coins.push(new THREE.Vector3(x, -y, z));
    let bas = 200, ht = 12000;
    for (let i = 0; i < 24; i++) {
      const d = (bas + ht) / 2; cam.position.copy(cible).addScaledVector(dir, d); cam.lookAt(cible); cam.updateMatrixWorld();
      let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const p of coins) { const q = p.clone().project(cam); x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
      (Math.max(x1 - x0, 0) < 1.88 && y1 - y0 < 1.78 && d > 300) ? ht = d : bas = d;
      if (i === 23) cible.y += (y0 + y1) / 2 * Math.tan(this.camera.fov * Math.PI / 360) * d * .95;
    }
    return { cible, pos: cible.clone().addScaledVector(dir, ht) };
  }
  cadrer(dessus = false, doux = true) {
    const v = this.viser(dessus);
    if (doux && this.controls) this.vol = { v, t: 0, p0: this.camera.position.clone(), c0: this.controls.target.clone() }; else this.poser(v);
  }
  poser(v) { this.camera.position.copy(v.pos); if (this.controls) { this.controls.target.copy(v.cible); this.controls.update(); } else this.camera.lookAt(v.cible); this.camera.updateMatrixWorld(); this.salete = true; }
  voler(dt) {
    const a = this.vol; if (!a) return; a.t = Math.min(1, a.t + dt * 1.9); const e = 1 - (1 - a.t) ** 3;
    this.camera.position.lerpVectors(a.p0, a.v.pos, e); this.controls.target.lerpVectors(a.c0, a.v.cible, e); this.camera.lookAt(this.controls.target); this.salete = true;
    if (a.t >= 1) { this.vol = null; this.controls.update(); this.o.onVue?.(); }
  }
  get vue3() { return { p: this.camera.position.toArray().map(Math.round), c: this.controls.target.toArray().map(Math.round) }; }
  set vue3(v) { this.poser({ pos: new THREE.Vector3(...v.p), cible: new THREE.Vector3(...v.c) }); }
  zoomer(f) { const c = this.controls.target, d = this.camera.position.clone().sub(c).multiplyScalar(f); if (d.length() > 160 && d.length() < 9000) this.camera.position.copy(c).add(d); this.controls.update(); this.salete = true; this.o.onVue?.(); }

  /* ---------- repérage à l'écran ---------- */
  ecran(v) { const q = v.clone().project(this.camera); return { x: (q.x + 1) / 2 * this.w, y: (1 - q.y) / 2 * this.h, devant: q.z < 1 }; }
  rayon(e) { const r = this.renderer.domElement.getBoundingClientRect(); this.ray.setFromCamera(new THREE.Vector2((e.clientX - r.left) / r.width * 2 - 1, 1 - (e.clientY - r.top) / r.height * 2), this.camera); return this.ray; }
  sol(e) { const p = new THREE.Vector3(); return this.rayon(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), p) ? { x: p.x, y: -p.y } : null; }
  broche(e) {   // la broche la plus proche du pointeur (tolérance plus large au doigt)
    const r = this.renderer.domElement.getBoundingClientRect(), mx = e.clientX - r.left, my = e.clientY - r.top; let best = null, bd = e.pointerType === 'touch' ? 24 : 13;
    for (const k of this.c.composants) for (const p of CATALOGUE[k.type].pins) {
      if (p.k === 'nc') continue; const v = this.point(k.id, p.id); if (!v) continue; v.z += 18; const q = this.ecran(v); if (!q.devant) continue; const d = Math.hypot(q.x - mx, q.y - my); if (d < bd) { bd = d; best = { c: k.id, p: p.id }; }
    }
    return best;
  }
  objet(e) {
    const ray = this.rayon(e), l = ray.intersectObjects([...this.gComps.children.filter(o => o.isGroup), ...this.gFils.children], true).filter(x => !x.object.userData.fantome)[0]; if (!l) return null;
    let o = l.object; while (o && !o.userData.id && !o.userData.fil) o = o.parent; return o ? (o.userData.id ? { c: o.userData.id } : { f: o.userData.fil }) : null;
  }

  /* ---------- gestes ----------
     broche : clic puis clic (ou glisser jusqu'à l'autre) ; composant : glisser ; vide : tourner la vue (OrbitControls) */
  evenements(el) {
    let g = null; const stop = () => { this.controls.enabled = false; };
    el.addEventListener('pointerdown', e => {   // posé avant OrbitControls : il reçoit « enabled » déjà réglé
      if (g || e.button) return; this.controls.enabled = true;
      const b = this.broche(e);
      if (b) { stop(); el.setPointerCapture(e.pointerId); g = { t: 'broche', b, x: e.clientX, y: e.clientY }; return; }
      const ob = this.objet(e);
      if (ob?.c) { const s = this.sol(e), k = this.c.composants.find(x => x.id === ob.c); stop(); el.setPointerCapture(e.pointerId); this.o.onChoix?.(ob); g = { t: 'comp', k, dx: s.x - k.x, dy: s.y - k.y, x: e.clientX, y: e.clientY }; return; }
      if (ob?.f) { this.o.onChoix?.(ob); g = { t: 'fil' }; return; }
      g = { t: 'vide', x: e.clientX, y: e.clientY };
    }, true);
    el.addEventListener('pointermove', e => {
      const bouge = g && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 6;
      if (g?.t === 'broche' && bouge && !g.tire) { g.tire = true; if (!this.depart) this.o.onBroche?.(g.b); }
      if (g?.t === 'comp' && (bouge || g.vrai)) {
        const s = this.sol(e); if (!s) return; if (!g.vrai) { g.vrai = true; this.o.onDebutDeplace?.(); }
        const x = Math.round((s.x - g.dx) / 10) * 10, y = Math.round((s.y - g.dy) / 10) * 10; if (x !== g.k.x || y !== g.k.y) { g.k.x = x; g.k.y = y; this.afficher(this.c); }
        return;
      }
      if (g?.t === 'vide') return;
      const b = this.broche(e), r = el.getBoundingClientRect(); this.survol = b; this.apercuFil(e, b);
      el.style.cursor = b ? 'pointer' : this.objet(e)?.c ? 'grab' : ''; this.o.onSurvol?.(b, e.clientX - r.left, e.clientY - r.top); this.salete = true;
    });
    const fin = e => {
      const a = g; g = null; this.controls.enabled = true; if (!a) return;
      if (e.type === 'pointercancel') { if (a.vrai) this.o.onDeplace?.(a.k); return; }
      if (a.t === 'broche') { if (a.tire) { const b = this.broche(e); if (b && this.depart && (b.c !== this.depart.c || b.p !== this.depart.p)) this.o.onBroche?.(b); else this.o.onAnnule?.(); } else this.o.onBroche?.(a.b); }
      else if (a.t === 'comp') { if (a.vrai) this.o.onDeplace?.(a.k); }
      else if (a.t === 'vide' && Math.hypot(e.clientX - a.x, e.clientY - a.y) < 6) this.o.onVide?.();
    };
    el.addEventListener('pointerup', fin); el.addEventListener('pointercancel', fin);
    el.addEventListener('pointerleave', () => { if (g) return; this.survol = null; this.o.onSurvol?.(null); this.salete = true; });
    el.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('text/x-atelier')) e.preventDefault(); });
    el.addEventListener('drop', e => { const t = e.dataTransfer.getData('text/x-atelier'); if (!t) return; e.preventDefault(); const s = this.sol(e); if (s) this.o.onDepose?.(t, s); });
  }
  /* fil en cours de pose : suit le pointeur */
  apercuFil(e, b) {
    if (this.tmp) { this.scene.remove(this.tmp); this.tmp.geometry.dispose(); this.tmp.material.dispose(); this.tmp = null; }
    if (!this.depart || !e) return; const a = this.point(this.depart.c, this.depart.p); if (!a) return;
    let z = b && !(b.c === this.depart.c && b.p === this.depart.p) ? this.point(b.c, b.p) : null; if (!z) { const s = this.sol(e); if (!s) return; z = new THREE.Vector3(s.x, -s.y, 40); }
    const h = 60 + Math.min(180, a.distanceTo(z) * .3);
    this.tmp = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CubicBezierCurve3(a, a.clone().setZ(a.z + h), z.clone().setZ(z.z + h), z), 30, 5, 8), new THREE.MeshBasicMaterial({ color: '#e8622c', transparent: true, opacity: .75, toneMapped: false })); this.scene.add(this.tmp);
  }

  /* ---------- essai sous tension : états → mouvements et lumières ---------- */
  animer(etats, dt) {
    for (const [id, ob] of this.objets) {
      const e = etats?.[id] || {}, D = ob.dyn;
      for (const [n, v] of Object.entries(D.voyants || {})) { const i = Math.max(0, Math.min(1, e.v?.[n] ?? (n[0] === 'p' && e.v?.p) ?? 0)) || 0; v.m.material.emissiveIntensity = i * 2.6; v.halo.material.opacity = i * .75; }
      if (D.rotor && e.vitesse) D.rotor.rotation[D.axe] += e.vitesse * dt * 11;
      if (D.palonnier) D.palonnier.rotation.z = e.angle != null ? (90 - e.angle) * Math.PI / 180 : 0;
      if (D.bouton) D.bouton.rotation.z = e.tour != null ? (.5 - e.tour) * 4.7 : 0;
      if (D.touche) D.touche.position.z = e.appui ? 30 : 36;
      if (D.ecran) D.ecran.material.color.set(e.ecran ? '#ffffff' : '#222222');
    }
    this.salete = true;
  }

  image(type = 'image/webp', q = .9) { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL(type, q); }
  detruire() {
    this.mort = true; cancelAnimationFrame(this.raf); this.ro?.disconnect(); this.controls?.dispose();
    for (const ob of this.objets.values()) { liberer(ob.groupe); if (ob.nom) this.oterNom(ob); } for (const ob of this.fils.values()) this.oterFil(ob);
    for (const o of this.plan.children) { o.geometry.dispose(); o.material.map?.dispose(); o.material.dispose(); }
    this.scene.environment?.dispose(); this.renderer.dispose(); this.renderer.forceContextLoss(); this.renderer.domElement.remove();
  }
}
const GEO_FICHE = new THREE.BoxGeometry(17, 17, FICHE), GEO_COL = new THREE.CylinderGeometry(5.2, 6.5, 8, 10).rotateX(Math.PI / 2);

/* image fixe du circuit (carte de la page projet) */
export function photoCircuit(circuit, w, h) {
  const e = new Etabli(null, { taille: [w, h], dpr: Math.min(2, devicePixelRatio || 1) });
  try { e.afficher({ composants: circuit.composants.filter(c => CATALOGUE[c.type]), fils: circuit.fils || [] }); e.cadrer(false, false); return e.image(); } finally { e.detruire(); }
}
/* vignettes de la palette : un seul moteur, une image par type, gardées en mémoire */
const VIGNETTES = new Map();
export async function vignettes(types, pose, encore = () => true) {
  const manque = types.filter(t => !VIGNETTES.has(t)); for (const t of types) if (VIGNETTES.has(t)) pose(t, VIGNETTES.get(t)); if (!manque.length) return;
  const r = moteurRendu(116, 84, 2), s = new THREE.Scene(), cle = eclairer(s, r), cam = new THREE.PerspectiveCamera(24, 116 / 84, 10, 9000); cam.up.set(0, 0, 1);
  try {
    for (const t of manque) {
      await new Promise(ok => setTimeout(ok, 16)); if (!encore()) break;
      const m = modele(t), d = CATALOGUE[t], rails = t === 'rails'; s.add(m.groupe); if (rails) m.groupe.position.x = d.w / 2 - 120;
      const b = rails ? new THREE.Box3(new THREE.Vector3(-120, -50, 0), new THREE.Vector3(120, 50, 50)) : new THREE.Box3().setFromObject(m.groupe), c = b.getCenter(new THREE.Vector3()), R = b.getSize(new THREE.Vector3()).length() / 2;
      m.groupe.traverse(o => { if (o.isSprite) o.visible = false; });
      cam.position.copy(c).add(new THREE.Vector3(-.55, -.95, 1.05).normalize().multiplyScalar(R / Math.sin(12 * Math.PI / 180) * .98)); cam.lookAt(c); orienter(cle, { x0: -R, x1: R, y0: -R, y1: R }); r.render(s, cam);
      const u = r.domElement.toDataURL('image/webp', .9); VIGNETTES.set(t, u); pose(t, u); s.remove(m.groupe); liberer(m.groupe);
    }
  } finally { s.environment?.dispose(); r.dispose(); r.forceContextLoss(); }
}
