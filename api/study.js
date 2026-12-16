// POST /api/study  { assignment, question?, course? }   Authorization: Bearer <student access token>
// Finds the passages of the student's own class materials closest to the assignment and asks
// Gemini to explain what it tests and where the class taught it. It does not write the work.
const engine = require('./engine.js');
const L = require('./_lib/library.js');
const G = require('./_lib/gemini.js');
const { sb, bearer, currentUser, readJson } = require('./_lib/supa.js');

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  try {
    const jwt = bearer(req);
    await currentUser(jwt);
    const body = readJson(req);
    const assignment = String(body.assignment || '').trim().slice(0, 6000);
    const question = String(body.question || '').trim().slice(0, 1000);
    const course = String(body.course || '').trim().slice(0, 80);
    if (!assignment) return res.status(400).json({ ok: false, error: 'Paste the assignment first.' });
    if (!process.env.GEMINI_API_KEY) return res.status(503).json({ ok: false, error: 'Study mode needs GEMINI_API_KEY on the server.' });

    const [qv] = await G.embed([assignment.slice(0, 3000) + (question ? '\n\nQuestion: ' + question : '')], 'RETRIEVAL_QUERY');
    const sources = await sb(jwt, '/rest/v1/rpc/match_chunks', { method: 'POST', body: { query_embedding: G.toVector(qv), match_count: 14, course_filter: course || null } }) || [];
    // Embedding scores sit in a narrow band, so keep what is close to the best match rather than
    // using one fixed cut-off; the floor only drops passages with nothing in common.
    const best = sources.length ? sources[0].similarity : 0;
    const relevant = sources.filter((s) => s.similarity >= 0.1 && s.similarity >= best - 0.15).slice(0, 12);
    if (!relevant.length) {
      return res.status(200).json({ ok: true, mode: 'study', empty: true, note: course
        ? 'Nothing in your ' + course + ' materials matches this assignment yet. Add that course\'s lectures and resources to your class library.'
        : 'Your class library has nothing that matches this assignment yet. Add the lectures and resources for this course first.' });
    }

    const raw = await engine.callModelForServer(L.buildStudyMessages(assignment, question, relevant), {
      geminiKey: process.env.GEMINI_API_KEY, geminiModel: process.env.GEMINI_MODEL || '', timeoutMs: 40000, budgetMs: 50000
    });
    const parsed = engine.extractJSONForServer(raw.text);
    if (!parsed) throw new Error('The model returned something unreadable. Try again.');
    res.status(200).json({ ok: true, mode: 'study', model: raw.model, study: L.shapeStudy(parsed, relevant), searched: relevant.length });
  } catch (err) {
    res.status(err && err.status && err.status < 500 ? err.status : 500).json({ ok: false, error: String((err && err.message) || err).slice(0, 280) });
  }
};
