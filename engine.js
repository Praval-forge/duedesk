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

  function parseTime(s) {
    var m = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(s);
    if (m) {
      var h = parseInt(m[1], 10), mi = m[2] ? parseInt(m[2], 10) : 0, ap = m[3].toLowerCase()[0];
      if (ap === 'p' && h < 12) h += 12;
      if (ap === 'a' && h === 12) h = 0;
      return { h: h, m: mi, explicit: true };
    }
    if (/\bnoon\b/.test(s)) return { h: 12, m: 0, explicit: true };
    if (/\bmidnight\b/.test(s)) return { h: 23, m: 59, explicit: true };
    if (/\b(eod|end of day|end of the day)\b/.test(s)) return { h: 23, m: 59, explicit: true };
    return { h: 23, m: 59, explicit: false };
  }

  function dayStart(d) { return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0)); }

  /* Turn a messy phrase like "before Mon 14 Dec 10 AM" or "tomorrow 5pm" into one absolute instant.
     Everything is computed in the user's local zone (the app runs in IST for this user). */
  function parseDue(phrase, now, opts) {
    var s = String(phrase || '').toLowerCase();
    var out = { date: null, precision: 'none', hasTime: false, ambiguous: false, note: '' };
    if (!s.trim()) return out;

    var t = parseTime(s);
    var base = wall(now instanceof Date ? now : new Date(now), opts);
    var y = base.getUTCFullYear();
    var found = null;
    var dm = /(\d{1,2})(?:st|nd|rd|th)?\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)/i.exec(s);
    var md = /(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s*(\d{1,2})(?:st|nd|rd|th)?/i.exec(s);
    if (dm) found = { y: y, m: MONTHS[dm[2].toLowerCase().slice(0, 3)], d: parseInt(dm[1], 10) };
    else if (md) found = { y: y, m: MONTHS[md[1].toLowerCase().slice(0, 3)], d: parseInt(md[2], 10) };

    if (found) {
      var probe = new Date(Date.UTC(found.y, found.m, found.d, t.h, t.m, 0, 0));
      if (probe.getTime() - base.getTime() < -180 * 86400000) probe = new Date(Date.UTC(found.y + 1, found.m, found.d, t.h, t.m, 0, 0));
      out.date = real(probe, opts);
      out.precision = t.explicit ? 'exact' : 'day';
      out.hasTime = t.explicit;
      if (!t.explicit) out.note = 'No time given — treated as end of that day.';
      return out;
    }

    var rel = /\b(today|tonight|tomorrow|day after tomorrow)\b/.exec(s);
    var inDays = /\bin\s+(\d{1,2})\s*(day|days|hour|hours)\b/.exec(s);
    var wd = /\b(sun|mon|tue|wed|thu|fri|sat)(?:day|sday|rsday|nesday|urday)?\b/.exec(s);

    if (rel) {
      var d0 = dayStart(base);
      var add = rel[1] === 'tomorrow' ? 1 : rel[1] === 'day after tomorrow' ? 2 : 0;
      var dd = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate() + add, t.h, t.m, 0, 0));
      if (rel[1] === 'tonight' && !t.explicit) { dd = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth(), d0.getUTCDate(), 23, 59, 0, 0)); }
      out.date = real(dd, opts);
      out.precision = t.explicit ? 'exact' : 'day';
      out.hasTime = t.explicit;
      if (!t.explicit) out.note = 'No time given — treated as end of that day.';
      if (add === 0 && t.explicit && dd.getTime() < base.getTime()) out.ambiguous = true, out.note = 'That time already passed today — check if it means tomorrow.';
      return out;
    }

    if (inDays) {
      var n = parseInt(inDays[1], 10);
      var ms = inDays[2].indexOf('hour') === 0 ? n * 3600000 : n * 86400000;
      out.date = real(new Date(base.getTime() + ms), opts);
      out.precision = 'exact';
      out.hasTime = true;
      return out;
    }

    if (wd) {
      var target = DAYS[wd[1]];
      var start = dayStart(base);
      var diff = (target - start.getUTCDay() + 7) % 7;
      var cand = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + diff, t.h, t.m, 0, 0));
      if (diff === 0 && cand.getTime() < base.getTime()) cand = new Date(cand.getTime() + 7 * 86400000);
      out.date = real(cand, opts);
      out.precision = t.explicit ? 'exact' : 'day';
      out.hasTime = t.explicit;
      out.ambiguous = true;
      out.note = 'Only a weekday was given — resolved to the next ' + DAY_LABEL[target] + '.';
      return out;
    }

    if (t.explicit) {
      var same = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate(), t.h, t.m, 0, 0));
      out.date = real(same, opts);
      out.precision = 'exact';
      out.hasTime = true;
      out.ambiguous = true;
      out.note = 'A time but no date — assumed today.';
      return out;
    }

    return out;
  }

  function stakesOf(item) {
    var s = ((item.title || '') + ' ' + (item.course || '') + ' ' + (item.requirements || '') + ' ' + (item.due_phrase || '')).toLowerCase();
    if (/\b(end term|end-term|final|evaluation|viva|graded|weighted|mandatory|no extension|counts toward)\b/.test(s)) return { level: 'high', pts: 25 };
    if (/\b(submit|submission|assignment|workbook|presentation|project|report|deliverable)\b/.test(s)) return { level: 'medium', pts: 15 };
    if (/\b(not scored|optional|reading|practice|no submission)\b/.test(s)) return { level: 'low', pts: 2 };
    return { level: 'medium', pts: 10 };
  }

  function routeOf(item) {
    var s = ((item.route || '') + ' ' + (item.requirements || '') + ' ' + (item.due_phrase || '')).toLowerCase();
    var hasForm = /(google form|gform|forms\.gle|form)/.test(s);
    var hasPortal = /(nexus|portal|lms|dashboard|app)/.test(s);
    if (hasForm && hasPortal) return { label: 'Two places', risk: 15, note: 'Form + portal — a submission only counts once both are done.' };
    if (hasPortal) return { label: 'Portal', risk: 8, note: 'Portal submission.' };
    if (hasForm) return { label: 'Google Form', risk: 10, note: 'Form only — no receipt unless you keep the confirmation.' };
    if (/(email|mail|professor|instructor)/.test(s)) return { label: 'Email', risk: 6, note: 'Email submission.' };
    if (/(in class|in-class|hand|bring|print)/.test(s)) return { label: 'In class', risk: 5, note: 'In-class submission.' };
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
    var effort = /(build|create|make|design|deck|slides|report|xlsx|sheet|video|record|prototype)/i.test((item.requirements || '') + ' ' + (item.title || '')) ? 10 : 0;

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

  function callGemini(messages, opts) {
    var sys = messages.filter(function (m) { return m.role === 'system'; }).map(function (m) { return m.content; }).join('\n');
    var user = messages.filter(function (m) { return m.role !== 'system'; }).map(function (m) { return m.content; }).join('\n\n');
    var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + (opts.geminiModel || 'gemini-2.5-flash') + ':generateContent?key=' + opts.geminiKey;
    var body = {
      systemInstruction: { parts: [{ text: sys }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
    };
    return withTimeout(fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.text().then(function (txt) {
          if (!r.ok) throw new Error('gemini ' + r.status + ': ' + txt.slice(0, 120));
          var j = JSON.parse(txt);
          var cand = j.candidates && j.candidates[0];
          var text = cand && cand.content && cand.content.parts ? cand.content.parts.map(function (p) { return p.text || ''; }).join('') : '';
          return { text: text, provider: 'gemini', model: opts.geminiModel || 'gemini-2.0-flash' };
        });
      }), opts.timeoutMs || 30000, 'gemini');
  }

  function callModel(messages, opts) {
    if (opts.geminiKey) {
      var models = ['gemini-flash-lite-latest', 'gemini-2.5-flash-lite', 'gemini-flash-latest', 'gemini-2.5-flash', 'gemini-3-flash-preview'];
      var i = 0;
      var next = function (lastErr) {
        if (i >= models.length) throw lastErr;
        var m = models[i++];
        var gap = i > 4 ? 700 : 0;
        return new Promise(function (res) { setTimeout(res, gap); })
          .then(function () { return callGemini(messages, Object.assign({}, opts, { geminiModel: m })); })
          .catch(next);
      };
      return next(new Error('no gemini model tried'));
    }
    return callPollinations(messages, opts);
  }

  /* ---------- rules-only fallback ---------- */

  var DEADLINE_HINT = /(due|deadline|submit|submission|before|till|until|by\s|reminder|last date|end term|evaluation|extension|workbook|assignment|quiz|presentation|form|portal)/i;
  var SKIP_HINT = /(not scored|no submission|nothing to submit|ignore this|optional|for information)/i;
  var DATE_HINT = /(\d{1,2}\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s*\d{1,2}|today|tomorrow|tonight|\b(sun|mon|tue|wed|thu|fri|sat)[a-z]*\b|\d{1,2}\s*(am|pm))/i;

  function splitChunks(text) {
    return String(text || '')
      .split(/\n+|(?<=[.!?;])\s+/)
      .map(function (s) { return s.trim().replace(/^[-*•\d.)\s]+/, ''); })
      .filter(function (s) { return s.length > 3; });
  }

  function rulesExtract(text) {
    var items = [];
    splitChunks(text).forEach(function (chunk) {
      if (!DEADLINE_HINT.test(chunk)) return;
      if (SKIP_HINT.test(chunk)) return;
      var title = chunk.replace(/\s+/g, ' ')
        .replace(/^(guys|hi all|hey|reminder|reminder:|note:|psa|fyi)[,;:\s-]*/i, '')
        .replace(/^(from\s+\w+(\s+\w+)?\s*[:,]\s*)/i, '')
        .slice(0, 110);
      items.push({
        title: title,
        course: '',
        due_phrase: DATE_HINT.test(chunk) ? chunk : '',
        route: '',
        requirements: '',
        confidence: 0.45
      });
    });
    return { items: items };
  }

  /* ---------- public entry point ---------- */

  function triage(text, opts) {
    opts = opts || {};
    var now = opts.now ? new Date(opts.now) : new Date();
    var clean = String(text || '').trim().slice(0, 6000);
    if (!clean) return Promise.reject(new Error('Nothing to read.'));

    var messages = [
      { role: 'system', content: SYSTEM_PROMPT },
      { role: 'user', content: 'Today is ' + now.toDateString() + ' (local time). Message to read:\n\n' + clean }
    ];

    return callModel(messages, opts).then(function (res) {
      var parsed = extractJSON(res.text);
      if (!parsed || !Array.isArray(parsed.items)) throw new Error('model returned unreadable JSON');
      var items = parsed.items.map(function (i) { return scoreItem(i, now, opts); });
      return {
        ok: true,
        source: 'model',
        provider: res.provider,
        model: res.model,
        generated_at: now.toISOString(),
        items: items,
        plan: buildPlan(items),
        note: ''
      };
    }).catch(function (err) {
      var fallback = rulesExtract(clean);
      var items = fallback.items.map(function (i) { return scoreItem(i, now, opts); });
      return {
        ok: true,
        source: 'rules',
        provider: 'rules',
        model: 'none',
        generated_at: now.toISOString(),
        items: items,
        plan: buildPlan(items),
        note: 'Live model unavailable right now, so this is the rule-based read. It finds the dates and ranks them, but it does not read nuance the way the model does.' + (opts.debug ? ' [' + String(err && err.message || '').slice(0, 160) + ']' : '')
      };
    });
  }


  /* ---------- brief mode: plan the work, never write it ---------- */

  var BRIEF_SYSTEM = [
    'You plan coursework. You never write it.',
    'Read an assignment brief and return ONLY a JSON object, no prose, no markdown fences:',
    '{"task":"one line: what has to be produced","deliverables":["what must be handed in"],"criteria":[{"name":"criterion","weight":0}],"requirements":["hard constraints only"],"vague":["what the brief does not settle"],"questions":["one question per vague point, for the instructor"],"checklist":["what must be true before submitting"],"order":[{"step":"one action","why":"one line"}]}',
    'Rules:',
    '- Never write any part of the assignment: no paragraphs, no essay text, no answers, no report sections, no code solutions, no slide copy.',
    '- deliverables are the things handed in (a report, a sheet, a deck), never their content.',
    '- criteria: copy the marking criteria and weights exactly as the brief states them. If no weights are given, use 0.',
    '- requirements: hard constraints only (word count, format, deadline, individual or group, tools to use).',
    '- vague: what the brief leaves open that would change the work.',
    '- order: at most 5 steps, in the order they must be done, each with a one line reason.',
    '- Every string under 160 characters. No prose paragraphs anywhere.',
    '- If the text is not an assignment brief, return {"task":"","deliverables":[],"criteria":[],"requirements":[],"vague":[],"questions":[],"checklist":[],"order":[]}.'
  ].join('\n');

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

  function shapeBrief(parsed) {
    var out = { task: clip(parsed && parsed.task, 160), deliverables: list(parsed && parsed.deliverables, 120), criteria: [], requirements: list(parsed && parsed.requirements, 160), vague: list(parsed && parsed.vague, 160), questions: list(parsed && parsed.questions, 180), checklist: list(parsed && parsed.checklist, 160), order: [], flags: [] };
    var crit = Array.isArray(parsed && parsed.criteria) ? parsed.criteria.slice(0, 10) : [];
    var total = 0;
    crit.forEach(function (c) {
      var w = Number(c && c.weight);
      if (!isFinite(w) || w < 0) w = 0;
      total += w;
      out.criteria.push({ name: clip(c && c.name, 110), weight: Math.round(w * 10) / 10 });
    });
    var ord = Array.isArray(parsed && parsed.order) ? parsed.order.slice(0, 6) : [];
    ord.forEach(function (o, i) {
      out.order.push({ rank: i + 1, step: clip(o && o.step, 140), why: clip(o && o.why, 140) });
    });
    out.weight_total = Math.round(total * 10) / 10;
    if (out.criteria.length && total === 0) out.flags.push('The brief does not state weights, so the criteria are listed without them.');
    else if (out.criteria.length && Math.abs(total - 100) > 0.5) out.flags.push('The criteria in the brief add up to ' + out.weight_total + ', not 100.');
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
      return { ok: true, mode: 'brief', source: 'model', provider: res.provider, model: res.model, generated_at: now.toISOString(), brief: shapeBrief(parsed), note: '' };
    }).catch(function (err) {
      return { ok: false, mode: 'brief', source: 'none', provider: 'none', model: 'none', generated_at: now.toISOString(), brief: null, note: 'Brief mode needs the model: reading what a brief is asking for is not something rules can do. Try again in a moment.' + (opts.debug ? ' [' + String(err && err.message || '').slice(0, 160) + ']' : '') };
    });
  }

  return {
    triage: triage,
    planBrief: planBrief,
    parseDue: parseDue,
    scoreItem: scoreItem,
    buildPlan: buildPlan,
    formatTime: formatTime,
    BUCKET_LABEL: BUCKET_LABEL
  };
});
