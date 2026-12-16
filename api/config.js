// Public client config. The Supabase URL and anon (publishable) key are meant to be public:
// row-level security in supabase/schema.sql is what protects the data, not secrecy of the key.
// Never put the service_role / secret key here.
function pick(...names) {
  for (const n of names) { const v = process.env[n]; if (v && String(v).trim()) return String(v).trim(); }
  return '';
}

module.exports = (req, res) => {
  const url = pick('SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL');
  const key = pick('SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  // Refuse a secret key outright, in case one is pasted into the wrong variable.
  const looksSecret = /^sb_secret_/.test(key) || /"role"\s*:\s*"service_role"/.test(decodeJwtPayload(key));
  const enabled = !!(url && key && !looksSecret && /^https:\/\//.test(url));
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.setHeader('Content-Type', 'application/json');
  res.statusCode = 200;
  res.end(JSON.stringify(enabled
    ? { sync: true, supabaseUrl: url.replace(/\/+$/, ''), supabaseKey: key }
    : { sync: false, reason: looksSecret ? 'secret key configured; use the anon/publishable key' : 'not configured' }));
};

function decodeJwtPayload(k) {
  const parts = String(k).split('.');
  if (parts.length !== 3) return '';
  try { return Buffer.from(parts[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); } catch (e) { return ''; }
}
