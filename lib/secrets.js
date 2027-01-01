/* Atrium — coffre des mots de passe (Réglages › Coffre).
   On tape un mot de passe ou un PIN dans un champ masqué ; il est chiffré ici (AES-256-GCM) et n'est plus jamais
   renvoyé par l'API : l'interface ne voit que « renseigné le … · utilisé le … ».
   Seuls les programmes d'Atrium le déchiffrent, au moment où un service en a besoin (le gardien le colle dans
   l'entrée du programme qui le demande, comme on le taperait au clavier) : il n'est ni affiché, ni journalisé, ni
   passé en argument de commande (visible dans ps), ni écrit en clair sur le disque.
   Fichiers, hors du dépôt et hors de data/ (jamais synchronisés) :
     ~/.config/atrium/secrets.key       clé de 32 octets, droits 600
     ~/.config/atrium/secrets.enc.json  { cle: { iv, tag, data, le, utiliseLe } }, droits 600
   Limite honnête : un programme qui tourne sous le même compte Linux peut lire ces deux fichiers. Claude Code a des
   règles « deny » sur ces chemins et sur bin/secret.js (cf. ~/Atrium/.claude/settings.json) ; ce n'est pas une
   séparation cryptographique. */
const fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const DIR = process.env.BB_SECRETS_DIR || path.join(os.homedir(), '.config', 'atrium');
const CLE_F = path.join(DIR, 'secrets.key');
const COFFRE_F = path.join(DIR, 'secrets.enc.json');
const NOM_OK = /^[a-z0-9][a-z0-9._-]{1,63}$/;

function ecrire600(f, texte) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, texte, { mode: 0o600 });
  fs.renameSync(tmp, f);
}
function cle() {
  try { const k = fs.readFileSync(CLE_F); if (k.length === 32) return k; } catch {}
  if (fs.existsSync(CLE_F)) throw new Error('clé du coffre illisible');
  const k = crypto.randomBytes(32);
  ecrire600(CLE_F, k);
  return k;
}
function lire() { try { return JSON.parse(fs.readFileSync(COFFRE_F, 'utf8')); } catch { return {}; } }
function verifierNom(nom) { if (!NOM_OK.test(String(nom || ''))) { const e = new Error('nom de secret invalide'); e.status = 400; throw e; } }

/* enregistrer(nom, valeur) : remplace la valeur ; une valeur vide est refusée (pour effacer : effacer) */
function enregistrer(nom, valeur) {
  verifierNom(nom);
  valeur = String(valeur ?? '');
  if (!valeur || valeur.length > 4096) { const e = new Error(valeur ? 'valeur trop longue' : 'valeur vide'); e.status = 400; throw e; }
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', cle(), iv);
  c.setAAD(Buffer.from(nom));
  const data = Buffer.concat([c.update(valeur, 'utf8'), c.final()]);
  const tout = lire();
  tout[nom] = { iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: data.toString('base64'), le: new Date().toISOString(), utiliseLe: tout[nom]?.utiliseLe || null };
  ecrire600(COFFRE_F, JSON.stringify(tout, null, 1));
}
function effacer(nom) {
  verifierNom(nom);
  const tout = lire();
  if (!tout[nom]) return false;
  delete tout[nom];
  ecrire600(COFFRE_F, JSON.stringify(tout, null, 1));
  return true;
}
/* valeur(nom) → la chaîne en clair, ou null. Réservé aux programmes d'Atrium (gardien, scripts) : jamais à l'API HTTP. */
function valeur(nom) {
  verifierNom(nom);
  const tout = lire(), x = tout[nom];
  if (!x) return null;
  const d = crypto.createDecipheriv('aes-256-gcm', cle(), Buffer.from(x.iv, 'base64'));
  d.setAAD(Buffer.from(nom));
  d.setAuthTag(Buffer.from(x.tag, 'base64'));
  const v = Buffer.concat([d.update(Buffer.from(x.data, 'base64')), d.final()]).toString('utf8');
  try { x.utiliseLe = new Date().toISOString(); ecrire600(COFFRE_F, JSON.stringify(tout, null, 1)); } catch {}
  return v;
}
/* etat() → { nom: { le, utiliseLe } } : ce que l'interface a le droit de voir */
function etat() {
  const out = {};
  for (const [k, x] of Object.entries(lire())) out[k] = { le: x.le || null, utiliseLe: x.utiliseLe || null };
  return out;
}

module.exports = { enregistrer, effacer, valeur, etat, NOM_OK };
