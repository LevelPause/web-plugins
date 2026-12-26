// ==UserScript==
// @name         NGA 帖子对话视图
// @namespace    https://github.com/LevelPause/web-plugins
// @version      0.3.0
// @description  把 NGA 帖子里「隔空回复」整理成对话（树）视图：引用/回复集中到被回复楼层下面，多回复串成对话列表。
// @author       LevelPause
// @homepageURL  https://github.com/LevelPause/web-plugins
// @supportURL   https://github.com/LevelPause/web-plugins/issues
// @include      /^https?:\/\/(bbs\.nga\.cn|ngabbs\.com|nga\.178\.com)\/read\.php/
// @noframes
// @run-at       document-idle
// @grant        none
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  var BUILTIN_STYLE_ID = 'nga-dialogue-style';

  /* ============================================================
   * 工具
   * ============================================================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function injectStyle() {
    if (document.getElementById(BUILTIN_STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = BUILTIN_STYLE_ID;
    style.textContent = [
      '#nga-dlg-btn { position: fixed; right: 18px; bottom: 24px; z-index: 2147483000;',
      '  padding: 8px 14px; font-size: 13px; cursor: pointer; color: #fff;',
      '  background: #2f6db3; border: none; border-radius: 18px; box-shadow: 0 2px 8px rgba(0,0,0,.25); }',
      '#nga-dlg-btn:hover { background: #26598f; }',
      '#nga-dlg-panel { position: fixed; top: 0; right: 0; bottom: 0; width: 420px; max-width: 92vw;',
      '  z-index: 2147483001; background: #f7f8fa; box-shadow: -2px 0 12px rgba(0,0,0,.18);',
      '  display: flex; flex-direction: column; font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif; }',
      '#nga-dlg-head { padding: 12px 14px; background: #fff; border-bottom: 1px solid #e4e6e9;',
      '  display: flex; align-items: center; gap: 8px; }',
      '#nga-dlg-head b { font-size: 14px; color: #1a1c1e; }',
      '#nga-dlg-head .nga-dlg-meta { font-size: 12px; color: #8a9199; }',
      '#nga-dlg-close { margin-left: auto; border: none; background: none; font-size: 20px; cursor: pointer; color: #8a9199; }',
      '#nga-dlg-body { flex: 1; overflow-y: auto; padding: 10px 12px 40px; }',
      '.ndg-node { margin: 4px 0; padding: 6px 8px; background: #fff; border-radius: 6px;',
      '  border-left: 3px solid #c9d4df; cursor: pointer; transition: background .1s; }',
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
      '.ndg-flash { animation: ndg-flash 1.4s ease; }',
      '@keyframes ndg-flash { 0%,100% { background: transparent; } 30% { background: #ffe08a; } }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  /* ============================================================
   * 楼层解析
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
    // 楼层自身的永久链接 a[name^="l"] 最可靠（首楼 href 为 #pid0Anchor）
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
    var dp = row.getAttribute('data-pid');
    if (dp) return String(dp);
    return '';
  }

  function extractAuthor(row) {
    var a = row.querySelector('a.author, a[href*="uid="]');
    return a ? a.textContent.trim() : '';
  }

  function getContentEl(row) {
    // 不能用 [id^="postcontent"] 兜底：会命中包装层 span#postcontentandsubject（不是正文）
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
    contentEl.querySelectorAll('[data-pid]').forEach(function (el) {
      var p = el.getAttribute('data-pid');
      if (p) targets.push(String(p));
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

  function collectFloors() {
    var floors = [];
    // 优先用官方数据 commonui.postArg.data：pid / 内容元素 / 作者都现成，最可靠
    var arg = (window.commonui && window.commonui.postArg && window.commonui.postArg.data) || null;
    if (arg) {
      Object.keys(arg).forEach(function (k) {
        if (k.indexOf('_') === 0 || k === 'sts' || k === 'def') return; // 剔除贴条/热帖等非楼层
        var item = arg[k];
        if (!item) return;
        var contentEl = item.contentC; // 官方直接给出的正文元素（诊断确认是 p#postcontent{N}）
        var row = item.pC && item.pC.closest ? item.pC.closest('tr') : null;
        if (!row && contentEl && contentEl.closest) row = contentEl.closest('tr');
        if (!contentEl && row) contentEl = getContentEl(row);
        var pid = item.pid != null ? String(item.pid) : (row ? extractPid(row) : '');
        floors.push({
          pid: pid,
          floor: row ? extractFloorNo(row) : -1,
          author: row ? extractAuthor(row) : '',
          time: item.postTime || 0,
          targets: extractTargets(contentEl),
          preview: contentPreview(contentEl),
          row: row
        });
      });
      if (floors.length) return floors;
    }
    // DOM 兜底（commonui 不可用时）
    document.querySelectorAll('#m_posts_c tr.postrow, tr.postrow').forEach(function (row) {
      var contentEl = getContentEl(row);
      floors.push({
        pid: extractPid(row),
        floor: extractFloorNo(row),
        author: extractAuthor(row),
        targets: extractTargets(contentEl),
        preview: contentPreview(contentEl),
        row: row
      });
    });
    return floors;
  }

  /* ============================================================
   * 建树（哈希表 + 链表：被回复 pid -> 回复它的楼层列表）
   * ============================================================ */
  function buildTree(floors) {
    var pidSet = {}; // 本页所有楼层 pid，用于判断「目标楼层是否在本页」
    floors.forEach(function (f) { if (f.pid !== '') pidSet[f.pid] = 1; });

    var childrenMap = {}; // targetPid -> [floor index]（被回复楼层 -> 回复它的楼层）
    floors.forEach(function (f, i) {
      if (f.targets.length) {
        var t = f.targets[0]; // 主引用目标
        if (pidSet[t]) (childrenMap[t] = childrenMap[t] || []).push(i);
      }
    });

    // 根 = 楼主(0楼) + 没有父楼层的楼层（没回复任何本页楼层）
    var roots = [];
    floors.forEach(function (f, i) {
      var hasParent = f.targets.length && pidSet[f.targets[0]];
      if (f.floor === 0 || !hasParent) roots.push(i);
    });
    return { childrenMap: childrenMap, roots: roots };
  }

  /* ============================================================
   * 渲染对话树
   * ============================================================ */
  function fmtTime(sec) {
    if (!sec) return '';
    var d = new Date(sec * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
           ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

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
        if (visited[i]) return; // 防环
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

    // 还没被串进树里的楼层（有主引用但目标不在本页，或孤楼）补在末尾
    var leftovers = [];
    floors.forEach(function (f, i) { if (!visited[i]) leftovers.push(i); });
    if (leftovers.length) {
      html += '<div class="ndg-empty" style="padding:12px">— 以下楼层未识别到回复关系 —</div>';
      leftovers.forEach(function (i) {
        visited[i] = true;
        html += nodeHTML(floors[i], 0, false);
      });
    }

    return { html: html, edgeCount: edgeCount, shown: Object.keys(visited).length };
  }

  /* ============================================================
   * 面板
   * ============================================================ */
  function jumpToFloor(floors, pid) {
    var row = null;
    for (var i = 0; i < floors.length; i++) {
      if (floors[i].pid === pid) { row = floors[i].row; break; }
    }
    if (!row) return;
    row.scrollIntoView({ behavior: 'smooth', block: 'center' });
    row.classList.remove('ndg-flash');
    void row.offsetWidth; // 重新触发动画
    row.classList.add('ndg-flash');
  }

  function openPanel() {
    injectStyle();
    var floors = collectFloors();
    var tree = buildTree(floors);
    var rendered = renderTree(floors, tree);

    var old = document.getElementById('nga-dlg-panel');
    if (old) old.remove();

    var panel = document.createElement('div');
    panel.id = 'nga-dlg-panel';
    panel.innerHTML =
      '<div id="nga-dlg-head">' +
        '<b>对话视图</b>' +
        '<span class="nga-dlg-meta">' + floors.length + ' 层 · ' + rendered.edgeCount + ' 条回复关系</span>' +
        '<button id="nga-dlg-close" title="关闭">&times;</button>' +
      '</div>' +
      '<div id="nga-dlg-body">' + (floors.length ? rendered.html : '<div class="ndg-empty">未找到楼层</div>') + '</div>';

    document.body.appendChild(panel);

    panel.querySelector('#nga-dlg-close').addEventListener('click', function () { panel.remove(); });
    panel.querySelector('#nga-dlg-body').addEventListener('click', function (e) {
      var node = e.target.closest('.ndg-node');
      if (node) jumpToFloor(floors, node.getAttribute('data-pid'));
    });
  }

  function mountButton() {
    if (document.getElementById('nga-dlg-btn')) return;
    injectStyle();
    var btn = document.createElement('button');
    btn.id = 'nga-dlg-btn';
    btn.textContent = '💬 对话';
    btn.title = '把回复整理成对话树';
    btn.addEventListener('click', openPanel);
    document.body.appendChild(btn);
  }

  /* ============================================================
   * 初始化：等楼层渲染出来（read.php 楼层是 JS 注入的）
   * ============================================================ */
  var started = false;
  function start() {
    if (started) return;
    if (!document.querySelector('#m_posts_c tr.postrow, tr.postrow')) return;
    started = true;
    mountButton();
    console.log('[NGA-Dialogue] 已加载，检测到 ' + collectFloors().length + ' 层');
  }

  function init() {
    start();
    if (!started) {
      var wo = new MutationObserver(function () {
        if (start()) wo.disconnect();
      });
      wo.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
