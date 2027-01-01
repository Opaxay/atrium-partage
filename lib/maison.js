/* Atrium — maison : réveil du PC par le réseau (Wake-on-LAN).
   - à la demande : Raccourci iOS « Arrivée maison » (POST /api/maison/reveil-pc) ou bouton d'Atrium (POST /api/maison/reveil) ;
   - programmé : minuterie systemd utilisateur reveil-pc.timer → bin/reveil-pc.js, réglée dans Réglages › Réglages.
   Config : ~/.config/atrium/maison.json
     { "pc": { "mac": "AA:BB:CC:DD:EE:FF", "ip": "192.168.0.10" },
       "reveil": { "actif": true, "heure": "07:30", "jours": ["lun", …, "dim"] } }   (ip facultative ; reveil : défauts ci-dessous)
   Journal : ~/.config/atrium/reveil-pc.json  { dernier, historique } — envoi, état avant, résultat (« allumé » / « pas de réponse »).
   La minuterie est réécrite par Atrium à chaque changement de réglage (et vérifiée au démarrage) : l'heure exacte vit dans
   systemd, qui réveille même si Atrium est arrêté ; le script relit quand même le réglage et ne rattrape pas un réveil manqué
   de plus de 30 minutes (Persistent=true : serveur éteint à 7h30 et rallumé à 7h50 → réveil ; rallumé à 9h → rien). */
const dgram = require('dgram'), fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const CONFDIR = path.join(os.homedir(), '.config/atrium');
const CONF = path.join(CONFDIR, 'maison.json');
const ETAT = path.join(CONFDIR, 'reveil-pc.json');
const UNITES = path.join(os.homedir(), '.config/systemd/user');
const TIMER = 'reveil-pc.timer', SERVICE = 'reveil-pc.service';
const JOURS = ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'];
const SYSTEMD = { lun: 'Mon', mar: 'Tue', mer: 'Wed', jeu: 'Thu', ven: 'Fri', sam: 'Sat', dim: 'Sun' };
const DEFAUT = { actif: false, heure: '07:30', jours: JOURS };
const RATTRAPAGE = 30 * 60000;          // au-delà, un réveil manqué (serveur éteint) n'est pas rattrapé
const VERIF = { delai: 30000, max: 180000 };   // vérification : toutes les 30 s pendant 3 min après l'envoi
/* serveur de test (HOME pointé sur une copie) : ne jamais toucher aux unités systemd du vrai compte */
const VRAI_HOME = (() => { try { return os.userInfo().homedir; } catch { return os.homedir(); } })();
const TEST = os.homedir() !== VRAI_HOME;

const lireJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
const ecrireJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = f + '.tmp' + process.pid; fs.writeFileSync(t, JSON.stringify(v, null, 2) + '\n'); fs.renameSync(t, f); };
const conf = () => lireJson(CONF, {});
const err = (status, msg) => Object.assign(new Error(msg), { status });
const attendre = ms => new Promise(r => setTimeout(r, ms));
const ENV = Object.assign({}, process.env, { PATH: (process.env.PATH || '/usr/bin:/bin') + ':/usr/sbin:/sbin',
  XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}` });
const exec = (cmd, args, timeout = 8000) => new Promise(res => cp.execFile(cmd, args, { timeout, env: ENV },
  (e, out, er) => res({ ok: !e, out: String(out || '').trim(), erreur: e ? (String(er || '').trim() || e.message).slice(0, 200) : '' })));

/* ---------- paquet magique ---------- */
function paquetMagique(mac) {
  const hex = String(mac).replace(/[^0-9a-f]/gi, '');
  if (hex.length !== 12) throw err(500, 'adresse MAC du PC invalide dans maison.json');
  const m = Buffer.from(hex, 'hex'), b = Buffer.alloc(6 + 16 * 6, 0xff);
  for (let i = 0; i < 16; i++) m.copy(b, 6 + i * 6);
  return b;
}

function envoyer(b, adresse, port) {
  return new Promise((ok, ko) => {
    const s = dgram.createSocket('udp4');
    s.once('error', e => { s.close(); ko(e); });
    s.bind(() => { s.setBroadcast(true); s.send(b, port, adresse, e => { s.close(); e ? ko(e) : ok(); }); });
  });
}

/* ---------- le PC est-il allumé ? ----------
   Le pare-feu de Windows ne répond ni au ping ni sur le port 445 : on regarde la table ARP du serveur (sans sudo).
   Le ping, même sans réponse, oblige le noyau à vérifier l'adresse : une carte réseau allumée répond toujours en ARP.
   REACHABLE → allumé ; FAILED / INCOMPLETE / absent → éteint ; STALE / DELAY / PROBE → le noyau revérifie, on attend (≤ 10 s). */
async function voisin(ip) {
  const r = await exec('ip', ['neigh', 'show', ip], 3000);
  const m = r.out.match(/\b(REACHABLE|STALE|DELAY|PROBE|FAILED|INCOMPLETE|PERMANENT|NOARP)\b/);
  return m ? m[1] : '';
}
async function pcAllume(ip) {
  if (!ip) return null;
  if ((await exec('ping', ['-c', '1', '-W', '1', ip], 3000)).ok) return true;
  for (let i = 0; i < 11; i++) {
    const e = await voisin(ip);
    if (e === 'REACHABLE' || e === 'PERMANENT') return true;
    if (e === 'FAILED' || e === '') return false;
    if (i === 5) await exec('ping', ['-c', '1', '-W', '1', ip], 3000);   // relance la vérification si l'entrée traîne
    await attendre(1000);
  }
  return false;
}

/* ---------- réglage du réveil programmé ---------- */
function reglage() {
  const r = Object.assign({}, DEFAUT, conf().reveil || {});
  r.jours = JOURS.filter(j => (Array.isArray(r.jours) ? r.jours : DEFAUT.jours).includes(j));
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(r.heure)) r.heure = DEFAUT.heure;
  r.actif = r.actif !== false;
  return { actif: r.actif, heure: r.heure, jours: r.jours };
}
const actifReel = r => r.actif && r.jours.length > 0;
const jourDe = d => JOURS[(d.getDay() + 6) % 7];
const aHeure = (d, heure) => { const [h, m] = heure.split(':').map(Number); const x = new Date(d); x.setHours(h, m, 0, 0); return x; };

/* prochain réveil (heure locale du serveur, TZ=Europe/Paris) ; null si désactivé */
function prochain(r = reglage(), maintenant = new Date()) {
  if (!actifReel(r)) return null;
  for (let i = 0; i < 8; i++) {
    const d = new Date(maintenant); d.setDate(d.getDate() + i);
    const t = aHeure(d, r.heure);
    if (t > maintenant && r.jours.includes(jourDe(t))) return t.toISOString();
  }
  return null;
}

const resumeJours = j => j.length === 7 ? 'tous les jours' : j.join('-') === 'lun-mar-mer-jeu-ven' ? 'en semaine'
  : j.join('-') === 'sam-dim' ? 'le week-end' : j.length ? j.join(', ') : 'aucun jour';

function regler(champs = {}) {
  const r = reglage();
  if ('actif' in champs) r.actif = !!champs.actif;
  if ('heure' in champs) {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(champs.heure))) throw err(400, 'heure invalide (HH:MM attendu)');
    r.heure = String(champs.heure);
  }
  if ('jours' in champs) {
    if (!Array.isArray(champs.jours) || champs.jours.some(j => !JOURS.includes(j))) throw err(400, 'jours invalides');
    r.jours = JOURS.filter(j => champs.jours.includes(j));
  }
  const c = conf(); c.reveil = r; ecrireJson(CONF, c);
  try { require('./store').journal('maison', 'reglage', `Réveil du PC : ${actifReel(r) ? r.heure + ', ' + resumeJours(r.jours) : 'désactivé'}`); } catch {}
  return appliquer().then(() => etat());
}

/* ---------- minuterie systemd (réécrite seulement si elle change) ---------- */
function unites(r) {
  const script = path.join(__dirname, '..', 'bin', 'reveil-pc.js');
  // le lien stable ~/.local/bin/node plutôt que le chemin versionné de process.execPath (survit à une mise à jour de Node)
  const noeud = fs.existsSync(path.join(os.homedir(), '.local/bin/node')) ? '%h/.local/bin/node' : process.execPath;
  const service = `[Unit]
Description=Atrium - réveil programmé du PC (Wake-on-LAN puis vérification)
After=network-online.target

[Service]
Type=oneshot
# Généré par Atrium (lib/maison.js) : ne pas modifier à la main, régler dans Atrium › Réglages.
Environment=TZ=Europe/Paris
Environment=PATH=%h/.local/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin
ExecStart=${noeud} ${script}
TimeoutStartSec=12min
`;
  const quand = (r.jours.length === 7 ? '' : r.jours.map(j => SYSTEMD[j]).join(',') + ' ') + `*-*-* ${r.heure}:00 Europe/Paris`;
  const timer = `[Unit]
Description=Atrium - réveil du PC ${resumeJours(r.jours)} à ${r.heure}

[Timer]
# Généré par Atrium (lib/maison.js) : ne pas modifier à la main, régler dans Atrium › Réglages.
# Persistent : un réveil manqué (serveur éteint) part au démarrage ; bin/reveil-pc.js l'ignore s'il a plus de 30 min de retard.
OnCalendar=${quand}
Persistent=true
AccuracySec=1s

[Install]
WantedBy=timers.target
`;
  return { [SERVICE]: service, [TIMER]: timer };
}

async function appliquer() {
  if (TEST) return { test: true };
  const r = reglage(), u = unites(r);
  let change = false;
  fs.mkdirSync(UNITES, { recursive: true });
  for (const [nom, txt] of Object.entries(u)) {
    const f = path.join(UNITES, nom);
    let avant = ''; try { avant = fs.readFileSync(f, 'utf8'); } catch {}
    if (avant !== txt) { fs.writeFileSync(f, txt); change = true; }
  }
  if (change) await exec('systemctl', ['--user', 'daemon-reload']);
  const a = await exec('systemctl', ['--user', 'is-active', TIMER]), actif = a.out === 'active';
  let res;
  if (actifReel(r)) {
    if (!actif || change) res = await exec('systemctl', ['--user', change && actif ? 'restart' : 'start', TIMER]);
    await exec('systemctl', ['--user', 'enable', TIMER]);
  } else if (actif) res = await exec('systemctl', ['--user', 'disable', '--now', TIMER]);
  if (res && !res.ok) throw err(500, 'minuterie : ' + res.erreur);
  return { change };
}

/* ---------- journal du réveil ---------- */
function noter(entree) {
  const e = lireJson(ETAT, {}), h = Array.isArray(e.historique) ? e.historique.filter(x => x.id !== entree.id) : [];
  h.unshift(entree);
  ecrireJson(ETAT, { dernier: entree, historique: h.slice(0, 15) });
}
const lireEtat = () => lireJson(ETAT, {});

async function timerActif() {
  if (TEST) return null;
  const r = await exec('systemctl', ['--user', 'is-active', TIMER], 4000);
  return r.out === 'active';
}

async function etat() {
  const r = reglage(), e = lireEtat();
  return { reglage: r, prochain: prochain(r), minuterie: await timerActif(), test: TEST || undefined,
    pc: { configure: !!(conf().pc || {}).mac, ip: (conf().pc || {}).ip || null },
    dernier: e.dernier || null, historique: (e.historique || []).slice(0, 6) };
}

/* ---------- un réveil : test « déjà allumé ? », envoi, puis vérification (2-3 min) ----------
   attendre=false : on rend la main après l'envoi, la vérification continue en arrière-plan (bouton, Raccourci). */
let enCours = null;
async function lancer({ source = 'atrium', attendreVerif = false } = {}) {
  if (enCours) return enCours.reponse;
  const pc = conf().pc || {};
  if (!pc.mac) throw err(500, 'PC non configuré (~/.config/atrium/maison.json)');
  const entree = { id: Date.now().toString(36), source, le: new Date().toISOString() };
  const avant = await pcAllume(pc.ip);
  if (avant) {
    Object.assign(entree, { avant: 'allumé', resultat: 'déjà allumé', verifieLe: new Date().toISOString() });
    noter(entree);
    return { ok: true, statut: 'ok', pc: 'déjà allumé', entree };
  }
  const b = paquetMagique(pc.mac);
  for (const port of [9, 7]) await envoyer(b, '255.255.255.255', port);
  if (pc.ip) await envoyer(b, pc.ip.replace(/\.\d+$/, '.255'), 9);
  Object.assign(entree, { avant: avant === false ? 'éteint' : 'inconnu', envoyeLe: new Date().toISOString(), resultat: pc.ip ? 'vérification…' : 'envoyé' });
  noter(entree);
  const reponse = { ok: true, statut: 'ok', pc: 'réveil envoyé', entree };
  if (!pc.ip) return reponse;
  const verif = (async () => {
    const debut = Date.now();
    let ok = false;
    while (!ok && Date.now() - debut < VERIF.max) { await attendre(VERIF.delai); ok = await pcAllume(pc.ip); }
    Object.assign(entree, { resultat: ok ? 'allumé' : 'pas de réponse', verifieLe: new Date().toISOString(),
      apres: ok ? Math.round((Date.now() - debut) / 1000) : undefined });
    noter(entree);
    return entree;
  })().catch(e => { Object.assign(entree, { resultat: 'erreur', erreur: e.message }); noter(entree); return entree; })
    .finally(() => { enCours = null; });
  enCours = { reponse, verif };
  if (attendreVerif) { await verif; return Object.assign(reponse, { entree }); }
  return reponse;
}

/* appelé par la minuterie (bin/reveil-pc.js) : relit le réglage, ne rattrape pas au-delà de 30 min */
async function reveilProgramme(maintenant = new Date()) {
  const r = reglage();
  if (!actifReel(r)) return { fait: false, pourquoi: 'réveil programmé désactivé' };
  const prevu = aHeure(maintenant, r.heure);
  if (!r.jours.includes(jourDe(maintenant))) return { fait: false, pourquoi: 'pas de réveil ce jour' };
  if (maintenant < prevu - 2 * 60000) return { fait: false, pourquoi: `trop tôt (prévu à ${r.heure})` };
  if (maintenant - prevu > RATTRAPAGE) {
    const limite = new Date(+prevu + RATTRAPAGE).toTimeString().slice(0, 5);
    const entree = { id: Date.now().toString(36), source: 'minuterie', le: maintenant.toISOString(), resultat: 'manqué',
      detail: `serveur indisponible à ${r.heure} : pas de rattrapage après ${limite}` };
    noter(entree);
    return { fait: false, pourquoi: entree.detail };
  }
  let res, echec = null;
  try { res = await lancer({ source: 'minuterie', attendreVerif: true }); }
  catch (e) { echec = e; }
  const entree = res?.entree || { id: Date.now().toString(36), source: 'minuterie', le: maintenant.toISOString(), resultat: 'erreur', erreur: echec?.message };
  noter(entree);
  if (echec && !res) throw Object.assign(echec, { entree });
  return { fait: true, entree };
}

/* Raccourci iOS (inchangé côté réponse : { ok, statut, pc }) */
async function reveilPc() {
  const r = await lancer({ source: 'raccourci' });
  return { ok: r.ok, statut: r.statut, pc: r.pc };
}

module.exports = { reveilPc, lancer, reveilProgramme, paquetMagique, pcAllume, reglage, regler, prochain, appliquer, etat, lireEtat, resumeJours, TEST, TIMER };
