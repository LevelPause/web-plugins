// NGA 对话视图集成测试：用真实 Cookie 拉取 read.php JSON，验证解析/分页/回复关系逻辑。
// 需要在 GitHub Secrets 中配置 NGA_COOKIE 与 NGA_TID；未配置时自动跳过（exit 0）。
// 注意：不能加 'use strict'——顶部 eval 提取函数依赖非严格模式的作用域提升。
const { readFileSync } = require('node:fs');
const path = require('node:path');

const COOKIE = process.env.NGA_COOKIE || '';
const TID = process.env.NGA_TID || '';
const BASE = process.env.NGA_BASE || 'https://bbs.nga.cn';

if (!COOKIE || !TID) {
  console.log('SKIP: 未配置 NGA_COOKIE / NGA_TID，跳过集成测试');
  process.exit(0);
}

// Cookie 提示：passport 登录通常含 ngaPassportUid/ngaPassportCid，但不同登录方式可能不同。
// 不硬性阻断，继续请求以拿到 NGA 的真实响应体（403 时打印具体错误）。
if (!/ngapassportuid=/i.test(COOKIE)) {
  console.log('WARN: Cookie 未含 ngaPassportUid，可能未登录或复制不完整');
}
if (!/ngapassportcid=/i.test(COOKIE)) {
  console.log('WARN: Cookie 未含 ngaPassportCid —— 它是 HttpOnly 鉴权 Cookie，document.cookie 拿不到；');
  console.log('      请从 DevTools Network 标签复制请求头里完整的 Cookie（含 HttpOnly），否则会 403');
}

// 从 userscript 提取纯函数（这些函数没有 DOM 依赖，可在 Node 里跑）
const src = readFileSync(path.join(__dirname, '..', 'nga-post-dialogue.user.js'), 'utf8');
function grab(name) {
  const a = src.indexOf('function ' + name + '(');
  if (a < 0) throw new Error('未找到函数 ' + name);
  const b = src.indexOf('\n  /* ====', a);
  return src.slice(a, b);
}
// 顶层直接 eval（非严格模式下函数会提升到当前作用域）
eval(grab('unescapeEntities'));
eval(grab('extractTargetsFromUbb'));
eval(grab('previewFromUbb'));
eval(grab('locateData'));
eval(grab('sanitizeJson'));
eval(grab('parseNgaJson'));
eval(grab('extractFloorsFromJson'));
eval(grab('buildTree'));

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

async function fetchPage(page) {
  const url = BASE + '/read.php?tid=' + TID + '&page=' + page + '&__output=11';
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {
        'Cookie': COOKIE,
        'User-Agent': UA,
        'Accept': 'application/json, text/plain, */*',
        'Referer': 'https://bbs.nga.cn/'
      },
      signal: ctrl.signal
    });
    if (!res.ok) {
      const body = (await res.text()).replace(/\s+/g, ' ').slice(0, 300);
      throw new Error('HTTP ' + res.status + ': ' + body);
    }
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

function parsePage(text) {
  const data = parseNgaJson(text);
  return extractFloorsFromJson(data);
}

(async () => {
  // 第 1 页
  let f1 = [];
  try {
    const t1 = await fetchPage(1);
    // 原始结构诊断（首次跑真实数据时定位真实字段名）
    try {
      const raw = JSON.parse(t1);
      const rd = raw && raw.data ? raw.data : raw;
      const rlist = Array.isArray(rd.__R) ? rd.__R : (rd.__R ? Object.values(rd.__R) : []);
      console.log('raw 顶层 keys:', Object.keys(rd || {}).join(','));
      if (rlist[0]) console.log('raw __R[0] keys:', Object.keys(rlist[0]).join(','));
    } catch (e) {
      console.log('raw JSON 直接 parse 失败（将走容错解析）:', e.message);
    }
    f1 = parsePage(t1);
    if (!f1.length) {
      console.error('FAIL: 第 1 页解析出 0 个楼层。原始响应头 500 字符：');
      console.error(t1.slice(0, 500));
      process.exit(1);
    }
  } catch (e) {
    console.error('FAIL: 第 1 页拉取/解析失败：', e.message);
    process.exit(1);
  }
  console.log('page1 floors:', f1.length);

  // 第 2 页（分页验证）
  let f2 = [];
  try {
    const t2 = await fetchPage(2);
    f2 = parsePage(t2);
    console.log('page2 floors:', f2.length);
  } catch (e) {
    console.log('page2 拉取失败（可能只有一页或需要更多页）:', e.message);
  }

  const all = f1.concat(f2);
  const tree = buildTree(all);
  const edgeCount = Object.keys(tree.childrenMap).reduce((s, k) => s + tree.childrenMap[k].length, 0);
  const withTargets = all.filter((f) => f.targets.length);
  console.log('combined floors:', all.length, '| 回复关系(边):', edgeCount, '| 有引用目标的楼层:', withTargets.length);

  console.log('--- 前 6 楼 ---');
  all.slice(0, 6).forEach((f) =>
    console.log('  ' + (f.floor === 0 ? '楼主' : f.floor + '楼') + ' pid=' + f.pid + ' author=' + (f.author || '?') + ' t=' + (f.time || 0) + ' tg=' + f.targets.join(',')));

  // 目标命中率：多少引用目标指向了已拉取楼层（其余指向未拉取的其它页或楼主）
  const pidSet = new Set(all.map((f) => f.pid).filter(Boolean));
  const allTargets = [];
  all.forEach((f) => f.targets.forEach((t) => allTargets.push(t)));
  const matched = allTargets.filter((t) => pidSet.has(t)).length;
  console.log('回复目标命中本页 pid:', matched + '/' + allTargets.length);

  // 断言
  if (!withTargets.length) {
    console.error('FAIL: 未检测到任何回复关系（对应「全部 0 回复」的 bug）。');
    process.exit(1);
  }
  if (f2.length) {
    console.log('PASS: 分页成功拉到第 2 页');
  } else {
    console.log('WARN: 第 2 页为空（若该帖确实多页，则分页仍有问题）');
  }
  console.log('PASS: 解析与回复关系检测正常');
})().catch((e) => {
  console.error('FAIL:', e);
  process.exit(1);
});
