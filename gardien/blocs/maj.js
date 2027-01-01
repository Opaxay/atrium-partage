/* Bloc Mise à jour auto : git pull toutes les 5 min (atrium-update.timer, deploy/). Présent seulement si la minuterie est installée. */
const fs = require('fs'), path = require('path'), os = require('os');
const { tachePlanifiee } = require('../modeles');
const installe = fs.existsSync(path.join(os.homedir(), '.config/systemd/user/atrium-update.timer'));
module.exports = !installe ? null : tachePlanifiee({ id: 'maj', nom: 'Mise à jour auto', role: 'git pull toutes les 5 min', categorie: 'systeme',
  timer: 'atrium-update.timer', service: 'atrium-update.service', retardMax: 30 * 60000, depend: ['reseau'] });
