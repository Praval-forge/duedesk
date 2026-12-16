# DueDesk

A deadline triage agent for a student week. Paste a messy deadline message (a class-group forward, a professor's email, a portal notice). DueDesk lists the deliverables, resolves the real dates, ranks them, and tells you what to do first.

**The model reads. The rules decide.** The language model only extracts what the message says and copies the date words verbatim; code parses those words against the reader's clock, scores urgency, stakes and submission risk, and produces the plan. No deadline is ever invented: an item with no date becomes a question instead.

## Three modes

| Mode | You paste | You get | Model does | Code does |
|---|---|---|---|---|
| **Deadlines** | a message or notice | ranked items, top 3 steps, questions, calendar export | splits deliverables, copies date words | dates, timezone, scoring, ranking |
| **Plan a brief** | an assignment brief | deliverables, marks split, order of work, vague points, checklist | reads the brief | marks total, word limit, due date |
| **Check my draft** | the brief + your own draft | rubric coverage, per-criterion gaps, requirements, next fixes | marks the draft against the rubric | word count vs. limit, coverage %, drops any "evidence" quote not actually in the draft |

DueDesk plans work and gives feedback. **No mode writes coursework**: the prompts forbid it, and draft check returns instructions ("back the recommendation with a figure"), never wording to paste.

## Files

- `index.html`, `styles.css`, `app.js` - the front end (no framework, no build step; light and dark themes)
- `engine.js` - the engine: date parser, scorer, planner, model calls, rules-only fallback, brief and draft-check shaping. Shared by the API and the browser.
- `api/plan.js` - serverless wrapper (Vercel). `api/engine.js` is a copy of `engine.js`; run `npm run sync` after editing.
- `test/engine.test.js` - parser, routing, fallback and draft-check tests (`npm test`, Node 18+, no dependencies)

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
- The board, done ticks and calendar export live in the browser (localStorage); nothing is stored server-side.
