// POST /api/library-ingest  { materialId }   Authorization: Bearer <student access token>
// Reads one uploaded class file with Gemini (transcript with timestamps for recordings, text with
// page numbers for PDFs), cuts it into passages, embeds them, and stores them for search.
const L = require('./_lib/library.js');
const G = require('./_lib/gemini.js');
const { sb, bearer, currentUser, readJson } = require('./_lib/supa.js');

const INLINE_MAX = 15 * 1024 * 1024;   // Gemini accepts up to ~20 MB inline; bigger goes through the File API
const BUDGET_MS = 280 * 1000;          // vercel.json gives this function 300 s

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  const deadline = Date.now() + BUDGET_MS;
  const jwt = bearer(req);
  let id = '';
  const setStatus = (fields) => sb(jwt, '/rest/v1/materials?id=eq.' + encodeURIComponent(id), { method: 'PATCH', body: fields, headers: { Prefer: 'return=minimal' } });

  try {
    const user = await currentUser(jwt);
    id = String(readJson(req).materialId || '');
    if (!/^[0-9a-f-]{36}$/i.test(id)) return res.status(400).json({ ok: false, error: 'materialId missing' });
    const rows = await sb(jwt, '/rest/v1/materials?id=eq.' + id + '&select=*');
    const m = rows && rows[0];
    if (!m) return res.status(404).json({ ok: false, error: 'Not found' });   // RLS: someone else's id looks like nothing
    if (!m.storage_path) return res.status(409).json({ ok: false, error: 'The file has not finished uploading.' });
    await setStatus({ status: 'reading', error: '' });

    const file = await sb(jwt, '/storage/v1/object/authenticated/materials/' + m.storage_path.split('/').map(encodeURIComponent).join('/'), { raw: true });
    const bytes = new Uint8Array(await file.arrayBuffer());

    let segments, truncated = false;
    if (m.kind === 'text') {
      segments = L.plainSegments(Buffer.from(bytes).toString('utf8'));
    } else {
      let uploaded = null;
      try {
        if (m.kind === 'recording' || bytes.length > INLINE_MAX) uploaded = await G.uploadFile(bytes, m.mime_type, m.title, deadline);
        const read = await G.readFile({ inlineBytes: uploaded ? null : bytes, fileUri: uploaded && uploaded.uri, mimeType: m.mime_type, prompt: L.EXTRACT_PROMPTS[m.kind], deadline });
        segments = L.parseMarked(read.text, m.kind);
        truncated = read.truncated;
      } finally { if (uploaded) G.deleteFile(uploaded.name); }
    }

    const chunks = L.chunkSegments(segments, m.kind === 'recording' ? 700 : 1200);   // shorter for recordings: tighter timestamps
    if (!chunks.length) throw new Error('No readable text found in this file.');
    if (Date.now() > deadline - 15000) throw new Error('Ran out of time while reading; try a shorter file.');
    const vectors = await G.embed(chunks.map((c) => m.title + ' (' + c.locator + ')\n' + c.content), 'RETRIEVAL_DOCUMENT');

    await sb(jwt, '/rest/v1/material_chunks?material_id=eq.' + id, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    for (let i = 0; i < chunks.length; i += 200) {
      await sb(jwt, '/rest/v1/material_chunks', {
        method: 'POST', headers: { Prefer: 'return=minimal' },
        body: chunks.slice(i, i + 200).map((c, k) => ({ material_id: id, user_id: user.id, course: m.course, position: c.position, locator: c.locator, content: c.content, embedding: G.toVector(vectors[i + k]) }))
      });
    }
    const status = truncated ? 'partial' : 'ready';
    await setStatus({ status, chunk_count: chunks.length, error: truncated ? 'Very long file: only the first part was read.' : '' });
    res.status(200).json({ ok: true, status, chunks: chunks.length });
  } catch (err) {
    const msg = String((err && err.message) || err).slice(0, 280);
    if (id && jwt) await setStatus({ status: 'failed', error: msg }).catch(() => {});
    res.status(err && err.status && err.status < 500 ? err.status : 500).json({ ok: false, error: msg });
  }
};
