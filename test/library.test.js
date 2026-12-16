const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('../api/_lib/library.js');

test('file kinds', () => {
  assert.equal(L.kindOf('application/pdf'), 'document');
  assert.equal(L.kindOf('audio/x-m4a'), 'recording');
  assert.equal(L.kindOf('video/mp4'), 'recording');
  assert.equal(L.kindOf('text/markdown; charset=utf-8'), 'text');
  assert.equal(L.kindOf('application/vnd.openxmlformats-officedocument.presentationml.presentation'), null, 'pptx: export to PDF first');
});

test('transcript markers become timestamped segments', () => {
  const segs = L.parseMarked('Good morning.\n[[00:45]] Today: cost of capital.\n[[14:20]] WACC weights debt and equity.\n[[1:02:05]] Questions.', 'recording');
  assert.deepEqual(segs.map((s) => s.locator), ['0:00', '00:45', '14:20', '1:02:05']);
  assert.equal(segs[2].text, 'WACC weights debt and equity.');
});

test('page markers become page segments', () => {
  const segs = L.parseMarked('[[p. 1]] Title\n[[p.2]] Capital structure\n[[p 3]] [Figure: D/E ratio 1.4]', 'document');
  assert.deepEqual(segs.map((s) => s.locator), ['p. 1', 'p. 2', 'p. 3']);
});

test('chunks stay under the size and record ranges', () => {
  const segs = [
    { locator: '10:00', text: 'a'.repeat(500) },
    { locator: '11:00', text: 'b'.repeat(500) },
    { locator: '12:00', text: 'c'.repeat(500) }
  ];
  const chunks = L.chunkSegments(segs, 1200);
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].locator, '10:00–11:00');
  assert.equal(chunks[1].locator, '12:00');
  assert.ok(chunks.every((c) => c.content.length <= 1200));
  const pages = L.chunkSegments([{ locator: 'p. 3', text: 'x' }, { locator: 'p. 4', text: 'y' }]);
  assert.equal(pages[0].locator, 'p. 3–4');
});

test('one very long segment is split on sentences', () => {
  const long = Array.from({ length: 60 }, (_, i) => 'Sentence number ' + i + ' explains a point.').join(' ');
  const chunks = L.chunkSegments([{ locator: 'p. 1', text: long }], 400);
  assert.ok(chunks.length > 3);
  assert.ok(chunks.every((c) => c.content.length <= 400 && c.locator === 'p. 1'));
});

test('plain notes are located by paragraph', () => {
  assert.deepEqual(L.plainSegments('First.\n\nSecond.\n\n\nThird.').map((s) => s.locator), ['¶1', '¶2', '¶3']);
});

test('study output keeps only real citations and trims length', () => {
  const sources = [
    { material_id: 'm1', title: 'Lecture 6', course: 'Finance', locator: '14:20', content: 'WACC...', similarity: 0.81 },
    { material_id: 'm2', title: 'Slides week 3', course: 'Finance', locator: 'p. 4', content: 'Interest cover...', similarity: 0.7 },
    { material_id: 'm3', title: 'Unused', course: 'Finance', locator: 'p. 9', content: '...', similarity: 0.4 }
  ];
  const out = L.shapeStudy({
    overview: 'Tests whether you can judge leverage.',
    map: [{ part: 'Analysis', sources: ['S1', 'S9', 's2', 'S1'] }],
    concepts: [{ name: 'WACC', explanation: 'x'.repeat(2000), sources: ['S1'] }],
    answer: { text: '', sources: [] },
    practice: [{ question: 'A firm has D/E of 0.5...', sources: ['S2'] }],
    gaps: ['Dividend policy is not in the materials']
  }, sources);
  assert.deepEqual(out.map[0].sources, ['S1', 'S2'], 'S9 does not exist, duplicates removed, case normalised');
  assert.ok(out.concepts[0].explanation.length <= 521);
  assert.deepEqual(out.sources.map((s) => s.id), ['S1', 'S2'], 'only cited sources are listed');
  assert.equal(out.sources[0].title, 'Lecture 6');
});

test('the study prompt forbids doing the assignment and labels sources', () => {
  const msgs = L.buildStudyMessages('Write a report', 'Can you write it for me?', [{ title: 'L1', locator: 'p. 1', content: 'text' }]);
  assert.match(msgs[0].content, /Never write the assignment/);
  assert.match(msgs[1].content, /\[S1\] L1 \(p\. 1\)/);
});
