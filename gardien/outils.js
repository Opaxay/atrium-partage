/* Gardien — outils partagés par les blocs : commandes avec délai, unités systemd --user, conteneurs docker, sondes HTTP,
   journaux, et « coller un secret quand le programme le demande ». Aucune exception ne sort de ces fonctions. */
const cp = require('child_process'), fs = require('fs'), path = require('path'), os = require('os');

const HOME = os.homedir();
const NODE = process.execPath;

/* exec(cmd, args, { timeout, cwd, entree }) → { code, out, err } — jamais d'exception */
function exec(cmd, args = [], { timeout = 15000, cwd, entree, env } = {}) {
  return new Promise(res => {
    let p;
    try { p = cp.spawn(cmd, args, { cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true }); }
    catch (e) { return res({ code: -1, out: '', err: e.message }); }
    let out = '', err = '', fini = false;
    const fin = code => { if (fini) return; fini = true; clearTimeout(t); res({ code, out: out.trim(), err: err.trim() }); };
    const t = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} err += `\n(délai de ${Math.round(timeout / 1000)} s dépassé)`; fin(-2); }, timeout);
    p.stdout.on('data', d => { if (out.length < 2e6) out += d; });
    p.stderr.on('data', d => { if (err.length < 2e6) err += d; });
    p.on('error', e => { err += e.message; fin(-1); });
    p.on('close', c => fin(c ?? -1));
    if (entree != null) p.stdin.end(entree); else p.stdin.end();
  });
}

const dateUnix = v => {
  v = String(v || '').trim();
  if (v.startsWith('@')) { const s = +v.slice(1); return s > 0 ? new Date(s * 1000).toISOString() : null; }
  const m = v.match(/(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/), d = m ? new Date(`${m[1]}T${m[2]}`) : null;
  return d && !isNaN(d) ? d.toISOString() : null;
};

/* unite(nom, { systeme }) → { existe, actif, etat, sous, resultat, depuis, finLe, declencheLe, relances } | null */
async function unite(nom, { systeme = false } = {}) {
  const r = await exec('systemctl', [...(systeme ? [] : ['--user']), 'show', '--timestamp=unix', '-p', 'LoadState', '-p', 'ActiveState', '-p', 'SubState', '-p', 'Result',
    '-p', 'ActiveEnterTimestamp', '-p', 'ExecMainExitTimestamp', '-p', 'LastTriggerUSec', '-p', 'NRestarts', '-p', 'ExecMainStatus', nom], { timeout: 6000 });
  if (!r.out) return null;
  const p = {}; for (const l of r.out.split('\n')) { const i = l.indexOf('='); if (i > 0) p[l.slice(0, i)] = l.slice(i + 1); }
  return { existe: p.LoadState === 'loaded', actif: p.ActiveState === 'active', etat: p.ActiveState || '', sous: p.SubState || '', resultat: p.Result || '',
    code: +p.ExecMainStatus || 0, depuis: p.ActiveState === 'active' ? dateUnix(p.ActiveEnterTimestamp) : null, finLe: dateUnix(p.ExecMainExitTimestamp),
    declencheLe: dateUnix(p.LastTriggerUSec), relances: +p.NRestarts || 0 };
}
const systemctl = (verbe, nom) => exec('systemctl', ['--user', verbe, nom], { timeout: 60000 });

/* conteneur(nom) → { existe, statut, actif, sante, depuis, relances, oom } */
async function conteneur(nom) {
  const d = await exec('docker', ['inspect', '-f', '{{.State.Status}}|{{.State.StartedAt}}|{{.RestartCount}}|{{if .State.Health}}{{.State.Health.Status}}{{end}}|{{.State.OOMKilled}}', nom], { timeout: 8000 });
  if (d.code !== 0 || !d.out) return { existe: false, erreur: d.err.split('\n')[0] };
  const [statut, debut, relances, sante, oom] = d.out.split('|');
  return { existe: true, statut, actif: statut === 'running', sante: sante || null, oom: oom === 'true', relances: +relances || 0,
    depuis: statut === 'running' && !debut.startsWith('0001') ? new Date(debut).toISOString() : null };
}
const docker = (verbe, nom) => exec('docker', [verbe, nom], { timeout: 120000 });

/* sonde(url) → code HTTP (0 = ne répond pas) ; une redirection compte comme une réponse */
async function sonde(url, ms = 5000) {
  try { const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(ms) }); return r.status; } catch { return 0; }
}

/* journal(unite, n) → dernières lignes du journal systemd --user (texte) ; depuis : '-30min' */
async function journal(nom, { n = 60, depuis } = {}) {
  const r = await exec('journalctl', ['--user', '-u', nom, '-n', String(n), '--no-pager', '-o', 'cat', ...(depuis ? ['--since', depuis] : [])], { timeout: 8000 });
  return r.out;
}
async function journalDocker(nom, n = 80) { const r = await exec('docker', ['logs', '--tail', String(n), nom], { timeout: 8000 }); return (r.out + '\n' + r.err).trim(); }

function finFichier(p, n = 32768) {
  try {
    const fd = fs.openSync(p, 'r');
    try { const t = fs.fstatSync(fd).size, b = Buffer.alloc(Math.min(n, t)); fs.readSync(fd, b, 0, b.length, t - b.length); return b.toString('utf8'); }
    finally { fs.closeSync(fd); }
  } catch { return null; }
}
const lireJson = p => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return null; } };
const age = iso => iso && !isNaN(Date.parse(iso)) ? Date.now() - Date.parse(iso) : Infinity;
const attendre = ms => new Promise(r => setTimeout(r, ms));

/* Retire d'un texte de journal ce qui ne doit pas sortir (adresses mail, numéros, jetons) avant de l'afficher ou de le donner à Claude. */
function nettoyer(t, max = 4000) {
  return String(t || '')
    .replace(/[^\s@<>()"']+@[^\s@<>()"']+/g, '<adresse>')
    .replace(/\+?\d[\d .-]{8,}\d/g, '<numéro>')
    .replace(/(token|password|passwd|secret|pin|code|authorization|bearer|cookie)(["'\s:=]+)[^\s"',;]+/gi, '$1$2<masqué>')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '<jeton>')
    .slice(-max);
}

/* ---------------------------------------------------------------------------------------------------------------
   avecSecrets(cmd, args, { reponses, ... }) : lance un programme et lui « tape » les secrets quand il les demande.
   reponses : [{ attendre: /PIN/i, secret: 'tr.pin' } | { attendre: /code/i, demander: async () => '1234' } | { attendre: /VALIDATION/, signaler: async () => {} }]
   Chaque réponse ne sert qu'une fois, quel que soit l'ordre des demandes. Le secret part sur l'entrée standard du programme : il n'apparaît
   ni dans la ligne de commande, ni dans les journaux du gardien (la sortie du programme est nettoyée avant d'être gardée).
   → { code, sortie (nettoyée), err } */
function avecSecrets(cmd, args, { reponses = [], timeout = 10 * 60000, cwd, env, surSortie } = {}) {
  const secrets = require('../lib/secrets');
  return new Promise(res => {
    let p;
    try { p = cp.spawn(cmd, args, { cwd, env: env || process.env, stdio: ['pipe', 'pipe', 'pipe'], detached: true }); }
    catch (e) { return res({ code: -1, sortie: '', err: e.message }); }
    const file = reponses.slice();
    let tampon = '', sortie = '', fini = false, occupe = false;
    const fin = code => { if (fini) return; fini = true; clearTimeout(t); res({ code, sortie: nettoyer(sortie), reste: file.length }); };
    const t = setTimeout(() => { try { process.kill(-p.pid, 'SIGKILL'); } catch {} sortie += '\n(délai dépassé)'; fin(-2); }, timeout);
    const examiner = async () => {
      if (occupe) return;
      const i = file.findIndex(x => x.attendre.test(tampon));   // la première demande reconnue, dans n'importe quel ordre
      if (i < 0) return;
      occupe = true;
      const r = file.splice(i, 1)[0];
      tampon = '';
      try {
        if (r.signaler) { await r.signaler(); occupe = false; return examiner(); }   // simple étape à signaler (ex. confirmer dans l'app), rien à taper
        const v = r.secret ? secrets.valeur(r.secret) : await r.demander();
        if (v == null) { sortie += `\n(gardien : ${r.secret ? 'secret « ' + r.secret + ' » absent du coffre' : 'pas de réponse'})`; try { process.kill(-p.pid, 'SIGTERM'); } catch {} }
        else p.stdin.write(v + '\n');
      } catch (e) { sortie += '\n(gardien : ' + e.message + ')'; try { process.kill(-p.pid, 'SIGTERM'); } catch {} }
      occupe = false;
      examiner();
    };
    const lire = d => { const s = String(d); tampon += s; sortie += s; if (sortie.length > 1e5) sortie = sortie.slice(-5e4); surSortie?.(nettoyer(s, 500)); examiner(); };
    p.stdout.on('data', lire);
    p.stderr.on('data', lire);
    p.on('error', e => { sortie += e.message; fin(-1); });
    p.on('close', c => fin(c ?? -1));
  });
}

module.exports = { HOME, NODE, exec, unite, systemctl, conteneur, docker, sonde, journal, journalDocker, finFichier, lireJson, age, attendre, nettoyer, avecSecrets, dateUnix };
