// ==UserScript==
// @name         NGA 帖子排序 + 已看过标记
// @namespace    https://github.com/LevelPause/web-plugins
// @version      1.0.0
// @description  为 NGA 论坛帖子列表增加排序（按发布时间 / 按最后回复 / 原样顺序，默认原样），并给看过的帖子加「已看过」标记。
// @author       LevelPause
// @homepageURL  https://github.com/LevelPause/web-plugins
// @supportURL   https://github.com/LevelPause/web-plugins/issues
// @match        https://bbs.nga.cn/*
// @match        https://ngabbs.com/*
// @match        https://nga.178.com/*
// @match        http://bbs.nga.cn/*
// @match        http://ngabbs.com/*
// @match        http://nga.178.com/*
// @noframes
// @run-at       document-end
// @grant        GM_getValue
// @grant        GM_setValue
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  if (window.__NGA_SORT_VIEWED_INIT__) return;
  window.__NGA_SORT_VIEWED_INIT__ = true;

  var SORT_KEY = 'sortMode';      // 'default' | 'post' | 'reply'
  var VIEWED_KEY = 'viewedTids';  // 已看过的 tid 数组
  var VIEWED_MAX = 3000;          // 只保留最近 3000 条

  /* ============================================================
   * 1. 存储（GM 存储，跨 NGA 域名共享）
   * ============================================================ */
  function loadViewed() {
    try {
      var arr = GM_getValue(VIEWED_KEY, []);
      return new Set(Array.isArray(arr) ? arr.map(String) : []);
    } catch (e) { return new Set(); }
  }
  function saveViewed(set) {
    try {
      var arr = Array.from(set).map(Number).filter(function (n) { return n > 0; });
      if (arr.length > VIEWED_MAX) arr = arr.slice(-VIEWED_MAX);
      GM_setValue(VIEWED_KEY, arr);
    } catch (e) {}
  }
  function loadSortMode() {
    try {
      var m = GM_getValue(SORT_KEY, 'default');
      return (m === 'post' || m === 'reply') ? m : 'default';
    } catch (e) { return 'default'; }
  }

  var viewed = loadViewed();
  var sortMode = loadSortMode();

  /* ============================================================
   * 2. 工具：时间解析（返回毫秒时间戳，解析失败返回 0）
   * ============================================================ */
  function parseNgaTime(s) {
    s = (s == null ? '' : String(s)).trim();
    if (!s) return 0;

    // 相对时间：如 "5 分钟前" / "3 小时前" / "1 天前"
    var rel = s.match(/^(\d+)\s*(秒|分钟|小时|天)前$/);
    if (rel) {
      var n = parseInt(rel[1], 10);
      var ms = n * ({ '秒': 1e3, '分钟': 6e4, '小时': 36e5, '天': 864e5 }[rel[2]]);
      return Date.now() - ms;
    }
    if (s === '刚刚' || s === '今天') return Date.now();
    if (s === '昨天') return Date.now() - 864e5;

    // 绝对时间：YYYY-MM-DD HH:MM[:SS] / YY-MM-DD HH:MM / MM-DD HH:MM
    var abs = s.match(/^(?:(\d{2,4})[-/])?(\d{1,2})[-/](\d{1,2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (abs) {
      var y = abs[1] ? parseInt(abs[1], 10) : new Date().getFullYear();
      if (y < 100) y += 2000;
      var mo = parseInt(abs[2], 10) - 1;
      var d = parseInt(abs[3], 10);
      var h = parseInt(abs[4], 10);
      var mi = parseInt(abs[5], 10);
      var se = abs[6] ? parseInt(abs[6], 10) : 0;
      return new Date(y, mo, d, h, mi, se).getTime();
    }
    return 0;
  }

  function extractTid(href) {
    var m = (href || '').match(/(?:tid|stid)=(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  /* ============================================================
   * 3. 列表页：行读取
   * ============================================================ */
  function getAllRows() {
    return Array.prototype.slice.call(document.querySelectorAll('#topicrows tbody > tr.topicrow'));
  }

  function getRowTid(row) {
    var a = row.querySelector('td.c2 a.topic');
    return a ? extractTid(a.getAttribute('href')) : 0;
  }

  function getPostTime(row) {
    var el = row.querySelector('td.c3 span.postdate');
    if (!el) return 0;
    return parseNgaTime(el.getAttribute('title') || el.textContent);
  }

  function getReplyTime(row) {
    var el = row.querySelector('td.c4 a.replydate');
    if (!el) return 0;
    return parseNgaTime(el.getAttribute('title') || el.textContent);
  }

  /* ============================================================
   * 4. 排序
   * ============================================================ */
  function assignIndexes() {
    getAllRows().forEach(function (r, i) { r.__ngaIdx = i; });
  }

  function sortAll(mode) {
    document.querySelectorAll('#topicrows tbody').forEach(function (tbody) {
      var rows = Array.prototype.filter.call(tbody.children, function (el) {
        return el.tagName === 'TR' && el.classList.contains('topicrow');
      });
      if (!rows.length) return;

      if (mode === 'post') {
        rows.sort(function (a, b) { return getPostTime(b) - getPostTime(a); });
      } else if (mode === 'reply') {
        rows.sort(function (a, b) { return getReplyTime(b) - getReplyTime(a); });
      } else {
        rows.sort(function (a, b) { return (a.__ngaIdx || 0) - (b.__ngaIdx || 0); });
      }
      rows.forEach(function (r) { tbody.appendChild(r); });
    });
  }

  function applySortMode(mode) {
    sortMode = mode;
    try { GM_setValue(SORT_KEY, mode); } catch (e) {}
    sortAll(mode);
    updateBarState();
  }

  /* ============================================================
   * 5. 已看过标记
   * ============================================================ */
  function addViewed(tid) {
    if (!tid) return;
    tid = String(tid);
    if (!viewed.has(tid)) {
      viewed.add(tid);
      saveViewed(viewed);
    }
  }

  function markRowViewed(row) {
    if (row.__ngaMarked) return;
    row.__ngaMarked = true;
    var titleLink = row.querySelector('td.c2 a.topic');
    if (!titleLink) return;
    var badge = document.createElement('span');
    badge.className = 'nga-viewed-badge';
    badge.textContent = '已看过';
    titleLink.insertAdjacentElement('afterend', badge);
    titleLink.classList.add('nga-viewed-title');
  }

  function applyViewedMarks() {
    getAllRows().forEach(function (row) {
      if (row.__ngaMarked) return;
      var tid = getRowTid(row);
      if (tid && viewed.has(String(tid))) markRowViewed(row);
    });
  }

  function recordTidFromUrl() {
    var m = location.search.match(/(?:^|[?&])tid=(\d+)/);
    if (m) addViewed(parseInt(m[1], 10));
  }

  /* ============================================================
   * 6. 排序工具栏
   * ============================================================ */
  var MODES = [
    { key: 'default', label: '原样顺序' },
    { key: 'post', label: '按发布时间' },
    { key: 'reply', label: '按最后回复' }
  ];

  function buildBar() {
    var bar = document.createElement('div');
    bar.className = 'nga-sort-bar';

    var label = document.createElement('span');
    label.className = 'nga-sort-label';
    label.textContent = '排序：';
    bar.appendChild(label);

    MODES.forEach(function (m) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = m.label;
      btn.setAttribute('data-mode', m.key);
      if (m.key === sortMode) btn.classList.add('nga-active');
      btn.addEventListener('click', function () { applySortMode(m.key); });
      bar.appendChild(btn);
    });

    var clear = document.createElement('a');
    clear.className = 'nga-clear';
    clear.href = 'javascript:void(0)';
    clear.textContent = '清空已看记录';
    clear.addEventListener('click', function () {
      viewed = new Set();
      saveViewed(viewed);
      document.querySelectorAll('.nga-viewed-badge').forEach(function (b) { b.remove(); });
      document.querySelectorAll('.nga-viewed-title').forEach(function (a) { a.classList.remove('nga-viewed-title'); });
      getAllRows().forEach(function (r) { r.__ngaMarked = false; });
    });
    bar.appendChild(clear);

    return bar;
  }

  function updateBarState() {
    document.querySelectorAll('.nga-sort-bar button[data-mode]').forEach(function (btn) {
      btn.classList.toggle('nga-active', btn.getAttribute('data-mode') === sortMode);
    });
  }

  function mountBar() {
    if (document.querySelector('.nga-sort-bar')) return;
    var table = document.querySelector('#topicrows');
    if (!table) return;
    var bar = buildBar();
    table.parentNode.insertBefore(bar, table);
  }

  /* ============================================================
   * 7. CSS
   * ============================================================ */
  function injectStyle() {
    var style = document.createElement('style');
    style.textContent = [
      '.nga-sort-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 6px;',
      '  margin: 8px 0; padding: 6px 8px; font-size: 12px; color: #666; }',
      '.nga-sort-bar button { font-size: 12px; padding: 3px 10px; cursor: pointer;',
      '  border: 1px solid #c0c4c8; border-radius: 3px; background: #f5f6f7; color: #333; }',
      '.nga-sort-bar button:hover { background: #eef0f2; }',
      '.nga-sort-bar button.nga-active { background: #2f6db3; border-color: #2f6db3; color: #fff; }',
      '.nga-sort-bar .nga-clear { margin-left: auto; color: #999; text-decoration: none; cursor: pointer; }',
      '.nga-sort-bar .nga-clear:hover { color: #c33; }',
      '.nga-viewed-badge { display: inline-block; margin-left: 6px; padding: 1px 5px;',
      '  font-size: 11px; line-height: 1.4; color: #fff; background: #a9b7c6;',
      '  border-radius: 3px; vertical-align: 1px; }',
      'a.topic.nga-viewed-title { opacity: .55; }',
      'a.topic.nga-viewed-title:hover { opacity: 1; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================================================
   * 8. 初始化与异步行处理
   * ============================================================ */
  function processList() {
    assignIndexes();
    applyViewedMarks();
    if (sortMode !== 'default') sortAll(sortMode);
  }

  var reprocessTimer = null;
  function scheduleProcessList() {
    if (reprocessTimer) return;
    reprocessTimer = setTimeout(function () { reprocessTimer = null; processList(); }, 200);
  }

  function isListPage() {
    return location.pathname.indexOf('thread.php') !== -1;
  }
  function isTopicPage() {
    return location.pathname.indexOf('read.php') !== -1;
  }

  function init() {
    if (isTopicPage()) {
      recordTidFromUrl();
      return;
    }
    if (!isListPage()) return;
    injectStyle();
    mountBar();
    processList();

    // 点击主题时即时记录已看（即使新标签页打开/被拦截也能标记）
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('td.c2 a.topic') : null;
      if (!a) return;
      var tid = extractTid(a.getAttribute('href'));
      if (!tid) return;
      addViewed(tid);
      var row = a.closest('tr.topicrow');
      if (row) markRowViewed(row);
    }, true);

    // NGA 上拉翻页会异步追加新的 #topicrows，观察并重新处理
    var mo = new MutationObserver(function (mutations) {
      for (var i = 0; i < mutations.length; i++) {
        var added = mutations[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var node = added[j];
          if (node.nodeType !== 1) continue;
          if (node.matches && node.matches('.topicrow, #topicrows') ||
              (node.querySelector && node.querySelector('.topicrow, #topicrows'))) {
            scheduleProcessList();
            return;
          }
        }
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
