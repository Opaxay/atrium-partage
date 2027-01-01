/* Atelier circuits — la logique du montage (l'établi en 3D est dans lab.js / etabli.js, les volumes dans modeles.js) :
   géométrie des broches, déduction du brochage (résistances traversées), vérifications et plan SVG de secours. Atrium vérifie le montage (court-circuit, LED sans résistance, entrée seule de l'ESP32, I2C, masses…)
   et tient à jour le bloc « broches + objets + init » d'un squelette Arduino/C++, sans toucher au code écrit à la main. */
import { CATALOGUE } from './composants.js';

const NS = 'http://www.w3.org/2000/svg';
const G = 10;
export const snap = v => Math.round(v / G) * G;
const COULEURS_FIL = ['#3EF0E2', '#FFD43B', '#3D8BFF', '#3FD468', '#C77DFF', '#FF7AB6', '#F2F4F7', '#F2994A', '#E5484D', '#4A4F55'];
export const DEBUT = '// ===== ATELIER · DÉBUT DU BLOC AUTO (régénéré depuis le câblage : ne pas modifier entre ces deux lignes) =====';
const FIN = '// ===== ATELIER · FIN DU BLOC AUTO =====';
export const NOMS_CARTE = { esp32: 'ESP32 DevKit V1', uno: 'Arduino Uno R3', nano: 'Arduino Nano' };

function s(tag, attrs, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) el.setAttribute(k, v);
  for (const c of kids.flat()) if (c != null) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}
export const rid = () => Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6);
export const ident = t => (String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').replace(/^(\d)/, '_$1') || 'composant').slice(0, 32);

/* ---------- géométrie ---------- */
export function pinPos(c, p) {
  const d = CATALOGUE[c.type], cx = d.w / 2, cy = d.h / 2, r = ((c.rot || 0) % 360) * Math.PI / 180;
  const x = p.x - cx, y = p.y - cy, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r));
  return { x: c.x + cx + x * co - y * si, y: c.y + cy + x * si + y * co };
}
export const pinDe = (c, id) => CATALOGUE[c.type]?.pins.find(p => p.id === id);
/* sens de sortie d'une broche (vers l'extérieur du composant), rotation comprise */
export function sortie(c, p) {
  const d = CATALOGUE[c.type];
  let v = p.x <= 0 ? [-1, 0] : p.x >= d.w ? [1, 0] : p.y <= 0 ? [0, -1] : [0, 1];
  const r = ((c.rot || 0) % 360) * Math.PI / 180, co = Math.round(Math.cos(r)), si = Math.round(Math.sin(r));
  return { x: v[0] * co - v[1] * si, y: v[0] * si + v[1] * co };
}
export function boiteComp(c) {
  const d = CATALOGUE[c.type], tourne = (c.rot || 0) % 180 !== 0, w = tourne ? d.h : d.w, hh = tourne ? d.w : d.h;
  const cx = c.x + d.w / 2, cy = c.y + d.h / 2;
  return { x0: cx - w / 2, x1: cx + w / 2, y0: cy - hh / 2, y1: cy + hh / 2 };
}
/* Tracé orthogonal qui sort de chaque broche du bon côté (un fil ne passe plus sous la carte) :
   3 segments quand c'est possible, sinon détour par-dessous (5 segments). Renvoie le chemin et la poignée du coude. */
function trace(ca, pa, cb, pb, w) {
  const a = pinPos(ca, pa), b = pinPos(cb, pb), da = sortie(ca, pa), db = sortie(cb, pb), E = 16;
  const borne = (pt, d, axe) => d[axe] > 0 ? [pt[axe] + E, Infinity] : d[axe] < 0 ? [-Infinity, pt[axe] - E] : [-Infinity, Infinity];
  const inter = (r1, r2) => [Math.max(r1[0], r2[0]), Math.min(r1[1], r2[1])];
  const clamp = (v, r) => Math.min(r[1], Math.max(r[0], v));
  if (da.x && db.x) {   // deux sorties horizontales
    const r = inter(borne(a, da, 'x'), borne(b, db, 'x'));
    if (r[0] <= r[1]) { const m = snap(clamp(w.mx ?? (a.x + b.x) / 2, r)); return { d: `M${a.x} ${a.y}H${m}V${b.y}H${b.x}`, h: { x: m, y: (a.y + b.y) / 2, axe: 'mx' } }; }
    const ba = boiteComp(ca), bb = boiteComp(cb), y = w.my ?? snap(Math.max(ba.y1, bb.y1) + 24);
    const xa = a.x + E * da.x, xb = b.x + E * db.x;
    return { d: `M${a.x} ${a.y}H${xa}V${y}H${xb}V${b.y}H${b.x}`, h: { x: (xa + xb) / 2, y, axe: 'my' } };
  }
  if (da.y && db.y) {   // deux sorties verticales
    const r = inter(borne(a, da, 'y'), borne(b, db, 'y'));
    if (r[0] <= r[1]) { const m = snap(clamp(w.my ?? (a.y + b.y) / 2, r)); return { d: `M${a.x} ${a.y}V${m}H${b.x}V${b.y}`, h: { x: (a.x + b.x) / 2, y: m, axe: 'my' } }; }
    const ba = boiteComp(ca), bb = boiteComp(cb), x = w.mx ?? snap(Math.max(ba.x1, bb.x1) + 24);
    const ya = a.y + E * da.y, yb = b.y + E * db.y;
    return { d: `M${a.x} ${a.y}V${ya}H${x}V${yb}H${b.x}V${b.y}`, h: { x, y: (ya + yb) / 2, axe: 'mx' } };
  }
  // une sortie horizontale, une verticale : coude unique si les deux sorties le permettent, sinon on s'écarte des deux
  const [h1, v1, dh, dv, inv] = da.x ? [a, b, da, db, false] : [b, a, db, da, true];
  let d;
  const okH = dh.x > 0 ? v1.x >= h1.x + E : v1.x <= h1.x - E, okV = dv.y > 0 ? h1.y >= v1.y + E : h1.y <= v1.y - E;
  if (okH && okV) d = [h1, { x: v1.x, y: h1.y }, v1];
  else { const xh = okH ? (w.mx ?? (h1.x + v1.x) / 2) : h1.x + E * dh.x, yv = v1.y + E * dv.y; d = [h1, { x: snap(xh), y: h1.y }, { x: snap(xh), y: yv }, { x: v1.x, y: yv }, v1]; }
  if (inv) d.reverse();
  return { d: 'M' + d.map(p => `${p.x} ${p.y}`).join('L'), h: d.length > 3 ? { x: d[1].x, y: (d[1].y + d[2].y) / 2, axe: 'mx' } : null };
}

/* ======================= analyse du montage ======================= */
export function analyser(circuit) {
  const comps = (circuit.composants || []).filter(c => CATALOGUE[c.type]);
  const parId = Object.fromEntries(comps.map(c => [c.id, c]));
  const fils = (circuit.fils || []).filter(f => parId[f.a?.c] && parId[f.b?.c] && pinDe(parId[f.a.c], f.a.p) && pinDe(parId[f.b.c], f.b.p));
  const cle = (c, p) => c + ':' + p;
  const uf = () => { const par = {}; const f = x => (par[x] ??= x) === x ? x : (par[x] = f(par[x])); return { f, u: (a, b) => { par[f(a)] = f(b); } }; };
  const strict = uf(), passe = uf();
  for (const w of fils) { strict.u(cle(w.a.c, w.a.p), cle(w.b.c, w.b.p)); passe.u(cle(w.a.c, w.a.p), cle(w.b.c, w.b.p)); }
  for (const c of comps) if (CATALOGUE[c.type].passe) passe.u(cle(c.id, '1'), cle(c.id, '2'));   // un signal traverse une résistance
  for (const c of comps) for (const pont of CATALOGUE[c.type].ponts || []) for (const id of pont.slice(1)) { strict.u(cle(c.id, pont[0]), cle(c.id, id)); passe.u(cle(c.id, pont[0]), cle(c.id, id)); }   // rails d'une plaque

  const carte = comps.find(c => CATALOGUE[c.type].carte) || null;
  const dCarte = carte && CATALOGUE[carte.type];
  const tous = comps.flatMap(c => CATALOGUE[c.type].pins.map(p => ({ c, p, k: cle(c.id, p.id) })));
  const groupe = (u, k) => tous.filter(x => u.f(x.k) === u.f(k));
  const relie = k => fils.some(w => cle(w.a.c, w.a.p) === k || cle(w.b.c, w.b.p) === k);
  const surCarte = (u, k) => carte ? groupe(u, k).filter(x => x.c === carte) : [];
  const avert = [];
  const ajoute = (niv, txt, c) => avert.push({ niv, txt, c: c?.id || null });

  if (!carte) ajoute('info', 'Pose une carte (ESP32, Uno ou Nano) : le brochage et le code partent d\'elle.');
  if (comps.filter(c => CATALOGUE[c.type].carte).length > 1) ajoute('warn', 'Plusieurs cartes : seule la première sert au code.');

  // court-circuit : alimentation et masse dans le même réseau
  const vus = new Set();
  for (const x of tous) {
    const r = strict.f(x.k); if (vus.has(r)) continue; vus.add(r);
    const g = groupe(strict, x.k);
    const alim = g.filter(y => ['v5', 'v3', 'vext', 'v5o'].includes(y.p.k)), masse = g.filter(y => y.p.k === 'gnd');
    if (alim.length && masse.length) ajoute('err', `Court-circuit : ${alim[0].c.nom}.${alim[0].p.lib} relié directement à la masse (${masse[0].c.nom}.GND).`, alim[0].c);
    const sources = new Set(alim.map(y => y.p.k === 'v3' ? '3,3 V' : y.p.k === 'vext' ? 'ext' : '5 V'));
    if (sources.size > 1) ajoute('err', `Deux tensions différentes reliées ensemble (${[...sources].join(' et ')}).`, alim[0].c);
  }

  const liaisons = {}, gpioUtil = {};
  for (const c of comps) {
    const d = CATALOGUE[c.type];
    if (d.carte) continue;
    liaisons[c.id] = {};
    for (const p of d.pins) {
      const k = cle(c.id, p.id);
      if (p.k === 'nc') continue;
      if (['vcc'].includes(p.k)) {
        const g = groupe(strict, k), src = g.find(y => ['v5', 'v3', 'vext', 'v5o'].includes(y.p.k));
        if (!relie(k)) ajoute('warn', `${c.nom} : ${p.lib} non alimenté.`, c);
        else if (!src) ajoute('warn', `${c.nom} : ${p.lib} ne rejoint aucune alimentation.`, c);
        else if (src.p.k === 'v3' && p.v === 5) ajoute('warn', `${c.nom} : prévu pour 5 V, alimenté en 3,3 V.`, c);
        else if (p.vmax && src.p.k === 'vext' && parseFloat(String(src.c.props?.tension || '').replace(',', '.')) > p.vmax) ajoute('err', `${c.nom} : ${p.lib} supporte ${String(p.vmax).replace('.', ',')} V au plus, il reçoit ${src.c.props.tension}. Passe par le 5 V.`, c);
        else if (src.p.k === 'v5' && c.type === 'servo' && c.props?.modele === 'MG996R') ajoute('warn', `${c.nom} : un MG996R tire jusqu'à 2,5 A, la carte ne suit pas. Alimentation séparée, masses reliées.`, c);
        if (src) liaisons[c.id][p.id] = { alim: src.p.k === 'v3' ? '3,3 V' : src.p.k === 'vext' ? (src.c.props?.tension || 'externe') : '5 V', de: `${src.c.nom}.${src.p.lib}` };
        continue;
      }
      if (p.k === 'gnd') {
        const g = groupe(strict, k);
        if (!relie(k)) ajoute('warn', `${c.nom} : masse (GND) non reliée.`, c);
        else if (!g.some(y => y.p.k === 'gnd' && y.c !== c)) ajoute('warn', `${c.nom} : la masse ne rejoint ni la carte ni une alimentation.`, c);
        continue;
      }
      if (['vext', 'v5o', 'p'].includes(p.k)) continue;
      // broche de signal : quelle broche de la carte ?
      const bp = surCarte(passe, k);
      if (!bp.length) { if (carte) ajoute(relie(k) ? 'info' : 'warn', `${c.nom} : ${p.lib} n'arrive à aucune broche de la carte.`, c); continue; }
      const b = bp.find(y => y.p.gpio != null) || bp[0];
      if (b.p.gpio == null) { ajoute('err', `${c.nom} : ${p.lib} (signal) relié à ${b.p.lib} de la carte, qui n'est pas une broche d'entrée/sortie.`, c); continue; }
      const sortie = ['out', 'pwm'].includes(p.k);
      liaisons[c.id][p.id] = { broche: b.p, nom: b.p.lib, code: carte.type === 'esp32' ? String(b.p.gpio) : b.p.code };
      (gpioUtil[b.p.gpio] ||= []).push({ c, p, sortie });
      if (b.p.k === 'in' && sortie) ajoute('err', `${c.nom} : ${b.p.lib} (GPIO ${b.p.gpio}) est une entrée seule sur l'ESP32, elle ne peut pas piloter ${p.lib}.`, c);
      if (p.k === 'adc' && !b.p.adc) ajoute('err', `${c.nom} : lecture analogique sur ${b.p.lib}, qui n'a pas de convertisseur (ADC). Prends ${carte.type === 'esp32' ? 'D32–D35, VP ou VN' : 'A0–A5'}.`, c);
      if (p.k === 'adc' && carte.type === 'esp32' && b.p.adc === 2) ajoute('info', `${c.nom} : ${b.p.lib} est sur l'ADC2 de l'ESP32, illisible quand le Wi-Fi tourne. D32–D35 / VP / VN sont sûres.`, c);
      if (b.p.strap) ajoute('info', `${c.nom} : ${b.p.lib} (GPIO ${b.p.gpio}) sert au démarrage de l'ESP32 ; si la carte ne démarre plus, change de broche.`, c);
      if (b.p.serie) ajoute('warn', `${c.nom} : ${b.p.lib} est la liaison série USB (Serial), conflit au téléversement.`, c);
      if (p.k === 'sda' && carte.type !== 'esp32' && !b.p.sda) ajoute('err', `${c.nom} : SDA doit aller sur A4 (ou SDA) sur ${dCarte.nom}.`, c);
      if (p.k === 'scl' && carte.type !== 'esp32' && !b.p.scl) ajoute('err', `${c.nom} : SCL doit aller sur A5 (ou SCL) sur ${dCarte.nom}.`, c);
      if (p.k === 'pwm' && c.type === 'l298n' && carte.type !== 'esp32' && !b.p.pwm) ajoute('warn', `${c.nom} : ${p.lib} sur ${b.p.lib}, sans PWM sur cette carte (prends 3, 5, 6, 9, 10 ou 11) : vitesse tout ou rien.`, c);
    }
    // LED : résistance en série ?
    if (c.type === 'led') {
      const a = cle(c.id, 'A'), kk = cle(c.id, 'K');
      const directA = surCarte(strict, a).length > 0, directK = groupe(strict, kk).some(y => y.p.k === 'gnd' && y.c !== c);
      if (relie(a) && directA && directK) ajoute('err', `${c.nom} : aucune résistance en série, la LED et la broche risquent de griller (220–330 Ω).`, c);
      const inv = surCarte(passe, kk).find(y => y.p.gpio != null);
      if (inv) ajoute('warn', `${c.nom} : la cathode (−) va sur une broche et l'anode ailleurs : la LED est peut-être à l'envers.`, c);
    }
    if (c.type === 'pompe' && c.props?.diode === 'aucune') ajoute('warn', `${c.nom} : sans diode de roue libre (1N5819 entre + et −, bague côté +), le MOSFET prend la surtension à chaque arrêt.`, c);
    if (c.type === 'bouton' && liaisons[c.id]['1'] && !groupe(passe, cle(c.id, '2')).some(y => ['gnd', 'v5', 'v3'].includes(y.p.k)))
      ajoute('warn', `${c.nom} : l'autre patte du bouton doit aller à la masse (GND) pour le mode INPUT_PULLUP.`, c);
  }
  for (const [g, l] of Object.entries(gpioUtil)) {
    const sorties = l.filter(x => x.sortie && !x.p.partage);
    if (sorties.length > 1) ajoute('warn', `GPIO ${g} pilote plusieurs sorties à la fois (${sorties.map(x => x.c.nom).join(', ')}).`, sorties[0].c);
  }
  const alims = comps.filter(c => CATALOGUE[c.type].source);
  for (const a of alims) {
    if (carte && relie(cle(a.id, '-')) && !groupe(strict, cle(a.id, '-')).some(y => y.c === carte && y.p.k === 'gnd'))
      ajoute('warn', `${a.nom} : la masse (−) de l'alimentation n'est pas reliée au GND de la carte. Masses communes obligatoires.`, a);
  }
  return { carte, comps, fils, liaisons, avert, groupe: k => groupe(strict, k), groupePasse: k => groupe(passe, k) };
}

/* ======================= génération du code Arduino ======================= */
export function genererBloc(circuit, projet) {
  const an = analyser(circuit);
  const esp = an.carte?.type === 'esp32';
  const inc = new Set(), consts = [], objets = [], init = [], aides = [], exemples = [];
  const nomsVus = new Set(), eep = {};
  for (const c of an.comps) {
    const d = CATALOGUE[c.type];
    if (d.carte || !an.liaisons[c.id]) continue;
    let n = ident(c.nom); while (nomsVus.has(n)) n += '_2'; nomsVus.add(n);
    const L = an.liaisons[c.id], N = n.toUpperCase();
    const pin = id => { const x = L[id]; if (!x?.code) return null; const k = `PIN_${N}${d.pins.filter(p => !['vcc', 'gnd', 'nc', 'p', 'vext', 'v5o'].includes(p.k)).length > 1 ? '_' + ident(id).toUpperCase() : ''}`;
      if (!consts.some(l => l.startsWith(`constexpr uint8_t ${k} `))) consts.push(`constexpr uint8_t ${k} = ${x.code}; `.padEnd(44) + `// ${d.nom} « ${c.nom} » · ${pinDe(c, id).lib} → ${x.nom}${esp && x.broche.gpio != null ? '' : ''}`);
      return k; };
    const manque = ids => { const m = ids.filter(id => !L[id]?.code); if (m.length) objets.push(`// ⚠ ${c.nom} : ${m.join(', ')} non relié${m.length > 1 ? 's' : ''} à la carte`); return m.length > 0; };
    switch (c.type) {
      case 'servo': { if (manque(['SIG'])) break; const P = pin('SIG'); inc.add(esp ? '#include <ESP32Servo.h>   // bibliothèque « ESP32Servo »' : '#include <Servo.h>');
        objets.push(`Servo ${n};`); init.push(esp ? `${n}.attach(${P}, 500, 2400);   // impulsions 0,5–2,4 ms` : `${n}.attach(${P});`); exemples.push(`// ${n}.write(90);   // angle 0–180°`); break; }
      case 'led': case 'relais': case 'buzzer': { const id = { led: 'A', relais: 'IN', buzzer: '+' }[c.type]; if (manque([id])) break; const P = pin(id);
        init.push(`pinMode(${P}, OUTPUT);`);
        if (c.type === 'led') exemples.push(`digitalWrite(${P}, (millis() / 500) % 2);   // ${c.nom} clignote`);
        if (c.type === 'relais') exemples.push(`// digitalWrite(${P}, HIGH);   // ${c.nom} : relais collé`);
        if (c.type === 'buzzer') exemples.push(`// tone(${P}, 2000, 80);   // ${c.nom} : bip`); break; }
      case 'bouton': { if (manque(['1'])) break; const P = pin('1'); init.push(`pinMode(${P}, INPUT_PULLUP);`);
        aides.push(`bool ${n}Appuye() { return digitalRead(${P}) == LOW; }   // appui = LOW (pull-up interne)`); exemples.push(`if (${n}Appuye()) Serial.println("${c.nom} appuyé");`); break; }
      case 'pir': { if (manque(['OUT'])) break; const P = pin('OUT'); init.push(`pinMode(${P}, INPUT);`);
        aides.push(`bool ${n}Detecte() { return digitalRead(${P}) == HIGH; }`); break; }
      case 'potar': case 'ldr': { const id = c.type === 'potar' ? 'SIG' : '1'; if (manque([id])) break; const P = pin(id);
        aides.push(`int ${n}Lire() { return analogRead(${P}); }   // 0–${esp ? 4095 : 1023}`); exemples.push(`// Serial.println(${n}Lire());`); break; }
      case 'hcsr04': { if (manque(['TRIG', 'ECHO'])) break; const T = pin('TRIG'), E = pin('ECHO');
        init.push(`pinMode(${T}, OUTPUT);`, `pinMode(${E}, INPUT);`);
        aides.push(`float ${n}Cm() {\n  digitalWrite(${T}, LOW); delayMicroseconds(2);\n  digitalWrite(${T}, HIGH); delayMicroseconds(10);\n  digitalWrite(${T}, LOW);\n  unsigned long t = pulseIn(${E}, HIGH, 30000UL);   // 30 ms ≈ 5 m\n  return t ? t * 0.0343f / 2 : -1;\n}`);
        exemples.push(`// Serial.printf("%.1f cm\\n", ${n}Cm());`);
        if (esp) objets.push(`// ⚠ ${c.nom} : ECHO sort en 5 V, pont diviseur (1 kΩ / 2 kΩ) conseillé vers l'ESP32 (3,3 V)`); break; }
      case 'dht22': { if (manque(['DATA'])) break; const P = pin('DATA'); inc.add('#include <DHT.h>   // bibliothèque « DHT sensor library »');
        objets.push(`DHT ${n}(${P}, DHT22);`); init.push(`${n}.begin();`); exemples.push(`// float t = ${n}.readTemperature(), hum = ${n}.readHumidity();`); break; }
      case 'oled': { if (manque(['SDA', 'SCL'])) break; const SDA = pin('SDA'), SCL = pin('SCL');
        inc.add('#include <Wire.h>'); inc.add('#include <Adafruit_GFX.h>'); inc.add('#include <Adafruit_SSD1306.h>   // bibliothèque « Adafruit SSD1306 »');
        objets.push(`Adafruit_SSD1306 ${n}(128, 64, &Wire, -1);`);
        init.push(esp ? `Wire.begin(${SDA}, ${SCL});` : `Wire.begin();   // I2C matériel : A4 (SDA), A5 (SCL)`,
          `if (!${n}.begin(SSD1306_SWITCHCAPVCC, 0x3C)) Serial.println(F("${c.nom} : écran introuvable (adresse 0x3C ?)"));`,
          `${n}.clearDisplay(); ${n}.setTextColor(SSD1306_WHITE); ${n}.setTextSize(1);`, `${n}.setCursor(0, 0); ${n}.println(F("${(projet || 'Atelier').replace(/[^\w ÀÂÄÇÉÈÊËÎÏÔÖÙÛÜàâäçéèêëîïôöùûü'-]/g, '').slice(0, 20)}")); ${n}.display();`); break; }
      case 'neopixel': { if (manque(['DIN'])) break; const P = pin('DIN'); inc.add('#include <Adafruit_NeoPixel.h>   // bibliothèque « Adafruit NeoPixel »');
        objets.push(`Adafruit_NeoPixel ${n}(${parseInt(c.props?.leds) || 12}, ${P}, NEO_GRB + NEO_KHZ800);`);
        init.push(`${n}.begin(); ${n}.setBrightness(40); ${n}.show();`);
        exemples.push(`// ${n}.setPixelColor(0, ${n}.Color(0, 255, 220)); ${n}.show();`); break; }
      case 'l298n': {
        const ids = ['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'].filter(id => L[id]?.code); if (!ids.length) { manque(['IN1']); break; }
        const P = Object.fromEntries(ids.map(id => [id, pin(id)]));
        init.push(...ids.map(id => `pinMode(${P[id]}, OUTPUT);`));
        for (const [m, a, b, en] of [['A', 'IN1', 'IN2', 'ENA'], ['B', 'IN3', 'IN4', 'ENB']]) {
          if (!P[a] || !P[b]) continue;
          aides.push(`void ${n}Moteur${m}(int vitesse) {   // −255 (arrière) … 255 (avant), 0 = arrêt\n  digitalWrite(${P[a]}, vitesse > 0);\n  digitalWrite(${P[b]}, vitesse < 0);\n  ${P[en] ? `analogWrite(${P[en]}, constrain(abs(vitesse), 0, 255));` : `// ${en} non relié : laisse le cavalier ${en} sur le module (vitesse maximale)`}\n}`);
        }
        break; }
      case 'drv8833': {
        const ids = ['IN1', 'IN2', 'IN3', 'IN4'].filter(id => L[id]?.code); if (!ids.length) { manque(['IN1']); break; }
        const P = Object.fromEntries(ids.map(id => [id, pin(id)]));
        init.push(...ids.map(id => `analogWrite(${P[id]}, 0);`));
        if (L.EEP?.code) {
          const deja = eep[L.EEP.code];
          if (deja) objets.push(`// ${c.nom} : EEP partagée avec ${deja} (même broche ${L.EEP.nom}), réveil commun`);
          else { const E = pin('EEP'); eep[L.EEP.code] = c.nom;
            init.push(`pinMode(${E}, OUTPUT); digitalWrite(${E}, LOW);   // drivers en veille au démarrage`);
            aides.push(`void driversActifs(bool actifs) { digitalWrite(${E}, actifs ? HIGH : LOW); }   // EEP : HIGH = drivers réveillés`); }
        } else objets.push(`// ⚠ ${c.nom} : EEP non reliée, le driver reste en veille (EEP à relier à une broche ou au 3,3 V)`);
        for (const [a, b, oa] of [['IN1', 'IN2', 'OUT1'], ['IN3', 'IN4', 'OUT3']]) {
          if (!P[a] || !P[b]) continue;
          const mot = an.groupe(c.id + ':' + oa).find(y => y.c !== c && ['moteur', 'pompe'].includes(y.c.type))?.c;
          const fn = mot ? ident(mot.nom) : `${n}_${oa === 'OUT1' ? 'a' : 'b'}`;
          aides.push(`void ${fn}(int vitesse) {   // −255 (arrière) … 255 (avant), 0 = roue libre · ${c.nom} ${oa}/${oa === 'OUT1' ? 'OUT2' : 'OUT4'}\n  vitesse = constrain(vitesse, -255, 255);\n  analogWrite(${P[a]}, vitesse > 0 ? vitesse : 0);\n  analogWrite(${P[b]}, vitesse < 0 ? -vitesse : 0);\n}`);
        }
        break; }
      case 'hx711': { if (manque(['DT', 'SCK'])) break; const DT = pin('DT'), SCK = pin('SCK');
        inc.add('#include <HX711.h>   // bibliothèque « HX711 » (Bogdan Necula)');
        objets.push(`HX711 ${n};`, `float ECHELLE_${N} = 1.0f;   // ${c.nom} : à calibrer (lecture brute ÷ masse connue en g)`);
        init.push(`${n}.begin(${DT}, ${SCK});`, `${n}.set_scale(ECHELLE_${N});`, `${n}.tare();   // ${c.nom} : plateau vide au démarrage`);
        aides.push(`float ${n}Grammes() { return ${n}.wait_ready_timeout(200) ? ${n}.get_units(5) : NAN; }   // NAN si la carte ne répond pas`);
        exemples.push(`// Serial.printf("${c.nom} : %.1f g\\n", ${n}Grammes());`); break; }
      case 'mosfet': { if (manque(['PWM'])) break; const P = pin('PWM');
        const charge = an.groupe(c.id + ':OUT-').find(y => y.c !== c && ['moteur', 'pompe'].includes(y.c.type))?.c;
        const fn = charge ? ident(charge.nom) : `${n}Puissance`;
        init.push(`analogWrite(${P}, 0);   // ${charge ? charge.nom : 'charge'} à l'arrêt`);
        aides.push(`void ${fn}(uint8_t puissance) { analogWrite(${P}, puissance); }   // 0 = arrêt … 255 = plein régime (${c.nom})`);
        break; }
      case 'stepper': { if (manque(['IN1', 'IN2', 'IN3', 'IN4'])) break; inc.add('#include <Stepper.h>');
        const [a, b, c2, d2] = ['IN1', 'IN2', 'IN3', 'IN4'].map(pin);
        objets.push(`Stepper ${n}(2048, ${a}, ${c2}, ${b}, ${d2});   // 28BYJ-48 : 2048 pas/tour, ordre IN1-IN3-IN2-IN4`);
        init.push(`${n}.setSpeed(10);   // tr/min (15 max)`); exemples.push(`// ${n}.step(512);   // un quart de tour`); break; }
    }
  }
  const lignes = [DEBUT,
    `// Carte : ${an.carte ? NOMS_CARTE[an.carte.type] : '(aucune carte posée)'} · ${an.comps.length} composant(s), ${an.fils.length} fil(s)`];
  if (inc.size) lignes.push('', ...inc);
  if (consts.length) lignes.push('', '// Broches', ...consts);
  if (objets.length) lignes.push('', ...objets);
  if (aides.length) lignes.push('', ...aides);
  lignes.push('', 'void atelierInit() {', ...(init.length ? init.map(l => '  ' + l) : ['  // rien à initialiser pour l\'instant']), '}', FIN);
  return { bloc: lignes.join('\n'), exemples, an };
}

export function genererCode(circuit, projet, ancien) {
  const { bloc, exemples, an } = genererBloc(circuit, projet);
  if (ancien && ancien.includes(DEBUT) && ancien.includes(FIN)) {
    const i = ancien.indexOf(DEBUT), j = ancien.indexOf(FIN) + FIN.length;
    return ancien.slice(0, i) + bloc + ancien.slice(j);
  }
  return [`// ${projet} — code de l'Atelier Atrium (Arduino / C++)`,
    `// Le bloc ci-dessous suit le câblage. Écris ton programme dans setup() et loop().`, '',
    bloc, '',
    'void setup() {',
    `  Serial.begin(${an.carte?.type === 'esp32' ? 115200 : 9600});`,
    '  atelierInit();',
    '}', '',
    'void loop() {',
    ...(exemples.length ? exemples.map(l => '  ' + l) : ['  // ton programme ici']),
    '  delay(20);',
    '}', ''].join('\n');
}

/* ======================= dessin SVG ======================= */
function dessinComposant(c, { interactif, sel, surbrillance }) {
  const d = CATALOGUE[c.type];
  const g = s('g', { class: 'cmp' + (sel ? ' sel' : '') + (d.carte ? ' carte' : ''), 'data-id': c.id,
    transform: `translate(${c.x} ${c.y}) rotate(${c.rot || 0} ${d.w / 2} ${d.h / 2})` });
  const corps = s('g', { class: 'corps' }); corps.innerHTML = d.dessin(c);   // chaînes constantes du catalogue
  g.append(s('rect', { class: 'hit', x: -4, y: -4, width: d.w + 8, height: d.h + 8, rx: 10 }), corps);
  if (sel) g.append(s('rect', { class: 'selr', x: -7, y: -7, width: d.w + 14, height: d.h + 14, rx: 12 }));
  for (const p of d.pins) {
    const vert = p.cote === 'h' || p.cote === 'b' || (p.y === d.h || p.y === 0) && p.x > 0 && p.x < d.w;
    if ((d.carte || interactif) && !d.sansEtiquettes) {
      const tx = p.cote === 'g' ? p.x + 9 : p.cote === 'd' ? p.x - 9 : p.x, ty = p.cote === 'h' ? p.y + 14 : p.cote === 'b' ? p.y - 8 : p.y + 3.5;
      if (d.carte) g.append(s('text', { class: 'plab', x: tx, y: ty, 'text-anchor': p.cote === 'g' ? 'start' : p.cote === 'd' ? 'end' : 'middle',
        transform: vert ? `rotate(-90 ${tx} ${ty - 3})` : null }, p.lib));
      else g.append(s('text', { class: 'plab mini', x: p.x + (p.x <= 0 ? -6 : p.x >= d.w ? 6 : 0), y: p.y + (p.y >= d.h ? 13 : p.y <= 0 ? -6 : -6),
        'text-anchor': p.x <= 0 ? 'end' : p.x >= d.w ? 'start' : 'middle' }, p.id));
    }
    const on = surbrillance?.has(c.id + ':' + p.id);
    g.append(s('circle', { class: 'pin' + (p.k === 'gnd' || p.rail === 'GND' ? ' gnd' : ['v5', 'v3', 'vcc', 'vext', 'v5o'].includes(p.k) || p.rail ? ' pwr' : '') + (on ? ' on' : ''),
      cx: p.x, cy: p.y, r: d.carte ? 5 : p.rail ? 3.5 : 4.5, 'data-c': c.id, 'data-p': p.id },
      s('title', null, `${c.nom} · ${p.lib}${p.gpio != null ? ` · GPIO ${p.gpio}` : ''}${p.k === 'in' ? ' · entrée seule' : ''}`)));
  }
  // nom du composant (texte saisi : textContent, jamais du HTML)
  const yNom = d.pins.some(p => p.y <= 0) ? d.h + 18 : -10;
  const ln = d.carte ? null : s('text', { class: 'cnom', x: d.w / 2, y: yNom, 'text-anchor': 'middle', transform: c.rot ? `rotate(${-c.rot} ${d.w / 2} ${yNom})` : null }, c.nom);
  if (ln) g.append(ln);
  else g.append(s('text', { class: 'cnom carte', x: d.w / 2, y: d.h + 22, 'text-anchor': 'middle' }, d.nom));
  return g;
}

function dessinFil(w, circuit, sel) {
  const ca = circuit.composants.find(c => c.id === w.a.c), cb = circuit.composants.find(c => c.id === w.b.c);
  const pa = ca && pinDe(ca, w.a.p), pb = cb && pinDe(cb, w.b.p);
  if (!pa || !pb) return null;
  const t = trace(ca, pa, cb, pb, w), dd = t.d;
  const g = s('g', { class: 'fil' + (sel ? ' sel' : ''), 'data-f': w.id },
    s('path', { class: 'f-o', d: dd }), s('path', { class: 'f-c', d: dd, stroke: w.couleur || COULEURS_FIL[0] }), s('path', { class: 'f-h', d: dd }));
  if (sel && t.h) g.append(s('circle', { class: 'f-poignee' + (t.h.axe === 'my' ? ' v' : ''), cx: t.h.x, cy: t.h.y, r: 6, 'data-axe': t.h.axe }));
  return g;
}

function defs() {
  const d = s('defs');
  d.innerHTML = `<pattern id="atl-peg" width="40" height="40" patternUnits="userSpaceOnUse">
      <rect width="40" height="40" fill="#1A1C1F"/>
      <rect x="8" y="4" width="4" height="12" rx="2" fill="#0B0C0E"/><rect x="28" y="24" width="4" height="12" rx="2" fill="#0B0C0E"/>
      <rect x="8.6" y="4.6" width="2.8" height="1.2" rx=".6" fill="#2A2D31"/><rect x="28.6" y="24.6" width="2.8" height="1.2" rx=".6" fill="#2A2D31"/></pattern>
    <radialGradient id="atl-glow" cx="50%" cy="100%" r="80%"><stop offset="0" stop-color="#3EF0E2" stop-opacity=".16"/><stop offset="1" stop-color="#3EF0E2" stop-opacity="0"/></radialGradient>`;
  return d;
}

/* aperçu statique (carte « Atelier circuits » de la vue projet) */
export function apercuCircuit(circuit) {
  const comps = (circuit?.composants || []).filter(c => CATALOGUE[c.type]);
  const svg = s('svg', { class: 'atl-circ-svg', viewBox: '0 0 300 170', preserveAspectRatio: 'xMidYMid meet' });
  svg.append(defs(), s('rect', { x: -5000, y: -5000, width: 10000, height: 10000, fill: 'url(#atl-peg)' }));
  if (!comps.length) { svg.append(s('rect', { x: -5000, y: -5000, width: 10000, height: 10000, fill: 'url(#atl-glow)' }), s('text', { x: 150, y: 90, 'text-anchor': 'middle', class: 'vide' }, 'Plan de câblage vide')); return svg; }
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
  for (const c of comps) { const b = boiteComp(c); x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0 - 20); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1 + 20); }   // boîte réelle, rotation comprise
  const m = 30; svg.setAttribute('viewBox', `${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`);
  const c2 = Object.assign({ fils: [] }, circuit, { composants: comps });
  for (const w of c2.fils) { const f = dessinFil(w, c2, false); if (f) svg.append(f); }
  for (const c of comps) svg.append(dessinComposant(c, { interactif: false }));
  return svg;
}
