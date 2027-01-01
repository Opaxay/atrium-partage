/* Atrium — logique métier partagée : compta, to-do, voiture, jours. */
import { today, days, parseDay, ym, iso, cssVar } from './ui.js';
import { CONFIG } from './config.js';

export const DEP_CATS = ['Voiture', 'Bouffe', 'Sortie', 'Online', 'Obligation', 'Plaisir'];
// Une couleur système par catégorie ; CAT_COLORS[c] lit la variable CSS à chaque rendu (thème clair / sombre).
const CAT_VARS = { Voiture: '--blue', Bouffe: '--orange', Sortie: '--pink', Online: '--teal', Obligation: '--yellow', Plaisir: '--purple', Revenu: '--green', Transfert: '--gray' };
export const CAT_COLORS = Object.defineProperties({}, Object.fromEntries(Object.entries(CAT_VARS).map(([c, v]) => [c, { get: () => cssVar(v), enumerable: true }])));
export const PRIO = { haute: 0, normale: 1, basse: 2 };

/* ---------- compta ---------- */
export function monthly(rows) {
  const m = new Map();
  for (const r of rows) {
    const k = ym(r.date);
    if (!m.has(k)) m.set(k, { dep: 0, rev: 0, cats: {}, n: 0 });
    const o = m.get(k); o.n++;
    if (r.cat === 'Transfert') continue;   // historique : sortie vers un autre de tes comptes, ni dépense ni revenu
    if (r.type === 'Revenu') o.rev += r.montant;
    else { o.dep += r.montant; o.cats[r.cat] = (o.cats[r.cat] || 0) + r.montant; }
  }
  return m;
}

export function soldeSeries(rows) {
  const byDay = new Map();
  for (const r of rows) byDay.set(r.date, r.solde);
  return [...byDay].map(([d, y]) => ({ x: parseDay(d), y }));
}

export function monthKeys(fromKey, toKey) {
  const out = []; let [y, m] = fromKey.split('-').map(Number);
  const [ty, tm] = toKey.split('-').map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, '0')}`); if (++m > 12) { m = 1; y++; } }
  return out;
}

/* ---------- prélèvements fixes (reglages.fixes : { lib, montant, cat, jour, motsCles }) ----------
   Rien n'est coché à la main : un fixe est « tombé » dès qu'une dépense du registre lui correspond
   (libellé égal ou contenant un mot-clé ; à libellé partagé, ex. « Assurance », le montant le plus proche l'emporte).
   Un fixe de début de mois payé dans les 7 derniers jours d'un mois déjà réglé compte pour le mois suivant
   (payé le 31/07 = celui d'août). */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const fixeKeys = f => [f.lib, ...String(f.motsCles || '').split(',')].map(norm).filter(k => k.length >= 3);
const lastDay = k => new Date(+k.slice(0, 4), +k.slice(5, 7), 0).getDate();
const addMonth = (k, n) => { const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
export const fixeDue = (f, k) => `${k}-${String(Math.min(+f.jour || 1, lastDay(k))).padStart(2, '0')}`;
const plusDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };   // setDate, pas des millisecondes : le passage à l'heure d'hiver décalerait d'un jour

/* Date réellement attendue, déduite du registre plutôt que du jour inscrit dans les réglages.
   Certains prélèvements glissent : une salle de sport peut tomber les 02/09, 30/09, 28/10, tous les ~28 jours.
   Le jour théorique (2) le déclarerait « en retard » dès le 2 du mois, à tort.
   On ne retient que les lignes au montant proche (doublons et ajustements écartés) et les écarts
   de 10 jours minimum ; avec au moins deux écarts, l'attendu = dernier prélèvement + écart médian. */
function attenduDe(lignes, f, month, due) {
  const suite = lignes.filter(r => Math.abs(r.montant - f.montant) <= Math.max(.5, f.montant * .2))
    .sort((a, b) => a.date.localeCompare(b.date));
  // On ne garde que les écarts plausibles pour un prélèvement mensuel : un mois sauté dans
  // l'historique (22/06 puis 22/09) produirait sinon un écart de 92 jours.
  const ecarts = [];
  for (let i = 1; i < suite.length; i++) { const n = days(suite[i - 1].date, suite[i].date); if (n >= 20 && n <= 45) ecarts.push(n); }
  if (!ecarts.length) return due;
  const tri = ecarts.slice().sort((a, b) => a - b), mi = tri.length >> 1;
  const med = tri.length % 2 ? tri[mi] : Math.round((tri[mi - 1] + tri[mi]) / 2);
  const dernier = suite.filter(r => ym(r.date) < month).at(-1);
  return dernier ? plusDays(dernier.date, med) : due;
}

export function fixesDuMois(rows, fixes, month) {
  const keys = new Map(fixes.map(f => [f.id, fixeKeys(f)]));
  const owned = new Map(fixes.map(f => [f.id, new Map()]));   // fixe -> mois -> lignes
  for (const r of rows) {
    if (r.type !== 'Dépense') continue;
    const l = norm(r.lib);
    const best = fixes.filter(f => keys.get(f.id).some(k => l === k || l.includes(k)))
      .sort((a, b) => Math.abs(a.montant - r.montant) - Math.abs(b.montant - r.montant))[0];
    if (!best) continue;
    const bm = owned.get(best.id), k = ym(r.date);
    (bm.get(k) || bm.set(k, []).get(k)).push(r);
  }
  const t = today(), cur = ym(t);
  const out = fixes.map(f => {
    const bm = owned.get(f.id);
    const early = k => (+f.jour || 1) <= 7 ? (bm.get(k) || []).filter(r => +r.date.slice(8) > lastDay(k) - 7) : [];
    const shiftable = k => { const e = early(k); return e.length && e.length < (bm.get(k) || []).length && !(bm.get(addMonth(k, 1)) || []).length ? e : []; };
    const lignes = [...(bm.get(month) || []).filter(r => !shiftable(month).includes(r)), ...shiftable(addMonth(month, -1))];
    const paye = lignes.sort((a, b) => Math.abs(a.montant - f.montant) - Math.abs(b.montant - f.montant))[0] || null;
    const due = fixeDue(f, month);
    const attendu = attenduDe([...bm.values()].flat(), f, month, due);
    const etat = paye ? 'tombe' : month < cur ? 'manque' : month === cur && attendu <= t ? 'retard' : 'avenir';
    return { f, paye, due, attendu, etat };
  }).filter(x => x.paye || !x.f.creeLe || ym(x.f.creeLe) <= month)   // avant sa création, un fixe n'apparaît que s'il est tombé
    .sort((a, b) => (+a.f.jour || 1) - (+b.f.jour || 1) || a.f.lib.localeCompare(b.f.lib));
  const reste = out.filter(x => !x.paye).reduce((s, x) => s + x.f.montant, 0);
  const tombe = out.filter(x => x.paye).reduce((s, x) => s + x.paye.montant, 0);
  return { items: out, reste, tombe, n: out.length, nTombe: out.filter(x => x.paye).length };
}

/* ---------- jours : week-end, ou l'étiquette choisie pour ce jour de la semaine (config « jours », 1 = lundi) ---------- */
export function dayType(d) {
  const w = d.getDay(), lab = (CONFIG.jours || {})[w];
  if (lab) return { kind: 'perso', label: lab };
  return w === 0 || w === 6 ? { kind: 'we', label: 'Week-end' } : { kind: 'semaine', label: 'Jour de semaine' };
}

/* ---------- to-do ---------- */
export function todoBuckets(items) {
  const t = today(), b = { retard: [], semaine: [], plusTard: [], cond: [], faites: [] };
  for (const it of items) {
    if (it.fait) b.faites.push(it);
    else if (!it.echeance) b.cond.push(it);
    else { const n = days(t, it.echeance); (n < 0 ? b.retard : n <= 7 ? b.semaine : b.plusTard).push(it); }
  }
  const rank = (a, c) => (PRIO[a.priorite] ?? 1) - (PRIO[c.priorite] ?? 1) || String(a.echeance || '9').localeCompare(String(c.echeance || '9'));
  for (const k of ['retard', 'semaine', 'plusTard', 'cond']) b[k].sort(rank);
  b.faites.sort((a, c) => String(c.faitLe || '').localeCompare(String(a.faitLe || '')));
  return b;
}

export function topTodos(items, n = 5) {
  // urgentes (retard + 7 jours) d'abord, la priorité passe avant la date ; les basses glissent après les conditionnelles hautes
  const b = todoBuckets(items), byPrio = (a, c) => (PRIO[a.priorite] ?? 1) - (PRIO[c.priorite] ?? 1) || String(a.echeance).localeCompare(String(c.echeance));
  const urgent = [...b.retard, ...b.semaine].sort(byPrio);
  return [...urgent.filter(x => x.priorite !== 'basse'), ...b.cond.filter(x => x.priorite === 'haute'), ...urgent.filter(x => x.priorite === 'basse'),
    ...b.plusTard, ...b.cond.filter(x => x.priorite !== 'haute')].slice(0, n);
}

/* ---------- voiture ---------- */
export function kmPoints(v) {
  const pts = [...(v.km || []).map(k => ({ date: k.date, km: +k.km })), ...(v.pleins || []).filter(p => p.km).map(p => ({ date: p.date, km: +p.km }))];
  return pts.filter(p => p.date && p.km).sort((a, b) => a.date.localeCompare(b.date) || a.km - b.km);
}
