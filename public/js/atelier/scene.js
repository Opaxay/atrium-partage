/* Atelier — moteur 3D (three.js, copié en local dans /vendor : rien ne sort de la machine).
   Monde en Z vers le haut, en millimètres, plateau de l'imprimante centré sur l'origine (comme un trancheur).
   Une seule classe sert l'aperçu du projet et le mode CAO détaillé : coupes, mesures, éclaté, cotes, arêtes, vues. */
import * as THREE from '/vendor/three/three.module.js';
import { OrbitControls } from '/vendor/three/addons/OrbitControls.js';
import { STLLoader } from '/vendor/three/addons/STLLoader.js';
import { ThreeMFLoader } from '/vendor/three/addons/3MFLoader.js';
import { OBJLoader } from '/vendor/three/addons/OBJLoader.js';
import { GLTFLoader } from '/vendor/three/addons/GLTFLoader.js';
import { CSS2DRenderer, CSS2DObject } from '/vendor/three/addons/CSS2DRenderer.js';
import { mergeGeometries } from '/vendor/three/addons/utils/BufferGeometryUtils.js';

export { THREE };
THREE.Object3D.DEFAULT_UP.set(0, 0, 1);

/* couleurs de l'atelier : turquoise des pièces imprimées, cyan du ruban LED, anthracite, noyer */
export const PALETTE = ['#2FD3C6', '#D9DCE0', '#3A3D42', '#9A6A45', '#F2994A', '#8C7BF0', '#E8E8E8', '#4FA3FF'];
const CYAN = 0x3EF0E2, NOIR = 0x0B0C0E;
const nf = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const mm = v => nf.format(v) + ' mm';

/* ---------- plateau texturé (PEI bronze grainé, graduations tous les 10 mm) ---------- */
function texturePlateau(w, d, nom) {
  const px = 4, c = document.createElement('canvas');
  c.width = Math.round(w * px); c.height = Math.round(d * px);
  const g = c.getContext('2d');
  g.fillStyle = '#2C2722'; g.fillRect(0, 0, c.width, c.height);
  const img = g.getImageData(0, 0, c.width, c.height), a = img.data;   // grain
  for (let i = 0; i < a.length; i += 4) { const n = (Math.random() - .5) * 22; a[i] += n; a[i + 1] += n * .9; a[i + 2] += n * .75; }
  g.putImageData(img, 0, 0);
  g.strokeStyle = 'rgba(255,236,210,.07)'; g.lineWidth = 1;
  for (let x = 0; x <= w; x += 10) { g.beginPath(); g.moveTo(x * px, 0); g.lineTo(x * px, c.height); g.stroke(); }
  for (let y = 0; y <= d; y += 10) { g.beginPath(); g.moveTo(0, y * px); g.lineTo(c.width, y * px); g.stroke(); }
  g.strokeStyle = 'rgba(255,236,210,.16)';
  for (let x = 0; x <= w; x += 50) { g.beginPath(); g.moveTo(x * px, 0); g.lineTo(x * px, c.height); g.stroke(); }
  for (let y = 0; y <= d; y += 50) { g.beginPath(); g.moveTo(0, y * px); g.lineTo(c.width, y * px); g.stroke(); }
  g.fillStyle = 'rgba(255,236,210,.13)'; g.font = `600 ${7 * px}px system-ui, sans-serif`; g.textAlign = 'center';
  g.fillText(nom || '', c.width / 2, c.height - 9 * px);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/* volume d'une géométrie fermée (somme des tétraèdres signés), en mm³ */
function volumeGeo(geo, m) {
  const p = geo.attributes.position, idx = geo.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  const n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(p, i0).applyMatrix4(m); b.fromBufferAttribute(p, i1).applyMatrix4(m); c.fromBufferAttribute(p, i2).applyMatrix4(m);
    v += a.dot(b.cross(c)) / 6;
  }
  return Math.abs(v);
}

export class Atelier3D {
  /* opts : { imprimante: {nom, court, volume:[x,y,z]}, cao: bool, onSelect(info|null), onMesure(liste), onChange() } */
  constructor(box, opts = {}) {
    this.box = box; this.opts = opts;
    this.imprimante = opts.imprimante || { volume: [256, 256, 256], court: '' };
    this.cao = !!opts.cao;
    this.dirty = true;
    this.pieces = [];          // meshes du modèle (une par pièce)
    this.mesures = [];         // { a, b, obj }
    this.mode = 'orbite';      // orbite | mesure
    this.eclate = 0;
    this.coupe = { actif: false, axe: 'x', pos: 0.5, inverse: false };
    this.plan = new THREE.Plane(new THREE.Vector3(-1, 0, 0), 0);
    this.aretes = this.cao;
    this.cotes = false;

    const r = this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: false });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.05;
    r.localClippingEnabled = true;
    r.domElement.className = 'atl-gl';
    box.append(r.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'atl-labels';
    box.append(this.labels.domElement);

    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x15171A);
    s.fog = new THREE.Fog(0x15171A, 900, 2600);
    s.add(new THREE.HemisphereLight(0xDDE6EE, 0x202326, 1.1));
    const key = new THREE.DirectionalLight(0xFFFFFF, 2.1); key.position.set(-300, -420, 600); s.add(key);
    const fill = new THREE.DirectionalLight(0xBFD4E6, .6); fill.position.set(400, 200, 300); s.add(fill);
    const led = new THREE.DirectionalLight(CYAN, 1.25); led.position.set(0, 600, -80); s.add(led);   // ruban LED derrière le panneau

    this.persp = new THREE.PerspectiveCamera(38, 1, 0.5, 8000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -8000, 8000);
    this.camera = this.persp;
    this.persp.position.set(320, -420, 300);
    this.controls = this.creerControles();

    this.modele = new THREE.Group(); s.add(this.modele);
    this.aides = new THREE.Group(); s.add(this.aides);
    this.plateau();

    this.ray = new THREE.Raycaster();
    this.evenements();
    this.ro = new ResizeObserver(() => this.taille()); this.ro.observe(box);
    this.taille();
    const boucle = () => {
      if (!this.box.isConnected) return this.liberer();
      this.raf = requestAnimationFrame(boucle);
      this.controls.update();
      if (this.dirty) { this.dirty = false; this.renderer.render(this.scene, this.camera); this.labels.render(this.scene, this.camera); }
    };
    this.raf = requestAnimationFrame(boucle);
  }

  creerControles() {
    this.controls?.dispose();
    const c = new OrbitControls(this.camera, this.renderer.domElement);
    c.enableDamping = true; c.dampingFactor = .12; c.screenSpacePanning = true; c.zoomToCursor = true;
    c.addEventListener('change', () => { this.dirty = true; });
    return c;
  }

  plateau() {
    const [w, d, hgt] = this.imprimante.volume;
    this.aides.clear();
    const plaque = new THREE.Mesh(new THREE.BoxGeometry(w, d, 3),
      [0, 0, 0, 0, 1, 0].map(i => i ? new THREE.MeshStandardMaterial({ map: texturePlateau(w, d, (this.imprimante.nom || '').toUpperCase()), roughness: .85, metalness: .15 })
        : new THREE.MeshStandardMaterial({ color: 0x1D1E21, roughness: .6, metalness: .4 })));
    plaque.position.z = -1.55; plaque.name = 'plateau';
    this.aides.add(plaque);
    // volume d'impression : arêtes cyan, très discrètes
    const vol = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(w, d, hgt)),
      new THREE.LineBasicMaterial({ color: CYAN, transparent: true, opacity: .22 }));
    vol.position.z = hgt / 2; vol.name = 'volume';
    this.aides.add(vol);
    // sol de l'atelier : grille large
    const grille = new THREE.GridHelper(1600, 32, 0x2A2D31, 0x1F2124);
    grille.rotation.x = Math.PI / 2; grille.position.z = -3.2;
    this.aides.add(grille);
    // repère X/Y/Z dans le coin avant gauche
    const o = new THREE.Vector3(-w / 2 - 12, -d / 2 - 12, 0);
    [[1, 0, 0, 0xFF5A5F], [0, 1, 0, 0x4CD97B], [0, 0, 1, 0x4FA3FF]].forEach(([x, y, z, c]) => {
      this.aides.add(new THREE.ArrowHelper(new THREE.Vector3(x, y, z), o, 24, c, 6, 4));
    });
    this.dirty = true;
  }

  setImprimante(imp) { this.imprimante = imp; this.plateau(); }
  voirPlateau(v) { this.aides.visible = v; this.dirty = true; }

  taille() {
    const w = this.box.clientWidth || 1, h = this.box.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.renderer.domElement.style.width = w + 'px'; this.renderer.domElement.style.height = h + 'px';
    this.labels.setSize(w, h);
    this.persp.aspect = w / h; this.persp.updateProjectionMatrix();
    this.cadrerOrtho();
    this.dirty = true;
  }
  cadrerOrtho() {
    const w = this.box.clientWidth || 1, h = this.box.clientHeight || 1, r = this.rayonVue || 200;
    const k = w / h;
    Object.assign(this.ortho, { left: -r * k, right: r * k, top: r, bottom: -r });
    this.ortho.updateProjectionMatrix();
  }

  /* ---------- chargement ---------- */
  materiau(couleur) {
    return new THREE.MeshStandardMaterial({ color: new THREE.Color(couleur), roughness: .55, metalness: .08,
      clippingPlanes: this.coupe.actif ? [this.plan] : [], side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  }

  /* fichiers : [{ url, type: stl|3mf|obj|glb, nom, couleur, rx }] ; remplace tout le modèle */
  async charger(fichiers) {
    this.vider();
    let i = 0;
    for (const f of fichiers) {
      const buf = await (await fetch(f.url, { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error(`${f.nom} : erreur ${r.status}`); return r; })).arrayBuffer();
      const g = await this.analyser(buf, f.type);
      const couleurDef = PALETTE[i % PALETTE.length];
      const groupe = new THREE.Group(); groupe.name = f.nom; groupe.add(g);
      if (f.rx) groupe.rotation.x = f.rx * Math.PI / 180;
      groupe.updateMatrixWorld(true);
      if (f.type === 'glb') this.fusionnerPieces(groupe, g);
      groupe.traverse(o => {
        if (!o.isMesh) return;
        const garder = f.type === 'glb' && !f.couleur && o.material?.color;   // couleurs de la CAO conservées
        const c = f.couleur || (garder ? '#' + o.material.color.getHexString() : couleurDef);
        o.material = this.materiau(c);
        o.userData.fichier = f.nom;
        o.userData.nom = (o.name && !/^mesh_?\d*$/i.test(o.name) ? o.name : '') || (f.type === 'glb' ? o.parent?.name : '') || f.nom;
        o.geometry.computeVertexNormals?.();
        this.pieces.push(o);
      });
      this.modele.add(groupe);
      i++;
    }
    this.poser();
    this.majAretes();
    this.cadrer();
    this.opts.onChange?.();
  }

  /* GLB de la CAO (build123d / STEP converti) : un nœud « assemblage » dont chaque enfant est une pièce, découpée face par face.
     On refond chaque pièce en un seul maillage (repère du fichier) : une pièce = un objet pour l'éclaté, la sélection, le volume. */
  fusionnerPieces(groupe, g) {
    const asm = g.getObjectByName('assemblage');
    if (!asm || !asm.children.length) return;
    const inv = new THREE.Matrix4().copy(groupe.matrixWorld).invert();
    const nouvelles = [];
    for (const part of asm.children) {
      const geos = []; let couleur = null;
      part.traverse(o => {
        if (!o.isMesh) return;
        let geo = o.geometry.clone();
        for (const k of Object.keys(geo.attributes)) if (k !== 'position' && k !== 'normal') geo.deleteAttribute(k);
        if (geo.index) geo = geo.toNonIndexed();
        if (!geo.attributes.normal) geo.computeVertexNormals();
        geo.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, o.matrixWorld));
        geos.push(geo);
        couleur ||= o.material?.color?.clone();
      });
      if (!geos.length) continue;
      const fusion = geos.length > 1 ? mergeGeometries(geos, false) : geos[0];
      if (!fusion) continue;
      const m = new THREE.Mesh(fusion, new THREE.MeshStandardMaterial({ color: couleur || new THREE.Color(PALETTE[0]) }));
      m.name = part.name || 'pièce';
      nouvelles.push(m);
    }
    if (!nouvelles.length) return;
    groupe.remove(g);
    g.traverse(o => { if (o.isMesh) { o.geometry.dispose(); [].concat(o.material).forEach(x => x?.dispose()); } });
    groupe.add(...nouvelles);
  }

  async analyser(buf, type) {
    if (type === 'stl') { const geo = new STLLoader().parse(buf); return new THREE.Mesh(geo); }
    if (type === '3mf') return new ThreeMFLoader().parse(buf);
    if (type === 'obj') return new OBJLoader().parse(new TextDecoder().decode(buf));
    if (type === 'glb') {
      const gltf = await new Promise((ok, ko) => new GLTFLoader().parse(buf, '', ok, ko));
      const g = new THREE.Group(); g.add(gltf.scene);
      g.rotation.x = Math.PI / 2; g.scale.setScalar(1000);   // glTF : Y en haut, en mètres → Z en haut, en mm
      return g;
    }
    throw new Error('format non pris en charge : ' + type);
  }

  /* pose l'ensemble au centre du plateau, base à Z = 0 (positions relatives des fichiers conservées) */
  poser() {
    this.modele.position.set(0, 0, 0); this.modele.updateMatrixWorld(true);
    const b = new THREE.Box3().setFromObject(this.modele);
    if (b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3());
    this.modele.position.set(-c.x, -c.y, -b.min.z);
    this.modele.updateMatrixWorld(true);
    // centres gardés dans le repère du modèle : l'éclaté reste juste même si le modèle est remonté au-dessus du plateau
    for (const p of this.pieces) { p.userData.base = p.position.clone(); p.userData.centreL = this.modele.worldToLocal(new THREE.Box3().setFromObject(p).getCenter(new THREE.Vector3())); }
    this.centreModeleL = this.modele.worldToLocal(new THREE.Box3().setFromObject(this.modele).getCenter(new THREE.Vector3()));
    this.zBase = this.modele.position.z;
    this.dirty = true;
  }

  vider() {
    this.effacerMesures();
    this.selection = null;
    this.modele.traverse(o => { if (o.isMesh || o.isLineSegments) { o.geometry?.dispose(); [].concat(o.material || []).forEach(m => m.dispose()); } });
    this.modele.clear(); this.modele.position.set(0, 0, 0);
    this.pieces = [];
    this.aidesCotes?.removeFromParent(); this.aidesCotes = null;
    this.dirty = true;
  }

  boite() { this.modele.updateMatrixWorld(true); return new THREE.Box3().setFromObject(this.modele); }

  /* dimensions + tient-il dans le volume de l'imprimante ? (rotation de 90° sur le plateau acceptée) */
  bilan() {
    const b = this.boite();
    if (b.isEmpty()) return null;
    const t = b.getSize(new THREE.Vector3()), [vx, vy, vz] = this.imprimante.volume;
    const droit = t.x <= vx && t.y <= vy, tourne = t.y <= vx && t.x <= vy;
    const tient = (droit || tourne) && t.z <= vz;
    const depasse = tient ? null : [Math.max(0, t.x - vx), Math.max(0, t.y - vy), Math.max(0, t.z - vz)];
    let tri = 0; for (const p of this.pieces) tri += (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3;
    return { x: t.x, y: t.y, z: t.z, tient, tourne: !droit && tourne, depasse, pieces: this.pieces.length, triangles: Math.round(tri) };
  }

  /* ---------- caméra ---------- */
  cadrer(dir) {
    const b = this.boite();
    const vol = new THREE.Box3(new THREE.Vector3(-this.imprimante.volume[0] / 2, -this.imprimante.volume[1] / 2, 0),
      new THREE.Vector3(this.imprimante.volume[0] / 2, this.imprimante.volume[1] / 2, 40));
    const cible = b.isEmpty() || (this.cao && !b.isEmpty()) ? (b.isEmpty() ? vol : b) : b.clone().union(vol);
    const sph = cible.getBoundingSphere(new THREE.Sphere());
    const d = (dir || new THREE.Vector3(.75, -1.1, .8)).clone().normalize();
    const dist = sph.radius / Math.sin(THREE.MathUtils.degToRad(this.persp.fov / 2)) * 1.08;
    this.rayonVue = sph.radius * 1.12; this.cadrerOrtho();
    this.camera.position.copy(sph.center).addScaledVector(d, dist);
    if (Math.abs(d.z) > .999) this.camera.up.set(0, 1, 0); else this.camera.up.set(0, 0, 1);
    this.camera.lookAt(sph.center);
    this.controls.target.copy(sph.center);
    if (this.camera.isOrthographicCamera) { this.camera.zoom = 1; this.camera.updateProjectionMatrix(); }
    this.controls.update();
    this.dirty = true;
  }
  vue(nom) {
    const D = { iso: [.75, -1.1, .8], face: [0, -1, 0], dessus: [0, 0, 1], droite: [1, 0, 0], gauche: [-1, 0, 0], dos: [0, 1, 0], dessous: [0, 0, -1] };
    this.cadrer(new THREE.Vector3(...D[nom]));
  }
  orthographique(on) {
    const de = this.camera, vers = on ? this.ortho : this.persp;
    if (de === vers) return;
    vers.position.copy(de.position); vers.up.copy(de.up); vers.quaternion.copy(de.quaternion);
    if (on) { const d = de.position.distanceTo(this.controls.target); this.rayonVue = d * Math.tan(THREE.MathUtils.degToRad(this.persp.fov / 2)); this.cadrerOrtho(); vers.zoom = 1; vers.updateProjectionMatrix(); }
    const cible = this.controls.target.clone();
    this.camera = vers;
    this.controls = this.creerControles(); this.controls.target.copy(cible); this.controls.update();
    this.dirty = true;
  }

  /* ---------- arêtes vives (rendu « plan technique ») ---------- */
  majAretes() {
    for (const p of this.pieces) {
      const tri = (p.geometry.index ? p.geometry.index.count : p.geometry.attributes.position.count) / 3;
      if (this.aretes && !p.userData.aretes && tri < 400000) {
        const l = new THREE.LineSegments(new THREE.EdgesGeometry(p.geometry, 28), new THREE.LineBasicMaterial({ color: NOIR, transparent: true, opacity: .55, clippingPlanes: this.coupe.actif ? [this.plan] : [] }));
        l.raycast = () => {};
        p.add(l); p.userData.aretes = l;
      }
      if (p.userData.aretes) p.userData.aretes.visible = this.aretes;
    }
    this.dirty = true;
  }
  setAretes(v) { this.aretes = v; this.majAretes(); }
  setFilaire(v) { for (const p of this.pieces) p.material.wireframe = v; this.dirty = true; }
  setOpacite(v) { for (const p of this.pieces) { p.material.transparent = v < 1; p.material.opacity = v; p.material.depthWrite = v >= 1; } this.dirty = true; }

  /* ---------- coupe : plan de section + faces intérieures en cyan (lecture immédiate de la matière coupée) ---------- */
  setCoupe(c) {
    Object.assign(this.coupe, c);
    const b = this.boite(), axe = { x: 0, y: 1, z: 2 }[this.coupe.axe];
    const n = new THREE.Vector3(); n.setComponent(axe, this.coupe.inverse ? 1 : -1);
    const min = b.isEmpty() ? -100 : b.min.getComponent(axe), max = b.isEmpty() ? 100 : b.max.getComponent(axe);
    const pos = min + (max - min) * this.coupe.pos;
    this.plan.normal.copy(n); this.plan.constant = this.coupe.inverse ? -pos : pos;
    this.coupe.mm = pos;
    const plans = this.coupe.actif ? [this.plan] : [];
    for (const p of this.pieces) {
      p.material.clippingPlanes = plans; p.material.needsUpdate = true;
      if (p.userData.aretes) { p.userData.aretes.material.clippingPlanes = plans; p.userData.aretes.material.needsUpdate = true; }
      if (this.coupe.actif && !p.userData.dos) {
        const dos = new THREE.Mesh(p.geometry, new THREE.MeshBasicMaterial({ color: CYAN, side: THREE.BackSide, clippingPlanes: plans }));
        dos.raycast = () => {}; p.add(dos); p.userData.dos = dos;
      }
      if (p.userData.dos) { p.userData.dos.visible = this.coupe.actif; p.userData.dos.material.clippingPlanes = plans; p.userData.dos.material.needsUpdate = true; }
    }
    this.dirty = true;
    return pos;
  }

  /* ---------- vue éclatée : chaque pièce s'écarte du centre de l'ensemble ---------- */
  setEclate(f) {
    this.eclate = f;
    if (!this.centreModeleL) return;
    this.modele.position.z = this.zBase; this.modele.updateMatrixWorld(true);
    for (const p of this.pieces) {
      if (!p.userData.base) continue;
      const cl = this.pieces.length === 1 ? new THREE.Vector3() : p.userData.centreL.clone().sub(this.centreModeleL);
      // décalage voulu dans le repère du modèle, ramené dans celui du parent de la pièce (échelle et rotation du fichier comprises)
      const m = new THREE.Matrix4().copy(p.parent.matrixWorld).invert().multiply(this.modele.matrixWorld);
      const o = new THREE.Vector3().applyMatrix4(m);
      p.position.copy(p.userData.base).add(cl.multiplyScalar(f).applyMatrix4(m).sub(o));
    }
    this.modele.updateMatrixWorld(true);
    const b = this.boite();   // rien ne passe sous le plateau
    if (!b.isEmpty() && b.min.z < 0) { this.modele.position.z -= b.min.z; this.modele.updateMatrixWorld(true); }
    if (this.cotes) this.setCotes(true);
    this.dirty = true;
  }

  /* ---------- cotes d'encombrement (X, Y, Z) ---------- */
  setCotes(on) {
    this.cotes = on;
    if (this.aidesCotes) { this.aidesCotes.traverse(o => { if (o.isCSS2DObject) o.element.remove(); }); this.aidesCotes.removeFromParent(); this.aidesCotes = null; }
    if (on) {
      const b = this.boite();
      if (!b.isEmpty()) {
        const g = new THREE.Group(), t = b.getSize(new THREE.Vector3()), e = Math.max(t.x, t.y, t.z) * .08 + 4;
        const mat = new THREE.LineBasicMaterial({ color: CYAN });
        const cote = (a, z, val, cls) => {
          const pts = [a, z];
          const geo = new THREE.BufferGeometry().setFromPoints(pts);
          g.add(new THREE.Line(geo, mat));
          for (const p of pts) { const s = new THREE.Mesh(new THREE.SphereGeometry(Math.max(.6, e * .06), 10, 8), new THREE.MeshBasicMaterial({ color: CYAN })); s.position.copy(p); g.add(s); }
          const lab = document.createElement('div'); lab.className = 'atl-cote ' + cls; lab.textContent = mm(val);
          const o = new CSS2DObject(lab); o.position.copy(a).lerp(z, .5); g.add(o);
        };
        cote(new THREE.Vector3(b.min.x, b.min.y - e, b.min.z), new THREE.Vector3(b.max.x, b.min.y - e, b.min.z), t.x, 'x');
        cote(new THREE.Vector3(b.max.x + e, b.min.y, b.min.z), new THREE.Vector3(b.max.x + e, b.max.y, b.min.z), t.y, 'y');
        cote(new THREE.Vector3(b.max.x + e, b.min.y - e, b.min.z), new THREE.Vector3(b.max.x + e, b.min.y - e, b.max.z), t.z, 'z');
        this.scene.add(g); this.aidesCotes = g;
      }
    }
    this.dirty = true;
  }

  /* ---------- sélection et mesure ---------- */
  evenements() {
    const el = this.renderer.domElement;
    let bas = null;
    el.addEventListener('pointerdown', e => { bas = { x: e.clientX, y: e.clientY }; });
    el.addEventListener('pointerup', e => {
      if (!bas || Math.hypot(e.clientX - bas.x, e.clientY - bas.y) > 5) { bas = null; return; }
      bas = null;
      const hit = this.toucher(e);
      if (this.mode === 'mesure') { if (hit) this.pointMesure(hit); }
      else this.selectionner(hit ? hit.object : null);
    });
    el.addEventListener('pointermove', e => {
      if (this.mode !== 'mesure' || e.buttons) return;
      const hit = this.toucher(e);
      this.survol(hit);
    });
    el.addEventListener('dblclick', e => { const hit = this.toucher(e); if (hit) { this.controls.target.copy(hit.point); this.controls.update(); this.dirty = true; } });
  }

  toucher(e) {
    const r = this.renderer.domElement.getBoundingClientRect();
    const v = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(v, this.camera);
    const hits = this.ray.intersectObjects(this.pieces.filter(p => p.visible), false)
      .filter(h => !this.coupe.actif || this.plan.distanceToPoint(h.point) >= -1e-6);
    const h = hits[0];
    if (!h) return null;
    // aimantation : sommet du triangle touché s'il est à moins de 12 px à l'écran
    if (h.face) {
      const geo = h.object.geometry, pos = geo.attributes.position;
      let best = null, bd = 12;
      for (const i of [h.face.a, h.face.b, h.face.c]) {
        const w = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(h.object.matrixWorld);
        const s = w.clone().project(this.camera);
        const d = Math.hypot((s.x - v.x) * r.width / 2, (s.y - v.y) * r.height / 2);
        if (d < bd) { bd = d; best = w; }
      }
      if (best) { h.point = best; h.sommet = true; }
    }
    return h;
  }

  marqueur(couleur = CYAN) {
    const b = this.boite(), t = b.isEmpty() ? 100 : b.getSize(new THREE.Vector3()).length();
    const m = new THREE.Mesh(new THREE.SphereGeometry(Math.max(.25, t * .006), 14, 10), new THREE.MeshBasicMaterial({ color: couleur, depthTest: false }));
    m.renderOrder = 10; return m;
  }

  survol(hit) {
    if (!this.curseur) { this.curseur = this.marqueur(0xFFFFFF); this.scene.add(this.curseur); }
    this.curseur.visible = !!hit;
    if (hit) { this.curseur.position.copy(hit.point); this.curseur.material.color.set(hit.sommet ? CYAN : 0xFFFFFF); }
    this.dirty = true;
  }

  pointMesure(hit) {
    const p = hit.point.clone();
    if (!this.attente) {
      const m = this.marqueur(); m.position.copy(p); this.scene.add(m);
      this.attente = { p, m };
    } else {
      const a = this.attente.p, g = new THREE.Group();
      g.add(this.attente.m);
      const m = this.marqueur(); m.position.copy(p); g.add(m);
      const ligne = new THREE.Line(new THREE.BufferGeometry().setFromPoints([a, p]), new THREE.LineBasicMaterial({ color: CYAN, depthTest: false }));
      ligne.renderOrder = 9; g.add(ligne);
      const d = a.distanceTo(p), dx = Math.abs(p.x - a.x), dy = Math.abs(p.y - a.y), dz = Math.abs(p.z - a.z);
      const lab = document.createElement('div'); lab.className = 'atl-mesure';
      lab.innerHTML = `<b>${mm(d)}</b><span>Δx ${nf.format(dx)} · Δy ${nf.format(dy)} · Δz ${nf.format(dz)}</span>`;
      const o = new CSS2DObject(lab); o.position.copy(a).lerp(p, .5); g.add(o);
      this.scene.add(g);
      this.mesures.push({ a, b: p, d, dx, dy, dz, obj: g });
      this.attente = null;
      this.opts.onMesure?.(this.mesures);
    }
    this.dirty = true;
  }

  effacerMesures() {
    for (const m of this.mesures) { m.obj.traverse(o => { if (o.isCSS2DObject) o.element.remove(); }); m.obj.removeFromParent(); }
    this.mesures = [];
    if (this.attente) { this.attente.m.removeFromParent(); this.attente = null; }
    this.opts.onMesure?.(this.mesures);
    this.dirty = true;
  }

  setMode(m) {
    this.mode = m;
    if (m !== 'mesure') { if (this.attente) { this.attente.m.removeFromParent(); this.attente = null; } if (this.curseur) this.curseur.visible = false; }
    this.renderer.domElement.style.cursor = m === 'mesure' ? 'crosshair' : '';
    this.dirty = true;
  }

  selectionner(obj) {
    if (this.selection) this.selection.material.emissive?.setHex(0);
    this.selection = obj;
    if (obj) {
      obj.material.emissive?.setHex(0x0E5A55);
      obj.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(obj), t = b.getSize(new THREE.Vector3());
      const g = obj.geometry;
      this.opts.onSelect?.({ nom: obj.userData.nom, fichier: obj.userData.fichier, x: t.x, y: t.y, z: t.z,
        volume: volumeGeo(g, obj.matrixWorld), triangles: Math.round((g.index ? g.index.count : g.attributes.position.count) / 3) });
    } else this.opts.onSelect?.(null);
    this.dirty = true;
  }

  isoler(on) { for (const p of this.pieces) p.visible = !on || !this.selection || p === this.selection; this.dirty = true; }

  capture() { this.renderer.render(this.scene, this.camera); return this.renderer.domElement.toDataURL('image/png'); }

  liberer() {
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.vider();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss?.();
  }
}
