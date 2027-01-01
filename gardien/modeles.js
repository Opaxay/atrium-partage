/* Gardien — modèles de blocs pour les cas courants. Un bloc reste un fichier par service (gardien/blocs/<id>.js) ;
   ces fabriques évitent seulement de réécrire trois fois la même vérification.

   Contrat d'un bloc (cf. gardien/index.js) :
     id, nom, role, categorie, periode (ms), depend: [ids], pause?: { debut: 'HH:MM', fin: 'HH:MM' } (arrêt voulu),
     secrets?: [{ nom, libelle, aide? }]        → apparaissent dans Réglages › Coffre
     verifier(o) → { voyant: on|off|inconnu, etat, detail, depuis?, quand?, sous?, lien?,
                     panne?: { code, texte, besoin?: 'humain' | 'connexion' } }
     reparations: [{ id, nom, quand?(panne), attente (ms avant de revérifier), faire(o) → { ok, detail } }]
     connexion?: { nom, lancer(o, demander) → { ok, detail } }   demander(question, { type }) → réponse */
const o = require('./outils');

/* service systemd --user qui doit tourner en permanence (+ sonde HTTP facultative) */
function serviceContinu({ id, nom, role, categorie = 'systeme', unite, url, periode = 60000, depend = [], plus }) {
  return {
    id, nom, role, categorie, periode, depend,
    async verifier() {
      const [u, http] = await Promise.all([o.unite(unite), url ? o.sonde(url) : Promise.resolve(null)]);
      if (!u) return { voyant: 'inconnu', etat: 'inconnu', detail: 'systemctl ne répond pas' };
      if (!u.existe) return { voyant: 'off', etat: 'absent', detail: `unité ${unite} introuvable`, panne: { code: 'absent', texte: `Le service ${unite} n'existe plus.`, besoin: 'humain' } };
      const base = { depuis: u.depuis, detail: u.relances ? `${u.relances} redémarrage${u.relances > 1 ? 's' : ''} automatique${u.relances > 1 ? 's' : ''}` : '' };
      if (!u.actif) return Object.assign(base, { voyant: 'off', etat: u.etat === 'failed' ? 'en échec' : 'arrêté', panne: { code: 'arrete', texte: `service ${u.etat}${u.resultat && u.resultat !== 'success' ? ' (' + u.resultat + ')' : ''}` } });
      if (url && !http) return Object.assign(base, { voyant: 'off', etat: 'muet', detail: 'le service tourne mais ne répond plus', panne: { code: 'muet', texte: `ne répond plus sur ${url.replace(/^https?:\/\//, '')}` } });
      const r = Object.assign(base, { voyant: 'on', etat: 'actif' });
      return plus ? plus(r, u) : r;
    },
    reparations: [{ id: 'redemarrer', nom: `Redémarrer ${unite}`, attente: 15000, async faire() {
      const r = await o.systemctl('restart', unite); return { ok: r.code === 0, detail: r.code === 0 ? 'redémarré' : r.err.split('\n')[0] };
    } }],
  };
}

/* tâche lancée par une minuterie (timer + service oneshot) : la minuterie doit tourner et le dernier passage réussir */
function tachePlanifiee({ id, nom, role, categorie, timer, service, periode = 5 * 60000, retardMax, depend = [], analyser }) {
  return {
    id, nom, role, categorie, periode, depend,
    async verifier() {
      const [t, s] = await Promise.all([o.unite(timer), o.unite(service)]);
      if (!t || !s) return { voyant: 'inconnu', etat: 'inconnu', detail: 'systemctl ne répond pas' };
      const r = { quand: s.finLe ? { quoi: 'dernier passage', le: s.finLe } : null, detail: '' };
      if (!t.existe) return Object.assign(r, { voyant: 'off', etat: 'minuterie absente', panne: { code: 'absent', texte: `minuterie ${timer} introuvable`, besoin: 'humain' } });
      if (!t.actif) return Object.assign(r, { voyant: 'off', etat: 'minuterie arrêtée', panne: { code: 'minuterie', texte: `minuterie ${timer} arrêtée` } });
      if (analyser) { const a = await analyser(s, r); if (a) return a; }
      if (s.resultat && s.resultat !== 'success' && s.etat !== 'activating') {
        const j = o.nettoyer(await o.journal(service, { n: 15 }), 600).split('\n').filter(Boolean).pop() || '';
        return Object.assign(r, { voyant: 'off', etat: 'en échec', detail: j, panne: { code: 'echec', texte: `dernier passage en échec (${s.resultat}${s.code ? ', code ' + s.code : ''})` } });
      }
      if (retardMax && s.finLe && o.age(s.finLe) > retardMax) return Object.assign(r, { voyant: 'off', etat: 'en retard', panne: { code: 'retard', texte: 'aucun passage depuis trop longtemps' } });
      return Object.assign(r, { voyant: 'on', etat: s.etat === 'activating' ? 'en cours' : 'à jour' });
    },
    reparations: [
      { id: 'minuterie', nom: `Relancer la minuterie ${timer}`, quand: p => p.code === 'minuterie', attente: 5000, async faire() {
        const r = await o.systemctl('restart', timer); return { ok: r.code === 0, detail: r.code === 0 ? 'minuterie relancée' : r.err.split('\n')[0] };
      } },
      { id: 'relancer', nom: `Relancer ${service} maintenant`, quand: p => ['echec', 'retard'].includes(p.code), attente: 5000, async faire() {
        const r = await o.exec('systemctl', ['--user', 'start', service], { timeout: 15 * 60000 });
        return { ok: r.code === 0, detail: r.code === 0 ? 'passage réussi' : 'nouveau passage en échec' };
      } },
    ],
  };
}

/* conteneur docker qui doit tourner (+ santé docker et sonde HTTP facultatives) */
function conteneurDocker({ id, nom, role, categorie = 'systeme', conteneur, url, periode = 2 * 60000, depend = ['docker'], pause, plus }) {
  return {
    id, nom, role, categorie, periode, depend, pause,
    async verifier() {
      const [c, http] = await Promise.all([o.conteneur(conteneur), url ? o.sonde(url) : Promise.resolve(null)]);
      if (!c.existe) return { voyant: 'off', etat: 'absent', detail: c.erreur || '', panne: { code: 'absent', texte: `conteneur ${conteneur} introuvable`, besoin: 'humain' } };
      const base = { depuis: c.depuis, detail: c.relances ? `${c.relances} redémarrage${c.relances > 1 ? 's' : ''} automatique${c.relances > 1 ? 's' : ''}` : '' };
      if (!c.actif) return Object.assign(base, { voyant: 'off', etat: c.statut === 'restarting' ? 'redémarre en boucle' : 'arrêté', panne: { code: c.oom ? 'memoire' : 'arrete', texte: c.oom ? 'arrêté faute de mémoire' : `conteneur ${c.statut}` } });
      if (c.sante === 'unhealthy') return Object.assign(base, { voyant: 'off', etat: 'malade', panne: { code: 'malade', texte: 'docker le signale en mauvaise santé' } });
      if (url && !http) return Object.assign(base, { voyant: 'off', etat: 'muet', panne: { code: 'muet', texte: 'le conteneur tourne mais ne répond plus' } });
      const r = Object.assign(base, { voyant: 'on', etat: c.sante === 'starting' ? 'démarre' : 'actif' });
      return plus ? plus(r, c) : r;
    },
    reparations: [{ id: 'redemarrer', nom: `Redémarrer le conteneur ${conteneur}`, attente: 30000, async faire() {
      const c = await o.conteneur(conteneur);
      const r = await o.docker(c.actif || c.statut === 'restarting' ? 'restart' : 'start', conteneur);
      return { ok: r.code === 0, detail: r.code === 0 ? 'conteneur redémarré' : r.err.split('\n')[0] };
    } }],
  };
}

module.exports = { serviceContinu, tachePlanifiee, conteneurDocker };
