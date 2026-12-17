> ⚠️ 后续版本 v268 已改为服务端鉴权（Supabase 私有内容表 + `aidax_course_content` RPC + `js/course_auth.js`），本版的 `course_gate.js` 前端门控与公开课程 JS 已从仓库移除，详见 `AIDAX-v268-课程页服务端鉴权记录.md`。

# AIDAX v267 · 课程页门控补齐上线记录

- 日期：2026-12-16
- 背景：逐页复核发现 9 门课里只有 `course_mkt_deep.html`、`course_hr_deep.html`、`course_fde_internal_deep.html` 三页还带 `<script src="./js/course_gate.js"></script>`；其余 6 页（自动/研发/FDE/金融/新人/零售）在后续页面改写中丢了门控引用，导致未登录游客直达课程页地址即可看到正文，无需登录与邀请码。
- 改动范围：只补 6 个课程页的 `</head>` 前门控脚本引用；课程 JS、题库、内容数据、主站 `app.v194.js` 均不动，版本号不变（无缓存失效问题）。
- 回滚：删除 6 页新加的 `<script src="./js/course_gate.js"></script>` 一行即可，不涉及数据。

## 1. 改动明细

`tools/patch_course_gate_v267.py`（幂等，支持 `--check`）在以下 6 页 `</head>` 前补回门控引用（与既有 3 页放法一致）：

| 课程页 | 改前 | 改后 |
|---|---|---|
| `course_auto_ai_pm_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_dev_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_fde_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_finance_pm_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_newbie_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_retail_pm_deep.html` | 无门控 | 已加载 course_gate.js |
| `course_hr_deep.html` / `course_mkt_deep.html` / `course_fde_internal_deep.html` | 已有 | 保持不变 |

门控规则（`js/course_gate.js`，未改动）：
- 未登录 → 全屏遮罩「登录后即可开始学习」（去登录 / 返回首页）；
- 已登录无有效邀请码 → 「这门课需要开通后观看」（输入邀请码 / 查看价格与开通）；
- 有效邀请码（`aidax_redeem` owner 匹配当前会话且未过期）/ 管理员 / 企业席位 / custom → 放行。

## 2. 新增回归 `tests/verify_v267_course_gate.cjs`（10 项）

- A1 静态：9 页均含 `course_gate.js`，位于 `</head>` 前且早于课程内容脚本，且只出现一次；
- B1 未登录（游客）直接打开 9 页 → 全部被拦，遮罩含「登录后即可开始学习」，页面 `ax-locked` 锁滚动；
- C1 已登录但无邀请码打开 9 页 → 全部被拦，遮罩含「这门课需要开通后观看」及 `app.html`、`index.html#price` 双出口；
- D1–D3 有效邀请码放行 dev / finance / hr 三页（覆盖原缺失页与原已有门控页，确认不回退）；
- E1 过期邀请码被拦；E2 邀请码 owner 不匹配被拦（不能借用他人激活）；
- F1 管理员会话放行（不误伤后台看课）；
- G1 抽检 3 页无门控相关 JS 报错。

## 3. 本地验证（2026-12-16）

- `verify_v267_course_gate.cjs`：**10/10** 通过。
- 受影响面回跑：`verify_v266_entry_scene.cjs` **22/22**、`verify_v261_deliverable_review.cjs` **45/45**、`verify_v262_learnboard.cjs` **13/13** 全通过。
- 课程走查（hr / mkt / finance / fde_internal）：**77/77** 通过，补门控后金融课走查不受影响（走查脚本走移除遮罩后的学员路径）。

## 4. 线上验证（`https://aidax.cn`）

- 推送：`tools/push_v267.cjs`（GitHub Contents API，12 个文件）；Pages 于 2026-12-16 16:42 生效：9 个课程页（6 个修改页 + 原有 3 页）均含 `course_gate.js` 且在新引用顺序正确。
- 线上复跑全通过：
  - `verify_v267_course_gate.cjs`：**10/10**（报告 `review_v267_course_gate_20261216/result_online.json`）——未登录 9 页全拦、已登录无邀请码 9 页全拦、有效邀请码 dev/finance/hr 放行、过期/owner 不匹配拦截、管理员放行；
  - 课程走查 4 门（hr / mkt / finance / fde_internal）：**77/77**（`review_v267_course_gate_20261216/walkthrough_online/walkthrough_report.json`）；
  - `verify_v261_deliverable_review.cjs`：**45/45**；`verify_v266_entry_scene.cjs`：**22/22**。

## 5. 说明与边界

- `course_gate.js` 仍是纯前端门控（遮罩 + 本地激活记录校验）：能拦住未登录/无邀请码的正常访问，但懂技术的人 F12 删除遮罩或直接下载课程 JS 仍可看到内容。彻底防绕过需后续做课程资源服务端鉴权（签名 URL / 鉴权代理）。
- 后续编辑课程页 HTML 时请保留 `</head>` 前的 `course_gate.js` 引用；每次上线前跑一次 `verify_v267_course_gate.cjs` 即可防止再次丢失。
