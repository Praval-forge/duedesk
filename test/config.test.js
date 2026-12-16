const test = require('node:test');
const assert = require('node:assert/strict');
const handler = require('../api/config.js');

function call(env) {
  const saved = {};
  const names = ['SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'SUPABASE_PUBLISHABLE_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'];
  names.forEach((n) => { saved[n] = process.env[n]; delete process.env[n]; });
  Object.assign(process.env, env);
  let body = '';
  handler({}, { setHeader() {}, end(b) { body = b; } });
  names.forEach((n) => { if (saved[n] === undefined) delete process.env[n]; else process.env[n] = saved[n]; });
  return JSON.parse(body);
}
const jwt = (payload) => 'x.' + Buffer.from(JSON.stringify(payload)).toString('base64url') + '.y';

test('sync is off until both URL and key are set', () => {
  assert.equal(call({}).sync, false);
  assert.equal(call({ SUPABASE_URL: 'https://p.supabase.co' }).sync, false);
});

test('returns the public URL and key, trailing slash trimmed', () => {
  const out = call({ SUPABASE_URL: 'https://p.supabase.co/', SUPABASE_ANON_KEY: jwt({ role: 'anon' }) });
  assert.equal(out.sync, true);
  assert.equal(out.supabaseUrl, 'https://p.supabase.co');
});

test('accepts the names the Vercel Supabase integration uses', () => {
  assert.equal(call({ NEXT_PUBLIC_SUPABASE_URL: 'https://p.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_abc' }).sync, true);
});

test('never hands a secret key to the browser', () => {
  for (const key of ['sb_secret_abc', jwt({ role: 'service_role' })]) {
    const out = call({ SUPABASE_URL: 'https://p.supabase.co', SUPABASE_ANON_KEY: key });
    assert.equal(out.sync, false);
    assert.equal(out.supabaseKey, undefined);
  }
});

test('rejects a non-https URL', () => {
  assert.equal(call({ SUPABASE_URL: 'http://p.supabase.co', SUPABASE_ANON_KEY: 'sb_publishable_abc' }).sync, false);
});
