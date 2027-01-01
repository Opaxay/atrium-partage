/* Réglages › Notifications — forme, moment et titre de chaque notification envoyée au téléphone (lib/notif.js, data/notifs.json).
   Par type : activée, emoji, modèle de titre et de texte avec des {variables}, priorité, moment d'envoi
   (direct, hors heures calmes, dans le résumé). Réglages généraux : préfixe du titre, heures calmes, heures du résumé.
   « Tester » enregistre puis envoie l'exemple du type tout de suite. Bas de page : file d'attente et dernières notifications. */
import { h, toast, seg } from '../ui.js';
import { get, send } from '../api.js';

const TIMING = [['direct', 'Tout de suite'], ['calme', 'Hors heures calmes'], ['resume', 'Dans le résumé']];
const PRIO = [[1, '1 · très discrète (sans son)'], [2, '2 · discrète'], [3, '3 · normale'], [4, '4 · importante'], [5, '5 · urgente']];
const STATUTS = { 'envoyée': 'champ', 'essai envoyé': 'champ', 'coupée': 'mut', 'échec': 'bad', 'échec de l\'essai': 'bad', 'ntfy non réglé': 'bad' };
const remplir = (m, v) => String(m || '').replace(/\{(\w+)\}/g, (_, k) => v[k] == null ? '' : String(v[k])).replace(/[ \t]{2,}/g, ' ').trim();
const court = iso => new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

let ouvert = null;   // type dont l'éditeur est déplié

export async function render(root) {
  let v;
  try { v = await get('/api/notifs'); }
  catch { root.append(h('div', { class: 'card' }, h('p', { class: 'hint' }, 'Réglage disponible seulement sur le serveur Atrium.'))); return; }
  const conf = structuredClone(v.conf);
  let modifie = false;
  const etats = [h('span', { class: 'hint' }), h('span', { class: 'hint' })];   // à côté des deux boutons Enregistrer
  const afficher = (txt, cls) => etats.forEach(e => { e.textContent = txt; e.className = cls; });
  const marquer = () => { modifie = true; afficher('Modifications non enregistrées', 'hint bad'); };

  const enregistrer = async (silence) => {
    v = await send('PUT', '/api/notifs', conf);
    Object.assign(conf, structuredClone(v.conf));
    modifie = false; afficher('Enregistré', 'hint');
    if (!silence) toast('Notifications enregistrées');
  };
  const btnSave = () => h('button', { class: 'btn pri', onclick: () => enregistrer().catch(e => toast(e.message, { bad: true })) }, 'Enregistrer');

  /* ---------- réglages généraux ---------- */
  const g = conf.global;
  const heures = h('div', { class: 'chips' });
  const dessinerHeures = () => heures.replaceChildren(...g.resume.map(x => h('span', { class: 'chip' }, x,
    h('button', { type: 'button', class: 'btn icon ghost', title: 'Retirer', style: { height: '20px', width: '20px', marginLeft: '4px' },
      onclick: () => { g.resume = g.resume.filter(y => y !== x); dessinerHeures(); marquer(); } }, '×'))),
    ...(g.resume.length ? [] : [h('span', { class: 'hint' }, 'aucune heure : rien n\'est regroupé')]));
  dessinerHeures();
  const nouvelleHeure = h('input', { type: 'time', step: 60, style: { maxWidth: '130px' } });
  const general = h('div', { class: 'card s12' },
    h('div', { class: 'ch' }, h('h3', null, 'Notifications'),
      h('span', { class: 'tag' + (v.actif ? ' champ' : ' bad') }, v.actif ? 'ntfy relié' : 'ntfy non réglé sur le serveur')),
    h('div', { class: 'form' },
      h('div', { class: 'row' },
        h('label', { class: 'f' }, 'Début de chaque titre',
          h('input', { value: g.prefixe, placeholder: 'vide = rien', oninput: e => { g.prefixe = e.target.value; marquer(); majApercus(); } })),
        h('label', { class: 'f', style: { flex: '0 0 auto' } }, 'Heures calmes : de',
          h('input', { type: 'time', step: 60, value: g.calme.debut, onchange: e => { g.calme.debut = e.target.value; marquer(); } })),
        h('label', { class: 'f', style: { flex: '0 0 auto' } }, 'à',
          h('input', { type: 'time', step: 60, value: g.calme.fin, onchange: e => { g.calme.fin = e.target.value; marquer(); } }))),
      h('p', { class: 'hint', style: { margin: 0 } },
        `« Hors heures calmes » : pendant ces heures, la notification attend et part à la fin (au-delà de 3, elles partent en une seule). `
        + (v.calmeMaintenant ? `Il est ${v.heure} : heures calmes en ce moment.` : `Il est ${v.heure}.`)),
      h('div', { class: 'f' }, 'Heures du résumé', h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' } }, heures,
        nouvelleHeure, h('button', { class: 'btn', onclick: () => {
          const x = nouvelleHeure.value; if (!x || g.resume.includes(x)) return;
          g.resume = [...g.resume, x].sort(); nouvelleHeure.value = ''; dessinerHeures(); marquer();
        } }, 'Ajouter'))),
      h('p', { class: 'hint', style: { margin: 0 } }, '« Dans le résumé » : la notification attend la prochaine heure de résumé, puis toutes partent regroupées.'),
      h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center' } }, btnSave(), etats[0])));

  /* ---------- un type ---------- */
  const apercus = [];
  function majApercus() { for (const f of apercus) f(); }
  const ligneType = (id) => {
    const t = conf.types[id], cat = v.catalogue[id];
    const exemple = Object.assign({ titre: cat.vars.titre || '', texte: cat.vars.texte || '' }, cat.vars);
    const apercuT = h('div', { class: 't', style: { fontWeight: 600 } }), apercuX = h('div', { class: 'm' });
    const maj = () => {
      apercuT.textContent = (g.prefixe + (t.emoji ? t.emoji + ' ' : '') + (remplir(t.titre, exemple) || '(titre vide)')).trim();
      apercuX.textContent = remplir(t.texte, exemple) || '(texte vide)';
    };
    apercus.push(maj); maj();
    const actif = h('input', { type: 'checkbox', checked: t.actif, title: 'Activée', onchange: e => { t.actif = e.target.checked; ligne.style.opacity = t.actif ? 1 : .55; marquer(); } });
    let dernierChamp = null;
    const champ = (cle, props) => {
      const el = h(props.tag || 'input', Object.assign({ value: t[cle], oninput: e => { t[cle] = e.target.value; marquer(); maj(); }, onfocus: e => { dernierChamp = [e.target, cle]; } }, props.attrs || {}));
      if (props.tag === 'textarea') el.value = t[cle];
      return el;
    };
    const titre = champ('titre', { attrs: { placeholder: cat.titre } });
    const texte = champ('texte', { tag: 'textarea', attrs: { rows: 2, placeholder: cat.texte, style: { minHeight: '56px' } } });
    const emoji = champ('emoji', { attrs: { placeholder: 'aucun', maxLength: 8, style: { maxWidth: '90px', textAlign: 'center' } } });
    dernierChamp = [titre, 'titre'];
    const prio = h('select', { onchange: e => { t.priorite = +e.target.value; marquer(); } }, PRIO.map(([n, l]) => h('option', { value: n, selected: t.priorite === n }, l)));
    const vars = h('div', { class: 'chips' }, Object.keys(exemple).map(k => h('button', { type: 'button', class: 'chip', title: 'Insérer dans le dernier champ',
      onclick: () => {
        const [el, cle] = dernierChamp; const pos = el.selectionStart ?? el.value.length;
        el.value = el.value.slice(0, pos) + `{${k}}` + el.value.slice(el.selectionEnd ?? pos); t[cle] = el.value; el.focus(); marquer(); maj();
      } }, `{${k}}`)));
    const editeur = h('div', { class: 'form', style: { padding: '6px 0 14px 34px', display: ouvert === id ? '' : 'none' } },
      h('div', { class: 'row' }, h('label', { class: 'f', style: { flex: '0 0 auto' } }, 'Emoji', emoji), h('label', { class: 'f' }, 'Titre', titre), h('label', { class: 'f', style: { flex: '0 0 auto' } }, 'Priorité', prio)),
      h('label', { class: 'f' }, 'Texte', texte),
      h('div', { class: 'f' }, 'Variables (clic = insérer)', vars),
      h('div', { style: { display: 'flex', gap: '8px' } },
        h('button', { class: 'btn', onclick: () => { Object.assign(t, { titre: cat.titre, texte: cat.texte, emoji: '', priorite: cat.priorite });
          titre.value = t.titre; texte.value = t.texte; emoji.value = ''; prio.value = t.priorite; marquer(); maj(); } }, 'Rétablir le modèle d\'origine')));
    const tester = h('button', { class: 'btn sm', onclick: async () => {
      tester.disabled = true;
      try { if (modifie) await enregistrer(true); const r = await send('POST', '/api/notifs/essai', { type: id }); toast(r.ok ? 'Essai envoyé : ' + r.titre : 'L\'essai n\'est pas parti', { bad: !r.ok }); }
      catch (e) { toast(e.message, { bad: true }); }
      tester.disabled = false;
    } }, 'Tester');
    const ligne = h('div', { style: { opacity: t.actif ? 1 : .55 } },
      h('div', { class: 'li', style: { alignItems: 'center', gap: '12px', flexWrap: 'wrap' } },
        actif,
        h('div', { class: 'main', style: { cursor: 'pointer', minWidth: '220px' }, onclick: () => { ouvert = ouvert === id ? null : id; editeur.style.display = ouvert === id ? '' : 'none'; } },
          h('div', { class: 'hint', style: { marginBottom: '3px' } }, cat.nom), apercuT, apercuX),
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          h('div', { title: 'Moment d\'envoi' }, seg(TIMING, t.timing, x => { t.timing = x; marquer(); })),
          h('button', { class: 'btn sm', onclick: () => { ouvert = ouvert === id ? null : id; editeur.style.display = ouvert === id ? '' : 'none'; } }, 'Modifier'),
          tester)),
      editeur);
    return ligne;
  };

  const groupes = {};
  for (const id of Object.keys(v.catalogue)) (groupes[v.catalogue[id].groupe] ||= []).push(id);
  const types = h('div', { class: 'card s12' },
    h('div', { class: 'ch' }, h('h3', null, 'Par type'), h('span', { class: 'sub' }, '— clic sur une ligne pour modifier titre, texte, emoji et priorité')),
    ...Object.entries(groupes).flatMap(([gr, ids]) => [h('div', { class: 'group-t', style: { marginTop: '14px' } }, gr), h('div', { class: 'list' }, ids.map(ligneType))]),
    h('div', { style: { display: 'flex', gap: '10px', alignItems: 'center', marginTop: '14px' } }, btnSave(), etats[1]));

  /* ---------- file d'attente et historique ---------- */
  const ligneJ = x => h('div', { class: 'li', style: { padding: '8px 0' } },
    h('div', { class: 'main' }, h('div', { class: 't' }, x.titre), h('div', { class: 'm' }, x.texte ? h('span', null, x.texte) : null, h('span', null, court(x.le)))),
    x.statut ? h('span', { class: 'tag ' + (STATUTS[x.statut] || 'mut') }, x.statut) : h('span', { class: 'tag mut' }, x.mode === 'resume' ? 'résumé' : 'heures calmes'));
  const file = h('div', { class: 'card s5' }, h('div', { class: 'ch' }, h('h3', null, 'En attente'), h('span', { class: 'sub' }, String(v.file.length))),
    v.file.length ? h('div', { class: 'list' }, v.file.slice().reverse().map(ligneJ)) : h('p', { class: 'hint' }, 'Rien en attente.'));
  const hist = h('div', { class: 'card s7' }, h('div', { class: 'ch' }, h('h3', null, 'Dernières notifications')),
    v.journal.length ? h('div', { class: 'list' }, v.journal.slice(0, 25).map(ligneJ)) : h('p', { class: 'hint' }, 'Aucune depuis la mise en place de cet écran.'));

  root.append(h('div', { class: 'grid' }, general, types, file, hist));
}

