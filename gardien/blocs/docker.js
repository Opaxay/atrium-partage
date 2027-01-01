/* Bloc Docker : le moteur des conteneurs. Service système : sans sudo, le gardien
   ne peut que constater ; les blocs conteneurs en dépendent. */
const o = require('../outils');
const present = ['/usr/bin/docker', '/usr/local/bin/docker', '/snap/bin/docker'].some(p => require('fs').existsSync(p));
module.exports = !present ? null : {
  id: 'docker', nom: 'Docker', role: 'moteur des conteneurs (service système)', categorie: 'systeme', periode: 2 * 60000, depend: [],
  async verifier() {
    const r = await o.exec('docker', ['info', '--format', '{{.ContainersRunning}}/{{.Containers}}'], { timeout: 10000 });
    if (r.code === 0) { const [a, t] = r.out.split('/'); return { voyant: 'on', etat: 'actif', detail: `${a} conteneur${a > 1 ? 's' : ''} actif${a > 1 ? 's' : ''} sur ${t}` }; }
    return { voyant: 'off', etat: 'muet', detail: o.nettoyer(r.err, 200), panne: { code: 'docker', texte: 'le moteur Docker ne répond pas : sudo systemctl restart docker', besoin: 'humain' } };
  },
  reparations: [],
};
