/* Atrium — prélèvements fixes : SIGNALEMENT SEUL, aucune écriture.
   L'automate ne touche jamais la compta. Il dit ce qui semble
   déjà prélevé et reste à valider ; l'utilisateur écrit la ligne depuis le panel.
   Une tentative d'écriture automatique a été faite puis retirée le même soir : elle avait
   produit une ligne fausse (un abonnement dont le jour théorique ne correspond pas au rythme réel).

   ⚠️ La détection est le MIROIR EXACT de fixesDuMois() dans public/js/lib.js, qui sert à
   l'affichage. Les deux doivent rester alignées : `node test/parite-fixes.mjs` les compare
   sur les vraies données. Ce module ne contient AUCUNE écriture — ni ici, ni via bb.js. */
const store = require('./store');
const argent = require('./argent');

/* ---------- dates (copie de public/js/ui.js) ---------- */
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const days = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const ym = s => s.slice(0, 7);
const plusDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };   // setDate, pas des millisecondes : le passage à l'heure d'hiver décalerait d'un jour

/* ---------- détection : miroir de public/js/lib.js ---------- */
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const fixeKeys = f => [f.lib, ...String(f.motsCles || '').split(',')].map(norm).filter(k => k.length >= 3);
const lastDay = k => new Date(+k.slice(0, 4), +k.slice(5, 7), 0).getDate();
const addMonth = (k, n) => { const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const fixeDue = (f, k) => `${k}-${pad(Math.min(+f.jour || 1, lastDay(k)))}`;

/* Date réellement attendue, déduite du registre plutôt que du jour des réglages (cf. public/js/lib.js). */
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

function fixesDuMois(rows, fixes, month, t = today()) {
  const keys = new Map(fixes.map(f => [f.id, fixeKeys(f)]));
  const owned = new Map(fixes.map(f => [f.id, new Map()]));
  for (const r of rows) {
    if (r.type !== 'Dépense') continue;
    const l = norm(r.lib);
    const best = fixes.filter(f => keys.get(f.id).some(k => l === k || l.includes(k)))
      .sort((a, b) => Math.abs(a.montant - r.montant) - Math.abs(b.montant - r.montant))[0];
    if (!best) continue;
    const bm = owned.get(best.id), k = ym(r.date);
    (bm.get(k) || bm.set(k, []).get(k)).push(r);
  }
  const cur = ym(t);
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
  }).filter(x => x.paye || !x.f.creeLe || ym(x.f.creeLe) <= month)
    .sort((a, b) => (+a.f.jour || 1) - (+b.f.jour || 1) || a.f.lib.localeCompare(b.f.lib));
  return { items: out };
}

/* Ce qui semble déjà prélevé et attend la validation. Lecture seule. */
function aValider(t = today()) {
  const regl = store.read('reglages'), fixes = regl.fixes || [];
  const mois = ym(t);
  return fixesDuMois(argent.list().rows, fixes, mois, t).items
    .filter(x => !x.paye && x.attendu <= t)
    .map(x => ({ lib: x.f.lib, montant: x.f.montant, cat: x.f.cat || 'Obligation', attendu: x.attendu, due: x.due, jours: days(x.attendu, t) }));
}

module.exports = { fixesDuMois, attenduDe, aValider };
