/* Atrium — état du serveur (le centre unique) : relevé toutes les 5 minutes, rangé dans data/serveur.json.
   Les appareils ne sont que des écrans reliés au serveur par Tailscale : ils lisent ce document en direct.
   Lecture seule, sans sudo, sans dépendance. Les services viennent du gardien (gardien/index.js) ; chaque commande a un délai
   maximal : un relevé ne bloque jamais. Affichage : Réglages › État du serveur. */
const fs = require('fs'), os = require('os'), cp = require('child_process'), path = require('path');
const store = require('./store');

const PERIODE = 5 * 60 * 1000;
const PERIODE_MCP = 30 * 60 * 1000;
const HOME = os.homedir();
const PORT = +(process.env.BB_PORT || 4317);
const MAJ = { service: 'atrium-update.service', timer: 'atrium-update.timer' };
const config = require('./config');

const lire = p => { try { return fs.readFileSync(p, 'utf8'); } catch { return ''; } };
const r1 = n => Math.round(n * 10) / 10;
const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;

/* ---------- processeur : moyenne depuis le relevé précédent (1 s au premier) ---------- */
const temps = () => os.cpus().reduce((a, c) => { const t = c.times; a.total += t.user + t.nice + t.sys + t.idle + t.irq; a.idle += t.idle; return a; }, { total: 0, idle: 0 });
let avant = temps();
const attendre = ms => new Promise(r => setTimeout(r, ms));
async function cpu() {
  let t = temps();
  if (t.total - avant.total < 500) { await attendre(1000); t = temps(); }
  const d = t.total - avant.total, u = d > 0 ? 100 * (1 - (t.idle - avant.idle) / d) : 0;
  avant = t;
  const c = os.cpus();
  return { modele: (c[0]?.model || '').replace(/\s+/g, ' ').replace(/\(R\)|\(TM\)|CPU /g, '').trim(), coeurs: c.length,
    usage: r1(Math.max(0, Math.min(100, u))), charge: os.loadavg().map(r1) };
}

/* ---------- mémoire : MemAvailable (ce qui est vraiment libre, cache compris) ---------- */
function ram() {
  const m = {}; for (const l of lire('/proc/meminfo').split('\n')) { const x = l.match(/^(\w+):\s+(\d+)/); if (x) m[x[1]] = +x[2] * 1024; }
  const total = m.MemTotal || os.totalmem(), dispo = m.MemAvailable ?? os.freemem();
  return { total, utilise: total - dispo, swapTotal: m.SwapTotal || 0, swapUtilise: (m.SwapTotal || 0) - (m.SwapFree || 0) };
}

function disque(p) {
  try { const s = fs.statfsSync(p); return { total: s.blocks * s.bsize, libre: s.bavail * s.bsize }; } catch { return null; }
}

/* température du processeur : capteur coretemp (« Package id 0 »), sinon la première zone thermique */
function temperature() {
  try {
    for (const h of fs.readdirSync('/sys/class/hwmon')) {
      const d = '/sys/class/hwmon/' + h;
      if (lire(d + '/name').trim() !== 'coretemp') continue;
      const v = +lire(d + '/temp1_input');
      if (v) return r1(v / 1000);
    }
  } catch {}
  const z = +lire('/sys/class/thermal/thermal_zone0/temp');
  return z ? r1(z / 1000) : null;
}

const systeme = () => (lire('/etc/os-release').match(/^PRETTY_NAME="?([^"\n]+)/m) || [])[1] || `${os.type()} ${os.release()}`;

/* ---------- outils : commandes locales (délai maximal), unités systemd, sondes HTTP ---------- */
const ENV = Object.assign({}, process.env, { XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 1000}` });
const exec = (cmd, args, { timeout = 8000, cwd } = {}) => new Promise(res => cp.execFile(cmd, args, { timeout, cwd, env: ENV, maxBuffer: 4 << 20 },
  (e, out, err) => res({ ok: !e, out: String(out || '').trim(), erreur: e ? (String(err || '').trim().split('\n')[0] || e.message).slice(0, 140) : '' })));

/* systemctl --user show : quelques propriétés, dates en ISO (null si jamais) */
/* « @1797193305 » ; certaines propriétés (LastTriggerUSec) ignorent --timestamp : « Sun 2026-12-13 21:58:45 CET », heure locale */
const dateUnix = v => {
  v = String(v || '').trim();
  if (v.startsWith('@')) { const s = +v.slice(1); return s > 0 ? new Date(s * 1000).toISOString() : null; }
  const m = v.match(/(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/), d = m ? new Date(`${m[1]}T${m[2]}`) : null;
  return d && !isNaN(d) ? d.toISOString() : null;
};
async function unite(nom) {
  const r = await exec('systemctl', ['--user', 'show', '--timestamp=unix', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'SubState', '-p', 'Result',
    '-p', 'ActiveEnterTimestamp', '-p', 'LastTriggerUSec', nom], { timeout: 5000 });
  if (!r.out) return null;
  const p = {}; for (const l of r.out.split('\n')) { const i = l.indexOf('='); if (i > 0) p[l.slice(0, i)] = l.slice(i + 1); }
  return { existe: p.LoadState === 'loaded', actif: p.ActiveState === 'active', etat: p.ActiveState || '', sous: p.SubState || '', resultat: p.Result || '',
    depuis: p.ActiveState === 'active' ? dateUnix(p.ActiveEnterTimestamp) : null, declencheLe: dateUnix(p.LastTriggerUSec) };
}

/* code HTTP d'un service local (0 = ne répond pas) ; une redirection compte comme une réponse */
async function sonde(url, ms = 4000) {
  try { const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(ms) }); return r.status; } catch { return 0; }
}

/* service : { id, nom, role, voyant: on | off | inconnu, etat (mot court), detail, depuis?, quand?: { quoi, le }, sous?: [{ nom, voyant, etat, quand? }] } */
const service = (id, nom, role, champs) => Object.assign({ id, nom, role, voyant: 'inconnu', etat: 'inconnu', detail: '' }, champs);

/* ---------- Atrium lui-même (+ ses relevés de fond) ---------- */
function atrium() {
  const mu = process.memoryUsage().rss;
  const sous = [];
  for (const [mod, nom] of [['./colis', 'Suivi des colis'], ['./depots', 'Dépôts GitHub']]) {
    try {
      const s = require(mod).status();   // à la demande : ces modules chargent store.js, pas l'inverse
      sous.push({ nom, voyant: s.erreur ? 'off' : s.luLe ? 'on' : 'inconnu', etat: s.erreur ? 'en erreur' : s.luLe ? 'à jour' : 'pas encore relevé',
        quand: s.luLe ? { quoi: 'relevé', le: s.luLe } : null });
    } catch {}
  }
  return service('atrium', 'Atrium', 'panel + API (service atrium)', { voyant: 'on', etat: 'actif',
    depuis: new Date(Date.now() - process.uptime() * 1000).toISOString(), detail: `Node ${process.version} · ${Math.round(mu / 1048576)} Mo`, sous });
}

/* ---------- Tailscale : réseau privé, appareils du tailnet et publication HTTPS d'Atrium ---------- */
const typeAppareil = sys => { const s = String(sys || '').toLowerCase(); return s === 'ios' ? 'iphone' : s === 'windows' ? 'pc' : s === 'macos' ? 'mac' : s === 'android' ? 'telephone' : 'autre'; };
async function tailscale() {
  const [st, serve] = await Promise.all([exec('tailscale', ['status', '--json'], { timeout: 6000 }), exec('tailscale', ['serve', 'status', '--json'], { timeout: 6000 })]);
  let j = null; try { j = JSON.parse(st.out); } catch {}
  if (!j) return { pages: {}, svc: service('tailscale', 'Tailscale', 'réseau privé des appareils', { voyant: 'off', etat: 'injoignable', detail: st.erreur || 'tailscale ne répond pas' }), appareils: null };
  const appareils = Object.values(j.Peer || {}).map(p => {
    const vu = p.LastSeen && !String(p.LastSeen).startsWith('0001') ? new Date(p.LastSeen).toISOString() : null;
    return { nom: String(p.DNSName || p.HostName || '').split('.')[0] || '?', os: p.OS || '', type: typeAppareil(p.OS), enLigne: !!p.Online, vuLe: vu };
  }).sort((a, b) => a.nom.localeCompare(b.nom));
  const enLigne = appareils.filter(a => a.enLigne).length;
  const ok = j.BackendState === 'Running' && j.Self?.Online !== false;
  // publication : `tailscale serve` relaie-t-il https://<machine>.ts.net vers Atrium ?
  const cible = `127.0.0.1:${PORT}`, publie = serve.out.includes(cible), autre = !publie && /127\.0\.0\.1:\d+/.test(serve.out);
  // adresses publiées : port local → https://<machine>.ts.net[:port] (liens cliquables des services qui ont une page)
  const pages = {};
  try {
    for (const [hote, w] of Object.entries(JSON.parse(serve.out).Web || {})) for (const hd of Object.values(w.Handlers || {})) {
      const m = String(hd.Proxy || '').match(/^https?:\/\/(?:127\.0\.0\.1|localhost):(\d+)\/?$/);
      if (m) pages[m[1]] = 'https://' + hote.replace(/:443$/, '');
    }
  } catch {}
  const sous = [{ nom: 'Publication HTTPS d\'Atrium (tailscale serve)', voyant: publie ? 'on' : autre ? 'inconnu' : serve.ok ? 'off' : 'inconnu',
    etat: publie ? 'publié' : autre ? 'vers un autre port' : serve.ok ? 'non publié' : 'inconnu' }];
  return { appareils, pages, svc: service('tailscale', 'Tailscale', 'réseau privé des appareils', { voyant: ok ? 'on' : 'off', etat: ok ? 'connecté' : (j.BackendState || 'arrêté').toLowerCase(),
    detail: `${pluriel(enLigne, 'appareil')} en ligne sur ${appareils.length}`, sous }) };
}

/* ---------- mise à jour automatique depuis GitHub (atrium-update.timer) ---------- */
async function miseAJour() {
  const [t, sv, v] = await Promise.all([unite(MAJ.timer), unite(MAJ.service), exec('git', ['-C', path.join(__dirname, '..'), 'rev-parse', '--short', 'HEAD'], { timeout: 4000 })]);
  const s = service('maj', 'Mise à jour auto', 'git pull de GitHub (main) toutes les 5 min', { detail: v.out ? 'version ' + v.out : '',
    quand: t?.declencheLe ? { quoi: 'dernière vérification', le: t.declencheLe } : null });
  if (!t || !t.existe) return Object.assign(s, { voyant: t ? 'off' : 'inconnu', etat: t ? 'absente' : 'inconnu' });
  if (!t.actif) return Object.assign(s, { voyant: 'off', etat: 'minuterie arrêtée' });
  if (sv && sv.resultat && sv.resultat !== 'success') return Object.assign(s, { voyant: 'off', etat: 'en échec', detail: `dernier passage : ${sv.resultat}` + (v.out ? ' · version ' + v.out : '') });
  return Object.assign(s, { voyant: 'on', etat: 'active' });
}

const fr = n => n.toLocaleString('fr-FR');
const taille = o => o >= 1e12 ? `${fr(r1(o / 1e12))} To` : o >= 1e9 ? `${fr(r1(o / 1e9))} Go` : o >= 1e6 ? `${fr(Math.round(o / 1e6))} Mo` : `${fr(Math.round(o / 1e3))} Ko`;

/* ---------- disques : ceux de la config — modèle, taille, monté ?, espace (statfs) ; lsblk sans sudo ---------- */
const monte = p => lire('/proc/mounts').split('\n').map(l => l.split(' ')).find(f => f[1] === p) || null;
async function blocs() {
  const r = await exec('lsblk', ['-J', '-b', '-o', 'NAME,MODEL,SIZE,ROTA,MOUNTPOINT,TYPE,TRAN'], { timeout: 4000 });
  try { return JSON.parse(r.out).blockdevices || []; } catch { return []; }
}
/* disque physique qui porte un point de montage (lsblk, sinon /sys/block) */
function materiel(liste, point, source) {
  for (const d of liste) {
    if (d.type !== 'disk') continue;
    if (d.mountpoint === point || (d.children || []).some(c => c.mountpoint === point))
      return { modele: String(d.model || '').trim(), taille: +d.size || 0, ssd: d.rota === false || d.rota === '0', bus: d.tran || '' };
  }
  const nom = String(source || '').replace(/^\/dev\//, ''), p = nom.replace(/p?\d+$/, '');
  if (!p || !fs.existsSync('/sys/block/' + p)) return null;
  return { modele: lire(`/sys/block/${p}/device/model`).trim(), taille: +lire(`/sys/block/${p}/size`) * 512 || 0, ssd: lire(`/sys/block/${p}/queue/rotational`).trim() === '0', bus: '' };
}
function unDisque(liste, { id, nom, role, point, minimum }) {
  const s = service(id, nom, role, {});
  const mt = monte(point);
  if (!mt) return Object.assign(s, { voyant: 'off', etat: 'non monté', court: 'non monté', detail: `${point} n'est pas monté` });
  const hw = materiel(liste, point, mt[0]), d = disque(point);
  const qui = hw ? [hw.modele || 'disque', hw.taille ? taille(hw.taille) : '', hw.ssd ? 'SSD' : 'disque dur'].filter(Boolean).join(' · ') : '';
  if (!d) return Object.assign(s, { etat: 'monté', detail: [qui, 'espace illisible'].filter(Boolean).join(' · ') });
  const pct = Math.round(100 * (1 - d.libre / d.total)), plein = d.libre / d.total < minimum;
  return Object.assign(s, { voyant: plein ? 'off' : 'on', etat: plein ? 'presque plein' : 'monté', court: `${pct} %`,
    detail: [qui, `${taille(d.total - d.libre)} utilisés · ${taille(d.libre)} libres sur ${taille(d.total)} (${pct} % utilisé)`, `${mt[0]} → ${point}`].filter(Boolean).join(' · ') });
}
async function disques() {
  const liste = await blocs();
  return config.lire().disques.map((d, i) => unDisque(liste, { id: 'disque-' + i, nom: 'Disque ' + d.nom, role: 'disque monté sur ' + d.point, point: d.point, minimum: d.min }));
}

/* ---------- assistant Claude Code : connecteurs MCP (`claude mcp list`, lent : 30 min au plus, en arrière-plan) ---------- */
let mcp = { le: null, essai: 0, connecteurs: null, erreur: '' }, mcpEnCours = null;
const REESSAI_MCP = 5 * 60 * 1000;   // après un échec (serveur qui démarre, réseau pas prêt) : nouvel essai 5 min plus tard
/* `claude mcp list` lance les serveurs MCP (npx, uv…) : s'il est tué au délai, ses petits-enfants peuvent garder la sortie
   ouverte et execFile n'appelle jamais son rappel.
   On le lance dans son propre groupe, on tue tout le groupe au délai et on conclut à la sortie du processus, pas des tuyaux. */
function execGroupe(cmd, args, { timeout, cwd }) {
  return new Promise(res => {
    let out = '', err = '', fini = false;
    const p = cp.spawn(cmd, args, { cwd, env: ENV, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const tuer = () => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} };
    const fin = r => { if (fini) return; fini = true; clearTimeout(t); tuer(); res(r); };
    const t = setTimeout(() => fin({ ok: false, out, erreur: `aucune réponse en ${timeout / 1000} s` }), timeout);
    p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { err += d; });
    p.on('error', e => fin({ ok: false, out: '', erreur: e.message.slice(0, 140) }));
    p.on('exit', code => setTimeout(() => fin({ ok: code === 0, out: out.trim(), erreur: code ? (err.trim().split('\n')[0] || 'code ' + code).slice(0, 140) : '' }), 200));
  });
}
function verifierMcp() {
  if (!config.lire().claude.actif) return null;
  const attente = mcp.connecteurs ? PERIODE_MCP : REESSAI_MCP;
  if (mcpEnCours || Date.now() - mcp.essai < attente) return mcpEnCours;
  mcp.essai = Date.now();
  mcpEnCours = execGroupe('claude', ['mcp', 'list'], { timeout: 90000, cwd: HOME }).then(r => {
    const connecteurs = [];
    // une ligne par serveur local : « nom: commande - ✔ Connected » (les connecteurs claude.ai et plugins sont ignorés)
    for (const l of r.out.split('\n')) {
      const m = l.match(/^([\w.-]+): .* - (\S+)\s+(.+)$/);
      if (!m) continue;
      const on = /connected/i.test(m[3]) && !/not|fail/i.test(m[3]);
      connecteurs.push({ nom: m[1], voyant: on ? 'on' : 'off', etat: on ? 'connecté' : /auth/i.test(m[3]) ? 'à authentifier' : 'en échec' });
    }
    mcp = { le: new Date().toISOString(), essai: mcp.essai, connecteurs: connecteurs.length || r.ok ? connecteurs : null, erreur: connecteurs.length || r.ok ? '' : (r.erreur || 'claude ne répond pas') };
  }).finally(() => { mcpEnCours = null; majServices('mcp-', connecteurs); });
  return mcpEnCours;
}
/* un service par connecteur MCP déclaré dans Claude Code */
function connecteurs() {
  if (!config.lire().claude.actif) return [];
  const trouves = mcp.connecteurs || [], noms = [...new Set(trouves.map(c => c.nom))];
  return noms.map(n => {
    const nom = n.charAt(0).toUpperCase() + n.slice(1), role = 'connecteur de l\'assistant';
    const s = service('mcp-' + n, nom, role + ` (connecteur MCP « ${n} » de Claude Code)`, { quand: mcp.le ? { quoi: 'vérifié', le: mcp.le } : null });
    if (!mcp.connecteurs) return Object.assign(s, mcp.erreur ? { voyant: 'off', etat: 'injoignable', detail: 'claude mcp list : ' + mcp.erreur }
      : { etat: 'vérification en cours', detail: 'claude mcp list, toutes les 30 min' });
    const c = trouves.find(x => x.nom === n);
    if (!c) return Object.assign(s, { voyant: 'off', etat: 'absent', detail: 'connecteur non déclaré dans Claude Code' });
    return Object.assign(s, { voyant: c.voyant, etat: c.etat, detail: c.voyant === 'on' ? 'l\'assistant peut s\'en servir' : 'l\'assistant ne peut pas s\'en servir pour l\'instant' });
  });
}
/* fin d'une vérification de fond : on remet ces lignes à jour dans le dernier relevé sans attendre le suivant */
function majServices(prefixe, fabrique) {
  try {
    const m = store.read('serveur').mesure;
    if (!m || !Array.isArray(m.services)) return;
    const neufs = fabrique(), i = m.services.findIndex(s => s.id.startsWith(prefixe));
    if (i < 0) return;
    const reste = m.services.filter(s => !s.id.startsWith(prefixe));
    neufs.forEach(s => { const a = m.services.find(x => x.id === s.id); if (a?.lien && !s.lien) s.lien = a.lien; });
    reste.splice(i, 0, ...neufs);
    m.services = reste;
    store.write('serveur', { mesure: m });
  } catch (e) { console.error('état du serveur (' + prefixe + ') :', e.message); }
}

/* ---------- relevé ---------- */
let enCours = null;
function releve() {
  enCours ||= (async () => {
    try {
      verifierMcp();   // ne bloque pas : le résultat arrive dans ce relevé ou dans le document dès qu'il est prêt
      const tsP = tailscale(), pages = () => tsP.then(t => t.pages);
      // Les services viennent du gardien (gardien/index.js, un bloc par service, vérifiés et réparés en continu).
      // S'il ne donne plus de nouvelles depuis 3 min, on revient aux anciennes vérifications ci-dessous (lecture seule).
      const g = (() => { try { const d = store.read('gardien'); return Date.now() - Date.parse(d.majLe) < 3 * 60000 && d.services?.length ? d.services : null; } catch { return null; } })();
      let c, ts, services;
      if (g) {
        [c, ts] = await Promise.all([cpu(), tsP]);
        const liens = { atrium: ts.pages[PORT] ? { url: ts.pages[PORT], texte: 'ouvrir Atrium' } : null };
        for (const s of config.lire().services) if (s.port && ts.pages[s.port]) liens[s.id] = { url: ts.pages[s.port], texte: 'ouvrir ' + s.nom };
        services = [...g.map(x => Object.assign({}, x, !x.lien && liens[x.id] ? { lien: liens[x.id] } : {}, x.id === 'tailscale' ? { sous: ts.svc.sous || [] } : {})), ...connecteurs()];
      } else {
      const [c0, ts0, maj, dk] = await Promise.all([cpu(), tsP, miseAJour(), disques()]);
      c = c0; ts = ts0;
      const at = atrium();
      if (ts.pages[PORT]) at.lien = { url: ts.pages[PORT], texte: 'ouvrir Atrium' };
      services = [service('gardien', 'Gardien des services', 'vérifie et répare les services (atrium-gardien.service)', { voyant: 'off', etat: 'muet',
        detail: 'le gardien ne donne plus de nouvelles : Atrium le relance ; en attendant, vérifications simples' }),
        at, ts.svc, ...(maj.etat === 'absente' ? [] : [maj]), ...dk, ...connecteurs()];
      }
      const mesure = {
        mesureLe: new Date().toISOString(),
        hote: os.hostname(), plateforme: process.platform, systeme: systeme(), noyau: os.release(),
        demarreLe: new Date(Date.now() - os.uptime() * 1000).toISOString(),
        cpu: c, ram: ram(), disque: disque(store.DATA), temperature: temperature(),
        services,
        appareils: ts.appareils,
      };
      store.write('serveur', { mesure });
      require('./alertes').serveur(mesure);   // à la demande : alertes charge store.js, pas l'inverse
      return mesure;
    } catch (e) { console.error('état du serveur :', e.message); return null; }
  })().finally(() => { enCours = null; });
  return enCours;
}

module.exports = {
  releve,
  start() { setTimeout(releve, 8000).unref(); setInterval(releve, PERIODE).unref(); },
};
