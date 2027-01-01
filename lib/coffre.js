/* Atrium — onglet Fichiers : un dossier du serveur (config « fichiers.racine », ~/Atrium/Fichiers par défaut) vu comme un coffre Obsidian.
   - Arborescence lue dossier par dossier (jamais de copie : les fichiers restent où ils sont, Samba les voit tels quels).
   - Notes .md en Markdown standard, liens [[Nom]] / [[Nom|alias]] / [[Nom#titre]] résolus comme Obsidian
     (nom de fichier unique dans le coffre, sinon chemin ; à égalité : même dossier, puis chemin le plus court).
   - Écriture seulement dans les dossiers « modifiables » (Documents par défaut) ; le reste en lecture seule.
   - Aucune métadonnée dans le coffre : le cache des liens vit dans ~/Atrium/data/coffre-cache.json,
     la liste de la corbeille dans ~/Atrium/data/coffre-corbeille.json.
   - Conflits : chaque enregistrement envoie l'empreinte (sha1) de la version lue ; si le fichier a changé sur le disque
     entre-temps (Obsidian…), refus 409, sauf « garder la mienne » (force) qui met d'abord la version du disque à la corbeille.
   - Suppression = déplacement dans <racine>/.corbeille-atrium/<horodatage>/<chemin> ; jamais de suppression définitive.
   Variables : BB_COFFRE (racine), BB_COFFRE_RW (dossiers de 1er niveau modifiables), BB_COFFRE_MASQUES
   (dossiers de 1er niveau cachés en plus de lost+found), BB_COFFRE_NOTES (dossier des nouvelles notes). */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DATA, writeAtomic, journal, httpError } = require('./store');

const liste = v => (v || '').split(',').map(s => s.trim()).filter(Boolean);
const CONF = require('./config').lire().fichiers;
const ROOT = path.resolve(process.env.BB_COFFRE || CONF.racine);
const RW = process.env.BB_COFFRE_RW ? liste(process.env.BB_COFFRE_RW) : CONF.modifiables;
const MASQUES = new Set(['lost+found', ...liste(process.env.BB_COFFRE_MASQUES)]);
const NOTES = process.env.BB_COFFRE_NOTES || CONF.notes;
const CORBEILLE = path.join(ROOT, '.corbeille-atrium');
const CACHE_F = path.join(DATA, 'coffre-cache.json');
const CORB_F = path.join(DATA, 'coffre-corbeille.json');
const GROUPE = 50;            // au-delà de 50 fichiers non-.md, les fichiers d'un dossier sont « groupés » (hors index de recherche, sauf zones modifiables)
const MAX_ENTREES = 60000;    // garde-fou du parcours complet
const MAX_TEXTE = 1.5e6;
const INTERDITS = /[<>:"\\|?*\x00-\x1f]/;   // caractères refusés par Windows (partage Samba)

try { fs.mkdirSync(path.join(ROOT, NOTES), { recursive: true }); } catch {}   // première utilisation
let REEL = null;
const reelRacine = () => REEL || (REEL = fs.realpathSync(ROOT));
const ext = n => { const i = n.lastIndexOf('.'); return i > 0 ? n.slice(i + 1).toLowerCase() : ''; };
const estMd = n => ext(n) === 'md';
const empreinte = t => crypto.createHash('sha1').update(t).digest('hex').slice(0, 20);
const nomSansMd = n => estMd(n) ? n.slice(0, -3) : n;
const coll = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

/* ---------- chemins : relatifs à la racine, strictement confinés ---------- */
function relatif(p, { racineOk = true } = {}) {
  if (typeof p !== 'string' || p.length > 1024 || p.includes('\0') || p.includes('\\')) throw httpError(400, 'chemin invalide');
  const segs = p.split('/').filter(s => s !== '');
  for (const s of segs) {
    if (s === '.' || s === '..' || s.startsWith('.')) throw httpError(400, 'chemin invalide');
    if (s.length > 255) throw httpError(400, 'nom trop long');
  }
  if (segs.length && MASQUES.has(segs[0])) throw httpError(403, 'dossier masqué');
  if (!segs.length && !racineOk) throw httpError(400, 'chemin vide');
  return segs.join('/');
}
const absolu = r => r ? path.join(ROOT, r) : ROOT;
/* Chemin réel (liens symboliques résolus) : doit rester sous la racine et hors des dossiers masqués. Renvoie le relatif réel. */
function reel(a) {
  let rp;
  try { rp = fs.realpathSync(a); } catch (e) { if (e.code === 'ENOENT') throw httpError(404, 'introuvable'); throw e; }
  const R = reelRacine();
  if (rp !== R && !rp.startsWith(R + path.sep)) throw httpError(403, 'hors du coffre');
  const r = path.relative(R, rp).split(path.sep).join('/');
  if (r && (MASQUES.has(r.split('/')[0]) || r.split('/').some(s => s.startsWith('.')))) throw httpError(403, 'hors du coffre');
  return r;
}
const estRW = r => RW.includes(r.split('/')[0]) && r.includes('/') || false;   // le dossier de 1er niveau lui-même n'est pas modifiable
const dansRW = r => RW.includes(r.split('/')[0]);
/* Existant, accessible : { r, a } */
function existant(p) {
  const r = relatif(p);
  const a = absolu(r);
  reel(a);
  return { r, a };
}
/* Existant et modifiable (dossier RW, vérifié aussi sur le chemin réel) */
function modifiable(p) {
  const { r, a } = existant(p);
  if (!estRW(r) || !estRW(reel(a))) throw httpError(403, 'lecture seule ici');
  return { r, a };
}
/* Nouveau chemin : le parent existe, est modifiable (ou est le dossier RW de 1er niveau), le nom est propre, rien n'existe à cet endroit. */
function nouveau(p) {
  const r = relatif(p, { racineOk: false });
  const segs = r.split('/');
  const nom = segs[segs.length - 1];
  if (segs.length < 2 || !dansRW(r)) throw httpError(403, 'lecture seule ici');
  if (INTERDITS.test(nom) || /[. ]$/.test(nom)) throw httpError(400, 'nom invalide (caractères interdits : < > : " \\ | ? *)');
  const parent = segs.slice(0, -1).join('/');
  let rp;
  try { rp = reel(absolu(parent)); } catch (e) { if (e.status === 404) throw httpError(404, 'dossier parent introuvable'); throw e; }
  if (!dansRW(rp)) throw httpError(403, 'lecture seule ici');
  const a = absolu(r);
  let existe = true;
  try { fs.lstatSync(a); } catch { existe = false; }
  if (existe) throw httpError(409, 'un élément porte déjà ce nom : ' + nom);
  return { r, a };
}

/* ---------- lecture d'un dossier (cache par mtime du dossier) ---------- */
const dirCache = new Map();
function lireDossier(a) {
  const st = fs.statSync(a);
  const c = dirCache.get(a);
  if (c && c.m === st.mtimeMs) return c.e;
  const e = [];
  for (const d of fs.readdirSync(a, { withFileTypes: true })) {
    if (d.name.startsWith('.') || d.isSymbolicLink()) continue;
    if (a === ROOT && MASQUES.has(d.name)) continue;
    if (d.isDirectory()) e.push({ nom: d.name, dir: true });
    else if (d.isFile()) e.push({ nom: d.name, dir: false });
  }
  e.sort((x, y) => (y.dir - x.dir) || coll.compare(x.nom, y.nom));
  dirCache.set(a, { m: st.mtimeMs, e });
  if (dirCache.size > 5000) dirCache.delete(dirCache.keys().next().value);
  return e;
}

function lister(p) {
  const { r, a } = existant(p || '');
  if (!fs.statSync(a).isDirectory()) throw httpError(400, 'pas un dossier');
  const entrees = lireDossier(a).map(e => {
    const rr = r ? r + '/' + e.nom : e.nom;
    let st = null;
    try { st = fs.statSync(path.join(a, e.nom)); } catch {}
    return { nom: e.nom, p: rr, dir: e.dir, ext: e.dir ? '' : ext(e.nom), taille: st && !e.dir ? st.size : null, mtime: st ? st.mtimeMs : null };
  });
  return { p: r, rw: r ? estRW(r) || (dansRW(r) && !r.includes('/')) : false, rwRacine: RW, entrees };
}

/* ---------- liens [[ ]] ---------- */
const RE_LIEN = /(!?)\[\[([^\[\]|#^\n]*)((?:#|\^)[^\[\]|\n]*)?(\|[^\[\]\n]*)?\]\]/g;
/* Liens d'un texte (hors blocs de code et code en ligne) : cibles brutes. */
function extraireLiens(t) {
  const out = [];
  let code = false;
  for (const ligne of t.split('\n')) {
    if (/^\s*(```|~~~)/.test(ligne)) { code = !code; continue; }
    if (code) continue;
    const l = ligne.replace(/`[^`]*`/g, m => ' '.repeat(m.length));
    for (const m of l.matchAll(RE_LIEN)) { const c = m[2].trim(); if (c) out.push(c); }
  }
  return out;
}

let cache = null, cacheSale = false, cacheT = null;
function chargerCache() {
  if (cache) return cache;
  try { cache = JSON.parse(fs.readFileSync(CACHE_F, 'utf8')); } catch { cache = {}; }
  if (!cache.liens) cache = { liens: {} };
  return cache;
}
function salirCache() {
  cacheSale = true;
  clearTimeout(cacheT);
  cacheT = setTimeout(() => { if (cacheSale) { cacheSale = false; try { writeAtomic(CACHE_F, JSON.stringify(cache)); } catch (e) { console.error('cache coffre :', e.message); } } }, 4000);
  cacheT.unref?.();
}
function liensDe(r, a, st) {
  const c = chargerCache().liens[r];
  if (c && c.m === st.mtimeMs && c.s === st.size) return c.l;
  let l = [];
  try { l = st.size < MAX_TEXTE ? extraireLiens(fs.readFileSync(a, 'utf8')) : []; } catch {}
  cache.liens[r] = { m: st.mtimeMs, s: st.size, l };
  salirCache();
  return l;
}

/* ---------- parcours complet (index, résolution) ---------- */
function parcourir() {
  const dossiers = [], fichiers = [];   // fichiers : { p, nom, dir (parent), md, grp (dossier groupé) }
  let n = 0;
  const visite = (r, groupeParent) => {
    let e;
    try { e = lireDossier(absolu(r)); } catch { return; }
    const nonMd = e.filter(x => !x.dir && !estMd(x.nom)).length;
    const racine = r.split('/')[0];
    const groupe = groupeParent || (r && !RW.includes(racine)) || nonMd > GROUPE;
    dossiers.push({ p: r, nom: r ? r.slice(r.lastIndexOf('/') + 1) : '', groupe: !!groupe, nb: nonMd });
    for (const x of e) {
      if (++n > MAX_ENTREES) return;
      const p = r ? r + '/' + x.nom : x.nom;
      if (x.dir) visite(p, groupeParent || (r && !RW.includes(racine)));
      else fichiers.push({ p, nom: x.nom, dir: r, md: estMd(x.nom), grp: !!groupe && !estMd(x.nom) });
    }
  };
  visite('', false);
  return { dossiers, fichiers };
}
let parcoursCache = { t: 0, v: null };
function index(frais) {
  if (!frais && parcoursCache.v && Date.now() - parcoursCache.t < 1500) return parcoursCache.v;
  const v = parcourir();
  v.parNom = new Map();   // clé : nom en minuscules (sans .md pour les notes)
  for (const f of v.fichiers) {
    const k = nomSansMd(f.nom).toLowerCase();
    if (!v.parNom.has(k)) v.parNom.set(k, []);
    v.parNom.get(k).push(f);
    if (f.md) {   // [[Note.md]] marche aussi
      const k2 = f.nom.toLowerCase();
      if (!v.parNom.has(k2)) v.parNom.set(k2, []);
      v.parNom.get(k2).push(f);
    }
  }
  parcoursCache = { t: Date.now(), v };
  return v;
}

/* Résolution d'une cible [[…]] depuis la note `depuis` (chemin relatif). Renvoie le chemin du fichier ou null. */
function resoudre(cible, depuis, idx = index()) {
  let c = String(cible || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!c) return null;
  const bas = c.slice(c.lastIndexOf('/') + 1).toLowerCase();
  let cands = idx.parNom.get(bas) || [];
  if (c.includes('/')) {
    const lc = c.toLowerCase();
    cands = cands.filter(f => { const sans = nomSansMd(f.p).toLowerCase(), plein = f.p.toLowerCase(); return sans === lc || plein === lc || sans.endsWith('/' + lc) || plein.endsWith('/' + lc); });
  }
  if (!cands.length) return null;
  if (cands.length === 1) return cands[0].p;
  const dirDe = depuis ? depuis.slice(0, Math.max(0, depuis.lastIndexOf('/'))) : '';
  const tri = [...cands].sort((x, y) => ((y.dir === dirDe) - (x.dir === dirDe)) || (y.md - x.md) || (x.p.split('/').length - y.p.split('/').length) || coll.compare(x.p, y.p));
  return tri[0].p;
}

/* Texte le plus court qui désigne `p` sans ambiguïté (nom seul si unique, sinon chemin sans .md). */
function cibleCourte(p, idx) {
  const nom = p.slice(p.lastIndexOf('/') + 1);
  const k = nomSansMd(nom).toLowerCase();
  const memes = (idx.parNom.get(k) || []).filter(f => f.p !== p);
  return memes.length ? nomSansMd(p) : nomSansMd(nom);
}

function carteLiens(t, depuis) {
  const idx = index(), out = {};
  for (const c of extraireLiens(t)) out[c] = resoudre(c, depuis, idx);
  return out;
}

/* ---------- notes ---------- */
function lireNote(p) {
  const { r, a } = existant(p);
  if (!estMd(r)) throw httpError(400, 'pas une note .md');
  const st = fs.statSync(a);
  if (st.size > MAX_TEXTE) throw httpError(413, 'note trop lourde pour l\'éditeur');
  const contenu = fs.readFileSync(a, 'utf8');
  return { p: r, contenu, hash: empreinte(contenu), mtime: st.mtimeMs, rw: estRW(r) && estRW(reel(a)), liens: carteLiens(contenu, r) };
}

function etat(p) {
  const { r, a } = existant(p);
  const st = fs.statSync(a);
  const o = { p: r, mtime: st.mtimeMs, taille: st.size, dir: st.isDirectory() };
  if (estMd(r) && st.isFile() && st.size < MAX_TEXTE) o.hash = empreinte(fs.readFileSync(a, 'utf8'));
  return o;
}

function ecrireNote({ p, contenu, hash, force }) {
  if (typeof contenu !== 'string') throw httpError(400, 'contenu manquant');
  const r = relatif(p, { racineOk: false });
  if (!estMd(r)) throw httpError(400, 'seules les notes .md s\'écrivent ici');
  const a = absolu(r);
  let existe = true;
  try { fs.lstatSync(a); } catch { existe = false; }
  if (existe) {
    modifiable(r);
    if (!fs.statSync(a).isFile()) throw httpError(400, 'pas un fichier');
    const actuel = fs.readFileSync(a, 'utf8');
    const h = empreinte(actuel);
    if (h !== hash && h !== empreinte(contenu)) {
      if (!force) { const e = httpError(409, 'Cette note a été modifiée ailleurs (Obsidian…) depuis que tu l\'as ouverte.'); e.extra = { conflit: true, hash: h }; throw e; }
      versCorbeille(a, r, 'conflit', true);   // la version du disque n'est pas perdue
    }
  } else {
    if (hash && !force) { const e = httpError(409, 'Cette note a été supprimée ou renommée ailleurs depuis que tu l\'as ouverte.'); e.extra = { conflit: true, hash: null }; throw e; }
    nouveau(r);
  }
  writeAtomic(a, contenu);
  parcoursCache.t = 0;
  const st = fs.statSync(a);
  return { p: r, hash: empreinte(contenu), mtime: st.mtimeMs, liens: carteLiens(contenu, r) };
}

function creerNote({ p, dossier, nom, contenu = '', unique }) {
  if (!p) {
    const d = relatif(dossier || NOTES, { racineOk: false });
    nom = String(nom || 'Sans titre').trim().replace(/\.md$/i, '');
    if (!nom || INTERDITS.test(nom) || nom.includes('/')) throw httpError(400, 'nom invalide (caractères interdits : < > : " \\ | ? * /)');
    if (d === NOTES) fs.mkdirSync(absolu(NOTES), { recursive: true });
    p = d + '/' + nom + '.md';
    if (unique) for (let i = 1; fs.existsSync(absolu(relatif(p))); i++) p = d + '/' + nom + ' ' + i + '.md';
  }
  const { r, a } = nouveau(p);
  if (!estMd(r)) throw httpError(400, 'une note finit par .md');
  if (typeof contenu !== 'string') contenu = '';
  fs.writeFileSync(a, contenu, { flag: 'wx' });
  parcoursCache.t = 0;
  journal('fichiers', 'note', r);
  return lireNote(r);
}

function lireTexte(p) {
  const { r, a } = existant(p);
  const st = fs.statSync(a);
  if (!st.isFile()) throw httpError(400, 'pas un fichier');
  const fd = fs.openSync(a, 'r');
  try {
    const n = Math.min(st.size, MAX_TEXTE);
    const b = Buffer.alloc(n);
    fs.readSync(fd, b, 0, n, 0);
    if (b.subarray(0, 8000).includes(0)) throw httpError(415, 'fichier binaire');
    return { p: r, texte: b.toString('utf8'), tronque: st.size > n, taille: st.size, mtime: st.mtimeMs };
  } finally { fs.closeSync(fd); }
}

/* ---------- index pour la recherche et l'écran d'accueil ---------- */
function vueIndex() {
  const idx = index(true);
  const notes = [], fichiers = [];
  for (const f of idx.fichiers) {
    if (f.md) {
      let m = 0;
      try { m = fs.statSync(absolu(f.p)).mtimeMs; } catch {}
      notes.push({ p: f.p, m });
    } else if (dansRW(f.p) || !f.grp) fichiers.push(f.p);   // les fichiers groupés restent cherchables (sauf Photos)
  }
  return { racineNotes: NOTES, rw: RW, notes, fichiers, dossiers: idx.dossiers.map(d => d.p).filter(Boolean) };
}

/* ---------- rétroliens ---------- */
function retroliens(p) {
  const { r, a } = existant(p);
  const dir = fs.statSync(a).isDirectory();
  const vise = x => dir ? x.startsWith(r + '/') : x === r;
  const idx = index(true), out = [];
  for (const f of idx.fichiers) {
    if (!f.md) continue;
    const fa = absolu(f.p);
    let st;
    try { st = fs.statSync(fa); } catch { continue; }
    const cibles = liensDe(f.p, fa, st).filter(c => vise(resoudre(c, f.p, idx) || ''));
    if (!cibles.length) continue;
    // extraits : lignes contenant un lien vers la cible
    let extraits = [];
    try {
      const t = fs.readFileSync(fa, 'utf8');
      extraits = t.split('\n').filter(l => [...l.matchAll(RE_LIEN)].some(m => vise(resoudre(m[2].trim(), f.p, idx) || ''))).slice(0, 3).map(l => l.trim().slice(0, 240));
    } catch {}
    out.push({ p: f.p, n: cibles.length, extraits, rw: estRW(f.p) });
  }
  return out.sort((x, y) => coll.compare(x.p, y.p));
}

/* ---------- opérations : dossier, renommer / déplacer (avec mise à jour des liens), corbeille ---------- */
function creerDossier({ p }) {
  const { r, a } = nouveau(p);
  fs.mkdirSync(a);
  parcoursCache.t = 0;
  journal('fichiers', 'dossier', r);
  return { p: r };
}

function renommer({ de, vers, liens }) {
  const src = modifiable(de);
  const dir = fs.statSync(src.a).isDirectory();
  const nomSrc = src.r.slice(src.r.lastIndexOf('/') + 1);
  const vr = relatif(vers, { racineOk: false });
  const nomDst = vr.slice(vr.lastIndexOf('/') + 1);
  if (!dir && ext(nomSrc) !== ext(nomDst)) throw httpError(400, 'l\'extension doit rester .' + (ext(nomSrc) || '(aucune)'));
  if (dir && (vr + '/').startsWith(src.r + '/')) throw httpError(400, 'impossible de déplacer un dossier dans lui-même');
  const casse = src.r.toLowerCase() === vr.toLowerCase() && src.r !== vr;
  const dst = casse ? { r: vr, a: absolu(vr) } : nouveau(vr);

  // avant : qui pointe vers quoi (avec l'ancien index)
  const avant = index(true);
  const aMaj = [];
  if (liens) {
    for (const f of avant.fichiers) {
      if (!f.md || !estRW(f.p)) continue;
      const fa = absolu(f.p);
      let st;
      try { st = fs.statSync(fa); } catch { continue; }
      const touche = liensDe(f.p, fa, st).some(c => { const x = resoudre(c, f.p, avant); return x && (dir ? x.startsWith(src.r + '/') : x === src.r); });
      if (touche) aMaj.push(f.p);
    }
  }
  const nouveauChemin = x => dir ? (x === src.r || x.startsWith(src.r + '/') ? vr + x.slice(src.r.length) : x) : (x === src.r ? vr : x);
  // résolution de chaque lien concerné, figée avant le déplacement
  const plans = [];
  for (const np of aMaj) {
    const t = fs.readFileSync(absolu(np), 'utf8');
    plans.push({ ancien: np, t, h: empreinte(t), cibles: new Map(extraireLiens(t).map(c => [c, resoudre(c, np, avant)])) });
  }

  fs.renameSync(src.a, dst.a);
  dirCache.clear();
  parcoursCache.t = 0;
  journal('fichiers', 'renommer', src.r + ' → ' + vr);

  let maj = 0;
  if (plans.length) {
    const apres = index(true);
    for (const pl of plans) {
      const ici = nouveauChemin(pl.ancien), ia = absolu(ici);
      let code = false;
      const t2 = pl.t.split('\n').map(ligne => {
        if (/^\s*(```|~~~)/.test(ligne)) { code = !code; return ligne; }
        if (code) return ligne;
        return ligne.replace(RE_LIEN, (tout, bang, cible, ancre, alias) => {
          const x = pl.cibles.get(cible.trim());
          if (!x || nouveauChemin(x) === x) return tout;
          const nc = cibleCourte(nouveauChemin(x), apres);
          return bang + '[[' + nc + (ancre || '') + (alias || '') + ']]';
        });
      }).join('\n');
      if (t2 === pl.t) continue;
      try {
        if (empreinte(fs.readFileSync(ia, 'utf8')) !== pl.h) continue;   // modifiée entre-temps : on n'y touche pas
        writeAtomic(ia, t2);
        maj++;
      } catch {}
    }
    parcoursCache.t = 0;
  }
  return { p: vr, notesMaj: maj };
}

function lireCorb() { try { return JSON.parse(fs.readFileSync(CORB_F, 'utf8')); } catch { return { items: [] }; } }
function versCorbeille(a, r, motif, copie) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-') + '-' + crypto.randomBytes(2).toString('hex');
  const dest = path.join(CORBEILLE, stamp, r);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  if (copie) fs.copyFileSync(a, dest); else fs.renameSync(a, dest);
  const c = lireCorb();
  c.items.push({ id: stamp, p: r, le: new Date().toISOString(), motif });
  writeAtomic(CORB_F, JSON.stringify(c, null, 1));
  return stamp;
}
function mettreCorbeille({ p }) {
  const { r, a } = modifiable(p);
  const id = versCorbeille(a, r, 'suppression', false);
  dirCache.clear();
  parcoursCache.t = 0;
  journal('fichiers', 'corbeille', r);
  return { ok: true, id };
}
function corbeille() {
  return lireCorb().items.filter(x => { try { fs.lstatSync(path.join(CORBEILLE, x.id, x.p)); return true; } catch { return false; } }).reverse();
}
function restaurer({ id }) {
  if (!/^[\w-]+$/.test(String(id || ''))) throw httpError(400, 'id invalide');
  const it = lireCorb().items.find(x => x.id === id);
  if (!it) throw httpError(404, 'élément introuvable dans la corbeille');
  const src = path.join(CORBEILLE, id, relatif(it.p));
  try { fs.lstatSync(src); } catch { throw httpError(404, 'déjà restauré ou vidé'); }
  let cible = it.p;
  const segs = cible.split('/');
  fs.mkdirSync(absolu(segs.slice(0, -1).join('/')), { recursive: true });
  // nom déjà pris : « nom (restauré).ext »
  try { fs.lstatSync(absolu(cible)); const e = ext(cible); cible = e ? cible.slice(0, -e.length - 1) + ' (restauré).' + e : cible + ' (restauré)'; } catch {}
  const dst = nouveau(cible);
  fs.renameSync(src, dst.a);
  dirCache.clear();
  parcoursCache.t = 0;
  journal('fichiers', 'restauration', dst.r);
  return { p: dst.r };
}

/* ---------- fichier brut (aperçus, vidéos avec Range, téléchargement) ---------- */
const MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', bmp: 'image/bmp',
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  pdf: 'application/pdf',
};
function brut(req, res, p, telecharger) {
  const { r, a } = existant(p);
  const st = fs.statSync(a);
  if (!st.isFile()) throw httpError(400, 'pas un fichier');
  const nom = r.slice(r.lastIndexOf('/') + 1);
  const type = MIME[ext(nom)];
  const enLigne = type && !telecharger;
  const h = {
    'Content-Type': enLigne ? type : 'application/octet-stream',
    'Content-Disposition': (enLigne ? 'inline' : 'attachment') + '; filename="' + nom.replace(/[^\x20-\x7e]|["\\]/g, '_') + '"; filename*=UTF-8\'\'' + encodeURIComponent(nom),
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin', 'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'private, max-age=300', 'Accept-Ranges': 'bytes', 'Last-Modified': st.mtime.toUTCString(),
  };
  if (type === 'application/pdf' && enLigne) { h['X-Frame-Options'] = 'SAMEORIGIN'; h['Content-Security-Policy'] = "frame-ancestors 'self'"; }
  else { h['X-Frame-Options'] = 'DENY'; h['Content-Security-Policy'] = "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'"; }
  let debut = 0, fin = st.size - 1, code = 200;
  const rg = req.headers.range;
  if (rg && st.size) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rg.trim());
    if (!m || (!m[1] && !m[2])) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    if (m[1]) { debut = +m[1]; if (m[2]) fin = Math.min(+m[2], st.size - 1); }
    else { debut = Math.max(0, st.size - +m[2]); }
    if (debut > fin || debut >= st.size) { res.writeHead(416, { 'Content-Range': 'bytes */' + st.size }); return res.end(); }
    code = 206;
    h['Content-Range'] = `bytes ${debut}-${fin}/${st.size}`;
  }
  h['Content-Length'] = st.size ? fin - debut + 1 : 0;
  res.writeHead(code, h);
  if (req.method === 'HEAD' || !st.size) return res.end();
  const s = fs.createReadStream(a, { start: debut, end: fin });
  s.on('error', () => res.destroy());
  res.on('close', () => s.destroy());
  s.pipe(res);
}

module.exports = { ROOT, RW, NOTES, lister, lireNote, ecrireNote, creerNote, etat, lireTexte, vueIndex, retroliens,
  creerDossier, renommer, mettreCorbeille, corbeille, restaurer, brut, resoudre: (c, d) => resoudre(c, d && relatif(d)), _extraireLiens: extraireLiens };
