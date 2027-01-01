/* Atrium — propositions venues des mails (data/propositions.json, liste items), à valider sur l'Accueil.
   Envoyées par un script à toi (POST /api/propositions) : rien n'est appliqué sans un clic.
   Une proposition : { id, type, statut: attente | validee | refusee, signature, titre, raison, echeance?, domaine?,
     cible?: { doc, id, titre }, colis?: { nom, vendeur, numero, transporteur, lien }, mail: { boite, id, de, objet, date }, creeLe, decideLe }
   Types : fermer_todo, fermer_achat, creer_todo, creer_colis. Jamais rien vers Argent (règle : l'automate ne touche pas à la compta).
   Confidentialité : expéditeur, objet, date, identifiant du mail et une raison courte ; jamais le corps du mail.
   Validation = une seule écriture synchrone (proposition + élément visé), journalisée avec la source « mail ». */
const store = require('./store');
const suivi = require('./colis');   // lien officiel du transporteur pour les colis créés ici

const TYPES = ['fermer_todo', 'fermer_achat', 'creer_todo', 'creer_colis'];
const GARDE_JOURS = 45;   // une proposition décidée reste ce temps-là (le script de mail recopie les refus chez lui)
const DOMAINES = ['Perso', 'Voiture', 'Argent', 'Travail', 'Tech', 'Achats'];

const txt = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const jourParis = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });   // AAAA-MM-JJ
const dateOk = s => /^\d{4}-\d\d-\d\d$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const httpError = store.httpError;

function liste() {
  const doc = store.read('propositions');
  if (!Array.isArray(doc.items)) doc.items = [];
  return doc;
}

/* nettoyage d'une proposition reçue du script (on ne garde que les champs connus, tronqués) */
function propre(p) {
  if (!p || !TYPES.includes(p.type)) return null;
  const m = p.mail || {};
  const out = {
    type: p.type, statut: 'attente', signature: txt(p.signature, 200), titre: txt(p.titre, 140), raison: txt(p.raison, 200),
    mail: { boite: m.boite === 'gmail' ? 'gmail' : 'outlook', id: txt(m.id, 300), de: txt(m.de, 120), objet: txt(m.objet, 200), date: txt(m.date, 40) },
  };
  if (!out.signature || !out.titre) return null;
  if (p.type === 'fermer_todo' || p.type === 'fermer_achat') {
    const c = p.cible || {};
    out.cible = { doc: p.type === 'fermer_todo' ? 'todo' : 'achats', id: txt(c.id, 60), titre: txt(c.titre, 140) };
    if (!out.cible.id) return null;
  }
  if (p.type === 'creer_todo') {
    out.echeance = dateOk(p.echeance) ? p.echeance : null;
    out.domaine = DOMAINES.includes(p.domaine) && p.domaine !== 'Argent' ? p.domaine : 'Perso';
  }
  if (p.type === 'creer_colis') {
    const c = p.colis || {};
    out.colis = { nom: txt(c.nom, 100), vendeur: txt(c.vendeur, 60), numero: txt(c.numero, 40).replace(/\s/g, ''), transporteur: txt(c.transporteur, 40),
      lien: /^https:\/\/[\w.-]+\/[^\s"<>]*$/.test(c.lien || '') ? String(c.lien).slice(0, 300) : '' };
    if (!out.colis.nom || !/^[A-Za-z0-9-]{6,40}$/.test(out.colis.numero)) return null;
  }
  return out;
}

/* ajout par le script de mail : dédoublonné par signature (attente, validée ou refusée), purge des vieilles décisions */
function ajouter(props) {
  if (!Array.isArray(props)) throw httpError(400, 'liste de propositions attendue');
  const doc = liste(), lim = new Date(Date.now() - GARDE_JOURS * 864e5).toISOString().slice(0, 10);
  doc.items = doc.items.filter(p => p.statut === 'attente' || (p.decideLe || p.creeLe || '9') >= lim);
  const vues = new Set(doc.items.map(p => p.signature));
  const ajoutees = [];
  for (const brut of props.slice(0, 50)) {
    const p = propre(brut);
    if (!p || vues.has(p.signature)) continue;
    vues.add(p.signature);
    const it = Object.assign({ id: store.newId(), creeLe: new Date().toISOString() }, p);
    doc.items.push(it); ajoutees.push(it);
  }
  store.write('propositions', doc);   // pas de ligne de journal : rien n'est encore modifié
  const enAttente = doc.items.filter(p => p.statut === 'attente').length;
  require('./alertes').propositions(ajoutees, enAttente);
  return { ajoutees: ajoutees.length, enAttente };
}

const origine = p => `mail ${p.mail.boite === 'gmail' ? 'Gmail' : 'Outlook'} « ${p.mail.objet} » (${p.mail.de}${p.mail.date ? ', ' + p.mail.date.slice(0, 10) : ''})`;

/* ✓ : applique la proposition. Tout est synchrone : aucune autre requête ne s'intercale entre la lecture et l'écriture. */
function valider(id) {
  const doc = liste(), p = doc.items.find(x => x.id === id);
  if (!p) throw httpError(404, 'proposition introuvable');
  if (p.statut !== 'attente') throw httpError(409, 'proposition déjà ' + (p.statut === 'validee' ? 'validée' : 'refusée'));
  const jour = jourParis();
  let resultat;
  store.setSource('mail');
  try {
    if (p.type === 'fermer_todo' || p.type === 'fermer_achat') {
      const nom = p.cible.doc, d = store.read(nom), it = (d.items || []).find(x => x.id === p.cible.id);
      const motif = !it ? (nom === 'todo' ? 'to-do' : 'achat') + ' supprimé entre-temps' : nom === 'todo' && it.fait ? 'to-do déjà faite'
        : nom === 'achats' && it.achete ? 'achat déjà marqué acheté' : '';
      if (motif) {   // plus rien à fermer : la proposition est retirée
        Object.assign(p, { statut: 'caduque', decideLe: jour });
        store.write('propositions', doc);
        throw httpError(409, motif + ' : proposition retirée');
      }
      if (nom === 'todo') Object.assign(it, { fait: true, faitLe: jour });
      else Object.assign(it, { achete: true, acheteLe: jour });   // pas de prixPaye : rien ne part vers la compta
      store.write(nom, d);
      store.journal(nom, nom === 'todo' ? 'fait' : 'acheté', `${it.titre || it.nom} — d'après le ${origine(p)}`);
      resultat = it;
    } else if (p.type === 'creer_todo') {
      resultat = store.add('todo', 'items', { titre: p.titre, echeance: p.echeance || null, condition: p.echeance ? '' : 'aucune',
        priorite: 'normale', domaine: p.domaine || 'Perso', fait: false, notes: `Proposée d'après le ${origine(p)}.` });
    } else if (p.type === 'creer_colis') {
      const c = p.colis, col = store.read('colis');
      if ((col.items || []).some(x => String(x.numero || '').toUpperCase() === c.numero.toUpperCase())) {
        Object.assign(p, { statut: 'caduque', decideLe: jour });
        store.write('propositions', doc);
        throw httpError(409, 'ce numéro de suivi est déjà suivi : proposition retirée');
      }
      const nouveau = { nom: c.nom, vendeur: c.vendeur || '', numero: c.numero, source: 'mail', transporteur: c.transporteur || '' };
      // lien officiel du transporteur (plutôt que celui du mail) ; les étapes viennent ensuite du relevé de lib/colis.js
      nouveau.lien = suivi.lienSuivi(nouveau) || c.lien || '';
      nouveau.suiviPar = suivi.nomTransporteur(nouveau) || c.transporteur || '';
      resultat = store.add('colis', 'items', Object.assign(nouveau, {
        statut: 'Expédié' + (c.transporteur ? ' · ' + c.transporteur : ''), etapes: [], livre: false, livreLe: null, majLe: null,
        notes: `Ajouté d'après le ${origine(p)}.` }));
      setTimeout(() => suivi.releve().catch(() => {}), 2000).unref();   // premier relevé sans attendre le tour suivant
    }
    Object.assign(p, { statut: 'validee', decideLe: jour });
    store.write('propositions', doc);
  } finally { store.setSource('ui'); }
  return { proposition: p, element: resultat };
}

/* ✕ : refusée et gardée (signature) pour ne jamais la reproposer */
function refuser(id) {
  const doc = liste(), p = doc.items.find(x => x.id === id);
  if (!p) throw httpError(404, 'proposition introuvable');
  if (p.statut !== 'attente') throw httpError(409, 'proposition déjà décidée');
  Object.assign(p, { statut: 'refusee', decideLe: jourParis() });
  store.write('propositions', doc);
  store.journal('propositions', 'refus', p.titre);
  return { proposition: p };
}

module.exports = { ajouter, valider, refuser, TYPES };
