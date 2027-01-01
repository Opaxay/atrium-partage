/* Bloc Réveil du PC : minuterie du Wake-on-LAN (reveil-pc.timer). Un PC qui ne se réveille pas est noté, pas « réparé ». */
const { tachePlanifiee } = require('../modeles');
const installe = require('fs').existsSync(require('path').join(require('os').homedir(), '.config/systemd/user/reveil-pc.timer'));
module.exports = !installe ? null : tachePlanifiee({ id: 'reveilpc', nom: 'Réveil du PC', role: 'Wake-on-LAN programmé (reveil-pc.timer)', categorie: 'maison',
  timer: 'reveil-pc.timer', service: 'reveil-pc.service', periode: 15 * 60000,
  // un PC éteint ou débranché fait échouer le réveil : c'est une information, pas une panne à « réparer » (ce serait le rallumer)
  async analyser(s, r) { return Object.assign(r, { voyant: 'on', etat: 'active', detail: s.resultat && s.resultat !== 'success' ? 'dernier réveil : PC pas réveillé' : '' }); } });
