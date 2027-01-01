/* Bloc Disques : place libre sur chaque disque de la config (« disques »). Constat seulement. */
const fs = require('fs');
const POINTS = require('../../lib/config').lire().disques;
const go = n => `${Math.round(n / 1e9)} Go`;
module.exports = {
  id: 'disques', nom: 'Disques', role: 'place libre sur les disques', categorie: 'systeme', periode: 10 * 60000, depend: [],
  async verifier() {
    const sous = [], bas = [];
    for (const p of POINTS) {
      try {
        const s = fs.statfsSync(p.point), libre = s.bavail * s.bsize, total = s.blocks * s.bsize, part = libre / total;
        sous.push({ nom: p.nom, voyant: part < p.min ? 'off' : 'on', etat: `${go(libre)} libres sur ${go(total)}` });
        if (part < p.min) bas.push(p.nom);
      } catch { sous.push({ nom: p.nom, voyant: 'off', etat: 'non monté' }); bas.push(p.nom + ' (non monté)'); }
    }
    if (bas.length) return { voyant: 'off', etat: 'presque plein', sous, detail: bas.join(', '), panne: { code: 'plein', texte: `peu de place : ${bas.join(', ')}` } };
    return { voyant: 'on', etat: 'OK', sous };
  },
  reparations: [],
};
