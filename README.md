# DueDesk

A deadline triage agent for a student week. Paste a messy deadline message (a class-group forward, a professor's email, a portal notice). DueDesk lists the deliverables, resolves the real dates, ranks them, and tells you what to do first.

**The model reads. The rules decide.** The language model only extracts what the message says and copies the date words verbatim; code parses those words against the reader's clock, scores urgency, stakes and submission risk, and produces the plan. No deadline is ever invented: an item with no date becomes a question instead.

## Three modes

| Mode | You paste | You get | Model does | Code does |
|---|---|---|---|---|
| **Deadlines** | a message or notice | ranked items, top 3 steps, questions, calendar export | splits deliverables, copies date words | dates, timezone, scoring, ranking |
| **Plan a brief** | an assignment brief | deliverables, marks split, order of work, vague points, checklist | reads the brief | marks total, word limit, due date |
| **Study** | an assignment (+ optional question) | what it tests, where your class covered it (lecture timestamps, slide pages), concept explanations, practice questions, gaps | explains from your class excerpts only | search over your library, drops any citation that points at an excerpt it was not given |
| **Check my draft** | the brief + your own draft | rubric coverage, per-criterion gaps, requirements, next fixes | marks the draft against the rubric | word count vs. limit, coverage %, drops any "evidence" quote not actually in the draft |

DueDesk plans work and gives feedback. **No mode writes coursework**: the prompts forbid it, and draft check returns instructions ("back the recommendation with a figure"), never wording to paste.

## Files

- `index.html`, `styles.css`, `app.js` - the front end (no framework, no build step; light and dark themes)
- `engine.js` - the engine: date parser, scorer, planner, model calls, rules-only fallback, brief and draft-check shaping. Shared by the API and the browser.
- `api/plan.js` - serverless wrapper (Vercel). `api/engine.js` is a copy of `engine.js`; run `npm run sync` after editing.
- `api/config.js` - hands the browser the public Supabase URL and anon key (refuses a secret key)
- `supabase/schema.sql` - the `board_items` table, row-level security policies and trigger
- `api/library-ingest.js` - reads one uploaded class file with Gemini (transcript with timestamps for recordings, text with page numbers for PDFs), cuts it into passages, embeds them (`gemini-embedding-001`, 768 dims) and stores them
- `api/study.js` - searches the student's library for the passages closest to an assignment and asks Gemini to explain it from those passages
- `api/_lib/` - shared helpers (Gemini, Supabase over HTTP with the student's own token, parsing and chunking)
- `supabase/library.sql` - `materials` and `material_chunks` tables (pgvector), the `match_chunks` search function, the private `materials` storage bucket, all with row-level security
- `vendor/supabase.js` - the Supabase JS client (MIT), vendored so there is still no build step or CDN
- `test/` - parser, routing, fallback, draft-check and config tests (`npm test`, Node 18+, no dependencies)

## Gemini setup

Set these in Vercel → Project → Settings → Environment Variables, then redeploy:

- `GEMINI_API_KEY` (required) - a key from Google AI Studio
- `GEMINI_MODEL` (optional) - tried first, e.g. `gemini-2.5-flash`; falls back through other Flash models on 404/429/503
- `DUEDESK_DEBUG=1` (optional) - adds the provider error to the fallback note

Without a key, the API uses the free Pollinations endpoint. The whole model step fits in a 50-second budget, under the function's 60-second limit.

## Run it

- Static: open `index.html`. The page calls `/api/plan` when it exists and otherwise runs `engine.js` in the browser.
- Serverless: `vercel deploy --prod` from this folder.

## Behaviour notes

- One model call per request. If it fails, deadline mode falls back to a rule-based read and says so; brief and draft-check modes say the model is needed and ask you to retry.
- Dates resolve in the reader's timezone (sent by the browser; India time if unknown). Numeric dates are read day first (19/12). "Next Friday" means next week's Friday, and the other reading is shown.
- The API caches what the model read for 10 minutes, but rescores against the clock on every request and never caches a fallback.
- Calendar export runs entirely in the browser.

## Data and the database

| Signed out | Signed in |
|---|---|
| Board lives in the browser (localStorage), on that device only | Board lives in a Supabase Postgres table, `board_items`, and syncs across devices |

- **Sign-in** is a passwordless magic link sent by Supabase Auth.
- **Security** is row-level security in the database: every policy checks `auth.uid() = user_id`, so a signed-in student can read and change only their own rows, and anonymous visitors get nothing. The browser talks to Supabase directly with the public anon key; the key is public by design, the policies are what protect the data.
- **What is stored**: title, course, due date and label, the short date phrase, route, score, done and timestamps. Pasted messages and drafts are never stored.
- **First sign-in** moves anything tracked in that browser into the account, then clears the local copy.
- **Delete my data** removes every row for the account. Deleting the user in Supabase also deletes their rows (`on delete cascade`).
- Changes save immediately; another device picks them up when its tab regains focus.

## Supabase setup (about 10 minutes)

1. Create a free project at [supabase.com](https://supabase.com).
2. **SQL Editor → New query**: paste `supabase/schema.sql`, click **Run**. It is safe to run again.
3. **Authentication → URL Configuration**: set **Site URL** to your live site (for example `https://duedesk-iota.vercel.app`) and add `https://*-praval-forge.vercel.app/**` under **Redirect URLs** if you want sign-in to work on preview deployments too. (Adjust the pattern to your Vercel team slug.)
4. **Project Settings → API**: copy the **Project URL** and the **anon / publishable** key. Never use the `service_role` / secret key in this app.
5. **Vercel → Settings → Environment Variables**: add `SUPABASE_URL` and `SUPABASE_ANON_KEY` (Production and Preview), then redeploy. The Vercel Supabase integration's `NEXT_PUBLIC_*` names work too.

6. For the class library and Study mode: run `supabase/library.sql` too (after `schema.sql`). It enables pgvector and creates the private `materials` storage bucket.

Until those two variables are set, the page behaves exactly as before: no sign-in box, board in the browser.

Supabase's built-in email sender allows only a few sign-in emails per hour. For real use, add your own SMTP provider under **Authentication → Emails → SMTP Settings**. Some school mail systems hold or scan links before delivery; if links arrive already expired, try a personal address.

## Class library and Study mode

1. Signed in, add files under **Class library** with a course name: PDF slides or readings, plain-text notes, recordings (MP3 is the safest audio format; M4A, WAV and MP4 also work). Up to 50 MB each on the Supabase free plan; export PowerPoint and Word to PDF.
2. The browser uploads the file straight to the private `materials` bucket, then calls `/api/library-ingest`, which runs **as the student** (their access token, no service-role key) so row-level security applies to the server too.
3. Gemini transcribes recordings with `[[mm:ss]]` markers and extracts PDFs with `[[p. N]]` markers; code splits the text into passages (about 700 characters for recordings, 1,200 for documents) that keep their timestamp or page range, embeds them, and stores them.
4. **Study** embeds the assignment, runs `match_chunks` (cosine similarity over the student's own passages only), keeps the passages close to the best match, and sends them to Gemini as `[S1]`, `[S2]`... Code removes any citation to a label it did not send and lists only the sources actually cited.

Study mode explains what an assignment tests and where the class taught it. It does not write the assignment: the prompt forbids it, and every field is length-capped in code.

Limits: a long recording can take a few minutes to read (the ingest function is allowed 300 s; Vercel projects without Fluid compute are capped lower). Very long files are marked "Partly read" if Gemini's output limit is reached.

### Nexus

Materials carry a `source` column (`upload` or `nexus`) so a Nexus importer can feed the same pipeline. The importer itself needs Nexus's API details (see the open pull request).
