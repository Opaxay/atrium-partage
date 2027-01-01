/* Atrium — réglages de CETTE installation : ~/.config/atrium/config.json (hors du dépôt ; exemple : config.exemple.json).
   Tout est facultatif : un champ absent ou invalide reprend sa valeur par défaut. Réglages › Général en modifie une partie ;
   les services et les disques ne se changent que dans le fichier (redémarrer ensuite le gardien et Atrium). */
const fs = require('fs'), path = require('path'), os = require('os');

const FICHIER = path.join(os.homedir(), '.config', 'atrium', 'config.json');
const ONGLETS = ['argent', 'projets', 'atelier', 'achats', 'todo', 'voiture', 'agenda', 'dettes', 'fichiers'];
const TYPES = ['systemd', 'minuterie', 'docker'];

const txt = (v, def, n = 60) => { const t = String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, n); return t || def; };
const chemin = p => path.resolve(String(p).replace(/^~(?=\/|$)/, os.homedir()));
const tableau = v => Array.isArray(v) ? v : [];

let signale = '';
function brut() {
  let t; try { t = fs.readFileSync(FICHIER, 'utf8'); } catch { return {}; }
  try { signale = ''; const c = JSON.parse(t); return c && typeof c === 'object' && !Array.isArray(c) ? c : {}; }
  catch (e) { if (signale !== e.message) console.error('⚠️  config.json illisible, valeurs par défaut utilisées : ' + e.message); signale = e.message; return null; }
}

function lire() {
  const c = brut() || {}, f = c.fichiers || {};
  const disques = tableau(c.disques).filter(d => d && d.point).map(d => ({ nom: txt(d.nom, d.point), point: String(d.point), min: +d.min > 0 && +d.min < 1 ? +d.min : .1 }));
  const jours = {};
  for (const [k, v] of Object.entries(c.jours || {})) if (/^[0-6]$/.test(k)) jours[k] = txt(v, '');
  return {
    nom: txt(c.nom, ''), banque: txt(c.banque, 'Ma banque'), epargne: txt(c.epargne, 'Épargne'),
    jours,   // { "1": "Cours", "3": "Travail" } : 0 = dimanche, 1 = lundi…
    masques: tableau(c.masques).filter(x => ONGLETS.includes(x)),
    claude: { actif: c.claude?.actif === true },
    fichiers: { racine: chemin(f.racine || '~/Atrium/Fichiers'), modifiables: tableau(f.modifiables).length ? f.modifiables.map(String) : ['Documents'], notes: txt(f.notes, 'Documents/Notes', 200) },
    disques: disques.length ? disques : [{ nom: 'Système', point: '/', min: .1 }],
    services: tableau(c.services).filter(s => s && /^[a-z0-9][a-z0-9-]{0,30}$/.test(s.id || '') && TYPES.includes(s.type) && /^[\w@.:-]+$/.test(s.cible || ''))
      .map(s => ({ id: s.id, type: s.type, cible: s.cible, nom: txt(s.nom, s.id), role: txt(s.role, '', 120), url: /^https?:\/\//.test(s.url || '') ? s.url : null, port: +s.port || null })),
  };
}

/* ce que l'interface reçoit */
function publique() { const { nom, banque, epargne, jours, masques, claude } = lire(); return { nom, banque, epargne, jours, masques, claude: claude.actif }; }

/* modification depuis Réglages › Général : champs connus seulement, le reste du fichier est gardé tel quel */
function regler(b) {
  const c = brut();
  if (!c) throw Object.assign(new Error('config.json est illisible : corrige-le sur le serveur avant de l\'enregistrer d\'ici'), { status: 409 });
  for (const k of ['nom', 'banque', 'epargne']) if (k in b) c[k] = txt(b[k], '');
  if (Array.isArray(b.masques)) c.masques = b.masques.filter(x => ONGLETS.includes(x));
  if (typeof b.claude === 'boolean') c.claude = Object.assign({}, c.claude, { actif: b.claude });
  fs.mkdirSync(path.dirname(FICHIER), { recursive: true, mode: 0o700 });
  const tmp = FICHIER + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2) + '\n', { mode: 0o600 }); fs.renameSync(tmp, FICHIER);
  return publique();
}

/* adresse Tailscale d'Atrium d'après le dernier relevé (pour le lien d'une notification), ou null */
function lien(page) {
  try {
    const u = require('./store').read('serveur').mesure?.services?.find(s => s.id === 'atrium')?.lien?.url;
    return u ? u.replace(/\/?$/, '/') + '#/' + page : null;
  } catch { return null; }
}

module.exports = { FICHIER, lire, publique, regler, lien };
