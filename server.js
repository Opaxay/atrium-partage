#!/usr/bin/env node
/* Atrium — serveur local de l'interface.
   - sert l'interface (public/) et une API JSON sur les données de ~/Atrium
   - /api/live (SSE) : prévient l'interface quand un fichier change (y compris quand Atrium l'édite)
   Écoute UNIQUEMENT sur 127.0.0.1 ; Host et Origin vérifiés (anti-rebinding / anti-CSRF).
   Mode « direct » : les appareils (iPhone, PC, Mac) n'affichent que ce que sert ce serveur, via Tailscale
   (`tailscale serve` en HTTPS → http://127.0.0.1:4317). Aucune donnée n'est gardée sur l'appareil.
   Variables : BB_HOSTS (noms *.ts.net acceptés), BB_TS_USERS (logins Tailscale autorisés, vide = tout le tailnet),
   BB_TS_PEER_UID (uid du proxy local tailscaled, 0 par défaut ; « any » = pas de contrôle). */
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), https = require('https');
const cp = require('child_process');

const config = require('./lib/config');     // réglages de cette installation (~/.config/atrium/config.json)
const store = require('./lib/store');
const argent = require('./lib/argent');
const agenda = require('./lib/agenda');
const memoire = require('./lib/memoire');
const depots = require('./lib/depots');
const serveur = require('./lib/serveur');
const gardien = require('./lib/gardien-relais');   // gardien des services + coffre (Réglages › Serveur, Coffre)
const colis = require('./lib/colis');
const notif = require('./lib/notif');
const propositions = require('./lib/propositions');
const noteIphone = require('./lib/note-iphone');
const maison = require('./lib/maison');
const coffre = require('./lib/coffre');
const claudeCmd = require('./lib/claude-cmd');
const maj = require('./lib/maj');   // version automatique de l'interface
const atelier = require('./lib/atelier');   // onglet Atelier : projets d'impression 3D, modèles, CAO build123d, circuits

const PORT = +(process.env.BB_PORT || 4317);
const PUB = path.join(__dirname, 'public');
const HOSTS = [`127.0.0.1:${PORT}`, `localhost:${PORT}`];
const ORIGINS = HOSTS.map(h => 'http://' + h);
/* Hôtes publiés par `tailscale serve` (HTTPS, port 443) : BB_HOSTS="server.tailXXXX.ts.net[,autre]". */
const liste = v => (v || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const TS_HOSTS = liste(process.env.BB_HOSTS).flatMap(x => x.includes(':') ? [x] : [x, x + ':443']);
const TS_USERS = liste(process.env.BB_TS_USERS);
const TS_PEER_UID = (process.env.BB_TS_PEER_UID ?? '0').trim();
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' };

/* ---------- utilitaires HTTP ---------- */
function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function body(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 2e6) { reject(store.httpError(413, 'requête trop lourde')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(store.httpError(400, 'JSON invalide')); } });
    req.on('error', reject);
  });
}

/* Corps brut (note iPhone : JSON { texte } ou texte simple, selon ce qu'envoie le Raccourci). */
function bodyNote(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > 200000) { reject(store.httpError(413, 'note trop lourde')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const t = Buffer.concat(chunks).toString('utf8');
      if (!/application\/json/.test(req.headers['content-type'] || '')) return resolve(t);
      try { const j = t ? JSON.parse(t) : {}; resolve(typeof j === 'string' ? j : j && typeof j.texte === 'string' ? j.texte : ''); }
      catch { reject(store.httpError(400, 'JSON invalide')); }
    });
    req.on('error', reject);
  });
}

/* En-têtes de sécurité des pages servies via Tailscale. */
const SECU = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'" };
/* Marqueur du mode direct : la page servie ici sait qu'elle parle au serveur
   lui-même, même en HTTPS. Voir public/js/api.js (DIRECT). */
const MARQUEUR = '<meta name="atrium-mode" content="direct">';

function serveStatic(req, res, viaTs) {
  let url;
  try { url = decodeURIComponent(req.url.split('?')[0]); } catch { res.writeHead(400); return res.end(); }
  const p = path.normalize(path.join(PUB, url === '/' ? 'index.html' : url));
  if (!p.startsWith(PUB + path.sep)) { res.writeHead(403); return res.end(); }
  fs.readFile(p, (e, d) => {
    if (e) { res.writeHead(404); return res.end('introuvable'); }
    if (p === path.join(PUB, 'index.html')) d = Buffer.from(d.toString('utf8').replace('<head>', '<head>\n  ' + MARQUEUR));
    if (p === path.join(PUB, 'sw.js')) d = Buffer.from(maj.swServi(d.toString('utf8')));   // version = empreinte de public/
    res.writeHead(200, Object.assign({ 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }, viaTs ? SECU : {}));
    res.end(d);
  });
}

/* ---------- quota Claude (lecture seule, token Keychain local) ---------- */
let usageCache = { t: 0, v: null };
function usage() {
  if (!config.lire().claude.actif) return Promise.resolve(null);   // sans l'onglet Claude, on ne lit pas le jeton de Claude Code
  if (Date.now() - usageCache.t < 600000) return Promise.resolve(usageCache.v);
  return new Promise(res => {
    let token = '';
    try {
      // macOS : trousseau ; Linux : fichier ~/.claude/.credentials.json écrit par Claude Code
      const raw = process.platform === 'darwin'
        ? cp.execSync('security find-generic-password -s "Claude Code-credentials" -w', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
        : fs.readFileSync(path.join(os.homedir(), '.claude', '.credentials.json'), 'utf8');
      token = (JSON.parse(raw).claudeAiOauth || {}).accessToken || '';
    } catch {}
    if (!token) return res(null);
    const done = v => { usageCache = { t: Date.now(), v }; res(v); };
    const req = https.get({ hostname: 'api.anthropic.com', path: '/api/oauth/usage',
      headers: { Authorization: 'Bearer ' + token, 'anthropic-beta': 'oauth-2025-04-20' } }, r => {
      let d = ''; r.on('data', c => d += c);
      r.on('end', () => { try {
        const j = JSON.parse(d); if (r.statusCode !== 200) return done(null);
        done({ h5: Math.round(j.five_hour?.utilization ?? 0), week: Math.round(j.seven_day?.utilization ?? 0),
          reset: j.five_hour?.resets_at || null });
      } catch { done(null); } });
    });
    req.on('error', () => res(null)); req.setTimeout(4000, () => { req.destroy(); res(null); });
  });
}

/* ---------- temps réel : surveillance des fichiers ---------- */
const clients = new Set();
const timers = {};
function notify(domaine) {
  clearTimeout(timers[domaine]);
  timers[domaine] = setTimeout(() => { for (const c of clients) c.write(`data: ${JSON.stringify({ domaine })}\n\n`); }, 250);
}
function watch(dir, map) {
  try { fs.watch(dir, (ev, f) => { if (f && !/\.tmp-|^\./.test(f)) { const d = map(f); if (d) notify(d); } }); }
  catch (e) { console.error('⚠️  surveillance impossible :', dir, e.message); }
}
watch(store.DATA, f => f.endsWith('.json') ? f.replace(/\.json$/, '') : f === 'journal.jsonl' ? 'journal' : null);
watch(path.dirname(argent.CSV), f => f === 'Argent.csv' ? 'argent' : null);
try { fs.mkdirSync(require('./lib/banque').DIR, { recursive: true }); } catch {}
watch(require('./lib/banque').DIR, f => /^banque-(soldes|operations)\.json$/.test(f) ? 'argent' : null);   // lecture bancaire déposée → onglet Argent à jour
if (fs.existsSync(memoire.MEM)) watch(memoire.MEM, f => f.endsWith('.md') ? 'memoire' : null);

/* ---------- API ---------- */
async function api(req, res, url) {
  const m = req.method, p = url.pathname, q = url.searchParams;
  let r;
  if (m === 'GET' && p === '/api/ping') return send(res, 200, { ok: true });   // l'écran « hors ligne » sonde ici
  if (m === 'GET' && p === '/api/version') return send(res, 200, { version: maj.empreinte() });
  if (m === 'GET' && p === '/api/config') return send(res, 200, config.publique());
  if (m === 'PUT' && p === '/api/config') { const c = config.regler(await body(req)); notify('config'); return send(res, 200, c); }
  if (m === 'GET' && p === '/api/argent') return send(res, 200, argent.list());
  if (m === 'POST' && p === '/api/argent') return send(res, 200, argent.add(await body(req)));
  if ((r = p.match(/^\/api\/argent\/(\d+)$/))) {
    const b = await body(req);
    if (m === 'PUT') return send(res, 200, argent.edit(+r[1], b.sig, b.entry || {}));
    if (m === 'DELETE') return send(res, 200, argent.remove(+r[1], b.sig));
  }
  if ((r = p.match(/^\/api\/doc\/([a-z]+)$/))) {
    if (m === 'GET') return send(res, 200, store.read(r[1]));
    if (m === 'PATCH' && r[1] !== 'propositions') return send(res, 200, store.patch(r[1], await body(req)));
  }
  if ((r = p.match(/^\/api\/doc\/([a-z]+)\/([a-z]+)$/)) && m === 'POST') return send(res, 200, store.add(r[1], r[2], await body(req)));
  if ((r = p.match(/^\/api\/doc\/([a-z]+)\/([a-z]+)\/([\w-]+)$/))) {
    if (m === 'PUT') return send(res, 200, store.update(r[1], r[2], r[3], await body(req)));
    if (m === 'DELETE') return send(res, 200, store.remove(r[1], r[2], r[3]));
  }
  if (m === 'GET' && p === '/api/agenda') return send(res, 200, await agenda.list(q.get('from'), q.get('to')));
  if (m === 'POST' && p === '/api/agenda') return send(res, 200, await agenda.create(await body(req)));
  if (m === 'GET' && p === '/api/memoire') return send(res, 200, memoire.list());
  if ((r = p.match(/^\/api\/memoire\/([\w.-]+\.md)$/))) {
    if (m === 'GET') return send(res, 200, memoire.read(r[1]));
    if (m === 'PUT') return send(res, 200, memoire.write(r[1], (await body(req)).content));
  }
  if (m === 'GET' && p === '/api/journal') return send(res, 200, store.readJournal(+(q.get('limit') || 100)));
  if (m === 'GET' && p === '/api/usage') return send(res, 200, await usage());
  if (m === 'GET' && p === '/api/depots') return send(res, 200, depots.status());
  if (m === 'POST' && p === '/api/depots/now') return send(res, 200, await depots.releve());
  if (m === 'GET' && p === '/api/notifs') return send(res, 200, notif.vue());   // Réglages › Notifications
  if (m === 'PUT' && p === '/api/notifs') { notif.ecrireConf(await body(req)); return send(res, 200, notif.vue()); }
  if (m === 'POST' && p === '/api/notifs/essai') return send(res, 200, await notif.essai((await body(req)).type));
  if (m === 'GET' && p === '/api/colis') return send(res, 200, colis.status());
  if (m === 'POST' && p === '/api/colis/now') return send(res, 200, await colis.releve());
  if (m === 'POST' && p === '/api/propositions') return send(res, 200, propositions.ajouter((await body(req)).propositions));
  if (m === 'POST' && (r = p.match(/^\/api\/propositions\/([\w-]+)\/(valider|refuser)$/))) return send(res, 200, propositions[r[2]](r[1]));
  if (m === 'POST' && p === '/api/note-iphone') return send(res, 200, await noteIphone.recevoir(await bodyNote(req), { login: tsLogin(req) }));
  if (m === 'POST' && p === '/api/note-iphone/essai') return send(res, 200, await noteIphone.recevoir((await body(req)).texte, { essai: true }));
  if (m === 'POST' && p === '/api/maison/reveil-pc') return send(res, 200, await maison.reveilPc());
  if (p === '/api/maison/reveil') {   // réveil programmé du PC (Réglages) + bouton « Allumer le PC maintenant »
    if (m === 'GET') return send(res, 200, await maison.etat());
    if (m === 'PUT') return send(res, 200, await maison.regler(await body(req)));
    if (m === 'POST') return send(res, 200, await maison.lancer({ source: 'atrium' }));
  }
  if (m === 'GET' && p === '/api/note-iphone') return send(res, 200, Object.assign(noteIphone.config(),
    { url: TS_HOSTS.length ? 'https://' + TS_HOSTS[0].replace(/:443$/, '') + '/api/note-iphone' : null }));
  /* onglet Claude : commandes à Claude Code sur le serveur (lib/claude-cmd.js) — même contrôle d'accès et d'Origin que le reste de /api */
  if (p.startsWith('/api/claude')) {
    if (!config.lire().claude.actif) return send(res, 403, { error: 'onglet Claude désactivé (Réglages › Général)' });
    if (m === 'GET' && p === '/api/claude') return send(res, 200, claudeCmd.etat());
    if (m === 'POST' && p === '/api/claude/run') return send(res, 200, claudeCmd.demarrer(await body(req)));
    if (m === 'POST' && p === '/api/claude/stop') return send(res, 200, claudeCmd.arreter());
    if (m === 'GET' && p === '/api/claude/flux') return claudeCmd.suivre(req, res, q.get('run'), +(req.headers['last-event-id'] ?? -1) + 1 || +(q.get('depuis') || 0));
    if (m === 'GET' && (r = p.match(/^\/api\/claude\/conv\/([0-9a-f-]{36})$/))) return send(res, 200, claudeCmd.conversation(r[1]));
  }
  if (p.startsWith('/api/atelier')) return atelierApi(req, res, m, p.slice(12), q);
  if (p.startsWith('/api/fichiers/')) return fichiers(req, res, m, p.slice(14), q);
  if (m === 'POST' && p === '/api/serveur/now') return send(res, 200, { mesure: await serveur.releve() });
  /* gardien des services (gardien/index.js) et coffre des mots de passe : aucune route ne renvoie de valeur secrète */
  if (m === 'POST' && (r = p.match(/^\/api\/gardien\/(verifier|reparer|reconnecter|reponse)$/))) return send(res, 200, await gardien.commande(r[1], await body(req)));
  if ((r = p.match(/^\/api\/secrets\/([a-z0-9][a-z0-9._-]{1,63})$/))) {
    if (m === 'PUT') return send(res, 200, await gardien.enregistrer(r[1], (await body(req)).valeur));
    if (m === 'DELETE') return send(res, 200, gardien.effacer(r[1]));
  }
  if (m === 'GET' && p === '/api/live') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write('retry: 3000\n\n');
    clients.add(res);
    // signe de vie : un évènement nommé (et pas un commentaire) pour que l'interface puisse repérer un flux mort
    const ka = setInterval(() => res.write('event: ka\ndata: {}\n\n'), 25000);
    req.on('close', () => { clearInterval(ka); clients.delete(res); });
    return;
  }
  send(res, 404, { error: 'route inconnue' });
}

/* ---------- onglet Atelier : projets d'impression 3D, cf. lib/atelier.js ---------- */
async function atelierApi(req, res, m, r, q) {
  let x;
  if (r === '' || r === '/') {
    if (m === 'GET') return send(res, 200, atelier.liste());
    if (m === 'POST') return send(res, 200, atelier.creer(await body(req)));
  }
  if (r === '/imprimante' && m === 'PUT') return send(res, 200, atelier.reglerImprimante(await body(req)));
  if ((x = r.match(/^\/([a-z0-9]{6,20})$/))) {
    if (m === 'GET') return send(res, 200, atelier.lire(x[1]));
    if (m === 'PUT') return send(res, 200, atelier.modifier(x[1], await body(req)));
    if (m === 'DELETE') return send(res, 200, atelier.supprimer(x[1]));
  }
  if ((x = r.match(/^\/([a-z0-9]{6,20})\/fichiers$/)) && m === 'POST') return send(res, 200, await atelier.televerser(x[1], req, q.get('nom')));
  if ((x = r.match(/^\/([a-z0-9]{6,20})\/fichiers\/([a-z0-9]{6,20})$/)) && m === 'DELETE') return send(res, 200, atelier.retirerFichier(x[1], x[2]));
  if ((x = r.match(/^\/([a-z0-9]{6,20})\/brut$/)) && m === 'GET') return atelier.servir(res, x[1], q.get('f') || '', q.get('dl') === '1');
  if ((x = r.match(/^\/([a-z0-9]{6,20})\/cad$/)) && m === 'POST') return send(res, 200, await atelier.regenerer(x[1], (await body(req)).script));
  send(res, 404, { error: 'route inconnue' });
}

/* ---------- onglet Fichiers : un dossier du serveur en coffre Obsidian, cf. lib/coffre.js ---------- */
async function fichiers(req, res, m, r, q) {
  const p = q.get('p') || '';
  if (m === 'GET') {
    if (r === 'liste') return send(res, 200, coffre.lister(p));
    if (r === 'note') return send(res, 200, coffre.lireNote(p));
    if (r === 'etat') return send(res, 200, coffre.etat(p));
    if (r === 'texte') return send(res, 200, coffre.lireTexte(p));
    if (r === 'index') return send(res, 200, coffre.vueIndex());
    if (r === 'retroliens') return send(res, 200, coffre.retroliens(p));
    if (r === 'corbeille') return send(res, 200, coffre.corbeille());
    if (r === 'resoudre') return send(res, 200, { p: coffre.resoudre(q.get('l'), q.get('depuis') || '') });
    if (r === 'brut') return coffre.brut(req, res, p, q.get('dl') === '1');
  }
  if (m === 'PUT' && r === 'note') return send(res, 200, coffre.ecrireNote(await body(req)));
  if (m === 'POST') {
    const f = { note: coffre.creerNote, dossier: coffre.creerDossier, renommer: coffre.renommer, corbeille: coffre.mettreCorbeille, restaurer: coffre.restaurer }[r];
    if (f) return send(res, 200, f(await body(req)));
  }
  send(res, 404, { error: 'route inconnue' });
}

/* ---------- accès local ----------
   Sur la machine elle-même, le navigateur est refusé par défaut : n'importe quel programme local pourrait sinon lire les données.
   L'accès normal passe par Tailscale (ci-dessous). BB_OPEN_WEB=1 ouvre http://127.0.0.1:PORT (essai, ou machine à soi seul).
   Une appli enveloppe peut aussi s'identifier avec le jeton .app-token (48 caractères) dans son User-Agent : « AtriumApp/<jeton> ». */
const TOKEN_FILE = path.join(__dirname, '.app-token');
let APP_TOKEN = '';
try { APP_TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch {}
if (!/^[0-9a-f]{48}$/.test(APP_TOKEN)) { APP_TOKEN = require('crypto').randomBytes(24).toString('hex'); fs.writeFileSync(TOKEN_FILE, APP_TOKEN + '\n', { mode: 0o600 }); }
const OPEN_WEB = process.env.BB_OPEN_WEB === '1';
const withToken = req => (req.headers['user-agent'] || '').includes('AtriumApp/' + APP_TOKEN);
const fromApp = req => OPEN_WEB || withToken(req);

/* ---------- accès par Tailscale ----------
   `tailscale serve` (tailscaled, root) relaie https://<machine>.<tailnet>.ts.net vers http://127.0.0.1:PORT en gardant le Host
   et en ajoutant l'identité de l'appareil connecté (Tailscale-User-Login ; il efface celle qu'un client aurait mise).
   L'en-tête ne compte que si : Host est un nom de BB_HOSTS, la connexion vient de 127.0.0.1, et (Linux) le socket
   d'en face appartient à l'uid du proxy (root) — un autre programme local ne peut donc pas se faire passer pour lui. */
const peerUids = new WeakMap();
function peerUid(sock) {
  if (peerUids.has(sock)) return peerUids.get(sock);
  let uid = null;
  try {
    const hex = n => n.toString(16).toUpperCase().padStart(4, '0');
    const lui = '0100007F:' + hex(sock.remotePort), moi = '0100007F:' + hex(sock.localPort);
    for (const l of fs.readFileSync('/proc/net/tcp', 'utf8').split('\n')) {
      const f = l.trim().split(/\s+/);
      if (f[1] === lui && f[2] === moi) { uid = f[7]; break; }
    }
  } catch {}
  peerUids.set(sock, uid);
  return uid;
}
function tsLogin(req) {
  const login = String(req.headers['tailscale-user-login'] || '').trim().toLowerCase();
  if (!login || req.socket.remoteAddress !== '127.0.0.1') return null;
  if (TS_PEER_UID !== 'any' && peerUid(req.socket) !== TS_PEER_UID) return null;
  if (TS_USERS.length && !TS_USERS.includes(login)) return null;
  return login;
}
let refusLog = 0;

const server = http.createServer(async (req, res) => {
  const host = String(req.headers.host || '').toLowerCase();
  const viaTs = TS_HOSTS.includes(host);
  if (!viaTs && !HOSTS.includes(host)) { res.writeHead(421); return res.end(); }
  if (viaTs ? !(tsLogin(req) || withToken(req)) : !fromApp(req)) {
    if (viaTs && Date.now() - refusLog > 60000) { refusLog = Date.now(); console.warn('⛔ accès Tailscale refusé :', req.headers['tailscale-user-login'] || '(sans identité)', req.method, req.url); }
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    return res.end(viaTs ? 'Accès refusé : ouvre Atrium depuis un appareil connecté au réseau Tailscale avec un compte autorisé.\n'
      : 'Accès local fermé : ouvre Atrium par son adresse Tailscale, ou démarre-le avec BB_OPEN_WEB=1 (voir INSTALLATION.md).\n');
  }
  const url = new URL(req.url, 'http://' + host);
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res, viaTs);
  if (req.method === 'POST' && (url.pathname === '/api/note-iphone' || url.pathname === '/api/maison/reveil-pc')) {
    // même règle pour le Raccourci « Arrivée maison » (réveil du PC) : en-tête secret X-Atrium-Note obligatoire
    /* Seule exception au contrôle d'Origin : le Raccourci iOS n'envoie pas d'Origin. En plus de l'accès vérifié plus haut
       (identité Tailscale ou jeton de l'appli), il faut l'en-tête secret X-Atrium-Note (~/.config/atrium/note.token, 600).
       Un site web ouvert sur l'iPhone ne peut ni le connaître ni l'envoyer (en-tête personnalisé = pré-vol CORS, jamais accepté
       ici) ; et si une Origin est présente, elle doit être exactement celle d'Atrium. */
    const o = req.headers.origin;
    if (!noteIphone.jetonOk(req.headers['x-atrium-note'])) return send(res, 403, { ok: false, error: 'en-tête X-Atrium-Note manquant ou faux' });
    if (o && o !== (viaTs ? 'https://' + host.replace(/:443$/, '') : 'http://' + host)) return send(res, 403, { ok: false, error: 'origine refusée' });
    if (!/application\/json|text\/plain/.test(req.headers['content-type'] || '')) return send(res, 415, { ok: false, error: 'JSON ou texte attendu' });
  } else if (req.method !== 'GET') {
    // via Tailscale : l'origine doit être exactement la page HTTPS de ce même nom (anti-CSRF)
    if (viaTs ? req.headers.origin !== 'https://' + host.replace(/:443$/, '') : !ORIGINS.includes(req.headers.origin)) return send(res, 403, { error: 'origine refusée' });
    // seule exception au JSON : l'envoi d'un modèle 3D dans l'Atelier (corps binaire brut)
    const envoiModele = req.method === 'POST' && /^\/api\/atelier\/[a-z0-9]{6,20}\/fichiers$/.test(url.pathname) && /application\/octet-stream/.test(req.headers['content-type'] || '');
    if (!envoiModele && !/application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON attendu' });
  }
  try { await api(req, res, url); }
  catch (e) { if (!res.headersSent) send(res, e.status || 500, Object.assign({ error: e.message }, e.extra)); console.error(e.status ? '' : e); }
});

depots.start();
serveur.start();
gardien.surveiller();
colis.start();
require('./lib/alertes').start();
notif.start();
maison.appliquer().catch(e => console.error('réveil du PC (minuterie) :', e.message));
server.listen(PORT, '127.0.0.1', () => {
  console.log('🖤 Atrium : http://127.0.0.1:' + PORT + '  (Ctrl+C pour arrêter)');
  if (TS_HOSTS.length) console.log('🔒 Tailscale : https://' + TS_HOSTS.filter(x => !x.endsWith(':443')).join(', https://')
    + ' — comptes : ' + (TS_USERS.join(', ') || 'tout le tailnet') + ' — uid du proxy : ' + TS_PEER_UID);
});
