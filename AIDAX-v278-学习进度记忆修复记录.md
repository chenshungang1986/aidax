# AIDAX v278 · 手机端学习进度记忆修复记录

> 日期：2026-12-28 ｜ 线上基线：v277 → v278 ｜ 范围：仅加载器 + 11 个课程页指针，**不动课程业务 JS、不动数据库/课程 payload、不动音频网关**

## 一、用户反馈与根因（实测复现）

**反馈**：手机端用户学习完毕后，下一次再进入学习时没有从上次结束位置继续，需要手动选单元，表现为「没有学习记录记忆」。

**复现**（Playwright iPhone 13，`/tmp/repro_v278.cjs`，v277 基线）：
| 场景 | v277 实测 | 结论 |
|---|---|---|
| 学到 M0U3 第 5 屏 → 保留 localStorage 重进 | `M0U3` / 第 5 屏 | 正常 |
| 学到 M0U3 第 5 屏 → **清 localStorage 保留 Cookie `aidax_m`**（手机 WebView 行为） | `M0U1` | ❌ 进度全丢 |
| 学到 M0U3 第 5 屏 → 主站学习地图 `?m=M0` 进入 | `M0U1` | ❌ 被拉回模块首单元 |

**三处断点**：
1. **主因（手机专属）**：v274/v275 的首方 Cookie 镜像 `aidax_m` 只保存 `ai_training_session` 与 JWT；学习进度 `STORE`（`aidax_*_v*::ownerKey`）与 `ai_training_progress::ownerKey` 全部只在 localStorage。手机 WebView 清 localStorage 后登录态恢复了，进度却全丢，课程页 `prog.cur` 为空 → 默认 `M0U1`，必须手动选单元。
2. **所有端**：课程引擎启动代码 `if (DEEP_MODULE) _start = dm.units[0].id`；主站 11 个课程卡点击一律带 `?m=Mx`，即使 `prog.cur` 记得上次位置，也会被强制拉回模块首单元。
3. **所有端**：播放器 `makePlayer` 里 `let cur=0`，`prog.pos[uid]` 只写不读；重进同一单元总是从第 1 屏开始，尽管主站显示「上次看到 MxUy 第 N/M 屏」。

## 二、v278 修复方案（单加载器，零侵入）

新增 `js/course_auth.v278.js`（继承 v277 全部鉴权/试看/音频/手机体验逻辑），11 个课程页切 `course_auth.v278.js?v=278`：

1. **会话恢复提前**：把 `aidax_m` 的 session/JWT 恢复提前到本地分支之前，使本地回归与线上同样覆盖该链路（原 v277 本地分支在恢复之前就 `return` 了）。
2. **进度镜像 Cookie `aidax_p`**（90 天，path=/, SameSite=Lax, HTTPS 下 Secure）：
   - 写入：注入课程脚本后 400ms、每 2 秒（内容变化才写）、`pagehide`/`beforeunload`/`visibilitychange` 时扫描本机进度键，仅存**精简恢复点** `{cur, units(压缩为 d/w/t/s), pos(最近 20 个), posAt, done(降级用)}`，编码长度 ≤3600 字符，超限自动降级为「上次位置 + 最近 8 个屏位 + 已结算 uid 列表」；
   - 恢复：仅在 `localStorage` 中对应 STORE 缺失时写回，**绝不覆盖本机已有进度**；带 `ownerKey` 隔离，换账号不串号；主动退出登录（无 session 且无 `aidax_m`）清除 `aidax_p`；试看页 `?preview=1` 不写不恢复。
   - 主站 `ai_training_progress` 由课程引擎 `openUnit → saveProg → syncMapProgress` 自动重建，无需额外镜像。
3. **深链保护**：`?m=Mx` 与上次单元所在模块一致时，`history.replaceState` 仅移除 `m` 参数（保留 `weak`/`admin` 等），避免拉回模块首单元；跨模块 `?m=` 仍按用户主动选择定位。
4. **屏级位置恢复**：注入后 800ms 读全局 `prog.pos[prog.cur]`，若 >0 则点击播放器对应圆点跳到上次屏。
5. **安全与隐私**：Cookie 仅首方同源、不涉及令牌（JWT 仍在 `aidax_m`）、无第三方外传；owner 校验沿用课程引擎 `_axOwnerKey` 口径。

## 三、回归结果

- **v278 专项 9/9**：v278 加载器标记、11 页切换、`aidax_p` 写入与限长、localStorage 保留恢复、清 localStorage 恢复登录态+单元+屏位、同模块 `?m=` 保留、跨模块 `?m=` 定位、换账号隔离、试看不写镜像。
- **全量本地回归 254/254**：v268 16/16、v269 25/25、v275 15/15、v274 14/14、v272 18/18、v277 10/10、v278 9/9、v259 24/24、v260 6/6、v261 45/45、v262 13/13、v266 23/23、v273 13/13、v253 23/23；内容 lint 120/121 **P0=0**。
- **线上核验（12-28 11:23 实测）**：v278 静态 2/2、v277 10/10、v268 16/16、v269 24/24、v275 15/15；11 个课程页与 v278 加载器均 200，课程 JS 公开仓仍 404；iPhone 13 试看页 4.20s、0 横向溢出、0 pageerror、0 404。

## 四、上线与回滚

- 上线顺序：`tools/push_v278.cjs`（先加载器 → 11 课程页 → 测试/工具/记录），GitHub Pages 生效约 1–2 分钟。
- 回滚：11 个课程页切回 `course_auth.v277.js?v=277` 即可；`aidax_p` Cookie 旧页面不读不写，无需清理；无数据库/课程 payload/音频变更。

## 五、边界与后续

- 本修复解决**同设备清缓存/重启**的进度丢失；跨设备同步仍需云端进度表（后续可做，不属本版本范围）。
- 历史遗留：`dev`/`fde`/`mkt`/`finance_pm` 等课程共用 `aidax_fin_full_v2::owner` 进度键（多门课共享一份 `prog`），本版不改，避免扩大影响面。
