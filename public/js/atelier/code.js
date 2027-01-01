/* Atelier — éditeur de code léger (Python build123d, C++ Arduino), sans dépendance.
   Un textarea transparent posé sur un <pre> coloré (même police, mêmes marges) + numéros de ligne.
   Tab = 4 espaces (Maj+Tab retire), Entrée garde l'indentation, Ctrl/Cmd+S enregistre, Ctrl/Cmd+Entrée exécute.
   Rien n'est injecté en HTML brut : le texte est échappé avant coloration. */
import { h } from '../ui.js';

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const LANGUES = {
  python: {
    re: /(#[^\n]*)|("""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|\b(\d+(?:\.\d+)?)\b|\b(def|class|with|as|for|in|if|elif|else|return|import|from|while|and|or|not|lambda|True|False|None|try|except|finally|pass|break|continue|yield|global)\b|\b([A-Z][A-Za-z0-9]*)(?=\s*\()|([A-Za-z_]\w*)(?=\s*\()/g,
    cls: ['com', 'str', 'num', 'kw', 'typ', 'fn'],
  },
  cpp: {
    re: /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)|\b(0x[0-9A-Fa-f]+|\d+(?:\.\d+)?[UuLlFf]?)\b|(^\s*#\s*\w+[^\n]*)|\b(void|int|long|float|double|bool|char|byte|unsigned|const|static|return|if|else|for|while|do|switch|case|break|continue|true|false|HIGH|LOW|INPUT|OUTPUT|INPUT_PULLUP|uint8_t|uint16_t|uint32_t|int16_t|int32_t|String|struct|class|new|delete|auto|constexpr)\b|([A-Za-z_]\w*)(?=\s*\()/gm,
    cls: ['com', 'str', 'num', 'pre', 'kw', 'fn'],
  },
};

function colorer(txt, langue) {
  const L = LANGUES[langue]; let out = '', last = 0, m;
  L.re.lastIndex = 0;
  while ((m = L.re.exec(txt))) {
    if (!m[0]) { L.re.lastIndex++; continue; }
    out += esc(txt.slice(last, m.index));
    const i = m.slice(1).findIndex(x => x != null);
    out += `<span class="c-${L.cls[i]}">${esc(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + esc(txt.slice(last)) + '\n';
}

export function editeurCode({ valeur = '', langue = 'python', onChange, onSave, onRun, lectureSeule = false }) {
  const gout = h('div', { class: 'atl-code-g' });
  const pre = h('pre', { class: 'atl-code-hl', 'aria-hidden': 'true' });
  const ta = h('textarea', { class: 'atl-code-ta', spellcheck: false, autocapitalize: 'off', autocomplete: 'off', wrap: 'off', readOnly: lectureSeule });
  ta.value = valeur;
  const zone = h('div', { class: 'atl-code-z' }, pre, ta);
  const el = h('div', { class: 'atl-code' }, gout, zone);
  let erreur = null;
  const dessiner = () => {
    pre.innerHTML = colorer(ta.value, langue);
    const n = ta.value.split('\n').length;
    if (gout.childElementCount !== n || erreur != null) gout.replaceChildren(...Array.from({ length: n }, (_, i) => h('span', { class: i + 1 === erreur ? 'err' : '' }, String(i + 1))));
    sync();
  };
  const sync = () => { pre.scrollTop = ta.scrollTop; pre.scrollLeft = ta.scrollLeft; gout.scrollTop = ta.scrollTop; };
  ta.addEventListener('scroll', sync);
  ta.addEventListener('input', () => { dessiner(); onChange?.(ta.value); });
  ta.addEventListener('keydown', e => {
    e.stopPropagation();   // les raccourcis d'Atrium (1–9, N, M…) ne doivent pas partir pendant la frappe
    const mod = e.metaKey || e.ctrlKey;
    if (mod && e.key === 's') { e.preventDefault(); onSave?.(ta.value); return; }
    if (mod && e.key === 'Enter') { e.preventDefault(); onRun?.(ta.value); return; }
    if (lectureSeule) return;
    const { selectionStart: a, selectionEnd: b, value: v } = ta;
    if (e.key === 'Tab') {
      e.preventDefault();
      const debut = v.lastIndexOf('\n', a - 1) + 1;
      if (e.shiftKey) {
        const bloc = v.slice(debut, b).split('\n').map(l => l.replace(/^ {1,4}/, '')).join('\n');
        ta.setRangeText(bloc, debut, b, 'select');
      } else if (a !== b && v.slice(a, b).includes('\n')) {
        ta.setRangeText(v.slice(debut, b).split('\n').map(l => '    ' + l).join('\n'), debut, b, 'select');
      } else ta.setRangeText('    ', a, b, 'end');
      ta.dispatchEvent(new Event('input'));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const ligne = v.slice(v.lastIndexOf('\n', a - 1) + 1, a);
      let ind = (ligne.match(/^\s*/) || [''])[0];
      if (/[:{]\s*$/.test(ligne)) ind += '    ';
      ta.setRangeText('\n' + ind, a, b, 'end');
      ta.dispatchEvent(new Event('input'));
    }
  });
  dessiner();
  return {
    el,
    get valeur() { return ta.value; },
    set valeur(v) { ta.value = v; dessiner(); },
    erreur(n) { erreur = n; dessiner(); if (n) { const lh = parseFloat(getComputedStyle(ta).lineHeight) || 19; ta.scrollTop = Math.max(0, (n - 4) * lh); } },
    focus() { ta.focus(); },
  };
}
