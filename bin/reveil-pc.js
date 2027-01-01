#!/usr/bin/env node
/* Atrium — réveil programmé du PC, lancé par la minuterie systemd utilisateur reveil-pc.timer (générée par lib/maison.js).
   Relit le réglage (~/.config/atrium/maison.json), envoie le paquet magique si le PC est éteint, vérifie 3 min qu'il répond,
   et note le résultat dans ~/.config/atrium/reveil-pc.json.
   Journal : journalctl --user -u reveil-pc */
const maison = require('../lib/maison');

maison.reveilProgramme().then(r => {
  if (!r.fait) return console.log('reveil-pc : rien fait —', r.pourquoi);
  const e = r.entree || {};
  console.log(`reveil-pc : ${e.avant === 'allumé' ? 'PC déjà allumé, pas d\'envoi' : 'paquet envoyé'} — résultat : ${e.resultat}${e.apres ? ` (répond après ${e.apres} s)` : ''}`);
}).catch(e => { console.error('reveil-pc : échec —', e.message); process.exitCode = 1; });
