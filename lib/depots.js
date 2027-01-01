/* Atrium — lecture automatique des dépôts GitHub de l'utilisateur (commande gh connectée), côté serveur.
   Chaque dépôt de projet porte un fichier PROCHAINE.md à sa racine : la prochaine tâche, la condition pour la faire, une échéance.
   Toutes les 5 minutes, une seule requête récupère ce fichier dans tous les dépôts ; le résultat est rangé dans data/depots.json.
   Lecture des lignes de PROCHAINE.md : public/js/depots.mjs. Lecture seule, rien n'est jamais écrit dans les dépôts. */
const cp = require('child_process'), fs = require('fs'), path = require('path'), { pathToFileURL } = require('url');
const store = require('./store');

const commun = import(pathToFileURL(path.join(__dirname, '..', 'public', 'js', 'depots.mjs')).href);
const PERIODE = 5 * 60 * 1000;
const GH = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh'].find(p => { try { fs.accessSync(p, fs.constants.X_OK); return true; } catch { return false; } }) || 'gh';

function gh(args) {
  return new Promise((res, rej) => cp.execFile(GH, args, { timeout: 20000, maxBuffer: 4 << 20 }, (e, out, err) =>
    e ? rej(new Error((String(err || '').trim().split('\n')[0] || e.message).slice(0, 160))) : res(out)));
}

let etat = { luLe: null, erreur: '' }, enCours = null;

function releve() {
  enCours ||= (async () => {
    try {
      const { QUERY, FICHIER, versDepots } = await commun;
      const { items, sans } = versDepots(JSON.parse(await gh(['api', 'graphql', '-f', 'query=' + QUERY])));
      const avant = store.read('depots');
      // on n'écrit que si le contenu a changé : pas de rafraîchissement inutile des écrans toutes les 5 minutes
      if (JSON.stringify([avant.items, avant.sans]) !== JSON.stringify([items, sans])) {
        store.write('depots', { items, sans, changeLe: new Date().toISOString() });
        store.journal('depots', 'relevé', `${items.length} dépôt${items.length > 1 ? 's' : ''} avec ${FICHIER}`);
      }
      etat = { luLe: new Date().toISOString(), erreur: '' };
    } catch (e) { etat = { luLe: etat.luLe, erreur: e.message }; }
    return etat;
  })().finally(() => { enCours = null; });
  return enCours;
}

module.exports = {
  releve,
  status: () => Object.assign({ periodeMin: PERIODE / 60000 }, etat),
  start() { setTimeout(releve, 4000).unref(); setInterval(releve, PERIODE).unref(); },
};
