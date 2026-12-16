const engine = require('../public/engine.js');

// Small in-memory cache so a repeated paste in a demo costs no model call.
const cache = new Map();
const CACHE_MS = 10 * 60 * 1000;

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  if (req.method !== 'POST') { res.status(405).json({ ok: false, error: 'POST only' }); return; }

  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const mode = body && body.mode === 'brief' ? 'brief' : 'deadline';
  const text = body && typeof body.text === 'string' ? body.text.trim().slice(0, 6000) : '';
  if (!text) { res.status(400).json({ ok: false, error: 'Nothing to read.' }); return; }

  const key = mode + '::' + text;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) { res.status(200).json(Object.assign({}, hit.value, { cached: true })); return; }

  try {
    const run = mode === 'brief' ? engine.planBrief : engine.triage;
    const result = await run(text, {
      now: new Date(),
      geminiKey: process.env.GEMINI_API_KEY || '',
      pollinationsToken: process.env.POLLINATIONS_TOKEN || '',
      pollinationsModel: process.env.POLLINATIONS_MODEL || 'openai',
      geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
      timeoutMs: 45000
    });
    cache.set(key, { at: Date.now(), value: result });
    if (cache.size > 200) { const oldest = cache.keys().next().value; cache.delete(oldest); }
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message || err) });
  }
};
