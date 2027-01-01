/* Projets — avancement de chaque projet : étapes cochées ou pourcentage réglé à la main, prochaine action, échéance. */
import { h, icon, today, dShort, rel, md, toast, empty, formModal, modal } from '../ui.js';
import { doc, addItem, updItem, delItem } from '../api.js';

let openId = null, filtre = 'actifs';
const ETATS = { idee: 'Idée', cours: 'En cours', pause: 'En pause', fini: 'Terminé' };
const ORDRE = { cours: 0, idee: 1, pause: 2, fini: 3 };
const CATS = ['Pro', 'Perso'];
/* Machine de développement : où le projet se code. */
const DEV = { mac: 'Mac', pc: 'PC', deux: 'Les deux' };
const DEV_CARTE = { mac: 'sur Mac', pc: 'sur PC', deux: 'sur Mac et PC' };
const rid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const plural = (n, w) => `${n} ${w}${n > 1 ? 's' : ''}`;

/* Avancement : il se fixe à la main. Les étapes sont une check-list, elles n'entrent pas dans le calcul.
   100 si terminé ; sinon le pourcentage saisi ; sinon, à défaut, le ratio d'étapes cochées ; sinon inconnu (null). */
export function avancement(p) {
  if (p.etat === 'fini') return 100;
  if (p.progression != null && p.progression !== '') return Math.max(0, Math.min(100, +p.progression));
  const e = p.etapes || [];
  if (e.length) return Math.round(e.filter(x => x.fait).length / e.length * 100);
  return null;
}

const barre = pct => h('div', { class: 'pbar' + (pct == null ? ' vide' : '') }, h('i', { style: { width: (pct ?? 0) + '%' } }));

export async function render(root, ctx) {
  const [{ items = [] }, dep] = await Promise.all([doc('projets'), doc('depots').catch(() => ({}))]);
  const t = today();
  const actifs = items.filter(p => p.etat !== 'fini');
  const retard = actifs.filter(p => p.echeance && p.echeance < t);
  const cours = actifs.filter(p => p.etat === 'cours');

  const vus = (filtre === 'actifs' ? actifs : filtre === 'finis' ? items.filter(p => p.etat === 'fini') : items).slice()
    .sort((a, b) => ORDRE[a.etat] - ORDRE[b.etat] || (avancement(b) ?? -1) - (avancement(a) ?? -1) || a.nom.localeCompare(b.nom, 'fr'));

  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, 'Projets'), h('h1', null, 'Où en est chaque projet'),
        h('p', null, retard.length ? h('span', { class: 'bad' }, plural(retard.length, 'échéance') + ' dépassée' + (retard.length > 1 ? 's' : '')) : 'Aucune échéance dépassée',
          ` · ${plural(cours.length, 'projet')} en cours`)),
      h('div', { class: 'actions' }, h('button', { class: 'btn pri', onclick: () => projetForm(null, ctx) }, icon('plus', 'sm'), 'Projet'))),
    h('div', { class: 'row', style: { marginBottom: '16px' } },
      h('div', { class: 'seg' }, [['actifs', 'Actifs'], ['finis', 'Terminés'], ['tous', 'Tous']].map(([k, l]) =>
        h('button', { class: filtre === k ? 'on' : '', onclick: () => { filtre = k; ctx.refresh(); } }, l)))));

  // Deux colonnes : les projets à gauche, la prochaine chose à faire en colonne courte à droite
  const cartes = vus.length ? h('div', { class: 'grid' }, vus.map(p => carte(p, ctx)))
    : h('div', { class: 'card' }, items.length ? empty('Rien dans cette vue', 'Change de filtre ci-dessus.')
      : empty('Aucun projet', 'Ajoute ton premier projet avec le bouton « Projet ».'));
  root.append(h('div', { class: 'grid pj-cols' },
    h('div', { class: 'pj-main' }, cartes),
    h('div', { class: 'pj-side' }, prochaines(dep || {}, items, t, ctx))));
}

/* ---------- logo du projet : image importée (réduite à 128 px), emoji ou lettres ; à défaut, l'initiale sur une couleur ---------- */
const TEINTES = ['#0a84ff', '#30b0c7', '#34c759', '#ff9f0a', '#ff375f', '#bf5af2', '#5e5ce6', '#ff6b35'];
const teinte = nom => TEINTES[[...String(nom || '')].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % TEINTES.length];
export function logo(p, taille = 40, onclick) {
  const l = String(p?.logo || '').trim();
  const props = { class: 'pj-logo' + (onclick ? ' cliquable' : ''), style: { '--t': taille + 'px' }, title: onclick ? 'Changer le logo' : null,
    onclick: onclick ? e => { e.stopPropagation(); onclick(); } : null };
  if (l.startsWith('data:image/')) return h('span', props, h('img', { src: l, alt: '' }));
  if (l) return h('span', Object.assign(props, { class: props.class + ' txt' }), l);
  const ini = [...String(p?.nom || '?').replace(/[^\p{L}\p{N}]/gu, '')][0] || '?';
  return h('span', Object.assign(props, { class: props.class + ' ini', style: { '--t': taille + 'px', background: teinte(p?.nom) } }), ini.toUpperCase());
}

/* image → carré 128 × 128 recadré au centre, en PNG (transparence gardée) */
function reduire(fichier) {
  return new Promise((res, rej) => {
    if (!/^image\//.test(fichier.type)) return rej(new Error('Choisis une image.'));
    const url = URL.createObjectURL(fichier), img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 128;
      const k = Math.max(128 / img.width, 128 / img.height), w = img.width * k, hh = img.height * k;
      c.getContext('2d').drawImage(img, (128 - w) / 2, (128 - hh) / 2, w, hh);
      URL.revokeObjectURL(url); res(c.toDataURL('image/png'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Image illisible.')); };
    img.src = url;
  });
}

const EMOJIS = ['🚗', '💼', '📱', '🤖', '🏠', '💰', '🛠️', '🎮', '🎓', '📦', '⚡', '🔥'];
function choisirLogo(p, ctx) {
  let val = p.logo || '';
  const apercu = h('div', { class: 'pj-logo-apercu' });
  const dessiner = () => apercu.replaceChildren(logo(Object.assign({}, p, { logo: val }), 72));
  const champ = h('input', { placeholder: 'Un emoji ou 1 à 3 lettres', maxlength: 8,
    value: val.startsWith('data:') ? '' : val, oninput: e => { val = e.target.value.trim(); dessiner(); } });
  const fichier = h('input', { type: 'file', accept: 'image/*', style: { display: 'none' }, onchange: async e => {
    const f = e.target.files?.[0]; if (!f) return;
    try { val = await reduire(f); champ.value = ''; dessiner(); } catch (err) { toast(err.message, { bad: true }); }
  } });
  dessiner();
  const m = modal({ title: 'Logo · ' + p.nom,
    body: h('div', { class: 'form' }, apercu,
      h('div', { class: 'pj-emojis' }, EMOJIS.map(e => h('button', { type: 'button', class: 'btn ghost', onclick: () => { val = e; champ.value = e; dessiner(); } }, e))),
      h('label', { class: 'f' }, 'Emoji ou lettres', champ),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => fichier.click() }, icon('photo', 'sm'), 'Importer une image'), fichier)),
    foot: h('div', { class: 'foot' },
      h('button', { class: 'btn ghost', onclick: async () => { await updItem('projets', 'items', p.id, { logo: '' }); m.close(); ctx.refresh(); } }, 'Retirer'),
      h('div', { class: 'r' }, h('button', { class: 'btn ghost', onclick: () => m.close() }, 'Annuler'),
        h('button', { class: 'btn pri', onclick: async () => {
          if (!val.startsWith('data:') && [...val].length > 8) return toast('Trop long : un emoji ou quelques lettres.', { bad: true });
          await updItem('projets', 'items', p.id, { logo: val }); m.close(); toast('Logo enregistré'); ctx.refresh();
        } }, 'Enregistrer'))) });
}

/* ---------- prochaine chose à faire, lue dans les dépôts GitHub (fichier PROCHAINE.md de chaque dépôt) ---------- */
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const jours = (a, b) => Math.round((Date.parse(a) - Date.parse(b)) / 864e5);

/* Faisable = « continue » ou date atteinte. En attente = date future ou attente de quelqu'un.
   Une attente dont l'échéance tombe dans 3 jours ou moins remonte en « à relancer ». */
export function situation(d, t) {
  const c = d.condition || { type: 'continue' };
  const j = d.echeance ? jours(d.echeance, t) : null;
  let etat = 'faire', raison = 'à continuer';
  if (c.type === 'date') { if (c.date <= t) raison = 'débloqué depuis le ' + dShort(c.date); else { etat = 'attente'; raison = 'à partir du ' + dShort(c.date); } }
  else if (c.type === 'attente') { etat = 'attente'; raison = 'en attente : ' + c.texte; }
  if (etat === 'attente' && j != null && j <= 3) etat = 'relancer';
  return { etat, raison, j };
}

/* Ordre : d'abord ce qui est faisable ou à relancer, par échéance la plus proche, puis par avancement le plus haut
   (finir ce qui est presque fini) ; ensuite les attentes, par date de déblocage. */
export function ordonner(liste, items, t) {
  const lignes = liste.map(d => {
    const p = items.find(x => norm(x.nom) === norm(d.projet)) || items.find(x => norm(x.nom) === norm(d.depot))
      || items.find(x => norm(d.projet) && (norm(x.nom).includes(norm(d.projet)) || norm(d.projet).includes(norm(x.nom))));
    return Object.assign({ d, p, pct: p && p.etat !== 'fini' ? avancement(p) : null, fini: !!p && p.etat === 'fini' }, situation(d, t));
  }).filter(l => !l.fini);
  const loin = 99999, cle = l => l.j == null ? loin : l.j;
  const actifs = lignes.filter(l => l.etat !== 'attente').sort((a, b) => cle(a) - cle(b) || (b.pct ?? -1) - (a.pct ?? -1) || a.d.projet.localeCompare(b.d.projet, 'fr'));
  const attente = lignes.filter(l => l.etat === 'attente').sort((a, b) =>
    (a.d.condition.date || '9999').localeCompare(b.d.condition.date || '9999') || cle(a) - cle(b) || a.d.projet.localeCompare(b.d.projet, 'fr'));
  return { actifs, attente };
}

function prochaines(dep, items, t, ctx) {
  const liste = dep.items || [];
  const tete = h('div', { class: 'ch' }, h('h3', null, 'À faire ensuite'));
  if (!liste.length) return h('div', { class: 'card pj-next' }, tete,
    empty('Aucun dépôt lu', 'Atrium lit le fichier PROCHAINE.md de tes dépôts GitHub.'));
  const { actifs, attente } = ordonner(liste, items, t);
  // l'essentiel seulement : logo, tâche, projet ; l'échéance, la relance et l'alerte « pas à jour » quand elles existent
  const ligne = l => {
    const d = l.d, perime = d.pousseLe && (!d.maj || d.pousseLe.slice(0, 10) > d.maj);
    const quoi = l.etat === 'attente' ? l.raison.replace(/^en attente : /, '') : null;
    return h('a', { class: 'pj-nl', href: d.url, target: '_blank', rel: 'noopener', title: 'Ouvrir le dépôt ' + d.depot },
      logo(l.p || { nom: d.projet }, 30),
      h('div', { class: 'main' },
        h('div', { class: 't' }, d.tache || '(à définir)'),
        h('div', { class: 'm' }, h('span', null, l.p?.nom || d.projet),
          quoi ? h('span', null, quoi) : null,
          l.etat === 'relancer' ? h('span', { class: 'bad' }, 'à relancer') : null,
          d.echeance ? h('span', { class: l.j < 0 ? 'bad' : l.j <= 7 ? 'down' : '' }, rel(d.echeance)) : null,
          perime ? h('span', { class: 'bad', title: 'Le dépôt a reçu des envois après la date « maj » du fichier' }, 'pas à jour') : null)));
  };
  return h('div', { class: 'card pj-next' }, tete,
    actifs.length ? h('div', { class: 'list' }, actifs.map(ligne)) : h('p', { class: 'hint', style: { margin: '4px 0' } }, 'Tout est en attente.'),
    attente.length ? [h('div', { class: 'group-t', style: { marginTop: '12px' } }, 'En attente', h('span', null, String(attente.length))), h('div', { class: 'list' }, attente.map(ligne))] : null);
}

function carte(p, ctx) {
  const pct = avancement(p), isOpen = openId === p.id, t = today();
  const e = p.etapes || [], faites = e.filter(x => x.fait).length;
  const late = p.etat !== 'fini' && p.echeance && p.echeance < t;
  return h('div', { class: 'card s6 projet' + (isOpen ? ' open' : '') },
    h('div', { class: 'ph', onclick: () => { openId = isOpen ? null : p.id; ctx.refresh(); } },
      logo(p, 44, () => choisirLogo(p, ctx)),
      h('div', { class: 'main' },
        h('div', { class: 'pn' + (p.etat === 'fini' ? ' done-t' : '') }, p.nom),
        h('div', { class: 'm' },
          h('span', { class: 'tag' + (p.etat === 'cours' ? '' : ' mut') }, ETATS[p.etat] || ETATS.idee),
          p.categorie ? h('span', null, p.categorie) : null,
          DEV_CARTE[p.dev] ? h('span', { title: 'Environnement de développement' }, DEV_CARTE[p.dev]) : null,
          e.length ? h('span', null, `${faites}/${e.length} étapes`) : null,
          p.echeance ? h('span', { class: late ? 'bad' : '' }, (late ? 'en retard · ' : 'échéance ') + rel(p.echeance)) : null)),
      h('div', { class: 'pv' }, pct == null ? '—' : pct + ' %'),
      h('button', { class: 'btn icon ghost', title: 'Modifier', onclick: ev => { ev.stopPropagation(); projetForm(p, ctx); } }, icon('edit', 'sm'))),
    barre(pct),
    p.prochaine && p.etat !== 'fini' ? h('div', { class: 'pnext' }, h('span', null, 'Prochaine action'), p.prochaine) : null,
    isOpen ? detail(p, ctx) : null);
}

function detail(p, ctx) {
  const e = p.etapes || [];
  const save = async (etapes, extra = {}) => { await updItem('projets', 'items', p.id, Object.assign({ etapes, majLe: today() }, extra)); ctx.refresh(); };
  const champ = h('input', { id: 'pj-etape-' + p.id, placeholder: 'Nouvelle étape…', onkeydown: ev => { if (ev.key === 'Enter') ajouter(); } });
  const ajouter = () => { const titre = champ.value.trim(); if (titre) save([...e, { id: rid(), titre, fait: false }]); };
  const regle = h('input', { id: 'pj-pct-' + p.id, type: 'range', min: 0, max: 100, step: 5, value: p.progression ?? 0, style: { '--p': (p.progression ?? 0) + '%' },
    oninput: ev => { lu.textContent = ev.target.value + ' %'; ev.target.style.setProperty('--p', ev.target.value + '%'); },
    onchange: async ev => { await updItem('projets', 'items', p.id, { progression: +ev.target.value, majLe: today() }); ctx.refresh(); } });
  const lu = h('b', null, (p.progression ?? 0) + ' %');
  return h('div', { class: 'pd' },
    p.etat === 'fini' ? null : h('label', { class: 'f', style: { marginBottom: '10px' } },
      h('span', { style: { display: 'flex', justifyContent: 'space-between' } }, 'Avancement', lu), regle),
    e.length ? h('div', { class: 'list' }, e.map(x => h('div', { class: 'li' },
      h('button', { class: 'tick' + (x.fait ? ' done' : ''), title: x.fait ? 'Décocher' : 'Cocher',
        onclick: () => save(e.map(y => y.id === x.id ? Object.assign({}, y, { fait: !y.fait, faitLe: y.fait ? null : today() }) : y)) }),
      h('div', { class: 'main' }, h('div', { class: 't' + (x.fait ? ' done-t' : '') }, x.titre),
        x.fait && x.faitLe ? h('div', { class: 'm' }, 'fait le ' + dShort(x.faitLe)) : null),
      h('div', { class: 'acts' }, h('button', { class: 'btn icon ghost', title: 'Retirer cette étape', onclick: () => {
        save(e.filter(y => y.id !== x.id));
        toast('Étape retirée', { action: { label: 'Annuler', fn: () => save(e) } });
      } }, icon('x', 'sm'))))))
      : null,
    p.etat === 'fini' ? null : h('div', { class: 'row', style: { marginTop: '10px' } }, champ, h('button', { class: 'btn', onclick: ajouter }, icon('plus', 'sm'), 'Étape')),
    p.lien ? h('div', { class: 'notes hint' }, p.lien) : null,
    p.notes ? md(p.notes) : null,
    h('div', { class: 'notes hint' }, `Créé le ${p.creeLe || '—'}${p.majLe ? ' · mis à jour ' + rel(p.majLe) : ''}`));
}

function projetForm(p, ctx) {
  formModal({
    title: p ? 'Modifier le projet' : 'Nouveau projet',
    values: p ? Object.assign({}, p, { echeance: p.echeance || '', progression: p.progression ?? '', dev: p.dev || '' })
      : { nom: '', categorie: 'Pro', etat: 'cours', dev: 'mac', progression: '', prochaine: '', echeance: '', lien: '', notes: '' },
    fields: [
      { key: 'nom', label: 'Nom', required: true },
      { key: 'etat', label: 'État', type: 'seg', options: Object.entries(ETATS) },
      { key: 'dev', label: 'Développé sur', type: 'seg', options: Object.entries(DEV) },
      { key: 'categorie', label: 'Catégorie', type: 'list', options: CATS, half: true },
      { key: 'echeance', label: 'Échéance', type: 'date', half: true },
      { key: 'progression', label: 'Avancement (%)', type: 'number', step: 5, placeholder: 'à renseigner',
        hint: 'C\'est toi qui fixes l\'avancement. Les étapes ne sont qu\'une check-list.', show: v => v.etat !== 'fini' },
      { key: 'prochaine', label: 'Prochaine action', placeholder: 'la toute prochaine chose à faire' },
      { key: 'lien', label: 'Dossier ou lien', placeholder: 'chemin du dossier, adresse…' },
      { key: 'notes', label: 'Notes', type: 'textarea' },
    ],
    onSubmit: async v => {
      const nom = (v.nom || '').trim();
      if (!nom) throw new Error('Donne un nom au projet.');
      const pr = v.progression === '' || v.progression == null ? null : +v.progression;
      if (pr != null && !(pr >= 0 && pr <= 100)) throw new Error('L\'avancement va de 0 à 100.');
      const f = { nom, categorie: (v.categorie || '').trim(), etat: ETATS[v.etat] ? v.etat : 'cours', dev: DEV[v.dev] ? v.dev : null, progression: pr,
        prochaine: (v.prochaine || '').trim(), echeance: v.echeance || null, lien: (v.lien || '').trim(), notes: v.notes || '', majLe: today() };
      if (p) await updItem('projets', 'items', p.id, f);
      else await addItem('projets', 'items', Object.assign(f, { etapes: [], creeLe: today() }));
      toast(p ? 'Projet mis à jour' : `« ${nom} » ajouté`);
      ctx.refresh();
    },
    onDelete: p ? async () => {
      await delItem('projets', 'items', p.id);
      toast('Projet supprimé', { action: { label: 'Annuler', fn: async () => { const { id, ...reste } = p; await addItem('projets', 'items', reste); ctx.refresh(); } } });
      ctx.refresh();
    } : null,
  });
}
