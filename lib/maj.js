/* Atrium — version de l'interface.
   Version de l'interface : empreinte du contenu de public/, calculée par le serveur et injectée dans sw.js au moment
      où il est servi (const CACHE = 'atrium-<empreinte>'). Toute modification d'un fichier de public/ change la version :
      les pages ouvertes (Mac, PC, iPhone) la voient au prochain contrôle et se rechargent au premier moment calme
      (public/js/app.js › surveillerVersion). Plus de numéro à augmenter à la main.
*/
const fs = require('fs'), path = require('path'), crypto = require('crypto');

const PUB = path.join(__dirname, '..', 'public');

/* ---------- empreinte de public/ ---------- */
const parFichier = new Map();   // chemin → { mtimeMs, size, h } : seul un fichier modifié est relu
let derniere = { t: 0, v: null };

function lister(dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith('.') || /\.(bak|orig)\b|~$/.test(e.name)) continue;   // sauvegardes : sans effet sur l'interface
    const p = path.join(dir, e.name);
    if (e.isDirectory()) lister(p, acc); else if (e.isFile()) acc.push(p);
  }
  return acc;
}

function empreinte() {
  if (derniere.v && Date.now() - derniere.t < 2000) return derniere.v;
  const h = crypto.createHash('sha256');
  const vus = new Set();
  for (const p of lister(PUB).sort()) {
    let st;
    try { st = fs.statSync(p); } catch { continue; }
    let c = parFichier.get(p);
    if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
      try { c = { mtimeMs: st.mtimeMs, size: st.size, h: crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') }; }
      catch { continue; }
      parFichier.set(p, c);
    }
    vus.add(p);
    h.update(path.relative(PUB, p) + '\0' + c.h + '\n');
  }
  for (const p of parFichier.keys()) if (!vus.has(p)) parFichier.delete(p);
  derniere = { t: Date.now(), v: h.digest('hex').slice(0, 12) };
  return derniere.v;
}

/* sw.js tel qu'il est servi : le nom du cache devient l'empreinte. */
function swServi(texte) {
  return texte.replace(/const CACHE = '[^']*';/, `const CACHE = 'atrium-${empreinte()}';`);
}

module.exports = { empreinte, swServi };
