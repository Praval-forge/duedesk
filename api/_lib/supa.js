// Supabase over plain HTTP, always with the *student's own* access token, so row-level
// security applies to everything the server does on their behalf. No service-role key is used.
function config() {
  const url = (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const key = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || '';
  if (!url || !key) throw Object.assign(new Error('Supabase is not configured'), { status: 503 });
  return { url, key };
}

function bearer(req) {
  const h = req.headers && (req.headers.authorization || req.headers.Authorization) || '';
  const m = /^Bearer\s+(.+)$/.exec(h);
  return m ? m[1].trim() : '';
}

async function sb(jwt, path, opts = {}) {
  const { url, key } = config();
  const r = await fetch(url + path, {
    method: opts.method || 'GET',
    headers: Object.assign({ apikey: key, Authorization: 'Bearer ' + jwt }, opts.body !== undefined && !(opts.body instanceof Uint8Array) ? { 'Content-Type': 'application/json' } : {}, opts.headers || {}),
    body: opts.body === undefined ? undefined : (opts.body instanceof Uint8Array ? opts.body : JSON.stringify(opts.body))
  });
  if (opts.raw) { if (!r.ok) throw Object.assign(new Error('supabase ' + r.status + ': ' + (await r.text()).slice(0, 200)), { status: r.status }); return r; }
  const txt = await r.text();
  if (!r.ok) throw Object.assign(new Error('supabase ' + r.status + ': ' + txt.slice(0, 200)), { status: r.status });
  return txt ? JSON.parse(txt) : null;
}

async function currentUser(jwt) {
  if (!jwt) throw Object.assign(new Error('Sign in first.'), { status: 401 });
  try { return await sb(jwt, '/auth/v1/user'); } catch (e) { throw Object.assign(new Error('Your session expired. Sign in again.'), { status: 401 }); }
}

function readJson(req) {
  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = {}; } }
  return b || {};
}

module.exports = { sb, bearer, currentUser, readJson, config };
