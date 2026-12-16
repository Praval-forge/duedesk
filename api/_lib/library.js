// Pure helpers for the class library: no network, so they are unit-tested in test/library.test.js.
// (Files under api/ that start with "_" are not deployed as endpoints by Vercel.)

const KINDS = {
  'application/pdf': 'document',
  'text/plain': 'text', 'text/markdown': 'text',
};
function kindOf(mime) {
  const m = String(mime || '').toLowerCase().split(';')[0].trim();
  if (KINDS[m]) return KINDS[m];
  if (/^audio\//.test(m) || /^video\//.test(m)) return 'recording';
  return null;
}

const EXTRACT_PROMPTS = {
  recording: [
    'Transcribe this class recording faithfully, in the language it is spoken in. Do not summarise or skip parts.',
    'Start a new line with a timestamp marker in double square brackets, like [[04:15]] (or [[1:04:15]] past an hour), at least every 60 seconds and at every change of topic.',
    'When the instructor shows or writes something (slides, board, screen), add it on its own line as [Shown: ...].',
    'Output only the transcript.'
  ].join('\n'),
  document: [
    'Extract all the text of this document faithfully, in reading order. Do not summarise.',
    'Begin each page with a marker in double square brackets, like [[p. 3]].',
    'For a chart, diagram or table that is an image, add one line: [Figure: what it shows, with its key numbers].',
    'Output only the extracted text.'
  ].join('\n')
};

/* Split model output on [[locator]] markers into segments. Text before the first marker keeps
   the fallback locator ("start" for recordings, "p. 1" for documents). */
function parseMarked(text, kind) {
  const out = [];
  const re = /\[\[\s*((?:p\.?\s*\d{1,4})|(?:\d{1,2}:\d{2}(?::\d{2})?))\s*\]\]/gi;
  let last = 0, loc = kind === 'recording' ? '0:00' : 'p. 1', m;
  const push = (t) => { const s = t.replace(/[ \t]+\n/g, '\n').trim(); if (s) out.push({ locator: loc, text: s }); };
  while ((m = re.exec(text))) {
    push(text.slice(last, m.index));
    loc = /^p/i.test(m[1]) ? 'p. ' + m[1].replace(/\D/g, '') : m[1];
    last = re.lastIndex;
  }
  push(text.slice(last));
  return out;
}

/* Plain-text notes: paragraphs, located as ¶1, ¶2 ... */
function plainSegments(text) {
  return String(text || '').replace(/\r/g, '').split(/\n\s*\n/).map((t, i) => ({ locator: '¶' + (i + 1), text: t.trim() })).filter((s) => s.text);
}

function splitLong(text, size) {
  if (text.length <= size) return [text];
  const parts = [], sentences = text.match(/[^.!?\n]+[.!?]*\s*|\n+/g) || [text];
  let cur = '';
  for (const s of sentences) {
    if ((cur + s).length > size && cur) { parts.push(cur.trim()); cur = ''; }
    if (s.length > size) { for (let i = 0; i < s.length; i += size) parts.push(s.slice(i, i + size).trim()); continue; }
    cur += s;
  }
  if (cur.trim()) parts.push(cur.trim());
  return parts.filter(Boolean);
}

/* Merge segments into chunks of about `size` characters. A chunk that spans several
   segments is located as a range: "14:20–16:05" or "p. 3–4". */
function chunkSegments(segments, size = 1200) {
  const pieces = [];
  segments.forEach((s) => splitLong(s.text, size).forEach((t) => pieces.push({ locator: s.locator, text: t })));
  const chunks = [];
  let cur = null;
  for (const p of pieces) {
    if (cur && cur.text.length + p.text.length + 1 <= size) { cur.text += '\n' + p.text; cur.end = p.locator; continue; }
    if (cur) chunks.push(cur);
    cur = { start: p.locator, end: p.locator, text: p.text };
  }
  if (cur) chunks.push(cur);
  return chunks.map((c, i) => ({
    position: i,
    locator: c.start === c.end ? c.start : (/^p\. /.test(c.start) && /^p\. /.test(c.end) ? c.start + '–' + c.end.slice(3) : c.start + '–' + c.end),
    content: c.text.slice(0, 4000)
  }));
}

/* ---------- study ---------- */

const STUDY_SYSTEM = [
  'You are a tutor for one student. You have excerpts from their own class: lecture transcripts and course resources, labelled [S1], [S2] and so on.',
  'Your job is to help the student understand what an assignment is testing and where their class taught it, so they can do the work themselves.',
  'Hard rules:',
  '- Never write the assignment, any part of it, or answers to its questions: no essay or report text, no worked answers to the assignment\'s own questions, no code solutions, no slide copy, nothing that could be handed in.',
  '- If the student\'s question asks you to do the assignment, set "declined" to one short sentence saying you will explain the ideas instead, and still fill in the rest.',
  '- Ground everything in the excerpts. Cite them by label, e.g. ["S2","S5"]. If the class material does not cover something the assignment needs, list it under "gaps" instead of inventing it.',
  '- Practice questions must test the same concepts with different numbers or cases than the assignment uses.',
  'Return ONLY a JSON object, no prose, no markdown fences:',
  '{"overview":"one or two lines on what the assignment is really testing","map":[{"part":"a part or criterion of the assignment","sources":["S1"]}],"concepts":[{"name":"concept","explanation":"a short explanation in plain words, as the class taught it","sources":["S2"]}],"answer":{"text":"answer to the student\'s own question, explaining the idea, or empty if no question","sources":["S3"]},"declined":"","practice":[{"question":"a practice question","sources":["S2"]}],"gaps":["what the assignment needs that the class material does not cover"]}',
  'Limits: at most 6 map entries, 6 concepts, 4 practice questions. Explanations under 500 characters, the answer under 800.'
].join('\n');

function clip(v, max) {
  const t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max).replace(/\s+\S*$/, '') + '…';
}

function buildStudyMessages(assignment, question, sources) {
  const excerpts = sources.map((s, i) => '[S' + (i + 1) + '] ' + s.title + ' (' + s.locator + ')\n' + s.content).join('\n\n');
  return [
    { role: 'system', content: STUDY_SYSTEM },
    { role: 'user', content: 'CLASS EXCERPTS:\n' + excerpts + '\n\n=====\n\nASSIGNMENT:\n' + assignment + '\n\n=====\n\nSTUDENT QUESTION:\n' + (question || '(none)') }
  ];
}

/* Keep only citations that point at excerpts we actually sent. */
function shapeStudy(parsed, sources) {
  const valid = (ids) => (Array.isArray(ids) ? ids : []).map((x) => String(x).toUpperCase().replace(/[^S0-9]/g, ''))
    .filter((x, i, a) => /^S\d+$/.test(x) && +x.slice(1) >= 1 && +x.slice(1) <= sources.length && a.indexOf(x) === i).slice(0, 6);
  const p = parsed || {};
  const list = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
  const out = {
    overview: clip(p.overview, 300),
    map: list(p.map, 6).map((m) => ({ part: clip(m && m.part, 160), sources: valid(m && m.sources) })).filter((m) => m.part),
    concepts: list(p.concepts, 6).map((c) => ({ name: clip(c && c.name, 100), explanation: clip(c && c.explanation, 520), sources: valid(c && c.sources) })).filter((c) => c.name),
    answer: { text: clip(p.answer && p.answer.text, 820), sources: valid(p.answer && p.answer.sources) },
    declined: clip(p.declined, 200),
    practice: list(p.practice, 4).map((q) => ({ question: clip(q && q.question, 260), sources: valid(q && q.sources) })).filter((q) => q.question),
    gaps: list(p.gaps, 6).map((g) => clip(g, 200)).filter(Boolean),
    sources: sources.map((s, i) => ({ id: 'S' + (i + 1), material_id: s.material_id, title: s.title, course: s.course, locator: s.locator, excerpt: clip(s.content, 400), similarity: Math.round((s.similarity || 0) * 100) / 100 }))
  };
  const used = new Set();
  out.map.concat(out.concepts, out.practice, [out.answer]).forEach((x) => x.sources.forEach((id) => used.add(id)));
  out.sources = out.sources.filter((s) => used.has(s.id));
  return out;
}

module.exports = { kindOf, EXTRACT_PROMPTS, parseMarked, plainSegments, chunkSegments, STUDY_SYSTEM, buildStudyMessages, shapeStudy, clip };
