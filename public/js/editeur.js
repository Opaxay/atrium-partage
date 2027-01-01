/* Atrium — éditeur Markdown en rendu direct (façon Obsidian « Live Preview »), sans dépendance.
   Le texte est une liste de lignes ; chaque ligne est un bloc rendu (titres, listes, cases, citations, code en ligne, liens [[ ]]…),
   sauf les blocs de code ``` et l'en-tête YAML qui forment un seul bloc. Le bloc où se trouve le curseur montre le Markdown brut
   dans UN textarea unique (jamais recréé : le clavier de l'iPhone reste ouvert quand on passe d'une ligne à l'autre).
   Entrée / Retour arrière / flèches / Tab déplacent ce textarea de ligne en ligne. Rien n'est jamais injecté en HTML :
   tout passe par textContent, les liens web s'ouvrent dans un nouvel onglet (rel=noopener noreferrer).
   Options : contenu, rw, liens (cible → chemin | null), onChange(), onLien(cible | { chemin }), brut(chemin) → url d'aperçu. */
import { h } from './ui.js';

const IMG = /\.(png|jpe?g|gif|webp|avif|bmp|svg|heic)$/i;
const RE_FENCE = /^\s*(```+|~~~+)(.*)$/;
const RE_TACHE = /^(\s*)([-*+]|\d+[.)])(\s+)\[([ xX])\](\s?)(.*)$/;
const RE_PUCE = /^(\s*)([-*+])(\s+)(.*)$/;
const RE_NUM = /^(\s*)(\d+[.)])(\s+)(.*)$/;
const RE_TITRE = /^(#{1,6})(\s+)(.*)$/;
const RE_HR = /^\s*([-*_])(\s*\1){2,}\s*$/;
const RE_CITE = /^(\s*>+)(\s?)(.*)$/;
const RE_TABLE = /^\s*\|.*\|\s*$/;
const WEB = /^(https?:|mailto:)/i;

/* motifs en ligne, par priorité (à position égale, le premier gagne) */
const MOTIFS = [
  ['code', /`([^`\n]+)`/g],
  ['wiki', /(!?)\[\[([^\[\]\n]+?)\]\]/g],
  ['md', /(!?)\[([^\]\n]*)\]\(([^)\s]+)(?:\s+"[^"\n]*")?\)/g],
  ['gras', /(\*\*|__)(?=\S)([^\n]*?\S)\1/g],
  ['barre', /~~(?=\S)([^\n]*?\S)~~/g],
  ['surl', /==(?=\S)([^\n]*?\S)==/g],
  ['ital', /(?<!\*)\*(?=[^\s*])([^\n*]*?[^\s*])\*(?!\*)|(?<![\w_])_(?=[^\s_])([^\n_]*?[^\s_])_(?![\w_])/g],
  ['url', /\bhttps?:\/\/[^\s<>()[\]]+[^\s<>()[\].,;:!?'"]/g],
  ['tag', /(^|\s)#([\p{L}\p{N}_\-/]*\p{L}[\p{L}\p{N}_\-/]*)/gu],
];

export function editeur(o) {
  let lignes = String(o.contenu ?? '').replace(/\r\n?/g, '\n').split('\n');
  let liens = o.liens || {};
  let actif = null;          // bloc édité { d, f, type }
  let source = null;         // textarea du mode source (null = rendu direct)
  let tBlur = null;
  const rw = !!o.rw;
  const corps = h('div', { class: 'ed-corps' });
  const el = h('div', { class: 'ed' + (rw ? '' : ' ed-lecture') }, corps);
  const change = () => o.onChange?.();

  /* ---------- blocs ---------- */
  function blocs() {
    const out = [];
    let i = 0;
    if (lignes[0] === '---') {
      const j = lignes.indexOf('---', 1);
      if (j > 0) { out.push({ d: 0, f: j, type: 'fm' }); i = j + 1; }
    }
    while (i < lignes.length) {
      const m = lignes[i].match(RE_FENCE);
      if (m) {
        let j = i + 1;
        while (j < lignes.length && !(lignes[j].trim().startsWith(m[1]) && !lignes[j].trim().slice(m[1].length).trim())) j++;
        const f = Math.min(j, lignes.length - 1);
        out.push({ d: i, f, type: 'code', lang: m[2].trim() });
        i = f + 1;
        continue;
      }
      out.push({ d: i, f: i, type: 'l' });
      i++;
    }
    return out;
  }

  /* ---------- rendu en ligne (chaque morceau de texte garde sa colonne d'origine : data-o) ---------- */
  const txt = (s, o0) => h('span', { 'data-o': o0 }, s);
  function enLigne(parent, s, base) {
    let i = 0;
    while (i < s.length) {
      let best = null;
      for (const [k, re] of MOTIFS) {
        re.lastIndex = i;
        const m = re.exec(s);
        if (m && (!best || m.index < best.m.index)) best = { k, m };
      }
      if (!best) break;
      let { k, m } = best;
      let debut = m.index;
      if (k === 'tag' && m[1]) debut += m[1].length;
      if (debut > i) parent.append(txt(s.slice(i, debut), base + i));
      const fin = m.index + m[0].length;
      parent.append(element(k, m, base + debut, base + m.index));
      i = fin;
    }
    if (i < s.length || !s.length) parent.append(txt(s.slice(i), base + i));
  }
  function element(k, m, o0, oM) {
    if (k === 'code') return h('code', { class: 'ed-ic' }, txt(m[1], o0 + 1));
    if (k === 'gras') { const e = h('strong'); enLigne(e, m[2], o0 + m[1].length); return e; }
    if (k === 'barre') { const e = h('s'); enLigne(e, m[1], o0 + 2); return e; }
    if (k === 'surl') { const e = h('mark', { class: 'ed-mark' }); enLigne(e, m[1], o0 + 2); return e; }
    if (k === 'ital') { const e = h('em'); enLigne(e, m[1] ?? m[2], o0 + 1); return e; }
    if (k === 'tag') return h('span', { class: 'ed-tag' }, txt('#' + m[2], o0));
    if (k === 'url') return lienWeb(m[0], m[0]);
    if (k === 'wiki') {
      const brut = m[2];
      const [cibleAncre, alias] = brut.split('|');
      const cible = cibleAncre.split(/[#^]/)[0].trim();
      const r = liens[cible];
      if (m[1] && r && IMG.test(r) && o.brut) return h('img', { class: 'ed-img', src: o.brut(r), alt: cible, loading: 'lazy' });
      const vu = alias != null ? alias : cibleAncre.replace(/#/g, ' › ').trim();
      return h('a', { class: 'wl' + (r === null ? ' absent' : ''), href: '#', title: r || (r === null ? 'Note à créer : ' + cible : cible),
        onclick: e => { e.preventDefault(); e.stopPropagation(); o.onLien?.(cible || cibleAncre.trim()); } }, (m[1] ? '↪ ' : '') + (vu || cible));
    }
    if (k === 'md') {
      const [, bang, lib, url] = m;
      if (WEB.test(url)) return lienWeb(bang ? 'image : ' + (lib || url) : (lib || url), url);
      if (/^[a-z][\w+.-]*:/i.test(url)) return txt(m[0], oM);   // autre schéma (javascript:…) : texte brut
      let chemin = url;
      try { chemin = decodeURIComponent(url); } catch {}
      if (bang && IMG.test(chemin) && o.resoudreChemin && o.brut) return h('img', { class: 'ed-img', src: o.brut(o.resoudreChemin(chemin)), alt: lib, loading: 'lazy' });
      return h('a', { class: 'wl', href: '#', title: chemin, onclick: e => { e.preventDefault(); e.stopPropagation(); o.onLien?.({ chemin }); } }, lib || chemin);
    }
    return txt(m[0], oM);
  }
  const lienWeb = (lib, url) => h('a', { class: 'ed-web', href: url, target: '_blank', rel: 'noopener noreferrer', onclick: e => e.stopPropagation() }, lib);

  const retrait = s => { let n = 0; for (const c of s) n += c === '\t' ? 4 : 1; return n; };

  /* ---------- rendu d'un bloc ---------- */
  function rendu(b) {
    let e;
    if (b.type === 'code' || b.type === 'fm') {
      const corpsCode = lignes.slice(b.d + 1, b.type === 'fm' || (b.f > b.d && RE_FENCE.test(lignes[b.f])) ? b.f : b.f + 1);
      const pre = h('pre', { class: b.type === 'fm' ? 'ed-fm' : 'ed-code' },
        corpsCode.map((l, k) => h('span', { 'data-l': b.d + 1 + k }, txt(l, 0), '\n')));
      e = h('div', { class: 'ed-b ed-bcode', 'data-l': b.d }, b.lang ? h('span', { class: 'ed-lang' }, b.lang) : b.type === 'fm' ? h('span', { class: 'ed-lang' }, 'propriétés') : null, pre);
    } else {
      const s = lignes[b.d], l = b.d;
      let m;
      if (!s.trim()) e = h('div', { class: 'ed-b ed-vide' }, txt('', 0));
      else if ((m = s.match(RE_TITRE))) { e = h('div', { class: 'ed-b ed-h' + m[1].length }); enLigne(e, m[3], m[1].length + m[2].length); }
      else if (RE_HR.test(s)) e = h('div', { class: 'ed-b ed-hr' }, h('hr'));
      else if ((m = s.match(RE_TACHE))) {
        const fait = m[4] !== ' ';
        const pos = m[1].length + m[2].length + m[3].length + 1;
        const cb = h('input', { type: 'checkbox', checked: fait, disabled: !rw, onclick: ev => ev.stopPropagation(),
          onchange: ev => { lignes[l] = s.slice(0, pos) + (ev.target.checked ? 'x' : ' ') + s.slice(pos + 1); const n = rendu(b); e.replaceWith(n); change(); } });
        const t = h('div', { class: 'ed-txt' + (fait ? ' ed-fait' : '') });
        enLigne(t, m[6], s.length - m[6].length);
        e = h('div', { class: 'ed-b ed-li', style: { paddingLeft: retrait(m[1]) * .45 + 'em' } }, h('span', { class: 'ed-puce ed-case' }, cb), t);
      } else if ((m = s.match(RE_PUCE)) || (m = s.match(RE_NUM))) {
        const num = /\d/.test(m[2]);
        const t = h('div', { class: 'ed-txt' });
        enLigne(t, m[4], s.length - m[4].length);
        e = h('div', { class: 'ed-b ed-li', style: { paddingLeft: retrait(m[1]) * .45 + 'em' } }, h('span', { class: 'ed-puce' + (num ? ' ed-num' : '') }, num ? m[2] : '•'), t);
      } else if ((m = s.match(RE_CITE))) { e = h('div', { class: 'ed-b ed-cite' }); enLigne(e, m[3], m[1].length + m[2].length); }
      else if (RE_TABLE.test(s)) { e = h('div', { class: 'ed-b ed-table' + (/^\s*\|[\s:|-]+\|\s*$/.test(s) ? ' ed-sep' : '') }); enLigne(e, s, 0); }
      else { e = h('div', { class: 'ed-b' }); enLigne(e, s, 0); }
      e.dataset.l = l;
    }
    if (rw) {
      e.addEventListener('mousedown', ev => { if (!ev.target.closest('a, input')) ev.preventDefault(); });
      e.addEventListener('click', ev => {
        if (ev.target.closest('a, input') || window.getSelection()?.toString()) return;
        const p = position(ev, b);
        activer(p.l, p.c);
      });
    }
    return e;
  }

  /* clic → ligne et colonne dans le Markdown brut */
  function position(ev, b) {
    let node = null, off = 0;
    if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(ev.clientX, ev.clientY); node = p?.offsetNode; off = p?.offset || 0; }
    else if (document.caretRangeFromPoint) { const r = document.caretRangeFromPoint(ev.clientX, ev.clientY); node = r?.startContainer; off = r?.startOffset || 0; }
    if (node && node.nodeType === 3) {
      const sp = node.parentElement?.closest('[data-o]'), lg = sp?.closest('[data-l]');
      if (sp && lg && el.contains(sp)) return { l: +lg.dataset.l, c: +sp.dataset.o + off };
    }
    return { l: b.type === 'l' ? b.d : b.f, c: Infinity };
  }

  /* ---------- le textarea unique ---------- */
  const ta = h('textarea', { class: 'ed-ta', rows: 1, spellcheck: true, autocapitalize: 'sentences' });
  const typeTa = () => {
    const s = ta.value.split('\n')[0];
    const m = s.match(RE_TITRE);
    ta.className = 'ed-ta' + (actif && actif.type !== 'l' ? ' ed-ta-code' : m ? ' ed-h' + m[1].length : RE_CITE.test(s) ? ' ed-cite' : '');
  };
  const ajuster = () => { ta.style.height = '0px'; ta.style.height = ta.scrollHeight + 'px'; };

  function placer(l, c) {
    l = Math.max(0, Math.min(l, lignes.length - 1));
    const bs = blocs();
    const b = bs.find(x => l >= x.d && l <= x.f) || bs[bs.length - 1];
    actif = b;
    for (const ch of [...corps.children]) if (ch !== ta) ch.remove();
    if (!ta.isConnected) corps.append(ta);
    for (const x of bs) { if (x === b) continue; const r = rendu(x); if (x.d < b.d) corps.insertBefore(r, ta); else corps.append(r); }
    ta.value = lignes.slice(b.d, b.f + 1).join('\n');
    let pos = 0;
    for (let k = b.d; k < l; k++) pos += lignes[k].length + 1;
    pos += Math.min(c, lignes[l].length);
    typeTa(); ajuster();
    ta.setSelectionRange(pos, pos);
    return pos;
  }
  function activer(l, c) {
    if (!rw || source) return;
    clearTimeout(tBlur);
    const pos = placer(l, c);
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(pos, pos);
    const r = ta.getBoundingClientRect();
    if (r.top < 60 || r.bottom > innerHeight - 40) ta.scrollIntoView({ block: 'nearest' });
  }
  function dessiner() {
    actif = null;
    corps.replaceChildren(...blocs().map(rendu));
  }

  ta.addEventListener('blur', () => { clearTimeout(tBlur); tBlur = setTimeout(() => { if (document.activeElement !== ta && ta.isConnected && !source) dessiner(); }, 220); });
  ta.addEventListener('focus', () => clearTimeout(tBlur));
  ta.addEventListener('input', () => {
    const b = actif;
    if (!b) return;
    const nv = ta.value.split('\n'), ancien = b.f - b.d + 1;
    lignes.splice(b.d, ancien, ...nv);
    b.f = b.d + nv.length - 1;
    if ((b.type === 'l' && nv.length > 1) || (b.type !== 'l' && nv.length !== ancien)) {
      const avant = ta.value.slice(0, ta.selectionStart).split('\n');
      placer(b.d + avant.length - 1, avant[avant.length - 1].length);
    } else { typeTa(); ajuster(); }
    change();
  });
  // insertion qui garde l'historique d'annulation quand le navigateur le permet
  const inserer = t => { if (!document.execCommand?.('insertText', false, t)) { ta.setRangeText(t, ta.selectionStart, ta.selectionEnd, 'end'); ta.dispatchEvent(new Event('input')); } };
  const uneLigneVisuelle = () => ta.scrollHeight <= parseFloat(getComputedStyle(ta).lineHeight) * 1.6;

  ta.addEventListener('keydown', e => {
    if (e.isComposing || e.keyCode === 229 || !actif) return;
    const v = ta.value, s = ta.selectionStart, f = ta.selectionEnd, b = actif;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && /^[bi]$/i.test(e.key)) {
      e.preventDefault();
      const w = e.key.toLowerCase() === 'b' ? '**' : '*';
      inserer(w + v.slice(s, f) + w);
      ta.setSelectionRange(s + w.length, f + w.length);
      return;
    }
    if (e.key === 'Escape') { e.preventDefault(); ta.blur(); return; }
    if (b.type !== 'l') {   // bloc de code : comportement natif, on ne sort qu'aux extrémités
      if (e.key === 'ArrowUp' && s === 0 && b.d > 0) { e.preventDefault(); activer(b.d - 1, Infinity); }
      else if (e.key === 'ArrowDown' && s === v.length && b.f < lignes.length - 1) { e.preventDefault(); activer(b.f + 1, 0); }
      else if (e.key === 'Tab') { e.preventDefault(); inserer('\t'); }
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const avant = v.slice(0, s), apres = v.slice(f);
      const m = avant.match(/^(\s*)([-*+]|(\d+)([.)]))(\s+)(\[[ xX]\]\s?)?/);
      if (m && !avant.slice(m[0].length).trim() && !apres.trim()) {   // élément vide : on sort de la liste
        lignes[b.d] = m[1].length ? m[1].replace(/^(\t| {1,4})/, '') + avant.slice(m[1].length) : '';
        if (!m[1].length) { activer(b.d, 0); change(); return; }
        activer(b.d, lignes[b.d].length); change(); return;
      }
      let pre = '';
      if (m) pre = m[1] + (m[3] ? (+m[3] + 1) + m[4] : m[2]) + ' ' + (m[6] ? '[ ] ' : '');
      else { const q = avant.match(/^(\s*>+\s?)/); if (q && avant.slice(q[0].length).trim()) pre = q[1]; }
      lignes.splice(b.d, 1, avant, pre + apres);
      activer(b.d + 1, pre.length); change();
    } else if (e.key === 'Backspace' && s === 0 && f === 0 && b.d > 0) {
      e.preventDefault();
      const bs = blocs(), prec = bs.find(x => b.d - 1 >= x.d && b.d - 1 <= x.f);
      if (prec && prec.type !== 'l') { activer(b.d - 1, Infinity); return; }
      const p = lignes[b.d - 1];
      lignes.splice(b.d - 1, 2, p + v);
      activer(b.d - 1, p.length); change();
    } else if (e.key === 'Delete' && s === v.length && f === s && b.f < lignes.length - 1) {
      e.preventDefault();
      const bs = blocs(), suiv = bs.find(x => b.f + 1 >= x.d && b.f + 1 <= x.f);
      if (suiv && suiv.type !== 'l') return;
      lignes.splice(b.d, 2, v + lignes[b.d + 1]);
      activer(b.d, v.length); change();
    } else if (e.key === 'ArrowUp' && s === f && b.d > 0 && (s === 0 || uneLigneVisuelle()) && !e.shiftKey) {
      e.preventDefault(); activer(b.d - 1, s);
    } else if (e.key === 'ArrowDown' && s === f && b.f < lignes.length - 1 && (s === v.length || uneLigneVisuelle()) && !e.shiftKey) {
      e.preventDefault(); activer(b.f + 1, s);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      if (RE_PUCE.test(v) || RE_NUM.test(v) || e.shiftKey) {
        const nv = e.shiftKey ? v.replace(/^(\t| {1,4})/, '') : '\t' + v;
        const d = nv.length - v.length;
        lignes[b.d] = nv;
        activer(b.d, Math.max(0, s + d)); change();
      } else inserer('\t');
    }
  });

  // clic sous le texte (zone vide) : on écrit à la fin
  el.addEventListener('click', ev => { if (rw && !source && (ev.target === el || ev.target === corps)) activer(lignes.length - 1, Infinity); });

  dessiner();

  return {
    el,
    valeur: () => source ? source.value : lignes.join('\n'),
    setLiens(m) { liens = m || {}; if (!source && !ta.isConnected) dessiner(); },
    remplacer(texte, m) {
      if (m) liens = m;
      lignes = String(texte).replace(/\r\n?/g, '\n').split('\n');
      if (source) { source.value = lignes.join('\n'); return; }
      const enCours = ta.isConnected && document.activeElement === ta && actif;
      if (enCours) activer(Math.min(actif.d, lignes.length - 1), ta.selectionStart); else dessiner();
    },
    /* mode source : tout le Markdown dans un seul champ (grosses sélections, copier-coller de plusieurs lignes) */
    source(on) {
      if (on && !source) {
        source = h('textarea', { class: 'ed-source', spellcheck: true, readOnly: !rw, oninput: () => { lignes = source.value.split('\n'); change(); } });
        source.value = lignes.join('\n');
        corps.replaceChildren(source);
        const aj = () => { source.style.height = '0px'; source.style.height = Math.max(source.scrollHeight, 320) + 'px'; };
        source.addEventListener('input', aj); requestAnimationFrame(aj);
      } else if (!on && source) { lignes = source.value.split('\n'); source = null; dessiner(); }
      return !!source;
    },
    commencer() { if (rw) activer(lignes.length - 1, Infinity); },
  };
}
