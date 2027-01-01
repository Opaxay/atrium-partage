/* Atrium — lecture bancaire, FACULTATIVE et en lecture seule. Atrium ne se connecte à aucune banque : il lit deux fichiers
   déposés dans ~/Atrium/Argent/import/ par un script à toi (par exemple avec woob). Format : docs/BANQUE.md.
     banque-soldes.json      soldes lus (date + heure)
     banque-operations.json  opérations lues, avec leur statut (registre | nouvelle | interne | dab | anterieure | hors-registre)
   Ce module n'écrit RIEN : ni Argent.csv, ni les réglages.

   Prélèvements fixes : à chaque lecture, chaque fixe attendu (reglages.fixes) est rapproché des débits du compte : mot-clé
   (libellé ou motsCles) et montant à ±20 %, ou montant exact au centime, dans une fenêtre de ±FENETRE jours autour du jour prévu.
   Trouvé → « prélevé » avec la date et le montant réels. Pas trouvé GRACE jours après la date prévue, alors que la banque a été
   lue après → « non vu » (alerte). Un fixe n'est pas attendu avant son `creeLe`. */
const fs = require('fs'), path = require('path');
const { BB } = require('./store');

const DIR = path.join(BB, 'Argent', 'import');
const FENETRE = 10;   // jours autour de la date prévue
const COURANT = /courant|c\/c|ch[eè]ques?/i;   // noms reconnus comme « compte courant »
const GRACE = 4;      // jours après la date prévue avant de dire « non vu »

const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => iso(new Date());
const parseDay = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const days = (a, b) => Math.round((parseDay(b) - parseDay(a)) / 864e5);
const plusDays = (s, n) => { const d = parseDay(s); d.setDate(d.getDate() + n); return iso(d); };
const ym = s => s.slice(0, 7);
const lastDay = k => new Date(+k.slice(0, 4), +k.slice(5, 7), 0).getDate();
const addMonth = (k, n) => { const d = new Date(+k.slice(0, 4), +k.slice(5, 7) - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const fixeDue = (f, k) => `${k}-${pad(Math.min(+f.jour || 1, lastDay(k)))}`;
const norm = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim();
const fixeKeys = f => [f.lib, ...String(f.motsCles || '').split(',')].map(norm).filter(k => k.length >= 3);

const lire = f => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch { return null; } };

/* Rapprochement fixes ↔ opérations. Renvoie { 'AAAA-MM': [{ id, lib, etat, due, date?, montant?, libelle? }] }
   pour chaque mois dont la fenêtre est entièrement couverte par la lecture (sinon : rien, l'UI garde le registre). */
function fixesBanque(fixes, ops, depuis, luLe, t = today()) {
  if (!depuis || !luLe) return {};
  const debits = ops.filter(o => o.suivi && +o.montant < 0 && !['interne', 'dab'].includes(o.statut))
    .map(o => ({ date: o.date, a: Math.abs(+o.montant), l: norm(o.libelle), libelle: o.libelle, statut: o.statut }));
  const fin = luLe < t ? luLe : t;
  const attentes = [];
  for (let k = ym(depuis); k <= ym(t); k = addMonth(k, 1))
    for (const f of fixes) {
      if (!(+f.montant > 0) || (f.creeLe && ym(f.creeLe) > k)) continue;
      const due = fixeDue(f, k);
      if (plusDays(due, FENETRE) < depuis) continue;           // fenêtre entièrement avant la lecture
      attentes.push({ f, k, due, partiel: plusDays(due, -FENETRE) < depuis });
    }
  // candidats (attente, opération) triés du plus sûr au moins sûr ; chaque opération ne sert qu'une fois
  const cands = [];
  attentes.forEach((x, ia) => {
    const keys = fixeKeys(x.f), m = +x.f.montant;
    debits.forEach((o, io) => {
      const ecartJ = Math.abs(days(x.due, o.date));
      if (ecartJ > FENETRE) return;
      const ecartM = Math.abs(o.a - m);
      const motCle = keys.some(k => o.l.includes(k));
      if (motCle ? ecartM > Math.max(.5, m * .2) : ecartM > .005) return;
      cands.push({ ia, io, score: (motCle ? 0 : 1000) + ecartM * 10 + ecartJ });
    });
  });
  cands.sort((a, b) => a.score - b.score);
  const prisA = new Map(), prisO = new Set();
  for (const c of cands) if (!prisA.has(c.ia) && !prisO.has(c.io)) { prisA.set(c.ia, c.io); prisO.add(c.io); }
  const out = {};
  attentes.forEach((x, ia) => {
    const o = prisA.has(ia) ? debits[prisA.get(ia)] : null;
    if (!o && x.partiel) return;                                  // pas trouvé, mais le début de la fenêtre n'a pas été lu : on ne sait pas
    const limite = plusDays(x.due, GRACE);
    const etat = o ? 'preleve' : (limite < t && limite <= fin) ? 'non_vu' : 'attendu';
    (out[x.k] ||= []).push(Object.assign({ id: x.f.id, lib: x.f.lib, etat, due: x.due },
      o ? { date: o.date, montant: o.a, libelle: o.libelle, aSaisir: o.statut === 'nouvelle' } : {}));
  });
  return out;
}

/* Début réel de la lecture du compte courant : la banque peut rendre moins d'historique que demandé. */
function couverture(o) {
  const debuts = Object.entries(o.debut || {}).filter(([c]) => COURANT.test(c)).map(([, d]) => d);
  return [o.depuis, ...debuts].filter(Boolean).sort().at(-1) || null;
}

/* Résumé pour l'UI (/api/argent → banque) : pas de numéro de compte, pas de libellé hors des fixes. */
function etat(fixes = []) {
  const s = lire('banque-soldes.json');
  if (!s) return null;
  const o = lire('banque-operations.json') || {};
  const ops = o.operations || [];
  return {
    lu: s.lu || s.le, le: s.le, totalSuivi: s.totalSuivi ?? null,
    // solde affiché : le compte courant seul
    courant: (() => { const c = (s.comptes || []).filter(c => COURANT.test(c.compte) && c.solde != null); return c.length ? Math.round(c.reduce((a, c) => a + c.solde, 0) * 100) / 100 : null; })(), registre: s.registre || null, accord: s.accord || null,
    aSaisir: s.aSaisir ?? ops.filter(x => x.statut === 'nouvelle').length, proposition: s.proposition || null,
    comptes: (s.comptes || []).map(c => ({ compte: c.compte, type: c.type, suivi: c.suivi ?? COURANT.test(c.compte), solde: c.solde,
      attente: (c.enAttente || []).map(x => ({ date: x.date, montant: x.montant })) })),   // attente : listé par la banque, pas encore dans son solde (déjà déduit)
    fixes: fixesBanque(fixes, ops, couverture(o), String(s.lu || s.le || '').slice(0, 10)),
  };
}

/* Fixes non vus du mois en cours et du précédent (alerte téléphone). */
function nonVus(fixes, t = today()) {
  const e = etat(fixes);
  if (!e) return [];
  return [addMonth(ym(t), -1), ym(t)].flatMap(k => (e.fixes[k] || []).filter(x => x.etat === 'non_vu' && days(x.due, t) <= 35));
}

module.exports = { DIR, etat, fixesBanque, nonVus };
