/* Atrium — registre Argent.csv (compte courant).
   Format : Date;Type;Catégorie;Libellé;Montant;Solde — `;`, virgule décimale, trié par date.
   Insérer/supprimer une ligne décale les soldes suivants du même montant, ce qui préserve
   les recalages historiques. Sauvegarde horodatée dans Argent/backups/ui/ avant chaque écriture. */
const fs = require('fs'), path = require('path');
const store = require('./store');
const { BB, writeAtomic, journal, httpError } = store;
const banque = require('./banque');   // dernière lecture bancaire déposée (Argent/import), lecture seule

const CSV = path.join(BB, 'Argent', 'Argent.csv');
const BACKUPS = path.join(BB, 'Argent', 'backups', 'ui');
const HEADER = 'Date;Type;Catégorie;Libellé;Montant;Solde';
/* Facultatif : historique d'avant le registre, par exemple reconstitué depuis des relevés. LECTURE SEULE, sert aux graphiques
   et à la navigation. Colonnes : Date;Type;Catégorie;Libellé;Montant;Solde;SoldeCourant. « Transfert » = vers un autre de tes comptes. */
const HISTO = path.join(BB, 'Argent', 'historique-banque.csv');
/* Facultatif : solde du compte courant en fin de journée (Date;Solde;Source), pour la courbe d'Argent. Lecture seule. */
const HISTO_COURANT = path.join(BB, 'Argent', 'historique-courant.csv');
function histoCourant() {
  let txt; try { txt = fs.readFileSync(HISTO_COURANT, 'utf8'); } catch { return []; }
  return txt.split('\n').filter(l => l.trim()).slice(1).map(l => { const c = l.split(';'); return { date: c[0], solde: num(c[1]), src: c[2] }; });
}
/* Opérations importées de la banque (node bb.js argent-banque) : écrites tout de suite dans Argent.csv, avec un libellé et une
   catégorie devinés, elles attendent ici d'être complétées d'un clic. Une ligne sort de la liste quand on l'enregistre ou la supprime. */
const A_CLASSER = path.join(BB, 'Argent', 'a-classer.json');
const lirePending = () => { try { return JSON.parse(fs.readFileSync(A_CLASSER, 'utf8')); } catch { return []; } };
const ecrirePending = l => writeAtomic(A_CLASSER, JSON.stringify(l, null, 1) + '\n');
function histo() {
  let txt; try { txt = fs.readFileSync(HISTO, 'utf8'); } catch { return []; }
  return txt.split('\n').filter(l => l.trim()).slice(1).map(line => {
    const c = line.split(';');
    return { histo: true, date: c[0], type: c[1], cat: c[2], lib: c[3], montant: num(c[4]), solde: num(c[5]), courant: c[6] ? num(c[6]) : null };
  });
}
const CATS = ['Voiture', 'Bouffe', 'Sortie', 'Online', 'Obligation', 'Plaisir', 'Revenu', 'Transfert'];   // Transfert = vers un autre de tes comptes, ni dépense ni revenu

const num = s => parseFloat(String(s).replace(/\s/g, '').replace(',', '.'));
const r2 = n => Math.round(n * 100) / 100;
const fmtMontant = n => Number.isInteger(r2(n)) ? String(r2(n)) : r2(n).toFixed(2).replace('.', ',');
const fmtSolde = n => r2(n).toFixed(2).replace('.', ',');
const signed = row => row.type === 'Revenu' ? row.montant : -row.montant;
const sig = row => [row.date, row.lib, fmtMontant(row.montant)].join('|');

function load() {
  if (!fs.existsSync(CSV)) { fs.mkdirSync(path.dirname(CSV), { recursive: true }); writeAtomic(CSV, HEADER + '\n'); }   // première utilisation
  const lines = fs.readFileSync(CSV, 'utf8').replace(/^﻿/, '').split('\n').filter(l => l.trim());
  if (lines[0] !== HEADER) throw httpError(500, 'en-tête Argent.csv inattendu : ' + lines[0]);
  return lines.slice(1).map(line => {
    const c = line.split(';');
    return { date: c[0], type: c[1], cat: c[2], lib: c[3], montant: num(c[4]), solde: num(c[5]), raw: line, rawM: c[4] };
  });
}

function save(rows) {
  fs.mkdirSync(BACKUPS, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 19);
  try { fs.copyFileSync(CSV, path.join(BACKUPS, `Argent-${stamp}.csv`), fs.constants.COPYFILE_EXCL); } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const body = rows.map(r => r.raw && !r.dirty ? r.raw
    : [r.date, r.type, r.cat, r.lib, r.rawM ?? fmtMontant(r.montant), fmtSolde(r.solde)].join(';'));
  writeAtomic(CSV, [HEADER, ...body].join('\n') + '\n');
}

function validate(e) {
  const entry = {
    date: String(e.date || ''),
    type: e.type === 'Revenu' ? 'Revenu' : 'Dépense',
    cat: String(e.cat || ''),
    lib: String(e.lib || '').replace(/[;\r\n]+/g, ' ').trim().slice(0, 80),
    montant: r2(num(e.montant)),
  };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date) || isNaN(Date.parse(entry.date))) throw httpError(400, 'date invalide');
  if (!CATS.includes(entry.cat)) throw httpError(400, 'catégorie invalide');
  if (entry.type === 'Revenu') entry.cat = 'Revenu';
  if (entry.type === 'Dépense' && entry.cat === 'Revenu') throw httpError(400, 'une dépense ne peut pas être en catégorie Revenu');
  if (!entry.lib) throw httpError(400, 'libellé manquant');
  if (!(entry.montant > 0)) throw httpError(400, 'montant invalide');
  return entry;
}

function insertRow(rows, entry) {
  let pos = rows.length;
  while (pos > 0 && rows[pos - 1].date > entry.date) pos--;
  const prev = pos > 0 ? rows[pos - 1].solde : (rows.length ? rows[0].solde - signed(rows[0]) : 0);
  const row = Object.assign({}, entry, { solde: r2(prev + signed(entry)), dirty: true });
  for (let j = pos; j < rows.length; j++) { rows[j].solde = r2(rows[j].solde + signed(entry)); rows[j].dirty = true; }
  rows.splice(pos, 0, row);
  return pos;
}

function removeRow(rows, index, expected) {
  const row = rows[index];
  if (!row || sig(row) !== expected) throw httpError(409, 'la ligne a changé entre-temps — recharge la page');
  for (let j = index + 1; j < rows.length; j++) { rows[j].solde = r2(rows[j].solde - signed(row)); rows[j].dirty = true; }
  rows.splice(index, 1);
  return row;
}

function view(rows) {
  const pend = new Map(lirePending().map(p => [p.sig, p]));
  return { rows: rows.map((r, i) => {
    const s = sig(r), p = pend.get(s);
    return Object.assign({ i, date: r.date, type: r.type, cat: r.cat, lib: r.lib, montant: r.montant, solde: r.solde, sig: s },
      p ? { aClasser: { banque: p.banque, note: p.note || null } } : {});
  }), cats: CATS };
}
// la ligne a été vue (enregistrée ou supprimée) : elle sort de la liste « à compléter »
function retirerPending(s) {
  const l = lirePending(), reste = l.filter(p => p.sig !== s);
  if (reste.length !== l.length) ecrirePending(reste);
}

/* Import automatique depuis la banque. items : [{ date, type, cat, lib, montant, banque, note? }].
   Une opération déjà présente (même date, même sens, même montant) n'est jamais réécrite. → { ajoutees, enAttente } */
function importBanque(items) {
  const rows = load(), pend = lirePending(), ajoutees = [];
  for (const it of items || []) {
    const entry = validate(Object.assign({}, it, { cat: CATS.includes(it.cat) ? it.cat : 'Plaisir' }));
    if (rows.some(r => r.date === entry.date && r.type === entry.type && Math.abs(r.montant - entry.montant) < .005 && (r.lib === entry.lib || pend.some(p => p.sig === sig(r))))) continue;
    insertRow(rows, entry);
    const s = sig(entry);
    pend.push({ sig: s, date: entry.date, montant: entry.montant, type: entry.type, banque: String(it.banque || '').slice(0, 120),
      note: it.note ? String(it.note).slice(0, 200) : null, le: new Date().toISOString() });
    ajoutees.push(entry);
  }
  if (ajoutees.length) {
    save(rows); ecrirePending(pend);
    for (const e of ajoutees) journal('argent', 'import banque', `${e.date} ${e.type} ${e.cat} ${e.lib} ${fmtMontant(e.montant)} €`);
  }
  return { ajoutees: ajoutees.length, enAttente: pend.length, lignes: ajoutees };
}

module.exports = {
  CSV, A_CLASSER, importBanque, enAttente: () => lirePending().length,
  // banque : solde lu à la banque (avec date et heure) + état des prélèvements fixes rapprochés des opérations
  list: () => Object.assign(view(load()), { histo: histo(), courant: histoCourant(), banque: banque.etat(store.read('reglages').fixes || []) }),
  add(e) {
    const entry = validate(e), rows = load();
    insertRow(rows, entry); save(rows);
    journal('argent', 'ajout', `${entry.date} ${entry.type} ${entry.cat} ${entry.lib} ${fmtMontant(entry.montant)} €`);
    return view(rows);
  },
  edit(index, expected, e) {
    const entry = validate(e), rows = load();
    const old = removeRow(rows, index, expected);
    insertRow(rows, entry); save(rows); retirerPending(expected);
    journal('argent', 'modif', `${old.lib} ${fmtMontant(old.montant)} € → ${entry.date} ${entry.lib} ${fmtMontant(entry.montant)} €`);
    return view(rows);
  },
  remove(index, expected) {
    const rows = load();
    const old = removeRow(rows, index, expected); save(rows); retirerPending(expected);
    journal('argent', 'suppression', `${old.date} ${old.lib} ${fmtMontant(old.montant)} €`);
    return view(rows);
  },
};
