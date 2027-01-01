/* Atrium — suivi automatique des colis en cours (data/colis.json, liste items).
   Un colis : { nom, vendeur, numero, source, transporteur?, codePostal?, lien, statut, etapes:[{date, lieu, texte}], majLe, livre, livreLe,
     phase?, suiviPar?, notes }.
   - suivi chez le transporteur lui-même, détecté d'après le champ transporteur
     et le format du numéro : vraies étapes, statut, livré + date, et `phase` (0 annoncé · 1 pris en charge · 2 en transit ·
     3 en livraison / à retirer · 4 livré) pour la barre de l'Accueil.
     · La Poste / Colissimo / Chronopost / lettre suivie : JSON public de laposte.fr (celui de sa page de suivi), sans clé.
       Clé Okapi facultative (~/.config/atrium/laposte.key) : utilisée seulement si laposte.fr refuse la requête.
     · DHL / Deutsche Post : API officielle « Shipment Tracking - Unified », clé gratuite dans ~/.config/atrium/dhl.key
       (dhl.com bloque toute lecture automatique de sa page). Sans clé : lien seulement.
     · Mondial Relay, UPS, DPD, GLS, Colis Privé : sites protégés (Cloudflare) ou API réservée aux expéditeurs → lien officiel seulement.
   Rythme : au plus un relevé toutes les 15 min par colis (heure du dernier relevé gardée dans data/.colis-releves.json, donc aussi
   après un redémarrage), aucun relevé d'un colis livré.
   Confidentialité : seul le numéro de suivi part vers le transporteur (la clé d'API en en-tête s'il y en a une) ; rien d'autre. */
const https = require('https'), fs = require('fs'), path = require('path'), os = require('os');
const store = require('./store');
const notif = require('./notif');

const PERIODE = 15 * 60 * 1000;       // écart minimal entre deux relevés d'un même colis
const TOUR = 5 * 60 * 1000;           // on regarde toutes les 5 min qui a besoin d'un relevé
const MARGE = 30 * 1000;
const CLES = process.env.ATRIUM_CLES || path.join(os.homedir(), '.config', 'atrium');
const RELEVES = path.join(store.DATA, '.colis-releves.json');   // fichier « point » : ignoré par la surveillance des fichiers
const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/* ---------- transporteurs ---------- */
const PAYS = { FR: 'France', DE: 'Allemagne', BE: 'Belgique', NL: 'Pays-Bas', LU: 'Luxembourg', CH: 'Suisse', ES: 'Espagne', IT: 'Italie',
  PT: 'Portugal', GB: 'Royaume-Uni', IE: 'Irlande', AT: 'Autriche', PL: 'Pologne', CZ: 'Tchéquie', SE: 'Suède', DK: 'Danemark',
  CN: 'Chine', HK: 'Hong Kong', US: 'États-Unis', JP: 'Japon', KR: 'Corée du Sud', TR: 'Turquie' };
const pays = c => PAYS[String(c || '').toUpperCase()] || String(c || '');
const txt = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/* date du transporteur → « AAAA-MM-JJ HH:MM:SS », heure de Paris */
function dateParis(v) {
  const s = String(v || '');
  if (!/[zZ]|[+-]\d\d:?\d\d$/.test(s)) return s.replace('T', ' ').slice(0, 19);   // heure locale déjà donnée telle quelle
  const d = new Date(s);
  return isNaN(d) ? s.slice(0, 19) : d.toLocaleString('sv-SE', { timeZone: 'Europe/Paris' }).replace(',', '');
}
const cle = nom => { try { return fs.readFileSync(path.join(CLES, nom + '.key'), 'utf8').trim() || null; } catch { return null; } };

function requete(url, entetes = {}) {
  return new Promise((res, rej) => {
    const req = https.get(url, { timeout: 30000, headers: Object.assign({ 'User-Agent': UA, Accept: 'application/json', 'Accept-Language': 'fr-FR,fr;q=0.9' }, entetes) }, r => {
      let s = ''; r.setEncoding('utf8');
      r.on('data', d => { s += d; if (s.length > 2e6) req.destroy(new Error('réponse trop lourde')); });
      r.on('end', () => { let json = null; try { json = JSON.parse(s); } catch {} res({ status: r.statusCode, json }); });
    });
    req.on('timeout', () => req.destroy(new Error('délai dépassé'))); req.on('error', rej);
  });
}

/* La Poste (Colissimo, Chronopost, lettre suivie) : même JSON pour le site public et pour l'API Okapi */
function phaseLaPoste(code) {
  const c = String(code || '').toUpperCase();
  if (/^DI/.test(c)) return 4;                       // DI1 livré (DI2 : retourné à l'expéditeur)
  if (/^(MD|AG|RE|ND)/.test(c)) return 3;            // mise en distribution, disponible au point de retrait, avisé
  if (/^(ET|EP|DO|PB)/.test(c)) return 2;            // transit, tri, douane
  if (/^PC/.test(c)) return 1;                       // pris en charge
  return 0;                                          // DR : annoncé par l'expéditeur
}
function lectureLaPoste(sh) {
  const ev = (sh.event || []).slice().sort((a, b) => String(b.date).localeCompare(String(a.date)) || (b.order || 0) - (a.order || 0));
  const etapes = ev.map(e => ({ date: dateParis(e.date), lieu: pays(e.country), texte: txt(e.label).replace(/\.$/, ''), code: txt(e.code, 10) }));
  const livre = /^DI1/.test(ev[0]?.code || '') || sh.currentState?.code === 'DESLIVD';
  return {
    etapes, livre, livreLe: livre ? dateParis(sh.deliveryDate || ev[0]?.date).slice(0, 10) : null,
    statut: txt(sh.currentState?.longLabel || sh.currentState?.shortLabel || etapes[0]?.texte || 'En cours', 160).replace(/\.$/, ''),
    phase: livre ? 4 : phaseLaPoste(ev[0]?.code),
    suiviPar: sh.product === 'chronopost' ? 'Chronopost' : sh.product === 'colissimo' ? 'Colissimo' : 'La Poste',
  };
}
async function lireLaPoste(n) {
  let r = await requete(`https://www.laposte.fr/ssu/sun/back/suivi-unifie/${encodeURIComponent(n)}?lang=fr`);
  const k = cle('laposte');
  // le site peut refuser en JSON (« Vous n'êtes pas autorisé… ») : sans colis ni code « annoncé / inconnu », on passe par Okapi
  const lisible = j => { const x = Array.isArray(j) ? j[0] : j; return !!(x?.shipment || [104, 105].includes(x?.response?.returnCode ?? x?.returnCode)); };
  if (!lisible(r.json) && k) r = await requete(`https://api.laposte.fr/suivi/v2/idships/${encodeURIComponent(n)}?lang=fr_FR`, { 'X-Okapi-Key': k });
  if (!r.json) throw new Error('La Poste : réponse ' + r.status + ' illisible');
  const j = Array.isArray(r.json) ? r.json[0] : r.json;
  if (j?.shipment) return lectureLaPoste(j.shipment);
  const rc = j?.response?.returnCode ?? j?.returnCode;
  if (rc === 104 || rc === 105) return { attente: true, etapes: [], phase: 0, suiviPar: 'La Poste',   // annoncé, pas encore confié / inconnu pour l'instant
    statut: rc === 104 ? 'Annoncé, pas encore confié à La Poste' : 'Pas encore connu de La Poste' };
  throw new Error('La Poste : ' + txt(j?.detail || j?.returnMessage || 'réponse ' + r.status, 100));
}

/* DHL (Express, Paket, Deutsche Post) : API officielle, clé gratuite obligatoire */
async function lireDhl(n) {
  const k = cle('dhl');
  if (!k) throw new Error('DHL : clé absente (~/.config/atrium/dhl.key)');
  const r = await requete(`https://api-eu.dhl.com/track/shipments?trackingNumber=${encodeURIComponent(n)}&language=fr`, { 'DHL-API-Key': k });
  if (r.status === 404) return { attente: true, etapes: [], phase: 0, suiviPar: 'DHL', statut: 'Pas encore connu de DHL' };
  if (r.status !== 200 || !r.json) throw new Error('DHL : réponse ' + r.status + (r.json?.detail ? ' ' + txt(r.json.detail, 80) : ''));
  const s = (r.json.shipments || [])[0];
  if (!s) return { attente: true, etapes: [], phase: 0, suiviPar: 'DHL', statut: 'Pas encore connu de DHL' };
  const lieuDhl = l => { const a = l?.address || {}; return [txt(a.addressLocality, 60), a.countryCode && a.countryCode !== 'FR' ? pays(a.countryCode) : ''].filter(Boolean).join(', ') || pays(a.countryCode); };
  const etapes = (s.events || []).map(e => ({ date: dateParis(e.timestamp), lieu: lieuDhl(e.location), texte: txt(e.description || e.status, 160).replace(/\.$/, ''), code: txt(e.statusCode, 12) }))
    .sort((a, b) => b.date.localeCompare(a.date));
  const st = s.status || {}, livre = st.statusCode === 'delivered';
  const texte = txt(st.description || st.status || etapes[0]?.texte || 'En cours', 160).replace(/\.$/, '');
  return { etapes, livre, livreLe: livre ? dateParis(st.timestamp || etapes[0]?.date).slice(0, 10) : null, statut: texte, suiviPar: 'DHL',
    phase: livre ? 4 : /livraison|delivery|retrait|pick ?up|point relais/i.test(texte) ? 3 : st.statusCode === 'transit' ? 2 : etapes.length ? 1 : 0 };
}

const T = {
  laposte:      { nom: 'La Poste', lien: n => `https://www.laposte.fr/outils/suivre-vos-envois?code=${n}`, lire: lireLaPoste },
  chronopost:   { nom: 'Chronopost', lien: n => `https://www.chronopost.fr/tracking-no-cms/suivi-page?listeNumerosLT=${n}&langue=fr`, lire: lireLaPoste },
  dhl:          { nom: 'DHL', lien: n => `https://www.dhl.com/fr-fr/home/suivi.html?tracking-id=${n}&submit=1`, lire: lireDhl, cle: 'dhl' },
  mondialrelay: { nom: 'Mondial Relay', lien: (n, c) => `https://www.mondialrelay.fr/suivi-de-colis/?numeroExpedition=${n}` + (/^\d{5}$/.test(c.codePostal || '') ? '&codePostal=' + c.codePostal : '') },
  ups:          { nom: 'UPS', lien: n => `https://www.ups.com/track?tracknum=${n}&loc=fr_FR` },
  dpd:          { nom: 'DPD', lien: n => `https://trace.dpd.fr/fr/trace/${n}` },
  gls:          { nom: 'GLS', lien: n => `https://gls-group.com/FR/fr/suivi-colis?match=${n}` },
  colisprive:   { nom: 'Colis Privé', lien: n => `https://www.colisprive.com/moncolis/pages/detailColis.aspx?numColis=${n}` },
};
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function depuisTexte(s) {
  const t = norm(s);
  return /chronopost/.test(t) ? 'chronopost' : /colissimo|la ?poste|lettre suivie/.test(t) ? 'laposte' : /dhl|deutsche ?post/.test(t) ? 'dhl'
    : /mondial|relais colis|inpost/.test(t) ? 'mondialrelay' : /\bups\b/.test(t) ? 'ups' : /\bdpd\b/.test(t) ? 'dpd' : /\bgls\b/.test(t) ? 'gls'
    : /colis ?prive/.test(t) ? 'colisprive' : null;
}
/* Transporteurs à interroger, dans l'ordre. Le champ transporteur (ou « Expédié · X » des colis créés avant ce champ) prime,
   sauf pour un numéro postal international (AA123456789CC) : en France c'est La Poste qui le livre, donc La Poste d'abord. */
function transporteurs(c) {
  const n = String(c.numero || '').replace(/\s/g, '').toUpperCase();
  const indice = depuisTexte(c.transporteur || (String(c.statut || '').match(/^Expédié · (.+)$/) || [])[1]);
  if (/^1Z[0-9A-Z]{16}$/.test(n)) return ['ups'];
  if (/^[A-Z]{2}\d{9}[A-Z]{2}$/.test(n)) {
    if (n.endsWith('FR')) return [indice === 'chronopost' ? 'chronopost' : 'laposte'];
    return indice === 'dhl' || n.endsWith('DE') ? ['laposte', 'dhl'] : ['laposte'];
  }
  if (/^\d[A-Z]\d{11}$/.test(n)) return ['laposte'];                     // Colissimo France (6A…, 8L…, 8R…)
  if (indice) return [indice];
  if (/^(JJD\d{16,22}|00340\d{15})$/.test(n)) return ['dhl'];            // DHL Paket
  return [];
}
const lienSuivi = c => { const k = transporteurs(c)[0], n = String(c.numero || '').replace(/\s/g, '').toUpperCase(); return k && n ? T[k].lien(encodeURIComponent(n), c) : ''; };
const nomTransporteur = c => {   // « DHL → La Poste » : colis annoncé chez DHL, livré en France par La Poste
  const ks = transporteurs(c), indice = depuisTexte(c.transporteur || (String(c.statut || '').match(/^Expédié · (.+)$/) || [])[1]);
  if (ks[0] === 'laposte' && indice === 'dhl') return 'DHL → La Poste';
  return ks[0] ? T[ks[0]].nom : '';
};

/* ---------- relevé ---------- */
const lireReleves = () => { try { return JSON.parse(fs.readFileSync(RELEVES, 'utf8')); } catch { return {}; } };

async function lireChezTransporteur(c) {
  let attente = null, derniereErreur = null;
  for (const k of transporteurs(c)) {
    const t = T[k];
    if (!t.lire || (t.cle && !cle(t.cle))) continue;
    try {
      const r = await t.lire(String(c.numero).replace(/\s/g, '').toUpperCase());
      if (!r.attente) return r;
      attente ||= r;          // pas encore connu ici : on essaie le suivant (ex. La Poste puis DHL)
    } catch (e) { derniereErreur = e; }
  }
  if (attente) return attente;
  if (derniereErreur) throw derniereErreur;
  return null;                // transporteur sans lecture automatique : lien seulement
}

let etat = { luLe: null, erreur: '' }, enCours = null;

function releve() {
  enCours ||= (async () => {
    const erreurs = [], vus = lireReleves(), maintenant = Date.now();
    let vusModifies = false;
    for (const c of store.read('colis').items || []) {
      if (c.livre || !c.numero) continue;
      // transporteur annoncé (gardé avant que le statut « Expédié · X » ne soit remplacé), lien officiel et nom du transporteur :
      // complétés une fois, sans requête réseau
      if (c.transporteur === undefined || !c.lien || !c.suiviPar) {
        const transporteur = c.transporteur ?? ((String(c.statut || '').match(/^Expédié · (.+)$/) || [])[1] || '');
        const base = Object.assign({}, c, { transporteur });
        const maj = { transporteur, lien: c.lien || lienSuivi(base), suiviPar: c.suiviPar || nomTransporteur(base) };
        if (Object.keys(maj).some(k => maj[k] !== c[k])) {
          const doc = store.read('colis'), it = (doc.items || []).find(x => x.id === c.id);
          if (it) { Object.assign(it, maj); store.write('colis', doc); Object.assign(c, maj); }
        }
      }
      const cleReleve = 'c:' + String(c.numero).toUpperCase();
      if (maintenant - Date.parse(vus[cleReleve] || 0) < PERIODE - MARGE) continue;   // relevé il y a moins de 15 min
      if (!transporteurs(c).some(k => T[k].lire && !(T[k].cle && !cle(T[k].cle)))) continue;
      vus[cleReleve] = new Date().toISOString(); vusModifies = true;
      try {
        const r = await lireChezTransporteur(c);
        if (!r) continue;
        // pas encore connu du transporteur interrogé : on garde les étapes déjà connues (ex. prise en charge DHL lue dans le mail)
        if (r.attente && (c.etapes || []).length) continue;
        const maj = { etapes: r.etapes, statut: r.statut, majLe: r.etapes[0]?.date || c.majLe || null, livre: !!r.livre, livreLe: r.livreLe || null,
          phase: r.phase, suiviPar: (!r.attente && r.suiviPar) || c.suiviPar || r.suiviPar || '' };
        const doc = store.read('colis'), it = (doc.items || []).find(x => x.id === c.id);
        if (!it) continue;   // supprimé entre-temps
        if (Object.keys(maj).every(k => JSON.stringify(it[k] ?? null) === JSON.stringify(maj[k] ?? null))) continue;   // rien de neuf : pas d'écriture
        const avant = { statut: it.statut, livre: !!it.livre };
        Object.assign(it, maj);
        store.write('colis', doc);
        store.journal('colis', 'suivi', `${c.nom} : ${maj.livre ? 'livré' + (maj.livreLe ? ' le ' + maj.livreLe : '') : maj.statut}`);
        // notification téléphone : seulement si le statut affiché change ou si le colis vient d'être livré
        // (pas pour une simple étape réécrite à l'identique ou une date reformatée)
        const vientLivre = maj.livre && !avant.livre;
        if (vientLivre || (maj.statut && maj.statut !== avant.statut)) {
          notif.envoyer({
            type: vientLivre ? 'colis_livre' : 'colis',
            vars: { nom: c.nom, statut: maj.statut || '', quand: maj.livreLe ? 'le ' + notif.date(maj.livreLe) : '' },
            titre: (vientLivre ? 'Colis livré : ' : 'Colis : ') + c.nom,
            texte: vientLivre ? 'Livré' + (maj.livreLe ? ' le ' + notif.date(maj.livreLe) : '') : maj.statut,
            lien: it.lien || '', priorite: vientLivre ? 4 : 3,
          });
        }
      } catch (e) { erreurs.push(`${c.nom} : ${e.message}`); }
    }
    if (vusModifies) {   // on oublie les numéros qui ne sont plus suivis
      const actifs = new Set((store.read('colis').items || []).filter(c => !c.livre && c.numero).map(c => 'c:' + String(c.numero).toUpperCase()));
      for (const k of Object.keys(vus)) if (!actifs.has(k)) delete vus[k];
      store.writeAtomic(RELEVES, JSON.stringify(vus));
    }
    etat = { luLe: new Date().toISOString(), erreur: erreurs.join(' · ') };
    return etat;
  })().finally(() => { enCours = null; });
  return enCours;
}

module.exports = {
  releve, lireLaPoste, lireDhl, transporteurs, lienSuivi, nomTransporteur,
  status: () => Object.assign({ periodeMin: PERIODE / 60000 }, etat),
  start() { setTimeout(releve, 8000).unref(); setInterval(releve, TOUR).unref(); },
};
