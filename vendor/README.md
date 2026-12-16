# Vendored libraries

| File | Package | Version | License |
|---|---|---|---|
| `supabase.js` | [`@supabase/supabase-js`](https://www.npmjs.com/package/@supabase/supabase-js) (`dist/umd/supabase.js`, unmodified) | 2.120.1 | MIT (`supabase.LICENSE`) |

Copied in rather than loaded from a CDN so the site keeps working with no build step and no third-party script host. The page only loads it when Supabase is configured.

To update: `npm pack @supabase/supabase-js@2`, unpack, and copy `package/dist/umd/supabase.js` here.
