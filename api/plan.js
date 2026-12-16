// api/engine.js is a copy of ../engine.js (Vercel bundles only files inside the function folder
// reliably). Edit ../engine.js and run `npm run sync`; `npm test` fails if the copies drift.
const engine = require('./engine.js');

// Cache what the model *read*, never the finished plan: dates and ranks are recomputed
// against the clock on every request, and a rules fallback is never cached.
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;
const CACHE_MAX = 200;

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_MS) { cache.delete(key); return null; }
  return hit.value;
}
function cacheSet(key, value) {
  cache.set(key, { at: Date.now(), value });
  while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
}

function tzFrom(body) {
  const n = Number(body && body.tzOffsetMin);
  return Number.isFinite(n) && n >= -720 && n <= 840 ? Math.round(n) : undefined;
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'POST only' }); return; }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  body = body || {};
  const mode = ['brief', 'check'].includes(body.mode) ? body.mode : 'deadline';
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 6000) : '';
  const draft = typeof body.draft === 'string' ? body.draft.trim().slice(0, 20000) : '';
  if (!text) { res.status(400).json({ ok: false, error: 'Nothing to read.' }); return; }
  if (mode === 'check' && !draft) { res.status(400).json({ ok: false, error: 'Paste your draft too.' }); return; }

  const opts = {
    now: new Date(),
    tzOffsetMin: tzFrom(body),
    geminiKey: process.env.GEMINI_API_KEY || '',
    geminiModel: process.env.GEMINI_MODEL || '',
    pollinationsToken: process.env.POLLINATIONS_TOKEN || '',
    pollinationsModel: process.env.POLLINATIONS_MODEL || 'openai',
    timeoutMs: 30000,
    budgetMs: 50000,
    debug: process.env.DUEDESK_DEBUG === '1'
  };

  try {
    if (mode === 'deadline') {
      const key = 'deadline::' + text;
      let extracted = cacheGet(key);
      let modelError = null;
      const cached = !!extracted;
      if (!extracted) {
        extracted = await engine.extractDeadlines(text, opts).catch((e) => { modelError = e; return null; });
        if (extracted) cacheSet(key, extracted);
      }
      // One model call per request: on failure, triage goes straight to the rules read.
      const result = await engine.triage(text, Object.assign({}, opts, extracted ? { extracted } : { modelError }));
      res.status(200).json(Object.assign(result, { cached }));
      return;
    }

    const key = mode + '::' + text + (mode === 'check' ? '::' + draft : '');
    const hit = cacheGet(key);
    if (hit) { res.status(200).json(Object.assign({}, hit, { cached: true })); return; }
    const result = mode === 'brief' ? await engine.planBrief(text, opts) : await engine.checkDraft(text, draft, opts);
    if (result.ok) cacheSet(key, result);
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: String((err && err.message) || err) });
  }
};
