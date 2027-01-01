/* Installation vide : config par défaut, registre créé, agenda .ics. HOME pointe sur un dossier temporaire. */
const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const home = fs.mkdtempSync(path.join(os.tmpdir(), 'atrium-test-'));
process.env.HOME = home; process.env.TZ = 'Europe/Paris';
test.after(() => fs.rmSync(home, { recursive: true, force: true }));
fs.mkdirSync(path.join(home, 'Atrium/data'), { recursive: true });
const L = f => require('../lib/' + f);

test('config : défauts, écriture, champs inconnus gardés', () => {
  const c = L('config');
  assert.equal(c.lire().banque, 'Ma banque');
  assert.equal(c.publique().claude, false);
  c.regler({ nom: 'Alex', masques: ['voiture', 'inconnu'] });
  const brut = JSON.parse(fs.readFileSync(c.FICHIER, 'utf8'));
  fs.writeFileSync(c.FICHIER, JSON.stringify({ ...brut, aMoi: 1, services: [{ id: 'x', type: 'docker', cible: 'a; rm' }, { id: 'ok', type: 'docker', cible: 'ok' }] }));
  c.regler({ banque: 'Banque test' });
  assert.deepEqual(c.publique().masques, ['voiture']);
  assert.equal(JSON.parse(fs.readFileSync(c.FICHIER, 'utf8')).aMoi, 1);
  assert.deepEqual(c.lire().services.map(s => s.id), ['ok']);
});
test('config illisible : refus d\'écraser', () => {
  const c = L('config'), avant = fs.readFileSync(c.FICHIER, 'utf8');
  fs.writeFileSync(c.FICHIER, '{ cassé');
  assert.throws(() => c.regler({ nom: 'B' }), /illisible/);
  assert.equal(c.lire().nom, '');
  fs.writeFileSync(c.FICHIER, avant);
});
test('argent : registre vide, ajout, import banque', () => {
  const a = L('argent');
  assert.deepEqual(a.list().rows, []);
  a.importBanque([{ date: '2026-01-05', type: 'Dépense', cat: 'Bouffe', lib: 'Boulangerie', montant: 4.2, banque: 'CB BOULANGERIE' }]);
  assert.equal(a.list().rows.length, 1);
  assert.equal(a.enAttente(), 1);
});
test('agenda : répétitions, exception, journée entière', async () => {
  const g = L('agenda');
  fs.writeFileSync(path.join(g.DIR, 'École.ics'), ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:1', 'DTSTART;TZID=Europe/Paris:20260105T090000', 'DTEND;TZID=Europe/Paris:20260105T100000',
    'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;COUNT=5', 'EXDATE;TZID=Europe/Paris:20260107T090000', 'SUMMARY:Cours\\, salle 2', 'END:VEVENT',
    'BEGIN:VEVENT', 'DTSTART;VALUE=DATE:20260110', 'DTEND;VALUE=DATE:20260111', 'SUMMARY:Anniversaire', 'RRULE:FREQ=YEARLY', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n'));
  const r = await g.list('2026-01-01T00:00:00', '2026-02-01T00:00:00');
  assert.deepEqual(r.events.filter(e => !e.allDay).map(e => new Date(e.start).getDate()), [5, 12, 14, 19]);
  assert.equal(r.events.filter(e => e.allDay).length, 1);
  assert.equal(r.events[0].title, 'Cours, salle 2');
  assert.equal((await g.list('2030-01-01T00:00:00', '2030-02-01T00:00:00')).events.length, 1);
});
