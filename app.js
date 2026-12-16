/* DueDesk front end. Talks to /api/plan when it exists, otherwise runs the same
   engine in the browser (static hosting). */
(function () {
  'use strict';
  var E = window.DueDeskEngine;
  var $ = function (id) { return document.getElementById(id); };
  var msg = $('msg'), draft = $('draft'), go = $('go'), result = $('result'), hint = $('hint');
  var TZ = -new Date().getTimezoneOffset();

  /* ---------- examples ---------- */
  var EXAMPLES = {
    deadline: {
      group: { label: 'Class group message', text: "Vinay sir reminder: Data Strategy workbook 3 due sat 19 dec, late submissions allowed till 26 dec with penalty. Business Finance end term has to go on nexus before tomorrow 10 AM and you MUST fill the google form too otherwise it is not counted. Applied AI quiz 7 was in class on 9 dec, not scored, ignore." },
      email: { label: "Professor's email", text: "Dear students,\n\nThe Communication Evaluation has been moved to next friday. Attendance is mandatory and it counts toward your FRS score. There is no extension.\n\nSeparately, the Startup Leader reflection (500 words) is due tomorrow 5 PM by email to the TA. Late work will not be accepted.\n\nRegards,\nCourse office" },
      portal: { label: 'Portal notice', text: "New items on your portal.\n\n1. Applied AI - Mid term (Advanced track) - 25 marks - Individual - due in 4 days.\n2. Business Finance - Business Model submission - replaceable until 8 Dec.\n3. Communication Workshop attendance - Saturday 9:30 AM, mandatory.\n4. Library book return - when you get a chance." }
    },
    brief: {
      report: { label: 'Finance report brief', text: "Assignment brief - Business Finance (Individual).\n\nTask: Analyse a listed company's capital structure and recommend one change.\nDeliverable: a 1,200-word report (plus or minus 10%) in PDF, submitted on Nexus, and a 5-slide summary uploaded to the same submission.\nMarks: Analysis 40, Recommendation 30, Use of evidence 20, Presentation 10.\nNotes: Use the FY24 annual report. Cite at least three sources. Late submissions lose 10% per day. Group work is not allowed. Due Fri 8 Jan, 11:59 PM." },
      lab: { label: 'AI lab brief', text: "Applied AI - Lab brief 4.\n\nBuild a small agent that helps with one daily task. Submit: a one-page problem statement, a working link, and a 6-slide deck. Marks: problem framing 25, working build 35, presentation 20, reflection 20. Individually assessed. The deck must not be AI generated. Due before the viva." }
    },
    check: {
      sample: { label: 'Sample brief + draft', text: null }
    },
    study: {
      report: { label: 'Finance report brief', text: null }
    }
  };
  EXAMPLES.study.report.text = EXAMPLES.brief.report.text;
  EXAMPLES.check.sample.text = EXAMPLES.brief.report.text;
  var SAMPLE_DRAFT = "Capital structure of Tata Steel, FY24\n\nTata Steel funds itself mostly with debt. In FY24 its net debt was high relative to its equity and the debt to equity ratio rose compared to the year before, mainly because of borrowing for the European operations. Interest costs went up as rates rose.\n\nThe company also has a lot of retained earnings but paid a dividend anyway. This means less cash was available to pay down loans.\n\nI think the company is too reliant on debt and this is risky if steel prices fall.";

  var MODES = {
    deadline: {
      label: 'The message', placeholder: 'Paste a WhatsApp forward, an email, or a portal notice...',
      button: 'Triage this', busy: 'Reading…', hint: 'Model reads the text · rules decide the dates and the order',
      guard: 'DueDesk plans work. It does not write your coursework.', strong: false,
      loading: ['Reading the message…', 'Resolving dates against your clock…']
    },
    brief: {
      label: 'The brief', placeholder: 'Paste an assignment brief, rubric, or lab sheet...',
      button: 'Plan the work', busy: 'Planning…', hint: 'Model reads the brief · code checks the marks and the word limit',
      guard: 'This plans the work around a brief. It does not write the assignment, and it will not draft anything you could submit.', strong: true,
      loading: ['Reading the brief…', 'Working out what is being marked…']
    },
    check: {
      label: 'The brief', placeholder: 'Paste the assignment brief or rubric your draft is answering...',
      button: 'Check my draft', busy: 'Checking…', hint: 'Model marks against the rubric · code counts the words',
      guard: 'Draft check gives feedback on work you wrote. It points at gaps and never supplies wording, so what you hand in stays yours.', strong: true,
      loading: ['Reading the brief…', 'Marking your draft against each criterion…']
    },
    study: {
      label: 'The assignment', placeholder: 'Paste the assignment you want to understand...',
      button: 'Study with my class', busy: 'Searching…', hint: 'Searches your lectures and resources · cites where each idea was taught',
      guard: 'Study mode explains what the assignment tests and where your class covered it, with page and timestamp references. It does not write the assignment.', strong: true,
      loading: ['Searching your lectures and resources…', 'Working out what this assignment tests…']
    }
  };

  var mode = 'deadline';
  var modeBtns = document.querySelectorAll('.mode-btn');
  var lastExample = '';

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  function el(tag, cls, html) { var n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }

  var toastTimer;
  function toast(text) {
    var t = $('toast'); t.textContent = text; t.hidden = false;
    requestAnimationFrame(function () { t.classList.add('on'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('on'); setTimeout(function () { t.hidden = true; }, 250); }, 2200);
  }

  /* ---------- mode switching ---------- */
  function renderChips() {
    var box = $('examples');
    box.innerHTML = '<span class="examples-l">Try:</span>';
    Object.keys(EXAMPLES[mode]).forEach(function (k) {
      var b = el('button', 'chip', esc(EXAMPLES[mode][k].label));
      b.addEventListener('click', function () { fillExample(k); });
      box.appendChild(b);
    });
  }

  function fillExample(k) {
    var ex = EXAMPLES[mode][k];
    msg.value = ex.text;
    lastExample = ex.text;
    if (mode === 'check') draft.value = SAMPLE_DRAFT;
    updateCounts();
    msg.focus();
  }

  function setMode(m) {
    mode = m;
    var cfg = MODES[m];
    Array.prototype.forEach.call(modeBtns, function (b) {
      var on = b.getAttribute('data-mode') === m;
      b.classList.toggle('is-on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    $('input-label').textContent = cfg.label;
    msg.placeholder = cfg.placeholder;
    msg.rows = m === 'check' ? 5 : 7;
    go.textContent = cfg.button;
    hint.textContent = cfg.hint;
    $('guard').textContent = cfg.guard;
    $('guard').classList.toggle('strong', cfg.strong);
    $('draft-field').hidden = m !== 'check';
    $('study-field').hidden = m !== 'study';
    /* Only clear the box if it still holds an example: never throw away what someone pasted. */
    if (msg.value && msg.value === lastExample) { msg.value = ''; lastExample = ''; }
    renderChips();
    updateCounts();
    result.hidden = true;
  }

  function updateCounts() {
    var n = msg.value.length;
    $('msg-count').textContent = n ? n.toLocaleString() + ' / 6,000' : '';
    $('msg-count').classList.toggle('warn', n > 6000);
    var w = E.countWords(draft.value);
    $('draft-count').textContent = w.toLocaleString() + ' word' + (w === 1 ? '' : 's');
  }

  /* ---------- time helpers ---------- */
  function countdown(iso) {
    if (!iso) return '';
    var ms = new Date(iso).getTime() - Date.now();
    var past = ms < 0; ms = Math.abs(ms);
    var h = Math.floor(ms / 3600000), d = Math.floor(h / 24);
    var s = d >= 2 ? d + ' days' : d === 1 ? '1 day ' + (h - 24) + 'h' : h >= 1 ? h + 'h ' + Math.floor((ms % 3600000) / 60000) + 'm' : Math.max(1, Math.floor(ms / 60000)) + ' min';
    return past ? s + ' overdue' : 'in ' + s;
  }

  /* ---------- calendar (.ics) ---------- */
  function icsDate(d) { return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''); }
  function icsText(s) { return String(s || '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, function (c) { return '\\' + c; }); }
  function buildIcs(items) {
    var lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//DueDesk//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
    var stamp = icsDate(new Date());
    items.forEach(function (it, i) {
      if (!it.due_iso) return;
      var end = new Date(it.due_iso), start = new Date(end.getTime() - 30 * 60000);
      lines.push('BEGIN:VEVENT',
        'UID:' + icsDate(end) + '-' + i + '-' + Math.random().toString(36).slice(2, 8) + '@duedesk',
        'DTSTAMP:' + stamp, 'DTSTART:' + icsDate(start), 'DTEND:' + icsDate(end),
        'SUMMARY:' + icsText('Due: ' + it.title),
        'DESCRIPTION:' + icsText([it.course, it.route && it.route !== 'Unclear' ? 'Submit via: ' + it.route : 'Where to submit is not stated', it.due_phrase ? 'Original wording: "' + it.due_phrase + '"' : ''].filter(Boolean).join('\n')),
        'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(it.title + ' is due tomorrow'), 'END:VALARM',
        'BEGIN:VALARM', 'TRIGGER:-PT3H', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(it.title + ' is due in 3 hours'), 'END:VALARM',
        'END:VEVENT');
    });
    lines.push('END:VCALENDAR');
    return lines.join('\r\n');
  }
  function downloadIcs(items, name) {
    var dated = items.filter(function (i) { return i.due_iso; });
    if (!dated.length) { toast('Nothing with a date to export'); return; }
    var blob = new Blob([buildIcs(dated)], { type: 'text/calendar' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name + '.ics';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    toast(dated.length === 1 ? 'Calendar file downloaded' : dated.length + ' deadlines exported');
  }

  /* ---------- board: localStorage, or Supabase when signed in ----------
     `board` in memory is what the page renders. Every change updates it first (so the page
     reacts at once), then is saved: to localStorage when signed out, to the board_items table
     when signed in. If a cloud save fails, the board reloads from the database. */
  var BOARD_KEY = 'duedesk.board.v1';
  var board = [];
  var cloud = { client: null, user: null, ready: false };

  function keyOf(b) { return String(b.title) + '|' + (b.due_iso || b.due_label || ''); }
  function localRead() {
    try { var l = JSON.parse(localStorage.getItem(BOARD_KEY) || '[]'); return Array.isArray(l) ? l : []; } catch (e) { return []; }
  }
  function localWrite(list) { try { localStorage.setItem(BOARD_KEY, JSON.stringify(list)); } catch (e) {} }
  function signedIn() { return !!(cloud.client && cloud.user); }
  function isTracked(it) { var k = keyOf(it); return board.some(function (b) { return keyOf(b) === k; }); }

  function toRow(b) {
    var cut = function (v, n) { return String(v == null ? '' : v).slice(0, n); };
    return {
      user_id: cloud.user.id, item_key: cut(keyOf(b), 400), title: cut(b.title || 'Untitled', 200) || 'Untitled',
      course: cut(b.course, 120), due_iso: b.due_iso || null, due_label: cut(b.due_label, 60), due_phrase: cut(b.due_phrase, 200),
      route: cut(b.route, 40), score: Math.max(0, Math.min(100, Math.round(Number(b.score) || 0))), done: !!b.done
    };
  }
  function fromRow(r) {
    return { title: r.title, course: r.course, due_label: r.due_label, due_iso: r.due_iso, due_phrase: r.due_phrase,
      route: r.route, score: r.score, done: r.done, added: r.created_at, done_at: r.done_at };
  }

  function cloudFail(what, err) {
    if (window.console) console.error('DueDesk sync:', what, err);
    toast('Could not sync (' + what + '). Reloading your board.');
    loadBoard();
  }
  /* Save one change. `work` runs against Supabase when signed in; otherwise the whole board goes to localStorage. */
  function save(what, work) {
    if (!signedIn()) { localWrite(board); return; }
    work(cloud.client.from('board_items')).then(function (r) { if (r && r.error) cloudFail(what, r.error); }, function (e) { cloudFail(what, e); });
  }

  function loadBoard() {
    if (!signedIn()) { board = localRead(); renderBoard(); return Promise.resolve(); }
    setSyncState('loading');
    return cloud.client.from('board_items')
      .select('title,course,due_label,due_iso,due_phrase,route,score,done,done_at,created_at')
      .order('done', { ascending: true }).order('due_iso', { ascending: true, nullsFirst: false }).limit(500)
      .then(function (r) {
        if (r.error) throw r.error;
        board = (r.data || []).map(fromRow);
        setSyncState('in');
        renderBoard();
      }).catch(function (e) {
        if (window.console) console.error('DueDesk sync: load', e);
        setSyncState('in', 'Could not load your synced board. Try again in a moment.');
      });
  }

  function track(it) {
    if (isTracked(it)) return false;
    var item = { title: it.title, course: it.course || '', due_label: it.due_label, due_iso: it.due_iso || null, due_phrase: it.due_phrase || '', route: it.route, score: it.score, done: false, added: new Date().toISOString() };
    board.push(item);
    renderBoard();
    save('add', function (t) { return t.upsert(toRow(item), { onConflict: 'user_id,item_key', ignoreDuplicates: true }); });
    return true;
  }
  function setDone(k, done) {
    board.forEach(function (x) { if (keyOf(x) === k) x.done = done; });
    renderBoard();
    save('update', function (t) { return t.update({ done: done }).eq('item_key', k); });
  }
  function removeItem(k) {
    board = board.filter(function (x) { return keyOf(x) !== k; });
    renderBoard();
    save('remove', function (t) { return t.delete().eq('item_key', k); });
  }
  function clearDone() {
    board = board.filter(function (b) { return !b.done; });
    renderBoard();
    save('clear', function (t) { return t.delete().eq('done', true); });
  }

  function renderBoard() {
    var list = board.slice(), box = $('board');
    box.innerHTML = '';
    var open = list.filter(function (b) { return !b.done; }).length;
    var doneN = list.length - open;
    $('board-count').textContent = list.length ? open + ' open · ' + doneN + ' done' : 'Nothing tracked';
    $('board-empty').hidden = !!list.length;
    $('board-empty-where').textContent = signedIn() ? 'It syncs to your account on every device.' : 'Your board stays in this browser' + (cloud.ready ? ' until you sign in.' : ' only.');
    $('board-ics').hidden = !list.some(function (b) { return !b.done && b.due_iso; });
    $('board-clear').hidden = !doneN;
    var pill = $('nav-count'); pill.hidden = !open; pill.textContent = open;

    list.sort(function (a, b) {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.due_iso && b.due_iso) return a.due_iso < b.due_iso ? -1 : 1;
      if (a.due_iso || b.due_iso) return a.due_iso ? -1 : 1;
      return (b.score || 0) - (a.score || 0);
    });
    list.forEach(function (b) {
      var k = keyOf(b);
      var past = b.due_iso && new Date(b.due_iso).getTime() < Date.now();
      var soon = b.due_iso && !past && new Date(b.due_iso).getTime() - Date.now() < 24 * 3600000;
      var row = el('div', 'brow' + (b.done ? ' done' : '') + (!b.done && past ? ' past' : '') + (!b.done && soon ? ' soon' : ''));
      row.innerHTML =
        '<label class="bcheck"><input type="checkbox" ' + (b.done ? 'checked' : '') + ' aria-label="Mark done: ' + esc(b.title) + '"><span></span></label>' +
        '<div class="bmain"><div class="bt">' + esc(b.title) + '</div><div class="bd">' + esc(b.due_label) +
        (b.route && b.route !== 'Unclear' ? ' · ' + esc(b.route) : '') + '</div></div>' +
        (b.due_iso && !b.done ? '<span class="bcount">' + esc(countdown(b.due_iso)) + '</span>' : '') +
        '<button class="rm" aria-label="Remove ' + esc(b.title) + '" title="Remove">×</button>';
      row.querySelector('input').addEventListener('change', function (ev) { setDone(k, ev.target.checked); });
      row.querySelector('.rm').addEventListener('click', function () { removeItem(k); toast('Removed from board'); });
      box.appendChild(row);
    });
  }
  $('board-ics').addEventListener('click', function () { downloadIcs(board.filter(function (b) { return !b.done; }), 'duedesk-board'); });
  $('board-clear').addEventListener('click', function () { clearDone(); toast('Cleared finished items'); });

  /* ---------- sign-in and sync (only when /api/config says Supabase is set up) ---------- */
  function setSyncState(state, message) {
    var box = $('sync');
    box.hidden = !cloud.ready;
    ['sync-out', 'sync-sent', 'sync-in'].forEach(function (id) { $(id).hidden = true; });
    if (state === 'out') $('sync-out').hidden = false;
    if (state === 'sent') $('sync-sent').hidden = false;
    if (state === 'in' || state === 'loading') {
      $('sync-in').hidden = false;
      $('sync-who').textContent = cloud.user ? cloud.user.email : '';
      $('sync-status').textContent = state === 'loading' ? 'Syncing…' : 'Synced';
    }
    $('sync-msg').textContent = message || '';
    $('sync-msg').hidden = !message;
  }

  /* First sign-in on this browser: move whatever was tracked locally into the account. */
  function migrateLocal() {
    var local = localRead();
    if (!local.length) return Promise.resolve(0);
    return cloud.client.from('board_items')
      .upsert(local.map(toRow), { onConflict: 'user_id,item_key', ignoreDuplicates: true })
      .then(function (r) { if (r.error) throw r.error; localWrite([]); return local.length; });
  }

  function onSession(session) {
    var user = session && session.user ? { id: session.user.id, email: session.user.email || '' } : null;
    var changed = (user && user.id) !== (cloud.user && cloud.user.id);
    cloud.user = user;
    if (/access_token=|error_description=/.test(location.hash)) history.replaceState(null, '', location.pathname + location.search);
    if (!changed) return;
    showLibrary();
    if (!user) { setSyncState('out'); loadBoard(); return; }
    loadLibrary();
    setSyncState('loading');
    migrateLocal().then(function (n) {
      if (n) toast(n === 1 ? 'Moved 1 item to your account' : 'Moved ' + n + ' items to your account');
    }).catch(function (e) {
      if (window.console) console.error('DueDesk sync: migrate', e);
      toast('Signed in, but this browser\'s items could not be moved yet');
    }).then(loadBoard);
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script'); s.src = src; s.async = true;
      s.onload = resolve; s.onerror = function () { reject(new Error('could not load ' + src)); };
      document.head.appendChild(s);
    });
  }

  function initSync() {
    /* A link error comes back in the URL hash (for example an expired magic link). */
    var hashErr = /error_description=([^&]+)/.exec(location.hash);
    return fetch('api/config').then(function (r) {
      var ct = r.headers.get('content-type') || '';
      return r.ok && ct.indexOf('json') !== -1 ? r.json() : { sync: false };
    }).then(function (cfg) {
      if (!cfg || !cfg.sync) return;
      return loadScript('vendor/supabase.js').then(function () {
        cloud.client = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
          auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'implicit' }
        });
        cloud.ready = true;
        showLibrary();
        var errText = hashErr ? decodeURIComponent(hashErr[1].replace(/\+/g, ' ')).trim() : '';
        setSyncState('out', errText ? errText + (/[.!?]$/.test(errText) ? ' ' : '. ') + 'Send a new link.' : '');
        renderBoard();
        /* Supabase warns against awaiting its own calls inside this callback, so defer the work. */
        cloud.client.auth.onAuthStateChange(function (event, session) { setTimeout(function () { onSession(session); }, 0); });
      });
    }).catch(function (e) { if (window.console) console.warn('DueDesk sync unavailable:', e && e.message); });
  }

  $('sync-start').addEventListener('click', function () { $('sync-form').hidden = false; $('sync-start').hidden = true; $('sync-email').focus(); });
  $('sync-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var email = $('sync-email').value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setSyncState('out', 'Enter a valid email address.'); $('sync-form').hidden = false; $('sync-start').hidden = true; return; }
    var btn = $('sync-send'); btn.disabled = true; btn.textContent = 'Sending…';
    cloud.client.auth.signInWithOtp({ email: email, options: { emailRedirectTo: location.origin + location.pathname, shouldCreateUser: true } })
      .then(function (r) {
        btn.disabled = false; btn.textContent = 'Email me a link';
        if (r.error) {
          var m = /rate|seconds/i.test(r.error.message || '') ? 'Too many links sent just now. Wait a minute and try again.' : (r.error.message || 'Could not send the link.');
          setSyncState('out', m); $('sync-form').hidden = false; $('sync-start').hidden = true; return;
        }
        $('sync-sent-to').textContent = email;
        setSyncState('sent');
      });
  });
  $('sync-cancel').addEventListener('click', function () { $('sync-form').hidden = true; $('sync-start').hidden = false; setSyncState('out'); });
  $('sync-again').addEventListener('click', function () { setSyncState('out'); $('sync-form').hidden = false; $('sync-start').hidden = true; });
  $('sync-out-btn').addEventListener('click', function () { cloud.client.auth.signOut().then(function () { toast('Signed out'); }); });
  $('sync-delete').addEventListener('click', function () {
    if (!signedIn()) return;
    if (!window.confirm('Delete every item on your synced board? This cannot be undone.')) return;
    cloud.client.from('board_items').delete().eq('user_id', cloud.user.id).then(function (r) {
      if (r.error) { cloudFail('delete', r.error); return; }
      board = []; renderBoard(); toast('Your synced data was deleted');
    });
  });
  /* Coming back to the tab picks up changes made on another device. */
  var lastPull = 0;
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && signedIn() && Date.now() - lastPull > 15000) { lastPull = Date.now(); loadBoard(); }
  });

  /* ---------- class library (Supabase storage + Gemini reading) ---------- */
  var library = [];
  var libPoll = null;
  var STATUS_TEXT = { uploading: 'Uploading…', queued: 'Waiting to be read…', reading: 'Reading… recordings can take a few minutes', ready: 'Ready', partial: 'Partly read', failed: 'Failed' };
  var KIND_LABEL = { recording: 'Recording', document: 'PDF', text: 'Notes' };
  var EXT_MIME = { pdf: 'application/pdf', txt: 'text/plain', md: 'text/markdown', mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', aac: 'audio/aac', ogg: 'audio/ogg', flac: 'audio/flac', webm: 'video/webm', mp4: 'video/mp4', mov: 'video/quicktime', mpeg: 'video/mpeg' };

  function mimeOf(file) {
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    return file.type || EXT_MIME[ext] || '';
  }
  function kindOfMime(m) {
    if (m === 'application/pdf') return 'document';
    if (m === 'text/plain' || m === 'text/markdown') return 'text';
    if (/^(audio|video)\//.test(m)) return 'recording';
    return null;
  }
  function accessToken() {
    return cloud.client.auth.getSession().then(function (r) { return r.data && r.data.session ? r.data.session.access_token : ''; });
  }
  function fmtSize(n) { return n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'; }

  function showLibrary() {
    $('library-section').hidden = !cloud.ready;
    $('lib-signin').hidden = signedIn();
    $('lib-main').hidden = !signedIn();
    if (!signedIn()) { library = []; renderLibrary(); }
  }

  function loadLibrary() {
    if (!signedIn()) { showLibrary(); return Promise.resolve(); }
    return cloud.client.from('materials').select('id,course,title,kind,size_bytes,storage_path,status,error,chunk_count,created_at')
      .order('course', { ascending: true }).order('created_at', { ascending: false }).limit(500)
      .then(function (r) {
        if (r.error) throw r.error;
        library = r.data || [];
        renderLibrary();
      }).catch(function (e) { if (window.console) console.error('DueDesk library: load', e); });
  }

  function renderLibrary() {
    var list = $('lib-list'); list.innerHTML = '';
    var courses = [];
    library.forEach(function (m) { if (courses.indexOf(m.course) === -1) courses.push(m.course); });
    $('lib-empty').hidden = !!library.length;
    var ready = library.filter(function (m) { return m.status === 'ready' || m.status === 'partial'; });
    $('lib-count').textContent = library.length ? ready.length + ' of ' + library.length + ' ready · ' + courses.length + ' course' + (courses.length === 1 ? '' : 's') : 'Lectures and resources Study mode can search';
    $('lib-courses').innerHTML = courses.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('');
    var sel = $('study-course'), cur = sel.value;
    sel.innerHTML = '<option value="">All my courses</option>' + courses.filter(Boolean).map(function (c) { return '<option' + (c === cur ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('');

    courses.forEach(function (c) {
      var group = el('div', 'lib-group');
      group.appendChild(el('div', 'lib-course', esc(c || 'No course')));
      library.filter(function (m) { return m.course === c; }).forEach(function (m) {
        var busy = /^(uploading|queued|reading)$/.test(m.status);
        var st = STATUS_TEXT[m.status] || m.status;
        if (m.status === 'ready' || m.status === 'partial') st += ' · ' + m.chunk_count + ' passage' + (m.chunk_count === 1 ? '' : 's');
        var row = el('div', 'lib-item s-' + m.status);
        row.innerHTML =
          '<span class="lib-kind k-' + m.kind + '">' + esc(KIND_LABEL[m.kind] || m.kind) + '</span>' +
          '<div class="lib-main"><div class="lib-title">' + esc(m.title) + '</div>' +
          '<div class="lib-status">' + (busy ? '<span class="dot"></span>' : '') + esc(st) + (m.size_bytes ? ' · ' + fmtSize(m.size_bytes) : '') +
          (m.error ? '<span class="lib-err"> · ' + esc(m.error) + '</span>' : '') + '</div></div>' +
          (m.status === 'failed' ? '<button class="ghost sm" data-a="retry">Retry</button>' : '') +
          '<button class="rm" data-a="rm" aria-label="Remove ' + esc(m.title) + '" title="Remove">×</button>';
        var retry = row.querySelector('[data-a="retry"]');
        if (retry) retry.addEventListener('click', function () { ingest(m.id); });
        row.querySelector('[data-a="rm"]').addEventListener('click', function () { removeMaterial(m); });
        group.appendChild(row);
      });
      list.appendChild(group);
    });

    var anyBusy = library.some(function (m) { return /^(uploading|queued|reading)$/.test(m.status); });
    if (anyBusy && !libPoll) libPoll = setInterval(loadLibrary, 5000);
    if (!anyBusy && libPoll) { clearInterval(libPoll); libPoll = null; }
  }

  function ingest(id) {
    library.forEach(function (m) { if (m.id === id) { m.status = 'reading'; m.error = ''; } });
    renderLibrary();
    return accessToken().then(function (tok) {
      return fetch('api/library-ingest', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok }, body: JSON.stringify({ materialId: id }) });
    }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Server error ' + r.status }; }); })
      .then(function (d) { if (!d.ok) toast('Could not read a file: ' + (d.error || 'unknown error')); })
      .catch(function () { toast('Could not reach the server to read the file'); })
      .then(loadLibrary);
  }

  function uploadOne(file, course) {
    var mime = mimeOf(file), kind = kindOfMime(mime);
    if (!kind) { toast(file.name + ': this file type is not supported. Export it to PDF.'); return Promise.resolve(); }
    if (file.size > 50 * 1024 * 1024) { toast(file.name + ' is over 50 MB. Upload the audio only, or a shorter part.'); return Promise.resolve(); }
    var title = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Untitled';
    var t = cloud.client.from('materials');
    return t.insert({ user_id: cloud.user.id, course: course, title: title, kind: kind, mime_type: mime, size_bytes: file.size, status: 'uploading' }).select('id').single()
      .then(function (r) {
        if (r.error) throw r.error;
        var id = r.data.id;
        library.unshift({ id: id, course: course, title: title, kind: kind, size_bytes: file.size, status: 'uploading', chunk_count: 0, error: '' });
        renderLibrary();
        var path = cloud.user.id + '/' + id + '/' + file.name.replace(/[^\w.\-]+/g, '_').slice(-120);
        return cloud.client.storage.from('materials').upload(path, file, { contentType: mime, upsert: true }).then(function (u) {
          if (u.error) {
            return t.update({ status: 'failed', error: String(u.error.message || 'upload failed').slice(0, 280) }).eq('id', id).then(function () { throw u.error; });
          }
          return t.update({ storage_path: path, status: 'queued' }).eq('id', id).then(function (r2) { if (r2.error) throw r2.error; return ingest(id); });
        });
      })
      .catch(function (e) { if (window.console) console.error('DueDesk library: upload', e); toast('Upload failed: ' + file.name); loadLibrary(); });
  }

  function removeMaterial(m) {
    if (!window.confirm('Remove "' + m.title + '" from your library?')) return;
    library = library.filter(function (x) { return x.id !== m.id; });
    renderLibrary();
    var done = m.storage_path ? cloud.client.storage.from('materials').remove([m.storage_path]) : Promise.resolve({});
    done.then(function () { return cloud.client.from('materials').delete().eq('id', m.id); })
      .then(function (r) { if (r && r.error) throw r.error; toast('Removed from your library'); })
      .catch(function (e) { if (window.console) console.error('DueDesk library: remove', e); toast('Could not remove it. Try again.'); loadLibrary(); });
  }

  $('lib-files').addEventListener('change', function () {
    var n = this.files.length;
    $('lib-files-label').textContent = n ? n + ' file' + (n === 1 ? '' : 's') + ' chosen' : 'Choose files';
  });
  $('lib-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var course = $('lib-course').value.trim(), files = Array.prototype.slice.call($('lib-files').files);
    if (!course) { $('lib-course').focus(); return; }
    if (!files.length) { toast('Choose at least one file'); return; }
    var btn = $('lib-add'); btn.disabled = true; btn.textContent = 'Adding…';
    $('lib-files').value = ''; $('lib-files-label').textContent = 'Choose files';
    files.reduce(function (p, f) { return p.then(function () { return uploadOne(f, course); }); }, Promise.resolve())
      .then(function () { btn.disabled = false; btn.textContent = 'Add to library'; });
  });

  /* ---------- rendering: deadlines ---------- */
  function bar(label, value, max) {
    var pct = Math.max(2, Math.min(100, Math.round((value / max) * 100)));
    return '<div class="bar"><span>' + label + '</span><span class="track"><span style="width:' + pct + '%"></span></span><span class="num">' + value + '</span></div>';
  }

  function banner(kicker, headline, meta) {
    return el('div', 'banner', '<div class="kicker">' + kicker + '</div><div class="headline">' + esc(headline) + '</div><div class="meta">' + meta + '</div>');
  }

  function itemCard(it) {
    var card = el('article', 'item b-' + it.bucket);
    var flags = (it.flags || []).filter(Boolean);
    card.innerHTML =
      '<div class="item-top"><div class="item-head"><h3>' + esc(it.title) + '</h3>' +
        (it.course ? '<div class="course">' + esc(it.course) + '</div>' : '') +
      '</div><span class="score" title="Priority score out of 100" aria-label="Priority ' + it.score + ' out of 100">' + it.score + '</span></div>' +
      '<div class="tags">' +
        '<span class="tagx due">' + esc(it.due_label) + '</span>' +
        (it.due_iso ? '<span class="tagx cd">' + esc(countdown(it.due_iso)) + '</span>' : '') +
        '<span class="tagx">' + esc(it.route) + '</span>' +
        (it.stakes ? '<span class="tagx">' + esc(it.stakes) + ' stakes</span>' : '') +
      '</div>' +
      (it.due_phrase ? '<p class="quote">“' + esc(it.due_phrase.slice(0, 120)) + (it.due_phrase.length > 120 ? '…' : '') + '”</p>' : '') +
      (flags.length ? '<ul class="flags">' + flags.map(function (f) { return '<li>' + esc(f) + '</li>'; }).join('') + '</ul>' : '') +
      '<details class="why"><summary>Why it ranks here</summary>' +
        '<div class="bars">' +
          bar('Urgency', it.breakdown.urgency, 55) + bar('Stakes', it.breakdown.stakes, 25) +
          bar('Route risk', it.breakdown.route_risk, 15) + bar('Effort', it.breakdown.effort, 10) +
        '</div>' +
        '<p class="small">' + esc((it.why || []).join(' ')) + '</p>' +
      '</details>' +
      '<div class="item-foot"><button class="ghost sm track-btn"></button>' +
      (it.due_iso ? '<button class="ghost sm cal-btn">Add to calendar</button>' : '') + '</div>';
    var tb = card.querySelector('.track-btn');
    var setTracked = function () { tb.textContent = 'On your board ✓'; tb.disabled = true; };
    if (isTracked(it)) setTracked(); else tb.textContent = 'Track';
    tb.addEventListener('click', function () { if (track(it)) toast('Added to your board'); setTracked(); });
    var cb = card.querySelector('.cal-btn');
    if (cb) cb.addEventListener('click', function () { downloadIcs([it], 'duedesk-' + it.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40)); });
    return card;
  }

  function sourceMeta(data) {
    var who = data.source === 'rules' ? 'rule-based read' : 'read by ' + esc(data.model || data.provider);
    return who + (data.cached ? ' · cached read' : '');
  }

  function render(data) {
    result.innerHTML = '';
    var plan = data.plan || { steps: [], questions: [], headline: '' };
    result.appendChild(banner('Plan', plan.headline,
      data.items.length + ' item' + (data.items.length === 1 ? '' : 's') + ' found · ' + sourceMeta(data) + ' · dates and ranking by rules'));

    if (data.note) result.appendChild(el('div', 'note', esc(data.note)));

    if (plan.steps && plan.steps.length) {
      result.appendChild(el('h2', null, 'Do this first'));
      var ol = el('ol', 'steps');
      plan.steps.forEach(function (s) {
        ol.appendChild(el('li', null, '<span class="rank">' + s.rank + '</span><div><div class="t">' + esc(s.title) + '</div><div class="a">' + esc(s.action) + '</div><div class="d">' + esc(s.due_label) + '</div></div>'));
      });
      result.appendChild(ol);
    }

    var labels = plan.bucket_labels || E.BUCKET_LABEL;
    ['overdue', 'now', 'today', 'week', 'later', 'needs-date'].forEach(function (g) {
      var items = data.items.filter(function (i) { return i.bucket === g; });
      if (!items.length) return;
      result.appendChild(el('h2', 'group-h g-' + g, esc(labels[g] || g) + ' <span class="gcount">' + items.length + '</span>'));
      items.sort(function (a, b) { return b.score - a.score; }).forEach(function (it) { result.appendChild(itemCard(it)); });
    });

    var dated = data.items.filter(function (i) { return i.due_iso; });
    if (data.items.length) {
      var bulk = el('div', 'bulk');
      bulk.innerHTML = '<button class="ghost sm" data-a="track">Track all</button>' + (dated.length > 1 ? '<button class="ghost sm" data-a="ics">Add all ' + dated.length + ' to calendar</button>' : '');
      bulk.querySelector('[data-a="track"]').addEventListener('click', function () {
        var n = 0; data.items.forEach(function (i) { if (track(i)) n++; });
        Array.prototype.forEach.call(result.querySelectorAll('.track-btn'), function (b) { b.textContent = 'On your board ✓'; b.disabled = true; });
        toast(n ? n + ' added to your board' : 'Already on your board');
      });
      var ib = bulk.querySelector('[data-a="ics"]');
      if (ib) ib.addEventListener('click', function () { downloadIcs(dated, 'duedesk-deadlines'); });
      result.appendChild(bulk);
    }

    if (plan.questions && plan.questions.length) {
      result.appendChild(el('div', 'questions', '<h3>Ask before you plan around it</h3><ul>' + plan.questions.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'));
    }
  }

  /* ---------- rendering: brief ---------- */
  function sec(title, node) {
    var wrap = el('div', 'sec');
    wrap.appendChild(el('h3', null, esc(title)));
    if (node) wrap.appendChild(node);
    result.appendChild(wrap);
    return wrap;
  }
  function ul(items, cls) { return '<ul class="' + (cls || 'qlist') + '">' + items.map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('') + '</ul>'; }

  function criteriaBars(crit) {
    var max = Math.max.apply(null, crit.map(function (c) { return c.weight || 1; }));
    return crit.map(function (c) {
      var pct = Math.max(3, Math.round(((c.weight || 0) / max) * 100));
      return '<div class="crit"><span>' + esc(c.name) + '</span><span class="w">' + (c.weight ? c.weight : '–') + '</span>' +
        '<span class="critbar"><span style="width:' + pct + '%"></span></span></div>';
    }).join('');
  }

  function renderBrief(data) {
    result.innerHTML = '';
    var b = data.brief;
    result.appendChild(banner('Work plan', b && b.task ? b.task : 'Could not read that brief',
      'Plans the work only · ' + sourceMeta(data) + ' · marks and word limit checked by code'));
    if (data.note) result.appendChild(el('div', 'note', esc(data.note)));
    if (!b) return;

    var facts = [];
    if (b.due) facts.push('<div class="fact"><span class="fk">Due</span><span class="fv">' + esc(b.due.label) + '</span><span class="fs">' + esc(countdown(b.due.iso)) + '</span></div>');
    if (b.word_limit) facts.push('<div class="fact"><span class="fk">Length</span><span class="fv">' + esc(b.word_limit.label) + '</span><span class="fs">' + b.word_limit.min + '–' + b.word_limit.max + ' words</span></div>');
    if (b.criteria.length) facts.push('<div class="fact"><span class="fk">Marked on</span><span class="fv">' + b.criteria.length + ' criteria</span><span class="fs">' + (b.weight_total ? b.weight_total + ' marks total' : 'no weights given') + '</span></div>');
    if (facts.length) result.appendChild(el('div', 'facts', facts.join('')));

    if (b.due) {
      var dueItem = { title: b.task || 'Assignment', due_iso: b.due.iso, due_label: b.due.label, due_phrase: b.due.phrase, route: 'Unclear', score: 0 };
      var row = el('div', 'bulk');
      row.innerHTML = '<button class="ghost sm" data-a="track">Track this deadline</button><button class="ghost sm" data-a="ics">Add to calendar</button>';
      row.querySelector('[data-a="track"]').addEventListener('click', function (ev) { track(dueItem); ev.target.textContent = 'On your board ✓'; ev.target.disabled = true; toast('Added to your board'); });
      row.querySelector('[data-a="ics"]').addEventListener('click', function () { downloadIcs([dueItem], 'duedesk-assignment'); });
      result.appendChild(row);
    }

    if (b.deliverables.length || b.requirements.length) {
      var html = '';
      if (b.deliverables.length) html += '<div class="reqs">' + b.deliverables.map(function (d) { return '<span class="tagx due">' + esc(d) + '</span>'; }).join('') + '</div>';
      if (b.requirements.length) html += ul(b.requirements);
      sec('What has to be handed in', el('div', null, html));
    }
    if (b.criteria.length) {
      sec('How the marks split', el('div', null, criteriaBars(b.criteria) + (b.flags.length ? '<p class="small">' + b.flags.map(esc).join(' ') + '</p>' : '')));
    }
    if (b.order.length) {
      var ol = el('ol', 'steps');
      b.order.forEach(function (o) { ol.appendChild(el('li', null, '<span class="rank">' + o.rank + '</span><div><div class="t">' + esc(o.step) + '</div><div class="a">' + esc(o.why) + '</div></div>')); });
      sec('The order to do it in', ol);
    }
    if (b.vague.length || b.questions.length) {
      var qh = '';
      if (b.vague.length) qh += ul(b.vague);
      if (b.questions.length) qh += '<p class="sub-h">Ask your instructor</p>' + ul(b.questions);
      sec('What the brief leaves vague', el('div', 'panel', qh));
    }
    if (b.checklist.length) {
      var cb = el('div');
      b.checklist.forEach(function (c) { cb.appendChild(el('label', 'check', '<input type="checkbox"> <span>' + esc(c) + '</span>')); });
      sec('Before you submit', cb);
    }
    var next = el('div', 'cta');
    next.innerHTML = '<div><strong>Written a draft?</strong> Check it against this rubric. DueDesk points at gaps; it never writes for you.</div><button class="ghost sm">Check my draft</button>';
    next.querySelector('button').addEventListener('click', function () {
      var brief = msg.value; setMode('check'); msg.value = brief; updateCounts(); draft.focus();
      window.scrollTo({ top: $('draft-field').getBoundingClientRect().top + window.scrollY - 90, behavior: 'smooth' });
    });
    result.appendChild(next);
  }

  /* ---------- rendering: draft check ---------- */
  var STATUS_LABEL = { covered: 'Covered', thin: 'Thin', missing: 'Missing', met: 'Met', 'not met': 'Not met', 'cannot tell': 'Can’t tell' };
  function badge(st) { return '<span class="badge s-' + st.replace(/\s+/g, '-') + '">' + esc(STATUS_LABEL[st] || st) + '</span>'; }

  function renderCheck(data) {
    result.innerHTML = '';
    var c = data.check;
    result.appendChild(banner('Draft check', c && c.summary ? c.summary : 'Could not check that draft',
      'Feedback only, no rewriting · ' + sourceMeta(data) + ' · words counted by code'));
    if (data.note) result.appendChild(el('div', 'note', esc(data.note)));
    if (!c) return;

    var facts = [];
    if (c.coverage !== null) {
      var tone = c.coverage >= 80 ? 'good' : c.coverage >= 50 ? 'mid' : 'low';
      facts.push('<div class="fact meter m-' + tone + '"><span class="fk">Rubric coverage</span><span class="fv">' + c.coverage + '%</span>' +
        '<span class="mbar"><span style="width:' + c.coverage + '%"></span></span><span class="fs">' + (c.weighted ? 'weighted by marks' : 'criteria unweighted') + ' · not a grade</span></div>');
    }
    facts.push('<div class="fact"><span class="fk">Length</span><span class="fv">' + c.words.words.toLocaleString() + ' words ' + badge(c.words.status) + '</span><span class="fs">' + esc(c.words.limit ? c.words.limit + ' · ' + c.words.detail : c.words.detail) + '</span></div>');
    result.appendChild(el('div', 'facts', facts.join('')));

    if (c.next.length) {
      var ol = el('ol', 'steps');
      c.next.forEach(function (n, i) { ol.appendChild(el('li', null, '<span class="rank">' + (i + 1) + '</span><div><div class="t">' + esc(n) + '</div></div>')); });
      sec('Fix these first', ol);
    }

    if (c.criteria.length) {
      var box = el('div');
      c.criteria.forEach(function (k) {
        box.appendChild(el('div', 'ccard s-' + k.status,
          '<div class="ccard-top"><span class="cname">' + esc(k.name) + '</span>' + (k.weight ? '<span class="cw">' + k.weight + '</span>' : '') + badge(k.status) + '</div>' +
          (k.evidence ? '<p class="quote">“' + esc(k.evidence) + '”</p>' : '') +
          (k.gap && k.status !== 'covered' ? '<p class="gap">' + esc(k.gap) + '</p>' : '')));
      });
      sec('Criterion by criterion', box);
    }

    if (c.requirements.length) {
      sec('Hard requirements', el('div', 'panel', c.requirements.map(function (r) {
        return '<div class="req-row">' + badge(r.status) + '<div><div class="rr">' + esc(r.rule) + '</div>' + (r.detail ? '<div class="small">' + esc(r.detail) + '</div>' : '') + '</div></div>';
      }).join('')));
    }
    if (c.strengths.length) sec('Already working', el('div', 'panel', ul(c.strengths, 'qlist good')));
  }


  /* ---------- rendering: study ---------- */
  function renderStudy(data) {
    result.innerHTML = '';
    if (data.empty) {
      result.appendChild(banner('Study', 'Nothing to search yet', 'Study mode answers only from your own class materials'));
      var n = el('div', 'note', esc(data.note));
      result.appendChild(n);
      var go2 = el('div', 'bulk', '<a class="ghost sm" href="#library-section">Open your class library</a>');
      result.appendChild(go2);
      return;
    }
    var s = data.study;
    var byId = {};
    s.sources.forEach(function (x) { byId[x.id] = x; });
    var chips = function (ids) {
      return (ids || []).filter(function (id) { return byId[id]; }).map(function (id) {
        var x = byId[id];
        return '<a class="src" href="#src-' + id + '" title="' + esc(x.title) + '"><span class="src-id">' + id + '</span>' + esc(x.title.length > 34 ? x.title.slice(0, 33) + '…' : x.title) + ' · ' + esc(x.locator) + '</a>';
      }).join('');
    };
    result.appendChild(banner('Study plan', s.overview || 'What this assignment tests',
      'Grounded in ' + data.searched + ' passage' + (data.searched === 1 ? '' : 's') + ' from your class · read by ' + esc(data.model || 'model') + ' · explains, does not write'));
    if (s.declined) result.appendChild(el('div', 'note', esc(s.declined)));

    if (s.map.length) {
      var mbox = el('div', 'panel');
      mbox.innerHTML = s.map.map(function (m) {
        return '<div class="map-row"><div class="map-part">' + esc(m.part) + '</div><div class="srcs">' + (chips(m.sources) || '<span class="small">Not found in your materials</span>') + '</div></div>';
      }).join('');
      sec('Where your class covered it', mbox);
    }
    if (s.concepts.length) {
      var cbox = el('div');
      s.concepts.forEach(function (c) {
        cbox.appendChild(el('div', 'concept', '<div class="concept-n">' + esc(c.name) + '</div><p>' + esc(c.explanation) + '</p><div class="srcs">' + chips(c.sources) + '</div>'));
      });
      sec('Concepts to understand', cbox);
    }
    if (s.answer && s.answer.text) {
      sec('Your question', el('div', 'concept', '<p>' + esc(s.answer.text) + '</p><div class="srcs">' + chips(s.answer.sources) + '</div>'));
    }
    if (s.practice.length) {
      var ol = el('ol', 'steps');
      s.practice.forEach(function (q, i) { ol.appendChild(el('li', null, '<span class="rank">' + (i + 1) + '</span><div><div class="t">' + esc(q.question) + '</div><div class="srcs">' + chips(q.sources) + '</div></div>')); });
      sec('Practice on the same ideas', ol);
    }
    if (s.gaps.length) sec('Not in your class materials', el('div', 'panel', ul(s.gaps) + '<p class="small">Ask your instructor or check the readings: the agent will not fill these from outside your class.</p>'));
    if (s.sources.length) {
      var sbox = el('div');
      s.sources.forEach(function (x) {
        sbox.appendChild(el('details', 'source', '<summary id="src-' + x.id + '"><span class="src-id">' + x.id + '</span><span class="src-t">' + esc(x.title) + '</span><span class="src-l">' + esc(x.course ? x.course + ' · ' : '') + esc(x.locator) + '</span></summary><p class="quote">“' + esc(x.excerpt) + '”</p>'));
      });
      sec('Sources from your class', sbox);
    }
  }

  /* ---------- run ---------- */
  function loading() {
    result.hidden = false;
    result.innerHTML = MODES[mode].loading.map(function (t) { return '<div class="skel"><span class="dot"></span>' + esc(t) + '</div>'; }).join('');
  }

  function showError(text) {
    result.hidden = false;
    result.innerHTML = '<div class="note err">' + esc(text) + '</div>';
  }

  var busy = false;
  function run() {
    if (busy) return;
    var text = (msg.value || '').trim();
    var d = (draft.value || '').trim();
    if (!text) { msg.focus(); toast(mode === 'deadline' ? 'Paste a message first' : 'Paste the brief first'); return; }
    if (mode === 'check' && !d) { draft.focus(); toast('Paste your draft too'); return; }
    var runMode = mode, cfg = MODES[runMode];
    busy = true;
    go.disabled = true; go.textContent = cfg.busy; hint.textContent = 'Working…';
    loading();
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });

    var finish = function () { busy = false; go.disabled = false; go.textContent = MODES[mode].button; hint.textContent = MODES[mode].hint; };
    var done = function (data) {
      finish();
      if (mode !== runMode) return;
      result.hidden = false;
      if (!data) { showError('That did not work. Try again.'); return; }
      if (data.ok === false && data.error) { showError(data.error); return; }
      if (data.mode === 'study') renderStudy(data);
      else if (data.mode === 'brief') renderBrief(data);
      else if (data.mode === 'check') renderCheck(data);
      else if (data.items) render(data);
      else showError('That did not work. Try again.');
    };

    var local = function () {
      var opts = { now: new Date(), tzOffsetMin: TZ, timeoutMs: 45000 };
      var p = runMode === 'brief' ? E.planBrief(text, opts) : runMode === 'check' ? E.checkDraft(text, d, opts) : E.triage(text, opts);
      p.then(done).catch(function (err) { finish(); showError('Could not reach a model just now. ' + (err && err.message || '')); });
    };

    if (runMode === 'study') {
      if (!signedIn()) { finish(); showError(cloud.ready ? 'Study mode searches your own class library. Sign in on your board below, then add your lectures and resources.' : 'Study mode needs the class library, which is not set up on this site yet.'); return; }
      accessToken().then(function (tok) {
        return fetch('api/study', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + tok },
          body: JSON.stringify({ assignment: text, question: $('study-q').value.trim(), course: $('study-course').value }) });
      }).then(function (r) { return r.json().catch(function () { return { ok: false, error: 'Server error ' + r.status }; }); })
        .then(done).catch(function () { finish(); showError('Could not reach the server. Try again.'); });
      return;
    }

    fetch('api/plan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text, draft: runMode === 'check' ? d : undefined, mode: runMode, tzOffsetMin: TZ })
    }).then(function (r) {
      var ct = r.headers.get('content-type') || '';
      /* No API here (static hosting): run the engine in the browser. An API that answered
         with an error is reported as is, not silently retried somewhere else. */
      if (ct.indexOf('json') === -1) throw new Error('no api');
      return r.json().then(done);
    }).catch(local);
  }

  /* ---------- wiring ---------- */
  Array.prototype.forEach.call(modeBtns, function (b) {
    b.addEventListener('click', function () { if (b.getAttribute('data-mode') !== mode) setMode(b.getAttribute('data-mode')); });
  });
  go.addEventListener('click', run);
  [msg, draft].forEach(function (t) {
    t.addEventListener('keydown', function (e) { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') run(); });
    t.addEventListener('input', updateCounts);
  });
  if (/Mac|iPhone|iPad/.test(navigator.platform || '')) document.querySelector('.kbd-hint kbd').textContent = '⌘';

  var tzName = '';
  try { tzName = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
  $('foot-tz').textContent = 'Dates resolved in ' + (tzName || 'your timezone') + ' (UTC' + (TZ >= 0 ? '+' : '−') + Math.floor(Math.abs(TZ) / 60) + (Math.abs(TZ) % 60 ? ':' + ('0' + Math.abs(TZ) % 60).slice(-2) : '') + ')';

  renderChips();
  updateCounts();
  loadBoard();
  initSync();
  setInterval(renderBoard, 60000);
})();
