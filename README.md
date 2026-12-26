# web-plugins

浏览器油猴（Tampermonkey / Violentmonkey）插件合集。

| 插件 | 目标站点 | 说明 |
| --- | --- | --- |
| [`bilibili-home-dual-column.user.js`](./bilibili-home-dual-column.user.js) | bilibili 首页 | 单页双栏：左「关注更新」右「推荐视频」，无限滚动、新标签打开、观看去重、拉黑 |
| [`nga-viewed-marker.user.js`](./nga-viewed-marker.user.js) | NGA 论坛 | 帖子列表「已看过」标记 |
| [`nga-post-dialogue.user.js`](./nga-post-dialogue.user.js) | NGA 论坛 | 帖子页「对话视图」：隔空回复整理成对话树 |

---

## 1. Bilibili 主页双栏插件（关注 + 推荐）

把 B 站首页改造成**单页双栏布局**：

- 左侧：**关注更新**（你关注的 UP 主的最新视频投稿，图文/专栏等非视频动态已过滤）
- 右侧：**推荐视频**（首页推荐流）

两边各自独立上下滚动、无限瀑布流加载。

### 功能

1. **保留原 header 菜单** —— 顶部导航（logo、搜索、头像、频道栏、侧边抽屉）完全不动。
2. **整页不可滚动** —— 页面改成类 SPA，`html/body` 锁定，不再有整页滚动条。
3. **左右等分两栏** —— 左「关注更新」、右「推荐视频」，各占 50% 宽度。
4. **各自独立滚动 + 无限瀑布流** —— 每栏都有独立滚动条，滚动到底部自动加载下一页。
5. **视频一律新标签页打开** —— 两栏内所有视频卡片点击后都在新标签页打开。
6. **观看过的推荐不再出现** —— 点击（观看）过的视频会从推荐列表即时移除；同时会在初始化时拉取你的观看历史，把历史里出现过的推荐视频一并过滤掉。
7. **拉黑功能** —— 每张推荐卡片悬浮时可「🚫 视频」或「🚫 UP主」：
   - 拉黑的视频（按 BV 号）不再出现在推荐列表；
   - 拉黑的 UP 主（按 mid）其所有视频不再出现在推荐列表；
   - 右侧栏头部「黑名单」按钮可管理/解除拉黑。

### 安装

1. 安装浏览器扩展 **Tampermonkey**（[Chrome](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) / [Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/)）或 **Violentmonkey**。
2. 打开扩展的「管理面板」→「新建脚本」，把 `bilibili-home-dual-column.user.js` 的全部内容粘贴进去并保存；或直接把该 `.user.js` 文件拖入浏览器，按提示安装。
3. 打开 <https://www.bilibili.com/> 即可看到双栏布局。

> 注意：左侧「关注更新」需要登录 B 站（带 `SESSDATA` cookie），未登录时左栏会提示登录。

### 说明 / 已知限制

- 数据直接调用 B 站前端自身使用的公开接口：
  - 推荐：`/x/web-interface/wbi/index/top/feed/rcmd`（含 WBI 签名）；
  - 关注动态：`/x/polymer/web-dynamic/v1/feed/all`；
  - 观看历史：`/x/web-interface/history/cursor`。
- 脚本运行在页面上下文（`@grant none`），因此能直接携带登录态与通过 CORS；本地数据（观看/拉黑名单）保存在 `localStorage`，键名前缀为 `bp:`。
- 推荐流的翻页采用 `fresh_idx` 递增 + 去重；由于接口本身返回实时变化，偶尔会出现重复，脚本已按 BV 号去重并过滤。
- 拉黑/观看数据属于「过滤」逻辑，不会真的调用 B 站的拉黑接口，也不影响你关注列表中的动态（关注栏不做拉黑过滤，如不想看某位 UP 主请直接取关）。

### 二次开发

- 修改左右栏比例：搜索 `.bp-col { width: 50%`，改成其他比例。
- 修改推荐每页数量：`fetchRecommend` 中的 `ps: '20'`。
- 修改关注动态类型：`fetchFollowing` 中的 `type: 'video'`（默认为只看视频投稿，可改回 `'all'` 显示全部动态）。

---

## 2. NGA 已看过标记

作用于 NGA 论坛（`bbs.nga.cn` / `ngabbs.com` / `nga.178.com`）的帖子列表页（`thread.php?fid=…`）。

### 功能

- **已看过标记** —— 浏览过的帖子标题后会出现「已看过」标签，标题同时变淡，方便扫一眼跳过。

### 安装

1. 安装 **Tampermonkey** / **Violentmonkey**（同上）。
2. 新建脚本，粘贴 `nga-viewed-marker.user.js` 内容保存；或直接把文件拖入浏览器安装。
3. 打开任意 NGA 版面的帖子列表页，点进帖子后返回，该帖即被标记「已看过」。

### 说明 / 已知限制

- 「已看过」记录保存在 GM 存储（`GM_setValue`），**跨 NGA 域名共享**，并只保留最近 3000 条。
- 记录时机：在 `read.php` 打开帖子时记录其 `tid`；在列表页点击标题时也会即时记录。合集（`stid=`）行同样适用。
- 列表页 `tid` 优先取自官方数据 `commonui.topicArg.data[8]`，失败时回退解析标题链接 href。
- 返回列表时（含浏览器后退、从别的标签页切回）会重新读取记录并刷新标记；NGA 上拉翻页异步追加的列表也会自动补标。

### 二次开发

- 修改「已看过」保留条数：顶部 `VIEWED_MAX`。
- 修改标记样式：搜索 `.nga-viewed-badge` / `.nga-viewed-title`。
- 新增域名：在 `@match` 里追加对应域名即可。

---

## 3. NGA 帖子对话视图

作用于 NGA 帖子页（`read.php?tid=…`）。把「隔空回复」整理成对话（树）视图。

### 功能

- 帖子页右下角出现「💬 对话」按钮，点击打开对话面板；
- 面板把每个楼层按「被回复 → 回复」关系串成树：回复某层的楼层缩进显示在其下方，每条显示楼层号/作者/回复时间/内容摘要，多条回复组成对话列表（哈希表 + 链表）；
- 点击任意节点跳转到对应楼层并高亮。

### 原理 / 说明

- NGA 的引用块源码形如 `[quote][pid=747525131,…]Reply[/pid] …`，其中 `pid=` 就是被回复楼层的 id；脚本据此建立「楼层 pid → 回复它的楼层」映射并渲染成树。
- 同时支持 `Reply to [pid=…]` 这类不带外层 `[quote]` 的写法。
- 楼层 pid 取楼层永久链接 `#pid…Anchor` / `data-pid`，多来源兜底。

### 已知限制（原型 v0.1）

- 只能在当前页楼层之间建立关系；回复到其它页的楼层会作为「无父楼层」单列。
- 一个楼层同时引用多个楼层时，只挂到第一个引用目标下（其余关系暂忽略）。
- 楼层是 JS 注入渲染的，脚本会等楼层出现后再挂按钮；已通过真实页面诊断核对楼层/引用块的 DOM 结构（pid 来自 `a[name^="l"]` 与 `commonui.postArg.data`，引用目标来自 `.quote` 里的 `#pid…Anchor`）。
