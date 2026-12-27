// ==UserScript==
// @name         NGA 帖子对话视图
// @namespace    https://github.com/LevelPause/web-plugins
// @version      1.5.3
// @description  把 NGA 帖子的隔空回复整理成对话（树）视图：支持分页展开、内嵌回复、回复时间显示。
// @author       LevelPause
// @homepageURL  https://github.com/LevelPause/web-plugins
// @supportURL   https://github.com/LevelPause/web-plugins/issues
// @match        https://bbs.nga.cn/*
// @match        http://bbs.nga.cn/*
// @match        https://ngabbs.com/*
// @match        http://ngabbs.com/*
// @match        https://nga.178.com/*
// @match        http://nga.178.com/*
// @noframes
// @run-at       document-idle
// @grant        none
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  console.log('[NGA-Dialogue] 注入: ' + location.pathname + location.search);

  var SETTINGS_KEY = 'ngaDialogueSettings';
  var FLOORS_PER_PAGE = 20;

  /* ============================================================
   * 1. 设置
   * ============================================================ */
  function loadSettings() {
    var def = { inlineMode: true, inlineAutoExpand: false, expandN: 5 };
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      return {
        inlineMode: s.inlineMode != null ? !!s.inlineMode : def.inlineMode,
        inlineAutoExpand: s.inlineAutoExpand != null ? !!s.inlineAutoExpand : def.inlineAutoExpand,
        expandN: s.expandN != null ? Number(s.expandN) : def.expandN
      };
    } catch (e) { return def; }
  }
  function saveSettings() {
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {}
  }
  var settings = loadSettings();

  /* ============================================================
   * 2. 工具
   * ============================================================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function fmtTime(sec) {
    if (!sec) return '';
    var d = new Date(sec * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
           ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function unescapeEntities(s) {
    return String(s)
      .replace(/&quot;/g, '"').replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
  }

  function currentTid() {
    var m = location.search.match(/(?:^|[?&])tid=(\d+)/);
    return m ? m[1] : '';
  }

  /* ============================================================
   * 3. UBB 解析（用于 JSON 拉回来的原始正文）
   * ============================================================ */
  function extractTargetsFromUbb(content) {
    if (!content) return [];
    var targets = [];
    var re = /\[pid=(\d+)(?:,|\])/g;
    var m;
    while ((m = re.exec(content))) {
      if (targets.indexOf(m[1]) === -1) targets.push(m[1]);
    }
    return targets;
  }

  function previewFromUbb(content) {
    if (!content) return '';
    var s = content.replace(/\[quote\][\s\S]*?\[\/quote\]/gi, '');
    s = s.replace(/\[[^\]]*\]/g, '');        // UBB 标签
    s = unescapeEntities(s);                  // &lt; / &amp; 等实体
    s = s.replace(/<br\s*\/?>/gi, '\n');      // <br/> → 换行
    s = s.replace(/<[^>]*>/g, '');            // 其它 HTML 标签（<b>、<img> 等）
    return s.replace(/\s+/g, ' ').trim();
  }

  /* ============================================================
   * 4. JSON 分页拉取（read.php?tid=&page=&__output=11，UTF-8）
   * ============================================================ */
  function locateData(obj) {
    if (!obj || typeof obj !== 'object') return null;
    if (obj.__R || obj.__T || obj.__U) return obj;
    if (obj.data) return locateData(obj.data);
    if (obj.result) return locateData(obj.result);
    return obj;
  }

  function sanitizeJson(text) {
    // NGA 的 JSON 偶有未加引号的 key、以及字符串内的控制字符
    var s = text.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_]*)(\s*:)/g, '$1"$2"$3');
    s = s.replace(/[\x00-\x08\x0b-\x0c\x0e-\x1f]/g, ' ');
    return s;
  }

  function parseNgaJson(text) {
    var data;
    try { data = JSON.parse(text); }
    catch (e1) {
      try { data = JSON.parse(sanitizeJson(text)); }
      catch (e2) { throw e2; }
    }
    return locateData(data);
  }

  function extractFloorsFromJson(d) {
    if (!d) return [];
    var users = d.__U || {};
    var replies = d.__R;
    if (!replies) return [];
    var list = Array.isArray(replies)
      ? replies
      : Object.keys(replies).map(function (k) { return replies[k]; });
    var floors = [];
    list.forEach(function (r) {
      if (!r || typeof r !== 'object') return;
      var pid = r.pid != null ? String(r.pid) : '';
      var authorid = r.authorid;
      var author = r.author;
      if (!author && authorid != null && users[authorid]) {
        author = users[authorid].username || users[authorid].nickname || users[authorid].name || '';
      }
      var content = typeof r.content === 'string' ? r.content : '';
      var time = r.postdatetimestamp != null ? parseInt(r.postdatetimestamp, 10) : 0;
      floors.push({
        pid: pid,
        floor: r.lou != null ? parseInt(r.lou, 10) : -1,
        author: author || '',
        time: time || 0,
        targets: extractTargetsFromUbb(content),
        preview: previewFromUbb(content),
        row: null
      });
    });
    return floors;
  }

  function fetchPageJson(tid, page) {
    var url = location.origin + '/read.php?tid=' + tid + '&page=' + page + '&__output=11';
    return fetch(url, { credentials: 'include' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.text();
    }).then(function (text) {
      return extractFloorsFromJson(parseNgaJson(text));
    });
  }

  function expandPages(tid, pageCount) {
    // pageCount: -1 = 全部；N = 展开 N 页
    var all = [];
    var page = 2;
    var fetched = 0;
    function step() {
      return fetchPageJson(tid, page).then(function (floors) {
        if (!floors.length) return all;
        all = all.concat(floors);
        fetched++;
        if (pageCount >= 0 && fetched >= pageCount) return all;   // 达到 N 页
        if (floors.length < FLOORS_PER_PAGE) return all;          // 最后一页
        page++;
        return step();
      });
    }
    return step();
  }

  /* ============================================================
   * 5. 第 1 页楼层（DOM / commonui，最稳）
   * ============================================================ */
  function extractFloorNo(row) {
    var m = (row.id || '').match(/post1strow(\d+)/);
    if (m) return parseInt(m[1], 10);
    var a = row.querySelector('a[name^="l"]');
    if (a) {
      var m2 = (a.getAttribute('name') || '').match(/l(\d+)/);
      if (m2) return parseInt(m2[1], 10);
    }
    return -1;
  }

  function extractPid(row) {
    var link = row.querySelector('a[name^="l"][href*="#pid"]') ||
               row.querySelector('a[href*="#pid"]');
    if (link) {
      var href = link.getAttribute('href') || '';
      var m = href.match(/#pid(\d+)Anchor/i) || href.match(/[?&]pid=(\d+)/);
      if (m) return m[1];
    }
    var anchor = row.querySelector('[id^="pid"][id$="Anchor"]');
    if (anchor) {
      var m2 = (anchor.id || '').match(/^pid(\d+)Anchor$/i);
      if (m2) return m2[1];
    }
    return '';
  }

  function extractAuthor(row) {
    var a = row.querySelector('a.author, a[href*="uid="]');
    return a ? a.textContent.trim() : '';
  }

  function getContentEl(row) {
    return row.querySelector('p.postcontent, p[id^="postcontent"]');
  }

  function extractTargets(contentEl) {
    if (!contentEl) return [];
    var targets = [];
    contentEl.querySelectorAll('a[href*="#pid"], a[href*="pid="]').forEach(function (a) {
      var href = a.getAttribute('href') || '';
      var m = href.match(/#pid(\d+)Anchor/i) || href.match(/[?&]pid=(\d+)/);
      if (m) targets.push(m[1]);
    });
    var seen = {};
    var out = [];
    targets.forEach(function (t) { if (!seen[t]) { seen[t] = 1; out.push(t); } });
    return out;
  }

  function contentPreview(contentEl) {
    if (!contentEl) return '';
    var clone = contentEl.cloneNode(true);
    clone.querySelectorAll('.quote, .collapse_content, blockquote').forEach(function (n) { n.remove(); });
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function collectFloorsDom() {
    var floors = [];
    var arg = (window.commonui && window.commonui.postArg && window.commonui.postArg.data) || null;
    if (arg) {
      Object.keys(arg).forEach(function (k) {
        if (k.indexOf('_') === 0 || k === 'sts' || k === 'def') return;
        var item = arg[k];
        if (!item) return;
        var contentEl = item.contentC;
        var row = item.pC && item.pC.closest ? item.pC.closest('tr') : null;
        if (!row && contentEl && contentEl.closest) row = contentEl.closest('tr');
        if (!contentEl && row) contentEl = getContentEl(row);
        floors.push({
          pid: item.pid != null ? String(item.pid) : (row ? extractPid(row) : ''),
          floor: row ? extractFloorNo(row) : -1,
          author: row ? extractAuthor(row) : '',
          time: item.postTime || 0,
          targets: extractTargets(contentEl),
          preview: contentPreview(contentEl),
          row: row,
          contentEl: contentEl
        });
      });
      if (floors.length) return floors;
    }
    document.querySelectorAll('#m_posts_c tr.postrow, tr.postrow').forEach(function (row) {
      var contentEl = getContentEl(row);
      floors.push({
        pid: extractPid(row),
        floor: extractFloorNo(row),
        author: extractAuthor(row),
        time: 0,
        targets: extractTargets(contentEl),
        preview: contentPreview(contentEl),
        row: row,
        contentEl: contentEl
      });
    });
    return floors;
  }

  var savedScrollY = 0;

  // 等待 commonui.pageBtn.continueNext 就绪（首次打开时可能尚未初始化）
  function waitForContinueNext() {
    return new Promise(function (resolve) {
      var tries = 0;
      (function check() {
        var c = window.commonui && window.commonui.pageBtn;
        if (c && typeof c.continueNext === 'function') { resolve(c); return; }
        if (++tries > 60) { resolve(null); return; } // 约 6s
        setTimeout(check, 100);
      })();
    });
  }

  // 触发 NGA 自身的「下一页」加载，把后续楼层加载进原页面 DOM；返回是否成功
  function loadDomNextPage() {
    return waitForContinueNext().then(function (c) {
      if (!c) return false;
      return new Promise(function (resolve) {
        var before = document.querySelectorAll('#m_posts_c tr.postrow, tr.postrow').length;
        var finished = false;
        function done(ok) {
          if (finished) return;
          finished = true;
          clearTimeout(to);
          clearInterval(iv);
          if (ok) setTimeout(function () { window.scrollTo(0, savedScrollY); }, 120);
          resolve(ok);
        }
        var to = setTimeout(function () { done(false); }, 8000);
        var iv = null;
        try { c.continueNext(); } catch (e) { done(false); return; }
        iv = setInterval(function () {
          var after = document.querySelectorAll('#m_posts_c tr.postrow, tr.postrow').length;
          if (after > before) done(true);
        }, 250);
      });
    });
  }

  function loadDomPages(pageCount) {
    var loaded = 0;
    var max = pageCount < 0 ? 1000 : pageCount;
    function step() {
      if (loaded >= max) return Promise.resolve(loaded);
      return loadDomNextPage().then(function (ok) {
        if (!ok) return loaded;
        loaded++;
        return step();
      });
    }
    return step();
  }

  var expansionPromise = null;

  // 手动展开后续 N 页（n: 1/5/10/-1=全部），展开后刷新内嵌与面板
  function expandBy(n) {
    if (expansionPromise) return expansionPromise;
    var tid = currentTid();
    if (!tid || !n) { return Promise.resolve(0); }
    savedScrollY = window.scrollY || 0;
    expansionPromise = loadDomPages(n).then(function (loaded) {
      window.scrollTo(0, savedScrollY); // 保持焦点在首楼
      if (settings.inlineMode) applyInlineReplies();
      if (document.getElementById('nga-dlg-panel')) renderPanelFromDom();
      expansionPromise = null; // 允许再次展开
      console.log('[NGA-Dialogue] 手动展开完成，加载页数=', loaded);
      return loaded;
    });
    return expansionPromise;
  }

  function getAllFloors() {
    return Promise.resolve(collectFloorsDom());
  }

  /* ============================================================
   * 6. 建树（哈希表 + 链表：被回复 pid -> 回复它的楼层）
   * ============================================================ */
  function buildTree(floors) {
    var pidSet = {};
    floors.forEach(function (f) { if (f.pid !== '') pidSet[f.pid] = 1; });

    var childrenMap = {};
    floors.forEach(function (f, i) {
      if (f.targets.length) {
        var t = f.targets[0];
        if (pidSet[t]) (childrenMap[t] = childrenMap[t] || []).push(i);
      }
    });

    var roots = [];
    floors.forEach(function (f, i) {
      var hasParent = f.targets.length && pidSet[f.targets[0]];
      if (f.floor === 0 || !hasParent) roots.push(i);
    });
    return { childrenMap: childrenMap, roots: roots };
  }

  /* ============================================================
   * 7. 渲染对话树（面板）
   * ============================================================ */
  function renderTree(floors, tree) {
    var html = '';
    var visited = {};
    var edgeCount = 0;

    function nodeHTML(f, depth, isRoot) {
      var floorLabel = f.floor === 0 ? '楼主' : (f.floor >= 0 ? f.floor + '楼' : '?楼');
      var author = f.author || '匿名';
      var timeStr = f.time ? fmtTime(f.time) : '';
      var children = tree.childrenMap[f.pid] || [];
      var replyCount = children.length;
      var cls = 'ndg-node' + (f.floor === 0 ? ' ndg-op' : (isRoot ? ' ndg-root' : ''));
      var text = f.preview ? f.preview.slice(0, 80) : '';
      return '<div class="' + cls + '" data-pid="' + esc(f.pid) + '" style="margin-left:' + (depth * 14) + 'px">' +
        '<span class="ndg-floor">' + esc(floorLabel) + '</span>' +
        '<span class="ndg-author">' + esc(author) + '</span>' +
        (timeStr ? '<span class="ndg-time">' + esc(timeStr) + '</span>' : '') +
        (replyCount ? '<span class="ndg-reply-count">' + replyCount + ' 条回复</span>' : '') +
        '<div class="ndg-text">' + esc(text) + (f.preview && f.preview.length > 80 ? '…' : '') + '</div>' +
        '</div>';
    }

    function walk(indices, depth) {
      indices.forEach(function (i) {
        if (visited[i]) return;
        visited[i] = true;
        var f = floors[i];
        html += nodeHTML(f, depth, depth === 0);
        var children = tree.childrenMap[f.pid] || [];
        if (children.length) {
          edgeCount += children.length;
          walk(children, depth + 1);
        }
      });
    }

    walk(tree.roots, 0);

    var leftovers = [];
    floors.forEach(function (f, i) { if (!visited[i]) leftovers.push(i); });
    if (leftovers.length) {
      html += '<div class="ndg-empty" style="padding:12px">— 以下楼层未识别到回复关系 —</div>';
      leftovers.forEach(function (i) {
        visited[i] = true;
        html += nodeHTML(floors[i], 0, false);
      });
    }

    return { html: html, edgeCount: edgeCount };
  }

  /* ============================================================
   * 8. 对话面板
   * ============================================================ */
  function jumpToFloor(floors, pid) {
    var row = null;
    for (var i = 0; i < floors.length; i++) {
      if (floors[i].pid === pid && floors[i].row) { row = floors[i].row; break; }
    }
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('ndg-flash');
    void row.offsetWidth;
    row.classList.add('ndg-flash');
  }

  var currentFloors = [];

  function renderPanel(floors) {
    var panel = document.getElementById('nga-dlg-panel');
    if (!panel) return;
    currentFloors = floors;
    var tree = buildTree(floors);
    var rendered = renderTree(floors, tree);
    var meta = panel.querySelector('.nga-dlg-meta');
    if (meta) meta.textContent = floors.length + ' 层 · ' + rendered.edgeCount + ' 条回复关系';
    panel.querySelector('#nga-dlg-body').innerHTML = floors.length ? rendered.html : '<div class="ndg-empty">未找到楼层</div>';
  }

  function renderPanelFromDom() {
    renderPanel(collectFloorsDom());
  }

  function openPanel() {
    injectStyle();
    ensurePanel();
    renderPanelFromDom();
  }

  function ensurePanel() {
    var panel = document.getElementById('nga-dlg-panel');
    if (panel) return panel;
    panel = document.createElement('div');
    panel.id = 'nga-dlg-panel';
    panel.innerHTML =
      '<div id="nga-dlg-head">' +
        '<b>对话视图</b>' +
        '<span class="nga-dlg-meta"></span>' +
        '<button id="nga-dlg-close" title="关闭">&times;</button>' +
      '</div>' +
      '<div id="nga-dlg-body"></div>';
    document.body.appendChild(panel);

    panel.querySelector('#nga-dlg-close').addEventListener('click', function () { panel.remove(); });
    panel.querySelector('#nga-dlg-body').addEventListener('click', function (e) {
      var node = e.target.closest('.ndg-node');
      if (node) jumpToFloor(currentFloors, node.getAttribute('data-pid'));
    });
    return panel;
  }

  /* ============================================================
   * 9. 内嵌回复（楼中楼）
   * ============================================================ */
  var pidToLabel = {};

  function applyInlineReplies() {
    removeInlineReplies();
    if (!settings.inlineMode) return;
    var floors = collectFloorsDom();
    currentFloors = floors;
    var tree = buildTree(floors);

    pidToLabel = {};
    floors.forEach(function (f) {
      pidToLabel[f.pid] = f.floor === 0 ? '楼主' : (f.floor >= 0 ? f.floor + '楼' : '?楼');
    });

    // 根楼层保持可见，其余楼层隐藏后内嵌到其父楼层
    var isRoot = {};
    tree.roots.forEach(function (i) { isRoot[i] = true; });
    floors.forEach(function (f, i) {
      if (f.row && !isRoot[i]) f.row.style.display = 'none';
    });

    tree.roots.forEach(function (i) {
      injectInline(floors, tree, i);
    });
  }

  function injectInline(floors, tree, i) {
    var f = floors[i];
    var children = tree.childrenMap[f.pid] || [];
    if (!children.length || !f.row) return;
    var contentEl = f.contentEl || (f.row ? getContentEl(f.row) : null);
    if (!contentEl) return;

    var block = document.createElement('div');
    block.className = 'ndg-inline';
    var toggle = document.createElement('button');
    toggle.className = 'ndg-inline-toggle';
    toggle.textContent = '📎 ' + countInline(floors, tree, i) + ' 条回复';
    var body = document.createElement('div');
    body.className = 'ndg-inline-body';
    body.style.display = settings.inlineAutoExpand ? '' : 'none';
    body.appendChild(buildInlineItems(floors, tree, children));
    toggle.addEventListener('click', function () {
      body.style.display = body.style.display === 'none' ? '' : 'none';
    });
    block.appendChild(toggle);
    block.appendChild(body);
    contentEl.insertAdjacentElement('afterend', block);
  }

  function countInline(floors, tree, i) {
    var n = 0;
    (function walk(idx) {
      var ch = tree.childrenMap[floors[idx].pid] || [];
      n += ch.length;
      ch.forEach(walk);
    })(i);
    return n;
  }

  function buildInlineItems(floors, tree, indices) {
    var frag = document.createDocumentFragment();
    indices.forEach(function (i) {
      var c = floors[i];
      var item = document.createElement('div');
      item.className = 'ndg-inline-item';
      var label = c.floor === 0 ? '楼主' : (c.floor >= 0 ? c.floor + '楼' : '?楼');
      var head = document.createElement('div');
      head.className = 'ndg-inline-head';
      var replyTo = c.targets[0] ? (pidToLabel[c.targets[0]] || '') : '';
      head.innerHTML =
        '<span class="ndg-floor">' + esc(label) + '</span>' +
        '<span class="ndg-author">' + esc(c.author || '匿名') + '</span>' +
        (c.time ? '<span class="ndg-time">' + esc(fmtTime(c.time)) + '</span>' : '') +
        (replyTo ? '<span class="ndg-replyto">↩ ' + esc(replyTo) + '</span>' : '');
      item.appendChild(head);
      item.appendChild(renderInlineContent(c));
      var nested = tree.childrenMap[c.pid] || [];
      if (nested.length) item.appendChild(buildInlineItems(floors, tree, nested)); // 递归楼中楼
      frag.appendChild(item);
    });
    return frag;
  }

  function renderInlineContent(f) {
    // 克隆原始正文，保留图片/表情，并清理 NGA 图片钩子 + 修复懒加载
    if (f.contentEl) {
      var clone = f.contentEl.cloneNode(true);
      // 去掉引用/回复的原文（.quote 引用块）
      clone.querySelectorAll('.quote, blockquote').forEach(function (q) { q.remove(); });
      clone.querySelectorAll('img').forEach(function (img) {
        var src = img.getAttribute('src') || '';
        var isSmile = (img.className || '').indexOf('smile') !== -1 || src.indexOf('/post/smile/') !== -1;
        if (isSmile) return; // 表情图原样保留
        img.removeAttribute('onload');
        img.removeAttribute('onerror');
        img.removeAttribute('onclick');
        img.removeAttribute('ondblclick');
        var real = img.getAttribute('data-srcorg') || img.getAttribute('data-srclazy');
        if (real && real !== 'about:blank') img.setAttribute('src', real);
        var finalSrc = img.getAttribute('src') || '';
        if (!finalSrc || finalSrc === 'about:blank') {
          img.remove(); // 无实际图片的占位节点，直接移除
          return;
        }
        img.classList.add('ndg-inline-img');
        img.style.cssText = ''; // 清掉原站按旧布局算的内联尺寸
      });
      return clone;
    }
    var div = document.createElement('div');
    div.className = 'ndg-text';
    div.textContent = f.preview || '';
    return div;
  }

  function removeInlineReplies() {
    document.querySelectorAll('.ndg-inline').forEach(function (n) { n.remove(); });
    document.querySelectorAll('#m_posts_c tr.postrow[style*="none"], tr.postrow[style*="none"]').forEach(function (r) {
      r.style.display = '';
    });
  }

  function updateToolbarState() {
    var b = document.getElementById('ndg-tb-inline');
    if (b) b.classList.toggle('ndg-active', settings.inlineMode);
    var a = document.getElementById('ndg-tb-autoexpand');
    if (a) a.classList.toggle('ndg-active', settings.inlineAutoExpand);
  }

  /* ============================================================
   * 11. 导航离开时清理（返回列表页后不残留按钮/面板）
   * ============================================================ */
  function isPostPage() { return location.pathname.indexOf('read.php') !== -1; }

  var initObserver = null;

  function leavePost() {
    ['nga-dlg-btn', 'nga-dlg-panel', 'nga-dlg-settings-pop', 'ndg-toolbar'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.remove();
    });
    started = false;
    expansionPromise = null;
    if (initObserver) { initObserver.disconnect(); initObserver = null; }
  }

  function ensureInit() {
    if (start()) return;
    if (initObserver) return; // 已在等待楼层渲染
    initObserver = new MutationObserver(function () {
      if (start()) {
        initObserver.disconnect();
        initObserver = null;
      }
    });
    initObserver.observe(document.documentElement, { childList: true, subtree: true });
  }

  // 临时诊断徽标：显示脚本版本、pathname、楼层数，判断脚本是否常驻
  function showDiag() {
    var b = document.getElementById('ndg-diag');
    if (!b) {
      b = document.createElement('div');
      b.id = 'ndg-diag';
      b.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#e00000;color:#fff;padding:2px 8px;font-size:11px;font-family:monospace;';
      (document.body || document.documentElement).appendChild(b);
    }
    b.textContent = 'NGA-Dialogue v1.5.2 @ ' + location.pathname +
      ' | postrow=' + document.querySelectorAll('tr.postrow').length +
      ' | m_posts_c=' + (document.getElementById('m_posts_c') ? 'Y' : 'N');
  }

  // 监听 URL / 帖子内容变化：进入 read.php 时初始化，离开时清理。
  // 因为 NGA 是 SPA，列表→帖子是 pushState 跳转，脚本需常驻并自行感知。
  var warnedNoPostrow = false;
  function watchUrl() {
    function tick() {
      showDiag();
      if (isPostPage() && document.querySelectorAll('tr.postrow').length === 0 && !warnedNoPostrow) {
        warnedNoPostrow = true;
        console.warn('[NGA-Dialogue] 帖子页但无 tr.postrow。body 前 800 字符：',
          document.body ? document.body.innerHTML.slice(0, 800) : '(无 body)');
      }
      var onPost = isPostPage() && document.querySelector('.postrow, #m_posts_c');
      if (onPost) ensureInit();
      else leavePost();
    }
    tick();
    setInterval(tick, 400);
    window.addEventListener('popstate', tick);
    window.addEventListener('pageshow', tick);
  }

  /* ============================================================
   * 12. CSS
   * ============================================================ */
  function injectStyle() {
    if (document.getElementById('nga-dlg-style')) return;
    var style = document.createElement('style');
    style.id = 'nga-dlg-style';
    style.textContent = [
      '#nga-dlg-btn { position: fixed; right: 18px; bottom: 24px; z-index: 2147483000;',
      '  padding: 8px 14px; font-size: 13px; cursor: pointer; color: #fff;',
      '  background: #2f6db3; border: none; border-radius: 18px; box-shadow: 0 2px 8px rgba(0,0,0,.25); }',
      '#nga-dlg-btn:hover { background: #26598f; }',
      '.ndg-toolbar { display: inline-flex; align-items: center; gap: 6px; margin-left: 12px; vertical-align: middle; }',
      '.ndg-tb-btn { font-size: 12px; padding: 3px 10px; cursor: pointer; border: 1px solid #c0c4c8;',
      '  border-radius: 3px; background: #fff; color: #333; }',
      '.ndg-tb-btn:hover { border-color: #2f6db3; color: #2f6db3; }',
      '.ndg-tb-btn.ndg-active { background: #2f6db3; border-color: #2f6db3; color: #fff; }',
      '.ndg-tb-select { font-size: 12px; padding: 2px 4px; border: 1px solid #c0c4c8; border-radius: 3px; }',
      '#nga-dlg-panel { position: fixed; top: 0; right: 0; bottom: 0; width: 420px; max-width: 92vw;',
      '  z-index: 2147483001; background: #f7f8fa; box-shadow: -2px 0 12px rgba(0,0,0,.18);',
      '  display: flex; flex-direction: column; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }',
      '#nga-dlg-head { padding: 10px 12px; background: #fff; border-bottom: 1px solid #e4e6e9;',
      '  display: flex; align-items: center; gap: 8px; }',
      '#nga-dlg-head b { font-size: 14px; color: #1a1c1e; }',
      '.nga-dlg-meta { font-size: 12px; color: #8a9199; flex: 1; }',
      '#nga-dlg-close { border: none; background: none; font-size: 20px; cursor: pointer; color: #8a9199; }',
      '.ndg-head-btn { font-size: 12px; padding: 4px 9px; cursor: pointer; border: 1px solid #d5d9dd;',
      '  border-radius: 4px; background: #fff; color: #4a5057; }',
      '.ndg-head-btn:hover { color: #2f6db3; border-color: #2f6db3; }',
      '.ndg-head-btn.ndg-active { background: #2f6db3; border-color: #2f6db3; color: #fff; }',
      '#nga-dlg-body { flex: 1; overflow-y: auto; padding: 10px 12px 40px; }',
      '.ndg-node { margin: 4px 0; padding: 6px 8px; background: #fff; border-radius: 6px;',
      '  border-left: 3px solid #c9d4df; cursor: pointer; }',
      '.ndg-node:hover { background: #eef4fb; }',
      '.ndg-node.ndg-root { border-left-color: #2f6db3; }',
      '.ndg-node.ndg-op { border-left-color: #e07a8a; }',
      '.ndg-floor { font-size: 12px; color: #2f6db3; font-weight: 600; margin-right: 6px; }',
      '.ndg-author { font-size: 12px; color: #4a5057; }',
      '.ndg-time { font-size: 11px; color: #8a9199; margin-left: 6px; }',
      '.ndg-reply-count { font-size: 11px; color: #e07a8a; margin-left: 6px; }',
      '.ndg-text { font-size: 12px; color: #6a7077; margin-top: 3px; line-height: 1.45;',
      '  word-break: break-word; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }',
      '.ndg-empty { padding: 40px 12px; text-align: center; color: #8a9199; font-size: 13px; }',
      '.ndg-spinner { display: inline-block; width: 16px; height: 16px; border: 2px solid #e4e6e9;',
      '  border-top-color: #2f6db3; border-radius: 50%; animation: ndg-spin .8s linear infinite;',
      '  vertical-align: -4px; margin-right: 8px; }',
      '@keyframes ndg-spin { to { transform: rotate(360deg); } }',
      '.ndg-inline { margin: 8px 0; border-left: 3px solid #e07a8a; padding: 6px 8px; background: #fafafa; border-radius: 4px; }',
      '.ndg-inline-toggle { border: none; background: none; color: #2f6db3; font-size: 12px; cursor: pointer; padding: 0; }',
      '.ndg-inline-body { margin-top: 6px; }',
      '.ndg-inline-item { border-top: 1px dashed #e4e6e9; padding: 6px 0; }',
      '.ndg-inline-head { font-size: 12px; margin-bottom: 3px; }',
      '.ndg-replyto { font-size: 11px; color: #8a9199; margin-left: 6px; }',
      '.ndg-inline-item .ndg-inline-item { margin-left: 12px; border-left: 2px solid #e4e6e9; padding-left: 8px; }',
      '.ndg-inline-img { display: block; max-width: 100%; max-height: 320px; object-fit: contain;',
      '  cursor: zoom-in; margin: 4px 0; border-radius: 4px; }',
      '.ndg-pop { position: fixed; top: 50%; left: 50%; transform: translate(-50%,-50%);',
      '  z-index: 2147483002; background: #fff; border-radius: 8px; box-shadow: 0 8px 30px rgba(0,0,0,.2);',
      '  padding: 16px; width: 300px; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }',
      '.ndg-pop-title { font-size: 14px; font-weight: 600; margin-bottom: 10px; }',
      '.ndg-pop-row { display: block; font-size: 13px; margin: 8px 0; color: #333; }',
      '.ndg-pop-hint { font-size: 11px; color: #8a9199; }',
      '.ndg-pop-actions { margin-top: 12px; display: flex; gap: 8px; justify-content: flex-end; }',
      '.ndg-flash { animation: ndg-flash 1.4s ease; }',
      '@keyframes ndg-flash { 0%,100% { background: transparent; } 30% { background: #ffe08a; } }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================================================
   * 13. 初始化：等楼层渲染出来（read.php 楼层是 JS 注入的）
   * ============================================================ */
  function mountToolbar() {
    if (document.getElementById('ndg-toolbar')) return;
    injectStyle();
    var pagebtop = document.getElementById('pagebtop');
    if (!pagebtop) {
      // 没有 pagebtop 时兜底：右下角浮动「对话」按钮
      var btn = document.createElement('button');
      btn.id = 'nga-dlg-btn';
      btn.textContent = '💬 对话';
      btn.addEventListener('click', openPanel);
      document.body.appendChild(btn);
      return;
    }
    var bar = document.createElement('div');
    bar.id = 'ndg-toolbar';
    bar.className = 'ndg-toolbar';
    bar.innerHTML =
      '<button class="ndg-tb-btn" id="ndg-tb-inline" title="开关楼中楼内嵌">📥 内嵌</button>' +
      '<button class="ndg-tb-btn" id="ndg-tb-autoexpand" title="内嵌内容默认展开">📖 自动展开</button>' +
      '<select class="ndg-tb-select" id="ndg-tb-pages" title="展开页数">' +
        '<option value="1">1页</option>' +
        '<option value="5">5页</option>' +
        '<option value="10">10页</option>' +
        '<option value="-1">全部</option>' +
      '</select>' +
      '<button class="ndg-tb-btn" id="ndg-tb-expand" title="展开所选页数">⏬ 展开</button>' +
      '<button class="ndg-tb-btn" id="ndg-tb-dialogue" title="打开对话视图">💬 对话</button>';
    pagebtop.appendChild(bar);
    updateToolbarState();

    var sel = bar.querySelector('#ndg-tb-pages');
    sel.value = String(settings.expandN);
    bar.querySelector('#ndg-tb-inline').addEventListener('click', function () {
      settings.inlineMode = !settings.inlineMode;
      saveSettings();
      applyInlineReplies();
      updateToolbarState();
    });
    bar.querySelector('#ndg-tb-autoexpand').addEventListener('click', function () {
      settings.inlineAutoExpand = !settings.inlineAutoExpand;
      saveSettings();
      applyInlineReplies();
      updateToolbarState();
    });
    sel.addEventListener('change', function () {
      settings.expandN = parseInt(sel.value, 10) || 5;
      saveSettings();
    });
    bar.querySelector('#ndg-tb-expand').addEventListener('click', function () {
      expandBy(parseInt(sel.value, 10) || 5);
    });
    bar.querySelector('#ndg-tb-dialogue').addEventListener('click', openPanel);
  }

  var started = false;
  var lastStartState = '';
  function start() {
    var st = 'started=' + started + ', isPost=' + isPostPage() +
      ', postrow=' + document.querySelectorAll('tr.postrow').length +
      ', pagebtop=' + (document.getElementById('pagebtop') ? 'Y' : 'N');
    if (st !== lastStartState) {
      lastStartState = st;
      console.log('[NGA-Dialogue] start 状态: ' + st);
    }
    if (started) return true;
    if (!isPostPage()) return false;
    if (!document.querySelector('#m_posts_c tr.postrow, tr.postrow')) return false;
    started = true;
    mountToolbar();
    // 内嵌图片点击放大
    document.addEventListener('click', function (e) {
      var img = e.target && e.target.closest ? e.target.closest('img.ndg-inline-img') : null;
      if (!img) return;
      var full = img.getAttribute('data-srcorg') || img.getAttribute('src');
      if (full && full !== 'about:blank') window.open(full, '_blank');
    }, true);
    try {
      if (settings.inlineMode) applyInlineReplies();
    } catch (e) {
      console.error('[NGA-Dialogue] applyInlineReplies 出错：', e);
    }
    watchNewFloors();
    console.log('[NGA-Dialogue] 已加载，检测到 ' + collectFloorsDom().length + ' 层');
    return true;
  }

  function watchNewFloors() {
    var timer = null;
    new MutationObserver(function (muts) {
      for (var i = 0; i < muts.length; i++) {
        var added = muts[i].addedNodes;
        for (var j = 0; j < added.length; j++) {
          var n = added[j];
          if (n.nodeType !== 1) continue;
          if ((n.matches && n.matches('tr.postrow')) || (n.querySelector && n.querySelector('tr.postrow'))) {
            if (timer) return;
            timer = setTimeout(function () {
              timer = null;
              if (settings.inlineMode) applyInlineReplies(); // 动态内嵌
              if (document.getElementById('nga-dlg-panel')) renderPanelFromDom();
            }, 300);
            return;
          }
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  }

  watchUrl();
  ensureInit();
})();
