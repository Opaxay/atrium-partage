/* Atrium — relais vers le gardien des services (gardien/index.js, 127.0.0.1:4321) et coffre des mots de passe.
   - commande(action, corps) : vérifier, réparer, reconnecter, répondre à une question du gardien (code, adresse…)
   - secrets : enregistrer / effacer un secret DÉCLARÉ par un bloc (liste dans data/gardien.json) ; aucune route ne renvoie
     jamais une valeur. Après un enregistrement, le gardien revérifie le service concerné (il se reconnecte s'il le faut).
   - surveiller() : Atrium relance le gardien s'il ne répond plus (le gardien, lui, relance Atrium). */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const store = require('./store');
const secrets = require('./secrets');

const URL_G = 'http://127.0.0.1:' + (process.env.BB_GARDIEN_PORT || 4321);
const JETON_F = path.join(os.homedir(), '.config', 'atrium', 'gardien.token');
const ACTIONS = ['verifier', 'reparer', 'reconnecter', 'reponse'];
const jeton = () => { try { return fs.readFileSync(JETON_F, 'utf8').trim(); } catch { return ''; } };

async function appel(action, corps = {}) {
  const r = await fetch(URL_G + '/' + action, { method: corps ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + jeton(), 'Content-Type': 'application/json' },
    body: corps ? JSON.stringify(corps) : undefined, signal: AbortSignal.timeout(action === 'verifier' ? 120000 : 15000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw store.httpError(r.status === 401 ? 502 : r.status, j.error || 'le gardien refuse');
  return j;
}
async function commande(action, corps) {
  if (!ACTIONS.includes(action)) throw store.httpError(404, 'action inconnue');
  try { return await appel(action, corps || {}); }
  catch (e) { if (e.status) throw e; throw store.httpError(503, 'le gardien ne répond pas'); }
}

const declares = () => (store.read('gardien').coffre || []);
function trouver(nom) {
  const d = declares().find(x => x.nom === nom);
  if (!d) throw store.httpError(404, 'secret non déclaré par un service');
  return d;
}
async function enregistrer(nom, valeur) {
  const d = trouver(nom);
  secrets.enregistrer(nom, valeur);
  const bloc = (store.read('gardien').services || []).find(s => (s.secrets || []).includes(nom));
  if (bloc) commande('verifier', { id: bloc.id }).catch(() => {});
  return { ok: true, nom, libelle: d.libelle };
}
function effacer(nom) { trouver(nom); return { ok: secrets.effacer(nom) }; }

/* Atrium relance le gardien après deux silences de suite (toutes les 2 min) */
let silences = 0;
function surveiller() {
  setInterval(async () => {
    try { await appel('etat', null); silences = 0; }
    catch {
      if (++silences < 2) return;
      silences = 0;
      console.error('gardien muet : redémarrage d\'atrium-gardien.service');
      cp.execFile('systemctl', ['--user', 'restart', 'atrium-gardien.service'], { timeout: 60000 }, () => {});
    }
  }, 2 * 60000).unref();
}

module.exports = { commande, enregistrer, effacer, surveiller };
