/* Atrium — lecture/édition des fiches mémoire (~/.claude/projects/<dossier>/memory).
   Sauvegarde de la version précédente dans ~/Atrium/data/backups/memoire/ avant chaque écriture. */
const fs = require('fs'), path = require('path'), os = require('os');
const { DATA, writeAtomic, journal, httpError } = require('./store');

// Dossier projet Claude Code = chemin de ~/Atrium avec les / remplacés par des -
const MEM = process.env.BB_MEMOIRE || path.join(os.homedir(), '.claude/projects', path.join(os.homedir(), 'Atrium').replace(/\//g, '-'), 'memory');
const BACKUPS = path.join(DATA, 'backups', 'memoire');

function safe(name) {
  if (!/^[\w.-]+\.md$/.test(name)) throw httpError(400, 'nom de fiche invalide');
  const p = path.join(MEM, name);
  if (!fs.existsSync(p)) throw httpError(404, 'fiche introuvable');
  return p;
}

const front = (t, key) => ((t.match(/^---\n([\s\S]*?)\n---/) || [])[1] || '')
  .split('\n').map(l => l.match(new RegExp('^' + key + ':\\s*(.*)$'))).filter(Boolean).map(m => m[1].replace(/^["']|["']$/g, ''))[0] || '';

module.exports = {
  MEM,
  list() {
    if (!fs.existsSync(MEM)) return [];
    return fs.readdirSync(MEM).filter(f => f.endsWith('.md')).map(f => {
      const p = path.join(MEM, f), t = fs.readFileSync(p, 'utf8'), st = fs.statSync(p);
      return { file: f, name: front(t, 'name') || f.replace(/\.md$/, ''), description: front(t, 'description'), modified: st.mtime.toISOString(), size: st.size };
    }).sort((a, b) => a.file === 'MEMORY.md' ? -1 : b.file === 'MEMORY.md' ? 1 : a.name.localeCompare(b.name));
  },
  read: name => ({ file: name, content: fs.readFileSync(safe(name), 'utf8') }),
  write(name, content) {
    const p = safe(name);
    if (typeof content !== 'string' || !content.trim()) throw httpError(400, 'contenu vide refusé');
    fs.mkdirSync(BACKUPS, { recursive: true });
    const stamp = new Date().toISOString().replace(/[-:.]/g, '').replace('T', '-').slice(0, 19);
    fs.copyFileSync(p, path.join(BACKUPS, name.replace(/\.md$/, '') + '-' + stamp + '.md'));
    writeAtomic(p, content.endsWith('\n') ? content : content + '\n');
    journal('memoire', 'modif', name);
    return { ok: true };
  },
};
