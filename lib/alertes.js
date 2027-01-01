/* Atrium — alertes téléphone (via lib/notif.js) : ce qui mérite de te déranger, rien de plus.
   Style : titre court « Catégorie : sujet », une ligne de texte, pas d'emoji.
   - Serveur : un service passe au rouge (2 relevés de suite, soit ~10 min, pour ignorer les à-coups) puis revient.
   - Propositions : de nouvelles propositions arrivent sur l'Accueil (appelé par propositions.ajouter).
   - Argent : nouvelle to-do du domaine Argent, prélèvement fixe non vu à la banque.
     Aucun montant dans le texte : les notifications passent par un serveur ntfy.
   Premier passage : on enregistre l'état présent sans rien envoyer (pas de rafale au démarrage).
   État gardé dans data/.alertes.json (fichier « point » : ignoré par la surveillance des fichiers). */
const fs = require('fs'), path = require('path');
const store = require('./store');
const notif = require('./notif');

const FICHIER = path.join(store.DATA, '.alertes.json');
const TOUR = 60 * 1000;               // to-dos Argent
const TOUR_FIXES = 15 * 60 * 1000;    // prélèvements non vus

let etat = (() => { try { return JSON.parse(fs.readFileSync(FICHIER, 'utf8')); } catch { return {}; } })();
const sauver = () => { try { store.writeAtomic(FICHIER, JSON.stringify(etat)); } catch (e) { console.error('alertes :', e.message); } };

const heure = () => new Date().toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
const duree = ms => { const m = Math.round(ms / 60000); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`; };

/* ---------- serveur : appelé après chaque relevé de lib/serveur.js ---------- */
function serveur(mesure) {
  if (!mesure?.services) return;
  const premier = !etat.serveur;
  const s = etat.serveur ||= {};
  for (const svc of mesure.services) {
    if (svc.voyant === 'inconnu' || svc.gere) continue;   // services du gardien : c'est lui qui prévient
    const e = s[svc.id] ||= { rouge: 0, alerte: false, depuis: null };
    if (svc.voyant === 'off') {
      e.rouge++; e.depuis ||= mesure.mesureLe;
      if (premier) e.alerte = true;   // déjà rouge au démarrage : connu, on ne le signale pas
      if (!e.alerte && e.rouge >= 2) {
        notif.envoyer({ type: 'panne', vars: { service: svc.nom, detail: [svc.etat, svc.detail].filter(Boolean).join(' · ') }, titre: 'Panne : ' + svc.nom, texte: [svc.etat, svc.detail].filter(Boolean).join(' · '), priorite: 4 });
        e.alerte = true;
      }
    } else {
      if (e.alerte) { const detail = `${svc.etat}, après ${duree(Date.now() - Date.parse(e.depuis))}`; notif.envoyer({ type: 'retabli', vars: { service: svc.nom, detail }, titre: 'Rétabli : ' + svc.nom, texte: detail, priorite: 2 }); }
      Object.assign(e, { rouge: 0, alerte: false, depuis: null });
    }
  }
  sauver();
}

/* ---------- propositions : appelé par propositions.ajouter avec les propositions ajoutées ---------- */
function propositions(ajoutees, enAttente) {
  if (!ajoutees?.length) return;
  const titres = ajoutees.map(p => p.titre).filter(Boolean).slice(0, 4);
  const liste = titres.join(' · ') + (enAttente > ajoutees.length ? ` (${enAttente} en attente)` : '');
  notif.envoyer({ type: 'propositions', vars: { nombre: ajoutees.length, s: ajoutees.length > 1 ? 's' : '', liste, attente: enAttente },
    titre: `À valider : ${ajoutees.length} proposition${ajoutees.length > 1 ? 's' : ''}`, texte: liste });
}

/* ---------- argent : nouvelles to-dos du domaine Argent ---------- */
function todosArgent() {
  const items = (store.read('todo').items || []).filter(t => t.domaine === 'Argent' && !t.fait);
  const vues = new Set(etat.todosArgent || []);
  if (etat.todosArgent) for (const t of items) if (!vues.has(t.id)) { const notes = t.notes ? String(t.notes).replace(/\s*\(.*?\)\s*$/, '') : 'Nouvelle to-do'; notif.envoyer({ type: 'todo_argent', vars: { titre: t.titre, notes }, titre: 'Argent : ' + t.titre, texte: notes }); }
  etat.todosArgent = items.map(t => t.id);
}

/* ---------- argent : prélèvement fixe non vu à la banque (lib/banque.js, lecture seule) ----------
   La lecture bancaire rapproche chaque fixe des opérations. On ne prévient que si un fixe manque quelques jours après sa date alors que la banque a été lue. */
function fixes() {
  let liste;
  try { liste = require('./banque').nonVus(store.read('reglages').fixes || []); } catch (e) { return; }
  const cle = x => `${x.id}|${x.due}`;
  const vues = new Set(etat.fixesNonVus || []);
  if (etat.fixesNonVus) for (const x of liste) if (!vues.has(cle(x))) notif.envoyer({ type: 'fixe', vars: { libelle: x.lib, date: notif.date(x.due) }, titre: 'Prélèvement non vu : ' + x.lib, texte: 'Attendu le ' + notif.date(x.due) + ', absent du compte Crédit Mutuel' });
  etat.fixesNonVus = liste.map(cle);
  delete etat.fixes;
  sauver();
}

async function tour() {
  try { todosArgent(); } catch (e) { console.error('alertes :', e.message); }
  sauver();
}

module.exports = {
  serveur, propositions,
  start() { setTimeout(tour, 10000).unref(); setInterval(tour, TOUR).unref(); setTimeout(fixes, 20000).unref(); setInterval(fixes, TOUR_FIXES).unref(); },
};
