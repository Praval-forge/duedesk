const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const E = require('../engine.js');

// Wed 16 Dec 2026, 10:00 in India.
const NOW = new Date('2026-12-16T10:00:00+05:30');
const IST = (s) => new Date(s + '+05:30').toISOString();
const due = (p, opts) => { const r = E.parseDue(p, NOW, opts); return r.date && r.date.toISOString(); };

test('calendar dates', () => {
  assert.equal(due('sat 19 dec'), IST('2026-12-19T23:59:00'));
  assert.equal(due('before Mon 21 Dec 10 AM'), IST('2026-12-21T10:00:00'));
  assert.equal(due('Dec 19th, 5:30pm'), IST('2026-12-19T17:30:00'));
  assert.equal(due('19/12'), IST('2026-12-19T23:59:00'));
  assert.equal(due('5 jan'), IST('2027-01-05T23:59:00'), 'rolls into next year');
});

test('words that look like months are not dates', () => {
  assert.equal(due('Mid term - 25 marks - due in 4 days'), IST('2026-12-20T23:59:00'));
  assert.equal(due('we will decide 3 options'), null);
  assert.equal(due('31/02'), null, 'impossible date');
});

test('relative days and offsets', () => {
  assert.equal(due('tomorrow 10 AM'), IST('2026-12-17T10:00:00'));
  assert.equal(due('day after tomorrow'), IST('2026-12-18T23:59:00'));
  assert.equal(due('tonight'), IST('2026-12-16T23:59:00'));
  assert.equal(due('in 2 hours'), IST('2026-12-16T12:00:00'));
  assert.equal(due('in a week'), IST('2026-12-23T23:59:00'));
  assert.equal(E.parseDue('due in 4 days', NOW).hasTime, false);
});

test('24-hour times', () => {
  assert.equal(due('today 17:30'), IST('2026-12-16T17:30:00'));
  assert.equal(due('tomorrow 1730 hrs'), IST('2026-12-17T17:30:00'));
});

test('weekdays', () => {
  assert.equal(due('friday'), IST('2026-12-18T23:59:00'));
  const next = E.parseDue('next friday', NOW);
  assert.equal(next.date.toISOString(), IST('2026-12-25T23:59:00'));
  assert.ok(next.ambiguous && /18 Dec/.test(next.note), 'mentions the other reading');
  assert.equal(due('wednesday 9 am'), IST('2026-12-23T09:00:00'), 'today already passed');
});

test('timezone comes from the reader', () => {
  // 01:00 UTC on 16 Dec is still 15 Dec in New York (UTC-5).
  const now = new Date('2026-12-16T01:00:00Z');
  const r = E.parseDue('tomorrow 9 am', now, { tzOffsetMin: -300 });
  assert.equal(r.date.toISOString(), '2026-12-16T14:00:00.000Z');
});

test('routes match whole words only', () => {
  const route = (o) => E.scoreItem(Object.assign({ title: 'x', due_phrase: 'tomorrow' }, o), NOW).route;
  assert.equal(route({ requirements: 'PDF format, 1500 words' }), 'Unclear');
  assert.equal(route({ title: 'Applied AI reflection', route: 'email to the TA' }), 'Email');
  assert.equal(route({ route: 'upload on nexus and fill the google form' }), 'Two places');
  assert.equal(route({ route: 'for information only' }), 'Unclear');
  assert.equal(route({ route: 'attendance is mandatory' }), 'In class');
});

test('rules fallback reads the portal example sensibly', () => {
  const text = 'New items on your portal.\n\n1. Applied AI - Mid term (Advanced track) - 25 marks - Individual - due in 4 days.\n2. Library book return - when you get a chance.';
  const items = E.rulesExtract(text).items.map((i) => E.scoreItem(i, NOW));
  assert.equal(items.length, 1);
  assert.equal(items[0].due_label, 'Sun 20 Dec');
});

test('word limits and counts are done in code', () => {
  assert.deepEqual(E.wordLimit('a 1,200-word report (plus or minus 10%)'), { min: 1080, max: 1320, label: '1200 words ± 10%' });
  assert.equal(E.wordLimit('no more than 500 words').max, 500);
  assert.equal(E.wordLimit('800-1000 words').min, 800);
  assert.equal(E.countWords("It's a well-known fact, isn't it?"), 6);
});

test('draft check drops invented evidence and scores coverage by weight', () => {
  const out = E.shapeCheck({
    criteria: [
      { name: 'Analysis', weight: 60, status: 'covered', evidence: 'debt to equity rose to 1.4' },
      { name: 'Recommendation', weight: 40, status: 'missing', evidence: 'a quote that is not in the draft' }
    ]
  }, 'Write 50 words.', 'The debt to equity rose to 1.4 last year.');
  assert.equal(out.coverage, 60);
  assert.equal(out.criteria[0].evidence, 'debt to equity rose to 1.4');
  assert.equal(out.criteria[1].evidence, '');
  assert.equal(out.words.status, 'not met');
});

test('api/engine.js is an exact copy of engine.js', () => {
  const a = fs.readFileSync(path.join(__dirname, '..', 'engine.js'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '..', 'api', 'engine.js'), 'utf8');
  assert.equal(a, b, 'run `npm run sync`');
});
