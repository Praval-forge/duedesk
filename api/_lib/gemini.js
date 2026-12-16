// Gemini calls used by the class library: file upload, transcription/extraction, embeddings.
const BASE = 'https://generativelanguage.googleapis.com';
const EMBED_MODEL = 'gemini-embedding-001';
const EMBED_DIM = 768;

function key() { const k = process.env.GEMINI_API_KEY || ''; if (!k) throw new Error('GEMINI_API_KEY is not set'); return k; }
async function j(r, what) {
  const txt = await r.text();
  if (!r.ok) { const e = new Error(what + ' ' + r.status + ': ' + txt.slice(0, 200)); e.status = r.status; throw e; }
  return txt ? JSON.parse(txt) : {};
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Resumable upload to the Gemini File API (needed for anything over ~15 MB, and for all recordings). */
async function uploadFile(bytes, mimeType, displayName, deadline) {
  const start = await fetch(BASE + '/upload/v1beta/files', {
    method: 'POST',
    headers: {
      'x-goog-api-key': key(), 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length), 'X-Goog-Upload-Header-Content-Type': mimeType,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ file: { display_name: String(displayName).slice(0, 120) } })
  });
  if (!start.ok) await j(start, 'gemini upload start');
  const url = start.headers.get('x-goog-upload-url');
  if (!url) throw new Error('gemini upload: no upload URL returned');
  const up = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Length': String(bytes.length), 'X-Goog-Upload-Offset': '0', 'X-Goog-Upload-Command': 'upload, finalize' },
    body: bytes
  });
  let file = (await j(up, 'gemini upload')).file;
  // Video and audio are processed before they can be used.
  while (file.state === 'PROCESSING') {
    if (Date.now() > deadline - 20000) throw new Error('the recording is still being processed by Gemini; try again in a few minutes');
    await sleep(3000);
    file = await j(await fetch(BASE + '/v1beta/' + file.name, { headers: { 'x-goog-api-key': key() } }), 'gemini file status');
  }
  if (file.state === 'FAILED') throw new Error('Gemini could not process this file');
  return file; // { name, uri, mimeType, state: 'ACTIVE' }
}

function deleteFile(name) {
  return fetch(BASE + '/v1beta/' + name, { method: 'DELETE', headers: { 'x-goog-api-key': key() } }).catch(() => {});
}

/* One generateContent call with a file (inline bytes or an uploaded file) plus an instruction.
   Returns { text, truncated }. Thinking is switched off: this is transcription, not reasoning. */
async function readFile({ inlineBytes, fileUri, mimeType, prompt, model, deadline }) {
  const filePart = fileUri ? { file_data: { mime_type: mimeType, file_uri: fileUri } } : { inline_data: { mime_type: mimeType, data: Buffer.from(inlineBytes).toString('base64') } };
  const m = model || process.env.GEMINI_MODEL || 'gemini-2.5-flash';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.max(5000, deadline - Date.now() - 5000));
  try {
    const r = await fetch(BASE + '/v1beta/models/' + encodeURIComponent(m) + ':generateContent', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [filePart, { text: prompt }] }],
        generationConfig: { temperature: 0, maxOutputTokens: 65536, thinkingConfig: { thinkingBudget: 0 } }
      })
    });
    const out = await j(r, 'gemini read');
    const cand = out.candidates && out.candidates[0];
    const text = cand && cand.content && cand.content.parts ? cand.content.parts.map((p) => p.text || '').join('') : '';
    if (!text.trim()) throw new Error('Gemini returned no text' + (cand && cand.finishReason ? ' (' + cand.finishReason + ')' : ''));
    return { text, truncated: !!(cand && cand.finishReason === 'MAX_TOKENS') };
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('reading this file took too long; try a shorter recording or split the PDF');
    throw e;
  } finally { clearTimeout(timer); }
}

/* Embeddings in batches of 100. taskType RETRIEVAL_DOCUMENT for stored chunks, RETRIEVAL_QUERY for searches. */
async function embed(texts, taskType) {
  const out = [];
  for (let i = 0; i < texts.length; i += 100) {
    const batch = texts.slice(i, i + 100);
    const r = await fetch(BASE + '/v1beta/models/' + EMBED_MODEL + ':batchEmbedContents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key() },
      body: JSON.stringify({ requests: batch.map((t) => ({ model: 'models/' + EMBED_MODEL, content: { parts: [{ text: t }] }, taskType, outputDimensionality: EMBED_DIM })) })
    });
    const res = await j(r, 'gemini embed');
    (res.embeddings || []).forEach((e) => out.push(e.values));
  }
  if (out.length !== texts.length) throw new Error('embedding count mismatch');
  return out;
}

const toVector = (values) => '[' + values.map((v) => Number(v).toFixed(6)).join(',') + ']';

module.exports = { uploadFile, deleteFile, readFile, embed, toVector, EMBED_DIM };
