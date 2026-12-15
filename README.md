# DueDesk

A deadline triage agent for a student week. Paste a messy deadline message (a class-group forward, a professor's email, a portal notice). DueDesk lists the deliverables, resolves the real dates, ranks them, and tells you what to do first.

**The model reads. The rules decide.** The language model only extracts what the message says and copies the date words verbatim; code parses those words against the clock, scores urgency, stakes and submission risk, and produces the plan. No deadline is ever invented: an item with no date becomes a question instead.

## Files

- `index.html`, `styles.css`, `app.js` - the front end (no framework, no build step)
- `engine.js` - the triage engine: date parser, scorer, planner, model call, rules-only fallback. Shared by the serverless API and the browser.
- `api/plan.js` - optional serverless wrapper (Vercel) with a 10-minute cache

## Run it

Static: open `index.html`. The page calls `/api/plan` when it exists and otherwise runs `engine.js` in the browser.

Serverless: `vercel deploy --prod` from this folder.

## Limits

One model call per message. If the model is unavailable the engine falls back to a rule-based read and says so on the page. Dates are resolved in the reader's local timezone.
