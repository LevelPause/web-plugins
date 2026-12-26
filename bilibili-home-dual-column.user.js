// ==UserScript==
// @name         Bilibili 主页双栏插件（关注 + 推荐）
// @namespace    https://github.com/LevelPause/web-plugins
// @version      1.0.1
// @description  将 bilibili 首页改造成单页双栏布局：左侧「关注更新（仅视频）」、右侧「推荐视频」，各自独立无限滚动；视频新标签页打开；观看过的推荐不再出现；支持拉黑视频/UP主。
// @author       LevelPause
// @homepageURL  https://github.com/LevelPause/web-plugins
// @supportURL   https://github.com/LevelPause/web-plugins/issues
// @match        https://www.bilibili.com/
// @match        https://www.bilibili.com/index.html
// @noframes
// @run-at       document-start
// @grant        none
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  if (window.__BP_HOME_INIT__) return;
  window.__BP_HOME_INIT__ = true;

  /* ============================================================
   * 1. 存储（localStorage 命名空间）
   * ============================================================ */
  var LS = {
    get: function (key, def) {
      try {
        var v = localStorage.getItem(key);
        return v == null ? def : JSON.parse(v);
      } catch (e) {
        return def;
      }
    },
    set: function (key, val) {
      try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
    }
  };

  var STORE_WATCHED = 'bp:watched';          // 观看过的视频 bvid 数组
  var STORE_BLOCK_V = 'bp:blocked-videos';   // 拉黑的视频 bvid 数组
  var STORE_BLOCK_U = 'bp:blocked-ups';      // 拉黑的 UP 主 [{mid,name}]

  function loadSet(key) {
    var arr = LS.get(key, []);
    return new Set(Array.isArray(arr) ? arr.map(String) : []);
  }

  var watched = loadSet(STORE_WATCHED);
  var blockedVideos = loadSet(STORE_BLOCK_V);
  var blockedUps = LS.get(STORE_BLOCK_U, []);
  if (!Array.isArray(blockedUps)) blockedUps = [];
  var blockedUpsSet = new Set(blockedUps.map(function (u) { return String(u.mid); }));

  /* ============================================================
   * 2. 工具函数
   * ============================================================ */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function coverUrl(u) {
    if (!u) return '';
    return String(u).indexOf('//') === 0 ? 'https:' + u : u;
  }

  function fmtNum(n) {
    if (n == null) return '0';
    var s = String(n).trim();
    if (s === '') return '0';
    // 动态接口的播放量可能是服务端已格式化好的「1.4万」等字符串，直接原样返回
    if (/[万亿]/.test(s)) return s;
    var num = Number(s);
    if (!isFinite(num)) return s;
    if (num >= 1e8) return (num / 1e8).toFixed(1).replace(/\.0$/, '') + '亿';
    if (num >= 1e4) return (num / 1e4).toFixed(1).replace(/\.0$/, '') + '万';
    return String(num);
  }

  function fmtDuration(sec) {
    sec = Number(sec) || 0;
    if (!sec) return '';
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    var h = Math.floor(m / 60);
    var mm = m % 60;
    var pad = function (n) { return String(n).length < 2 ? '0' + n : String(n); };
    return h ? (h + ':' + pad(mm) + ':' + pad(s)) : (mm + ':' + pad(s));
  }

  function fmtTime(ts) {
    ts = Number(ts);
    if (!ts) return '';
    var diff = Math.floor(Date.now() / 1000) - ts;
    if (diff < 0) diff = 0;
    if (diff < 60) return '刚刚';
    if (diff < 3600) return Math.floor(diff / 60) + '分钟前';
    if (diff < 86400) return Math.floor(diff / 3600) + '小时前';
    if (diff < 86400 * 30) return Math.floor(diff / 86400) + '天前';
    return new Date(ts * 1000).toLocaleDateString('zh-CN');
  }

  /* ============================================================
   * 3. MD5（用于 WBI 签名）
   * ============================================================ */
  function md5(string) {
    function safeAdd(x, y) {
      var lsw = (x & 0xFFFF) + (y & 0xFFFF);
      var msw = (x >> 16) + (y >> 16) + (lsw >> 16);
      return (msw << 16) | (lsw & 0xFFFF);
    }
    function bitRotateLeft(num, cnt) { return (num << cnt) | (num >>> (32 - cnt)); }
    function md5cmn(q, a, b, x, s, t) { return safeAdd(bitRotateLeft(safeAdd(safeAdd(a, q), safeAdd(x, t)), s), b); }
    function md5ff(a, b, c, d, x, s, t) { return md5cmn((b & c) | (~b & d), a, b, x, s, t); }
    function md5gg(a, b, c, d, x, s, t) { return md5cmn((b & d) | (c & ~d), a, b, x, s, t); }
    function md5hh(a, b, c, d, x, s, t) { return md5cmn(b ^ c ^ d, a, b, x, s, t); }
    function md5ii(a, b, c, d, x, s, t) { return md5cmn(c ^ (b | ~d), a, b, x, s, t); }

    function str2binl(str) {
      var bin = [];
      var mask = (1 << 8) - 1;
      var len = str.length * 8;
      for (var i = 0; i < len; i += 8) {
        bin[i >> 5] |= (str.charCodeAt(i / 8) & mask) << (i % 32);
      }
      return bin;
    }
    function binl2hex(binarray) {
      var hexTab = '0123456789abcdef';
      var str = '';
      for (var i = 0; i < binarray.length * 4; i++) {
        str += hexTab.charAt((binarray[i >> 2] >> ((i % 4) * 8 + 4)) & 0xF) +
               hexTab.charAt((binarray[i >> 2] >> ((i % 4) * 8)) & 0xF);
      }
      return str;
    }
    function binlMD5(x, len) {
      x[len >> 5] |= 0x80 << (len % 32);
      x[(((len + 64) >>> 9) << 4) + 14] = len;
      var a = 1732584193, b = -271733879, c = -1732584194, d = 271733878;
      for (var i = 0; i < x.length; i += 16) {
        var olda = a, oldb = b, oldc = c, oldd = d;

        a = md5ff(a, b, c, d, x[i], 7, -680876936);
        d = md5ff(d, a, b, c, x[i + 1], 12, -389564586);
        c = md5ff(c, d, a, b, x[i + 2], 17, 606105819);
        b = md5ff(b, c, d, a, x[i + 3], 22, -1044525330);
        a = md5ff(a, b, c, d, x[i + 4], 7, -176418897);
        d = md5ff(d, a, b, c, x[i + 5], 12, 1200080426);
        c = md5ff(c, d, a, b, x[i + 6], 17, -1473231341);
        b = md5ff(b, c, d, a, x[i + 7], 22, -45705983);
        a = md5ff(a, b, c, d, x[i + 8], 7, 1770035416);
        d = md5ff(d, a, b, c, x[i + 9], 12, -1958414417);
        c = md5ff(c, d, a, b, x[i + 10], 17, -42063);
        b = md5ff(b, c, d, a, x[i + 11], 22, -1990404162);
        a = md5ff(a, b, c, d, x[i + 12], 7, 1804603682);
        d = md5ff(d, a, b, c, x[i + 13], 12, -40341101);
        c = md5ff(c, d, a, b, x[i + 14], 17, -1502002290);
        b = md5ff(b, c, d, a, x[i + 15], 22, 1236535329);

        a = md5gg(a, b, c, d, x[i + 1], 5, -165796510);
        d = md5gg(d, a, b, c, x[i + 6], 9, -1069501632);
        c = md5gg(c, d, a, b, x[i + 11], 14, 643717713);
        b = md5gg(b, c, d, a, x[i], 20, -373897302);
        a = md5gg(a, b, c, d, x[i + 5], 5, -701558691);
        d = md5gg(d, a, b, c, x[i + 10], 9, 38016083);
        c = md5gg(c, d, a, b, x[i + 15], 14, -660478335);
        b = md5gg(b, c, d, a, x[i + 4], 20, -405537848);
        a = md5gg(a, b, c, d, x[i + 9], 5, 568446438);
        d = md5gg(d, a, b, c, x[i + 14], 9, -1019803690);
        c = md5gg(c, d, a, b, x[i + 3], 14, -187363961);
        b = md5gg(b, c, d, a, x[i + 8], 20, 1163531501);
        a = md5gg(a, b, c, d, x[i + 13], 5, -1444681467);
        d = md5gg(d, a, b, c, x[i + 2], 9, -51403784);
        c = md5gg(c, d, a, b, x[i + 7], 14, 1735328473);
        b = md5gg(b, c, d, a, x[i + 12], 20, -1926607734);

        a = md5hh(a, b, c, d, x[i + 5], 4, -378558);
        d = md5hh(d, a, b, c, x[i + 8], 11, -2022574463);
        c = md5hh(c, d, a, b, x[i + 11], 16, 1839030562);
        b = md5hh(b, c, d, a, x[i + 14], 23, -35309556);
        a = md5hh(a, b, c, d, x[i + 1], 4, -1530992060);
        d = md5hh(d, a, b, c, x[i + 4], 11, 1272893353);
        c = md5hh(c, d, a, b, x[i + 7], 16, -155497632);
        b = md5hh(b, c, d, a, x[i + 10], 23, -1094730640);
        a = md5hh(a, b, c, d, x[i + 13], 4, 681279174);
        d = md5hh(d, a, b, c, x[i], 11, -358537222);
        c = md5hh(c, d, a, b, x[i + 3], 16, -722521979);
        b = md5hh(b, c, d, a, x[i + 6], 23, 76029189);
        a = md5hh(a, b, c, d, x[i + 9], 4, -640364487);
        d = md5hh(d, a, b, c, x[i + 12], 11, -421815835);
        c = md5hh(c, d, a, b, x[i + 15], 16, 530742520);
        b = md5hh(b, c, d, a, x[i + 2], 23, -995338651);

        a = md5ii(a, b, c, d, x[i], 6, -198630844);
        d = md5ii(d, a, b, c, x[i + 7], 10, 1126891415);
        c = md5ii(c, d, a, b, x[i + 14], 15, -1416354905);
        b = md5ii(b, c, d, a, x[i + 5], 21, -57434055);
        a = md5ii(a, b, c, d, x[i + 12], 6, 1700485571);
        d = md5ii(d, a, b, c, x[i + 3], 10, -1894986606);
        c = md5ii(c, d, a, b, x[i + 10], 15, -1051523);
        b = md5ii(b, c, d, a, x[i + 1], 21, -2054922799);
        a = md5ii(a, b, c, d, x[i + 8], 6, 1873313359);
        d = md5ii(d, a, b, c, x[i + 15], 10, -30611744);
        c = md5ii(c, d, a, b, x[i + 6], 15, -1560198380);
        b = md5ii(b, c, d, a, x[i + 13], 21, 1309151649);
        a = md5ii(a, b, c, d, x[i + 4], 6, -145523070);
        d = md5ii(d, a, b, c, x[i + 11], 10, -1120210379);
        c = md5ii(c, d, a, b, x[i + 2], 15, 718787259);
        b = md5ii(b, c, d, a, x[i + 9], 21, -343485551);

        a = safeAdd(a, olda);
        b = safeAdd(b, oldb);
        c = safeAdd(c, oldc);
        d = safeAdd(d, oldd);
      }
      return [a, b, c, d];
    }
    return binl2hex(binlMD5(str2binl(string), string.length * 8));
  }

  /* ============================================================
   * 4. WBI 签名
   * ============================================================ */
  var MIXIN_KEY_ENC_TAB = [
    46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
    33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
    61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
    36, 20, 34, 44, 52
  ];

  function getMixinKey(orig) {
    return MIXIN_KEY_ENC_TAB.map(function (n) { return orig[n]; }).join('').slice(0, 32);
  }

  function encWbi(params, imgKey, subKey) {
    var mixinKey = getMixinKey(imgKey + subKey);
    var wts = Math.round(Date.now() / 1000);
    var chrFilter = /[!'()*]/g;
    var p = {};
    for (var k in params) p[k] = params[k];
    p.wts = String(wts);
    var query = Object.keys(p).sort().map(function (key) {
      var v = p[key];
      var s = (v == null) ? '' : (typeof v === 'object' ? JSON.stringify(v) : String(v));
      s = s.replace(chrFilter, '');
      return encodeURIComponent(key) + '=' + encodeURIComponent(s);
    }).join('&');
    var wRid = md5(query + mixinKey);
    return query + '&w_rid=' + wRid;
  }

  /* ============================================================
   * 5. API 请求
   * ============================================================ */
  function apiFetch(url, opts) {
    opts = opts || {};
    opts.credentials = 'include';
    return fetch(url, opts).then(function (res) {
      return res.json();
    }).then(function (json) {
      if (json.code !== 0) {
        var err = new Error('code ' + json.code);
        err.code = json.code;
        err.messageText = json.message || '';
        throw err;
      }
      return json.data;
    });
  }

  var wbiCache = { img: '', sub: '', ts: 0 };
  function getWbiKeys() {
    if (wbiCache.img && (Date.now() - wbiCache.ts < 20 * 3600 * 1000)) {
      return Promise.resolve(wbiCache);
    }
    return apiFetch('https://api.bilibili.com/x/web-interface/nav').then(function (data) {
      var img = ((data.wbi_img && data.wbi_img.img_url) || '').split('/').pop().split('.')[0];
      var sub = ((data.wbi_img && data.wbi_img.sub_url) || '').split('/').pop().split('.')[0];
      wbiCache = { img: img, sub: sub, ts: Date.now() };
      return wbiCache;
    });
  }

  function fetchRecommend(idx) {
    return getWbiKeys().then(function (keys) {
      var params = {
        fresh_type: '3',
        ps: '20',
        fresh_idx: String(idx),
        fresh_idx_1h: String(idx),
        web_location: '1430650',
        feed_version: 'V8',
        y_num: '5'
      };
      var query = encWbi(params, keys.img, keys.sub);
      return apiFetch('https://api.bilibili.com/x/web-interface/wbi/index/top/feed/rcmd?' + query)
        .then(function (data) { return (data && data.item) || []; });
    });
  }

  function fetchFollowing(offset) {
    var params = new URLSearchParams({
      type: 'video',
      features: 'itemOpusStyle'
    });
    if (offset) params.set('offset', offset);
    return apiFetch('https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/all?' + params.toString());
  }

  function fetchHistory() {
    return apiFetch('https://api.bilibili.com/x/web-interface/history/cursor?max=0&view_at=0&business=')
      .then(function (data) {
        var list = (data && data.list) || [];
        return list.map(function (i) { return i.history && i.history.bvid; }).filter(Boolean);
      })
      .catch(function () { return []; });
  }

  /* ============================================================
   * 6. 布局 CSS
   * ============================================================ */
  var CSS = [
    'html, body { overflow: hidden !important; height: 100% !important; }',
    '#bp-app { position: fixed; left: 0; right: 0; bottom: 0; z-index: 950;',
    '  display: flex; background: #f6f7f8; box-sizing: border-box;',
    '  font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif; }',
    '#bp-app, #bp-app * { box-sizing: border-box; }',
    '.bp-col { width: 50%; height: 100%; overflow-y: auto; overflow-x: hidden;',
    '  display: flex; flex-direction: column; background: #f6f7f8; }',
    '.bp-divider { flex: 0 0 1px; background: #e3e5e7; }',
    '.bp-col-head { position: sticky; top: 0; z-index: 6; background: #fff;',
    '  padding: 11px 16px; display: flex; align-items: center; justify-content: space-between;',
    '  border-bottom: 1px solid #e3e5e7; }',
    '.bp-col-title { font-size: 16px; font-weight: 600; color: #18191c; }',
    '.bp-col-actions { display: flex; gap: 8px; }',
    '.bp-col-body { padding: 14px 16px 40px; display: grid;',
    '  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 14px; align-content: start; }',
    '.bp-cardwrap { position: relative; }',
    '.bp-card { display: block; text-decoration: none; color: inherit; background: #fff;',
    '  border-radius: 6px; overflow: hidden; box-shadow: none;',
    '  transition: transform .12s ease, box-shadow .12s ease; }',
    '.bp-card:hover { transform: translateY(-2px); box-shadow: 0 6px 16px rgba(0,0,0,.08); }',
    '.bp-cover { position: relative; aspect-ratio: 16/9; background: #e3e5e7; overflow: hidden; }',
    '.bp-cover img { width: 100%; height: 100%; object-fit: cover; display: block; }',
    '.bp-dur { position: absolute; right: 6px; bottom: 6px; background: rgba(0,0,0,.7); color: #fff;',
    '  font-size: 12px; line-height: 1; padding: 3px 5px; border-radius: 4px; }',
    '.bp-info { padding: 8px 10px 10px; }',
    '.bp-title { font-size: 14px; color: #18191c; line-height: 1.4; height: 2.8em; overflow: hidden;',
    '  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; word-break: break-word; }',
    '.bp-up { font-size: 12px; color: #9499a0; margin-top: 5px; overflow: hidden;',
    '  text-overflow: ellipsis; white-space: nowrap; }',
    '.bp-stat { font-size: 12px; color: #9499a0; margin-top: 2px; }',
    '.bp-acts { position: absolute; top: 6px; right: 6px; display: flex; gap: 4px;',
    '  opacity: 0; transition: opacity .12s ease; }',
    '.bp-cardwrap:hover .bp-acts { opacity: 1; }',
    '.bp-btn { background: rgba(0,0,0,.62); color: #fff; border: none; border-radius: 4px;',
    '  padding: 3px 6px; font-size: 11px; cursor: pointer; line-height: 1.3; }',
    '.bp-btn:hover { background: #fb7299; }',
    '.bp-btn-ghost { background: #fff; color: #61666d; border: 1px solid #e3e5e7;',
    '  border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; }',
    '.bp-btn-ghost:hover { color: #fb7299; border-color: #fb7299; }',
    '.bp-author { display: flex; align-items: center; gap: 6px; font-size: 12px; color: #61666d;',
    '  margin-top: 5px; overflow: hidden; }',
    '.bp-author img { width: 20px; height: 20px; border-radius: 50%; object-fit: cover; flex: 0 0 20px; }',
    '.bp-author span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '.bp-time { color: #9499a0; font-size: 12px; margin-top: 3px; }',
    '.bp-desc { font-size: 13px; color: #18191c; white-space: pre-wrap; word-break: break-word;',
    '  line-height: 1.5; margin: 4px 0; display: -webkit-box; -webkit-line-clamp: 4;',
    '  -webkit-box-orient: vertical; overflow: hidden; }',
    '.bp-thumbs { display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px; margin-top: 6px; }',
    '.bp-thumbs img { width: 100%; aspect-ratio: 1/1; object-fit: cover; border-radius: 4px; }',
    '.bp-kind-tag { font-size: 11px; color: #00aeec; border: 1px solid #00aeec; border-radius: 3px;',
    '  padding: 0 4px; margin-right: 6px; vertical-align: 1px; }',
    '.bp-status { padding: 48px 12px; text-align: center; color: #9499a0; font-size: 14px; grid-column: 1 / -1; }',
    '.bp-status a { color: #00aeec; text-decoration: none; }',
    '.bp-spinner { display: inline-block; width: 18px; height: 18px; border: 2px solid #e3e5e7;',
    '  border-top-color: #00aeec; border-radius: 50%; animation: bp-spin .8s linear infinite;',
    '  vertical-align: -4px; margin-right: 8px; }',
    '@keyframes bp-spin { to { transform: rotate(360deg); } }',
    '.bp-modal-mask { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 9999;',
    '  display: flex; align-items: center; justify-content: center; }',
    '.bp-modal { background: #fff; border-radius: 10px; width: 500px; max-width: 92vw; max-height: 82vh;',
    '  display: flex; flex-direction: column; overflow: hidden; }',
    '.bp-modal-head { padding: 14px 16px; border-bottom: 1px solid #eee; display: flex;',
    '  align-items: center; justify-content: space-between; font-size: 15px; font-weight: 600; }',
    '.bp-modal-close { border: none; background: none; font-size: 20px; cursor: pointer; color: #9499a0; }',
    '.bp-modal-body { overflow-y: auto; padding: 12px 16px; }',
    '.bp-modal-item { display: flex; align-items: center; justify-content: space-between;',
    '  padding: 9px 0; border-bottom: 1px solid #f1f2f3; font-size: 13px; gap: 10px; }',
    '.bp-modal-item .bp-modal-name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #18191c; }',
    '.bp-modal-item .bp-modal-sub { color: #9499a0; font-size: 12px; }',
    '.bp-empty { padding: 20px 0; text-align: center; color: #9499a0; font-size: 13px; }',
    '.bp-modal-foot { padding: 12px 16px; border-top: 1px solid #eee; display: flex; gap: 10px; justify-content: flex-end; }'
  ].join('\n');

  function injectStyle() {
    var style = document.createElement('style');
    style.id = 'bp-home-style';
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }
  injectStyle(); // 尽早注入，尽早锁定页面滚动

  /* ============================================================
   * 7. 卡片渲染
   * ============================================================ */
  function rcmdCardHTML(it) {
    var bvid = it.bvid;
    var mid = String(it.owner && it.owner.mid);
    var name = (it.owner && it.owner.name) || '';
    return '' +
      '<div class="bp-cardwrap" data-src="rcmd" data-bvid="' + esc(bvid) + '" data-mid="' + esc(mid) + '" data-name="' + esc(name) + '">' +
        '<a class="bp-card" href="https://www.bilibili.com/video/' + esc(bvid) + '" target="_blank" rel="noopener noreferrer">' +
          '<div class="bp-cover">' +
            '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(coverUrl(it.pic)) + '" alt="">' +
            (it.duration ? '<span class="bp-dur">' + esc(fmtDuration(it.duration)) + '</span>' : '') +
          '</div>' +
          '<div class="bp-info">' +
            '<div class="bp-title">' + esc(it.title) + '</div>' +
            '<div class="bp-up">' + esc(name) + '</div>' +
            '<div class="bp-stat">' + fmtNum(it.stat && it.stat.view) + '播放</div>' +
          '</div>' +
        '</a>' +
        '<div class="bp-acts">' +
          '<button class="bp-btn" data-act="block-video" title="拉黑此视频">🚫 视频</button>' +
          '<button class="bp-btn" data-act="block-up" title="拉黑此 UP 主">🚫 UP主</button>' +
        '</div>' +
      '</div>';
  }

  function normalizeDynamic(item) {
    var modules = item.modules || {};
    var author = modules.module_author || {};
    var dyn = modules.module_dynamic || {};
    var major = dyn.major || {};
    var id = item.id_str || item.id || '';
    var mid = String(author.mid || '');
    var name = author.name || '';
    var face = author.face || '';
    var pubTime = fmtTime(author.pub_ts || author.pub_time);
    var text = (dyn.desc && dyn.desc.text) || '';

    var kind = 'text';
    var video = null;
    var images = [];
    var jumpUrl = 'https://t.bilibili.com/' + id;
    var kindTag = '';

    var t = major.type;
    if (t === 'MAJOR_TYPE_ARCHIVE' && major.archive) {
      var a = major.archive;
      kind = 'video';
      kindTag = '视频';
      video = {
        bvid: a.bvid, aid: a.aid, title: a.title, cover: a.cover,
        duration: a.duration_text || '',
        play: (a.stat && a.stat.play != null) ? a.stat.play : '',
        danmaku: (a.stat && a.stat.danmaku != null) ? a.stat.danmaku : ''
      };
      jumpUrl = 'https://www.bilibili.com/video/' + a.bvid;
    } else if (t === 'MAJOR_TYPE_DRAW' && major.draw) {
      kind = 'image'; kindTag = '图片';
      images = (major.draw.items || []).map(function (x) { return x.src; });
    } else if (t === 'MAJOR_TYPE_OPUS' && major.opus) {
      kind = 'opus'; kindTag = '图文';
      images = (major.opus.pics || []).map(function (x) { return x.url; });
      var sum = major.opus.summary && major.opus.summary.text ? major.opus.summary.text : '';
      if (major.opus.title) sum = (sum ? sum + '\n' : '') + major.opus.title;
      if (sum) text = sum;
    } else if (t === 'MAJOR_TYPE_COMMON' && major.common) {
      kind = 'common'; kindTag = '普通动态';
    } else if (t === 'MAJOR_TYPE_ARTICLE' && major.article) {
      kind = 'article'; kindTag = '专栏';
      var ar = major.article;
      video = { title: ar.title, cover: (ar.covers && ar.covers[0]) || '' };
      jumpUrl = ar.jump_url || 'https://www.bilibili.com/read/' + ar.id;
    }

    // 转发动态：仅解析其原动态内容；左列只渲染视频投稿，转发类动态本身不展示
    var forward = null;
    if (item.type === 'DYNAMIC_TYPE_FORWARD' && item.orig) {
      var o = normalizeDynamic(item.orig);
      kind = 'forward'; kindTag = '转发';
      forward = o;
      if (o.video) video = o.video;
      if (o.images.length) images = o.images;
    }

    return {
      id: id, mid: mid, name: name, face: face, pubTime: pubTime,
      kind: kind, kindTag: kindTag, video: video, images: images,
      text: text, jumpUrl: jumpUrl, forward: forward
    };
  }

  function followCardHTML(d) {
    var header = '' +
      '<div class="bp-author">' +
        '<img referrerpolicy="no-referrer" src="' + esc(coverUrl(d.face)) + '" alt="">' +
        '<span>' + esc(d.name) + '</span>' +
      '</div>';

    if (d.kind === 'video' && d.video) {
      var v = d.video;
      var statParts = [];
      if (v.play) statParts.push(fmtNum(v.play) + '播放');
      if (v.danmaku) statParts.push(fmtNum(v.danmaku) + '弹幕');
      var statLine = statParts.length ? '<div class="bp-stat">' + statParts.join(' · ') + '</div>' : '';
      return '' +
        '<div class="bp-cardwrap" data-src="follow">' +
          '<a class="bp-card" href="' + esc(d.jumpUrl) + '" target="_blank" rel="noopener noreferrer">' +
            '<div class="bp-cover">' +
              '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(coverUrl(v.cover)) + '" alt="">' +
              (v.duration ? '<span class="bp-dur">' + esc(v.duration) + '</span>' : '') +
            '</div>' +
            '<div class="bp-info">' +
              '<div class="bp-title"><span class="bp-kind-tag">' + esc(d.kindTag) + '</span>' + esc(v.title) + '</div>' +
              header +
              statLine +
              '<div class="bp-time">' + esc(d.pubTime) + '</div>' +
            '</div>' +
          '</a>' +
        '</div>';
    }

    // 非视频动态（图文 / 专栏 / 文本等）——左列当前只渲染视频，此分支作为兜底暂不展示
    var body = '';
    if (d.kind === 'article' && d.video && d.video.cover) {
      body += '<div class="bp-cover"><img loading="lazy" referrerpolicy="no-referrer" src="' + esc(coverUrl(d.video.cover)) + '" alt=""></div>';
    }
    if (d.images && d.images.length) {
      body += '<div class="bp-thumbs">' +
        d.images.slice(0, 9).map(function (src) {
          return '<img loading="lazy" referrerpolicy="no-referrer" src="' + esc(coverUrl(src)) + '" alt="">';
        }).join('') +
        '</div>';
    }
    var title = '';
    if (d.kind === 'article' && d.video && d.video.title) title = d.video.title;
    var text = d.text || title || '';
    var tag = d.kindTag || '动态';
    if (d.forward && d.forward.text) text = (text ? text + '\n' : '') + '↪ ' + d.forward.text;

    return '' +
      '<div class="bp-cardwrap" data-src="follow">' +
        '<a class="bp-card" href="' + esc(d.jumpUrl) + '" target="_blank" rel="noopener noreferrer">' +
          '<div class="bp-info">' +
            header +
            '<div class="bp-desc"><span class="bp-kind-tag">' + esc(tag) + '</span>' + esc(text) + '</div>' +
            body +
            '<div class="bp-time">' + esc(d.pubTime) + '</div>' +
          '</div>' +
        '</a>' +
      '</div>';
  }

  /* ============================================================
   * 8. 应用骨架
   * ============================================================ */
  var appEl, followCol, followBody, rcmdCol, rcmdBody;

  function buildApp() {
    appEl = document.createElement('div');
    appEl.id = 'bp-app';
    appEl.innerHTML = '' +
      '<section class="bp-col bp-col-follow">' +
        '<div class="bp-col-head">' +
          '<span class="bp-col-title">关注更新</span>' +
          '<div class="bp-col-actions"><button class="bp-btn-ghost" data-refresh="follow">刷新</button></div>' +
        '</div>' +
        '<div class="bp-col-body bp-follow-body"></div>' +
      '</section>' +
      '<div class="bp-divider"></div>' +
      '<section class="bp-col bp-col-rcmd">' +
        '<div class="bp-col-head">' +
          '<span class="bp-col-title">推荐视频</span>' +
          '<div class="bp-col-actions">' +
            '<button class="bp-btn-ghost" data-manage="blocklist">黑名单</button>' +
            '<button class="bp-btn-ghost" data-refresh="rcmd">刷新</button>' +
          '</div>' +
        '</div>' +
        '<div class="bp-col-body bp-rcmd-body"></div>' +
      '</section>';

    document.body.appendChild(appEl);
    followCol = appEl.querySelector('.bp-col-follow');
    followBody = appEl.querySelector('.bp-follow-body');
    rcmdCol = appEl.querySelector('.bp-col-rcmd');
    rcmdBody = appEl.querySelector('.bp-rcmd-body');

    layoutTop();
    bindEvents();
    wireScroll(followCol, loadFollowing);
    wireScroll(rcmdCol, loadRecommend);
  }

  function computeHeaderBottom() {
    var selectors = ['.bili-header', '.bili-header__channel', '.bili-header__bar', '#biliMainHeader'];
    var bottom = 0;
    for (var i = 0; i < selectors.length; i++) {
      var el = document.querySelector(selectors[i]);
      if (!el) continue;
      var r = el.getBoundingClientRect();
      if (r.bottom > 0 && r.bottom < 300 && r.bottom > bottom) bottom = r.bottom;
    }
    return bottom > 0 ? bottom : 64;
  }

  function layoutTop() {
    if (!appEl) return;
    appEl.style.top = computeHeaderBottom() + 'px';
  }

  /* ============================================================
   * 9. 状态提示
   * ============================================================ */
  function statusHTML(type, msg) {
    if (type === 'loading') {
      return '<div class="bp-status"><span class="bp-spinner"></span>加载中…</div>';
    }
    if (type === 'end') {
      return '<div class="bp-status">已经到底啦</div>';
    }
    if (type === 'need-login') {
      return '<div class="bp-status">需要登录后才能查看关注动态<br><a href="https://passport.bilibili.com/login" target="_blank" rel="noopener">点此登录</a></div>';
    }
    if (type === 'error') {
      return '<div class="bp-status">加载失败：' + esc(msg || '未知错误') + '</div>';
    }
    if (type === 'empty') {
      return '<div class="bp-status">暂无内容</div>';
    }
    return '';
  }

  function clearStatus(body) {
    var s = body.querySelector('.bp-status');
    if (s) s.remove();
  }

  function setStatus(body, type, msg) {
    clearStatus(body);
    var div = document.createElement('div');
    div.innerHTML = statusHTML(type, msg);
    body.appendChild(div.firstChild);
  }

  /* ============================================================
   * 10. 关注更新（左列，仅视频，无限滚动）
   * ============================================================ */
  var followOffset = '';
  var followHasMore = true;
  var followLoading = false;

  function loadFollowing() {
    if (followLoading || !followHasMore) return Promise.resolve();
    followLoading = true;
    setStatus(followBody, 'loading');
    return fetchFollowing(followOffset).then(function (data) {
      clearStatus(followBody);
      followHasMore = data.has_more !== false;
      followOffset = data.offset || '';
      var items = data.items || [];
      renderFollowing(items);
      if (!items.length && !followHasMore) {
        if (!followBody.children.length) setStatus(followBody, 'empty');
        else setStatus(followBody, 'end');
      } else if (!followHasMore) {
        setStatus(followBody, 'end');
      }
    }).catch(function (e) {
      followHasMore = false;
      setStatus(followBody, e.code === -101 ? 'need-login' : 'error', e.messageText);
    }).finally(function () {
      followLoading = false;
    });
  }

  function renderFollowing(items) {
    var html = items.map(function (item) {
      var d = normalizeDynamic(item);
      return (d.kind === 'video' && d.video) ? followCardHTML(d) : '';
    }).join('');
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    while (tmp.firstChild) followBody.appendChild(tmp.firstChild);
  }

  function refreshFollowing() {
    followOffset = '';
    followHasMore = true;
    followBody.innerHTML = '';
    loadFollowing();
  }

  /* ============================================================
   * 11. 推荐视频（右列，无限滚动 + 过滤）
   * ============================================================ */
  var rcmdIdx = 1;
  var rcmdLoading = false;
  var rcmdEmptyStreak = 0;
  var seenRcmd = new Set();

  function isFiltered(it) {
    var bvid = it.bvid;
    var mid = String(it.owner && it.owner.mid);
    if (!bvid) return true;
    if (seenRcmd.has(bvid)) return true;
    if (watched.has(bvid)) return true;
    if (blockedVideos.has(bvid)) return true;
    if (blockedUpsSet.has(mid)) return true;
    return false;
  }

  function loadRecommend() {
    if (rcmdLoading) return Promise.resolve();
    rcmdLoading = true;
    setStatus(rcmdBody, 'loading');
    return fetchRecommend(rcmdIdx).then(function (items) {
      clearStatus(rcmdBody);
      rcmdIdx += 1;
      var fresh = items.filter(function (it) { return !isFiltered(it); });
      fresh.forEach(function (it) { seenRcmd.add(it.bvid); });
      renderRecommend(fresh);

      if (items.length === 0) {
        rcmdEmptyStreak = 99;
        setStatus(rcmdBody, 'end');
      } else if (fresh.length === 0) {
        rcmdEmptyStreak += 1;
        if (rcmdEmptyStreak > 5) setStatus(rcmdBody, 'end');
        else setTimeout(loadRecommend, 0); // 全部被过滤，继续拉下一页（等 finally 释放锁）
      } else {
        rcmdEmptyStreak = 0;
      }
    }).catch(function (e) {
      setStatus(rcmdBody, 'error', e.messageText);
    }).finally(function () {
      rcmdLoading = false;
    });
  }

  function renderRecommend(items) {
    var html = items.map(rcmdCardHTML).join('');
    var tmp = document.createElement('div');
    tmp.innerHTML = html;
    while (tmp.firstChild) rcmdBody.appendChild(tmp.firstChild);
  }

  function refreshRecommend() {
    rcmdIdx = 1;
    rcmdEmptyStreak = 0;
    seenRcmd = new Set();
    rcmdBody.innerHTML = '';
    loadRecommend();
  }

  /* ============================================================
   * 12. 无限滚动监听
   * ============================================================ */
  function wireScroll(scrollEl, onLoadMore) {
    scrollEl.addEventListener('scroll', function () {
      var s = scrollEl;
      if (s.scrollHeight - s.scrollTop - s.clientHeight < 400) {
        onLoadMore();
      }
    });
  }

  /* ============================================================
   * 13. 拉黑 / 观看 逻辑
   * ============================================================ */
  function addBlockedUp(mid, name) {
    mid = String(mid);
    if (blockedUpsSet.has(mid)) return;
    blockedUps.push({ mid: mid, name: name || '' });
    blockedUpsSet.add(mid);
    LS.set(STORE_BLOCK_U, blockedUps);
  }

  function removeBlockedUp(mid) {
    mid = String(mid);
    blockedUps = blockedUps.filter(function (u) { return u.mid !== mid; });
    blockedUpsSet.delete(mid);
    LS.set(STORE_BLOCK_U, blockedUps);
  }

  function removeRcmdCardsBy(match) {
    var nodes = rcmdBody.querySelectorAll('.bp-cardwrap[data-src="rcmd"]');
    for (var i = 0; i < nodes.length; i++) {
      if (match(nodes[i])) nodes[i].remove();
    }
  }

  function onCardClick(e) {
    var link = e.target.closest('a.bp-card');
    if (!link) return;
    var wrap = link.closest('.bp-cardwrap');
    if (!wrap) return;
    if (wrap.dataset.src === 'rcmd') {
      var bvid = wrap.dataset.bvid;
      if (bvid) {
        watched.add(bvid);
        LS.set(STORE_WATCHED, Array.from(watched));
        wrap.remove(); // 观看过的立即从推荐列表消失
      }
    }
    // 不阻止默认行为，保证 target=_blank 新标签页打开
  }

  function onAct(e) {
    var btn = e.target.closest('button[data-act]');
    if (!btn) return;
    e.preventDefault();
    e.stopPropagation();
    var wrap = btn.closest('.bp-cardwrap');
    if (!wrap) return;
    var act = btn.dataset.act;

    if (act === 'block-video') {
      var bvid = wrap.dataset.bvid;
      if (bvid) {
        blockedVideos.add(bvid);
        LS.set(STORE_BLOCK_V, Array.from(blockedVideos));
        removeRcmdCardsBy(function (n) { return n.dataset.bvid === bvid; });
      }
    } else if (act === 'block-up') {
      var mid = wrap.dataset.mid;
      var name = wrap.dataset.name || '';
      if (mid) {
        addBlockedUp(mid, name);
        removeRcmdCardsBy(function (n) { return n.dataset.mid === mid; });
      }
    }
  }

  /* ============================================================
   * 14. 黑名单管理弹窗
   * ============================================================ */
  function openBlacklist() {
    var mask = document.createElement('div');
    mask.className = 'bp-modal-mask';

    var videoItems = Array.from(blockedVideos).map(function (bvid) {
      return '<div class="bp-modal-item">' +
        '<span class="bp-modal-name">' + esc(bvid) + ' <span class="bp-modal-sub">视频</span></span>' +
        '<button class="bp-btn-ghost" data-unblock-video="' + esc(bvid) + '">解除</button>' +
        '</div>';
    }).join('');

    var upItems = blockedUps.map(function (u) {
      return '<div class="bp-modal-item">' +
        '<span class="bp-modal-name">' + esc(u.name || u.mid) + ' <span class="bp-modal-sub">UP主 · ' + esc(u.mid) + '</span></span>' +
        '<button class="bp-btn-ghost" data-unblock-up="' + esc(u.mid) + '">解除</button>' +
        '</div>';
    }).join('');

    var bodyHtml = (videoItems || upItems)
      ? videoItems + upItems
      : '<div class="bp-empty">黑名单为空</div>';

    mask.innerHTML = '' +
      '<div class="bp-modal">' +
        '<div class="bp-modal-head">黑名单管理 <button class="bp-modal-close" data-close>&times;</button></div>' +
        '<div class="bp-modal-body">' + bodyHtml + '</div>' +
        '<div class="bp-modal-foot">' +
          '<span style="flex:1;font-size:12px;color:#9499a0;">解除后点击「刷新」使推荐列表重新生效</span>' +
          '<button class="bp-btn-ghost" data-close>关闭</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(mask);

    mask.addEventListener('click', function (e) {
      if (e.target === mask) { mask.remove(); return; }
      var close = e.target.closest('[data-close]');
      if (close) { mask.remove(); return; }
      var uv = e.target.closest('[data-unblock-video]');
      if (uv) {
        var bv = uv.getAttribute('data-unblock-video');
        blockedVideos.delete(bv);
        LS.set(STORE_BLOCK_V, Array.from(blockedVideos));
        uv.closest('.bp-modal-item').remove();
        return;
      }
      var uu = e.target.closest('[data-unblock-up]');
      if (uu) {
        var mid = uu.getAttribute('data-unblock-up');
        removeBlockedUp(mid);
        uu.closest('.bp-modal-item').remove();
        return;
      }
    });
  }

  /* ============================================================
   * 15. 事件绑定
   * ============================================================ */
  function bindEvents() {
    document.addEventListener('click', onCardClick);
    document.addEventListener('click', onAct);

    appEl.addEventListener('click', function (e) {
      var refresh = e.target.closest('[data-refresh]');
      if (refresh) {
        if (refresh.getAttribute('data-refresh') === 'follow') refreshFollowing();
        else refreshRecommend();
        return;
      }
      var manage = e.target.closest('[data-manage]');
      if (manage) openBlacklist();
    });

    window.addEventListener('resize', layoutTop);
  }

  /* ============================================================
   * 16. 等待头部渲染完成后初始化
   * ============================================================ */
  function waitForHeader() {
    return new Promise(function (resolve) {
      var tries = 0;
      function check() {
        var h = document.querySelector('.bili-header') || document.querySelector('#biliMainHeader');
        if (h && h.getBoundingClientRect().height > 20) {
          resolve();
          return;
        }
        tries++;
        if (tries > 200) { resolve(); return; } // 约 10s 后兜底
        setTimeout(check, 50);
      }
      if (document.body) check();
      else {
        var obs = new MutationObserver(function () {
          if (document.body) { obs.disconnect(); check(); }
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
      }
    });
  }

  function init() {
    waitForHeader().then(function () {
      buildApp();
      loadFollowing();
      loadRecommend();
      // 预加载观看历史，让「观看过的不再出现」更准确
      fetchHistory().then(function (bvids) {
        var changed = false;
        bvids.forEach(function (b) {
          if (b && !watched.has(b)) { watched.add(b); changed = true; }
        });
        if (changed) {
          LS.set(STORE_WATCHED, Array.from(watched));
          removeRcmdCardsBy(function (n) { return watched.has(n.dataset.bvid); });
        }
      });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
