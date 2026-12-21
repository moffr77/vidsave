/* فيديوهاتي — UI logic. Talks to the native side through window.Native. */
(function () {
  'use strict';

  var N = window.Native || {};
  var state = {
    settings: { theme: 'dark' },
    result: null,
    picked: 0,
    downloads: {},
    history: [],
    info: {},
    busy: false
  };

  var SITE_NAMES = {
    tiktok: 'تيك توك', instagram: 'إنستجرام', facebook: 'فيسبوك',
    x: 'إكس', direct: 'لينك مباشر', youtube: 'يوتيوب'
  };

  function $(id) { return document.getElementById(id); }

  /* Latin digits everywhere: the Arabic-Indic zero is a dot, so 100 and 10 render
     as the same shape at small sizes. Labels stay Arabic; numerals are Latin. */
  function ar(value) {
    return String(value);
  }

  /** 5076682 -> "5,076,682": comma for thousands, Latin decimal point. */
  function grouped(value) {
    var parts = String(value).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return parts.join('.');
  }

  function human(bytes) {
    var b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b < 1024) return grouped(Math.round(b)) + ' بايت';
    if (b < 1024 * 1024) return grouped((b / 1024).toFixed(0)) + ' ك.ب';
    if (b < 1024 * 1024 * 1024) return grouped((b / 1048576).toFixed(1)) + ' م.ب';
    return grouped((b / 1073741824).toFixed(2)) + ' ج.ب';
  }

  function toast(msg, ms) {
    var t = $('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    clearTimeout(t._h);
    t._h = setTimeout(function () { t.classList.add('hidden'); }, ms || 2600);
  }

  function setBusy(on) {
    state.busy = on;
    var b = $('btnGo');
    b.disabled = on;
    b.setAttribute('aria-busy', on ? 'true' : 'false');
    b.querySelector('span').textContent = on ? 'بيحلل…' : 'تحميل';
  }

  /* The chosen option is a colour on screen; a screen reader needs it said. */
  var PRESSED_IDS = ['btnThemeDark', 'btnThemeLight', 'btnFilterAll', 'btnFilterDone',
    'btnFilterFailed', 'btnQHigh', 'btnQMid', 'btnQLow', 'btnP1', 'btnP2',
    'btnFolderMain', 'btnFolderRoot', 'btnFolderDown',
    'btnSizeOff', 'btnSize50', 'btnSize100', 'btnSize500'];

  function syncPressed() {
    for (var i = 0; i < PRESSED_IDS.length; i++) {
      var el = $(PRESSED_IDS[i]);
      if (!el) continue;
      el.setAttribute('aria-pressed', el.classList.contains('on') ? 'true' : 'false');
    }
  }

  // one listener instead of a call in every setter: the button's own handler
  // runs first, then this bubbles up and reads the fresh state
  document.addEventListener('click', function () { syncPressed(); });

  function looksInstagram(url) {
    return /instagram\.com\//i.test(url || '');
  }

  /** A real name for a download: the site plus the video id when the link has one. */
  function siteTitle(url) {
    var u = String(url || '');
    var site = 'فيديو';
    if (/tiktok\.com/i.test(u)) site = 'فيديو تيك توك';
    else if (/instagram\.com/i.test(u)) site = 'فيديو إنستجرام';
    else if (/facebook\.com|fb\.watch/i.test(u)) site = 'فيديو فيسبوك';
    else if (/twitter\.com|(^|[\/.])x\.com/i.test(u)) site = 'فيديو إكس';
    else if (/youtu\.?be/i.test(u)) site = 'فيديو يوتيوب';
    var id = (u.match(/\d{8,}/) || [])[0] || '';
    return id ? site + ' ' + id : site;
  }

  /* ------------------------------- resolve ------------------------------ */

  var WORKER = 'https://vidsave.moffr77.workers.dev';
  var CACHE_MS = 10 * 60 * 1000;

  function cacheGet(link) {
    try {
      var raw = localStorage.getItem('vc:' + link);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.url || (Date.now() - (o.ts || 0)) > CACHE_MS) return null;
      return o;
    } catch (e) { return null; }
  }

  var CACHE_MAX = 40;

  function cachePut(link, o) {
    try {
      o.ts = Date.now();
      localStorage.setItem('vc:' + link, JSON.stringify(o));
      pruneCache(link);
    } catch (e) {}
  }

  /* Every link used to leave a key behind for good, so the cache grew with no
     limit. Keep only the newest entries. */
  function pruneCache(keepKey) {
    try {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('vc:') === 0) keys.push(k);
      }
      if (keys.length <= CACHE_MAX) return;
      var keep = 'vc:' + keepKey;
      keys.sort(function (a, b) {
        var ta = 0, tb = 0;
        try { ta = JSON.parse(localStorage.getItem(a)).ts || 0; } catch (e) {}
        try { tb = JSON.parse(localStorage.getItem(b)).ts || 0; } catch (e) {}
        return ta - tb;
      });
      var drop = keys.length - CACHE_MAX;
      for (var j = 0; j < keys.length && drop > 0; j++) {
        if (keys[j] === keep) continue;
        localStorage.removeItem(keys[j]);
        drop--;
      }
    } catch (e) {}
  }

  function warmWorker() {
    try {
      fetch(WORKER + '/ping', { cache: 'no-store' }).catch(function () {});
    } catch (e) {}
  }

  /** Every real URL in share text, a pasted sentence, or a bare link. */
  function extractUrls(text) {
    var t = String(text || '').trim();
    if (!t) return [];
    var out = [];
    // A single-line box glues pasted links together ("...3632https://..."), so a
    // link also ends where the next one starts.
    var found = t.match(/https?:\/\/(?:(?!https?:\/\/)[^\s"'<>()\[\]])+/gi) || [];
    found.forEach(function (raw) {
      var url = raw.replace(/[.,;:!?،؛»«)\]}]+$/g, '');
      if (url && out.indexOf(url) < 0) out.push(url);
    });
    if (!out.length) {
      // a bare domain typed by hand, e.g. vm.tiktok.com/ZSGmtfrSM/
      var d = t.match(/(?:^|\s)((?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+\/[^\s"'<>]+)/i);
      if (d) out.push('https://' + d[1].replace(/[.,;:!?،؛»«)\]}]+$/g, ''));
    }
    return out;
  }

  function extractUrl(text) {
    var list = extractUrls(text);
    return list.length ? list[0] : '';
  }

  /* The clipboard card: one tap from a copied link to a download. */
  var clipLink = '';
  var CLIP_SEEN = 'clipSeen';

  function clipSeen(url) {
    try { return localStorage.getItem(CLIP_SEEN) === url; } catch (e) { return false; }
  }

  function markClipSeen(url) {
    try { localStorage.setItem(CLIP_SEEN, url); } catch (e) {}
  }

  function hideClipCard() {
    var c = $('clipCard');
    if (c) c.classList.add('hidden');
  }

  window.onClipboard = function (text) {
    var url = extractUrl(text);
    if (!url) return;
    if (url === clipLink) return;
    if (clipSeen(url)) return;
    if (url === $('link').value) return;
    clipLink = url;
    var site = siteTitle(url).replace('فيديو ', '');
    $('clipSite').textContent = site + ' — تحبه ينزل؟';
    $('clipCard').classList.remove('hidden');
  };

  var RETRY_DELAY_MS = 1200;
  var ATTEMPT_TIMEOUT_MS = 20000;
  /* The hidden browser can go quiet: the page loads but the video request never
     shows up. Without this the row would spin with no end. */
  var SNIFF_TIMEOUT_MS = 25000;
  /* X usually needs a login, so its capture is given a shorter rope: better to
     fall back quickly than to leave him watching a row. */
  var X_SNIFF_TIMEOUT_MS = 10000;

  function looksX(url) {
    return /twitter\.com|(^|[\/.])x\.com/i.test(url || '');
  }

  function setRowDetail(id, text) {
    var row = state.downloads[id];
    if (!row) return;
    row.detail = text;
    renderActive();
  }

  function startAttempt(id) {
    var row = state.downloads[id];
    if (!row || row.state !== 'running') return;
    row.startedAt = Date.now();
    row.watchdog = setTimeout(function () {
      var cur = state.downloads[id];
      if (cur && cur.state === 'running') {
        try { N.cancel(id); } catch (e) {}
        onAttemptFailed(id, 'timeout 20s');
      }
    }, ATTEMPT_TIMEOUT_MS);
    var payload = {
      id: id,
      url: WORKER + '/go?url=' + encodeURIComponent(row.link),
      referer: '', cookie: '',
      title: siteTitle(row.link), mime: 'video/mp4', ext: 'mp4'
    };
    try { N.download(JSON.stringify(payload)); } catch (e) {
      onAttemptFailed(id, 'bridge_error');
    }
  }

  function clearWatchdog(id) {
    var row = state.downloads[id];
    if (row && row.watchdog) {
      clearTimeout(row.watchdog);
      row.watchdog = null;
    }
  }

  /** One attempt failed: retry quietly, then fall back to the device, then to the browser. */
  function onAttemptFailed(id, reason) {
    clearWatchdog(id);
    var row = state.downloads[id];
    if (!row) return;
    row.detail = reason;
    row.state = 'running';
    row.tries = (row.tries || 1);
    if (row.tries < 3) {
      row.tries += 1;
      row.pct = -1;
      row.bytes = 0;
      row.total = 0;
      renderActive();
      setTimeout(function () { startAttempt(id); }, RETRY_DELAY_MS * row.tries);
      return;
    }
    if (!row.deviceTried) {
      row.deviceTried = true;
      row.pct = -1;
      renderActive();
      state.resolveUrl = row.link;
      state.resolvePending = true;
      try { N.resolve(row.link); } catch (e) { onAllFailed(id); }
      return;
    }
    onAllFailed(id);
  }

  /** Nothing worked: hand the link to the in-app browser, which can still catch the file. */
  function onAllFailed(id) {
    clearWatchdog(id);
    var row = state.downloads[id];
    if (!row) return;
    row.state = 'failed';
    delete state.downloads[id];
    renderActive();
    handOverToBrowser(row.link, row.id);
    rowFinished();
  }

  /** The link goes to the in-app browser, and the history keeps it for a retry. */
  function handOverToBrowser(link, rowId) {
    if (link) {
      var failedEntry = {
        id: rowId || ('h' + Date.now()), title: siteTitle(link), uri: '', mime: 'video/mp4',
        name: '', bytes: 0, link: link, failed: true, at: Date.now()
      };
      try { N.addHistory(JSON.stringify(failedEntry)); } catch (e) {}
      state.history.unshift(failedEntry);
      renderHistory();
    }
    try {
      N.openBrowser(link);
      toast('بنكمّل التنزيل من المتصفح');
    } catch (e) {
      toast('مش قادر أفتح اللينك ده، جرّب لينك تاني');
    }
  }

  /** One tap: start streaming right away, no preview step. */
  function isCaptureSite(url) {
    // X refuses server IPs (x_api_403), so it gets the same on-device capture as
    // TikTok and Instagram. Unverified on a real phone yet: the server path stays
    // behind it as a fallback, and the copy never promises X.
    return /tiktok\.com|instagram\.com|twitter\.com|(^|[\/.])x\.com/i.test(url || '');
  }

  /* A list of links can wait for later, and a batch that was interrupted is
     still there when the app opens again. */
  var SAVED = 'savedQueue';

  function savedQueue() {
    try {
      var raw = localStorage.getItem(SAVED);
      var list = raw ? JSON.parse(raw) : [];
      return Object.prototype.toString.call(list) === '[object Array]' ? list : [];
    } catch (e) { return []; }
  }

  function writeSavedQueue(list) {
    try {
      if (!list || !list.length) localStorage.removeItem(SAVED);
      else localStorage.setItem(SAVED, JSON.stringify(list.slice(0, 40)));
    } catch (e) {}
    renderQueueCard();
  }

  function rememberForLater(url) {
    var list = savedQueue().filter(function (u) { return u !== url; });
    if (!url) return;
    list.push(url);
    writeSavedQueue(list);
  }

  function forgetFromLater(url) {
    var list = savedQueue().filter(function (u) { return u !== url; });
    writeSavedQueue(list);
  }

  function renderQueueCard() {
    var list = savedQueue();
    var card = $('queueCard');
    if (!card) return;
    // while something is downloading the list is the running batch, not a leftover
    if (!list.length || batch.active || runningCount() > 0) { card.classList.add('hidden'); return; }
    $('queueTitle').textContent = list.length === 1
      ? 'في لينك مستني' : 'في ' + list.length + ' لينكات مستنية';
    $('queueHint').textContent = 'تقدر تشغّلها دلوقتي أو تسيبها لبعدين.';
    card.classList.remove('hidden');
  }

  /* The card that appears the moment a video is saved. */
  var lastDone = null;

  function showDoneCard(entry) {
    lastDone = entry;
    if (!entry || !entry.uri) return;
    // a friendly line: the site name, without the long id
    var friendly = String(entry.title || 'الفيديو').replace(/\s*\d{6,}\s*$/, '').trim();
    $('doneTitle').textContent = 'تم حفظ ' + (friendly || 'الفيديو');
    $('doneHint').textContent = 'في الاستوديو' + (entry.bytes ? ' · ' + human(entry.bytes) : '');
    $('doneCard').classList.remove('hidden');
  }

  function hideDoneCard() {
    $('doneCard').classList.add('hidden');
  }

  /* One notification for a whole batch, not one per video. */
  var batch = { active: false, done: 0 };

  function finishBatchIfDone() {
    if (!batch.active) return;
    if (queue.length) return;
    for (var k in state.downloads) {
      if (state.downloads[k].state === 'running') return;
    }
    batch.active = false;
    try { N.notifyBatch(batch.done); } catch (e) {}
    writeSavedQueue([]);
  }

  /* Downloads run one at a time, in the order they were given: one row, one file,
     and the phone's browser sniffer only ever has one page open at a time. */
  var queue = [];

  function queueHas(url) {
    if (queue.indexOf(url) >= 0) return true;
    for (var k in state.downloads) {
      var r = state.downloads[k];
      if (r.state === 'running' && r.link === url) return true;
    }
    return false;
  }

  function rowFinished() {
    pumpQueue();
    finishBatchIfDone();
  }

  function runningCount() {
    var n = 0;
    for (var k in state.downloads) {
      if (state.downloads[k].state === 'running') n++;
    }
    return n;
  }

  function pumpQueue() {
    var limit = state.settings.parallel === 2 ? 2 : 1;
    while (queue.length && runningCount() < limit) {
      // the browser sniffer only ever has one page open
      if (isCaptureSite(queue[0]) && runningCount() > 0) break;
      var next = queue.shift();
      writeSavedQueue(queue);
      try {
        startOne(next);
      } catch (e) {
        setTimeout(pumpQueue, 200);
        break;
      }
    }
  }

  /** One tap: take every link in the box and start them in order. */
  function startFast(textOverride) {
    var raw = textOverride || $('link').value || '';
    var urls = extractUrls(raw);
    if (!urls.length) { toast('الصق لينك الفيديو'); return; }
    var fresh = urls.filter(function (u) { return !queueHas(u); });
    if (!fresh.length) { toast('الفيديو ده بينزل خلاص'); return; }
    $('link').value = fresh[0];
    $('result').classList.add('hidden');
    if (looksInstagram(fresh[0])) $('igHint').classList.remove('hidden');
    if (fresh.length > 20) fresh = fresh.slice(0, 20);
    if (fresh.length > 1 && !batch.active) {
      batch.active = true;
      batch.done = 0;
      try { N.setBatch(true); } catch (e) {}
    }
    queue = queue.concat(fresh);
    writeSavedQueue(queue);
    if (fresh.length > 1) toast(fresh.length + ' لينكات — بينزّلوا واحد ورا التاني');
    pumpQueue();
    setBusy(false);
  }

  /* While the hidden browser is looking for the media, the native side starts the
     download itself and reports progress under its own id: that first event is
     adopted. Any other unknown id is ignored. */
  var sniffPending = false;

  /* Two downloads starting in the same millisecond used to get the same id, and
     the second row silently replaced the first. */
  var idSeq = 0;

  function newId(prefix) {
    idSeq++;
    return prefix + Date.now() + '-' + idSeq;
  }

  function startOne(url) {
    $('result').classList.add('hidden');
    $('igHint').classList.toggle('hidden', !looksInstagram(url));
    // TikTok and Instagram refuse server networks, so the phone's own WebView
    // loads the page and we catch the media request it makes. Silent, no taps.
    if (isCaptureSite(url) && N.sniff) {
      var sid = newId('s');
      var srow = {
        id: sid, title: siteTitle(url), pct: -1, bytes: 0, total: 0, speed: 0,
        state: 'running', link: url, tries: 1, detail: '', mode: 'sniff'
      };
      srow.startedAt = Date.now();
      srow.watchdog = setTimeout(function () {
        var cur = state.downloads[sid];
        if (cur && cur.state === 'running' && cur.mode === 'sniff') onSniffFailed(url);
      }, looksX(url) ? X_SNIFF_TIMEOUT_MS : SNIFF_TIMEOUT_MS);
      state.downloads[sid] = srow;
      renderActive();
      sniffPending = true;
      try { N.sniff(url); } catch (e) { sniffPending = false; onSniffFailed(url); return; }
      setBusy(false);
      return;
    }

    var id = newId('j');
    var hit = cacheGet(url);
    if (hit) {
      state.downloads[id] = {
        id: id, title: siteTitle(url), pct: -1, bytes: 0, total: 0, speed: 0,
        state: 'running', link: url, tries: 1, detail: ''
      };
      renderActive();
      var payload = {
        id: id,
        url: WORKER + '/proxy?u=' + encodeURIComponent(hit.url) +
             '&r=' + encodeURIComponent(hit.referer || '') +
             '&k=' + encodeURIComponent(hit.cookie || ''),
        referer: hit.referer || '', cookie: hit.cookie || '',
        title: hit.name || 'فيديو', mime: 'video/mp4', ext: 'mp4'
      };
      var self = state.downloads[id];
      self.startedAt = Date.now();
      self.watchdog = setTimeout(function () {
        var cur = state.downloads[id];
        if (cur && cur.state === 'running') {
          try { N.cancel(id); } catch (e) {}
          onAttemptFailed(id, 'timeout 20s');
        }
      }, ATTEMPT_TIMEOUT_MS);
      try { N.download(JSON.stringify(payload)); } catch (e) { onAttemptFailed(id, 'bridge_error'); }
      setBusy(false);
      return;
    }

    state.downloads[id] = {
      id: id, title: siteTitle(url), pct: -1, bytes: 0, total: 0, speed: 0,
      state: 'running', link: url, tries: 1, detail: ''
    };
    renderActive();
    startAttempt(id);
    setBusy(false);
  }

  /** Secondary path: show the available qualities and let him pick. */
  function go(urlOverride) {
    var url = (urlOverride || $('link').value || '').trim();
    if (!url) { toast('الصق لينك الأول'); return; }
    $('link').value = url;
    $('result').classList.add('hidden');
    if (looksInstagram(url)) $('igHint').classList.remove('hidden');
    setBusy(true);
    state.resolveUrl = url;
    state.resolvePending = true;
    try { N.resolve(url); } catch (e) { state.resolvePending = false; setBusy(false); toast('حصل خطأ، جرب تاني'); }
  }

  window.onResolved = function (json, url) {
    // A slower answer for an older link must not overwrite the current one:
    // only while a newer request is still waiting for its answer.
    if (url && state.resolvePending && state.resolveUrl && url !== state.resolveUrl) return;
    state.resolvePending = false;
    setBusy(false);
    var data;
    try { data = JSON.parse(json); } catch (e) { toast('رد غير مفهوم من المحلل'); return; }
    if (!data.ok) {
      var pending = null;
      for (var pk in state.downloads) {
        if (state.downloads[pk].state === 'running' && state.downloads[pk].deviceTried) { pending = state.downloads[pk]; break; }
      }
      if (pending) { onAllFailed(pending.id); return; }
      var err = data.error || '';
      if (err.indexOf('instagram') >= 0) {
        $('igHint').classList.remove('hidden');
        toast('إنستجرام محتاج تسجيل دخول جوه التطبيق');
      } else if (err.indexOf('youtube') >= 0) {
        $('igHint').classList.add('hidden');
        toast('يوتيوب مش مدعوم في النسخة دي');
      } else if (err.indexOf('tiktok_short_link_dead') >= 0) {
        $('igHint').classList.add('hidden');
        toast('اللينك ده مش لينك فيديو — افتح الفيديو وانسخه من جواه');
      } else if (err.indexOf('x_') >= 0) {
        $('igHint').classList.add('hidden');
        toast('إكس بيرفض التنزيل من السيرفر — بنجرّب من المتصفح، لو منفعش افتح الفيديو وجرّب تاني');
      } else {
        $('igHint').classList.add('hidden');
        toast('مش قادر ألاقي الفيديو، جرب لينك تاني');
      }
      return;
    }
    // If a fast-path row is waiting for the device answer, use it instead of showing the picker.
    var waiting = null;
    for (var k in state.downloads) {
      var cand = state.downloads[k];
      if (cand.state !== 'running' || !cand.deviceTried) continue;
      if (url && cand.link && cand.link !== url) continue;
      waiting = cand;
      break;
    }
    if (waiting && data.items && data.items.length) {
      var it = data.items[0];
      var id = waiting.id;
      waiting.title = (data.title || 'فيديو').slice(0, 60);
      waiting.tries = 1;
      waiting.pct = -1;
      renderActive();
      var payload = {
        id: id, url: it.url, referer: it.referer || '', cookie: it.cookie || '',
        title: data.title || 'فيديو', mime: 'video/mp4', ext: it.ext || 'mp4'
      };
      waiting.startedAt = Date.now();
      waiting.watchdog = setTimeout(function () {
        var cur = state.downloads[id];
        if (cur && cur.state === 'running') {
          try { N.cancel(id); } catch (e) {}
          onAllFailed(id);
        }
      }, ATTEMPT_TIMEOUT_MS);
      try { N.download(JSON.stringify(payload)); } catch (e) { onAllFailed(id); }
      if (looksInstagram(url)) $('igHint').classList.add('hidden');
      return;
    }
    if (waiting && (!data.items || !data.items.length)) {
      onAllFailed(waiting.id);
      return;
    }
    // An answer with no qualities would open an empty picker: a dead end.
    if (!data.items || !data.items.length) {
      handOverToBrowser(url || ($('link').value || '').trim(), '');
      return;
    }
    state.result = data;
    state.picked = pickDefaultQuality((data.items || []).length);
    renderResult();
    if (looksInstagram(url)) $('igHint').classList.add('hidden');
  };

  function pickDefaultQuality(count) {
    if (!count) return 0;
    var q = state.settings.quality || 'high';
    if (q === 'low') return count - 1;
    if (q === 'mid') return Math.floor(count / 2);
    return 0;
  }

  function renderResult() {
    var d = state.result;
    $('rTitle').textContent = d.title || 'فيديو';
    $('rSite').textContent = (SITE_NAMES[d.site] || d.site || '') +
      (d.items.length > 1 ? ' • ' + ar(d.items.length) + ' جودات' : '');
    var img = $('rThumb');
    img.onerror = function () { img.removeAttribute('src'); img.style.display = 'none'; };
    if (d.thumb) { img.src = d.thumb; img.style.display = 'block'; }
    else { img.removeAttribute('src'); img.style.display = 'none'; }

    var wrap = $('rQuals');
    wrap.innerHTML = '';
    d.items.forEach(function (it, i) {
      var el = document.createElement('div');
      el.className = 'qual' + (i === state.picked ? ' sel' : '');
      var size = it.size ? ' <span class="size">' + human(it.size) + '</span>' : '';
      el.innerHTML = '<svg class="ic"><use href="#i-download"/></svg><span>' +
        (it.label || ('جودة ' + ar(i + 1))) + size + '</span>';
      el.onclick = function () {
        state.picked = i;
        Array.prototype.forEach.call(wrap.children, function (c, ci) {
          c.classList.toggle('sel', ci === i);
        });
      };
      wrap.appendChild(el);
    });

    var dl = document.createElement('button');
    dl.className = 'btn primary';
    dl.style.width = '100%';
    dl.style.marginTop = '12px';
    dl.innerHTML = '<svg class="ic"><use href="#i-download"/></svg><span>نزّل الآن</span>';
    dl.onclick = function () { startDownload(); };
    wrap.appendChild(dl);
    $('result').classList.remove('hidden');
    try {
      var card = $('result');
      if (card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (e) {}
  }

  /* ------------------------------ download ----------------------------- */

  function startDownload() {
    var d = state.result;
    if (!d || !d.items[state.picked]) return;
    var it = d.items[state.picked];
    var payload = {
      id: 'j' + Date.now(),
      url: it.url,
      referer: it.referer || '',
      cookie: it.cookie || '',
      title: d.title || 'فيديو',
      mime: it.ext === 'jpg' ? 'image/jpeg' : 'video/mp4',
      ext: it.ext || 'mp4'
    };
    try {
      N.download(JSON.stringify(payload));
      state.downloads[payload.id] = {
        id: payload.id, title: payload.title, pct: 0, bytes: 0, total: it.size || 0,
        speed: 0, state: 'running'
      };
      renderActive();
      toast('بدأ التنزيل… هتلاقيه في الاستوديو');
    } catch (e) {
      toast('مش قادر أبدأ التنزيل');
    }
  }

  /* Speed over the last five seconds, not the last chunk: a burst on one chunk
     used to make the time-left estimate jump around. */
  function averageSpeed(j) {
    var s = j.samples;
    if (!s || s.length < 2) return 0;
    var first = s[0];
    var last = s[s.length - 1];
    var secs = (last.t - first.t) / 1000;
    if (secs <= 0.3) return 0;
    return Math.max(0, Math.round((last.b - first.b) / secs));
  }

  function addSample(row, bytes) {
    var now = Date.now();
    if (!row.samples) row.samples = [];
    row.samples.push({ t: now, b: bytes });
    while (row.samples.length > 2 && now - row.samples[0].t > 5000) row.samples.shift();
  }

  function renderActive() {
    var ids = Object.keys(state.downloads).filter(function (k) {
      return state.downloads[k].state === 'running';
    });
    var wrap = $('active');
    wrap.innerHTML = '';
    if (!ids.length) { $('activeWrap').classList.add('hidden'); return; }
    $('activeWrap').classList.remove('hidden');
    ids.forEach(function (id) {
      var j = state.downloads[id];
      var el = document.createElement('div');
      el.className = 'item';
      var started = j.pct >= 0;
      var pct = started ? ar(j.pct) + '%' : 'بيبدأ…';
      var sizeTxt = j.total ? human(j.bytes) + ' / ' + human(j.total) : human(j.bytes);
      var avg = averageSpeed(j) || j.speed || 0;
      var speedTxt = avg > 0 ? human(avg) + '/ث' : '';
      var etaTxt = '';
      if (avg > 0 && j.total > 0 && j.bytes < j.total) {
        var secs = Math.round((j.total - j.bytes) / avg);
        if (secs >= 1) etaTxt = 'باقي ' + (secs < 60 ? secs + ' ث' : Math.round(secs / 60) + ' د');
      }
      var rightTxt = [speedTxt, etaTxt].filter(function (x) { return x; }).join(' · ');
      el.innerHTML =
        '<div class="itemhead"><span class="spin"></span><b>' + escapeHtml(j.title) + '</b>' +
        '<span class="muted nowrap">' + pct + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.max(0, Math.min(100, j.pct)) + '%"></i></div>' +
        ((sizeTxt || rightTxt) ? '<div class="meta"><span>' + sizeTxt + '</span><span>' + rightTxt + '</span></div>' : '') +
        '<div class="actions"><button class="btn mini ghost" data-cancel="' + id + '">' +
        '<svg class="ic"><use href="#i-close"/></svg><span>إلغاء</span></button></div>';
      wrap.appendChild(el);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-cancel]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cancel');
        var gone = state.downloads[id];
        clearWatchdog(id);
        if (gone && gone.mode === 'sniff') sniffPending = false;
        try { N.cancel(id); } catch (e) {}
        delete state.downloads[id];
        renderActive();
        rowFinished();
      };
    });
  }

  window.onDownload = function (json) {
    var j;
    try { j = JSON.parse(json); } catch (e) { return; }
    var known = !!state.downloads[j.id];
    if (!known && j.state === 'running') {
      // adopt the native job the sniffer just started; ignore anything else
      if (!sniffPending) return;
      sniffPending = false;
      for (var sk in state.downloads) {
        if (state.downloads[sk].mode === 'sniff') clearWatchdog(sk);
      }
    } else if (!known && j.state !== 'done') {
      return;
    }
    var cur = state.downloads[j.id] || { title: j.name || 'فيديو' };
    var wasRunning = cur.state === 'running';
    cur.pct = j.pct != null ? j.pct : cur.pct;
    cur.bytes = j.bytes || cur.bytes;
    cur.total = j.total || cur.total;
    cur.speed = j.speed || 0;
    if (j.state !== 'done' && j.state !== 'error' && j.bytes) addSample(cur, j.bytes);
    if (j.state === 'running' && j.total && tooBig(j.total)) {
      try { N.cancel(j.id); } catch (e) {}
      delete state.downloads[j.id];
      renderActive();
      toast('الفيديو أكبر من الحد اللي ظبطته (' + SIZE_LIMITS[maxBytes()] + ')');
      rowFinished();
      return;
    }
    cur.state = j.state || cur.state;
    state.downloads[j.id] = cur;

    if (j.state === 'done') {
      clearWatchdog(j.id);
      delete state.downloads[j.id];
      renderActive();
      var title = (j.name || cur.title || 'فيديو').replace(/\.[a-z0-9]{2,4}$/i, '');
      var entry = {
        id: j.id, title: title, uri: j.uri, mime: j.mime || 'video/mp4',
        name: j.name || '', bytes: j.total || cur.total || j.bytes || 0,
        link: cur.link || '', at: Date.now()
      };
      try { N.addHistory(JSON.stringify(entry)); } catch (e) {}
      state.history.unshift(entry);
      state.history = state.history.slice(0, 60);
      renderHistory();
      if (cur.link && j.mediaUrl) {
        cachePut(cur.link, { url: j.mediaUrl, referer: j.mediaReferer || '', name: j.name || title });
      }
      if (cur.link && looksInstagram(cur.link)) $('igHint').classList.add('hidden');
      if (batch.active) batch.done++;
      toast(batch.active ? 'تم ✓ — بينزّل اللي بعده' : 'تم الحفظ في الاستوديو ✓');
      showDoneCard(entry);
      rowFinished();
    } else if (j.state === 'error') {
      var link = cur.link || '';
      var err = String(j.error || '');
      if (wasRunning && (cur.tries || 1) <= 3) {
        onAttemptFailed(j.id, err.slice(0, 160));
        return;
      }
      delete state.downloads[j.id];
      renderActive();
      if (err.indexOf('instagram') >= 0) {
        $('igHint').classList.remove('hidden');
        toast('إنستجرام محتاج تسجيل دخول جوه التطبيق');
      } else if (err.indexOf('youtube') >= 0) {
        toast('يوتيوب مش مدعوم في النسخة دي');
      } else if (err.indexOf('tiktok_short_link_dead') >= 0) {
        toast('اللينك ده مش لينك فيديو — افتح الفيديو وانسخه من جواه');
      } else if (err.indexOf('x_') >= 0) {
        toast('إكس بيرفض التنزيل من السيرفر — بنجرّب من المتصفح، لو منفعش افتح الفيديو وجرّب تاني');
      } else if (j.cancelled) {
        toast('تم إلغاء التنزيل');
      } else {
        toast('مش قادر أنزّل اللينك ده — جرّب لينك الفيديو نفسه');
      }
      if (link && looksInstagram(link)) $('igHint').classList.remove('hidden');
      if (link) {
        var failedEntry = {
          id: j.id, title: siteTitle(link), uri: '', mime: 'video/mp4', name: '',
          bytes: 0, link: link, failed: true, at: Date.now()
        };
        try { N.addHistory(JSON.stringify(failedEntry)); } catch (e) {}
        state.history.unshift(failedEntry);
        renderHistory();
      }
      rowFinished();
    } else {
      renderActive();
    }
  };

  /* ------------------------------- history ----------------------------- */

  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function whenText(ts) {
    var d = new Date(ts || Date.now());
    var now = new Date();
    var h12 = d.getHours() % 12; if (h12 === 0) h12 = 12;
    var hm = ar(h12) + ':' + ar(('0' + d.getMinutes()).slice(-2)) + (d.getHours() < 12 ? ' ص' : ' م');
    if (d.toDateString() === now.toDateString()) return 'النهارده ' + hm;
    var y = new Date(now.getTime());
    y.setDate(now.getDate() - 1);
    if (d.toDateString() === y.toDateString()) return 'امبارح ' + hm;
    var months = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
    var txt = ar(d.getDate()) + ' ' + months[d.getMonth()];
    if (d.getFullYear() !== now.getFullYear()) txt += ' ' + ar(d.getFullYear());
    return txt + '، ' + hm;
  }

  function renderHistory() {
    var wrap = $('history');
    wrap.innerHTML = '';
    var all = state.history || [];
    var filter = state.filter || 'all';
    var list = all.filter(function (h) {
      if (filter === 'done') return !h.failed;
      if (filter === 'failed') return h.failed === true;
      return true;
    });
    $('histEmpty').classList.toggle('hidden', list.length > 0);
    var emptyTitle = $('histEmpty').querySelector('b');
    var emptyHint = $('histEmpty').querySelector('span');
    if (filter === 'failed') {
      emptyTitle.textContent = 'مفيش حاجة فشلت';
      emptyHint.textContent = 'كل اللي جرّبته نزل تمام';
    } else if (filter === 'done') {
      emptyTitle.textContent = 'لسه مفيش فيديو خلص';
      emptyHint.textContent = 'أول ما فيديو يخلص هتلاقيه هنا';
    } else {
      emptyTitle.textContent = 'لسه مفيش فيديوهات';
      emptyHint.textContent = 'الصق لينك فوق واضغط تحميل، أو ابعت اللينك من أي تطبيق هنا';
    }
    $('btnClearHistory').classList.toggle('hidden', list.length === 0);
    var failedCount = list.filter(function (h) { return h.failed; }).length;
    $('btnClearFailed').classList.toggle('hidden', failedCount === 0);
    $('btnOpenFolder').classList.toggle('hidden', list.length === 0 || failedCount === list.length);
    list.forEach(function (h) {
      var el = document.createElement('div');
      el.className = 'item';
      var failed = h.failed === true;
      el.innerHTML =
        '<div class="itemhead"><b>' + escapeHtml(h.title) + '</b></div>' +
        '<div class="sub">' + whenText(h.at) +
        (h.bytes ? ' · ' + human(h.bytes) : (failed ? ' · لسه ما نزّلش' : '')) + '</div>' +
        '<div class="actions">' +
        (failed
          ? '<button class="btn mini gold" data-retry="' + escapeHtml(h.link) + '"><svg class="ic"><use href="#i-bolt"/></svg><span>جرّب تاني</span></button>'
          : '<button class="btn mini gold" data-open="' + escapeHtml(h.uri) + '"><svg class="ic"><use href="#i-play"/></svg><span>فتح</span></button>') +
        (h.link ? '<button class="btn mini ghost" data-copy="' + escapeHtml(h.link) + '"><svg class="ic"><use href="#i-link"/></svg><span>اللينك</span></button>' : '') +
        (!failed ? '<button class="btn mini ghost" data-share="' + escapeHtml(h.uri) + '"><svg class="ic"><use href="#i-share"/></svg><span>مشاركة</span></button>' : '') +
        '<button class="btn mini ghost" data-del="' + escapeHtml(h.uri || h.id) + '"><svg class="ic"><use href="#i-trash"/></svg><span>حذف</span></button>' +
        '</div>';
      wrap.appendChild(el);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-open]'), function (b) {
      b.onclick = function () { try { N.openUri(b.getAttribute('data-open'), 'video/*'); } catch (e) {} };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-copy]'), function (b) {
      b.onclick = function () {
        try { N.copy(b.getAttribute('data-copy')); } catch (e) {}
      };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-share]'), function (b) {
      b.onclick = function () { try { N.shareUri(b.getAttribute('data-share'), 'video/*'); } catch (e) {} };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function () {
        var key = b.getAttribute('data-del');
        var gone = state.history.filter(function (h) { return (h.uri || h.id) === key; })[0];
        try { N.removeHistory(gone && gone.uri ? gone.uri : key); } catch (e) {}
        state.history = state.history.filter(function (h) { return (h.uri || h.id) !== key; });
        renderHistory();
        toast(gone && gone.failed ? 'اتشال من السجل' : 'اتشال من السجل (الملف لسه في الاستوديو)');
      };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-retry]'), function (b) {
      b.onclick = function () {
        var link = b.getAttribute('data-retry');
        var gone = state.history.filter(function (h) { return h.failed && h.link === link; })[0];
        if (gone) {
          try { N.removeHistory(gone.uri || gone.id); } catch (e) {}
          state.history = state.history.filter(function (h) { return h !== gone; });
          renderHistory();
        }
        startFast(link);
      };
    });
  }

  window.onHistory = function (json) {
    try { state.history = JSON.parse(json) || []; } catch (e) { state.history = []; }
    renderHistory();
  };

  /* ------------------------------- browser ----------------------------- */

  function waitingSniffRow(link) {
    for (var k in state.downloads) {
      var r = state.downloads[k];
      if (r.mode === 'sniff' && r.state === 'running') return r;
    }
    return null;
  }

  /** The hidden browser caught the media file; its download is already running natively. */
  window.onSniffed = function (url, page) {
    var row = waitingSniffRow();
    if (row) {
      delete state.downloads[row.id];
      renderActive();
      return;
    }
    showSniffCard(url, page);
  };

  /** The hidden browser could not catch anything: fall back to the server path, silently. */
  window.onSniffFailed = function (link) {
    sniffPending = false;
    var row = waitingSniffRow(link);
    if (row) {
      row.mode = 'server';
      row.deviceTried = false;
      row.tries = 1;
      startAttempt(row.id);
      return;
    }
    // The browser already handed this link to the server path: never start it twice.
    for (var k in state.downloads) {
      var r = state.downloads[k];
      if (r.state === 'running' && r.link === link) return;
    }
    startFast(link);
  };

  function showSniffCard(url, page) {
    var wrap = $('sniffList');
    $('sniffWrap').classList.remove('hidden');
    var el = document.createElement('div');
    el.className = 'item';
    el.innerHTML =
      '<div class="itemhead"><svg class="ic gold"><use href="#i-bolt"/></svg>' +
      '<b>لقينا الفيديو جوه الصفحة</b></div>' +
      '<div class="actions"><button class="btn mini gold" id="sniffDl">' +
      '<svg class="ic"><use href="#i-download"/></svg><span>نزّله</span></button></div>';
    wrap.innerHTML = '';
    wrap.appendChild(el);
    $('sniffDl').onclick = function () {
      var payload = {
        id: 'j' + Date.now(), url: url, referer: page || '',
        title: siteTitle(page || url), mime: 'video/mp4', ext: 'mp4'
      };
      try {
        N.download(JSON.stringify(payload));
        state.downloads[payload.id] = { id: payload.id, title: payload.title, pct: 0, bytes: 0, total: 0, speed: 0, state: 'running' };
        renderActive();
        toast('بدأ التنزيل…');
      } catch (e) { toast('مش قادر أبدأ التنزيل'); }
    };
  };

  window.onSharedLink = function (url) {
    $('link').value = url;
    toast('وصل لينك من تطبيق تاني، بننزّله…');
    startFast(url);
  };

  /* ------------------------------ settings ----------------------------- */

  function applyTheme() {
    var light = state.settings.theme === 'light';
    document.body.classList.toggle('light', light);
    document.body.classList.toggle('dark', !light);
    $('btnThemeDark').classList.toggle('on', !light);
    $('btnThemeLight').classList.toggle('on', light);
  }

  function setFilter(f) {
    state.filter = f;
    $('btnFilterAll').classList.toggle('on', f === 'all');
    $('btnFilterDone').classList.toggle('on', f === 'done');
    $('btnFilterFailed').classList.toggle('on', f === 'failed');
    renderHistory();
  }

  function updateSaveQueueButton() {
    var urls = extractUrls($('link').value);
    $('btnSaveQueue').classList.toggle('hidden', urls.length < 2);
  }

  function setQuality(q) {
    state.settings.quality = q;
    $('qualityHint').textContent = q === 'low' ? 'أقل جودة متاحة'
      : (q === 'mid' ? 'جودة متوسطة' : 'أعلى جودة متاحة');
    $('btnQHigh').classList.toggle('on', q === 'high');
    $('btnQMid').classList.toggle('on', q === 'mid');
    $('btnQLow').classList.toggle('on', q === 'low');
    try { N.setSettings(JSON.stringify(state.settings)); } catch (e) {}
  }

  var SIZE_LIMITS = { 0: 'بلا حد', 52428800: '50 م.ب', 104857600: '100 م.ب', 524288000: '500 م.ب' };

  function maxBytes() {
    var v = Number(state.settings.maxBytes) || 0;
    return v;
  }

  function tooBig(total) {
    var limit = maxBytes();
    return limit > 0 && total > limit;
  }

  function setMaxSize(bytes) {
    state.settings.maxBytes = Number(bytes) || 0;
    $('sizeHint').textContent = SIZE_LIMITS[state.settings.maxBytes] || 'بلا حد';
    ['btnSizeOff', 'btnSize50', 'btnSize100', 'btnSize500'].forEach(function (id, i) {
      var v = [0, 52428800, 104857600, 524288000][i];
      $(id).classList.toggle('on', maxBytes() === v);
    });
    try { N.setSettings(JSON.stringify(state.settings)); } catch (e) {}
  }

  function setParallel(n) {
    state.settings.parallel = n === 2 ? 2 : 1;
    $('parallelHint').textContent = state.settings.parallel === 2 ? 'اتنين مع بعض' : 'واحد ورا التاني';
    $('btnP1').classList.toggle('on', state.settings.parallel === 1);
    $('btnP2').classList.toggle('on', state.settings.parallel === 2);
    try { N.setSettings(JSON.stringify(state.settings)); } catch (e) {}
    pumpQueue();
  }

  function setTheme(theme) {
    state.settings.theme = theme;
    applyTheme();
    try { N.setSettings(JSON.stringify(state.settings)); } catch (e) {}
  }

  var FOLDER_LABEL = {
    movies_folder: 'الاستوديو ← أفلام ← فيديوهاتي',
    movies_root: 'الاستوديو ← أفلام',
    downloads: 'التنزيلات ← فيديوهاتي'
  };

  function applyFolder(key) {
    state.info.folderKey = key;
    try { N.setFolder(key); } catch (e) {}
    $('savePath').textContent = FOLDER_LABEL[key] || FOLDER_LABEL.movies_folder;
    $('btnFolderMain').classList.toggle('on', key === 'movies_folder');
    $('btnFolderRoot').classList.toggle('on', key === 'movies_root');
    $('btnFolderDown').classList.toggle('on', key === 'downloads');
  }

  /* Version check: reads one small text file from the project's public repo.
     No new permission, no external page, nothing leaves the phone. */
  var VERSION_URL = 'https://raw.githubusercontent.com/moffr77/vidsave/main/VERSION';

  function newerThan(current, latest) {
    var a = String(current || '').split('.').map(Number);
    var b = String(latest || '').split('.').map(Number);
    for (var i = 0; i < Math.max(a.length, b.length); i++) {
      var x = a[i] || 0, y = b[i] || 0;
      if (y > x) return true;
      if (y < x) return false;
    }
    return false;
  }

  function checkUpdate() {
    var line = $('updateLine');
    var here = (state.info && state.info.version) || '';
    if (!line) return;
    try {
      fetch(VERSION_URL, { cache: 'no-store' }).then(function (r) {
        return r.text();
      }).then(function (txt) {
        var latest = String(txt || '').trim().split('\n')[0].trim();
        if (!latest || !/^[0-9.]+$/.test(latest)) { line.textContent = 'نسخة ' + ar(here); return; }
        line.textContent = newerThan(here, latest)
          ? 'فيه نسخة أحدث: ' + latest + ' — نزّلها من نفس اللينك اللي جبت منه التطبيق'
          : 'أحدث نسخة — ' + ar(latest);
      }).catch(function () {
        line.textContent = 'نسخة ' + ar(here);
      });
    } catch (e) {
      line.textContent = 'نسخة ' + ar(here);
    }
  }

  function renderAbout() {
    var i = state.info || {};
    $('about').innerHTML =
      '<b>فيديوهاتي</b> · نسخة ' + ar(i.version || '1.0') + '<br>' +
      'بينزّل الفيديو على الاستوديو بأعلى جودة، من غير ما تسجّل دخول.' +
      (i.folder ? '<br>مجلد الحفظ: ' + escapeHtml(i.folder) : '');
  }

  /* -------------------------------- init ------------------------------- */

  function bind() {
    $('btnGo').onclick = function () { startFast(); };
    $('btnClipGo').onclick = function () {
      var url = clipLink;
      hideClipCard();
      if (!url) return;
      markClipSeen(url);
      $('link').value = url;
      startFast(url);
    };
    $('btnClipNo').onclick = function () {
      if (clipLink) markClipSeen(clipLink);
      hideClipCard();
    };
    $('btnOther').onclick = function () { go(); };
    $('link').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); startFast(); }
    });
    $('btnPaste').onclick = function () {
      var done = false;
      try {
        if (N.getClipboard) {
          var txt = N.getClipboard();
          if (txt) { $('link').value = txt.trim(); done = true; toast('اتلصق ✓'); }
        }
      } catch (e) {}
      if (!done && navigator.clipboard && navigator.clipboard.readText) {
        navigator.clipboard.readText().then(function (t) {
          $('link').value = (t || '').trim();
          toast('اتلصق ✓');
        }).catch(function () { toast('افتح اللينك وانسخه، بعدها اضغط لصق'); });
      } else if (!done) {
        toast('افتح اللينك وانسخه، بعدها اضغط لصق');
      }
    };
    $('btnClear').onclick = function () {
      $('link').value = '';
      $('result').classList.add('hidden');
      $('igHint').classList.add('hidden');
      $('link').focus();
    };
    $('btnOpenIg').onclick = function () {
      try { N.openBrowser('https://www.instagram.com/'); } catch (e) {}
    };
    $('btnSettings').onclick = function () {
      var t = $('toast');
      if (t) t.classList.add('hidden');
      $('settingsSheet').classList.remove('hidden');
    };
    $('settingsSheet').onclick = function (e) {
      if (e.target === $('settingsSheet')) $('settingsSheet').classList.add('hidden');
    };
    $('btnCloseSettings').onclick = function () { $('settingsSheet').classList.add('hidden'); };
    $('btnFilterAll').onclick = function () { setFilter('all'); };
    $('btnFilterDone').onclick = function () { setFilter('done'); };
    $('btnFilterFailed').onclick = function () { setFilter('failed'); };
    $('btnRunQueue').onclick = function () {
      var list = savedQueue();
      if (!list.length) return;
      writeSavedQueue([]);
      startFast(list.join('\n'));
    };
    $('btnDropQueue').onclick = function () {
      writeSavedQueue([]);
      toast('اتمسحت القايمة');
    };
    $('btnSaveQueue').onclick = function () {
      var urls = extractUrls($('link').value);
      if (!urls.length) { toast('الصق اللينكات الأول'); return; }
      urls.forEach(rememberForLater);
      toast('استنّت ' + urls.length + ' لينكات');
      updateSaveQueueButton();
    };
    $('btnDoneOpen').onclick = function () {
      if (lastDone && lastDone.uri) { try { N.openUri(lastDone.uri, 'video/*'); } catch (e) {} }
    };
    $('btnDoneShare').onclick = function () {
      if (lastDone && lastDone.uri) { try { N.shareUri(lastDone.uri, 'video/*'); } catch (e) {} }
    };
    $('btnDoneClose').onclick = hideDoneCard;
    $('link').addEventListener('input', updateSaveQueueButton);
    $('btnQHigh').onclick = function () { setQuality('high'); };
    $('btnQMid').onclick = function () { setQuality('mid'); };
    $('btnQLow').onclick = function () { setQuality('low'); };
    $('btnSizeOff').onclick = function () { setMaxSize(0); };
    $('btnSize50').onclick = function () { setMaxSize(52428800); };
    $('btnSize100').onclick = function () { setMaxSize(104857600); };
    $('btnSize500').onclick = function () { setMaxSize(524288000); };
    $('btnP1').onclick = function () { setParallel(1); };
    $('btnP2').onclick = function () { setParallel(2); };
    $('btnFolderMain').onclick = function () { applyFolder('movies_folder'); };
    $('btnFolderRoot').onclick = function () { applyFolder('movies_root'); };
    $('btnFolderDown').onclick = function () { applyFolder('downloads'); };
    $('btnThemeDark').onclick = function () { setTheme('dark'); };
    $('btnThemeLight').onclick = function () { setTheme('light'); };
    $('btnOpenFolder').onclick = function () {
      try { N.openFolder(); } catch (e) {}
    };
    $('btnClearFailed').onclick = function () {
      var keep = state.history.filter(function (h) { return !h.failed; });
      var dropped = state.history.filter(function (h) { return h.failed; });
      state.history = keep;
      dropped.forEach(function (h) {
        try { N.removeHistory(h.uri || h.id); } catch (e) {}
      });
      renderHistory();
      toast('اتمسح اللي فشل');
    };
    $('btnClearHistory').onclick = function () {
      try { N.clearHistory(); } catch (e) {}
      state.history = [];
      renderHistory();
      toast('اتمسح السجل');
    };
  }

  function boot() {
    bind();
    // Nothing that touches the network runs before the first paint.
    setTimeout(warmWorker, 400);
    setTimeout(checkUpdate, 600);
    try { state.settings = JSON.parse(N.getSettings ? N.getSettings() : '{"theme":"dark"}'); } catch (e) {}
    applyTheme();
    try { state.info = JSON.parse(N.appInfo ? N.appInfo() : '{}'); } catch (e) { state.info = {}; }
    renderAbout();
    try { state.history = JSON.parse(N.history ? N.history() : '[]') || []; } catch (e) { state.history = []; }
    renderHistory();
    applyFolder(state.info.folderKey || 'movies_folder');
    renderQueueCard();
    setQuality(state.settings.quality || 'high');
    setMaxSize(state.settings.maxBytes || 0);
    setParallel(state.settings.parallel === 2 ? 2 : 1);
  }

  /* The shell must never go dead: if anything in boot throws, keep the button alive. */
  function safeBoot() {
    try {
      boot();
    } catch (e) {
      try {
        var b = document.getElementById('btnGo');
        if (b) b.onclick = function () { try { startFast(); } catch (_) {} };
        var l = document.getElementById('link');
        if (l) {
          l.addEventListener('keydown', function (ev) {
            if (ev.key === 'Enter') { ev.preventDefault(); try { startFast(); } catch (_) {} }
          });
        }
        var o = document.getElementById('btnOther');
        if (o) o.onclick = function () { try { go(); } catch (_) {} };
      } catch (_) {}
    }
  }

  /* Whatever happens in the page, the shell stays alive and says something. */
  window.onerror = function () {
    try {
      var b = document.getElementById('btnGo');
      if (b) { b.disabled = false; var sp = b.querySelector('span'); if (sp) sp.textContent = 'تحميل'; }
      toast('حصلت مشكلة صغيرة — جرّب تاني');
    } catch (e) {}
    return true;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', safeBoot);
  } else {
    safeBoot();
  }
})();
