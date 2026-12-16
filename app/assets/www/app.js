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

  function ar(value) {
    var map = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
    return String(value).replace(/[0-9]/g, function (d) { return map[+d]; });
  }

  function human(bytes) {
    var b = Number(bytes) || 0;
    if (b <= 0) return '';
    if (b < 1024) return ar(b) + ' بايت';
    if (b < 1024 * 1024) return ar((b / 1024).toFixed(0)) + ' ك.ب';
    if (b < 1024 * 1024 * 1024) return ar((b / 1048576).toFixed(1)).replace('.', '٫') + ' م.ب';
    return ar((b / 1073741824).toFixed(2)).replace('.', '٫') + ' ج.ب';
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
    b.querySelector('span').textContent = on ? 'بيحلل…' : 'تحميل';
  }

  function looksInstagram(url) {
    return /instagram\.com\//i.test(url || '');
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

  function cachePut(link, o) {
    try {
      o.ts = Date.now();
      localStorage.setItem('vc:' + link, JSON.stringify(o));
    } catch (e) {}
  }

  function warmWorker() {
    try {
      fetch(WORKER + '/ping', { cache: 'no-store' }).catch(function () {});
    } catch (e) {}
  }

  /** One tap: start streaming right away, no preview step. */
  function startFast(urlOverride) {
    var url = (urlOverride || $('link').value || '').trim();
    if (!url) { toast('الصق لينك الأول'); return; }
    $('link').value = url;
    $('result').classList.add('hidden');
    if (looksInstagram(url)) $('igHint').classList.remove('hidden');

    var id = 'j' + Date.now();
    var hit = cacheGet(url);
    var payload;
    if (hit) {
      payload = {
        id: id,
        url: WORKER + '/proxy?u=' + encodeURIComponent(hit.url) +
             '&r=' + encodeURIComponent(hit.referer || '') +
             '&k=' + encodeURIComponent(hit.cookie || ''),
        referer: hit.referer || '', cookie: hit.cookie || '',
        title: hit.name || 'فيديو', mime: 'video/mp4', ext: 'mp4'
      };
    } else {
      payload = {
        id: id, url: WORKER + '/go?url=' + encodeURIComponent(url),
        referer: '', cookie: '', title: 'بنجهّز الفيديو…', mime: 'video/mp4', ext: 'mp4'
      };
    }
    state.downloads[id] = {
      id: id, title: payload.title, pct: -1, bytes: 0, total: 0, speed: 0, state: 'running', link: url
    };
    renderActive();
    try { N.download(JSON.stringify(payload)); } catch (e) {
      delete state.downloads[id]; renderActive(); toast('مش قادر أبدأ التنزيل'); return;
    }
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
    try { N.resolve(url); } catch (e) { setBusy(false); toast('حصل خطأ، جرب تاني'); }
  }

  window.onResolved = function (json, url) {
    setBusy(false);
    var data;
    try { data = JSON.parse(json); } catch (e) { toast('رد غير مفهوم من المحلل'); return; }
    if (!data.ok) {
      var err = data.error || '';
      if (err.indexOf('instagram') >= 0) {
        $('igHint').classList.remove('hidden');
        toast('إنستجرام محتاج تسجيل دخول جوه التطبيق');
      } else if (err.indexOf('youtube') >= 0) {
        $('igHint').classList.add('hidden');
        toast('يوتيوب مش مدعوم في النسخة دي');
      } else if (err.indexOf('tiktok_short_link_dead') >= 0) {
        $('igHint').classList.add('hidden');
        toast('اللينك ده مش لينك فيديو — افتح الفيديو وانسخ اللينك الكامل');
      } else {
        $('igHint').classList.add('hidden');
        toast('مش قادر ألاقي الفيديو، جرب لينك تاني');
      }
      return;
    }
    state.result = data;
    state.picked = 0;
    renderResult();
    if (looksInstagram(url)) $('igHint').classList.add('hidden');
  };

  function renderResult() {
    var d = state.result;
    $('rTitle').textContent = d.title || 'فيديو';
    $('rSite').textContent = (SITE_NAMES[d.site] || d.site || '') +
      (d.items.length > 1 ? ' • ' + ar(d.items.length) + ' جودات' : '');
    var img = $('rThumb');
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
      var pct = j.pct >= 0 ? ar(j.pct) + '٪' : '…';
      var sizeTxt = j.total ? human(j.bytes) + ' / ' + human(j.total) : human(j.bytes);
      var speedTxt = j.speed ? human(j.speed) + '/ث' : '';
      el.innerHTML =
        '<div class="itemhead"><span class="spin"></span><b>' + escapeHtml(j.title) + '</b>' +
        '<span class="muted">' + pct + '</span></div>' +
        '<div class="bar"><i style="width:' + Math.max(0, Math.min(100, j.pct)) + '%"></i></div>' +
        '<div class="meta"><span>' + sizeTxt + '</span><span>' + speedTxt + '</span></div>' +
        '<div class="actions"><button class="btn mini ghost" data-cancel="' + id + '">' +
        '<svg class="ic"><use href="#i-close"/></svg><span>إلغاء</span></button></div>';
      wrap.appendChild(el);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-cancel]'), function (b) {
      b.onclick = function () {
        var id = b.getAttribute('data-cancel');
        try { N.cancel(id); } catch (e) {}
        delete state.downloads[id];
        renderActive();
      };
    });
  }

  window.onDownload = function (json) {
    var j;
    try { j = JSON.parse(json); } catch (e) { return; }
    var cur = state.downloads[j.id] || { title: j.name || 'فيديو' };
    cur.pct = j.pct != null ? j.pct : cur.pct;
    cur.bytes = j.bytes || cur.bytes;
    cur.total = j.total || cur.total;
    cur.speed = j.speed || 0;
    cur.state = j.state || cur.state;
    state.downloads[j.id] = cur;

    if (j.state === 'done') {
      delete state.downloads[j.id];
      renderActive();
      var title = (j.name || cur.title || 'فيديو').replace(/\.[a-z0-9]{2,4}$/i, '');
      var entry = {
        id: j.id, title: title, uri: j.uri, mime: j.mime || 'video/mp4',
        name: j.name || '', at: Date.now()
      };
      try { N.addHistory(JSON.stringify(entry)); } catch (e) {}
      state.history.unshift(entry);
      renderHistory();
      if (cur.link && j.mediaUrl) {
        cachePut(cur.link, { url: j.mediaUrl, referer: j.mediaReferer || '', name: j.name || title });
      }
      if (cur.link && looksInstagram(cur.link)) $('igHint').classList.add('hidden');
      toast('تم الحفظ في الاستوديو ✓');
    } else if (j.state === 'error') {
      var link = cur.link || '';
      delete state.downloads[j.id];
      renderActive();
      var err = String(j.error || '');
      if (err.indexOf('instagram') >= 0) {
        $('igHint').classList.remove('hidden');
        toast('إنستجرام محتاج تسجيل دخول جوه التطبيق');
      } else if (err.indexOf('youtube') >= 0) {
        toast('يوتيوب مش مدعوم في النسخة دي');
      } else if (err.indexOf('tiktok_short_link_dead') >= 0) {
        toast('اللينك ده مش لينك فيديو — افتح الفيديو وانسخ اللينك الكامل');
      } else if (j.cancelled) {
        toast('تم إلغاء التنزيل');
      } else {
        toast('التنزيل فشل، جرب تاني');
      }
      if (link && looksInstagram(link)) $('igHint').classList.remove('hidden');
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

  function renderHistory() {
    var wrap = $('history');
    wrap.innerHTML = '';
    var list = state.history || [];
    $('histEmpty').classList.toggle('hidden', list.length > 0);
    list.forEach(function (h) {
      var el = document.createElement('div');
      el.className = 'item';
      var when = new Date(h.at || Date.now());
      var dateTxt = ar(when.getDate()) + '/' + ar(when.getMonth() + 1) + ' ' +
        ar(when.getHours()) + ':' + ar(('0' + when.getMinutes()).slice(-2));
      el.innerHTML =
        '<div class="itemhead"><svg class="ic gold"><use href="#i-play"/></svg><b>' +
        escapeHtml(h.title) + '</b><span class="muted">' + dateTxt + '</span></div>' +
        '<div class="actions">' +
        '<button class="btn mini gold" data-open="' + escapeHtml(h.uri) + '"><svg class="ic"><use href="#i-play"/></svg><span>فتح</span></button>' +
        '<button class="btn mini ghost" data-share="' + escapeHtml(h.uri) + '"><svg class="ic"><use href="#i-share"/></svg><span>مشاركة</span></button>' +
        '<button class="btn mini ghost" data-del="' + escapeHtml(h.uri) + '"><svg class="ic"><use href="#i-trash"/></svg><span>حذف</span></button>' +
        '</div>';
      wrap.appendChild(el);
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-open]'), function (b) {
      b.onclick = function () { try { N.openUri(b.getAttribute('data-open'), 'video/*'); } catch (e) {} };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-share]'), function (b) {
      b.onclick = function () { try { N.shareUri(b.getAttribute('data-share'), 'video/*'); } catch (e) {} };
    });
    Array.prototype.forEach.call(wrap.querySelectorAll('[data-del]'), function (b) {
      b.onclick = function () {
        var uri = b.getAttribute('data-del');
        try { N.removeHistory(uri); } catch (e) {}
        state.history = state.history.filter(function (h) { return h.uri !== uri; });
        renderHistory();
        toast('اتشال من السجل (الملف لسه في الاستوديو)');
      };
    });
  }

  window.onHistory = function (json) {
    try { state.history = JSON.parse(json) || []; } catch (e) { state.history = []; }
    renderHistory();
  };

  /* ------------------------------- browser ----------------------------- */

  window.onSniffed = function (url, page) {
    var wrap = $('sniffList');
    $('sniffWrap').classList.remove('hidden');
    var el = document.createElement('div');
    el.className = 'item';
    el.innerHTML =
      '<div class="itemhead"><svg class="ic gold"><use href="#i-bolt"/></svg>' +
      '<b>لقينا فيديو في المتصفح</b></div>' +
      '<p class="muted" style="direction:ltr;text-align:left;overflow:hidden;text-overflow:ellipsis">' +
      escapeHtml(String(url).slice(0, 70)) + '…</p>' +
      '<div class="actions"><button class="btn mini gold" id="sniffDl">' +
      '<svg class="ic"><use href="#i-download"/></svg><span>نزّله</span></button></div>';
    wrap.innerHTML = '';
    wrap.appendChild(el);
    $('sniffDl').onclick = function () {
      var payload = {
        id: 'j' + Date.now(), url: url, referer: page || '',
        title: 'فيديو من المتصفح ' + new Date().toLocaleTimeString('ar-EG'),
        mime: 'video/mp4', ext: 'mp4'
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
    $('themeLabel').textContent = light ? 'فاتح' : 'غامق';
  }

  function renderAbout() {
    var i = state.info || {};
    $('about').innerHTML =
      '<b>فيديوهاتي</b> — نسخة ' + ar(i.version || '1.0') + '<br>' +
      'بتنزّل الفيديو مباشرة على الاستوديو بجودة عالية.<br>' +
      'المصادر: تيك توك، إكس، فيسبوك، ولينكات مباشرة.<br>' +
      'إنستجرام: بيفتح في متصفح التطبيق، سجّل دخولك مرة واحدة وبعدها ينزل عادي.<br>' +
      'يوتيوب: مش مدعوم في النسخة دي.' +
      (i.folder ? '<br>مجلد الحفظ: ' + escapeHtml(i.folder) : '');
  }

  /* -------------------------------- init ------------------------------- */

  function bind() {
    $('btnGo').onclick = function () { startFast(); };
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
    $('btnSettings').onclick = function () { $('settingsSheet').classList.remove('hidden'); };
    $('btnCloseSettings').onclick = function () { $('settingsSheet').classList.add('hidden'); };
    $('btnTheme').onclick = function () {
      state.settings.theme = state.settings.theme === 'light' ? 'dark' : 'light';
      applyTheme();
      try { N.setSettings(JSON.stringify(state.settings)); } catch (e) {}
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
    warmWorker();
    try { state.settings = JSON.parse(N.getSettings ? N.getSettings() : '{"theme":"dark"}'); } catch (e) {}
    applyTheme();
    try { state.info = JSON.parse(N.appInfo ? N.appInfo() : '{}'); } catch (e) { state.info = {}; }
    renderAbout();
    try { state.history = JSON.parse(N.history ? N.history() : '[]') || []; } catch (e) { state.history = []; }
    renderHistory();
    if (state.info.folder) {
      $('savePath').textContent = 'الاستوديو ← أفلام ← ' + state.info.folder;
    }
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

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', safeBoot);
  } else {
    safeBoot();
  }
})();
