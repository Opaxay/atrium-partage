/* Atrium — agenda : lit les fichiers .ics déposés dans ~/Atrium/Agenda (un calendrier par fichier, LECTURE SEULE).
   Les évènements répétés sont dépliés pour les cas courants : FREQ jour / semaine / mois / année, INTERVAL, COUNT, UNTIL,
   BYDAY (semaine), EXDATE et occurrences déplacées (RECURRENCE-ID). Une heure avec TZID est lue à l'heure du serveur. */
const fs = require('fs'), path = require('path');
const { BB, httpError } = require('./store');

const DIR = path.join(BB, 'Agenda');
try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
const COULEURS = ['var(--indigo)', 'var(--teal)', 'var(--orange)', 'var(--pink)', 'var(--green)', 'var(--purple)'];
const JOURS = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const MAX = 5000;   // garde-fou : occurrences parcourues par évènement

function dateIcs(v) {
  const m = String(v).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (!h) return { date: new Date(+y, mo - 1, +d), jour: true };
  return { date: z ? new Date(Date.UTC(+y, mo - 1, +d, +h, +mi, +s)) : new Date(+y, mo - 1, +d, +h, +mi, +s), jour: false };
}
const texte = s => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

function analyser(contenu) {
  const lignes = contenu.replace(/\r?\n[ \t]/g, '').split(/\r?\n/), out = [];
  let e = null, sous = 0;
  for (const l of lignes) {
    if (l === 'BEGIN:VEVENT') { e = { ex: [] }; sous = 0; continue; }
    if (!e) continue;
    if (l === 'END:VEVENT') { if (e.debut && e.titre) out.push(e); e = null; continue; }
    if (l.startsWith('BEGIN:')) { sous++; continue; }   // rappels (VALARM) : ignorés
    if (l.startsWith('END:')) { sous--; continue; }
    if (sous) continue;
    const i = l.indexOf(':'); if (i < 0) continue;
    const cle = l.slice(0, i).split(';')[0].toUpperCase(), v = l.slice(i + 1);
    if (cle === 'DTSTART') { const d = dateIcs(v); if (d) { e.debut = d.date; e.jour = d.jour; } }
    else if (cle === 'DTEND') { const d = dateIcs(v); if (d) e.fin = d.date; }
    else if (cle === 'SUMMARY') e.titre = texte(v);
    else if (cle === 'LOCATION') e.lieu = texte(v);
    else if (cle === 'UID') e.uid = v.trim();
    else if (cle === 'STATUS') e.annule = v.trim() === 'CANCELLED';
    else if (cle === 'RRULE') e.regle = Object.fromEntries(v.split(';').map(x => x.split('=')));
    else if (cle === 'EXDATE') e.ex.push(...v.split(',').map(dateIcs).filter(Boolean).map(d => +d.date));
    else if (cle === 'RECURRENCE-ID') { const d = dateIcs(v); if (d) e.remplace = +d.date; }
  }
  // une occurrence déplacée ou annulée remplace celle de la série
  for (const x of out) if (x.remplace) for (const s of out) if (s.regle && s.uid === x.uid) s.ex.push(x.remplace);
  return out.filter(x => !x.annule);
}

const plus = (d, { j = 0, m = 0, a = 0 }) => new Date(d.getFullYear() + a, d.getMonth() + m, d.getDate() + j, d.getHours(), d.getMinutes(), d.getSeconds());

/* débuts des occurrences qui touchent [de, a[ */
function occurrences(e, de, a) {
  const duree = Math.max(0, (e.fin || (e.jour ? plus(e.debut, { j: 1 }) : e.debut)) - e.debut);
  const touche = d => d < a && +d + Math.max(duree, 1) > +de;
  if (!e.regle) return touche(e.debut) ? [[e.debut, duree]] : [];
  const r = e.regle, pas = Math.max(1, +r.INTERVAL || 1), limite = r.UNTIL ? dateIcs(r.UNTIL) : null, nb = +r.COUNT || Infinity;
  const fin = limite ? (limite.jour ? plus(limite.date, { j: 1 }) - 1 : +limite.date) : Infinity;
  const jours = r.FREQ === 'WEEKLY' && r.BYDAY ? r.BYDAY.split(',').map(x => JOURS[x.slice(-2)]).filter(x => x != null).sort((x, y) => (x + 6) % 7 - (y + 6) % 7) : null;
  const out = []; let vus = 0;
  for (let k = 0; k < MAX; k++) {
    let lot;
    if (r.FREQ === 'DAILY') lot = [plus(e.debut, { j: k * pas })];
    else if (r.FREQ === 'WEEKLY') {
      const lundi = plus(e.debut, { j: k * pas * 7 - (e.debut.getDay() + 6) % 7 });
      lot = jours ? jours.map(w => plus(lundi, { j: (w + 6) % 7 })) : [plus(e.debut, { j: k * pas * 7 })];
    } else if (r.FREQ === 'MONTHLY') lot = [plus(e.debut, { m: k * pas })].filter(d => d.getDate() === e.debut.getDate());
    else if (r.FREQ === 'YEARLY') lot = [plus(e.debut, { a: k * pas })].filter(d => d.getDate() === e.debut.getDate());
    else lot = k ? [] : [e.debut];
    for (const d of lot) {
      if (d < e.debut) continue;
      if (++vus > nb || +d > fin || d >= a) return out;
      if (touche(d) && !e.ex.includes(+d)) out.push([d, duree]);
    }
    if (!lot.length && !['MONTHLY', 'YEARLY'].includes(r.FREQ)) return out;
  }
  return out;
}

const cache = new Map();   // fichier → { mtime, evts }
function calendriers() {
  let fichiers = [];
  try { fichiers = fs.readdirSync(DIR).filter(f => /\.ics$/i.test(f)).sort(); } catch {}
  return fichiers.map((f, i) => {
    try {
      const p = path.join(DIR, f), mtime = fs.statSync(p).mtimeMs;
      if (cache.get(f)?.mtime !== mtime) cache.set(f, { mtime, evts: analyser(fs.readFileSync(p, 'utf8')) });
      return { title: f.replace(/\.ics$/i, ''), color: COULEURS[i % COULEURS.length], evts: cache.get(f).evts };
    } catch (e) { console.error('⚠️  agenda : ' + f + ' illisible : ' + e.message); return null; }
  }).filter(Boolean);
}

module.exports = {
  DIR,
  async list(de, a) {
    const from = new Date(de), to = new Date(a);
    if (isNaN(from) || isNaN(to) || to - from > 100 * 864e5) throw httpError(400, 'plage de dates invalide');
    const cals = calendriers(), events = [];
    for (const c of cals) c.evts.forEach((e, n) => {
      for (const [d, duree] of occurrences(e, from, to)) events.push({ id: `${c.title}-${n}-${+d}`, title: e.titre, detail: '', location: e.lieu || '',
        start: d.toISOString(), end: new Date(+d + duree).toISOString(), allDay: !!e.jour, calendar: c.title, color: c.color });
    });
    events.sort((x, y) => x.start.localeCompare(y.start));
    return { events, calendars: cals.map(({ title, color }) => ({ title, color })) };
  },
  async create() { throw httpError(501, 'agenda en lecture seule : ajoute l\'évènement dans ton calendrier, puis exporte-le en .ics'); },
};
