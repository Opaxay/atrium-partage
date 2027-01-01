/* Bloc Tailscale : le réseau privé qui relie tes appareils au serveur. */
const o = require('../outils');
module.exports = {
  id: 'tailscale', nom: 'Tailscale', role: 'réseau privé vers tes appareils', categorie: 'systeme', periode: 2 * 60000, depend: [],
  async verifier() {
    const r = await o.exec('tailscale', ['status', '--json'], { timeout: 8000 });
    let j = null; try { j = JSON.parse(r.out); } catch {}
    if (!j) return { voyant: 'off', etat: 'muet', panne: { code: 'muet', texte: 'tailscaled ne répond pas : sudo systemctl restart tailscaled', besoin: 'humain' } };
    if (j.BackendState === 'Running') return { voyant: 'on', etat: 'connecté', detail: `${Object.values(j.Peer || {}).filter(p => p.Online).length} appareil(s) en ligne` };
    if (j.BackendState === 'NeedsLogin') return { voyant: 'off', etat: 'à reconnecter', panne: { code: 'login', texte: 'Tailscale demande une reconnexion : tailscale up sur le serveur', besoin: 'humain' } };
    return { voyant: 'off', etat: j.BackendState, panne: { code: 'etat', texte: `Tailscale : ${j.BackendState}` } };
  },
  reparations: [{ id: 'attendre', nom: 'Laisser Tailscale se reconnecter', attente: 2 * 60000, async faire() { return { ok: true, detail: 'nouvelle vérification dans 2 min' }; } }],
};
