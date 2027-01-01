/* Calendrier — mois : évènements des fichiers .ics déposés dans ~/Atrium/Agenda (un calendrier par fichier). Lecture seule. */
import { h, icon, iso, today, dLong, hm, monthLong, empty, parseDay } from '../ui.js';
import { get } from '../api.js';
import { dayType } from '../lib.js';

let cursor = null, sel = null;
let dayFor = null;   // date du dernier rendu, pour détecter un onglet laissé ouvert
let hidden = new Set();
try { hidden = new Set(JSON.parse(localStorage.getItem('bb-cal-hidden') || '[]')); } catch {}
const saveHidden = () => { try { localStorage.setItem('bb-cal-hidden', JSON.stringify([...hidden])); } catch {} };

export async function render(root, ctx) {
  const now = new Date();
  const curDay = iso(now);
  if (dayFor && dayFor !== curDay) { cursor = null; sel = null; }   // le jour a tourné depuis le dernier rendu : revenir sur aujourd'hui
  if (!cursor) cursor = new Date(now.getFullYear(), now.getMonth(), 1);
  if (!sel) sel = today();
  dayFor = curDay;
  const gridStart = new Date(cursor); gridStart.setDate(1 - ((cursor.getDay() + 6) % 7));
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridEnd.getDate() + 42);
  const data = await get(`/api/agenda?from=${gridStart.toISOString()}&to=${gridEnd.toISOString()}`);
  const layer = e => e.calendar;
  const visible = data.events.filter(e => !hidden.has(layer(e)));
  const layers = data.calendars.map(c => c.title);
  const colorOf = t => (data.calendars.find(c => c.title === t) || {}).color || 'var(--gray)';

  const eventsOn = d => {
    const a = new Date(d), b = new Date(d); b.setDate(b.getDate() + 1);
    return visible.filter(e => new Date(e.start) < b && new Date(e.end) > a)
      .sort((x, y) => (y.allDay - x.allDay) || x.start.localeCompare(y.start));
  };

  const move = k => { cursor = new Date(cursor.getFullYear(), cursor.getMonth() + k, 1); ctx.refresh(); };
  root.append(h('div', { class: 'head' },
    h('div', null, h('div', { class: 'eyebrow' }, 'Calendrier'), h('h1', null, monthLong(cursor.getMonth()) + ' ', h('em', null, String(cursor.getFullYear())))),
    h('div', { class: 'actions' },
      h('button', { class: 'btn icon', onclick: () => move(-1), title: 'Mois précédent' }, icon('left', 'sm')),
      h('button', { class: 'btn', onclick: () => { cursor = new Date(now.getFullYear(), now.getMonth(), 1); sel = today(); ctx.refresh(); } }, "Aujourd'hui"),
      h('button', { class: 'btn icon', onclick: () => move(1), title: 'Mois suivant' }, icon('right', 'sm')))));

  if (!data.calendars.length) root.append(h('div', { class: 'banner' }, icon('calendar'), 'Aucun calendrier : dépose un fichier .ics (Google, Outlook, Apple, école…) dans ~/Atrium/Agenda sur le serveur.'));

  root.append(h('div', { class: 'chips mb' }, layers.map(l => h('button', { class: 'chip', style: { opacity: hidden.has(l) ? .4 : 1 },
    onclick: () => { hidden.has(l) ? hidden.delete(l) : hidden.add(l); saveHidden(); ctx.refresh(); } }, h('i', { style: { background: colorOf(l) } }), l))));

  const cal = h('div', { class: 'cal' }, ['lun', 'mar', 'mer', 'jeu', 'ven', 'sam', 'dim'].map(d => h('div', { class: 'dow' }, d)));
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart); d.setDate(d.getDate() + i);
    const k = iso(d), evs = eventsOn(d), w = d.getDay();
    cal.append(h('div', { class: ['day', d.getMonth() !== cursor.getMonth() && 'out', (w === 0 || w === 6) && 'we', k === today() && 'today', k === sel && 'sel'].filter(Boolean).join(' '),
      onclick: () => { sel = k; ctx.refresh(); } },
      h('div', { class: 'n' }, h('b', null, String(d.getDate()))),
      evs.slice(0, 3).map(e => h('div', { class: 'pill', style: { '--c': e.color }, title: e.title },
        e.allDay ? '' : hm(e.start) + ' ', e.title)),
      evs.length > 3 ? h('div', { class: 'more' }, `+${evs.length - 3}`) : null));
  }

  const selDate = parseDay(sel), selEvs = eventsOn(selDate), dt = dayType(selDate);
  root.append(h('div', { class: 'grid' },
    h('div', { class: 's8' }, cal),
    h('div', { class: 'card s4', style: { alignSelf: 'start' } },
      h('div', { class: 'eyebrow' }, sel === today() ? "Aujourd'hui" : dt.label),
      h('div', { style: { font: '700 20px var(--sans)', margin: '4px 0 2px', textTransform: 'capitalize' } }, dLong(sel)),
      h('div', { class: 'hint', style: { marginBottom: '14px' } }, sel === today() ? dt.label : ''),
      selEvs.length ? h('div', null, selEvs.map(e => h('div', { class: 'ev' },
        h('div', { class: 'time' }, e.allDay ? 'Journée' : hm(e.start), e.allDay ? null : h('small', null, hm(e.end))),
        h('div', { class: 'bar', style: { '--c': e.color } }),
        h('div', null, h('div', { class: 't' }, e.title), h('div', { class: 'm' }, [e.detail, e.location, layer(e)].filter(Boolean).join(' · '))))))
        : empty('Rien de prévu', ''))));
}
