/* Atrium — stockage JSON local (~/Atrium/data).
   Un fichier par domaine, écriture atomique, journal des modifications
   (journal.jsonl) qu’Atrium relit en début de session. */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const BB = path.join(os.homedir(), 'Atrium');
const DATA = path.join(BB, 'data');
fs.mkdirSync(DATA, { recursive: true });

// Documents connus : valeur par défaut + listes éditables élément par élément
const DOCS = {
  todo:     { def: { items: [] }, lists: ['items'] },
  achats:   { def: { items: [] }, lists: ['items'] },
  dettes:   { def: { items: [] }, lists: ['items'] },
  memo:     { def: { items: [] }, lists: ['items'] },
  epargne:  { def: { objectif: {}, dca: {}, releves: [] }, lists: ['releves'] },
  voiture:  { def: { infos: {}, statut: {}, km: [], pleins: [], entretien: [], codes: [], pieces: [], contacts: [] },
              lists: ['km', 'pleins', 'entretien', 'codes', 'pieces', 'contacts'] },
  reglages: { def: { budgets: {}, revenuMensuel: null, fixes: [] }, lists: ['fixes'] },
  sport:    { def: { semaine: {}, seances: {} }, lists: [] },
  projets:  { def: { items: [] }, lists: ['items'] },
  depots:   { def: { items: [], sans: [], changeLe: null }, lists: [] },   // rempli par lib/depots.js (lecture des dépôts GitHub)
  serveur:  { def: { mesure: null }, lists: [] },   // rempli par lib/serveur.js (état du serveur maison, toutes les 5 min)
  gardien:  { def: { services: [], incidents: [], coffre: [] }, lists: [] },   // écrit par gardien/index.js (un bloc par service, incidents, coffre sans valeurs)
  colis:    { def: { items: [] }, lists: ['items'] },   // colis en cours, suivis par lib/colis.js (carte de l'Accueil)
  propositions: { def: { items: [] }, lists: [] },   // propositions tirées des mails (lib/propositions.js) : routes dédiées, pas d'édition libre
};

const file = name => {
  if (!DOCS[name]) throw httpError(404, 'document inconnu : ' + name);
  return path.join(DATA, name + '.json');
};

function httpError(status, msg) { const e = new Error(msg); e.status = status; return e; }

function writeAtomic(p, content) {
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, p);
}

function read(name) {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') return structuredClone(DOCS[name].def);
    if (e instanceof SyntaxError) throw httpError(500, name + '.json illisible (JSON invalide) : ' + e.message);
    throw e;
  }
}

function write(name, doc) { writeAtomic(file(name), JSON.stringify(doc, null, 2) + '\n'); }

const newId = () => Date.now().toString(36) + crypto.randomBytes(2).toString('hex');

const label = it => it.titre || it.nom || it.texte || it.lib || it.code || it.date || it.id;

let SOURCE = 'ui';
const setSource = s => { SOURCE = s; };

function journal(domaine, action, resume) {
  const line = JSON.stringify({ ts: new Date().toISOString(), source: SOURCE, domaine, action, resume: String(resume).slice(0, 160) });
  fs.appendFileSync(path.join(DATA, 'journal.jsonl'), line + '\n');
}

function readJournal(limit = 100) {
  let t = '';
  try { t = fs.readFileSync(path.join(DATA, 'journal.jsonl'), 'utf8'); } catch { return []; }
  return t.trim().split('\n').filter(Boolean).slice(-limit).reverse()
    .map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}

function listOf(name, list) {
  if (!DOCS[name].lists.includes(list)) throw httpError(404, 'liste inconnue : ' + name + '/' + list);
  const doc = read(name);
  if (!Array.isArray(doc[list])) doc[list] = [];
  return doc;
}

// Champs simples (non-listes) fusionnés au premier niveau
function patch(name, fields) {
  const doc = read(name);
  for (const [k, v] of Object.entries(fields || {})) {
    if (DOCS[name].lists.includes(k)) continue;
    doc[k] = (v && typeof v === 'object' && !Array.isArray(v) && doc[k] && typeof doc[k] === 'object')
      ? Object.assign({}, doc[k], v) : v;
  }
  write(name, doc);
  journal(name, 'réglage', Object.keys(fields || {}).join(', '));
  return doc;
}

function add(name, list, item) {
  const doc = listOf(name, list);
  const it = Object.assign({ id: newId(), creeLe: new Date().toISOString().slice(0, 10) }, item);
  doc[list].push(it);
  write(name, doc);
  journal(name + (list === 'items' ? '' : '/' + list), 'ajout', label(it));
  return it;
}

function update(name, list, id, fields) {
  const doc = listOf(name, list);
  const it = doc[list].find(x => x.id === id);
  if (!it) throw httpError(404, 'élément introuvable (modifié ailleurs ?)');
  delete fields.id;
  Object.assign(it, fields);
  write(name, doc);
  journal(name + (list === 'items' ? '' : '/' + list), 'modif', label(it));
  return it;
}

function remove(name, list, id) {
  const doc = listOf(name, list);
  const i = doc[list].findIndex(x => x.id === id);
  if (i < 0) throw httpError(404, 'élément introuvable (déjà supprimé ?)');
  const [it] = doc[list].splice(i, 1);
  write(name, doc);
  journal(name + (list === 'items' ? '' : '/' + list), 'suppression', label(it));
  return it;
}

module.exports = { BB, DATA, DOCS, read, write, patch, add, update, remove, journal, readJournal, writeAtomic, httpError, newId, setSource };
