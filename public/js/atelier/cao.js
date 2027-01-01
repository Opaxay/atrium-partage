/* Atelier — CAO de précision en plein écran.
   Vue : coupes (X/Y/Z, position au dixième de mm), mesure point à point aimantée aux sommets, vue éclatée, cotes d'encombrement,
   arêtes vives, filaire, transparence, orthographique, isolement d'une pièce, vues normalisées.
   Paramétrique : script build123d exécuté sur le serveur (lib/atelier_cad.py) ; les lignes « NOM = valeur  # @param unité min..max »
   deviennent des curseurs, chaque réglage réécrit la ligne et régénère le modèle (GLB pour la vue, STL et STEP à télécharger). */
import { h, icon, toast, seg } from '../ui.js';
import { panneau } from './panneau.js';
import { editeurCode } from './code.js';
import { Atelier3D, mm } from './scene.js';

const nf1 = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const DENSITE_PLA = 1.24;

export function ouvrirCao(p, o) {
  let script = p.cad?.script || '', modifie = false, auto = true, minuteur = null, occupe = false;
  const etatOutils = { aretes: true, filaire: false, transparent: false, ortho: false, cotes: false, plateau: true, isoler: false };
  let onglet = o.modeles ? 'fichiers' : 'modele';

  /* ---------- barre d'outils verticale ---------- */
  const outil = (cle, ic, titre, fn) => {
    const b = h('button', { class: 'atl-tool', title: titre, 'data-k': cle, onclick: () => fn(b) }, ic);
    return b;
  };
  const svg = d => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('class', 'ico sm'); s.innerHTML = d; return s; };
  const I = {
    orbite: svg('<circle cx="12" cy="12" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 12c0-3 3.6-5.5 8-5.5s8 2.5 8 5.5-3.6 5.5-8 5.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M9.5 15.5 12 17.5l-2.5 2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    mesure: svg('<path d="M3.5 16.5 16.5 3.5l4 4-13 13z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M7 13l2 2M9.5 10.5l1.5 1.5M12 8l2 2M14.5 5.5 16 7" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    coupe: svg('<path d="M12 3.5l8 4.5v8l-8 4.5-8-4.5v-8z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M3 13.5 21 9.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-dasharray="2.5 2.2"/>'),
    eclate: svg('<path d="M4 4h6v6H4zM14 14h6v6h-6z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M11.5 11.5 13 13M14 6.5h5.5M14 4l2.5 2.5L14 9M10 17.5H4.5M10 15l-2.5 2.5L10 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    cotes: svg('<path d="M4 18h16M4 15v6M20 15v6M6.5 18l-2.5 0M7 6h10v8H7z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>'),
    aretes: svg('<path d="M12 3.5l8 4.5v8l-8 4.5-8-4.5v-8zM4 8l8 4.5L20 8M12 12.5v8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'),
    filaire: svg('<path d="M12 3.5l8 4.5v8l-8 4.5-8-4.5v-8zM4 8l16 8M20 8 4 16M12 3.5v17" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/>'),
    transp: svg('<circle cx="9.5" cy="12" r="5.5" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="14.5" cy="12" r="5.5" fill="currentColor" fill-opacity=".25" stroke="currentColor" stroke-width="1.6"/>'),
    ortho: svg('<path d="M5 8h10v10H5zM9 4h10v10M5 8l4-4M15 8l4-4M15 18l4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>'),
    isoler: svg('<circle cx="12" cy="12" r="3.5" fill="currentColor" fill-opacity=".3" stroke="currentColor" stroke-width="1.6"/><path d="M3.5 12h3M17.5 12h3M12 3.5v3M12 17.5v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>'),
    plateau: svg('<path d="M3 15.5 12 19l9-3.5L12 12z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M12 12V4.5" stroke="currentColor" stroke-width="1.6" stroke-dasharray="2 2"/>'),
    photo: svg('<path d="M4 7.5h3l1.5-2h7l1.5 2h3V19H4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><circle cx="12" cy="13" r="3.2" fill="none" stroke="currentColor" stroke-width="1.6"/>'),
  };

  const zone = h('div', { class: 'atl-3d cao' });
  const infoSel = h('div', { class: 'atl-sel', hidden: true });
  const infoMes = h('div', { class: 'atl-mes', hidden: true });
  const etat = h('div', { class: 'atl-etat' });
  const chargeur = h('div', { class: 'atl-charge' });
  zone.append(
    h('div', { class: 'atl-hud tl' }, ...[['iso', 'Iso'], ['face', 'Face'], ['dessus', 'Dessus'], ['droite', 'Droite'], ['gauche', 'Gauche'], ['dos', 'Dos'], ['dessous', 'Dessous']]
      .map(([k, l]) => h('button', { class: 'atl-ib txt', onclick: () => v3.vue(k) }, l)), h('span', { class: 'atl-sep' }), h('button', { class: 'atl-ib', title: 'Recadrer (F)', onclick: () => v3.cadrer() }, icon('fit', 'sm'))),
    infoSel, infoMes, chargeur);

  const modes = {};
  const choisirMode = m => { v3.setMode(m); for (const [k, b] of Object.entries(modes)) b.classList.toggle('on', k === m); zone.classList.toggle('mesure', m === 'mesure'); };
  const bascule = (cle, fn) => b => { etatOutils[cle] = !etatOutils[cle]; b.classList.toggle('on', etatOutils[cle]); fn(etatOutils[cle]); };
  modes.orbite = outil('orbite', I.orbite, 'Orbite / sélection (O)', () => choisirMode('orbite'));
  modes.mesure = outil('mesure', I.mesure, 'Mesure point à point, aimantée aux sommets (M)', () => choisirMode('mesure'));
  const bCoupe = outil('coupe', I.coupe, 'Plan de coupe (C)', b => { const on = !v3.coupe.actif; b.classList.toggle('on', on); v3.setCoupe({ actif: on }); if (on) allerA('outils'); dessinerOutils(); });
  const bEclate = outil('eclate', I.eclate, 'Vue éclatée (E)', b => { const on = !(v3.eclate > 0); b.classList.toggle('on', on); v3.setEclate(on ? .6 : 0); allerA('outils'); dessinerOutils(); });
  const barre = h('div', { class: 'atl-tools' },
    modes.orbite, modes.mesure, h('i'),
    bCoupe, bEclate,
    outil('cotes', I.cotes, 'Cotes d\'encombrement (D)', bascule('cotes', v => v3.setCotes(v))),
    h('i'),
    outil('aretes', I.aretes, 'Arêtes vives', bascule('aretes', v => v3.setAretes(v))),
    outil('filaire', I.filaire, 'Filaire', bascule('filaire', v => v3.setFilaire(v))),
    outil('transp', I.transp, 'Transparence', bascule('transparent', v => v3.setOpacite(v ? .35 : 1))),
    outil('ortho', I.ortho, 'Projection orthographique', bascule('ortho', v => v3.orthographique(v))),
    outil('isoler', I.isoler, 'Isoler la pièce sélectionnée', bascule('isoler', v => v3.isoler(v))),
    outil('plateau', I.plateau, 'Plateau de l\'imprimante', bascule('plateau', v => v3.voirPlateau(v))),
    h('i'),
    outil('photo', I.photo, 'Capture PNG', () => { const a = h('a', { href: v3.capture(), download: `${p.nom} - CAO.png` }); a.click(); }));
  barre.querySelector('[data-k=aretes]').classList.add('on');
  barre.querySelector('[data-k=plateau]').classList.add('on');
  modes.orbite.classList.add('on');

  /* ---------- panneau de droite : Modèles (fichiers un par un) · Paramètres · Script · Analyse ---------- */
  const onglets = h('div', { class: 'atl-ptabs' });
  const contenu = h('div', { class: 'atl-pbody' });
  const allerA = k => { onglet = k; dessinerOnglets(); };
  const dessinerOnglets = () => {
    onglets.replaceChildren(...[...(o.modeles ? [['fichiers', 'Modèles']] : []), ['modele', 'Paramètres'], ['script', 'Script'], ['outils', 'Analyse']].map(([k, l]) =>
      h('button', { class: onglet === k ? 'on' : '', onclick: () => allerA(k) }, l)));
    for (const [k, el] of Object.entries(vues)) el.hidden = k !== onglet;
  };

  // éditeur de script
  const ed = editeurCode({ valeur: script, langue: 'python',
    onChange: v => { script = v; modifie = true; dessinerParams(); planifier(false); },
    onSave: () => enregistrer(), onRun: () => regenerer() });
  const journal = h('pre', { class: 'atl-log' });
  const vueScript = h('div', { class: 'atl-pscript' },
    h('div', { class: 'atl-prow' },
      h('button', { class: 'btn sm atl-pri', disabled: !o.moteur, onclick: () => regenerer() }, icon('play', 'sm'), 'Régénérer'),
      h('button', { class: 'btn sm', onclick: () => enregistrer() }, 'Enregistrer'),
      h('span', { class: 'hint' }, '⌘/Ctrl + Entrée · ⌘/Ctrl + S')),
    ed.el, journal);

  // paramètres
  const boiteParams = h('div', { class: 'atl-params-l' });
  const vueModele = h('div', { class: 'atl-pmodele' },
    h('div', { class: 'atl-prow' },
      h('button', { class: 'btn sm atl-pri', disabled: !o.moteur, onclick: () => regenerer() }, icon('play', 'sm'), 'Régénérer'),
      h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: auto, onchange: e => { auto = e.target.checked; } }), 'Auto')),
    etat, boiteParams,
    h('div', { class: 'atl-dl' },
      h('span', { class: 'eyebrow' }, 'Sorties du modèle CAO'),
      h('div', { class: 'atl-prow' },
        h('a', { class: 'btn sm', href: o.brut('cad/modele.stl') }, 'STL'),
        h('a', { class: 'btn sm', href: o.brut('cad/modele.step') }, 'STEP'),
        h('a', { class: 'btn sm', href: o.brut('cad/modele.glb') }, 'GLB'),
        h('a', { class: 'btn sm', href: o.brut('cad/modele.py') }, 'Script .py'))),
    h('details', { class: 'atl-aide' }, h('summary', null, 'Écrire un modèle build123d'),
      h('p', null, 'Le script est du Python build123d (OpenCascade, précision de la CAO volumique). Les formes données à show(…) ou rangées dans result deviennent les pièces, avec leur nom pour l\'éclaté.'),
      h('p', null, 'Une ligne « HAUTEUR = 30  # @param mm 10..120 » devient un curseur ici. Les unités sont en millimètres.')));
  const dessinerParams = () => {
    const ps = o.params(script);
    if (!ps.length) { boiteParams.replaceChildren(h('p', { class: 'hint' }, 'Aucun paramètre : ajoute « # @param » au bout d\'une ligne « NOM = valeur » du script.')); return; }
    if (boiteParams.dataset.sig === ps.map(x => x.nom + x.min + x.max).join('|')) {   // même liste : on met juste les valeurs à jour (le curseur en cours garde le focus)
      ps.forEach(x => { const r = boiteParams.querySelector(`[data-p="${x.nom}"]`); if (r && document.activeElement?.closest('[data-p]') !== r) { r.querySelector('input[type=range]').value = x.val; r.querySelector('input[type=number]').value = x.val; } });
      return;
    }
    boiteParams.dataset.sig = ps.map(x => x.nom + x.min + x.max).join('|');
    boiteParams.replaceChildren(...ps.map(x => {
      const min = x.min ?? Math.min(0, x.val), max = x.max ?? Math.max(x.val * 3, 10);
      const pas = Number.isInteger(x.val) && Number.isInteger(min) && Number.isInteger(max) && max - min > 20 ? 1 : .1;
      const ecrire = v => {
        const lignes = script.split('\n');
        lignes[x.ligne] = lignes[x.ligne].replace(/=\s*-?[\d.]+/, '= ' + (+(+v).toFixed(3)));
        script = lignes.join('\n'); ed.valeur = script; modifie = true;
        planifier(true);
      };
      const num = h('input', { type: 'number', value: x.val, step: pas, onchange: e => { rng.value = e.target.value; ecrire(e.target.value); } });
      const rng = h('input', { type: 'range', min, max, step: pas, value: x.val, oninput: e => { num.value = e.target.value; ecrire(e.target.value); } });
      return h('div', { class: 'atl-param', 'data-p': x.nom }, h('div', { class: 'l' }, h('b', null, x.nom), h('span', null, x.unite)), rng, num);
    }));
  };

  // outils d'analyse
  const vueOutils = h('div', { class: 'atl-poutils' });
  const dessinerOutils = () => {
    const b = v3.bilan(), imp = o.imprimante;
    vueOutils.replaceChildren(
      h('section', null, h('h4', null, 'Plan de coupe'),
        h('div', { class: 'atl-prow' },
          h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: v3.coupe.actif, onchange: e => { v3.setCoupe({ actif: e.target.checked }); bCoupe.classList.toggle('on', e.target.checked); dessinerOutils(); } }), 'Active'),
          seg([['x', 'X'], ['y', 'Y'], ['z', 'Z']], v3.coupe.axe, v => { v3.setCoupe({ axe: v }); dessinerOutils(); }),
          h('label', { class: 'check-line' }, h('input', { type: 'checkbox', checked: v3.coupe.inverse, onchange: e => { v3.setCoupe({ inverse: e.target.checked }); dessinerOutils(); } }), 'Inverser')),
        h('input', { type: 'range', min: 0, max: 1, step: .001, value: v3.coupe.pos, disabled: !v3.coupe.actif, oninput: e => { const mmv = v3.setCoupe({ pos: +e.target.value }); posCoupe.textContent = `${v3.coupe.axe.toUpperCase()} = ${nf2.format(mmv)} mm`; } }),
        h('div', { class: 'hint' }, 'Les faces intérieures apparaissent en cyan : c\'est la matière coupée.', h('br'), posCoupe)),
      h('section', null, h('h4', null, 'Vue éclatée'),
        h('input', { type: 'range', min: 0, max: 2, step: .01, value: v3.eclate, oninput: e => { v3.setEclate(+e.target.value); bEclate.classList.toggle('on', +e.target.value > 0); } }),
        h('div', { class: 'hint' }, b && b.pieces < 2 ? 'Une seule pièce : l\'éclaté sert dès qu\'il y a plusieurs pièces (show(a, b) dans le script, ou plusieurs fichiers).' : 'Chaque pièce s\'écarte du centre de l\'ensemble.')),
      h('section', null, h('h4', null, 'Mesures'),
        v3.mesures.length ? h('div', { class: 'atl-mlist' }, v3.mesures.map((m, i) => h('div', null, h('span', null, `#${i + 1}`), h('b', null, mm(m.d)),
          h('small', null, `Δx ${nf2.format(m.dx)} · Δy ${nf2.format(m.dy)} · Δz ${nf2.format(m.dz)}`)))) : h('p', { class: 'hint' }, 'Outil Mesure (M), puis deux clics sur le modèle. Le point s\'aimante aux sommets à moins de 12 px (pastille cyan).'),
        v3.mesures.length ? h('button', { class: 'btn sm', onclick: () => v3.effacerMesures() }, 'Effacer les mesures') : null),
      b ? h('section', null, h('h4', null, `Imprimante · ${imp.nom}`),
        h('div', { class: 'atl-kv' },
          h('span', null, 'Encombrement'), h('b', null, `${nf2.format(b.x)} × ${nf2.format(b.y)} × ${nf2.format(b.z)} mm`),
          h('span', null, 'Volume utile'), h('b', null, imp.volume.join(' × ') + ' mm'),
          h('span', null, 'Verdict'), h('b', { class: b.tient ? 'ok' : 'bad' }, b.tient ? (b.tourne ? 'tient, tourné de 90°' : 'tient sur le plateau') : 'trop grand'),
          h('span', null, 'Maillage'), h('b', null, `${b.pieces} pièce(s) · ${new Intl.NumberFormat('fr-FR').format(b.triangles)} triangles`))) : null);
  };
  const posCoupe = h('span', { class: 'atl-cyan' });

  // modèles un par un (liste fournie par la page : afficher / masquer, pivoter, couleur, télécharger, retirer, importer)
  const vueFichiers = h('div', { class: 'atl-pmodeles' });
  const vues = { fichiers: vueFichiers, modele: vueModele, script: vueScript, outils: vueOutils };
  contenu.append(vueFichiers, vueModele, vueScript, vueOutils);

  const corps = h('div', { class: 'atl-cao' }, barre, zone, h('aside', { class: 'atl-cao-p' }, onglets, contenu));
  const { fermer } = panneau({
    classe: 'atl-ov-cao', badge: 'CAO', titre: p.nom, sousTitre: 'CAO de précision · build123d · ' + o.imprimante.nom,
    corps,
    onKey: e => {
      const k = e.key.toLowerCase();
      if (k === 'm') choisirMode('mesure'); else if (k === 'o') choisirMode('orbite');
      else if (k === 'c') bCoupe.click(); else if (k === 'e') bEclate.click(); else if (k === 'f') v3.cadrer();
      else if (k === 'd') barre.querySelector('[data-k=cotes]').click();
    },
    onClose: () => { clearTimeout(minuteur); if (modifie) o.enregistrer(script).catch(() => {}); o.fermer?.(); },
  });

  /* ---------- moteur 3D ---------- */
  const v3 = new Atelier3D(zone, { imprimante: o.imprimante, cao: true,
    onSelect: s => {
      infoSel.hidden = !s;
      if (s) infoSel.replaceChildren(h('b', null, s.nom), h('span', null, `${nf2.format(s.x)} × ${nf2.format(s.y)} × ${nf2.format(s.z)} mm`),
        h('span', null, `${nf1.format(s.volume / 1000)} cm³ · ≈ ${Math.round(s.volume / 1000 * DENSITE_PLA)} g de PLA plein`), h('small', null, `${new Intl.NumberFormat('fr-FR').format(s.triangles)} triangles · ${s.fichier}`));
    },
    onMesure: l => { infoMes.hidden = !l.length; if (l.length) infoMes.replaceChildren(h('b', null, mm(l.at(-1).d)), h('span', null, `${l.length} mesure${l.length > 1 ? 's' : ''}`)); if (onglet === 'outils') dessinerOutils(); },
  });

  async function recharger() {
    chargeur.textContent = 'Chargement du modèle…';
    try {
      const garde = { coupe: { ...v3.coupe }, eclate: v3.eclate };
      await v3.charger(o.sources());
      v3.setAretes(etatOutils.aretes); if (etatOutils.filaire) v3.setFilaire(true); if (etatOutils.transparent) v3.setOpacite(.35);
      if (garde.coupe.actif) v3.setCoupe(garde.coupe);
      if (garde.eclate) v3.setEclate(garde.eclate);
      if (etatOutils.cotes) v3.setCotes(true);
      chargeur.textContent = o.sources().length ? '' : 'Aucun modèle : régénère le script ou importe un fichier.';
    } catch (e) { chargeur.textContent = 'Chargement impossible : ' + e.message; }
    dessinerOutils();
  }

  /* ---------- régénération côté serveur ---------- */
  function planifier(depuisCurseur) {
    clearTimeout(minuteur);
    if (auto && depuisCurseur && o.moteur) minuteur = setTimeout(regenerer, 650);
    else minuteur = setTimeout(() => enregistrer(true), 1500);
  }
  async function enregistrer(silencieux) {
    clearTimeout(minuteur);
    try { await o.enregistrer(script); modifie = false; if (!silencieux) toast('Script enregistré'); }
    catch (e) { toast(e.message, { bad: true }); }
  }
  let relance = false;
  async function regenerer() {
    clearTimeout(minuteur);
    if (!o.moteur) return toast('Moteur build123d absent sur le serveur', { bad: true });
    if (occupe) { relance = true; return; }
    occupe = true; etat.className = 'atl-etat run'; etat.textContent = 'Régénération sur le serveur…';
    try {
      const r = await o.regenerer(script);
      modifie = false;
      journal.textContent = r.log || '';
      if (r.ok) {
        ed.erreur(null);
        etat.className = 'atl-etat ok';
        etat.textContent = `Modèle régénéré en ${nf1.format(r.duree)} s · ${r.pieces.length} pièce${r.pieces.length > 1 ? 's' : ''} · ${nf1.format(r.volume / 1000)} cm³`;
        await recharger();
      } else {
        etat.className = 'atl-etat bad';
        etat.textContent = (r.ligne ? `Ligne ${r.ligne} : ` : '') + (r.erreur || 'erreur');
        journal.textContent = (r.trace || '') + (r.log ? '\n' + r.log : '');
        ed.erreur(r.ligne || null);
      }
    } catch (e) { etat.className = 'atl-etat bad'; etat.textContent = e.message; }
    finally { occupe = false; if (relance) { relance = false; regenerer(); } }
  }

  const d = p.cad?.dernier;
  if (!o.moteur) { etat.className = 'atl-etat bad'; etat.textContent = 'Moteur build123d absent sur le serveur : outils de mesure seulement.'; }
  else if (d) { etat.className = 'atl-etat ' + (d.ok ? 'ok' : 'bad'); etat.textContent = d.ok ? `Dernière régénération : ${new Date(d.le).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}` : (d.ligne ? `Ligne ${d.ligne} : ` : '') + d.erreur; }
  else { etat.className = 'atl-etat'; etat.textContent = 'Modèle jamais généré : clique sur Régénérer.'; }
  o.modeles?.(vueFichiers, { charge: chargeur, apres: () => recharger() });
  dessinerParams(); dessinerOnglets(); dessinerOutils();
  recharger();
  return { fermer };
}
