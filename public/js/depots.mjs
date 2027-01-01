/* Atrium — lecture du fichier PROCHAINE.md de chaque dépôt GitHub, utilisée par le serveur (lib/depots.js).
   Aucune IA : de simples lignes « clé: valeur ». Lecture seule. */
export const FICHIER = 'PROCHAINE.md';
export const QUERY = `query { viewer { repositories(first: 100, ownerAffiliations: OWNER, orderBy: { field: PUSHED_AT, direction: DESC }) { nodes {
  name url isPrivate isArchived pushedAt object(expression: "HEAD:${FICHIER}") { ... on Blob { text } } } } } }`;

const sansAccent = s => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const CLES = { projet: 'projet', tache: 'tache', 'prochaine tache': 'tache', condition: 'condition', echeance: 'echeance', maj: 'maj', 'mis a jour': 'maj' };

function versDate(v) {
  let m = String(v || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) { const f = String(v || '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/); if (f) m = [0, f[3], f[2].padStart(2, '0'), f[1].padStart(2, '0')]; }
  if (!m) return null;
  const iso = `${m[1]}-${m[2]}-${m[3]}`;
  return isNaN(Date.parse(iso)) ? null : iso;
}

/* Lit les lignes « clé: valeur » ; tout le reste (titres, commentaires, texte libre) est ignoré. */
export function lire(texte) {
  const brut = {};
  for (const ligne of String(texte).split(/\r?\n/)) {
    const m = ligne.match(/^\s*(?:[-*]\s*)?\**([A-Za-zÀ-ÿ ]{2,20}?)\**\s*:\s*(.*)$/);
    if (!m) continue;
    const cle = CLES[sansAccent(m[1])];
    if (cle && brut[cle] === undefined) brut[cle] = m[2].replace(/\*+$/, '').trim();
  }
  const soucis = [];
  const tache = (brut.tache || '').slice(0, 200);
  if (!tache) soucis.push('tâche manquante');
  const c = (brut.condition || '').trim();
  let condition;
  if (!c) { condition = { type: 'continue' }; soucis.push('condition manquante (lue comme « continue »)'); }
  else if (/^continue\.?$/i.test(c)) condition = { type: 'continue' };
  else if (versDate(c)) condition = { type: 'date', date: versDate(c) };
  else condition = { type: 'attente', texte: c.slice(0, 200) };
  let echeance = null;
  if (brut.echeance && !/^(aucune|-|—)?$/i.test(brut.echeance)) { echeance = versDate(brut.echeance); if (!echeance) soucis.push('échéance illisible (attendu AAAA-MM-JJ)'); }
  return { projet: (brut.projet || '').slice(0, 80), tache, condition, echeance, maj: versDate(brut.maj), soucis };
}

/* Réponse GraphQL → { items, sans } */
export function versDepots(reponse) {
  const nodes = reponse.data.viewer.repositories.nodes.filter(n => !n.isArchived);
  const items = nodes.filter(n => n.object && typeof n.object.text === 'string').map(n => {
    const f = lire(n.object.text);
    return Object.assign({ id: n.name, depot: n.name, url: n.url, prive: n.isPrivate, pousseLe: n.pushedAt }, f, { projet: f.projet || n.name });
  }).sort((a, b) => a.depot.localeCompare(b.depot));
  return { items, sans: nodes.filter(n => !n.object).map(n => n.name).sort() };
}
