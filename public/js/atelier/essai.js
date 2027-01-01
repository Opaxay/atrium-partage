/* Atelier circuits — « Lancer » : essai du câblage sous tension. Le code Arduino n'est PAS exécuté : on impose un état à chaque
   broche de la carte (éteint, HIGH, LOW, clignote, PWM, va-et-vient) et on suit les fils pour savoir ce qui s'allume ou tourne. */
import { CATALOGUE } from './composants.js';

const ALIMS = ['v5', 'v3', 'vext', 'v5o'];
export const MODES = [['off', 'Libre'], ['high', 'HIGH'], ['low', 'LOW'], ['blink', 'Clignote'], ['pwm', 'PWM'], ['onde', 'Va-et-vient']];
export const CAPTEURS = {
  hcsr04: ['distance', 'cm', 2, 400, 42], dht22: ['température', '°C', -10, 50, 21], potar: ['position', '%', 0, 100, 50], ldr: ['lumière', '%', 0, 100, 60],
  pir: ['présence', '', 0, 1, 0], bouton: ['appui', '', 0, 1, 0], hx711: ['poids', 'g', 0, 1000, 0],
};
/* état de départ de chaque broche câblée, pour que le montage bouge dès « Lancer » */
export function departs(an) {
  const d = {};
  for (const c of an.comps) for (const [pid, l] of Object.entries(an.liaisons[c.id] || {})) {
    if (!l.broche) continue; const b = l.broche.id; if (d[b]) continue;
    const m = { led: ['blink'], buzzer: ['blink'], relais: ['blink'], servo: ['onde'], neopixel: ['high'], stepper: ['high'], mosfet: ['pwm', .6] }[c.type]
      || (['drv8833', 'l298n'].includes(c.type) ? (/^EN|EEP/.test(pid) ? ['high'] : ['IN1', 'IN3'].includes(pid) ? ['pwm', .6] : ['low']) : null);
    if (m) d[b] = { mode: m[0], val: m[1] ?? .5 };
  }
  return d;
}
const niveau = (x, t) => !x ? null : { off: null, high: 1, low: 0, blink: t % 1 < .5 ? 1 : 0, pwm: x.val, onde: .5 + .5 * Math.sin(t * 1.5) }[x.mode];

/* états de tous les composants à l'instant t : { id: { vitesse, angle, v:{voyant: 0..1}, ecran, tour, appui } } */
export function etats(an, pilote, capteurs, t) {
  const E = {}, K = (c, p) => c.id + ':' + p, cache = {}, res = (k, u) => cache[u + k] ||= u === 's' ? an.groupe(k) : an.groupePasse(k);
  const source = k => {   // tension vue par une broche : pilotée par la carte, sinon alimentation, sinon masse
    const g = res(k, 'p'), b = g.find(y => y.c === an.carte && y.p.gpio != null && niveau(pilote[y.p.id], t) != null);
    if (b) return niveau(pilote[b.p.id], t); if (g.some(y => ALIMS.includes(y.p.k))) return 1; if (g.some(y => y.p.k === 'gnd' && K(y.c, y.p.id) !== k)) return 0; return null;
  };
  const alimente = c => CATALOGUE[c.type].pins.filter(p => p.k === 'vcc').every(p => res(K(c, p.id), 's').some(y => ALIMS.includes(y.p.k))) && CATALOGUE[c.type].pins.filter(p => p.k === 'gnd').some(p => res(K(c, p.id), 's').some(y => y.c !== c && y.p.k === 'gnd'));
  const sorties = {};   // bornes de puissance des drivers
  for (const c of an.comps) {
    const s = p => source(K(c, p)) ?? 0;
    if (c.type === 'drv8833') { const on = alimente(c) && s('EEP') > 0; E[c.id] = { v: { alim: alimente(c) ? .8 : 0 } }; for (const i of [1, 2, 3, 4]) sorties[K(c, 'OUT' + i)] = on ? s('IN' + i) : 0; }
    else if (c.type === 'l298n') { const on = res(K(c, '12V'), 's').some(y => y.c !== c && ALIMS.includes(y.p.k)); E[c.id] = { v: { alim: on ? .8 : 0 } }; for (const i of [1, 2, 3, 4]) sorties[K(c, 'OUT' + i)] = on ? s('IN' + i) * (source(K(c, i < 3 ? 'ENA' : 'ENB')) ?? 1) : 0; }
    else if (c.type === 'mosfet') { const on = alimente(c); E[c.id] = { v: { alim: on ? s('PWM') : 0 } }; sorties[K(c, 'OUT+')] = on ? 1 : 0; sorties[K(c, 'OUT-')] = on ? 1 - s('PWM') : 0; }
  }
  const borne = k => { for (const y of res(k, 's')) { const v = sorties[K(y.c, y.p.id)]; if (v != null) return v; } return res(k, 's').some(y => ALIMS.includes(y.p.k)) ? 1 : 0; };
  for (const c of an.comps) {
    const s = p => source(K(c, p)), a = capteurs[c.id];
    switch (c.type) {
      case 'esp32': case 'uno': case 'nano': E[c.id] = { v: { alim: .8, carte: c === an.carte ? niveau(pilote[c.type === 'esp32' ? 'D2' : 'D13'], t) ?? 0 : 0 } }; break;
      case 'moteur': E[c.id] = { vitesse: borne(K(c, 'M+')) - borne(K(c, 'M-')) }; break;
      case 'pompe': E[c.id] = { vitesse: borne(K(c, '+')) - borne(K(c, '-')) }; break;
      case 'led': { const x = s('A'), y = s('K'); E[c.id] = { v: { led: x != null && y != null ? Math.max(0, x - y) : 0 } }; break; }
      case 'servo': E[c.id] = alimente(c) && s('SIG') != null ? { angle: s('SIG') * 180 } : {}; break;
      case 'relais': E[c.id] = { v: { alim: alimente(c) ? s('IN') ?? 0 : 0 } }; break;
      case 'stepper': { const on = alimente(c) && [1, 2, 3, 4].every(i => s('IN' + i)), pas = Math.floor(t * 6) % 4; E[c.id] = { vitesse: on ? .15 : 0, v: Object.fromEntries([0, 1, 2, 3].map(i => ['v' + i, on && i === pas ? 1 : 0])) }; break; }
      case 'neopixel': { const on = alimente(c) && s('DIN'); E[c.id] = { v: Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['p' + i, on ? .35 + .65 * Math.max(0, Math.sin(t * 3 - i * .52)) : 0])) }; break; }
      case 'oled': E[c.id] = { ecran: alimente(c) && ['SDA', 'SCL'].every(p => an.liaisons[c.id]?.[p]?.broche) }; break;
      case 'alim': E[c.id] = { v: { alim: .8 } }; break;
      case 'potar': E[c.id] = { tour: (a ?? 50) / 100 }; break;
      case 'bouton': E[c.id] = { appui: a > 0 }; break;
    }
  }
  return E;
}
