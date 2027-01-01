/* Atelier circuits — modèles 3D des composants (three.js), dessinés ici en code : aucune image ni maillage importé.
   Repère du catalogue gardé tel quel (x à droite, y vers le bas, 20 unités = un pas de 2,54 mm) : une broche du plan
   tombe donc exactement sur sa broche en 3D. Z vers le haut. Chaque modèle fusionne ses volumes par matière (3 ou 4 maillages). */
import * as THREE from '/vendor/three/three.module.js';
import { mergeGeometries } from '/vendor/three/addons/utils/BufferGeometryUtils.js';
import { CATALOGUE } from './composants.js';

const EP = 12, Z = 16;           // épaisseur d'un circuit imprimé (1,6 mm), hauteur à laquelle il est posé
const HAUT = Z + EP;             // dessus du circuit imprimé
const MATS = {
  plast: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .55, metalness: 0 }),
  mat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .92, metalness: 0 }),
  brill: new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: .28, metalness: 0, clearcoat: .5 }),
  metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .3, metalness: 1 }),
};
const OR = '#d9ae4a', ACIER = '#c9ccd0', NOIR = '#1b1c1f';

function rectArrondi(w, h, r) {
  const s = new THREE.Shape(), x = -w / 2, y = -h / 2; r = Math.min(r, w / 2, h / 2);
  s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}

class Piece {
  constructor(d) { this.d = d; this.lots = {}; this.groupe = new THREE.Group(); this.dyn = {}; this.zp = {}; this.haut = HAUT; }
  X(x) { return x - this.d.w / 2; } Y(y) { return this.d.h / 2 - y; }
  geo(g, coul, mat = 'plast') {
    if (g.index) g = g.toNonIndexed();
    g.deleteAttribute('uv');
    const c = new THREE.Color(coul), n = g.attributes.position.count, a = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(a, 3)); (this.lots[mat] ||= []).push(g); return this;
  }
  /* pavé (coin haut-gauche x,y du catalogue), arrondi si r */
  box(x, y, w, h, z, dz, coul, mat, r = 0) {
    const g = r ? new THREE.ExtrudeGeometry(rectArrondi(w, h, r), { depth: dz, bevelEnabled: dz > 14, bevelSize: 1.5, bevelThickness: 1.5, bevelSegments: 2, bevelOffset: -1.5, curveSegments: 6 }) : new THREE.BoxGeometry(w, h, dz).translate(0, 0, dz / 2);
    return this.geo(g.translate(this.X(x + w / 2), this.Y(y + h / 2), z), coul, mat);
  }
  /* cylindre debout */
  cyl(x, y, r, z, dz, coul, mat, r2 = r, seg = 32) { return this.geo(new THREE.CylinderGeometry(r2, r, dz, seg).rotateX(Math.PI / 2).translate(this.X(x), this.Y(y), z + dz / 2), coul, mat); }
  /* cylindre couché le long de X */
  cylX(x, y, z, r, l, coul, mat, seg = 28) { return this.geo(new THREE.CylinderGeometry(r, r, l, seg).rotateZ(Math.PI / 2).translate(this.X(x + l / 2), this.Y(y), z), coul, mat); }
  tore(x, y, z, R, r, coul, mat) { return this.geo(new THREE.TorusGeometry(R, r, 10, 40).translate(this.X(x), this.Y(y), z), coul, mat); }
  /* fil rigide ou souple par points [x, y, z] */
  tube(pts, r, coul, mat = 'metal') { return this.geo(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(this.X(x), this.Y(y), z)), false, 'catmullrom', .2), pts.length * 6, r, 8), coul, mat); }
  /* face imprimée : dessin sur un canevas en coordonnées du catalogue */
  face(x, y, w, h, z, dessin, { ech = 4, rugueux = .55 } = {}) {
    const c = document.createElement('canvas'), k = Math.min(ech, 2048 / Math.max(w, h)); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext('2d'); g.scale(k, k); g.translate(-x, -y); dessin(g);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: t, transparent: true, roughness: rugueux, metalness: 0 }));
    m.position.set(this.X(x + w / 2), this.Y(y + h / 2), z); m.receiveShadow = true; m.userData.propre = true; this.groupe.add(m); return m;
  }
  /* voyant (allumable pendant l'essai) */
  voyant(nom, x, y, r, z, coul, geo) {
    const mat = new THREE.MeshStandardMaterial({ color: coul, emissive: coul, emissiveIntensity: 0, roughness: .3, transparent: true, opacity: .92 });
    const m = new THREE.Mesh(geo || new THREE.BoxGeometry(r * 2, r * 1.3, 4), mat); m.position.set(this.X(x), this.Y(y), z); m.userData.propre = true;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: textureHalo(), color: coul, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
    halo.scale.setScalar(r * 13); halo.position.copy(m.position); halo.position.z += geo ? r * 1.4 : 6; halo.userData.fantome = true;
    this.groupe.add(m, halo); (this.dyn.voyants ||= {})[nom] = { m, halo }; return m;
  }
  /* sous-ensemble mobile (rotor, palonnier…) : construit par fn dans son propre repère */
  mobile(nom, x, y, z, fn) {
    const p = new Piece({ w: 0, h: 0 }); fn(p); p.fermer(); p.groupe.position.set(this.X(x), this.Y(y), z); this.groupe.add(p.groupe); this.dyn[nom] = p.groupe; return this;
  }
  /* broches mâles (socle noir + tige dorée) ou femelles (bloc à trous) */
  broches(pins = this.d.pins, { femelle = false, z = HAUT } = {}) {
    for (const p of pins) {
      if (femelle) { this.box(p.x - 10, p.y - 10, 20, 20, z, 62, NOIR, 'plast'); this.box(p.x - 4, p.y - 4, 8, 8, z + 62, .6, '#050506', 'mat'); this.zp[p.id] = z + 62; }
      else { this.box(p.x - 9.6, p.y - 9.6, 19.2, 19.2, z, 18, NOIR, 'plast'); this.box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, z + 18, 40, OR, 'metal'); this.zp[p.id] = z + 20; }
    }
    return this;
  }
  /* circuit imprimé : tranche, face sérigraphiée, noms des broches */
  pcb({ fond, encre = '#f4f1e8', x = 0, y = 0, w = this.d.w, h = this.d.h, r = 8, marge = 12, noms = true, dessin, graine = 7 }) {
    const c = this.d, a = { x: x - marge, y: y - marge, w: w + 2 * marge, h: h + 2 * marge };
    this.box(a.x, a.y, a.w, a.h, Z, EP, fond, 'plast', r);
    this.face(a.x, a.y, a.w, a.h, HAUT + .3, g => {
      g.beginPath(); g.roundRect(a.x, a.y, a.w, a.h, r); g.clip(); g.fillStyle = fond; g.fillRect(a.x, a.y, a.w, a.h);
      let s = graine; const al = () => (s = (s * 16807) % 2147483647) / 2147483647;
      g.strokeStyle = 'rgba(255,255,255,.075)'; g.lineWidth = 1.5; g.lineJoin = 'round';   // pistes
      for (let i = 0; i < a.w * a.h / 1100; i++) { let px = a.x + al() * a.w, py = a.y + al() * a.h; g.beginPath(); g.moveTo(px, py); for (let j = 0; j < 3; j++) { const l = 8 + al() * 34, q = Math.floor(al() * 8) * Math.PI / 4; px += Math.cos(q) * l; py += Math.sin(q) * l; g.lineTo(px, py); } g.stroke(); g.fillStyle = 'rgba(255,255,255,.13)'; g.beginPath(); g.arc(px, py, 1.7, 0, 7); g.fill(); }
      g.fillStyle = g.strokeStyle = encre; g.textBaseline = 'middle';
      if (noms) for (const p of c.pins) { const [dx, dy] = p.x <= 0 ? [13, 0] : p.x >= c.w ? [-13, 0] : p.y <= 0 ? [0, 15] : [0, -15], lib = p.id.replace(/^(GND|RST)\d$/, '$1');
        g.save(); g.translate(p.x + dx, p.y + dy); g.font = '700 8px system-ui, sans-serif'; g.textAlign = dx > 0 ? 'left' : dx < 0 ? 'right' : dy > 0 ? 'right' : 'left'; if (!dx) g.rotate(-Math.PI / 2); g.fillText(lib, 0, 0); g.restore(); }
      dessin?.(g);
    });
    return this;
  }
  /* boîtier de puce : corps noir, pattes, marquage */
  puce(x, y, w, h, txt, { pattes = 'v', n = 8, dz = 12, z = HAUT } = {}) {
    for (let i = 0; i < n; i++) { const t = (i + .5) / n; if (pattes === 'v') { this.box(x + w * t - 1.6, y - 5, 3.2, h + 10, z + 1, 3, ACIER, 'metal'); } else if (pattes === 'h') this.box(x - 5, y + h * t - 1.6, w + 10, 3.2, z + 1, 3, ACIER, 'metal'); }
    this.box(x, y, w, h, z + 1, dz, NOIR, 'mat', 1.5);
    if (txt) this.face(x, y, w, h, z + dz + 1.6, g => { g.fillStyle = 'rgba(226,226,220,.75)'; g.font = `600 ${Math.min(9, w / txt.length * 1.45)}px ui-monospace, monospace`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(txt, x + w / 2, y + h / 2); g.beginPath(); g.arc(x + 5, y + h - 5, 1.6, 0, 7); g.fill(); }, { ech: 6 });
    return this;
  }
  cms(x, y, c = '#caa77a') { this.box(x, y, 9, 5, HAUT, 4, c, 'mat'); this.box(x - 1.5, y, 2.5, 5, HAUT, 4.3, ACIER, 'metal'); this.box(x + 8, y, 2.5, 5, HAUT, 4.3, ACIER, 'metal'); return this; }
  chimique(x, y, r = 14, dz = 42) { this.box(x - r, y - r, 2 * r, 2 * r, HAUT, 5, NOIR, 'plast', 3); this.cyl(x, y, r - 1.5, HAUT + 5, dz, '#d6d8da', 'metal'); this.cyl(x, y, r - 3, HAUT + 5 + dz, .5, '#e9eaeb', 'plast'); this.box(x - r + 4, y + r * .35, 2 * r - 8, r * .45, HAUT + 5.6 + dz, .4, '#26282b', 'mat'); return this; }
  bornier(x, y, w, h, n, coul = '#2c8a56') { this.box(x, y, w, h, HAUT, 46, coul, 'plast', 2); const v = w > h; for (let i = 0; i < n; i++) { const t = (i + .5) / n; this.cyl(v ? x + w * t : x + w / 2, v ? y + h / 2 : y + h * t, 6.5, HAUT + 46, 1.5, ACIER, 'metal'); this.box((v ? x + w * t : x + w / 2) - 5, (v ? y + h / 2 : y + h * t) - .8, 10, 1.6, HAUT + 47.6, .4, '#55585c', 'mat'); } return this; }
  usb(x, y, w, h, dz, sens) { this.box(x, y, w, h, HAUT, dz, '#cdd0d3', 'metal', 2); const e = 2.5; if (sens === 'g') this.box(x - .4, y + e, 2, h - 2 * e, HAUT + e, dz - 2 * e, '#101113', 'mat'); if (sens === 'b') this.box(x + e, y + h - 1.6, w - 2 * e, 2, HAUT + e, dz - 2 * e, '#101113', 'mat'); if (sens === 'h') this.box(x + e, y - .4, w - 2 * e, 2, HAUT + e, dz - 2 * e, '#101113', 'mat'); return this; }
  poussoir(x, y, c = '#e9e6dc') { this.box(x - 9, y - 7, 18, 14, HAUT, 9, '#c7cace', 'metal', 2); this.cyl(x, y, 4, HAUT + 9, 4, c, 'plast'); return this; }
  fermer() {
    for (const [m, l] of Object.entries(this.lots)) { const g = mergeGeometries(l); l.forEach(x => x.dispose()); const o = new THREE.Mesh(g, MATS[m]); o.castShadow = o.receiveShadow = true; this.groupe.add(o); }
    return this;
  }
}

let halo;
function textureHalo() {
  if (halo) return halo;
  const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), d = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  d.addColorStop(0, 'rgba(255,255,255,1)'); d.addColorStop(.3, 'rgba(255,255,255,.4)'); d.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = d; g.fillRect(0, 0, 64, 64);
  return halo = new THREE.CanvasTexture(c);
}
const txt = (g, t, x, y, px, al = 'center', gras = 700) => { g.font = `${gras} ${px}px system-ui, sans-serif`; g.textAlign = al; g.fillText(t, x, y); };
const COUL_LED = { rouge: '#ff3b30', vert: '#2fd158', bleu: '#2f7dff', jaune: '#ffcc1a', blanc: '#fff6e0', cyan: '#29e0e6' };
export const COUL_RAILS = { '12V': '#d3302b', '5V': '#ee7a1c', '3V3': '#e8bb1c', GND: '#26272a' };

const FAIRE = {
  esp32(b) {
    b.pcb({ fond: '#17191c', dessin: g => { txt(g, 'ESP32 DEVKIT V1', 70, 236, 8); txt(g, 'EN', 36, 280, 6.5); txt(g, 'BOOT', 104, 280, 6.5); } }).broches();
    b.box(31, -8, 78, 28, HAUT, 3, '#101114', 'mat'); for (let i = 0; i < 4; i++) b.box(38 + i * 17, -5, 10, 3, HAUT + 3, .6, OR, 'metal').box(38 + i * 17, -5, 3, 18, HAUT + 3, .6, OR, 'metal');   // antenne
    b.box(31, 22, 78, 84, HAUT, 17, '#cfd2d5', 'metal', 3);
    b.face(33, 24, 74, 80, HAUT + 17.4, g => { g.fillStyle = 'rgba(40,42,46,.82)'; g.textBaseline = 'middle'; txt(g, 'ESP-WROOM-32', 70, 48, 8.5); txt(g, 'Wi-Fi + Bluetooth', 70, 62, 5.5, 'center', 500); g.strokeStyle = 'rgba(40,42,46,.35)'; g.strokeRect(42, 74, 56, 18); });
    b.puce(54, 176, 30, 30, 'CP2102', { n: 6 }); b.puce(48, 130, 24, 16, '1117', { n: 3, dz: 9 });
    for (const [x, y] of [[84, 128], [84, 140], [38, 158], [94, 158], [38, 206], [94, 206], [66, 252]]) b.cms(x, y);
    b.poussoir(36, 296).poussoir(104, 296).usb(50, 304, 40, 46, 17, 'b');
    b.voyant('alim', 38, 122, 4, HAUT + 2, '#ff4236'); b.voyant('carte', 98, 122, 4, HAUT + 2, '#3b8cff');
  },
  nano(b) {
    b.pcb({ fond: '#15538f', dessin: g => { txt(g, 'NANO', 55, 262, 13); txt(g, 'RST', 55, 292, 6); } }).broches();
    b.usb(33, -14, 44, 44, 26, 'h'); b.puce(35, 142, 40, 40, 'ATMEGA328P', { n: 8, dz: 7 }); b.poussoir(55, 306);
    for (const [x, y] of [[30, 60], [30, 72], [70, 60], [70, 72], [30, 208], [70, 208], [50, 224]]) b.cms(x, y);
    b.box(42, 92, 26, 12, HAUT, 9, ACIER, 'metal', 5); b.voyant('alim', 40, 240, 4, HAUT + 2, '#35e06a'); b.voyant('carte', 70, 240, 4, HAUT + 2, '#ffb020');
  },
  uno(b) {
    b.pcb({ fond: '#12808c', x: -4, w: 470, dessin: g => { g.textBaseline = 'middle'; txt(g, 'UNO', 180, 84, 34); txt(g, 'CARTE ATMEGA328P', 184, 58, 8); g.strokeStyle = '#f4f1e8'; g.lineWidth = 2; g.strokeRect(112, 16, 326, 13);
      for (const [x, y] of [[80, 4], [448, 40], [448, 190], [92, 212]]) { g.fillStyle = '#d9ae4a'; g.beginPath(); g.arc(x, y, 9, 0, 7); g.fill(); g.fillStyle = '#5f7482'; g.beginPath(); g.arc(x, y, 6, 0, 7); g.fill(); } } });
    b.broches(undefined, { femelle: true });
    b.usb(-48, 26, 122, 92, 84, 'g'); b.box(-32, 152, 104, 66, HAUT, 80, '#17181a', 'plast', 5); b.cylX(-33, 185, HAUT + 42, 24, 3, '#050506', 'mat'); b.cylX(-34, 185, HAUT + 42, 6, 10, ACIER, 'metal');
    b.box(196, 128, 236, 50, HAUT, 16, '#1f2023', 'plast'); for (let i = 0; i < 14; i++) b.box(205 + i * 16.4, 130, 5, 46, HAUT + 16, 10, ACIER, 'metal'); b.box(200, 135, 228, 36, HAUT + 18, 18, '#222327', 'mat', 2);
    b.face(200, 135, 228, 36, HAUT + 36.8, g => { g.fillStyle = 'rgba(226,226,220,.75)'; g.textBaseline = 'middle'; txt(g, 'ATMEGA328P-PU', 314, 153, 12, 'center', 600); g.beginPath(); g.arc(210, 162, 3, 0, 7); g.fill(); });
    b.chimique(108, 164, 17).chimique(108, 200, 15).box(120, 100, 62, 22, HAUT, 24, ACIER, 'metal', 11); b.puce(92, 56, 32, 32, '16U2', { n: 6 }); b.poussoir(92, 22, '#c8402f');
    for (let i = 0; i < 6; i++) { const x = 410 + (i % 2) * 20, y = 62 + Math.floor(i / 2) * 20; b.box(x - 9.6, y - 9.6, 19.2, 19.2, HAUT, 18, NOIR, 'plast').box(x - 2.6, y - 2.6, 5.2, 5.2, HAUT + 18, 38, OR, 'metal'); }
    for (const [x, y] of [[140, 40], [156, 40], [250, 106], [268, 106], [286, 106], [150, 140], [150, 152]]) b.cms(x, y);
    b.voyant('alim', 380, 70, 5, HAUT + 2, '#35e06a'); b.voyant('carte', 262, 40, 5, HAUT + 2, '#ffb020');
  },
  servo(b) {
    b.box(18, 8, 100, 54, 0, 92, '#1f63d6', 'brill', 5).box(0, 24, 136, 22, 62, 10, '#1a56bd', 'brill', 3).cyl(92, 35, 25, 92, 16, '#1f63d6', 'brill').cyl(92, 35, 8, 108, 8, '#f0eee6', 'plast');
    for (const p of b.d.pins) b.tube([[18, 35 + (p.y - 35) * .3, 12], [10, 35 + (p.y - 35) * .7, 12], [0, p.y, 12]], 4, p.fil, 'plast');
    b.box(-14, 4, 22, 62, 2, 22, NOIR, 'plast', 2); for (const p of b.d.pins) { b.box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 24, 34, OR, 'metal'); b.zp[p.id] = 26; }
    b.mobile('palonnier', 92, 35, 116, p => p.box(-8, -8, 62, 16, 0, 7, '#f4f2ea', 'plast', 8).cyl(0, 0, 11, 0, 9, '#f4f2ea', 'plast').cyl(0, 0, 4, 9, 1, ACIER, 'metal').cyl(46, 0, 2.5, 7, .4, '#444', 'mat'));
  },
  moteur(b) {
    b.cylX(12, 30, 32, 27, 46, ACIER, 'metal').box(4, 8, 10, 44, 8, 48, '#e8e4d8', 'plast', 3).box(58, 6, 30, 48, 8, 48, '#b89a5a', 'metal', 2).box(56, 4, 4, 52, 6, 52, OR, 'metal').box(86, 4, 4, 52, 6, 52, OR, 'metal');
    for (const y of [12, 48]) b.cylX(54, y, 12, 3, 38, ACIER, 'metal').cylX(54, y, 52, 3, 38, ACIER, 'metal');
    for (const p of b.d.pins) { b.box(-9, p.y - 9, 18, 18, 0, 20, NOIR, 'plast'); b.box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 20, 36, OR, 'metal'); b.zp[p.id] = 22; }
    b.mobile('rotor', 90, 30, 32, p => p.cylX(0, 0, 0, 6, 34, ACIER, 'metal').cylX(14, 0, 0, 14, 12, '#ecc227', 'plast').geo(new THREE.BoxGeometry(8, 58, 9).translate(20, 0, 0), '#ecc227', 'plast').geo(new THREE.BoxGeometry(8, 9, 58).translate(20, 0, 0), '#ecc227', 'plast'));
    b.dyn.axe = 'x';
  },
  pompe(b) {
    b.box(4, 8, 98, 86, 0, 62, '#222327', 'plast', 9).cyl(50, 51, 37, 62, 14, '#efece2', 'brill').tore(50, 51, 76, 29, 6, '#dfeaf0', 'brill');
    b.tube([[24, 80, 74], [18, 100, 60], [18, 122, 30]], 6, '#e3eef2', 'brill').tube([[76, 80, 74], [82, 100, 60], [82, 122, 30]], 6, '#e3eef2', 'brill');
    b.mobile('rotor', 50, 51, 76, p => { p.cyl(0, 0, 9, 0, 14, '#8f959b', 'metal'); for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3; p.cyl(Math.cos(a) * 19, Math.sin(a) * 19, 7.5, 0, 10, '#d9572a', 'plast'); } });
    if (b.props.diode !== 'aucune') b.box(103, 38, 12, 16, 6, 12, NOIR, 'plast', 3).box(103, 38, 12, 4, 6, 12.6, ACIER, 'metal');
    for (const p of b.d.pins) { b.box(p.x - 18, p.y - 9, 27, 18, 0, 20, NOIR, 'plast').box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 20, 36, OR, 'metal'); b.zp[p.id] = 22; }
    b.dyn.axe = 'z';
  },
  l298n(b) {
    b.pcb({ fond: '#b02a2f', dessin: g => txt(g, 'L298N', 85, 152, 11) }).broches();
    b.box(44, 4, 82, 40, HAUT, 120, '#25272b', 'metal'); for (let i = 0; i < 9; i++) b.box(46 + i * 9, 0, 3, 48, HAUT, 122, '#1c1e21', 'metal');
    b.box(56, 50, 58, 14, HAUT, 84, NOIR, 'mat', 2).chimique(36, 118, 16, 50).chimique(136, 90, 14, 44).cms(70, 90).cms(86, 90).cms(70, 104).cms(86, 104); b.voyant('alim', 60, 128, 4, HAUT + 2, '#ff4236');
  },
  stepper(b) {
    b.pcb({ fond: '#1f7a45', w: 66, dessin: g => txt(g, 'ULN2003', 40, 24, 7.5) }).broches();
    b.puce(18, 34, 40, 20, 'ULN2003A', { n: 8 }); [0, 1, 2, 3].forEach(i => b.voyant('v' + i, 26 + i * 11, 74, 4, HAUT + 2, '#ff4236'));
    b.cyl(118, 60, 40, 0, 58, ACIER, 'metal').cyl(118, 60, 33, 58, 2, '#b9bcc0', 'metal').box(74, 48, 14, 24, 8, 34, '#2b6fd8', 'plast', 3);
    ['#ee7a1c', '#f1c21b', '#e06a9b', '#1f6fd6', '#d3302b'].forEach((c, i) => b.tube([[62, 50 + i * 5, HAUT + 6], [70, 52 + i * 4, 34], [78, 52 + i * 4, 26]], 2.4, c, 'plast'));
    b.mobile('rotor', 118, 48, 60, p => p.cyl(0, 0, 9, 0, 6, OR, 'metal').box(-4, -6, 8, 12, 6, 26, OR, 'metal').box(-3, -34, 6, 34, 26, 5, '#d9572a', 'plast', 3)); b.dyn.axe = 'z';
  },
  drv8833(b) {
    b.pcb({ fond: '#6b2590', dessin: g => { txt(g, 'DRV8833', 65, 46, 11); txt(g, '2 moteurs · 1,5 A', 65, 132, 6.5, 'center', 600); } }).broches();
    b.puce(40, 62, 50, 36, 'DRV8833', { n: 8 }); for (const [x, y] of [[44, 110], [60, 110], [76, 110], [46, 22], [74, 22]]) b.cms(x, y); b.voyant('alim', 108, 150, 4, HAUT + 2, '#35c8ff');
  },
  mosfet(b) { b.pcb({ fond: '#1c5a9c', noms: false, dessin: g => { txt(g, 'PWM', 20, 17, 7); txt(g, 'GND', 50, 17, 7); } }).broches(); b.puce(66, 12, 30, 28, 'D4184', { n: 3 }); b.bornier(52, 58, 52, 26, 2); b.voyant('alim', 36, 40, 4, HAUT + 2, '#ff4236'); },
  relais(b) { b.pcb({ fond: '#1c5a9c', noms: false, dessin: g => ['VCC', 'GND', 'IN'].forEach((t, i) => txt(g, t, 12, 20 + i * 20, 6, 'left')) }).broches(); b.box(34, 12, 56, 56, HAUT, 66, '#2a78e4', 'brill', 3).face(34, 12, 56, 56, HAUT + 66.6, g => { g.fillStyle = '#fff'; g.textBaseline = 'middle'; txt(g, 'RELAIS', 62, 34, 9); txt(g, '5 V · 10 A', 62, 48, 7, 'center', 500); }); b.voyant('alim', 24, 72, 4, HAUT + 2, '#35e06a'); },
  buzzer(b) { b.box(-4, 56, 68, 28, 0, 14, '#17191c', 'plast', 3); b.cyl(30, 30, 28, 0, 58, '#1c1d20', 'plast').cyl(30, 30, 7, 58, .8, '#050506', 'mat').tore(30, 30, 58, 24, 2, '#2b2d31', 'plast'); b.broches(undefined, { z: 14 }); },
  hcsr04(b) {
    b.pcb({ fond: '#1b5fb8', noms: false, dessin: g => { txt(g, 'HC-SR04', 75, 52, 7.5); ['VCC', 'TRIG', 'ECHO', 'GND'].forEach((t, i) => txt(g, t, 45 + i * 20, 66, 5.2)); } }).broches();
    for (const x of [30, 120]) b.cyl(x, 26, 31, HAUT, 56, ACIER, 'metal').cyl(x, 26, 26, HAUT + 56, .8, '#2b2d30', 'mat').tore(x, 26, HAUT + 56, 28, 3, '#dfe1e3', 'metal').cyl(x, 26, 10, HAUT + 56, 2, '#6f7276', 'metal');
    b.box(64, 8, 22, 12, HAUT, 9, ACIER, 'metal', 5);
  },
  dht22(b) { b.pcb({ fond: '#17191c', noms: false, dessin: g => ['VCC', 'DATA', '', 'GND'].forEach((t, i) => txt(g, t, [10, 30, 50, 62][i], 86, 5)) }).broches(b.d.pins.filter(p => p.k !== 'nc')); b.box(6, 2, 58, 74, HAUT, 34, '#f3f1ea', 'plast', 4); for (let i = 0; i < 6; i++) for (let j = 0; j < 3; j++) b.box(12 + j * 16, 10 + i * 10, 12, 5, HAUT + 34, .7, '#9b9a94', 'mat'); },
  pir(b) { b.pcb({ fond: '#1f7a45', dessin: g => txt(g, 'PIR', 45, 78, 7) }).broches(); b.box(8, 0, 74, 72, HAUT, 10, '#f3f1ea', 'plast', 4); b.geo(new THREE.SphereGeometry(34, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2).rotateX(Math.PI / 2).translate(b.X(45), b.Y(36), HAUT + 10), '#f7f5ee', 'brill'); },
  potar(b) { b.pcb({ fond: '#17191c', dessin: null }).broches(); b.box(12, 0, 56, 52, HAUT, 34, '#2b6fd8', 'plast', 4).cyl(40, 26, 22, HAUT + 34, 6, ACIER, 'metal'); b.mobile('bouton', 40, 26, HAUT + 40, p => p.cyl(0, 0, 18, 0, 40, '#2a2b2f', 'plast', 16).box(-1.5, -16, 3, 14, 40, 1, '#f4f1e8', 'mat')); },
  bouton(b) { b.box(-12, 8, 84, 44, 0, 14, '#17191c', 'plast', 4).box(9, 9, 42, 42, 14, 22, '#2a2b2f', 'plast', 3); b.broches(undefined, { z: 14 }); b.mobile('touche', 30, 30, 36, p => p.cyl(0, 0, 15, 0, 16, '#d9572a', 'brill').cyl(0, 0, 12, 16, 1, '#e8703f', 'brill')); },
  ldr(b) { b.pcb({ fond: '#17191c', noms: false }).broches(); b.cyl(20, 24, 17, HAUT, 16, '#e6d9b8', 'brill'); for (let i = 0; i < 5; i++) b.box(9 + (i % 2) * 2, 13 + i * 5, 20, 2, HAUT + 16, .6, '#a8461c', 'mat'); },
  hx711(b) { b.pcb({ fond: '#1f7a45', dessin: g => txt(g, 'HX711', 55, 94, 9) }).broches(); b.puce(32, 38, 46, 30, 'HX711', { n: 8 }); b.cms(36, 78).cms(56, 78); },
  cellule(b) {
    b.box(0, 8, 170, 42, 6, 40, '#c4c8cc', 'metal', 3); for (const x of [16, 34, 136, 154]) b.cyl(x, 29, 6, 46, .8, '#3a3c40', 'mat'); b.box(64, 12, 42, 34, 46, 4, '#f3f1ea', 'plast', 8); b.box(38, 70, 84, 20, 0, 20, NOIR, 'plast', 2);
    for (const p of b.d.pins) { b.tube([[85, 44, 48], [(85 + p.x) / 2, 58, 34], [p.x, 72, 16]], 2.6, { rouge: '#d3302b', noir: '#1c1c1e', blanc: '#ecebe6', vert: '#2e9e4f' }[p.id], 'plast'); b.box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 20, 36, OR, 'metal'); b.zp[p.id] = 22; }
  },
  led(b) {
    const c = COUL_LED[b.props.couleur] || COUL_LED.rouge;
    b.pcb({ fond: '#17191c', noms: false, dessin: g => { txt(g, '+', 10, 52, 11); txt(g, '−', 30, 52, 11); } }).broches(); b.cyl(20, 22, 18, HAUT, 5, c, 'brill');
    b.voyant('led', 20, 22, 15, HAUT + 5, c, new THREE.LatheGeometry([[15, 0], [15, 20], [14.2, 25], [11.8, 30], [7.6, 33.6], [0, 35]].map(p => new THREE.Vector2(...p)), 28).rotateX(Math.PI / 2));
  },
  neopixel(b) {
    b.geo(new THREE.ExtrudeGeometry((() => { const s = new THREE.Shape().absarc(0, 0, 56, 0, Math.PI * 2); s.holes.push(new THREE.Path().absarc(0, 0, 36, 0, Math.PI * 2, true)); return s; })(), { depth: EP, bevelEnabled: false, curveSegments: 40 }).translate(b.X(62), b.Y(55), Z), '#17191c', 'plast');
    b.box(-12, 22, 26, 66, Z, EP, '#17191c', 'plast', 4).broches(); for (let i = 0; i < 12; i++) { const a = i * Math.PI / 6 + .26, x = 62 + Math.cos(a) * 46, y = 55 + Math.sin(a) * 46; b.box(x - 6.5, y - 6.5, 13, 13, HAUT, 5, '#f7f5ee', 'plast', 1); b.voyant('p' + i, x, y, 4, HAUT + 6, new THREE.Color().setHSL(i / 12, .9, .55).getStyle()); }
  },
  oled(b) {
    b.pcb({ fond: '#17479a' }).broches(); b.box(2, 26, 116, 74, HAUT, 9, '#0b0c0e', 'brill', 2);
    b.dyn.ecran = b.face(8, 32, 104, 54, HAUT + 9.8, g => { g.fillStyle = '#05070a'; g.fillRect(8, 32, 104, 54); g.fillStyle = '#8fe4ff'; g.textBaseline = 'middle'; txt(g, 'ATELIER', 60, 52, 16); txt(g, '128 × 64', 60, 72, 9, 'center', 500); }, { rugueux: .2 }); b.dyn.ecran.material.color.set('#222');
  },
  resistance(b) {
    b.tube([[0, 10, 24], [10, 10, 27], [70, 10, 27], [80, 10, 24]], 1.8, ACIER).geo(new THREE.CapsuleGeometry(8, 30, 6, 16).rotateZ(Math.PI / 2).translate(0, 0, 27), '#dcc296', 'plast');
    const B = { '220 Ω': ['#c33', '#c33', '#7a4a21'], '330 Ω': ['#ee7a1c', '#ee7a1c', '#7a4a21'], '1 kΩ': ['#7a4a21', '#111', '#c33'], '4,7 kΩ': ['#e8bb1c', '#8a48b8', '#c33'], '10 kΩ': ['#7a4a21', '#111', '#ee7a1c'], '100 kΩ': ['#7a4a21', '#111', '#e8bb1c'] }[b.props.valeur] || ['#c33', '#c33', '#7a4a21'];
    B.concat(OR).forEach((c, i) => b.cylX([25, 32, 39, 52][i], 10, 27, 8.4, 3.4, c, i === 3 ? 'metal' : 'plast')); plots(b);
  },
  diode(b) { b.tube([[0, 10, 24], [10, 10, 27], [70, 10, 27], [80, 10, 24]], 1.8, ACIER).cylX(24, 10, 27, 8.5, 34, NOIR, 'plast').cylX(27, 10, 27, 8.8, 5, '#d8dadc', 'plast'); plots(b); },
  condo(b) { b.box(-6, 56, 52, 28, 0, 14, '#17191c', 'plast', 3).cyl(20, 26, 17, 0, 62, '#1d3f97', 'brill').cyl(20, 26, 14, 62, .8, ACIER, 'metal').box(31, 16, 6.5, 20, 4, 54, '#cdd3dd', 'plast'); b.broches(undefined, { z: 14 }); },
  alim(b) {
    b.box(0, 2, 78, 56, 0, 50, '#26282c', 'plast', 6).face(6, 8, 66, 44, 51.8, g => { g.fillStyle = '#f4f1e8'; g.textBaseline = 'middle'; txt(g, 'ALIMENTATION', 39, 20, 7); txt(g, b.props.tension || '5 V', 39, 38, 15); });
    b.box(76, 8, 26, 44, 0, 20, '#2c8a56', 'plast', 2); for (const p of b.d.pins) { b.box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 20, 36, OR, 'metal'); b.box(p.x - 9, p.y - 7, 18, 14, 20, 2, p.id === '+' ? '#d3302b' : '#1c1c1e', 'plast'); b.zp[p.id] = 22; } b.voyant('alim', 66, 46, 3.4, 53, '#35e06a');
  },
  mini560(b) { b.pcb({ fond: '#17191c', noms: false, dessin: g => { txt(g, 'IN', 20, 17, 7); txt(g, '5 V OUT', 70, 17, 7); } }).broches(); b.box(60, 24, 36, 34, HAUT, 24, '#55585d', 'mat', 4); b.puce(16, 28, 24, 18, '560', { n: 4 }); },
  rails(b) {
    const Y = { '12V': 16, '5V': 32, '3V3': 48, GND: 64 };
    b.pcb({ fond: '#a9884f', noms: false, dessin: g => {
      g.fillStyle = 'rgba(70,45,12,.55)'; for (let x = 10; x < b.d.w; x += 10) for (let y = 8; y <= 72; y += 8) { g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill(); }
      for (const p of b.d.pins) { g.strokeStyle = COUL_RAILS[p.rail]; g.lineWidth = 2; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(p.x, Y[p.rail]); g.stroke(); }
    } });
    for (const [r, y] of Object.entries(Y)) b.cylX(10, y, HAUT + 3, 3.6, b.d.w - 20, COUL_RAILS[r], 'plast', 10);
    b.broches(); for (const x0 of [14, b.d.w / 2 - 20, b.d.w - 56]) b.box(x0, 9, 42, 62, HAUT + 6, 2, '#f4f1e8', 'plast', 3).face(x0, 9, 42, 62, HAUT + 8.4, g => { g.textBaseline = 'middle'; for (const [r, y] of Object.entries(Y)) { g.fillStyle = COUL_RAILS[r]; txt(g, { '12V': '12 V', '5V': '5 V', '3V3': '3,3 V', GND: 'GND' }[r], x0 + 21, y, 11, 'center', 800); } });
  },
};
function plots(b) { for (const p of b.d.pins) { b.box(p.x - 9, p.y - 9, 18, 18, 0, 20, NOIR, 'plast', 2).box(p.x - 2.6, p.y - 2.6, 5.2, 5.2, 20, 36, OR, 'metal'); b.zp[p.id] = 22; } }

/* { groupe, zp: {broche: hauteur du connecteur}, dyn } */
export function modele(type, props = {}) {
  const d = CATALOGUE[type], b = new Piece(d); b.props = props || {};
  FAIRE[type](b); b.fermer();
  return { groupe: b.groupe, zp: b.zp, dyn: b.dyn };
}
export const MODELES = Object.keys(FAIRE);
export function liberer(groupe) { groupe.traverse(o => { if (o.isSprite) o.material.dispose(); else if (o.isMesh) { o.geometry.dispose(); if (o.userData.propre) { o.material.map?.dispose(); o.material.dispose(); } } }); }
