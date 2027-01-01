/* Atelier — projets d'impression 3D.
   Données : ~/Atrium/data/atelier/<id>.json (un fichier par projet) + ~/Atrium/data/atelier/<id>/ (modèles importés, sorties CAO).
   Réglage de l'imprimante : ~/Atrium/data/atelier/_imprimante.json.
   CAO paramétrique : script build123d exécuté côté serveur par lib/atelier_cad.py dans ~/Atrium/atelier-venv (facultatif).
   Un projet supprimé n'est pas effacé : il part dans ~/Atrium/data/atelier/.corbeille/. */
const fs = require('fs'), path = require('path'), cp = require('child_process');
const store = require('./store');

const DIR = path.join(store.DATA, 'atelier');
const CORBEILLE = path.join(DIR, '.corbeille');
const IMPRIMANTE = path.join(DIR, '_imprimante.json');
const VENV_PY = path.join(store.BB, 'atelier-venv', 'bin', 'python');
const RUNNER = path.join(__dirname, 'atelier_cad.py');
const MAX_FICHIER = 150 * 1024 * 1024;
const FORMATS = { stl: 'stl', '3mf': '3mf', obj: 'obj', glb: 'glb', gltf: 'glb', step: 'step', stp: 'step' };
const MIME = { stl: 'model/stl', '3mf': 'model/3mf', obj: 'text/plain; charset=utf-8', glb: 'model/gltf-binary', step: 'model/step', py: 'text/x-python; charset=utf-8' };
const IMPRIMANTE_DEF = { nom: 'Mon imprimante 3D', court: '', volume: [256, 256, 256], buse: 0.4 };

const { httpError, newId, writeAtomic } = store;
fs.mkdirSync(DIR, { recursive: true });

const idOk = id => { if (!/^[a-z0-9]{6,20}$/.test(String(id))) throw httpError(400, 'identifiant de projet invalide'); return id; };
const fichierProjet = id => path.join(DIR, idOk(id) + '.json');
const dossier = id => path.join(DIR, idOk(id));
const today = () => new Date().toISOString().slice(0, 10);

function lire(id) {
  try { return JSON.parse(fs.readFileSync(fichierProjet(id), 'utf8')); }
  catch (e) {
    if (e.code === 'ENOENT') throw httpError(404, 'projet introuvable (supprimé ailleurs ?)');
    if (e instanceof SyntaxError) throw httpError(500, `atelier/${id}.json illisible : ${e.message}`);
    throw e;
  }
}
function ecrire(p) { p.majLe = new Date().toISOString(); writeAtomic(fichierProjet(p.id), JSON.stringify(p, null, 2) + '\n'); return p; }

/* ---------- imprimante ---------- */
function imprimante() {
  try { return Object.assign({}, IMPRIMANTE_DEF, JSON.parse(fs.readFileSync(IMPRIMANTE, 'utf8'))); } catch { return Object.assign({}, IMPRIMANTE_DEF); }
}
function reglerImprimante(b) {
  const v = Array.isArray(b.volume) ? b.volume.map(Number) : null;
  if (v && (v.length !== 3 || v.some(x => !(x > 0 && x < 2000)))) throw httpError(400, 'volume : trois longueurs en mm');
  const c = Object.assign(imprimante(), { nom: String(b.nom || IMPRIMANTE_DEF.nom).slice(0, 80) }, v ? { volume: v } : {},
    b.buse > 0 ? { buse: +b.buse } : {});
  writeAtomic(IMPRIMANTE, JSON.stringify(c, null, 2) + '\n');
  store.journal('atelier', 'réglage', 'imprimante ' + c.nom);
  return c;
}

/* ---------- projets ---------- */
const SCRIPT_DEF = `# Modèle paramétrique build123d (https://build123d.readthedocs.io)
# Les lignes « NOM = valeur  # @param unité min..max » deviennent des curseurs dans l'onglet CAO.
LARGEUR = 60     # @param mm 20..200
PROFONDEUR = 40  # @param mm 20..200
EPAISSEUR = 4    # @param mm 2..12
HAUTEUR = 30     # @param mm 10..120
TROU = 3.2       # @param mm 2..8

with BuildPart() as support:
    Box(LARGEUR, PROFONDEUR, EPAISSEUR, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((-(LARGEUR - EPAISSEUR) / 2, 0, EPAISSEUR)):
        Box(EPAISSEUR, PROFONDEUR, HAUTEUR, align=(Align.CENTER, Align.CENTER, Align.MIN))
    with Locations((0, 0, EPAISSEUR)):
        with GridLocations(LARGEUR / 2, PROFONDEUR - 14, 2, 2):
            Hole(TROU / 2)
    fillet(support.edges().filter_by(Axis.Y).group_by(Axis.Z)[-1], radius=1)

show(support, names=["support"])
`;

function resume(p) {
  const pieces = p.pieces || [];
  return { id: p.id, nom: p.nom, statut: p.statut || 'idee', couleur: p.couleur || null, majLe: p.majLe, creeLe: p.creeLe,
    nbFichiers: (p.fichiers || []).length, nbPieces: pieces.length, aAcheter: pieces.filter(x => !x.achete).length,
    budget: Math.round(pieces.reduce((a, x) => a + (+x.prix || 0) * (+x.qte || 1), 0) * 100) / 100,
    composants: ((p.circuit || {}).composants || []).length };
}

function liste() {
  const items = [];
  for (const f of fs.readdirSync(DIR)) {
    if (!/^[a-z0-9]{6,20}\.json$/.test(f)) continue;
    try { items.push(resume(JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')))); } catch {}
  }
  items.sort((a, b) => (a.creeLe || '').localeCompare(b.creeLe || '') || a.id.localeCompare(b.id));   // ordre de création (l'id commence par l'horodatage)
  return { items, imprimante: imprimante(), cao: caoDispo() };
}

function creer(b) {
  const nom = String(b.nom || '').trim().slice(0, 80);
  if (!nom) throw httpError(400, 'Donne un nom au projet.');
  const p = { id: newId(), nom, description: String(b.description || '').slice(0, 2000), statut: 'idee', creeLe: today(),
    pieces: [], fichiers: [], cad: { script: SCRIPT_DEF, dernier: null },
    circuit: { carte: 'esp32', composants: [], fils: [], code: null } };
  fs.mkdirSync(dossier(p.id), { recursive: true });
  ecrire(p);
  store.journal('atelier', 'ajout', nom);
  return p;
}

const STATUTS = ['idee', 'conception', 'impression', 'montage', 'fini'];
/* Champs modifiables depuis l'interface (le reste — fichiers, sorties CAO — passe par des routes dédiées). */
function modifier(id, b) {
  const p = lire(id);
  if (b.nom != null) { const n = String(b.nom).trim().slice(0, 80); if (!n) throw httpError(400, 'Le nom ne peut pas être vide.'); p.nom = n; }
  if (b.description != null) p.description = String(b.description).slice(0, 4000);
  if (b.statut != null && STATUTS.includes(b.statut)) p.statut = b.statut;
  if (b.couleur !== undefined) p.couleur = b.couleur ? String(b.couleur).slice(0, 9) : null;
  if (Array.isArray(b.pieces)) p.pieces = b.pieces.slice(0, 500).map(x => ({
    id: /^[\w-]{1,24}$/.test(x.id) ? x.id : newId(), nom: String(x.nom || '').slice(0, 160), qte: Math.max(1, Math.min(9999, Math.round(+x.qte || 1))),
    prix: x.prix === '' || x.prix == null || isNaN(+x.prix) ? null : Math.round(+x.prix * 100) / 100,
    lien: String(x.lien || '').slice(0, 600), achete: !!x.achete, note: String(x.note || '').slice(0, 300) }));
  if (b.fichiers && typeof b.fichiers === 'object' && !Array.isArray(b.fichiers)) {   // { <fid>: { visible, couleur, nom } }
    for (const f of p.fichiers || []) {
      const m = b.fichiers[f.id]; if (!m) continue;
      if (m.visible != null) f.visible = !!m.visible;
      if (m.couleur !== undefined) f.couleur = m.couleur ? String(m.couleur).slice(0, 9) : null;
      if (m.nom) f.nom = String(m.nom).slice(0, 120);
      if (m.rx != null) f.rx = [0, 90, 180, 270].includes(+m.rx) ? +m.rx : 0;
    }
  }
  if (b.cadVisible != null) { p.cad = p.cad || {}; p.cad.visible = !!b.cadVisible; }
  if (b.cadScript != null) { p.cad = p.cad || {}; p.cad.script = String(b.cadScript).slice(0, 200000); }
  if (b.circuit && typeof b.circuit === 'object') {
    const c = b.circuit;
    if (JSON.stringify(c).length > 1.5e6) throw httpError(413, 'circuit trop lourd');
    p.circuit = { carte: String(c.carte || 'esp32').slice(0, 30), composants: Array.isArray(c.composants) ? c.composants.slice(0, 400) : [],
      fils: Array.isArray(c.fils) ? c.fils.slice(0, 2000) : [], code: c.code == null ? null : String(c.code).slice(0, 200000),
      vue: c.vue && typeof c.vue === 'object' ? { x: +c.vue.x || 0, y: +c.vue.y || 0, z: +c.vue.z || 1 } : null };
  }
  ecrire(p);
  store.journal('atelier', 'modif', p.nom);
  return p;
}

/* suppression = déplacement dans la corbeille de l'atelier (rien n'est effacé du disque) */
function supprimer(id) {
  const p = lire(id);
  fs.mkdirSync(CORBEILLE, { recursive: true });
  const tag = `${id}-${Date.now()}`;
  fs.renameSync(fichierProjet(id), path.join(CORBEILLE, tag + '.json'));
  if (fs.existsSync(dossier(id))) fs.renameSync(dossier(id), path.join(CORBEILLE, tag));
  store.journal('atelier', 'suppression', p.nom + ' (corbeille de l\'atelier)');
  return { ok: true, nom: p.nom };
}

/* ---------- fichiers (modèles importés) ---------- */
function nomPropre(n) {
  const base = path.basename(String(n || 'modele')).normalize('NFC').replace(/[^\p{L}\p{N}._ -]+/gu, '_').replace(/^\.+/, '').slice(0, 100);
  return base || 'modele';
}

function lireCorps(req, max) {
  return new Promise((resolve, reject) => {
    let taille = 0; const morceaux = [];
    req.on('data', c => { taille += c.length; if (taille > max) { reject(httpError(413, `fichier trop lourd (max ${Math.round(max / 1048576)} Mo)`)); req.destroy(); } else morceaux.push(c); });
    req.on('end', () => resolve(Buffer.concat(morceaux)));
    req.on('error', reject);
  });
}

async function televerser(id, req, nom) {
  const p = lire(id);
  const n = nomPropre(nom), ext = (n.split('.').pop() || '').toLowerCase(), type = FORMATS[ext];
  if (!type) throw httpError(415, 'Format accepté : STL, 3MF, OBJ, GLB, STEP.');
  const buf = await lireCorps(req, MAX_FICHIER);
  if (!buf.length) throw httpError(400, 'fichier vide');
  const d = dossier(id); fs.mkdirSync(d, { recursive: true });
  const fid = newId();
  const fichier = `${fid}-${n}`;
  fs.writeFileSync(path.join(d, fichier), buf);
  const f = { id: fid, nom: n.replace(/\.[^.]+$/, ''), fichier, type, taille: buf.length, ajouteLe: new Date().toISOString(), visible: true, couleur: null };
  if (type === 'step') {   // STEP → GLB par build123d (OpenCascade) sur le serveur ; la vue 3D lit le GLB
    if (!caoDispo()) throw httpError(501, 'Import STEP : moteur CAO absent (~/Atrium/atelier-venv).');
    const r = await lancer(['step', path.join(d, fichier), path.join(d, fid + '-converti.glb')], d, 180000);
    if (!r.ok) throw httpError(422, 'STEP illisible : ' + (r.erreur || 'conversion impossible'));
    f.vue = fid + '-converti.glb'; f.pieces = r.pieces;
  }
  const p2 = lire(id);   // relu : un autre enregistrement a pu passer pendant l'envoi
  p2.fichiers = [...(p2.fichiers || []), f];
  ecrire(p2);
  store.journal('atelier', 'ajout', `${p.nom} · fichier ${n}`);
  return f;
}

function retirerFichier(id, fid) {
  const p = lire(id);
  const f = (p.fichiers || []).find(x => x.id === fid);
  if (!f) throw httpError(404, 'fichier introuvable');
  p.fichiers = p.fichiers.filter(x => x.id !== fid);
  const d = dossier(id), corb = path.join(CORBEILLE, 'fichiers'); fs.mkdirSync(corb, { recursive: true });
  for (const x of [f.fichier, f.vue].filter(Boolean)) try { fs.renameSync(path.join(d, x), path.join(corb, `${id}-${x}`)); } catch {}
  ecrire(p);
  store.journal('atelier', 'suppression', `${p.nom} · fichier ${f.nom}`);
  return p;
}

/* GET d'un fichier du projet : nom exact d'un fichier enregistré, ou sortie de la CAO (cad/modele.glb|stl|step|py). */
function servir(res, id, nom, telecharger) {
  const p = lire(id);
  const permis = new Set((p.fichiers || []).flatMap(f => [f.fichier, f.vue].filter(Boolean)));
  for (const x of ['modele.glb', 'modele.stl', 'modele.step', 'modele.py']) permis.add('cad/' + x);
  if (!permis.has(nom)) throw httpError(404, 'fichier introuvable');
  const fp = path.join(dossier(id), nom);
  if (!fp.startsWith(dossier(id) + path.sep) || !fs.existsSync(fp)) throw httpError(404, 'fichier introuvable');
  const ext = nom.split('.').pop().toLowerCase();
  const joli = (p.fichiers || []).find(f => f.fichier === nom)?.fichier.replace(/^[a-z0-9]+-/, '') || `${p.nom}-${path.basename(nom)}`;
  res.writeHead(200, { 'Content-Type': MIME[FORMATS[ext] || ext] || 'application/octet-stream', 'Cache-Control': 'no-store',
    'Content-Length': fs.statSync(fp).size,
    ...(telecharger ? { 'Content-Disposition': `attachment; filename="${joli.replace(/[^\w.-]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(joli)}` } : {}) });
  fs.createReadStream(fp).pipe(res);
}

/* ---------- CAO paramétrique (build123d) ---------- */
let enCours = 0;
const caoDispo = () => fs.existsSync(VENV_PY);

function lancer(args, cwd, delai) {
  return new Promise(resolve => {
    const child = cp.spawn(VENV_PY, ['-I', RUNNER, ...args], { cwd, env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME, LANG: 'C.UTF-8' } });
    let out = '', err = '';
    const t = setTimeout(() => { child.kill('SIGKILL'); }, delai);
    child.stdout.on('data', d => { out += d; if (out.length > 2e6) out = out.slice(-1e6); });
    child.stderr.on('data', d => { err += d; if (err.length > 2e5) err = err.slice(-1e5); });
    child.on('close', code => {
      clearTimeout(t);
      const i = out.lastIndexOf('@@ATELIER@@');
      let r = null;
      try { r = i >= 0 ? JSON.parse(out.slice(i + 11).split('\n')[0]) : null; } catch {}
      const log = (i >= 0 ? out.slice(0, i) : out).slice(-8000) + (err ? '\n' + err.slice(-4000) : '');
      resolve(Object.assign(r || { ok: false, erreur: code === null ? `délai dépassé (${delai / 1000} s)` : 'le moteur CAO s\'est arrêté (code ' + code + ')' }, { log: log.trim() }));
    });
  });
}

async function regenerer(id, script) {
  if (!caoDispo()) throw httpError(501, 'Moteur CAO absent : ~/Atrium/atelier-venv (build123d) n\'est pas installé.');
  if (enCours >= 2) throw httpError(429, 'Deux régénérations tournent déjà, réessaie dans un instant.');
  const p = lire(id);
  if (script != null) { p.cad = p.cad || {}; p.cad.script = String(script).slice(0, 200000); }
  const d = path.join(dossier(id), 'cad'); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'modele.py'), p.cad.script || '');
  enCours++;
  let r;
  try { r = await lancer(['script', path.join(d, 'modele.py'), d], d, 120000); }
  finally { enCours--; }
  const p2 = lire(id);
  p2.cad = Object.assign(p2.cad || {}, { script: p.cad.script, dernier: Object.assign({ le: new Date().toISOString() }, r, { log: undefined, trace: undefined }) });
  ecrire(p2);
  return Object.assign({}, r, { le: p2.cad.dernier.le });
}

module.exports = { DIR, liste, lire, creer, modifier, supprimer, televerser, retirerFichier, servir, regenerer, imprimante, reglerImprimante, caoDispo, STATUTS };
