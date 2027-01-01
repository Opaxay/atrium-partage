#!/usr/bin/env node
/* Atrium — accès des scripts au coffre (lib/secrets.js).
     secret.js lire <nom>         écrit la valeur sur la sortie standard, pour un programme qui la lit par un tuyau
     secret.js etat               liste les secrets renseignés (noms et dates, jamais les valeurs)
     echo -n … | secret.js enregistrer <nom>   (ou sans tuyau : demande la valeur sans l'afficher)
   Claude Code a une règle « deny » sur « secret.js lire » : il ne voit jamais les valeurs. */
const secrets = require('../lib/secrets');
const [cmd, nom] = process.argv.slice(2);
(async () => {
  if (cmd === 'lire') {
    if (process.stdout.isTTY) { console.error('secret.js lire : seulement vers un autre programme (tuyau), pas à l\'écran.'); process.exit(2); }
    const v = secrets.valeur(nom); if (v == null) process.exit(1); process.stdout.write(v + '\n'); return;
  }
  if (cmd === 'etat') { for (const [k, x] of Object.entries(secrets.etat())) console.log(`${k}\trenseigné le ${x.le || '?'}\tutilisé le ${x.utiliseLe || 'jamais'}`); return; }
  if (cmd === 'enregistrer') {
    let v = '';
    if (process.stdin.isTTY) {
      process.stdout.write(`Valeur de ${nom} (invisible) : `);
      process.stdin.setRawMode(true); process.stdin.resume();
      v = await new Promise(res => { let b = ''; process.stdin.on('data', d => { for (const c of String(d)) { if (c === '\r' || c === '\n') { process.stdin.setRawMode(false); process.stdout.write('\n'); return res(b); } if (c === '\u0003') process.exit(130); if (c === '\u007f') b = b.slice(0, -1); else b += c; } }); });
      process.stdin.pause();
    } else { for await (const d of process.stdin) v += d; v = v.replace(/\r?\n$/, ''); }
    secrets.enregistrer(nom, v); console.log(`${nom} enregistré.`); return;
  }
  console.error('usage : secret.js lire <nom> | etat | enregistrer <nom>'); process.exit(2);
})().catch(e => { console.error(e.message); process.exit(1); });
