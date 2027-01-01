/* Atelier — panneau plein écran (CAO, circuits). Bloque les raccourcis d'Atrium tant qu'il est ouvert,
   se ferme avec Échap (hors saisie), au changement d'onglet et si le serveur devient injoignable.
   Clavier : les touches nées dans le panneau sont arrêtées sur le panneau lui-même (les champs du panneau les reçoivent
   d'abord) ; celles nées ailleurs (focus sur la page) sont arrêtées dès la capture sur window. app.js (écoute sur document)
   ne voit donc plus rien. Une fenêtre d'Atrium ouverte par-dessus (confirmation, formulaire) garde ses touches. */
import { h, icon } from '../ui.js';

export function panneau({ classe = '', badge, titre, sousTitre, actions = [], corps, onKey, onClose }) {
  const ov = h('div', { class: 'atl-ov ' + classe, role: 'dialog', 'aria-label': titre },
    h('header', { class: 'atl-ov-h' },
      h('span', { class: 'atl-ov-badge' }, badge),
      h('div', { class: 'atl-ov-t' }, h('b', null, titre), sousTitre ? h('span', null, sousTitre) : null),
      h('div', { class: 'atl-ov-a' }, actions, h('button', { class: 'atl-ib', title: 'Fermer (Échap)', onclick: () => fermer() }, icon('x', 'sm')))),
    corps);
  const traiter = e => {
    const saisie = /INPUT|TEXTAREA|SELECT/.test(e.target?.tagName || '') || e.target?.isContentEditable;
    if (e.key === 'Escape' && !saisie) { e.preventDefault(); fermer(); return; }
    if (!saisie) onKey?.(e);
  };
  const dehors = e => {
    if (document.querySelector('.ov') || ov.contains(e.target)) return;
    e.stopPropagation(); traiter(e);
  };
  ov.addEventListener('keydown', e => { if (document.querySelector('.ov')) return; e.stopPropagation(); traiter(e); });
  const coupure = () => fermer();
  let ferme = false;
  function fermer() {
    if (ferme) return; ferme = true;
    removeEventListener('keydown', dehors, true);
    removeEventListener('hashchange', coupure); removeEventListener('atrium:coupure', coupure);
    document.documentElement.classList.remove('atl-plein');
    ov.remove();
    onClose?.();
  }
  addEventListener('keydown', dehors, true);
  addEventListener('hashchange', coupure); addEventListener('atrium:coupure', coupure);
  document.documentElement.classList.add('atl-plein');
  document.body.append(ov);
  return { ov, fermer };
}
