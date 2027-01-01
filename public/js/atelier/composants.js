/* Atelier circuits — catalogue des composants : géométrie (px, grille de 10), broches et dessin SVG.
   Les dessins sont des chaînes constantes (aucune donnée saisie n'y entre ; les noms saisis passent par textContent).
   Types de broche (k) : gpio, in (entrée seule), en, v5 (5 V / VIN), v3 (3,3 V), gnd ; côté composant : sig, out, in, pwm, adc, sda, scl, vcc, gnd, p (passif). */

const rangee = (ids, x0, y0, dx, dy, extra = {}) => ids.map((id, i) => id && Object.assign({ id, x: x0 + i * dx, y: y0 + i * dy }, extra)).filter(Boolean);

/* ---------- cartes ---------- */
const ESP_G = ['EN', 'VP', 'VN', 'D34', 'D35', 'D32', 'D33', 'D25', 'D26', 'D27', 'D14', 'D12', 'D13', 'GND', 'VIN'];
const ESP_D = ['D23', 'D22', 'TX0', 'RX0', 'D21', 'D19', 'D18', 'D5', 'TX2', 'RX2', 'D4', 'D2', 'D15', 'GND2', '3V3'];
const ESP_INFO = {
  EN: { k: 'en' }, VP: { gpio: 36, k: 'in', adc: 1 }, VN: { gpio: 39, k: 'in', adc: 1 }, D34: { gpio: 34, k: 'in', adc: 1 }, D35: { gpio: 35, k: 'in', adc: 1 },
  D32: { gpio: 32, adc: 1 }, D33: { gpio: 33, adc: 1 }, D25: { gpio: 25, adc: 2 }, D26: { gpio: 26, adc: 2 }, D27: { gpio: 27, adc: 2 }, D14: { gpio: 14, adc: 2 },
  D12: { gpio: 12, adc: 2, strap: 1 }, D13: { gpio: 13, adc: 2 }, GND: { k: 'gnd', lib: 'GND' }, VIN: { k: 'v5' },
  D23: { gpio: 23 }, D22: { gpio: 22, scl: 1 }, TX0: { gpio: 1, serie: 1 }, RX0: { gpio: 3, serie: 1 }, D21: { gpio: 21, sda: 1 }, D19: { gpio: 19 }, D18: { gpio: 18 },
  D5: { gpio: 5, strap: 1 }, TX2: { gpio: 17 }, RX2: { gpio: 16 }, D4: { gpio: 4, adc: 2 }, D2: { gpio: 2, adc: 2, strap: 1 }, D15: { gpio: 15, adc: 2, strap: 1 },
  GND2: { k: 'gnd', lib: 'GND' }, '3V3': { k: 'v3' },
};
const NANO_G = ['D12', 'D11', 'D10', 'D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'GND', 'RST', 'RX0', 'TX1'];
const NANO_D = ['D13', '3V3', 'REF', 'A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', '5V', 'RST2', 'GND2', 'VIN'];
const UNO_H = ['SCL', 'SDA', 'AREF', 'GND3', 'D13', 'D12', 'D11', 'D10', 'D9', 'D8', null, 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0'];
const UNO_B = ['IOREF', 'RST', '3V3', '5V', 'GND', 'GND2', 'VIN', null, 'A0', 'A1', 'A2', 'A3', 'A4', 'A5'];
const PWM_AVR = [3, 5, 6, 9, 10, 11];
function infoAvr(id) {
  let m;
  if ((m = id.match(/^D(\d+)$/))) { const n = +m[1]; return { gpio: n, code: String(n), pwm: PWM_AVR.includes(n) ? 1 : 0, serie: n < 2 ? 1 : 0 }; }
  if ((m = id.match(/^A(\d)$/))) { const n = +m[1]; return n > 5 ? { gpio: 14 + n, code: 'A' + n, k: 'in', adc: 1 } : { gpio: 14 + n, code: 'A' + n, adc: 1, sda: n === 4 ? 1 : 0, scl: n === 5 ? 1 : 0 }; }
  if (/^GND/.test(id)) return { k: 'gnd', lib: 'GND' };
  if (id === '5V' || id === 'VIN') return { k: 'v5' };
  if (id === '3V3') return { k: 'v3' };
  if (id === 'SDA') return { gpio: 18, code: 'A4', sda: 1, alias: 'A4' };
  if (id === 'SCL') return { gpio: 19, code: 'A5', scl: 1, alias: 'A5' };
  if (/^RST/.test(id)) return { k: 'en', lib: 'RST' };
  return { k: 'nc' };
}
const enrichir = (pins, info) => pins.map(p => Object.assign({ k: 'gpio', lib: p.id }, info(p.id), p, { lib: info(p.id).lib || p.id }));

const PCB = (w, h, fond, liseré) => `<rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="8" fill="${fond}" stroke="${liseré}" stroke-width="1.5"/>`;
const TROUS_MONTAGE = (w, h) => [[12, 12], [w - 12, 12], [12, h - 12], [w - 12, h - 12]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="#0d0f11" stroke="#8a7a52" stroke-width="1.5"/>`).join('');

/* rails d'une plaque à souder : prises en haut et en bas, une sur quatre par rail (12 V, 5 V, 3,3 V, GND) ; toutes les prises d'un rail sont reliées (ponts) */
const RAILS = [['12V', '12 V', '#E5484D'], ['5V', '5 V', '#F2994A'], ['3V3', '3,3 V', '#FFD43B'], ['GND', 'GND', '#4A4F55']];
const RAILS_W = 1400, RAILS_H = 80, RAILS_Y = [16, 32, 48, 64];
function prisesRails() {
  const pins = [];
  for (let i = 0; 20 * (i + 1) < RAILS_W; i++) {
    const [r, lib] = RAILS[i % 4];
    pins.push({ id: `${r}·h${i}`, x: 20 * (i + 1), y: 0, k: 'p', rail: r, lib }, { id: `${r}·b${i}`, x: 20 * (i + 1), y: RAILS_H, k: 'p', rail: r, lib });
  }
  return pins;
}
const PRISES_RAILS = prisesRails();

export const CATALOGUE = {
  esp32: {
    nom: 'ESP32 DevKit V1', cat: 'Cartes', carte: true, w: 140, h: 340, lib: 'ESP32 (Wi-Fi + Bluetooth, 3,3 V)',
    pins: enrichir([...rangee(ESP_G, 0, 30, 0, 20, { cote: 'g' }), ...rangee(ESP_D, 140, 30, 0, 20, { cote: 'd' })], id => ESP_INFO[id] || {}),
    dessin: () => PCB(140, 340, '#15181b', '#2b3036') +
      `<rect x="34" y="8" width="72" height="104" rx="4" fill="#c9ced3" stroke="#8d949b"/><rect x="40" y="14" width="60" height="70" rx="2" fill="#b4bac0"/>` +
      `<text x="70" y="54" text-anchor="middle" class="sv-mark">ESP-WROOM-32</text>` +
      `<path d="M44 92h52M44 98h40M44 104h46" stroke="#8d949b" stroke-width="2"/>` +
      `<rect x="52" y="312" width="36" height="24" rx="3" fill="#9aa1a8" stroke="#6b7177"/>` +
      `<circle cx="38" cy="296" r="5" fill="#2a2d31" stroke="#555"/><circle cx="102" cy="296" r="5" fill="#2a2d31" stroke="#555"/>` +
      `<rect x="62" y="128" width="16" height="10" rx="2" fill="#3ef0e2" opacity=".85"/>`,
  },
  uno: {
    nom: 'Arduino Uno R3', cat: 'Cartes', carte: true, w: 440, h: 220, lib: 'ATmega328P (5 V)',
    pins: enrichir([...rangee(UNO_H, 60, 0, 20, 0, { cote: 'h' }), ...rangee(UNO_B, 110, 220, 20, 0, { cote: 'b' })], infoAvr),
    dessin: () => PCB(440, 220, '#0c5f6b', '#0a4a54') + TROUS_MONTAGE(440, 220) +
      `<rect x="-10" y="30" width="58" height="46" rx="3" fill="#b8bec4" stroke="#7d848b"/><rect x="-6" y="150" width="46" height="40" rx="6" fill="#1b1d20"/>` +
      `<rect x="200" y="96" width="150" height="36" rx="3" fill="#1d1f22"/><text x="275" y="119" text-anchor="middle" class="sv-mark">ATMEGA328P</text>` +
      `<text x="120" y="120" class="sv-logo">UNO</text><circle cx="96" cy="40" r="4" fill="#3ef0e2"/>`,
  },
  nano: {
    nom: 'Arduino Nano', cat: 'Cartes', carte: true, w: 110, h: 340, lib: 'ATmega328P (5 V)',
    pins: enrichir([...rangee(NANO_G, 0, 30, 0, 20, { cote: 'g' }), ...rangee(NANO_D, 110, 30, 0, 20, { cote: 'd' })], infoAvr),
    dessin: () => PCB(110, 340, '#173a73', '#0f2a55') +
      `<rect x="35" y="-6" width="40" height="30" rx="3" fill="#b8bec4" stroke="#7d848b"/>` +
      `<rect x="33" y="150" width="44" height="44" rx="2" fill="#1d1f22" transform="rotate(45 55 172)"/><circle cx="55" cy="300" r="6" fill="#2a2d31" stroke="#666"/>`,
  },

  /* ---------- actionneurs ---------- */
  servo: {
    nom: 'Servo SG90 / MG996R', cat: 'Actionneurs', w: 130, h: 70, pref: 'servo',
    pins: [{ id: 'GND', x: 0, y: 15, k: 'gnd', fil: '#6b4a2b' }, { id: 'VCC', x: 0, y: 35, k: 'vcc', v: 5, fil: '#e5484d' }, { id: 'SIG', x: 0, y: 55, k: 'pwm', fil: '#f2994a' }],
    props: { modele: ['SG90', 'MG90S', 'MG996R'] },
    dessin: () => `<path d="M0 15h18" stroke-width="3" stroke="#6b4a2b"/><path d="M0 35h18" stroke="#e5484d" stroke-width="3"/><path d="M0 55h18" stroke="#f2994a" stroke-width="3"/>` +
      `<rect x="18" y="10" width="96" height="50" rx="5" fill="#2a6fdb" stroke="#1b4fa3"/>` +
      `<rect x="10" y="28" width="116" height="10" rx="3" fill="#1f5cc0"/><circle cx="92" cy="35" r="15" fill="#e9edf1" stroke="#9aa3ac"/>` +
      `<path d="M92 35 L124 31 L124 39 Z" fill="#f3f5f7" stroke="#9aa3ac"/><circle cx="92" cy="35" r="4" fill="#9aa3ac"/>`,
  },
  moteur: {
    nom: 'Moteur DC', cat: 'Actionneurs', w: 110, h: 60, pref: 'moteur',
    pins: [{ id: 'M+', x: 0, y: 20, k: 'p' }, { id: 'M-', x: 0, y: 40, k: 'p' }],
    dessin: () => `<path d="M0 20h16M0 40h16" stroke="#c9a227" stroke-width="2"/><rect x="16" y="8" width="70" height="44" rx="10" fill="#c3c8cd" stroke="#8a9097"/>` +
      `<rect x="86" y="22" width="16" height="16" rx="2" fill="#9aa1a8"/><rect x="100" y="27" width="10" height="6" fill="#7a8087"/><text x="51" y="35" text-anchor="middle" class="sv-mark dark">M</text>`,
  },
  l298n: {
    nom: 'Driver L298N', cat: 'Actionneurs', w: 170, h: 200, pref: 'pont',
    pins: [...rangee(['ENA', 'IN1', 'IN2', 'IN3', 'IN4', 'ENB'], 30, 200, 22, 0).map(p => Object.assign(p, { k: /EN/.test(p.id) ? 'pwm' : 'out' })),
      { id: '12V', x: 0, y: 40, k: 'vext' }, { id: 'GND', x: 0, y: 70, k: 'gnd' }, { id: '5V', x: 0, y: 100, k: 'v5o' },
      { id: 'OUT1', x: 170, y: 40, k: 'p' }, { id: 'OUT2', x: 170, y: 60, k: 'p' }, { id: 'OUT3', x: 170, y: 120, k: 'p' }, { id: 'OUT4', x: 170, y: 140, k: 'p' }],
    dessin: () => PCB(170, 200, '#a3171f', '#7c1118') + `<rect x="50" y="10" width="70" height="80" rx="3" fill="#1b1d20"/><path d="M54 14v72M62 14v72M70 14v72M78 14v72M86 14v72M94 14v72M102 14v72M110 14v72" stroke="#2c3035" stroke-width="3"/>` +
      `<rect x="62" y="104" width="46" height="34" rx="2" fill="#111"/><text x="85" y="125" text-anchor="middle" class="sv-mark">L298N</text>`,
  },
  stepper: {
    nom: 'Pas à pas 28BYJ-48 + ULN2003', cat: 'Actionneurs', w: 140, h: 120, pref: 'pas',
    pins: [...rangee(['IN1', 'IN2', 'IN3', 'IN4'], 0, 20, 0, 20).map(p => Object.assign(p, { k: 'out' })), { id: 'VCC', x: 0, y: 100, k: 'vcc', v: 5 }, { id: 'GND', x: 40, y: 120, k: 'gnd' }],
    dessin: () => PCB(80, 120, '#1f6f3a', '#14532a') + `<rect x="18" y="30" width="44" height="22" rx="2" fill="#141414"/><text x="40" y="45" text-anchor="middle" class="sv-mark">ULN2003</text>` +
      [0, 1, 2, 3].map(i => `<circle cx="${24 + i * 11}" cy="${72}" r="3.5" fill="#e5484d"/>`).join('') +
      `<circle cx="112" cy="60" r="27" fill="#b9bfc5" stroke="#868d94"/><circle cx="112" cy="60" r="7" fill="#e7c34a"/><path d="M80 60h6" stroke="#2a6fdb" stroke-width="4"/>`,
  },
  drv8833: {
    nom: 'Driver DRV8833 (2 moteurs)', cat: 'Actionneurs', w: 130, h: 170, pref: 'driver',
    pins: [...rangee(['IN1', 'IN2', 'IN3', 'IN4'], 0, 20, 0, 20).map(p => Object.assign(p, { k: 'out' })),
      { id: 'EEP', x: 0, y: 120, k: 'out', partage: 1, lib: 'EEP (veille)' },
      { id: 'OUT1', x: 130, y: 20, k: 'p' }, { id: 'OUT2', x: 130, y: 40, k: 'p' }, { id: 'OUT3', x: 130, y: 100, k: 'p' }, { id: 'OUT4', x: 130, y: 120, k: 'p' },
      { id: 'GND', x: 40, y: 170, k: 'gnd' }, { id: 'VCC', x: 80, y: 170, k: 'vcc', v: 5, vmax: 10.8, lib: 'VCC (moteurs)' }],
    dessin: () => PCB(130, 170, '#6c1f86', '#511666') + `<rect x="35" y="58" width="60" height="46" rx="3" fill="#121316"/><text x="65" y="84" text-anchor="middle" class="sv-mark">DRV8833</text>` +
      `<text x="65" y="128" text-anchor="middle" class="sv-mark">2 × 1,5 A</text><circle cx="110" cy="150" r="3.5" fill="#3ef0e2"/>`,
  },
  mosfet: {
    nom: 'Module MOSFET (D4184)', cat: 'Actionneurs', w: 110, h: 90, pref: 'mosfet',
    pins: [{ id: 'PWM', x: 20, y: 0, k: 'pwm' }, { id: 'GND', x: 50, y: 0, k: 'gnd' },
      { id: 'VIN-', x: 10, y: 90, k: 'gnd', lib: 'VIN− (puissance)' }, { id: 'VIN+', x: 30, y: 90, k: 'vcc', v: 12, lib: 'VIN+ (puissance)' },
      { id: 'OUT+', x: 0, y: 30, k: 'p', lib: 'OUT+ (charge)' }, { id: 'OUT-', x: 0, y: 60, k: 'p', lib: 'OUT− (charge)' }],
    dessin: () => PCB(110, 90, '#1a4f8a', '#123a66') + `<rect x="40" y="16" width="34" height="26" rx="2" fill="#121316"/><text x="57" y="33" text-anchor="middle" class="sv-mark">D4184</text>` +
      `<rect x="8" y="56" width="94" height="24" rx="2" fill="#2f8f5b" stroke="#1f6b42"/>` + [20, 44, 68, 90].map(x => `<circle cx="${x}" cy="68" r="5" fill="#c9ced3" stroke="#7d848b"/>`).join(''),
  },
  pompe: {
    nom: 'Pompe péristaltique 12 V', cat: 'Actionneurs', w: 120, h: 100, pref: 'pompe',
    pins: [{ id: '+', x: 120, y: 30, k: 'p' }, { id: '-', x: 120, y: 60, k: 'p' }],
    props: { diode: ['1N5819 soudée', 'aucune'] },
    dessin: c => `<rect x="6" y="14" width="96" height="74" rx="10" fill="#1d1f22" stroke="#3b3f44"/><circle cx="50" cy="51" r="28" fill="#e9edf1" stroke="#9aa3ac"/>` +
      `<circle cx="50" cy="51" r="18" fill="none" stroke="#c6ccd2" stroke-width="5" stroke-dasharray="7 6"/><circle cx="50" cy="51" r="5" fill="#9aa3ac"/>` +
      `<path d="M12 96c10-8 14-8 24 0M64 96c10-8 14-8 24 0" fill="none" stroke="#cfe9ee" stroke-width="4" opacity=".8"/>` +
      `<path d="M102 30h18M102 60h18" stroke="#c9a227" stroke-width="2"/>` +
      (c.props?.diode === 'aucune' ? '' : `<rect x="104" y="38" width="10" height="16" rx="2" fill="#1b1d20" stroke="#555"/><rect x="104" y="38" width="10" height="4" fill="#c5cad0"/>`),
  },
  relais: {
    nom: 'Module relais 5 V', cat: 'Actionneurs', w: 120, h: 80, pref: 'relais',
    pins: [{ id: 'VCC', x: 0, y: 20, k: 'vcc', v: 5 }, { id: 'GND', x: 0, y: 40, k: 'gnd' }, { id: 'IN', x: 0, y: 60, k: 'out' },
      { id: 'NO', x: 120, y: 20, k: 'p' }, { id: 'COM', x: 120, y: 40, k: 'p' }, { id: 'NC', x: 120, y: 60, k: 'p' }],
    dessin: () => PCB(120, 80, '#1a4f8a', '#123a66') + `<rect x="28" y="14" width="54" height="52" rx="3" fill="#2f7ae5" stroke="#1d5bb3"/><text x="55" y="44" text-anchor="middle" class="sv-mark">SRD-05V</text><circle cx="18" cy="68" r="3" fill="#e5484d"/>`,
  },
  buzzer: {
    nom: 'Buzzer', cat: 'Actionneurs', w: 60, h: 70, pref: 'buzzer',
    pins: [{ id: '+', x: 20, y: 70, k: 'out' }, { id: '-', x: 40, y: 70, k: 'gnd' }],
    dessin: () => `<path d="M20 52v18M40 52v18" stroke="#aaa" stroke-width="2"/><circle cx="30" cy="30" r="26" fill="#1b1d20" stroke="#3b3f44"/><circle cx="30" cy="30" r="5" fill="#0b0c0e"/><text x="30" y="16" text-anchor="middle" class="sv-mark">+</text>`,
  },

  /* ---------- capteurs ---------- */
  hcsr04: {
    nom: 'Ultrason HC-SR04', cat: 'Capteurs', w: 150, h: 80, pref: 'distance',
    pins: [{ id: 'VCC', x: 45, y: 80, k: 'vcc', v: 5 }, { id: 'TRIG', x: 65, y: 80, k: 'out' }, { id: 'ECHO', x: 85, y: 80, k: 'in' }, { id: 'GND', x: 105, y: 80, k: 'gnd' }],
    dessin: () => PCB(150, 64, '#1b5bb5', '#12448a') + [38, 112].map(x => `<circle cx="${x}" cy="32" r="25" fill="#c5cad0" stroke="#8a9198"/><circle cx="${x}" cy="32" r="18" fill="#2a2d31"/><circle cx="${x}" cy="32" r="13" fill="#3a3e43" stroke="#555"/>`).join('') +
      `<path d="M45 64v16M65 64v16M85 64v16M105 64v16" stroke="#c9a227" stroke-width="2"/>`,
  },
  dht22: {
    nom: 'Température / humidité DHT22', cat: 'Capteurs', w: 70, h: 100, pref: 'dht',
    pins: [{ id: 'VCC', x: 10, y: 100, k: 'vcc', v: 3.3 }, { id: 'DATA', x: 30, y: 100, k: 'sig' }, { id: 'NC', x: 50, y: 100, k: 'nc' }, { id: 'GND', x: 60, y: 100, k: 'gnd' }],
    dessin: () => `<path d="M10 80v20M30 80v20M50 80v20M60 80v20" stroke="#aaa" stroke-width="2"/><rect x="4" y="4" width="62" height="78" rx="4" fill="#f1f3f5" stroke="#b6bdc4"/>` +
      Array.from({ length: 5 }, (_, i) => `<rect x="12" y="${12 + i * 12}" width="46" height="6" rx="3" fill="#cfd5db"/>`).join(''),
  },
  pir: {
    nom: 'Détecteur de présence PIR', cat: 'Capteurs', w: 90, h: 90, pref: 'pir',
    pins: [{ id: 'VCC', x: 25, y: 90, k: 'vcc', v: 5 }, { id: 'OUT', x: 45, y: 90, k: 'in' }, { id: 'GND', x: 65, y: 90, k: 'gnd' }],
    dessin: () => PCB(90, 74, '#1f6f3a', '#14532a') + `<circle cx="45" cy="37" r="30" fill="#f4f6f8" stroke="#c4cad0"/><path d="M27 25q18-14 36 0M23 37q22-16 44 0M27 50q18-14 36 0" fill="none" stroke="#dde2e7" stroke-width="2"/><path d="M25 74v16M45 74v16M65 74v16" stroke="#c9a227" stroke-width="2"/>`,
  },
  potar: {
    nom: 'Potentiomètre 10 kΩ', cat: 'Capteurs', w: 80, h: 80, pref: 'potar',
    pins: [{ id: 'GND', x: 20, y: 80, k: 'gnd' }, { id: 'SIG', x: 40, y: 80, k: 'adc' }, { id: 'VCC', x: 60, y: 80, k: 'vcc', v: 3.3 }],
    dessin: () => `<path d="M20 60v20M40 60v20M60 60v20" stroke="#c9a227" stroke-width="2"/><rect x="6" y="20" width="68" height="44" rx="4" fill="#2a6fdb"/><circle cx="40" cy="30" r="22" fill="#3a3e43" stroke="#24272b"/><path d="M40 30 L40 12" stroke="#e8eaed" stroke-width="3" stroke-linecap="round"/>`,
  },
  bouton: {
    nom: 'Bouton poussoir', cat: 'Capteurs', w: 60, h: 60, pref: 'bouton',
    pins: [{ id: '1', x: 0, y: 30, k: 'in' }, { id: '2', x: 60, y: 30, k: 'p' }],
    dessin: () => `<path d="M0 30h10M50 30h10" stroke="#aaa" stroke-width="2"/><rect x="10" y="10" width="40" height="40" rx="4" fill="#2a2d31" stroke="#45494e"/><circle cx="30" cy="30" r="12" fill="#3ef0e2" stroke="#1aa99e" stroke-width="2"/>`,
  },
  ldr: {
    nom: 'Photorésistance (LDR)', cat: 'Capteurs', w: 40, h: 70, pref: 'lumiere',
    pins: [{ id: '1', x: 10, y: 70, k: 'adc' }, { id: '2', x: 30, y: 70, k: 'p' }],
    dessin: () => `<path d="M10 40v30M30 40v30" stroke="#aaa" stroke-width="2"/><circle cx="20" cy="24" r="18" fill="#e9c46a" stroke="#b28b2a"/><path d="M8 18h24M8 24h24M8 30h24" stroke="#8a3b12" stroke-width="2"/>`,
  },

  hx711: {
    nom: 'Balance HX711', cat: 'Capteurs', w: 110, h: 110, pref: 'balance',
    pins: [{ id: 'E+', x: 20, y: 0, k: 'p' }, { id: 'E-', x: 40, y: 0, k: 'p', lib: 'E−' }, { id: 'A-', x: 60, y: 0, k: 'p', lib: 'A−' }, { id: 'A+', x: 80, y: 0, k: 'p' },
      { id: 'VCC', x: 0, y: 40, k: 'vcc', v: 3.3 }, { id: 'GND', x: 0, y: 70, k: 'gnd' }, { id: 'DT', x: 110, y: 40, k: 'in' }, { id: 'SCK', x: 110, y: 70, k: 'out' }],
    dessin: () => PCB(110, 110, '#1f6f3a', '#14532a') + `<rect x="30" y="36" width="50" height="40" rx="2" fill="#121316"/><text x="55" y="60" text-anchor="middle" class="sv-mark">HX711</text>` +
      `<text x="55" y="96" text-anchor="middle" class="sv-mark">24 bits</text>`,
  },
  cellule: {
    nom: 'Capteur de poids (cellule)', cat: 'Capteurs', w: 170, h: 80, pref: 'cellule',
    pins: [{ id: 'rouge', x: 50, y: 80, k: 'p', lib: 'rouge (E+)', fil: '#E5484D' }, { id: 'noir', x: 70, y: 80, k: 'p', lib: 'noir (E−)', fil: '#2a2d31' },
      { id: 'blanc', x: 90, y: 80, k: 'p', lib: 'blanc (A−)', fil: '#F2F4F7' }, { id: 'vert', x: 110, y: 80, k: 'p', lib: 'vert (A+)', fil: '#3FD468' }],
    props: { charge: ['1 kg', '2 kg', '5 kg'] },
    dessin: () => `<rect x="4" y="14" width="162" height="34" rx="3" fill="#c9ced3" stroke="#8d949b"/><circle cx="22" cy="31" r="5" fill="#8d949b"/><circle cx="148" cy="31" r="5" fill="#8d949b"/>` +
      `<rect x="68" y="20" width="34" height="22" rx="6" fill="#f2f2ee" stroke="#bfc5ca"/>` +
      [['#E5484D', 50], ['#2a2d31', 70], ['#F2F4F7', 90], ['#3FD468', 110]].map(([c, x]) => `<path d="M85 46 C85 62 ${x} 60 ${x} 80" fill="none" stroke="${c}" stroke-width="2"/>`).join(''),
  },

  /* ---------- affichage / lumière ---------- */
  led: {
    nom: 'LED 5 mm', cat: 'Lumière & affichage', w: 40, h: 70, pref: 'led',
    pins: [{ id: 'A', x: 10, y: 70, k: 'out', lib: 'anode +' }, { id: 'K', x: 30, y: 70, k: 'gnd', lib: 'cathode −' }],
    props: { couleur: ['rouge', 'vert', 'bleu', 'jaune', 'blanc', 'cyan'] },
    dessin: c => { const col = { rouge: '#ff4d4f', vert: '#3fd468', bleu: '#3d8bff', jaune: '#ffd43b', blanc: '#f5f7fa', cyan: '#3ef0e2' }[c.props?.couleur] || '#ff4d4f';
      return `<path d="M10 40v30M30 46v24" stroke="#b9bfc5" stroke-width="2"/><path d="M6 40V18a14 14 0 0 1 28 0v22z" fill="${col}" fill-opacity=".85" stroke="${col}"/><rect x="3" y="38" width="34" height="5" rx="1.5" fill="${col}"/><ellipse cx="15" cy="16" rx="4" ry="6" fill="#fff" opacity=".45"/>`; },
  },
  neopixel: {
    nom: 'Anneau / bande WS2812 (NeoPixel)', cat: 'Lumière & affichage', w: 110, h: 110, pref: 'pixels',
    pins: [{ id: '5V', x: 0, y: 35, k: 'vcc', v: 5 }, { id: 'DIN', x: 0, y: 55, k: 'out' }, { id: 'GND', x: 0, y: 75, k: 'gnd' }],
    props: { leds: ['8', '12', '16', '24', '30', '60'] },
    dessin: () => `<circle cx="58" cy="55" r="46" fill="#15181b" stroke="#2b3036" stroke-width="10"/>` +
      Array.from({ length: 12 }, (_, i) => { const a = i / 12 * Math.PI * 2; return `<rect x="${58 + Math.cos(a) * 46 - 5}" y="${55 + Math.sin(a) * 46 - 5}" width="10" height="10" rx="2" fill="#f3f5f7"/><circle cx="${58 + Math.cos(a) * 46}" cy="${55 + Math.sin(a) * 46}" r="2.5" fill="hsl(${i * 30} 90% 60%)"/>`; }).join(''),
  },
  oled: {
    nom: 'Écran OLED 0,96" SSD1306 (I2C)', cat: 'Lumière & affichage', w: 120, h: 110, pref: 'ecran',
    pins: rangee(['GND', 'VCC', 'SCL', 'SDA'], 30, 0, 20, 0).map(p => Object.assign(p, { k: { GND: 'gnd', VCC: 'vcc', SCL: 'scl', SDA: 'sda' }[p.id], v: 3.3 })),
    dessin: () => PCB(120, 110, '#1a3f7a', '#122f5c') + `<rect x="8" y="24" width="104" height="70" rx="2" fill="#050607"/><text x="60" y="56" text-anchor="middle" class="sv-oled">ATELIER</text><text x="60" y="74" text-anchor="middle" class="sv-oled sm">128 × 64</text>`,
  },

  /* ---------- passifs ---------- */
  resistance: {
    nom: 'Résistance', cat: 'Passifs', w: 80, h: 20, pref: 'r', passe: true,
    pins: [{ id: '1', x: 0, y: 10, k: 'p' }, { id: '2', x: 80, y: 10, k: 'p' }],
    props: { valeur: ['220 Ω', '330 Ω', '1 kΩ', '4,7 kΩ', '10 kΩ', '100 kΩ'] },
    dessin: () => `<path d="M0 10h80" stroke="#b9bfc5" stroke-width="2"/><rect x="18" y="3" width="44" height="14" rx="6" fill="#d9b98a" stroke="#a98a5a"/><path d="M26 3v14M33 3v14M40 3v14" stroke="#7a3b1d" stroke-width="3"/><path d="M53 3v14" stroke="#c9a227" stroke-width="3"/>`,
  },
  condo: {
    nom: 'Condensateur', cat: 'Passifs', w: 40, h: 70, pref: 'c',
    pins: [{ id: '+', x: 10, y: 70, k: 'p' }, { id: '-', x: 30, y: 70, k: 'p' }],
    props: { valeur: ['100 nF', '10 µF', '100 µF', '470 µF', '1000 µF'] },
    dessin: () => `<path d="M10 50v20M30 50v20" stroke="#b9bfc5" stroke-width="2"/><rect x="4" y="4" width="32" height="48" rx="6" fill="#1b3c8c" stroke="#122a63"/><rect x="26" y="4" width="8" height="48" fill="#c5cad0" opacity=".7"/>`,
  },

  diode: {
    nom: 'Diode', cat: 'Passifs', w: 80, h: 20, pref: 'd',
    pins: [{ id: 'K', x: 0, y: 10, k: 'p', lib: 'K (bague)' }, { id: 'A', x: 80, y: 10, k: 'p' }],
    props: { modele: ['1N5819', '1N4007'] },
    dessin: () => `<path d="M0 10h80" stroke="#b9bfc5" stroke-width="2"/><rect x="22" y="3" width="36" height="14" rx="4" fill="#1b1d20"/><rect x="25" y="3" width="6" height="14" fill="#c5cad0"/>`,
  },

  /* ---------- alimentation ---------- */
  alim: {
    nom: 'Alimentation / batterie', cat: 'Alimentation', w: 90, h: 60, pref: 'alim', source: true,
    pins: [{ id: '+', x: 90, y: 20, k: 'vext' }, { id: '-', x: 90, y: 40, k: 'gnd' }],
    props: { tension: ['5 V', '7,4 V (2S)', '9 V', '12 V'] },
    dessin: () => `<rect x="4" y="6" width="74" height="48" rx="6" fill="#26292d" stroke="#3d4248"/><rect x="78" y="18" width="8" height="24" rx="2" fill="#3d4248"/><text x="40" y="35" text-anchor="middle" class="sv-mark">ALIM</text><path d="M78 20h12" stroke="#e5484d" stroke-width="3"/><path d="M78 40h12" stroke="#111" stroke-width="3"/>`,
  },
  mini560: {
    nom: 'Convertisseur 12 V → 5 V (Mini560)', cat: 'Alimentation', w: 110, h: 60, pref: 'conv5v',
    pins: [{ id: 'IN-', x: 10, y: 0, k: 'gnd', lib: 'IN−' }, { id: 'IN+', x: 30, y: 0, k: 'vcc', v: 12 }, { id: 'OUT+', x: 50, y: 0, k: 'v5o', lib: 'OUT+ (5 V)' }, { id: 'OUT-', x: 90, y: 0, k: 'gnd', lib: 'OUT−' }],
    dessin: () => PCB(110, 60, '#16191c', '#2b3036') + `<rect x="58" y="14" width="34" height="34" rx="5" fill="#3a3e43" stroke="#24272b"/><text x="75" y="35" text-anchor="middle" class="sv-mark">5V</text>` +
      `<rect x="14" y="22" width="26" height="18" rx="2" fill="#121316"/>`,
  },
  rails: {
    nom: 'Plaque à souder · rails 12 V / 5 V / 3,3 V / GND', cat: 'Alimentation', w: RAILS_W, h: RAILS_H, pref: 'rails', sansEtiquettes: true,
    pins: PRISES_RAILS,
    ponts: RAILS.map(([r]) => PRISES_RAILS.filter(p => p.rail === r).map(p => p.id)),
    dessin: () => `<rect x="0" y="4" width="${RAILS_W}" height="${RAILS_H - 8}" rx="6" fill="#2a2418" stroke="#4a3f2a"/>` +
      RAILS.map(([, lib, c], i) => `<rect x="8" y="${RAILS_Y[i] - 3}" width="${RAILS_W - 16}" height="6" rx="3" fill="${c}" opacity=".85"/>` +
        `<text x="12" y="${RAILS_Y[i] + 3.5}" class="sv-mark rail">${lib}</text>`).join('') +
      PRISES_RAILS.map(p => { const yr = RAILS_Y[RAILS.findIndex(([r]) => r === p.rail)]; return `<path d="M${p.x} ${p.y}V${yr}" stroke="${RAILS.find(([r]) => r === p.rail)[2]}" stroke-width="1.5" opacity=".55"/>`; }).join(''),
  },
};

export const CATEGORIES = ['Cartes', 'Actionneurs', 'Capteurs', 'Lumière & affichage', 'Passifs', 'Alimentation'];
for (const [type, d] of Object.entries(CATALOGUE)) { d.type = type; for (const p of d.pins) { p.lib ||= p.id; } }
