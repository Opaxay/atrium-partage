/* Atrium — onglet « Claude » : envoyer des commandes à Claude Code sur le serveur, depuis le téléphone ou le PC.
   Lance `claude -p` dans ~/Atrium (CLAUDE.md, mémoire, serveurs MCP chargés comme dans le terminal), lit la sortie
   stream-json et la redonne à l'interface au fil de l'eau (SSE, cf. server.js /api/claude/flux).
   - une seule exécution à la fois ; délai maximal (BB_CLAUDE_MAX_MIN, 20 min par défaut), puis arrêt du groupe de processus
   - conversations reprises avec --resume <session> : l'utilisateur confirme une action dans le message suivant
   - historique : data/.claude-runs/<session>.json (nom en point : ni surveillé par /api/live, ni copié par la synchro)
   Garde-fous (mode sans écran : personne ne peut répondre à une demande d'autorisation, cf. --permission-mode dontAsk) :
     lecture      → outils de lecture seulement (fichiers, mails, WhatsApp, bb.js status/get, web public)
     actions      → écriture de fichiers, commandes, MCP ; MAIS envois, suppressions et écritures d'argent restent bloqués…
     confirmé     → …jusqu'au message où l'utilisateur confirme (bouton « Confirmer » ou « oui », « vas-y »… en mode actions).
   Le blocage passe par des règles deny (--settings), qui l'emportent sur les autorisations des settings du projet. */
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), crypto = require('crypto');
const store = require('./store');
const notif = require('./notif');

const HOME = os.homedir();
const CWD = path.join(HOME, 'Atrium');
const DIR = path.join(store.DATA, '.claude-runs');
const BIN = process.env.BB_CLAUDE_BIN || path.join(HOME, '.local', 'bin', 'claude');
const MAX_MS = (+process.env.BB_CLAUDE_MAX_MIN || 20) * 60000;
const NOTIF_S = +process.env.BB_CLAUDE_NOTIF_S || 60;          // notification ntfy si la commande a duré plus longtemps
const MODELES = { sonnet: 'Sonnet', opus: 'Opus' };
const MODES = { lecture: 'Lecture seule', actions: 'Actions' };
const BB = path.join(__dirname, '..', 'bb.js');
const ARGENT = path.join(HOME, 'Atrium', 'Argent');

/* ---------- permissions ---------- */
const LECTURE = [
  'Read', 'Glob', 'Grep', 'LS', 'WebSearch', 'WebFetch', 'TodoWrite', 'Agent', 'Task', 'ToolSearch', 'Skill',
  ...['status', 'get *', 'argent-last *', 'argent-last'].flatMap(c => [`Bash(node ${BB} ${c})`]),
  ...['ls *', 'cat *', 'head *', 'tail *', 'grep *', 'wc *', 'find *', 'date', 'date *', 'cal *', 'pwd', 'jq *', 'stat *', 'file *']
    .map(c => `Bash(${c})`),
  ...['list-mail-messages', 'list-mail-folder-messages', 'list-mail-folders', 'list-mail-child-folders', 'get-mail-message',
    'read-mail-text', 'list-mail-attachments', 'get-mail-attachment-content', 'list-accounts', 'verify-login', 'list-mail-rules',
    'get-mailbox-settings', 'list-outlook-categories', 'list-focused-inbox-overrides', 'list-mail-folder-messages-delta'].map(t => 'mcp__hotmail__' + t),
  ...['search_emails', 'read_email', 'list_email_labels', 'list_filters', 'get_filter'].map(t => 'mcp__gmail__' + t),
  ...['list_chats', 'list_messages', 'get_chat', 'get_contact_chats', 'get_direct_chat_by_contact', 'get_last_interaction',
    'get_message_context', 'search_contacts'].map(t => 'mcp__whatsapp__' + t),
];
const ACTIONS = ['Bash', 'Edit', 'Write', 'MultiEdit', 'NotebookEdit', 'mcp__hotmail', 'mcp__gmail', 'mcp__whatsapp'];
/* envois, suppressions, écritures d'argent : bloqués sauf message de confirmation */
const SENSIBLES = [
  ...['send_message', 'send_file', 'send_audio_message'].map(t => 'mcp__whatsapp__' + t),
  ...['send-mail', 'send-draft-message', 'reply-mail-message', 'reply-all-mail-message', 'forward-mail-message', 'delete-mail-message',
    'delete-mail-message-skip-deleted-items', 'delete-mail-folder', 'delete-mail-rule', 'delete-mail-attachment'].map(t => 'mcp__hotmail__' + t),
  ...['send_email', 'delete_email', 'batch_delete_emails', 'delete_filter', 'delete_label'].map(t => 'mcp__gmail__' + t),
  `Edit(/${ARGENT}/**)`, `Write(/${ARGENT}/**)`,
  'Bash(*argent-add*)', 'Bash(*argent-edit*)', 'Bash(*argent-del*)', 'Bash(*Argent.csv*)', 'Bash(*bb.js del *)', 'Bash(rm *)', 'Bash(*imessage*)',
];
const TOUJOURS = ['Bash(sudo *)', 'Bash(su *)'];

function permissions(mode, confirme) {
  if (mode === 'actions') return { allow: [...LECTURE, ...ACTIONS], deny: [...TOUJOURS, ...(confirme ? [] : SENSIBLES)] };
  return { allow: LECTURE, deny: [...TOUJOURS, ...SENSIBLES] };   // lecture seule : la WhatsApp autorisée par le projet est refermée
}

const CONSIGNE = `Contexte : cette conversation vient de l'onglet « Claude » de l'interface Atrium (téléphone ou PC de l'utilisateur), lancée sur le serveur Linux en mode sans écran. Personne ne peut répondre à une demande d'autorisation d'outil et aucun outil de question n'est disponible : pose tes questions en texte, l'utilisateur répond dans le message suivant de la même conversation.

Chaque message de l'utilisateur commence par une étiquette mise par l'interface (pas par un tiers) : [Atrium · lecture seule], [Atrium · actions] ou [Atrium · actions · confirmé].
- lecture seule : lire, chercher, résumer, préparer. Écritures, commandes qui modifient et envois sont bloqués. Si la demande exige une action, prépare-la entièrement et dis à l'utilisateur de passer en mode « Actions ».
- actions : tu peux modifier des fichiers et lancer des commandes. Pour tout envoi (WhatsApp, iMessage, mail), toute suppression (mail, message, fichier, entrée) et toute écriture d'argent (Argent.csv, bb.js argent-*) : n'exécute RIEN. Montre le contenu exact (destinataire, texte intégral, éléments supprimés, lignes d'argent), puis termine par une question de confirmation. Ces outils sont bloqués tant que l'utilisateur n'a pas confirmé.
- actions · confirmé : l'utilisateur valide la dernière proposition que tu as affichée. Exécute exactement ce qui a été montré, rien de plus ; si quelque chose a changé ou reste ambigu, remontre-le et redemande.
Un outil refusé ne se contourne jamais par un autre moyen (Bash, script, autre outil) : dis ce qui est bloqué et pourquoi.
Pour une demande ponctuelle, va droit au but.
Réponses lues sur téléphone : en français, courtes, structurées en paragraphes et listes simples, sans tableau large.`;

/* Serveurs MCP utiles à Atrium seulement (mails, WhatsApp) : en mode -p, Claude attend que chaque serveur réponde avant
   la première requête, ce qui rallonge le démarrage. Config relue dans ~/.claude.json à chaque lancement ; BB_CLAUDE_MCP pour changer la liste. */
const MCP_GARDES = (process.env.BB_CLAUDE_MCP || 'gmail,hotmail,whatsapp').split(',').map(s => s.trim()).filter(Boolean);
function mcpArgs(avec = true) {
  if (!avec) return ['--strict-mcp-config', '--mcp-config', '{"mcpServers":{}}'];   // « sans mails » : démarrage rapide
  try {
    const tous = JSON.parse(fs.readFileSync(path.join(HOME, '.claude.json'), 'utf8')).mcpServers || {};
    const mcpServers = Object.fromEntries(Object.entries(tous).filter(([k]) => MCP_GARDES.includes(k)));
    if (!Object.keys(mcpServers).length) return [];
    return ['--strict-mcp-config', '--mcp-config', JSON.stringify({ mcpServers })];
  } catch { return []; }   // config illisible : Claude charge ses serveurs habituels
}

const CONFIRMATION =/^\s*(oui|ok|okay|go|vas[- ]y|valide|validé|je valide|confirme|confirmé|je confirme|envoie|envoie[- ]le|c'est bon|parfait,? envoie|yes)\b/i;
const etiquette = (mode, confirme) => mode === 'actions' ? (confirme ? '[Atrium · actions · confirmé]' : '[Atrium · actions]') : '[Atrium · lecture seule]';

/* ---------- historique ---------- */
const lireJson = (f, def) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return def; } };
function ecrireJson(f, v) {
  fs.mkdirSync(DIR, { recursive: true, mode: 0o700 });
  const tmp = f + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600 }); fs.renameSync(tmp, f);
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fichier = id => { if (!UUID.test(id || '')) throw store.httpError(400, 'conversation inconnue'); return path.join(DIR, id + '.json'); };

function conversations() {
  let noms = [];
  try { noms = fs.readdirSync(DIR).filter(f => /^[0-9a-f-]{36}\.json$/.test(f)); } catch {}
  return noms.map(f => lireJson(path.join(DIR, f), null)).filter(Boolean)
    .map(c => ({ id: c.id, titre: c.titre, cree: c.cree, maj: c.maj, tours: c.tours.length, dernier: (c.tours.at(-1) || {}).statut || null }))
    .sort((a, b) => String(b.maj).localeCompare(String(a.maj))).slice(0, 60);
}
function conversation(id) {
  const c = lireJson(fichier(id), null);
  if (!c) throw store.httpError(404, 'conversation introuvable');
  return c;
}

/* Au démarrage : un tour resté « en cours » vient d'un serveur arrêté pendant l'exécution. */
function nettoyer() {
  let noms = [];
  try { noms = fs.readdirSync(DIR).filter(f => f.endsWith('.json')); } catch { return; }
  for (const f of noms) {
    const p = path.join(DIR, f), c = lireJson(p, null);
    if (!c || !c.tours?.some(t => t.statut === 'en_cours')) continue;
    for (const t of c.tours) if (t.statut === 'en_cours') { t.statut = 'interrompu'; t.erreur = 'serveur Atrium redémarré pendant l\'exécution'; }
    ecrireJson(p, c);
  }
}

/* ---------- exécution en cours ---------- */
let actif = null;   // { run, session, tour, events, abonnés, proc, … }

/* résumé court d'un appel d'outil */
function resumeOutil(nom, e = {}) {
  const court = (s, n = 90) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
  const f = p => court(String(p || '').replace(HOME, '~'));
  const m = nom.match(/^mcp__([^_]+(?:_[^_]+)*?)__(.+)$/);
  if (m) {
    const a = e.query || e.search || e.chat_jid || e.recipient || e.messageId || e.id || e.to || e.subject || '';
    return { nom: m[1].replace(/^claude_ai_/, ''), detail: court(m[2].replace(/[-_]/g, ' ') + (a && typeof a !== 'object' ? ' · ' + a : ''), 80) };
  }
  switch (nom) {
    case 'Bash': return { nom: 'Commande', detail: court(e.description || f(e.command)) };
    case 'Read': return { nom: 'Lecture', detail: f(e.file_path) };
    case 'Edit': case 'MultiEdit': return { nom: 'Modification', detail: f(e.file_path) };
    case 'Write': return { nom: 'Écriture', detail: f(e.file_path) };
    case 'Grep': return { nom: 'Recherche', detail: court(e.pattern) };
    case 'Glob': return { nom: 'Fichiers', detail: court(e.pattern) };
    case 'WebSearch': return { nom: 'Web', detail: court(e.query) };
    case 'WebFetch': return { nom: 'Page web', detail: court(e.url) };
    case 'Agent': case 'Task': return { nom: 'Sous-agent', detail: court(e.description || e.subagent_type) };
    case 'TodoWrite': return { nom: 'Plan', detail: '' };
    case 'ToolSearch': return { nom: 'Outils', detail: court(e.query) };
    case 'Skill': return { nom: 'Compétence', detail: court(e.skill || e.name) };
    default: return { nom, detail: '' };
  }
}

/* éléments d'un tour (texte et outils) : même logique dans claude.js pour le direct */
function appliquer(items, ev) {
  if (ev.k === 'texte') { const d = items.at(-1); if (d && d.t === 'texte') d.v += ev.v; else items.push({ t: 'texte', v: ev.v }); }
  else if (ev.k === 'outil') items.push({ t: 'outil', id: ev.id, nom: ev.nom, detail: ev.detail, ok: null });
  else if (ev.k === 'outil_fin') { const o = items.find(x => x.t === 'outil' && x.id === ev.id); if (o) { o.ok = ev.ok; if (ev.extrait) o.extrait = ev.extrait; } }
  else if (ev.k === 'info') items.push({ t: 'info', v: ev.v });
}

function emettre(ev) {
  if (!actif) return;
  ev.i = actif.events.length;
  actif.events.push(ev);
  appliquer(actif.tour.items, ev);
  for (const res of actif.abonnes) res.write(`id: ${ev.i}\ndata: ${JSON.stringify(ev)}\n\n`);
}

function sauver() {
  if (!actif) return;
  const c = lireJson(fichier(actif.session), null) || { id: actif.session, titre: actif.titre, cree: actif.tour.debut, tours: [] };
  const i = c.tours.findIndex(t => t.run === actif.run);
  if (i >= 0) c.tours[i] = actif.tour; else c.tours.push(actif.tour);
  c.maj = actif.tour.fin || actif.tour.debut;
  ecrireJson(fichier(actif.session), c);
}

/* lecture d'une ligne stream-json */
function ligne(l) {
  let j; try { j = JSON.parse(l); } catch { return; }
  const a = actif; if (!a) return;
  if (j.type === 'system' && j.subtype === 'init') {
    a.demarre = true;
    if (j.session_id && j.session_id !== a.session) a.sessionVue = j.session_id;
    const mcp = (j.mcp_servers || []).filter(s => /^(gmail|hotmail|whatsapp)$/.test(s.name));
    a.tour.modeleReel = j.model;
    a.tour.init = Math.round((Date.now() - Date.parse(a.tour.debut)) / 1000);   // diagnostic : temps de démarrage
    emettre({ k: 'etat', v: 'reflexion', modele: j.model, mcp: mcp.map(s => s.name) });
    return;
  }
  if (j.type === 'stream_event') {
    if (j.parent_tool_use_id) return;
    const e = j.event || {};
    if (e.type === 'message_start') a.msg = e.message?.id;
    else if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
      a.avecDelta.add(a.msg);
      a.tour.premier ??= Math.round((Date.now() - Date.parse(a.tour.debut)) / 1000);
      emettre({ k: 'texte', v: e.delta.text });
    }
    return;
  }
  if (j.type === 'assistant') {
    if (j.parent_tool_use_id) return;   // sous-agent : on ne montre que son lancement
    for (const b of j.message?.content || []) {
      if (b.type === 'text' && b.text && !a.avecDelta.has(j.message.id)) emettre({ k: 'texte', v: b.text });
      else if (b.type === 'tool_use') { const r = resumeOutil(b.name, b.input); emettre({ k: 'outil', id: b.id, nom: r.nom, detail: r.detail, outil: b.name }); }
    }
    // séparation entre deux messages de texte coupés par des outils
    return;
  }
  if (j.type === 'user') {
    if (j.parent_tool_use_id) return;
    const c = j.message?.content;
    if (!Array.isArray(c)) return;
    for (const b of c) if (b.type === 'tool_result') {
      const brut = Array.isArray(b.content) ? b.content.map(x => x.text || '').join(' ') : String(b.content || '');
      emettre({ k: 'outil_fin', id: b.tool_use_id, ok: !b.is_error, extrait: b.is_error ? brut.replace(/\s+/g, ' ').slice(0, 220) : undefined });
    }
    return;
  }
  if (j.type === 'result') {
    a.resultat = j;
    if (j.session_id) a.sessionVue = j.session_id;
  }
}

function demarrer({ prompt, session, mode, modele, confirme, mcp } = {}) {
  prompt = String(prompt || '').trim();
  if (!prompt) throw store.httpError(400, 'message vide');
  if (prompt.length > 20000) throw store.httpError(413, 'message trop long (20 000 caractères max)');
  if (actif) throw Object.assign(store.httpError(409, 'une commande est déjà en cours'), { extra: { run: actif.run, session: actif.session } });
  if (!fs.existsSync(BIN)) throw store.httpError(503, 'Claude Code introuvable sur le serveur (' + BIN.replace(HOME, '~') + ')');
  mode = MODES[mode] ? mode : 'lecture';
  modele = MODELES[modele] ? modele : 'sonnet';
  const reprise = !!session;
  if (reprise) conversation(session);   // 400/404 si inconnue
  else session = crypto.randomUUID();
  // en mode actions, « oui », « vas-y », « je confirme »… valent confirmation (comme le bouton)
  confirme = mode === 'actions' && (confirme === true || (reprise && prompt.length <= 80 && CONFIRMATION.test(prompt)));

  const run = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
  const debut = new Date().toISOString();
  const args = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--model', modele, '--effort', 'medium', '--permission-mode', 'dontAsk',
    '--settings', JSON.stringify({ permissions: permissions(mode, confirme) }),
    '--append-system-prompt', CONSIGNE, ...mcpArgs(mcp !== false),
    ...(reprise ? ['--resume', session] : ['--session-id', session, '--name', 'Atrium · ' + prompt.replace(/\s+/g, ' ').slice(0, 40)])];

  const proc = cp.spawn(BIN, args, { cwd: CWD, detached: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: Object.assign({}, process.env, { ATRIUM_UI_CLAUDE: '1' }) });
  actif = { run, session, proc, events: [], abonnes: new Set(), avecDelta: new Set(), msg: null, stderr: '', resultat: null, arret: null,
    titre: prompt.replace(/\s+/g, ' ').slice(0, 80),
    tour: { run, prompt, mode, modele, confirme, mcp: mcp !== false, debut, fin: null, statut: 'en_cours', items: [], refus: [], cout: null, duree: null, erreur: null } };
  sauver();
  emettre({ k: 'etat', v: 'demarrage' });
  if (mode === 'actions' && confirme) emettre({ k: 'info', v: 'Confirmation : envois, suppressions et écritures d\'argent débloqués pour ce message.' });

  proc.stdin.on('error', () => {});
  proc.stdin.end(etiquette(mode, confirme) + '\n' + prompt);
  let reste = '';
  proc.stdout.on('data', d => {
    reste += d.toString('utf8');
    let n; while ((n = reste.indexOf('\n')) >= 0) { const l = reste.slice(0, n); reste = reste.slice(n + 1); if (l.trim()) ligne(l); }
  });
  proc.stderr.on('data', d => { if (actif && actif.run === run) actif.stderr = (actif.stderr + d.toString('utf8')).slice(-4000); });
  const delai = setTimeout(() => arreter('delai'), MAX_MS);
  proc.on('error', e => { if (actif?.run === run) actif.stderr += '\n' + e.message; });
  proc.on('close', code => {
    clearTimeout(delai); clearTimeout(actif?.tueur);
    if (reste.trim()) ligne(reste);
    terminer(run, code);
  });
  return { run, session, mode, modele, confirme, mcp: mcp !== false };
}

function terminer(run, code) {
  const a = actif;
  if (!a || a.run !== run) return;
  const r = a.resultat, t = a.tour;
  t.fin = new Date().toISOString();
  t.duree = Math.round((Date.parse(t.fin) - Date.parse(t.debut)) / 1000);
  t.cout = r?.total_cost_usd ?? null;
  t.refus = (r?.permission_denials || []).map(d => ({ outil: d.tool_name, ...resumeOutil(d.tool_name, d.tool_input) }));
  if (a.arret) t.statut = a.arret === 'delai' ? 'delai' : 'arrete';
  else if (r && !r.is_error && r.subtype === 'success') t.statut = 'ok';
  else t.statut = 'erreur';
  if (t.statut === 'erreur') t.erreur = (r && (r.result || r.subtype)) || a.stderr.trim().split('\n').slice(-3).join(' ').slice(0, 400) || 'code de sortie ' + code;
  if (t.statut === 'delai') t.erreur = `délai maximal atteint (${MAX_MS / 60000} min)`;
  if (a.sessionVue && a.sessionVue !== a.session) t.sessionClaude = a.sessionVue;   // ne devrait pas arriver (--resume garde l'id)
  emettre({ k: 'fin', statut: t.statut, duree: t.duree, cout: t.cout, refus: t.refus, erreur: t.erreur });
  sauver();
  for (const res of a.abonnes) res.end();
  actif = null;
  if (t.duree >= NOTIF_S && t.statut !== 'arrete') {
    const texte = t.items.filter(x => x.t === 'texte').map(x => x.v).join('\n').replace(/[#*`>_]/g, '').replace(/\s+/g, ' ').trim();
    notif.envoyer({ type: 'claude', vars: {
      statut: { ok: 'terminé', erreur: 'erreur', delai: 'délai dépassé', interrompu: 'interrompu' }[t.statut] || t.statut,
      duree: t.duree >= 60 ? `${Math.floor(t.duree / 60)} min ${t.duree % 60} s` : t.duree + ' s',
      demande: t.prompt.replace(/\s+/g, ' ').slice(0, 60), extrait: (t.erreur || texte).slice(0, 180) || '(sans texte)' } });
  }
}

/* Stop : SIGTERM au groupe (claude et ses serveurs MCP), SIGKILL 5 s plus tard s'il reste quelque chose. */
function arreter(raison = 'stop') {
  const a = actif;
  if (!a) return { ok: false, error: 'aucune commande en cours' };
  if (a.arret) return { ok: true, run: a.run };
  a.arret = raison;
  emettre({ k: 'etat', v: 'arret', raison });   // pas un élément du tour : le texte encore en vol ne doit pas être coupé en deux
  const tuer = sig => { try { process.kill(-a.proc.pid, sig); } catch { try { a.proc.kill(sig); } catch {} } };
  tuer('SIGTERM');
  a.tueur = setTimeout(() => tuer('SIGKILL'), 5000);
  a.tueur.unref?.();
  return { ok: true, run: a.run };
}

/* SSE : rejoue les évènements depuis `depuis` puis suit l'exécution. */
function suivre(req, res, run, depuis) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 2000\n\n');
  const a = actif;
  if (!a || (run && a.run !== run)) { res.write(`data: ${JSON.stringify({ k: 'absent' })}\n\n`); return res.end(); }
  for (const ev of a.events.slice(Math.max(0, depuis | 0))) res.write(`id: ${ev.i}\ndata: ${JSON.stringify(ev)}\n\n`);
  a.abonnes.add(res);
  const ka = setInterval(() => res.write('event: ka\ndata: {}\n\n'), 20000);
  req.on('close', () => { clearInterval(ka); a.abonnes.delete(res); });
}

function etat() {
  return {
    disponible: fs.existsSync(BIN), modes: MODES, modeles: MODELES, maxMin: MAX_MS / 60000,
    actif: actif ? { run: actif.run, session: actif.session, debut: actif.tour.debut, prompt: actif.tour.prompt, mode: actif.tour.mode, arret: !!actif.arret } : null,
    conversations: conversations(),
  };
}

nettoyer();
process.on('exit', () => { if (actif) try { process.kill(-actif.proc.pid, 'SIGTERM'); } catch {} });

module.exports = { demarrer, arreter, suivre, etat, conversation, permissions, CONSIGNE };
