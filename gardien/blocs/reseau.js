/* Bloc Réseau : accès à Internet et résolution des noms. Les blocs en ligne en dépendent : s'il tombe,
   ils attendent au lieu de « réparer » à tort. Aucune réparation possible sans droits administrateur : il prévient. */
const o = require('../outils');
module.exports = {
  id: 'reseau', nom: 'Internet', role: 'accès à Internet et DNS du serveur', categorie: 'systeme', periode: 60000, depend: [],
  async verifier() {
    const [dns, web] = await Promise.all([o.exec('getent', ['hosts', 'www.google.com'], { timeout: 6000 }), o.sonde('https://www.google.com/generate_204', 6000)]);
    if (web) return { voyant: 'on', etat: 'en ligne', detail: dns.code === 0 ? 'Internet et DNS OK' : 'Internet OK, DNS lent' };
    if (dns.code !== 0) return { voyant: 'off', etat: 'hors ligne', detail: 'aucune résolution de nom', panne: { code: 'dns', texte: 'le serveur ne résout plus les noms (box ou DNS)' } };
    return { voyant: 'off', etat: 'hors ligne', detail: 'DNS OK mais Internet injoignable', panne: { code: 'internet', texte: 'Internet injoignable depuis le serveur' } };
  },
  reparations: [{ id: 'attendre', nom: 'Attendre le retour de la connexion', attente: 3 * 60000, async faire() { return { ok: true, detail: 'nouvelle vérification dans 3 min' }; } }],
};
