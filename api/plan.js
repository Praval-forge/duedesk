const engine = require('./engine.js');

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
  if (body && body.listModels) {
    const key = process.env.GEMINI_API_KEY || '';
    const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?key=' + key);
    const j = await r.json();
    res.status(200).json({ ok: true, models: (j.models || []).map(m => m.name).filter(n => /flash|pro/.test(n)).slice(0, 40), error: j.error || null });
    return;
  }
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const text = body && typeof body.text === 'string' ? body.text.trim().slice(0, 6000) : '';
  if (!text) { res.status(400).json({ ok: false, error: 'Nothing to read.' }); return; }

  const key = text;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_MS) { res.status(200).json(Object.assign({}, hit.value, { cached: true })); return; }

  try {
    const result = await engine.triage(text, {
      now: new Date(),
      geminiKey: process.env.GEMINI_API_KEY || '',
      pollinationsToken: process.env.POLLINATIONS_TOKEN || '',
      pollinationsModel: process.env.POLLINATIONS_MODEL || 'openai',
      geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
      timeoutMs: 45000, debug: true
    });
    cache.set(key, { at: Date.now(), value: result });
    if (cache.size > 200) { const oldest = cache.keys().next().value; cache.delete(oldest); }
    res.status(200).json(result);
  } catch (err) {
    res.status(500).json({ ok: false, error: String(err && err.message || err) });
  }
};
