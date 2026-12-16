/* DueDesk engine — the model reads, the rules decide.
 * Shared by the serverless API (Node) and the browser (static hosting). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.DueDeskEngine = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  var DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  var MONTH_LABEL = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var DAY_LABEL = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function pad(n) { return n < 10 ? '0' + n : '' + n; }

  /* Deadlines are read in the user's zone, not the server's. Vercel runs on UTC,
     so 4:52 AM in India is still the previous day in UTC: "tomorrow" would land on
     the wrong date. Everything below works on a wall-clock Date shifted into IST,
     and converts back to a real instant at the end. */
  var TZ_OFFSET_MIN = 330;
  function offsetMs(opts) { return (opts && typeof opts.tzOffsetMin === 'number' ? opts.tzOffsetMin : TZ_OFFSET_MIN) * 60000; }
  function wall(d, opts) { return new Date(d.getTime() + offsetMs(opts)); }
  function real(d, opts) { return new Date(d.getTime() - offsetMs(opts)); }

  /* Month names must be whole words: "25 marks" is not 25 March, "decide" is not December. */
  var MONTH_RE = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
  var DAY_MONTH = new RegExp('\\b(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:of\\s+)?(' + MONTH_RE + ')\\b', 'i');
  var MONTH_DAY = new RegExp('\\b(' + MONTH_RE + ')\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\b', 'i');
  /* Numeric dates are read day first (dd/mm), the way they are written in India. */
  var NUMERIC = /\b(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2}|\d{4}))?\b/;
  var WEEKDAY = /\b(next\s+|this\s+|coming\s+)?(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|rsday|nesday|urday|s)?\b/;
  var NUM_WORD = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };

  function parseTime(s) {
    var m = /\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(s);
    if (m) {
      var h = parseInt(m[1], 10), mi = m[2] ? parseInt(m[2], 10) : 0, ap = m[3].toLowerCase()[0];
      if (h >= 1 && h <= 12 && mi < 60) {
        if (ap === 'p' && h < 12) h += 12;
        if (ap === 'a' && h === 12) h = 0;
        return { h: h, m: mi, explicit: true };
      }
    }
    var h24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(s) || /\b([01]\d|2[0-3])([0-5]\d)\s*hrs?\b/.exec(s);
    if (h24) return { h: parseInt(h24[1], 10), m: parseInt(h24[2], 10), explicit: true };
    if (/\bnoon\b/.test(s)) return { h: 12, m: 0, explicit: true };
    if (/\bmidnight\b/.test(s)) return { h: 23, m: 59, explicit: true };
    if (/\b(eod|end of day|end of the day)\b/.test(s)) return { h: 23, m: 59, explicit: true };
    return { h: 23, m: 59, explicit: false };
  }

  function dayStart(d) { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0)); }
  function onDay(d, addDays, t) { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + addDays, t.h, t.m, 0, 0)); }

  /* Turn a messy phrase like "before Mon 14 Dec 10 AM" or "tomorrow 5pm" into one absolute instant.
     Everything is computed on the reader's wall clock (opts.tzOffsetMin, IST by default). */
  function parseDue(phrase, now, opts) {
    var s = String(phrase || '').toLowerCase();
    var out = { date: null, precision: 'none', hasTime: false, ambiguous: false, note: '' };
    if (!s.trim()) return out;

    var t = parseTime(s);
    var base = wall(now instanceof Date ? now : new Date(now), opts);
    var y = base.getUTCFullYear();
    var noTime = 'No time given — treated as end of that day.';

    function finish(wallDate, extra) {
      out.date = real(wallDate, opts);
      out.precision = t.explicit ? 'exact' : 'day';
      out.hasTime = t.explicit;
      if (extra) { out.ambiguous = true; out.note = extra; }
      else if (!t.explicit) out.note = noTime;
      return out;
    }

    /* 1. A calendar date: "19 dec", "Dec 19th", "19/12". */
    var found = null, numericNote = '';
    var dm = DAY_MONTH.exec(s), md = MONTH_DAY.exec(s), nm = NUMERIC.exec(s);
    if (dm) found = { y: y, m: MONTHS[dm[2].slice(0, 3)], d: parseInt(dm[1], 10), fixedYear: false };
    else if (md) found = { y: y, m: MONTHS[md[1].slice(0, 3)], d: parseInt(md[2], 10), fixedYear: false };
    else if (nm) {
      var nd = parseInt(nm[1], 10), nmo = parseInt(nm[2], 10);
      if (nd >= 1 && nd <= 31 && nmo >= 1 && nmo <= 12) {
        var ny = nm[3] ? parseInt(nm[3], 10) : y;
        if (ny < 100) ny += 2000;
        found = { y: ny, m: nmo - 1, d: nd, fixedYear: !!nm[3] };
        if (nd <= 12 && nd !== nmo) numericNote = 'Read ' + nm[0] + ' as day/month (' + nd + ' ' + MONTH_LABEL[nmo - 1] + ').';
      }
    }
    if (found && found.d >= 1 && found.d <= 31) {
      var probe = new Date(Date.UTC(found.y, found.m, found.d, t.h, t.m, 0, 0));
      if (probe.getUTCMonth() === found.m) {
        if (!found.fixedYear && probe.getTime() - base.getTime() < -180 * 86400000) probe = new Date(Date.UTC(found.y + 1, found.m, found.d, t.h, t.m, 0, 0));
        return finish(probe, numericNote);
      }
    }

    /* 2. Relative days: "today", "tonight", "tomorrow", "day after tomorrow". */
    var rel = /\b(day after tomorrow|today|tonight|tomorrow|tmrw|tmr)\b/.exec(s);
    if (rel) {
      var d0 = dayStart(base);
      var word = rel[1];
      var add = (word === 'tomorrow' || word === 'tmrw' || word === 'tmr') ? 1 : word === 'day after tomorrow' ? 2 : 0;
      var dd = onDay(d0, add, t);
      finish(dd, '');
      if (add === 0 && t.explicit && dd.getTime() < base.getTime()) { out.ambiguous = true; out.note = 'That time already passed today — check if it means tomorrow.'; }
      return out;
    }

    /* 3. Offsets: "in 4 days", "in 2 hours", "in a week". */
    var inN = /\bin\s+(\d{1,2}|an?|one|two|three|four|five|six|seven|ten)\s*(hours?|hrs?|days?|weeks?)\b/.exec(s);
    if (inN) {
      var n = /\d/.test(inN[1]) ? parseInt(inN[1], 10) : NUM_WORD[inN[1]];
      if (inN[2].charAt(0) === 'h') {
        out.date = real(new Date(base.getTime() + n * 3600000), opts);
        out.precision = 'exact';
        out.hasTime = true;
        return out;
      }
      var days = inN[2].charAt(0) === 'w' ? n * 7 : n;
      return finish(onDay(dayStart(base), days, t), '');
    }

    /* 4. A weekday: "fri", "next monday", "this sat". */
    var wd = WEEKDAY.exec(s);
    if (wd) {
      var target = DAYS[wd[2]];
      var start = dayStart(base);
      var dow = start.getUTCDay();
      var diff = (target - dow + 7) % 7;
      var cand = onDay(start, diff, t);
      if (diff === 0 && cand.getTime() < base.getTime()) cand = onDay(start, 7, t);
      if (wd[1] && wd[1].indexOf('next') === 0) {
        /* "next Friday" = the Friday of next week (weeks start Monday). */
        var toMon = ((8 - dow) % 7) || 7;
        var nextWeek = onDay(start, toMon + (target + 6) % 7, t);
        var alt = cand.getTime() === nextWeek.getTime() ? '' :
          ' If it meant the coming one, that is ' + DAY_LABEL[target] + ' ' + cand.getUTCDate() + ' ' + MONTH_LABEL[cand.getUTCMonth()] + '.';
        return finish(nextWeek, '"Next ' + DAY_LABEL[target] + '" read as next week\'s ' + DAY_LABEL[target] + ' (' + nextWeek.getUTCDate() + ' ' + MONTH_LABEL[nextWeek.getUTCMonth()] + ').' + alt);
      }
      return finish(cand, 'Only a weekday was given — resolved to the coming ' + DAY_LABEL[target] + '.');
    }

    /* 5. A bare time: assume today. */
    if (t.explicit) return finish(onDay(dayStart(base), 0, t), 'A time but no date — assumed today.');

    return out;
  }

  function stakesOf(item) {
    var s = ((item.title || '') + ' ' + (item.course || '') + ' ' + (item.requirements || '') + ' ' + (item.due_phrase || '')).toLowerCase();
    if (/\b(end term|end-term|final|evaluation|viva|graded|weighted|mandatory|no extension|counts toward)\b/.test(s)) return { level: 'high', pts: 25 };
    if (/\b(submit|submission|assignment|workbook|presentation|project|report|deliverable)\b/.test(s)) return { level: 'medium', pts: 15 };
    if (/\b(not scored|optional|reading|practice|no submission)\b/.test(s)) return { level: 'low', pts: 2 };
    return { level: 'medium', pts: 10 };
  }

  /* Whole words only: "format" is not a form, "Applied AI" is not an app, "handout" is not a hand-in. */
  function routeOf(item) {
    var s = ((item.route || '') + ' ' + (item.requirements || '') + ' ' + (item.due_phrase || '')).toLowerCase();
    var hasForm = /\b(google forms?|g-?forms?|forms\.gle|forms?)\b/.test(s);
    var hasPortal = /\b(nexus|portal|lms|moodle|canvas|blackboard|google classroom|classroom|dashboard|app|website|drive link|upload(?:ed)?)\b/.test(s);
    if (hasForm && hasPortal) return { label: 'Two places', risk: 15, note: 'Form + portal — a submission only counts once both are done.' };
    if (hasPortal) return { label: 'Portal', risk: 8, note: 'Portal submission.' };
    if (hasForm) return { label: 'Google Form', risk: 10, note: 'Form only — no receipt unless you keep the confirmation.' };
    if (/\b(e-?mail(?:ed)?|mail it|inbox)\b/.test(s)) return { label: 'Email', risk: 6, note: 'Email submission.' };
    if (/\b(in class|in-class|hand(?:ed)? in|hand it in|hard ?copy|bring|print(?:ed|out)?|attendance|in person|in-person)\b/.test(s)) return { label: 'In class', risk: 5, note: 'In person or in class.' };
    return { label: 'Unclear', risk: 12, note: 'Where to submit is not stated.' };
  }

  function scoreItem(item, now, opts) {
    var due = parseDue(item.due_phrase || item.due_raw || '', now, opts);
    var hours = due.date ? (due.date.getTime() - now.getTime()) / 3600000 : null;
    var urgency, urgencyNote;
    if (hours === null) { urgency = 40; urgencyNote = 'No date found.'; }
    else if (hours < 0) { urgency = 100; urgencyNote = 'Already past due.'; }
    else if (hours <= 24) { urgency = 90; urgencyNote = 'Due within a day.'; }
    else if (hours <= 72) { urgency = 75; urgencyNote = 'Due within three days.'; }
    else if (hours <= 168) { urgency = 55; urgencyNote = 'Due this week.'; }
    else { urgency = 30; urgencyNote = 'More than a week away.'; }

    var st = stakesOf(item);
    var rt = routeOf(item);
    var effort = /\b(build|create|make|design|deck|slides|report|essay|xlsx|sheet|spreadsheet|video|record|prototype|code|analysis)\b/i.test((item.requirements || '') + ' ' + (item.title || '')) ? 10 : 0;

    var score = Math.min(100, Math.round(urgency * 0.55 + st.pts + rt.risk + effort));
    var bucket = 'later';
    if (due.date === null) bucket = 'needs-date';
    else if (hours < 0) bucket = 'overdue';
    else if (hours <= 24) bucket = 'now';
    else if (hours <= 72) bucket = 'today';
    else if (hours <= 168) bucket = 'week';

    var dueLabel = 'No date found';
    if (due.date) {
      var dw = wall(due.date, opts);
      dueLabel = DAY_LABEL[dw.getUTCDay()] + ' ' + dw.getUTCDate() + ' ' + MONTH_LABEL[dw.getUTCMonth()] +
        (due.hasTime ? ', ' + formatTime(due.date, opts) : '');
    }

    var flags = [];
    if (due.ambiguous) flags.push(due.note);
    if (due.date === null) flags.push('No deadline in the text — ask before planning around it.');
    if (rt.label === 'Unclear') flags.push(rt.note);
    if (rt.label === 'Two places') flags.push(rt.note);
    if (item.confidence !== undefined && item.confidence < 0.6) flags.push('Low confidence reading — check the original message.');

    return {
      title: shorten(String(item.title || 'Untitled item')),
      course: String(item.course || '').trim(),
      due_phrase: String(item.due_phrase || item.due_raw || '').trim(),
      due_iso: due.date ? due.date.toISOString() : null,
      due_label: dueLabel,
      due_precision: due.precision,
      hours_left: hours === null ? null : Math.round(hours * 10) / 10,
      route: rt.label,
      requirements: String(item.requirements || '').trim(),
      stakes: st.level,
      score: score,
      bucket: bucket,
      breakdown: { urgency: Math.round(urgency * 0.55), stakes: st.pts, route_risk: rt.risk, effort: effort },
      why: [urgencyNote, 'Stakes: ' + st.level + '.', rt.note].concat(due.note ? [due.note] : []),
      flags: flags,
      confidence: item.confidence === undefined ? 0.8 : item.confidence
    };
  }

  function shorten(s) {
    var t = String(s).replace(/\s+/g, ' ').trim().replace(/[\s,;:.]+$/, '');
    if (t.length > 78) {
      var cut = t.slice(0, 78);
      var sp = cut.lastIndexOf(' ');
      t = (sp > 40 ? cut.slice(0, sp) : cut) + '...';
    }
    return t.charAt(0).toUpperCase() + t.slice(1);
  }

  function formatTime(d, opts) {
    var w = wall(d, opts);
    var h = w.getUTCHours(), m = w.getUTCMinutes(), ap = h >= 12 ? 'PM' : 'AM';
    var hh = h % 12; if (hh === 0) hh = 12;
    return hh + (m ? ':' + pad(m) : '') + ' ' + ap;
  }

  var BUCKET_ORDER = ['overdue', 'now', 'today', 'week', 'later', 'needs-date'];
  var BUCKET_LABEL = {
    overdue: 'Past due',
    now: 'Do now',
    today: 'Next 3 days',
    week: 'This week',
    later: 'Later',
    'needs-date': 'Needs a date'
  };

  function buildPlan(items) {
    var sorted = items.slice().sort(function (a, b) { return b.score - a.score; });
    var doNow = sorted.filter(function (i) { return i.bucket === 'now' || i.bucket === 'overdue'; }).slice(0, 3);
    if (!doNow.length) doNow = sorted.filter(function (i) { return i.bucket === 'today'; }).slice(0, 3);
    if (!doNow.length) doNow = sorted.slice(0, 3);

    var questions = [];
    items.forEach(function (i) {
      if (i.bucket === 'needs-date') questions.push('"' + i.title + '" has no deadline in the message — when is it due?');
      if (i.route === 'Unclear') questions.push('"' + i.title + '" does not say where to submit — ask which portal or form.');
      if (i.due_precision === 'day') questions.push('"' + i.title + '" has no time — confirm whether it is end of day.');
    });

    var headline;
    if (!items.length) headline = 'No deadlines found in that text.';
    else if (doNow.length) {
      headline = 'Start with ' + doNow[0].title + ' — ' + (doNow[0].bucket === 'overdue' ? 'it is already past due' : 'it is the next thing to go wrong') + '.';
    } else headline = 'Nothing urgent in that message.';

    var steps = doNow.map(function (i, idx) {
      var act = i.route === 'Two places' ? 'Submit in the portal and fill the form, then screenshot the receipt.'
        : i.route === 'Portal' ? 'Submit in the portal and keep the confirmation.'
        : i.route === 'Google Form' ? 'Fill the form and keep the confirmation screenshot.'
        : i.route === 'Email' ? 'Email it and keep the sent copy.'
        : i.route === 'In class' ? 'Prepare the physical copy before class.'
        : 'Find out where it goes before doing the work.';
      return { rank: idx + 1, title: i.title, action: act, due_label: i.due_label, route: i.route };
    });

    return { headline: headline, steps: steps, questions: dedupe(questions).slice(0, 4), buckets: BUCKET_ORDER, bucket_labels: BUCKET_LABEL };
  }

  function dedupe(a) { var seen = {}; return a.filter(function (x) { if (seen[x]) return false; seen[x] = 1; return true; }); }

  /* ---------- model layer ---------- */

  var SYSTEM_PROMPT = [
    'You read messy school and work messages and list the deadline items in them.',
    'Return ONLY a JSON object, no prose, no markdown fences, in this shape:',
    '{"items":[{"title":"short label of the task","course":"course or sender if stated","due_phrase":"the exact words that carry the date, copied verbatim","route":"where it must be submitted, if stated","requirements":"what has to be produced, if stated","confidence":0.0}]}',
    'Rules:',
    '- Copy due_phrase verbatim from the message. Never convert or invent a date; another program does the date math.',
    '- One item per distinct deliverable. Split a message that names three submissions into three items.',
    '- Ignore chit-chat, greetings and anything that is not a deadline or deliverable.',
    '- If a task has no date words at all, still include it with an empty due_phrase and confidence below 0.6.',
    '- If nothing in the text is a deadline, return {"items":[]}.'
  ].join('\n');

  function extractJSON(text) {
    if (!text) return null;
    var t = String(text).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    var start = t.indexOf('{'), end = t.lastIndexOf('}');
    if (start === -1 || end === -1 || end <= start) return null;
    try { return JSON.parse(t.slice(start, end + 1)); } catch (e) { return null; }
  }

  function withTimeout(promise, ms, label) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; reject(new Error((label || 'request') + ' timed out')); } }, ms);
      promise.then(function (v) { if (!done) { done = true; clearTimeout(timer); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(timer); reject(e); } });
    });
  }

  function callPollinations(messages, opts) {
    var headers = { 'Content-Type': 'application/json' };
    if (opts.pollinationsToken) headers.Authorization = 'Bearer ' + opts.pollinationsToken;
    var body = { model: opts.pollinationsModel || 'openai-fast', messages: messages };
    return withTimeout(fetch('https://text.pollinations.ai/openai', {
      method: 'POST', headers: headers, body: JSON.stringify(body)
    }).then(function (r) {
      return r.text().then(function (txt) {
        if (r.status === 402) throw new Error('free model is busy: one request every 45 seconds');
        if (!r.ok) throw new Error('pollinations ' + r.status + ': ' + txt.slice(0, 120));
        var j = JSON.parse(txt);
        return { text: j.choices && j.choices[0] && j.choices[0].message ? j.choices[0].message.content : '', provider: 'pollinations', model: j.model || 'openai' };
      });
    }), opts.timeoutMs || 45000, 'model');
  }

  function httpError(provider, status, txt) {
    var e = new Error(provider + ' ' + status + ': ' + String(txt || '').slice(0, 140));
    e.status = status;
    return e;
  }

  function callGemini(messages, opts) {
    var sys = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; }).join('\n');
    var user = messages.filter(function (m) { return m.role !== 'system'; }).map(function (m) { return m.content; }).join('\n\n');
    var model = opts.geminiModel || 'gemini-2.5-flash';
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
    var body = {
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    };
    /* The key goes in a header, not the URL, so it never lands in a request log. */
    return withTimeout(fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': opts.geminiKey }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.text().then(function (txt) {
          if (!r.ok) throw httpError('gemini', r.status, txt);
          var j = JSON.parse(txt);
          var cand = j.candidates && j.candidates[0];
          var text = cand && cand.content && cand.content.parts ? cand.content.parts.map(function (p) { return p.text || ''; }).join('') : '';
          if (!text) throw new Error('gemini returned no text' + (cand && cand.finishReason ? ' (' + cand.finishReason + ')' : ''));
          return { text: text, provider: 'gemini', model: model };
        });
      }), opts.timeoutMs || 30000, 'gemini');
  }

  var GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash-lite', 'gemini-flash-lite-latest'];

  /* Try the configured Gemini model first, then the fallbacks, inside one time budget so the
     whole call fits the serverless limit. A bad key (400/401/403) stops at once: no other
     model will accept it either. */
  function callModel(messages, opts) {
    if (!opts.geminiKey) return callPollinations(messages, opts);
    var models = dedupe([opts.geminiModel].concat(GEMINI_MODELS).filter(Boolean));
    var deadline = Date.now() + (opts.budgetMs || 50000);
    var i = 0;
    var next = function (lastErr) {
      if (lastErr && (lastErr.status === 400 || lastErr.status === 401 || lastErr.status === 403)) throw lastErr;
      var left = deadline - Date.now();
      if (i >= models.length || left < 3000) throw lastErr || new Error('model timed out');
      var m = models[i++];
      var gap = i > 1 && lastErr && (lastErr.status === 429 || lastErr.status === 503) ? 600 : 0;
      return new Promise(function (res) { setTimeout(res, gap); })
        .then(function () { return callGemini(messages, Object.assign({}, opts, { geminiModel: m, timeoutMs: Math.min(opts.timeoutMs || 30000, left - gap) })); })
        .catch(next);
    };
    return next(null);
  }

  /* ---------- rules-only fallback ---------- */

  var DEADLINE_HINT = /\b(due|deadline|submit|submission|before|till|until|by|reminder|last date|end term|evaluation|extension|workbook|assignment|quiz|test|exam|presentation|form|portal|mandatory)\b/i;
  var SKIP_HINT = /\b(not scored|no submission|nothing to submit|ignore this|ignore|optional|for information|when you get a chance)\b/i;
  var HEADER_HINT = /^(new (items|notices?|updates?)|dear\b|regards|hi\b|hello\b|thanks|thank you|best\b)/i;

  function hasDate(s) {
    s = String(s).toLowerCase();
    return DAY_MONTH.test(s) || MONTH_DAY.test(s) || NUMERIC.test(s) || WEEKDAY.test(s) ||
      /\b(today|tonight|tomorrow|tmrw|tmr|in\s+\S+\s+(hours?|days?|weeks?))\b/.test(s) || parseTime(s).explicit;
  }

  function splitChunks(text) {
    return String(text || '')
      .split(/\n+|(?<=[.!?;])\s+(?=[A-Z0-9])/)
      .map(function (s) { return s.trim().replace(/^([-*•]|\d{1,2}[.)])\s*/, ''); })
      .filter(function (s) { return s.length > 3; });
  }

  function rulesExtract(text) {
    var items = [];
    splitChunks(text).forEach(function (chunk) {
      if (HEADER_HINT.test(chunk) && !hasDate(chunk)) return;
      if (!DEADLINE_HINT.test(chunk) && !hasDate(chunk)) return;
      if (SKIP_HINT.test(chunk)) return;
      var title = chunk.replace(/\s+/g, ' ')
        .replace(/^(guys|hi all|hey all|hey|reminder|note|psa|fyi|update)[,;:\s-]*/i, '')
        .replace(/^(from\s+\w+(\s+\w+)?\s*[:,]\s*)/i, '')
        .replace(/^\w+\s+(sir|ma'?am|madam)\s+reminder\s*[:,-]\s*/i, '')
        .slice(0, 110);
      items.push({ title: title, course: '', due_phrase: hasDate(chunk) ? chunk : '', route: chunk, requirements: '', confidence: 0.45 });
    });
    return { items: items };
  }

  /* ---------- deadline mode ---------- */

  function todayLine(now, opts) {
    var w = wall(now, opts);
    return DAY_LABEL[w.getUTCDay()] + ' ' + w.getUTCDate() + ' ' + MONTH_LABEL[w.getUTCMonth()] + ' ' + w.getUTCFullYear();
  }

  /* The model step on its own, so the server can cache what the model read and still
     rescore it against the clock on every request. */
  function extractDeadlines(text, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: 'Today is ' + todayLine(now, opts) + ' (reader\'s local date). Message to read:\n\n' + text }
    ];
    return callModel(messages, opts).then(function (res) {
      var parsed = extractJSON(res.text);
      if (!parsed || !Array.isArray(parsed.items)) throw new Error('model returned unreadable JSON');
      return { items: parsed.items.slice(0, 25), provider: res.provider, model: res.model };
    });
  }

  function assemble(raw, source, now, opts, note) {
    var items = raw.items.map(function (i) { return scoreItem(i, now, opts); });
    return {
      ok: true, mode: 'deadline', source: source, provider: raw.provider, model: raw.model,
      generated_at: now.toISOString(), tz_offset_min: offsetMs(opts) / 60000,
      items: items, plan: buildPlan(items), note: note || ''
    };
  }

  function triage(text, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var clean = String(text || '').trim().slice(0, 6000);
    if (!clean) return Promise.reject(new Error('Nothing to read.'));
    var read = opts.extracted ? Promise.resolve(opts.extracted)
      : opts.modelError ? Promise.reject(opts.modelError)
      : extractDeadlines(clean, opts);
    return read.then(function (raw) {
      return assemble(raw, 'model', now, opts);
    }).catch(function (err) {
      var fallback = rulesExtract(clean);
      fallback.provider = 'rules'; fallback.model = 'rules';
      return assemble(fallback, 'rules', now, opts,
        'The live model is unavailable right now, so this is the rule-based read. It finds the dates and ranks them, but it reads less nuance than the model does. Try again in a minute for the full read.' +
        (opts.debug ? ' [' + String(err && err.message || '').slice(0, 160) + ']' : ''));
    });
  }

  /* ---------- shared helpers for the model-only modes ---------- */

  function clip(v, max) {
    var t = String(v == null ? '' : v).replace(/\s+/g, ' ').trim();
    if (t.length <= max) return t;
    return t.slice(0, max).replace(/\s+\S*$/, '') + '...';
  }
  function list(v, max) {
    if (!Array.isArray(v)) return [];
    return v.map(function (x) { return clip(typeof x === 'string' ? x : (x && (x.name || x.step || x.text)) || '', max); })
      .filter(function (x) { return x.length > 1; })
      .slice(0, 12);
  }
  function modelDown(mode, now, err, opts, what) {
    return { ok: false, mode: mode, source: 'none', provider: 'none', model: 'none', generated_at: now.toISOString(),
      note: what + ' needs the live model, and it did not answer just now. Try again in a minute.' + (opts.debug ? ' [' + String(err && err.message || '').slice(0, 160) + ']' : '') };
  }

  /* ---------- brief mode: plan the work, never write it ---------- */

  var BRIEF_SYSTEM = [
    'You plan coursework. You never write it.',
    'Read an assignment brief and return ONLY a JSON object, no prose, no markdown fences:',
    '{"task":"one line: what has to be produced","deliverables":["what must be handed in"],"criteria":[{"name":"criterion","weight":0}],"requirements":["hard constraints only"],"due_phrase":"the words that carry the deadline, copied verbatim, or empty","vague":["what the brief does not settle"],"questions":["one question per vague point, for the instructor"],"checklist":["what must be true before submitting"],"order":[{"step":"one action","why":"one line"}]}',
    'Rules:',
    '- Never write any part of the assignment: no paragraphs, no essay text, no answers, no report sections, no code solutions, no slide copy.',
    '- deliverables are the things handed in (a report, a sheet, a deck), never their content.',
    '- criteria: copy the marking criteria and weights exactly as the brief states them. If no weights are given, use 0.',
    '- requirements: hard constraints only (word count, format, deadline, individual or group, tools to use).',
    '- vague: what the brief leaves open that would change the work.',
    '- order: at most 5 steps, in the order they must be done, each with a one line reason.',
    '- Every string under 160 characters. No prose paragraphs anywhere.',
    '- If the text is not an assignment brief, return {"task":"","deliverables":[],"criteria":[],"requirements":[],"due_phrase":"","vague":[],"questions":[],"checklist":[],"order":[]}.'
  ].join('\n');

  function shapeCriteria(raw) {
    var crit = Array.isArray(raw) ? raw.slice(0, 10) : [];
    var out = [], total = 0;
    crit.forEach(function (c) {
      var w = Number(c && c.weight);
      if (!isFinite(w) || w < 0) w = 0;
      total += w;
      out.push({ name: clip(c && c.name, 110), weight: Math.round(w * 10) / 10 });
    });
    return { list: out.filter(function (c) { return c.name; }), total: Math.round(total * 10) / 10 };
  }

  function weightFlags(c) {
    if (c.list.length && c.total === 0) return ['The brief does not state weights, so the criteria are listed without them.'];
    if (c.list.length && Math.abs(c.total - 100) > 0.5) return ['The criteria in the brief add up to ' + c.total + ', not 100.'];
    return [];
  }

  /* Word limits are read from the brief by code, not by the model. */
  function wordLimit(text) {
    var s = String(text || '').toLowerCase().replace(/(\d),(\d{3})/g, '$1$2');
    var m = /\b(\d{2,5})\s*(?:-|to|–)\s*(\d{2,5})\s*words?\b/.exec(s);
    if (m) return { min: +m[1], max: +m[2], label: m[1] + '–' + m[2] + ' words' };
    m = /\b(?:max(?:imum)?|up to|no more than|not exceed(?:ing)?|limit of)\s*(\d{2,5})\s*words?\b/.exec(s) || /\b(\d{2,5})\s*words?\s*(?:max(?:imum)?|limit)\b/.exec(s);
    if (m) return { min: 0, max: +m[1], label: 'at most ' + m[1] + ' words' };
    m = /\b(\d{2,5})\s*-?\s*words?\b/.exec(s);
    if (!m) return null;
    var n = +m[1];
    var tol = /(?:plus or minus|\+\/-|±|\+-)\s*(\d{1,2})\s*%/.exec(s);
    var pct = tol ? +tol[1] : 10;
    return { min: Math.round(n * (1 - pct / 100)), max: Math.round(n * (1 + pct / 100)), label: n + ' words ± ' + pct + '%' + (tol ? '' : ' (assumed)') };
  }

  function countWords(text) {
    var m = String(text || '').match(/[A-Za-z0-9À-ɏ]+(?:['’-][A-Za-z0-9À-ɏ]+)*/g);
    return m ? m.length : 0;
  }

  function shapeBrief(parsed, briefText, now, opts) {
    var c = shapeCriteria(parsed && parsed.criteria);
    var out = {
      task: clip(parsed && parsed.task, 160), deliverables: list(parsed && parsed.deliverables, 120), criteria: c.list,
      requirements: list(parsed && parsed.requirements, 160), vague: list(parsed && parsed.vague, 160),
      questions: list(parsed && parsed.questions, 180), checklist: list(parsed && parsed.checklist, 160),
      order: [], flags: weightFlags(c), weight_total: c.total, word_limit: wordLimit(briefText), due: null
    };
    var ord = Array.isArray(parsed && parsed.order) ? parsed.order.slice(0, 6) : [];
    ord.forEach(function (o, i) { out.order.push({ rank: i + 1, step: clip(o && o.step, 140), why: clip(o && o.why, 140) }); });
    var phrase = parsed && typeof parsed.due_phrase === 'string' ? parsed.due_phrase : '';
    if (phrase) {
      var item = scoreItem({ title: out.task || 'Assignment', due_phrase: phrase, route: (out.requirements || []).join(' ') }, now, opts);
      if (item.due_iso) out.due = { label: item.due_label, iso: item.due_iso, hours_left: item.hours_left, phrase: phrase };
    }
    return out;
  }

  function planBrief(text, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var clean = String(text || '').trim().slice(0, 6000);
    if (!clean) return Promise.reject(new Error('Nothing to read.'));
    var messages = [
      { role: 'system', content: BRIEF_SYSTEM },
      { role: 'user', content: 'Assignment brief to plan around (do not write any of it):\n\n' + clean }
    ];
    return callModel(messages, opts).then(function (res) {
      var parsed = extractJSON(res.text);
      if (!parsed) throw new Error('model returned unreadable JSON');
      return { ok: true, mode: 'brief', source: 'model', provider: res.provider, model: res.model, generated_at: now.toISOString(), brief: shapeBrief(parsed, clean, now, opts), note: '' };
    }).catch(function (err) {
      return Object.assign(modelDown('brief', now, err, opts, 'Brief mode'), { brief: null });
    });
  }

  /* ---------- draft check: feedback on the student's own draft, never a rewrite ---------- */

  var CHECK_SYSTEM = [
    'You are a strict marker giving feedback on a student\'s own draft against their assignment brief.',
    'You never write, rewrite, extend or paraphrase any part of the draft. You only say what is covered and what is missing.',
    'Return ONLY a JSON object, no prose, no markdown fences:',
    '{"summary":"one line on where the draft stands","criteria":[{"name":"criterion from the brief","weight":0,"status":"covered|thin|missing","evidence":"a short quote (under 15 words) copied from the draft that shows it, or empty","gap":"what is missing, as an instruction to the student"}],"requirements":[{"rule":"a hard requirement from the brief","status":"met|not met|cannot tell","detail":"one line"}],"strengths":["what already works"],"next":["the three most valuable things to fix, as instructions"]}',
    'Rules:',
    '- Copy the criteria and weights from the brief. If the brief has no marking criteria, use the deliverables and the task as criteria with weight 0.',
    '- "gap" and "next" are instructions ("Back the recommendation with a figure from the annual report"), never replacement text, example sentences, or wording the student could paste in.',
    '- "evidence" must be copied word for word from the draft, never invented. Leave it empty if nothing shows the criterion.',
    '- Do not count words; another program does that.',
    '- Every string under 160 characters.'
  ].join('\n');

  var STATUS_PTS = { covered: 1, thin: 0.5, missing: 0 };

  function shapeCheck(parsed, brief, draft) {
    var crit = (Array.isArray(parsed && parsed.criteria) ? parsed.criteria.slice(0, 10) : []).map(function (c) {
      var st = String(c && c.status || '').toLowerCase();
      if (!STATUS_PTS.hasOwnProperty(st)) st = 'thin';
      var w = Number(c && c.weight); if (!isFinite(w) || w < 0) w = 0;
      var ev = clip(c && c.evidence, 140);
      /* Evidence has to be a real quote: drop anything the draft does not contain. */
      if (ev && draft.toLowerCase().replace(/\s+/g, ' ').indexOf(ev.replace(/\.\.\.$/, '').toLowerCase().slice(0, 40)) === -1) ev = '';
      return { name: clip(c && c.name, 110), weight: Math.round(w * 10) / 10, status: st, evidence: ev, gap: clip(c && c.gap, 160) };
    }).filter(function (c) { return c.name; });

    var total = crit.reduce(function (a, c) { return a + c.weight; }, 0);
    var coverage = null;
    if (crit.length) {
      coverage = total > 0
        ? Math.round(crit.reduce(function (a, c) { return a + c.weight * STATUS_PTS[c.status]; }, 0) / total * 100)
        : Math.round(crit.reduce(function (a, c) { return a + STATUS_PTS[c.status]; }, 0) / crit.length * 100);
    }

    var reqs = (Array.isArray(parsed && parsed.requirements) ? parsed.requirements.slice(0, 10) : []).map(function (r) {
      var st = String(r && r.status || '').toLowerCase();
      if (['met', 'not met', 'cannot tell'].indexOf(st) === -1) st = 'cannot tell';
      return { rule: clip(r && r.rule, 140), status: st, detail: clip(r && r.detail, 160) };
    }).filter(function (r) { return r.rule && !/\bwords?\b/i.test(r.rule); });

    var words = countWords(draft);
    var lim = wordLimit(brief);
    var wordCheck = { words: words, limit: lim ? lim.label : '', status: 'cannot tell', detail: 'The brief does not state a word count.' };
    if (lim) {
      if (words < lim.min) wordCheck = { words: words, limit: lim.label, status: 'not met', detail: (lim.min - words) + ' words under the minimum (' + lim.min + ').' };
      else if (words > lim.max) wordCheck = { words: words, limit: lim.label, status: 'not met', detail: (words - lim.max) + ' words over the maximum (' + lim.max + ').' };
      else wordCheck = { words: words, limit: lim.label, status: 'met', detail: 'Inside the range (' + lim.min + '–' + lim.max + ').' };
    }

    return {
      summary: clip(parsed && parsed.summary, 180), criteria: crit, coverage: coverage, weighted: total > 0,
      requirements: reqs, words: wordCheck,
      strengths: list(parsed && parsed.strengths, 160).slice(0, 4), next: list(parsed && parsed.next, 160).slice(0, 3)
    };
  }

  function checkDraft(brief, draft, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var b = String(brief || '').trim().slice(0, 6000), d = String(draft || '').trim().slice(0, 20000);
    if (!b || !d) return Promise.reject(new Error('Paste both the brief and your draft.'));
    var messages = [
      { role: 'system', content: CHECK_SYSTEM },
      { role: 'user', content: 'ASSIGNMENT BRIEF:\n' + b + '\n\n=====\n\nSTUDENT DRAFT (give feedback only, do not rewrite):\n' + d }
    ];
    return callModel(messages, opts).then(function (res) {
      var parsed = extractJSON(res.text);
      if (!parsed) throw new Error('model returned unreadable JSON');
      return { ok: true, mode: 'check', source: 'model', provider: res.provider, model: res.model, generated_at: now.toISOString(), check: shapeCheck(parsed, b, d), note: '' };
    }).catch(function (err) {
      return Object.assign(modelDown('check', now, err, opts, 'Draft check'), { check: null });
    });
  }

  return {
    triage: triage,
    extractDeadlines: extractDeadlines,
    planBrief: planBrief,
    checkDraft: checkDraft,
    parseDue: parseDue,
    scoreItem: scoreItem,
    buildPlan: buildPlan,
    rulesExtract: rulesExtract,
    callModelForServer: callModel,
    extractJSONForServer: extractJSON,
    wordLimit: wordLimit,
    countWords: countWords,
    shapeCheck: shapeCheck,
    formatTime: formatTime,
    BUCKET_LABEL: BUCKET_LABEL
  };
});
