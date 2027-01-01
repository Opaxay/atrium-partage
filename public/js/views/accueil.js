/* Accueil — vue d'ensemble de la journée. */
import { h, icon, eur, num, today, dLong, dShort, rel, hm, iso, ym, empty, toast } from '../ui.js';
import { get, doc, updItem, send } from '../api.js';
import { CONFIG } from '../config.js';
import { sparkline } from '../charts.js';
import { dayType, monthly, topTodos, CAT_COLORS } from '../lib.js';

export async function render(root, ctx) {
  const now = new Date(), t = today();
  const end = new Date(now); end.setDate(end.getDate() + 2); end.setHours(23, 59, 59);
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const [arg, todo, epa, sport, ag, col, prop, regl] = await Promise.all([
    get('/api/argent'), doc('todo'), doc('epargne'), doc('sport'),
    get(`/api/agenda?from=${start.toISOString()}&to=${end.toISOString()}`).catch(() => ({ events: [] })),
    doc('colis').catch(() => ({ items: [] })),
    doc('propositions').catch(() => ({ items: [] })),
    doc('reglages').catch(() => ({})),
  ]);

  const rows = arg.rows, last = rows.at(-1);
  const mon = monthly(rows), curKey = ym(t);
  const prevD = new Date(now.getFullYear(), now.getMonth() - 1, 1), prevKey = iso(prevD).slice(0, 7);
  const cur = mon.get(curKey) || { dep: 0, rev: 0 };
  // même période le mois dernier (jusqu'au même jour)
  const depPrevSame = rows.filter(r => r.type !== 'Revenu' && ym(r.date) === prevKey && +r.date.slice(8) <= now.getDate()).reduce((a, r) => a + r.montant, 0);
  const spark = arg.courant?.length ? arg.courant.slice(-60).map(c => c.solde) : rows.slice(-60).map(r => r.solde);
  const solde = arg.banque?.courant ?? arg.banque?.totalSuivi ?? (last ? last.solde : null);

  const rel0 = (epa.releves || []).slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1);
  const cible = epa.objectif?.cible || 0;
  const pct = rel0 && cible ? rel0.valeur / cible * 100 : 0;

  const items = todo.items || [];
  const dt = dayType(now);
  const hello = now.getHours() < 5 || now.getHours() >= 18 ? 'Bonsoir' : 'Bonjour';
  const droite = [aCompleter(rows), ...colis(col), mouvements(rows)].filter(Boolean);

  root.append(
    h('div', { class: 'head' },
      h('div', null, h('div', { class: 'eyebrow' }, dLong(t)), CONFIG.nom ? h('h1', null, `${hello}, `, h('em', null, CONFIG.nom), '.') : h('h1', null, hello + '.'), h('p', null, dt.label)),
      h('div', { class: 'actions' },
        h('button', { class: 'btn', onclick: () => ctx.go('todo') }, icon('check', 'sm'), 'To-do'),
        h('button', { class: 'btn', onclick: () => ctx.go('agenda') }, icon('calendar', 'sm'), 'Calendrier'))),

    h('div', { class: 'grid mb acc-kpis' },
      // solde : compte courant lu à la banque s'il est lu, sinon le registre Argent.csv
      h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, 'Compte courant'),
        h('div', { class: 'v grad' }, solde != null ? eur(solde) : '—'),
        arg.banque?.lu ? h('div', { class: 'd' }, `banque, lue le ${dShort(arg.banque.lu.slice(0, 10))} à ${arg.banque.lu.slice(11, 16)}`) : null,
        sparkline(spark)),
      h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, 'Dépenses · ' + now.toLocaleDateString('fr-FR', { month: 'long' })),
        h('div', { class: 'v' }, eur(cur.dep, false)),
        cur.dep && depPrevSame ? h('div', { class: 'd' }, h('span', { class: cur.dep > depPrevSame ? 'down' : 'up' }, `${cur.dep > depPrevSame ? '+' : '−'}${eur(Math.abs(cur.dep - depPrevSame), false)} vs mois dernier`)) : null),
      h('div', { class: 'card s3 kpi' }, h('div', { class: 'eyebrow' }, CONFIG.epargne),
        h('div', { class: 'v' }, rel0 ? eur(rel0.valeur, false) : '—'),
        h('div', { class: 'd' }, cible ? `${pct.toFixed(1).replace('.', ',')} % de ${num(cible)} €` : 'aucun objectif fixé'),
        h('div', { class: 'usage', style: { marginTop: '10px' } }, h('div', { class: 'track' }, h('i', { style: { width: Math.min(100, pct) + '%' } })))),
      aPrelever(arg.banque, regl.fixes || [], curKey, solde, now)),

    ...[aValider(prop, items, ctx)].filter(Boolean),
    h('div', { class: 'grid' },
      journee(items, ag, sport, now, ctx),
      h('div', { class: 's5 acc-col' }, droite)));
}

/* Prélèvements fixes encore à venir ce mois-ci (rapprochés côté serveur, montants tirés des réglages)
   et ce qu'il restera sur le compte une fois passés. */
function aPrelever(banque, fixes, curKey, solde, now) {
  const par = new Map(fixes.map(f => [f.id, f]));
  const restants = ((banque?.fixes || {})[curKey] || []).filter(x => x.etat !== 'preleve')
    .map(x => Object.assign({}, x, { montant: par.get(x.id)?.montant || 0 })).sort((a, b) => a.due.localeCompare(b.due));
  const total = restants.reduce((a, x) => a + x.montant, 0);
  const apres = solde != null ? solde - total : null;
  const mois = now.toLocaleDateString('fr-FR', { month: 'long' });
  return h('div', { class: 'card s3 kpi', style: { cursor: 'pointer' }, onclick: () => { location.hash = '#/argent'; } },
    h('div', { class: 'eyebrow' }, 'À prélever · ' + mois),
    h('div', { class: 'v' }, restants.length ? eur(total) : '0 €'),
    restants.length
      ? h('div', { class: 'd' }, `${restants.length} restant${restants.length > 1 ? 's' : ''} · ${restants[0].lib} le ${dShort(restants[0].due)}`)
      : h('div', { class: 'd' }, 'tout est passé ce mois-ci'),
    apres != null && restants.length ? h('div', { class: 'd' }, h('span', { class: apres < 0 ? 'bad' : '' }, `reste ${eur(apres)} après`)) : null);
}

/* Ta journée : les tâches qui comptent, puis l'agenda des 3 jours et la séance, en une seule carte. */
function journee(items, ag, sport, now, ctx) {
  const t = today(), top = topTodos(items, 5);
  const taches = top.map(it => h('div', { class: 'li' },
    h('button', { class: 'tick' + (it.priorite === 'haute' ? ' hi' : ''), title: 'Marquer fait', onclick: async () => {
      await updItem('todo', 'items', it.id, { fait: true, faitLe: t });
      toast('« ' + it.titre + ' » faite', { action: { label: 'Annuler', fn: async () => { await updItem('todo', 'items', it.id, { fait: false, faitLe: null }); ctx.refresh(); } } });
      ctx.refresh();
    } }),
    h('div', { class: 'main' }, h('div', { class: 't' }, it.titre),
      it.echeance ? h('div', { class: 'm' }, h('span', { class: it.echeance < t ? 'bad' : '' }, rel(it.echeance)))
        : it.condition && it.condition !== 'aucune' ? h('div', { class: 'm' }, 'si : ' + it.condition) : null),
    h('span', { class: 'tag mut' }, it.domaine || '—')));

  const evs = (ag.events || []).slice().sort((a, b) => String(a.start).localeCompare(String(b.start))).slice(0, 4);
  const agenda = evs.map(e => {
    const k = iso(new Date(e.start));
    const jour = k === t ? "Aujourd'hui" : dShort(k);
    return h('div', { class: 'li acc-ev' },
      h('span', { class: 'acc-ico' }, icon('calendar', 'sm')),
      h('div', { class: 'main' }, h('div', { class: 't' }, e.title),
        h('div', { class: 'm' }, [jour, e.allDay ? 'journée' : hm(e.start), e.location].filter(Boolean).join(' · '))));
  });
  const nom = (sport.semaine || {})[now.getDay()] || 'Repos';
  const exos = (sport.seances || {})[nom] || [];
  const aSport = Object.keys(sport.semaine || {}).length > 0;   // pas de programme (data/sport.json) : pas de ligne séance
  const seance = !aSport ? null : h('div', { class: 'li acc-ev' },
    h('span', { class: 'acc-ico' }, icon('haltere', 'sm')),
    h('div', { class: 'main' }, h('div', { class: 't' }, nom === 'Repos' ? 'Séance : repos' : 'Séance : ' + nom),
      h('div', { class: 'm' }, exos.length ? `${exos.length} exercices` : 'récupération, sommeil, hydratation')));

  return h('div', { class: 'card s7 acc-jour' },
    h('div', { class: 'ch' }, h('h3', null, 'Ta journée'), h('a', { href: '#/todo', class: 'sub' }, 'To-do')),
    top.length ? h('div', { class: 'list' }, taches) : empty('Rien à faire', 'Profite.'),
    h('div', { class: 'group-t', style: { marginTop: '14px' } }, aSport ? 'Agenda et séance' : 'Agenda'),
    h('div', { class: 'list' }, agenda.length ? agenda : [h('div', { class: 'li acc-ev' }, h('span', { class: 'acc-ico' }, icon('calendar', 'sm')),
      h('div', { class: 'main' }, h('div', { class: 't' }, 'Agenda libre'), h('div', { class: 'm' }, 'rien de prévu sur 3 jours')))], seance));
}

/* Opérations importées de la banque, seules et encore « à compléter » (nom et catégorie). N'apparaît que s'il y en a. */
function aCompleter(rows) {
  const n = rows.filter(r => r.aClasser).length;
  if (!n) return null;
  return h('a', { class: 'card acc-alerte', href: '#/argent' },
    h('span', { class: 'acc-ico' }, icon('wallet', 'sm')),
    h('div', { class: 'main' }, h('div', { class: 't' }, `${n} opération${n > 1 ? 's' : ''} à compléter`), h('div', { class: 'm' }, CONFIG.banque + ' · nom et catégorie')),
    h('span', { class: 'sub' }, 'Argent'));
}

/* À valider — propositions tirées des mails (~/Agents/mail/mail-todo.js, toutes les 15 min). Rien n'est appliqué sans un clic :
   ✓ applique (côté serveur, en une fois, journal « Mail »), ✕ refuse pour de bon (jamais reproposée). La carte n'apparaît que s'il y en a. */
const PROP = {
  fermer_todo: { ico: 'check', quoi: 'Marquer faite' },
  fermer_achat: { ico: 'bag', quoi: 'Marquer acheté' },
  creer_todo: { ico: 'plus', quoi: 'Nouvelle to-do' },
  creer_colis: { ico: 'swap', quoi: 'Suivre le colis' },
};
function aValider(prop, todos, ctx) {
  const ouverts = new Set(todos.filter(i => !i.fait).map(i => i.id));
  const liste = (prop.items || []).filter(p => p.statut === 'attente' && PROP[p.type] && (p.type !== 'fermer_todo' || ouverts.has(p.cible?.id)))
    .sort((a, b) => String(b.mail?.date || b.creeLe).localeCompare(String(a.mail?.date || a.creeLe)));
  if (!liste.length) return null;
  let occupe = false;
  const agir = async (p, verbe, el) => {
    if (occupe) return; occupe = true; el.classList.add('prop-occupe');
    try {
      await send('POST', `/api/propositions/${encodeURIComponent(p.id)}/${verbe}`, {}, 'propositions');
      toast(verbe === 'valider' ? PROP[p.type].quoi + ' : fait' : 'Proposition refusée — elle ne reviendra pas');
    } catch (e) { toast(e.message, { bad: true }); }
    occupe = false; ctx.refresh();
  };
  const quand = d => { const x = new Date(d); return isNaN(x) ? '' : x.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }); };
  return h('div', { class: 'grid mb' }, h('div', { class: 'card s12 prop-carte' },
    h('div', { class: 'ch' }, h('h3', null, 'À valider'), h('span', { class: 'sub' }, `${liste.length} proposition${liste.length > 1 ? 's' : ''} tirée${liste.length > 1 ? 's' : ''} de tes mails`)),
    h('div', { class: 'list' }, liste.map(p => {
      const t = PROP[p.type], m = p.mail || {};
      const el = h('div', { class: 'li prop' },
        h('span', { class: 'prop-ico ' + p.type }, icon(t.ico, 'sm')),
        h('div', { class: 'main' },
          h('div', { class: 't' }, h('span', { class: 'prop-quoi' }, t.quoi + ' · '), p.titre,
            p.type === 'creer_todo' && p.echeance ? h('span', { class: 'tag', style: { marginLeft: '8px' } }, 'avant le ' + dShort(p.echeance)) : null,
            p.type === 'creer_colis' && p.colis?.numero ? h('span', { class: 'tag mut', style: { marginLeft: '8px' } }, p.colis.numero) : null),
          h('div', { class: 'm' }, h('span', null, p.raison),
            h('span', { class: 'hint prop-mail', title: m.objet }, [m.de, m.objet ? `« ${m.objet} »` : '', quand(m.date)].filter(Boolean).join(' · ')))),
        h('div', { class: 'prop-acts' },
          h('button', { class: 'btn icon sm pri', title: 'Valider', 'aria-label': 'Valider', onclick: () => agir(p, 'valider', el) }, icon('check', 'sm')),
          h('button', { class: 'btn icon sm ghost', title: 'Refuser (ne plus proposer)', 'aria-label': 'Refuser', onclick: () => agir(p, 'refuser', el) }, icon('x', 'sm'))));
      return el;
    }))));
}

/* Colis en cours — la carte n'apparaît que s'il y en a (un colis livré reste affiché 3 jours).
   Parcours donné par le transporteur (phase calculée par lib/colis.js, pays des étapes pour le trajet). */
const PHASES = ['Annoncé', 'Pris en charge', 'En transit', 'En livraison', 'Livré'];
const phaseTransporteur = c => c.livre ? 4 : Number.isInteger(c.phase) ? Math.max(0, Math.min(3, c.phase)) : (c.etapes || []).length ? 1 : 0;
/* trajet réel : pays successifs des étapes, de la plus ancienne à la plus récente (ex. « Allemagne → France ») */
function trajet(c) {
  const out = [];
  for (const e of (c.etapes || []).slice().reverse()) if (e.lieu && out.at(-1) !== e.lieu) out.push(e.lieu);
  return out.length > 1 ? out.join(' → ') : '';
}
function colis(col) {
  const t = today(), lim = new Date(Date.now() - 3 * 864e5).toISOString().slice(0, 10);
  const encours = (col.items || []).filter(c => !c.livre || (c.livreLe || t) >= lim);
  return encours.map(c => {
    const phases = PHASES;
    const ph = phaseTransporteur(c), der = (c.etapes || [])[0];
    const statut = c.livre ? 'Livré' + (c.livreLe ? ' le ' + dShort(c.livreLe) : '') : (phases[ph] || c.statut || 'En attente');
    const info = c.infoMail?.texte && !c.livre && Date.now() - Date.parse(c.infoMail.le) < 4 * 864e5 ? c.infoMail.texte : null;
    return h('div', { class: 'card acc-colis' },
      h('div', { class: 'ch' }, h('h3', null, 'Colis'), c.lien ? h('a', { href: c.lien, target: '_blank', rel: 'noopener', class: 'sub' }, 'Suivi') : null),
      h('div', { class: 't', style: { fontWeight: 600 } }, c.nom),
      h('div', { class: 'hint', style: { marginTop: '2px' } }, [statut, der && !c.livre ? rel(der.date.slice(0, 10)) : null, c.vendeur].filter(Boolean).join(' · ')),
      info ? h('div', { style: { marginTop: '6px', fontSize: '13px', fontWeight: 600 } }, info) : null,
      h('div', { class: 'usage', style: { marginTop: '10px' } }, h('div', { class: 'track' }, h('i', { style: { width: (ph / (phases.length - 1) * 100) + '%' } }))),
      h('div', { class: 'hint', style: { display: 'flex', justifyContent: 'space-between', fontSize: '11px', marginTop: '4px' } },
        h('span', null, phases[0]), h('span', null, phases.at(-1))));
  });
}

function mouvements(rows) {
  const last = rows.slice(-3).reverse();
  return h('div', { class: 'card' }, h('div', { class: 'ch' }, h('h3', null, 'Derniers mouvements'), h('a', { href: '#/argent', class: 'sub' }, 'Argent')),
    h('div', { class: 'list' }, last.map(r => h('div', { class: 'li' },
      h('i', { class: 'acc-dot', style: { background: CAT_COLORS[r.cat] }, title: r.cat }),
      h('div', { class: 'main' }, h('div', { class: 't' }, r.lib), h('div', { class: 'm' }, `${r.cat} · ${dShort(r.date)}`)),
      h('span', { class: 'amt ' + (r.type === 'Revenu' ? 'up' : '') }, (r.type === 'Revenu' ? '+' : '−') + eur(r.montant))))));
}
