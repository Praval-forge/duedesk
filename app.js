/* DueDesk front end. Talks to /api/plan when it exists, otherwise runs the same
   engine in the browser (static hosting). */
(function () {
  'use strict';
  var E = window.DueDeskEngine;
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('msg'), go = $('go'), result = $('result'), hint = $('hint');

  var EXAMPLES = {
    group: "Guys reminder from Vinay sir: Data Strategy workbook 3 due sat 5 dec, late submissions allowed till 19 dec with penalty. Also the Business Finance end term has to go on nexus before Mon 14 Dec 10 AM and you MUST fill the google form too otherwise it is not counted. Applied AI quiz 7 was in class on 9 dec, not scored, ignore.",
    email: "Dear students,\n\nA reminder that the Communication Evaluation scheduled for Saturday has been moved to 23 Dec. Attendance is mandatory and it counts toward your FRS score. There is no extension.\n\nSeparately, the Startup Leader reflection (500 words) is due tomorrow 5 PM by email to the TA. Late work will not be accepted.\n\nRegards,\nCourse office",
    portal: "New items on your portal.\n\n1. Applied AI - Mid term (Advanced track) - 25 marks - Individual - due 19 Dec.\n2. Business Finance - Business Model submission - replaceable until 8 Dec.\n3. Communication Workshop attendance - Saturday 9:30 AM, mandatory."
  };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  /* ---------- board (localStorage) ---------- */
  var BOARD_KEY = 'duedesk.board.v1';
  function readBoard() {
    try { return JSON.parse(localStorage.getItem(BOARD_KEY) || '[]'); } catch (e) { return []; }
  }
  function writeBoard(list) {
    try { localStorage.setItem(BOARD_KEY, JSON.stringify(list)); } catch (e) {}
  }
  function track(item) {
    var list = readBoard();
    if (list.some(function (b) { return b.title === item.title && b.due_label === item.due_label; })) return;
    list.push({ title: item.title, due_label: item.due_label, route: item.route, score: item.score, done: false, added: new Date().toISOString() });
    writeBoard(list);
    renderBoard();
  }
  function renderBoard() {
    var list = readBoard(), box = $('board'), empty = $('board-empty'), count = $('board-count');
    box.innerHTML = '';
    var open = list.filter(function (b) { return !b.done; }).length;
    count.textContent = open + ' open · ' + list.length + ' tracked';
    empty.style.display = list.length ? 'none' : 'block';
    list.sort(function (a, b) { return (a.done - b.done) || (b.score - a.score); });
    list.forEach(function (b, idx) {
      var row = document.createElement('div');
      row.className = 'brow' + (b.done ? ' done' : '');
      row.innerHTML =
        '<input type="checkbox" ' + (b.done ? 'checked' : '') + ' aria-label="done">' +
        '<div><div class="bt">' + esc(b.title) + '</div><div class="bd">' + esc(b.due_label) + (b.route && b.route !== 'Unclear' ? ' · ' + esc(b.route) : '') + '</div></div>' +
        '<button class="rm" aria-label="remove">×</button>';
      row.querySelector('input').addEventListener('change', function (ev) {
        var l = readBoard(); var t = l.filter(function (x) { return !(x.title === b.title && x.due_label === b.due_label); })[0];
        l.forEach(function (x) { if (x.title === b.title && x.due_label === b.due_label) x.done = ev.target.checked; });
        writeBoard(l); renderBoard();
      });
      row.querySelector('.rm').addEventListener('click', function () {
        var l = readBoard().filter(function (x) { return !(x.title === b.title && x.due_label === b.due_label); });
        writeBoard(l); renderBoard();
      });
      box.appendChild(row);
    });
  }

  /* ---------- rendering ---------- */
  function bar(label, value, max) {
    var pct = Math.max(2, Math.min(100, Math.round((value / max) * 100)));
    return '<div class="bar"><span>' + label + '</span><span class="track"><span style="width:' + pct + '%"></span></span><span>' + value + '</span></div>';
  }

  function itemCard(it) {
    var el = document.createElement('div');
    el.className = 'item b-' + it.bucket;
    var flags = (it.flags || []).filter(Boolean);
    el.innerHTML =
      '<div class="item-top"><div><h3>' + esc(it.title) + '</h3>' +
        (it.course ? '<div class="course">' + esc(it.course) + '</div>' : '') +
      '</div><span class="score" title="priority score">' + it.score + '</span></div>' +
      '<div class="tags">' +
        '<span class="tagx due">' + esc(it.due_label) + '</span>' +
        '<span class="tagx">' + esc(it.route) + '</span>' +
        (it.stakes ? '<span class="tagx">stakes: ' + esc(it.stakes) + '</span>' : '') +
        (it.due_phrase ? '<span class="tagx">"' + esc(it.due_phrase.slice(0, 46)) + (it.due_phrase.length > 46 ? '…' : '') + '"</span>' : '') +
      '</div>' +
      (flags.length ? '<ul class="flags">' + flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '') +
      '<details class="why"><summary>Why it ranks here</summary>' +
        '<div class="bars">' +
          bar('urgency', it.breakdown.urgency, 55) +
          bar('stakes', it.breakdown.stakes, 25) +
          bar('route risk', it.breakdown.route_risk, 15) +
          bar('effort', it.breakdown.effort, 10) +
        '</div>' +
        '<p class="small">' + esc((it.why || []).join(' ')) + '</p>' +
      '</details>' +
      '<div class="item-foot"><button class="ghost">Track</button></div>';
    el.querySelector('.ghost').addEventListener('click', function (ev) {
      track(it); ev.target.textContent = 'Tracked ✓'; ev.target.disabled = true;
    });
    return el;
  }

  function render(data) {
    result.hidden = false;
    result.innerHTML = '';
    var plan = data.plan || { steps: [], questions: [], headline: '' };

    var banner = document.createElement('div');
    banner.className = 'banner';
    banner.innerHTML =
      '<div class="kicker">Plan</div>' +
      '<div class="headline">' + esc(plan.headline) + '</div>' +
      '<div class="meta">' + data.items.length + ' item' + (data.items.length === 1 ? '' : 's') + ' found · read by ' + esc(data.model || data.provider) + ' · dates and ranking resolved by rules' + (data.cached ? ' · cached' : '') + '</div>';
    result.appendChild(banner);

    if (data.note) {
      var n = document.createElement('div');
      n.className = 'note';
      n.textContent = data.note;
      result.appendChild(n);
    }

    if (plan.steps && plan.steps.length) {
      var h = document.createElement('h2'); h.textContent = 'Do this first'; result.appendChild(h);
      var ol = document.createElement('ol'); ol.className = 'steps';
      plan.steps.forEach(function (s) {
        var li = document.createElement('li');
        li.innerHTML = '<span class="rank">' + s.rank + '</span><div><div class="t">' + esc(s.title) + '</div><div class="a">' + esc(s.action) + ' · ' + esc(s.due_label) + '</div></div>';
        ol.appendChild(li);
      });
      result.appendChild(ol);
    }

    var groups = ['overdue', 'now', 'today', 'week', 'later', 'needs-date'];
    var labels = (plan.bucket_labels || {});
    groups.forEach(function (g) {
      var items = data.items.filter(function (i) { return i.bucket === g; });
      if (!items.length) return;
      var h = document.createElement('h2');
      h.textContent = (labels[g] || g) + ' · ' + items.length;
      result.appendChild(h);
      items.sort(function (a, b) { return b.score - a.score; });
      items.forEach(function (it) { result.appendChild(itemCard(it)); });
    });

    if (plan.questions && plan.questions.length) {
      var q = document.createElement('div');
      q.className = 'questions';
      q.innerHTML = '<h3>Ask before you plan around it</h3><ul>' + plan.questions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>';
      result.appendChild(q);
    }
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function loading() {
    result.hidden = false;
    result.innerHTML = '<div class="skel">Reading the message…</div><div class="skel">Resolving dates against your clock…</div>';
  }

  /* ---------- run ---------- */
  function run() {
    var text = (msg.value || '').trim();
    if (!text) { msg.focus(); return; }
    go.disabled = true; go.textContent = 'Reading…';
    hint.textContent = 'Working…';
    loading();

    var done = function (data) {
      go.disabled = false; go.textContent = 'Triage this';
      hint.textContent = 'Model reads the text · rules decide the dates and the order';
      if (!data || !data.items) { result.innerHTML = '<div class="note">That did not work. Try again.</div>'; return; }
      render(data);
    };

    fetch('api/plan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text })
    }).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      if (!r.ok || ct.indexOf('json') === -1) throw new Error('no api');
      return r.json();
    }).then(done).catch(function () {
      // Static hosting or API trouble: run the same engine here.
      E.triage(text, { now: new Date(), timeoutMs: 45000 }).then(done).catch(function (err) {
        go.disabled = false; go.textContent = 'Triage this';
        result.innerHTML = '<div class="note">Could not reach a model just now. ' + esc(err && err.message || '') + '</div>';
      });
    });
  }

  go.addEventListener('click', run);
  msg.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
  Array.prototype.forEach.call(document.querySelectorAll('.chip'), function (c) {
    c.addEventListener('click', function () {
      msg.value = EXAMPLES[c.getAttribute('data-example')] || '';
      msg.focus();
    });
  });
  renderBoard();
})();
