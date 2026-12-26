# Bilibili 主页双栏插件（关注 + 推荐）

一个油猴（Tampermonkey / Violentmonkey）脚本，把 B 站首页改造成**单页双栏布局**：

- 左侧：**关注更新**（你关注的 UP 主的最新视频投稿，图文/专栏等非视频动态已过滤）
- 右侧：**推荐视频**（首页推荐流）

两边各自独立上下滚动、无限瀑布流加载。

## 功能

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

## 安装

1. 安装浏览器扩展 **Tampermonkey**（[Chrome](https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo) / [Firefox](https://addons.mozilla.org/firefox/addon/tampermonkey/)）或 **Violentmonkey**。
2. 打开扩展的「管理面板」→「新建脚本」，把 `bilibili-home-dual-column.user.js` 的全部内容粘贴进去并保存；或直接把该 `.user.js` 文件拖入浏览器，按提示安装。
3. 打开 <https://www.bilibili.com/> 即可看到双栏布局。

> 注意：左侧「关注更新」需要登录 B 站（带 `SESSDATA` cookie），未登录时左栏会提示登录。

## 文件

- [`bilibili-home-dual-column.user.js`](./bilibili-home-dual-column.user.js) —— 脚本本体（唯一必需文件）。

## 说明 / 已知限制

- 数据直接调用 B 站前端自身使用的公开接口：
  - 推荐：`/x/web-interface/wbi/index/top/feed/rcmd`（含 WBI 签名）；
  - 关注动态：`/x/polymer/web-dynamic/v1/feed/all`；
  - 观看历史：`/x/web-interface/history/cursor`。
- 脚本运行在页面上下文（`@grant none`），因此能直接携带登录态与通过 CORS；本地数据（观看/拉黑名单）保存在 `localStorage`，键名前缀为 `bp:`。
- 推荐流的翻页采用 `fresh_idx` 递增 + 去重；由于接口本身返回实时变化，偶尔会出现重复，脚本已按 BV 号去重并过滤。
- 拉黑/观看数据属于「过滤」逻辑，不会真的调用 B 站的拉黑接口，也不影响你关注列表中的动态（关注栏不做拉黑过滤，如不想看某位 UP 主请直接取关）。

## 二次开发

- 修改左右栏比例：搜索 `.bp-col { width: 50%`，改成其他比例。
- 修改推荐每页数量：`fetchRecommend` 中的 `ps: '20'`。
- 修改关注动态类型：`fetchFollowing` 中的 `type: 'video'`（默认为只看视频投稿，可改回 `'all'` 显示全部动态）。
