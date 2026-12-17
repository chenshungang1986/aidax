# AIDAX v271 · 公开仓库历史收尾记录（2026-12-16 夜 → 2026-12-17 晨）

## 0. 结论（一句话）

`aidax.cn` 已迁到一个**全新独立仓库（非模板派生）+ 无历史单提交快照**：旧课程 JS/旧音频的 commit 已无法从 `chenshungang1986/aidax` 匿名读取（`raw.githubusercontent.com` **404**、GitHub API **422**），仓库不再含 `audio/`（810MB）；旧仓库转私有保留。**未能彻底删除旧仓库（token 缺 `delete_repo` 权限，403）**；**jsDelivr 上仍残留 1 个此前被缓存的旧课程 JS（`course_hr_deep.v5.js` @ 旧 commit）返回 200**，purge API 多次清除无效（第三方 CDN 内部存储，超出 GitHub 侧可控范围）。

---

## 1. 3.1 零风险能力探测（私有仓库能否开 Pages）

- 建一次性私有空仓 `chenshungang1986/aidax-pages-probe-20261216`（`POST /user/repos` 201）。
- `POST /repos/.../aidax-pages-probe-20261216/pages {"source":{"branch":"main","path":"/"}}` →
  **422 `Your current plan does not support GitHub Pages for this repository.`**
  → 账号当前套餐不支持私有仓库开 Pages → 走方案 B（干净仓库迁移）。
- 探测仓回收：`DELETE /repos/.../aidax-pages-probe-20261216` → **403 `Must have admin rights to Repository.`**（token 没有 `delete_repo` scope 时 GitHub 对删除仓库返回该文案）。探测仓（private、空）保留，见 §7。

## 2. 首次尝试：按施工图 3.3 用「模板生成」→ 发现未清干净

按施工图执行：`PATCH aidax {is_template:true}` → `POST /repos/.../aidax/generate {name:"aidax-clean", private:false}` → 新仓单 commit（`72b782cbf7`）、树与旧 main 一致 → 开 Pages → 删旧 Pages → 设 `cname:"aidax.cn"` → 证书 approved、`https://aidax.cn/` 200。

**问题（必须继续修）**：模板生成的仓库与源仓**共享 Git 对象库**，旧 commit 仍可按 SHA 从新仓匿名读取：

| 探测 URL | 结果 |
|---|---|
| `raw.githubusercontent.com/chenshungang1986/aidax-clean/<旧sha>/js/course_hr_deep.v5.js` | **200**（1,824,167 B，旧课程全文） |
| `api.github.com/repos/.../aidax-clean/git/trees/<旧sha>` | **200**（87 项） |
| `cdn.jsdelivr.net/gh/chenshungang1986/aidax-clean@<旧sha>/...` | **200** |

→ 生成仓不满足「旧历史不可得」的目标。另：`aidax-clean` 与旧仓同尺寸（826MB，仍带 `audio/` 810MB 副本）。故废弃该路径，改走 §3。

## 3. 修正方案：全新独立仓 + Git Data API 无历史快照

1. 新建**非派生**独立仓（`POST /user/repos {private:false, auto_init:true}`，id `1499988160`，命名为 `aidax-fresh-probe-20261217` → 改名 `aidax-next-20261217`）。
   验证：新独立仓上查旧 sha 一律不可得（`raw` **404**、`git/trees` 403/不可见）。
2. 从旧 main **只拉非音频文件**：`git/trees/main?recursive=1` 共 4801 blob / 867.4MB，其中 `audio/` 4502 文件 810.4MB（93%）；**其余 198 个文件 56.9MB**（含 9 门课程页、`js/app.v196.js`、`js/course_auth.v270.js`、`CNAME`、文档/测试/工具/`ai_course_intro.mp4` 8MB 等）。
3. 198 个文件全部从旧仓 main 原文拉取到 `/tmp/v271_fresh/files`（ok=198 fail=0），经 Git Data API 写入新仓：`git/blobs`（并发 2 + 429 退避）→ `git/trees` → `git/commits`（parent=Initial commit）→ `refs/heads/main`。
   - 首次并发 6 触发 GitHub 次级限流（12 个 blob 403），降并发 + 退避重试后 198/198 上传成功。
   - 快照 commit **`d5bbbaa401335b32584340176d3fbd85e0d6a0dd`**，tree `296c16a9cba3f89465c74b210bf3e3f554d3f1bc`，共 2 个 commit（Initial commit + 快照），**无 `audio/`**。
   - 脚本：`tools/build_fresh_repo_v271.cjs`（`--check` 只校验文件数）。
4. 为何从新仓 HEAD 去掉 `audio/`：v270 已把音频搬到 Supabase Storage 私有桶（前端全部走签名网关），主仓 `audio/` 只剩「公开可下载的旧副本」，属于 ②B 的漏口；新仓不含该目录，顺带堵上（raw 访问 `audio/hr_deep/M0U1_0.m4a` → 404）。主站内嵌 PPT 旁白 `audio/<c.id>/<slide>.m4a` 是历史回退路径（此前也多为 404 后回退 TTS），不受影响。

## 4. 域名 / Pages 切换（`tools/switch_pages_v271.cjs`）

时间线（UTC，2026-12-17）：

| 时刻 | 动作 | 结果 |
|---|---|---|
| 01:07 前 | 临时把上一版模板派生仓改名 `aidax-live-20261216` 做归因实验 → 改名回 `aidax` | 200；确认「旧 commit 可读」来自模板派生仓共享对象库 |
| 01:09:06 | 新仓快照 commit `d5bbbaa4` 落到 main | 198 文件 |
| 01:10:2x | `aidax`（模板派生仓）→ 改名 `aidax-tmpl-20261216` 并 `PATCH private=true`；新仓 `aidax-next-20261217` → 改名 `aidax` | 200 / 200 |
| 01:10:3x | `DELETE` 旧仓 Pages（204）→ 新仓 `POST /pages {source main, legacy}`（201，CNAME 文件已在树内故自动带 `aidax.cn`）→ `PUT /pages {cname:"aidax.cn"}`（204） | — |
| 01:10:38 | 轮询：`status=building cert=approved https=404` | 约 1 分钟不可用窗口 |
| 01:11:22 | `status=built cert=approved https=200 270457B` | **恢复**（停站约 1 分钟） |

切换后仓库状态：

| 仓库 | 可见性 | 大小 | 说明 |
|---|---|---|---|
| `chenshungang1986/aidax` | public | 快照 198 文件（56.9MB 工作树） | 全新独立仓，2 commits，Pages 源 |
| `chenshungang1986/aidax-old-20261216` | **private** | 947,932KB | 原主仓（含全部 Git 历史，已私有） |
| `chenshungang1986/aidax-tmpl-20261216` | **private** | 826,519KB | 模板派生中间仓（含旧对象库，已私有） |
| `chenshungang1986/aidax-audio` | **private** | 1,111,407KB | v270 已私有 |
| `chenshungang1986/aidax-pages-probe-20261216` | private | 空 | 3.1 探测仓，删除 403，保留 |

## 5. 验证

### 5.1 站点健康（`https://aidax.cn`，01:12–01:15 UTC）

| URL | 状态 | 校验 |
|---|---|---|
| `/` | 200 / 270,457B | — |
| `/app.html` | 200 / 85,367B | 含 `app.v196.js?v=269`（2 处） |
| `/js/app.v196.js` | 200 / 1,381,193B | — |
| `/course_hr_deep.html` | 200 / 64,497B | 引用 `course_auth.v270.js?v=270`、`data-slug` 在 |
| `/course_dev_deep.html` | 200 / 64,761B | — |
| `/js/course_auth.v270.js` | 200 / 16,909B | — |

### 5.2 线上核心回归（`AIDAX_BASE=https://aidax.cn`，切换后）

| 套件 | 结果 |
|---|---|
| `verify_v268_course_auth.cjs` | **15 / 15** |
| `verify_v269_result_conversion.cjs` | **24 / 24**（D5 仅本地） |
| `verify_v270_audio_gate.cjs`（`AIDAX_AUDIO_PRIVATE=1`） | **30 / 30** |
| `verify_v261_deliverable_review.cjs` | **45 / 45** |
| `verify_v266_entry_scene.cjs` | **22 / 22** |

### 5.3 旧课程 JS / 旧音频匿名访问实测（2026-12-17 01:22 UTC）

旧课程 JS 所在 commit：`52590660f9f1c011847e154403cff836adff1eb5`（v268 删文件前的父提交；删除提交为 `8adbc77`，其父即此 sha）。

| 入口 | 结果 |
|---|---|
| `raw.githubusercontent.com/chenshungang1986/aidax/<旧sha>/js/course_hr_deep.v5.js` | **404**（14B） |
| `raw.githubusercontent.com/chenshungang1986/aidax/<旧sha>/audio/hr_deep/M0U1_0.m4a` | **404** |
| `api.github.com/repos/chenshungang1986/aidax/commits/<旧sha>` | **422** |
| `raw.githubusercontent.com/chenshungang1986/aidax/main/js/course_hr_deep.v5.js` | 404 |
| `raw.githubusercontent.com/chenshungang1986/aidax/main/audio/hr_deep/M0U1_0.m4a` | 404 |
| `raw.githubusercontent.com/.../aidax-old-20261216/main/js/course_hr_deep.v5.js` | **404**（私有） |
| `raw.githubusercontent.com/.../aidax-tmpl-20261216/<旧sha>/js/course_hr_deep.v5.js` | **404**（私有） |
| `raw.githubusercontent.com/chenshungang1986/aidax/main/app.html` | 200（新站正常） |
| `cdn.jsdelivr.net/gh/chenshungang1986/aidax@<旧sha>/js/course_hr_deep.v5.js` | ⚠️ **200（1,824,167B，旧全文）** |
| `cdn.jsdelivr.net/gh/chenshungang1986/aidax@<旧sha>/js/course_{dev,mkt,newbie,finance_pm,retail_pm,auto_ai_pm,fde_internal}_deep.*` | **404 / 404 / 404 / 404 / 404 / 404 / 404 / 404** |
| `cdn.jsdelivr.net/gh/chenshungang1986/aidax-audio@main/audio/hr_deep/M0U1_0.m4a` | 301 → raw **404** |
| `api.github.com/repos/chenshungang1986/aidax-old-20261216`（匿名） | 404（私有） |

> 说明：raw / API 的成功判据已满足（404 / 422）。jsDelivr 残留 1 个文件：该文件是此前经 jsDelivr 拉过、进入其内部存储的版本；已用 `purge.jsdelivr.net` 单文件清除 6 次 + 通配（`js/*`、`*`）清除，返回均为 `finished`（CF/FY providers true），但边缘 MISS 后仍回源 200；jsDelivr 元数据 API（`data.jsdelivr.com/v1/packages/gh/...`）已查不到该版本（404）。属第三方 CDN 内部持久缓存，GitHub 侧无法控制；其余旧文件均 404，说明未扩散。

## 6. 遗留 / 需要用户做的事

1. **删除旧仓库**（彻底清掉历史对象，非必须但最干净）：当前 token 没有 `delete_repo` 权限。可选：
   - 用户在 GitHub 网页 Settings → Danger Zone 手动删除 `chenshungang1986/aidax-old-20261216`、`chenshungang1986/aidax-tmpl-20261216`、`chenshungang1986/aidax-pages-probe-20261216`（三个都已私有，不删也不可匿名访问）；或
   - 给 token 补 `delete_repo` scope 后由脚本删除（`tools/build_fresh_repo_v271.cjs` 未包含删除逻辑，需另跑）。
2. **jsDelivr 残留 1 个旧文件**：`https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@52590660f9f1c011847e154403cff836adff1eb5/js/course_hr_deep.v5.js` 仍 200。可等 jsDelivr 内部回收或通过 jsDelivr 支持渠道（GitHub `jsdelivr/jsdelivr` issue）报「repo 已换血、旧 version 应 404」。影响面：单个文件、历史版本、非站内入口。
3. `aidax` 新仓 GitHub 统计 size 可能短暂显示 0–数十 MB（异步统计），不影响 Pages。

## 7. 回滚

- 若需回退到切换前状态：`PATCH aidax-tmpl-20261216 {private:false, name:"aidax"}` 前先把现 `aidax` 改名（如 `aidax-fresh-20261217`）→ 对 `aidax` 重新 `POST /pages {source main, legacy}` + `PUT {cname:"aidax.cn"}`（旧快照 826MB 仍完整）。但回滚会把旧对象库重新公开，**不建议**。
- 站点层：新仓内容与旧仓 HEAD（非 audio）逐字节一致，普通回滚只需推回对应 HTML/JS（走既有 `tools/push_v269/v270` 同模式，目标仓库名仍为 `chenshungang1986/aidax`，无需改脚本）。

## 8. 交付物清单

| 文件 | 说明 |
|---|---|
| `AIDAX-v271-仓库历史收尾记录.md` | 本记录 |
| `tools/build_fresh_repo_v271.cjs` | 新独立仓 198 文件快照构建（Git Data API） |
| `tools/switch_pages_v271.cjs` | 仓名切换 + Pages/CNAME 迁移 + `--poll` / `--verify` |
| `review_v271_repo_history/old_pages_config.json` | 旧 Pages 配置快照（status/cname/cert/expires 2027-03-07） |
| `review_v271_repo_history/old_commit_refs.json` | 旧提交 SHA 记录（`parent_of_delete=52590660…`、`delete_commit=8adbc77…`） |
| `review_v271_repo_history/summary.json` | 最终状态与实测返回码汇总 |
| `review_v271_repo_history/regress_online.json` | 切换后 5 套线上回归结果 |

## 9. 安全口径更新

- `chenshungang1986/aidax`：**全新独立仓（id 1499988160）**，main 只有 2 个 commit，HEAD 不含 `audio/`，无旧课程 JS 对象。
- 后续推送仍走 `chenshungang1986/aidax` main（Contents API，`tools/push_v*.cjs` 不变）。
- 旧仓 `aidax-old-20261216`（private）/中间仓 `aidax-tmpl-20261216`（private）/音频仓 `aidax-audio`（private）保留，待用户手动删除。
- 任何新文件不要放 `audio/` 目录（音频只进 Supabase Storage 私有桶 `aidax-audio`）。
