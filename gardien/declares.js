/* Gardien — services déclarés dans la config (« services »), sans écrire de code :
     { "id": "photos", "nom": "Immich", "type": "docker",    "cible": "immich_server",  "url": "http://127.0.0.1:2283/api/server/ping", "port": 2283 }
     { "id": "bot",    "nom": "Mon bot", "type": "systemd",   "cible": "mon-bot.service" }
     { "id": "sauv",   "nom": "Sauvegarde", "type": "minuterie", "cible": "sauvegarde" }      → sauvegarde.timer + sauvegarde.service
   url : sonde facultative. port : si `tailscale serve` publie ce port, un lien apparaît dans État du serveur.
   Le gardien redémarre le service s'il tombe ; pour une réparation plus fine, écrire un bloc dans gardien/blocs/ (modeles.js). */
const { serviceContinu, tachePlanifiee, conteneurDocker } = require('./modeles');
const RESERVES = ['reseau', 'docker', 'tailscale', 'atrium', 'disques', 'maj', 'reveilpc', 'gardien'];

module.exports = () => require('../lib/config').lire().services.filter(s => {
  if (RESERVES.includes(s.id)) { console.error(`config : l'identifiant « ${s.id} » est réservé, service ignoré`); return false; }
  return true;
}).map(s => {
  const base = { id: s.id, nom: s.nom, role: s.role || s.cible, categorie: 'perso' };
  const url = s.url || undefined;
  if (s.type === 'docker') return conteneurDocker({ ...base, conteneur: s.cible, url });
  if (s.type === 'minuterie') { const n = s.cible.replace(/\.(timer|service)$/, ''); return tachePlanifiee({ ...base, timer: n + '.timer', service: n + '.service' }); }
  return serviceContinu({ ...base, unite: s.cible, url });
});
