#!/usr/bin/env node
/* bb — accès compact aux données de l'interface pour Atrium (Claude), sans passer par le navigateur.
   Les écritures sont journalisées avec source « claude » et passent par les mêmes garde-fous que l'UI
   (écriture atomique, sauvegarde horodatée d'Argent.csv, recalcul des soldes).

   node bb.js status                         notes en attente + modifs faites dans l'interface depuis le dernier « status »
   node bb.js get <doc>                      JSON compact (todo, achats, dettes, memo, voiture, epargne, reglages, sport, projets)
   node bb.js add <doc> <liste> '<json>'     ex. add todo items '{"titre":"…","echeance":"2026-10-25","condition":"…","priorite":"normale","domaine":"Perso","fait":false}'
   node bb.js upd <doc> <liste> <id> '<json>'
   node bb.js del <doc> <liste> <id>
   node bb.js patch <doc> '<json>'           champs simples (ex. voiture '{"statut":{"carteGrise":"Validée"}}')
   node bb.js memo-done <id> "<où c'est rangé>"
   node bb.js argent-add '<json>'            {"date","type":"Dépense|Revenu","cat","lib","montant"}
   node bb.js argent-last [n]                dernières lignes du registre
   node bb.js argent-banque <fichier.json>   import depuis ta banque (docs/BANQUE.md) : écrit les opérations,
                                             les met « à compléter » et notifie s'il y en a de nouvelles
   node bb.js a-classer                      opérations importées pas encore complétées
   node bb.js fixes                          prélèvements fixes vus / non vus à la banque (lecture seule) */
const fs = require('fs'), path = require('path');
const store = require('./lib/store');
const argent = require('./lib/argent');
const fixes = require('./lib/fixes');
store.setSource('claude');

const [cmd, ...a] = process.argv.slice(2);
const MARK = path.join(store.DATA, '.claude-last-status');
const out = x => console.log(typeof x === 'string' ? x : JSON.stringify(x));
const json = s => { try { return JSON.parse(s); } catch { throw new Error('JSON invalide : ' + s); } };

(async () => {
  switch (cmd) {
    case 'status': {
      let since = ''; try { since = fs.readFileSync(MARK, 'utf8').trim(); } catch {}
      const memo = store.read('memo').items.filter(m => !m.traite);
      const jr = store.readJournal(500).filter(j => ['ui', 'tel', 'auto'].includes(j.source) && (!since || j.ts > since)).reverse();
      out(`Notes en attente (${memo.length}) :`);
      for (const m of memo) out(`  [${m.id}] ${m.date.slice(0, 16)} · ${m.domaine} · ${m.texte.replace(/\n/g, ' / ')}`);
      out(`Modifs via l'UI (Mac, téléphone) et écritures automatiques ${since ? 'depuis ' + since.slice(0, 16) : '(tout)'} (${jr.length}) :`);
      for (const j of jr) out(`  ${j.ts.slice(0, 16)} ${j.source === 'tel' ? '[tel] ' : j.source === 'auto' ? '[auto] ' : ''}${j.domaine} · ${j.action} · ${j.resume}`);
      fs.writeFileSync(MARK, new Date().toISOString());
      break;
    }
    case 'get': out(store.read(a[0])); break;
    case 'add': out(store.add(a[0], a[1], json(a[2]))); break;
    case 'upd': out(store.update(a[0], a[1], a[2], json(a[3]))); break;
    case 'del': out(store.remove(a[0], a[1], a[2])); break;
    case 'patch': store.patch(a[0], json(a[1])); out('ok'); break;
    case 'memo-done': out(store.update('memo', 'items', a[0], { traite: true, traiteLe: new Date().toISOString().slice(0, 10), reponse: a[1] || '' })); break;
    case 'argent-add': { const v = argent.add(json(a[0])); const r = v.rows.at(-1); out(`ok · dernière ligne : ${r.date} ${r.lib} ${r.montant} € · solde ${r.solde}`); break; }
    case 'argent-banque': {
      store.setSource('auto');
      const r = argent.importBanque(json(fs.readFileSync(a[0], 'utf8')));
      out(r);
      if (r.ajoutees) {
        const n = r.enAttente, lien = require('./lib/config').lien('argent');
        await require('./lib/notif').envoyer({ type: 'compta', vars: { nombre: String(n), s: n > 1 ? 's' : '',
          liste: r.lignes.slice(0, 6).map(e => e.lib).join(' · ') + (r.lignes.length > 6 ? ' …' : ''),
          montants: r.lignes.slice(0, 6).map(e => `${e.type === 'Revenu' ? '+' : '−'}${(Number.isInteger(e.montant) ? String(e.montant) : e.montant.toFixed(2)).replace('.', ',')} € ${e.lib}`).join(' · ') },
          ...(lien ? { lien } : {}) });
      }
      break;
    }
    case 'a-classer': for (const r of argent.list().rows.filter(x => x.aClasser)) out(`${r.date};${r.type};${r.cat};${r.lib};${r.montant} · banque : ${r.aClasser.banque}`); break;
    case 'argent-last': for (const r of argent.list().rows.slice(-(+a[0] || 10))) out(`${r.date};${r.type};${r.cat};${r.lib};${r.montant};${r.solde}`); break;
    case 'fixes': {
      // État des prélèvements fixes d'après la dernière lecture bancaire (lib/banque.js). Aucune écriture.
      const e = require('./lib/banque').etat(store.read('reglages').fixes || []);
      if (!e) { out('Aucune lecture bancaire déposée (Argent/import/banque-soldes.json absent).'); break; }
      out(`Lecture de la banque du ${e.lu} · ${argent.enAttente()} opération(s) importée(s) à compléter`);
      for (const [k, liste] of Object.entries(e.fixes)) for (const x of liste)
        out(`  ${k} ${x.lib} · ${x.etat === 'preleve' ? `prélevé le ${x.date} (${x.montant} €)${x.aSaisir ? ', pas encore dans le registre' : ''}` : x.etat === 'non_vu' ? `NON VU (attendu le ${x.due})` : `attendu le ${x.due}`}`);
      break;
    }
    default: out(fs.readFileSync(__filename, 'utf8').match(/\/\* bb([\s\S]*?)\*\//)[1]);
  }
})().catch(e => { console.error('erreur : ' + e.message); process.exit(1); });
