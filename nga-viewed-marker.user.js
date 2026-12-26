// ==UserScript==
// @name         NGA 已看过标记
// @namespace    https://github.com/LevelPause/web-plugins
// @version      2.1.0
// @description  在 NGA 论坛帖子列表，为浏览过的帖子标题后加「已看过」标记并淡化标题。
// @author       LevelPause
// @homepageURL  https://github.com/LevelPause/web-plugins
// @supportURL   https://github.com/LevelPause/web-plugins/issues
// @include      /^https?:\/\/bbs\.nga\.cn\//
// @include      /^https?:\/\/ngabbs\.com\//
// @include      /^https?:\/\/nga\.178\.com\//
// @noframes
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  console.log('[NGA-Viewed] 脚本已运行 ' + location.href);

  var VIEWED_KEY = 'ngaViewedTids'; // 已看过的 tid 数组
  var VIEWED_MAX = 3000;            // 只保留最近 3000 条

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

  var viewed = loadViewed();

  /* ============================================================
   * 2. 行 / tid 读取（带兜底选择器）
   * ============================================================ */
  function extractTid(href) {
    var m = (href || '').match(/(?:tid|stid)=(\d+)/);
    return m ? parseInt(m[1], 10) : 0;
  }

  function getTitleLink(row) {
    return row.querySelector('a.topic, a[href*="tid="], a[href*="stid="]');
  }

  var tidMap = new WeakMap();

  // 用官方数据 commonui.topicArg.data 建立 row -> tid 映射（[1]=标题元素, [8]=tid/stid）
  function buildTidMap() {
    var arg = (window.commonui && window.commonui.topicArg && window.commonui.topicArg.data) || null;
    if (!arg) return 0;
    var n = 0;
    Object.keys(arg).forEach(function (k) {
      var item = arg[k];
      if (!item || !Array.isArray(item)) return;
      var title = item[1];
      var tid = item[8];
      var row = title && title.closest ? title.closest('tr') : null;
      if (row && tid != null && String(tid) !== '') {
        tidMap.set(row, String(tid));
        n++;
      }
    });
    return n;
  }

  function getRowTid(row) {
    var t = tidMap.get(row);
    if (t) return parseInt(t, 10);
    var a = getTitleLink(row);
    return a ? extractTid(a.getAttribute('href')) : 0;
  }

  function findTopicRows() {
    return Array.prototype.slice.call(
      document.querySelectorAll('#topicrows tbody > tr.topicrow, #topicrows tr.topicrow, tr.topicrow')
    );
  }

  /* ============================================================
   * 3. 记录 / 标记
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
    if (row.__ngaViewed) return;
    var link = getTitleLink(row);
    if (!link) return;
    row.__ngaViewed = true;
    var badge = document.createElement('span');
    badge.className = 'nga-viewed-badge';
    badge.textContent = '已看过';
    badge.title = '已看过';
    link.insertAdjacentElement('afterend', badge);
    link.classList.add('nga-viewed-title');
  }

  function applyViewedMarks() {
    viewed = loadViewed(); // 每次都重载，跨标签页 / 后退返回都能拿到最新记录
    buildTidMap(); // 刷新官方 tid 映射
    findTopicRows().forEach(function (row) {
      if (row.__ngaViewed) return;
      var tid = getRowTid(row);
      if (tid && viewed.has(String(tid))) markRowViewed(row);
    });
  }

  /* ============================================================
   * 4. CSS
   * ============================================================ */
  function injectStyle() {
    if (document.getElementById('nga-viewed-style')) return;
    var style = document.createElement('style');
    style.id = 'nga-viewed-style';
    style.textContent = [
      '.nga-viewed-badge { display: inline-block; margin-left: 6px; padding: 1px 6px;',
      '  font-size: 11px; line-height: 1.5; color: #fff; background: #9aa5b1;',
      '  border-radius: 3px; vertical-align: 1px; font-weight: normal; }',
      'a.nga-viewed-title { opacity: .5; }',
      'a.nga-viewed-title:hover { opacity: 1; }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================================================
   * 5. 点击即时记录（事件委托，捕获阶段）
   * ============================================================ */
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href*="tid="], a[href*="stid="]') : null;
    if (!a) return;
    var tid = extractTid(a.getAttribute('href'));
    if (!tid) return;
    addViewed(tid);
    var row = a.closest('tr.topicrow');
    if (row) markRowViewed(row);
  }, true);

  /* ============================================================
   * 6. 列表页初始化（按 DOM 是否出现帖子行判定，而非路径）
   * ============================================================ */
  var listReady = false;

  function setupList() {
    if (listReady) return true;
    if (!document.querySelector('#topicrows, tr.topicrow')) return false;
    listReady = true;

    injectStyle();
    applyViewedMarks();
    console.log('[NGA-Viewed] 检测到帖子列表，共 ' + findTopicRows().length + ' 行');

    // NGA 上拉翻页会异步追加新的 #topicrows，观察并补标
    var timer = null;
    function schedule() {
      if (timer) return;
      timer = setTimeout(function () { timer = null; applyViewedMarks(); }, 200);
    }
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if ((n.matches && n.matches('.topicrow, #topicrows')) ||
              (n.querySelector && n.querySelector('.topicrow, #topicrows'))) {
            schedule();
            return;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });

    return true;
  }

  function init() {
    // 记录当前页的 tid（帖子页 read.php）
    var tm = location.href.match(/[?&]tid=(\d+)/);
    if (tm) addViewed(parseInt(tm[1], 10));

    // 列表页：有帖子行才处理；若还没渲染出来，等它出现
    if (!setupList()) {
      var wo = new MutationObserver(function () {
        if (setupList()) wo.disconnect();
      });
      wo.observe(document.documentElement, { childList: true, subtree: true });
    }

    // 从别的标签页看完回来 / 后退返回（bfcache）时刷新标记
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) applyViewedMarks();
    });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) applyViewedMarks();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
