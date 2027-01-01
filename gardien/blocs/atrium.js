/* Bloc Atrium : le panel lui-même (atrium.service, 127.0.0.1:4317). Le gardien le relance s'il ne répond plus ;
   Atrium, de son côté, relance le gardien (lib/serveur.js) : chacun surveille l'autre. */
const { serviceContinu } = require('../modeles');
module.exports = serviceContinu({ id: 'atrium', nom: 'Atrium', role: 'le panel et son API (atrium.service, port 4317)', unite: 'atrium.service',
  url: `http://127.0.0.1:${process.env.BB_PORT || 4317}/`, periode: 60000 });
