# AIDAX v268 · 课程页服务端鉴权上线记录

- 日期：2026-12-16
- 目标：课程内容不再以公开静态 JS 形式下发，改由服务端按登录身份 + 邀请码权益校验后下发，阻止游客直接打开页面或下载 JS 绕过。
- 架构：Supabase Postgres 私有内容表 + 鉴权 RPC + 前端鉴权加载器；GitHub Pages 只保留课程页外壳。
- 课程内容版本：9 门课内容与版本号不变（dev v9 / mkt v10 / hr v5 / fde_internal v255 / finance v194 / newbie v194 / retail v193 / auto v195 / fde v28）。

## 1. 服务端（Supabase Postgres `nyqiwjwzbpnepamldqto`）

脚本 `scripts/apply_course_auth_v268.cjs`（可重跑，自动从课程页读取当前版本；`--seed-only` 只灌内容）：

- 新建表 `public.course_payloads(slug, version, content, bytes, sha256, updated_at)`：
  - 启用 RLS；`revoke all from public, anon, authenticated`；仅 `service_role` 可读写；
  - 灌入 9 门课当前内容，共 9 行 14.1MB（dev 1.12MB / mkt 1.62MB / hr 1.74MB / fde_internal 1.37MB / finance 1.57MB / newbie 1.70MB / retail 1.34MB / auto 1.83MB / fde 1.80MB）。
- 新建函数 `public.aidax_course_content(p_slug text) returns jsonb`（SECURITY DEFINER，`search_path=public, pg_temp`）：
  - 只授给 `authenticated`（revoke from public/anon/authenticated → grant authenticated）；
  - 读取 JWT claims（`aidax_claim('app_role')` / `aidax_claim('owner')`）：
    - `admin` / `ent` → 放行；
    - `learner` → 查 `redeem_activations(owner_key = jwt.owner, tier in (trial,standard), expires_at > now())`，有有效激活才放行；
    - 其他（无 JWT、无邀请码、已过期、签名无效）→ `{ok:false, reason:'no-entitlement'}` 或 PostgREST 401；
  - 放行时返回 `{ok:true, slug, version, bytes, sha256, content}`。

## 2. 前端加载器 `js/course_auth.js?v=268`

9 个课程页（`course_*_deep.html`）统一改造：

- 删除 `<head>` 里的旧 `course_gate.js`（纯前端遮罩）；
- 把 `<script src="./js/course_xxx.vN.js"></script>` 替换为：
  `<script src="./js/course_auth.js?v=268" data-slug="..." data-src="./js/course_xxx.vN.js"></script>`（脚本位置不变，替换后由加载器注入课程脚本，保证后面的学习中心内联脚本仍能同步读到 `COURSE` 等全局）。

加载流程（同步，保持页面既有初始化顺序）：

1. 读 `localStorage.ai_training_session` 与 `localStorage.aidax_cloud_jwt`（主站登录时 `mint_token` 签发的 JWT，1 小时有效）；
2. 同步 `POST /rest/v1/rpc/aidax_course_content {p_slug}`，带 `apikey` + `Authorization: Bearer <JWT>`；
3. 服务端 `ok:true` → 用 `<script>` 注入 `content` 并同步执行，设置 `AX_GATE.ok=true`、`AX_COURSE_AUTH={ok:true,mode:'server',slug,version,bytes,sha256}`；
4. 拒绝（无登录 / 无邀请码 / JWT 过期或篡改）→ **不下发任何课程内容**，铺全屏遮罩：
   - 未登录：`登录后即可开始学习`（去登录 / 返回首页）；
   - 已登录但无权益：`这门课需要开通后观看`（输入邀请码 / 查看价格）；
   - 已登录但登录凭证缺失/失效（如 JWT 超过 1 小时且未在主页刷新）：`登录状态已过期 → 回学习中心刷新`。
5. 本地开发/测试回退：仅 `localhost / 127.0.0.1 / file:` 直接加载本地 `data-src` 文件（线上域名永远走服务端）；测试可用 `window.AX_COURSE_AUTH_FORCE_SERVER = true` 强制走服务端分支。

关键点：客户端 `localStorage.aidax_redeem` 不再参与内容放行判定，伪造它拿不到内容；放行依据只有服务端验证过的 JWT + `redeem_activations` 表。

### 2.1 JWT 有效期对齐（避免 1 小时后刷新课程页被拦）

- 原 `mint_token` 签发 JWT 有效期 1 小时，而前端会话为 12 小时；注册/企业/管理员密码不落地，无法静默续签，会导致已登录学员 1 小时后刷新课程页看到「登录状态已过期」。
- 调整：`scripts/update_mint_token_ttl_v268.cjs` 将数据库内 `mint_token` 的 `exp := iat + 3600` 改为 `iat + 43200`（12h，与前端会话一致；其余分支/签名逻辑不动）。
- 主站 `js/app.v194.js` → `js/app.v195.js`（`tools/patch_app_jwt_ttl_v268.py`，`app.html` 引用 `./js/app.v195.js?v=268`，旧版保留）：4 处 JWT 有效期阈值由 50min/60min 调整为 11h/12h（缓存复用、sbClient 选用、重签失败保留、定时续期）。

## 3. 公开仓库清理（GitHub `chenshungang1986/aidax`）

脚本 `scripts/purge_public_course_content_v268.cjs`（默认预演，`--apply` 执行；Git Data API 单次提交）删除 HEAD 中的公开课程内容：

- `js/course_*_deep.v*.js` 全部 134 个文件（含当前 9 个版本与全部历史版本，203.8MB）；
- 旧版内联/引用旧 JS 的公开内容页 13 个：`chapter_demo_m3.html`、`course_auto_pm_full.html`、`course_dev_deep_local.html`、`course_finance_pm.html`、`course_finance_pm_full.html`、`course_finance_pm_voice.html`、`course_newbie_graduate.html`、`course_newbie_graduate_full.html`、`course_retail_pm_full.html`、`course_retail_pm_sample.html`、`data/fin_pm_v2.html`、`sample.html`、`geely.html`；
- 已废弃的 `js/course_gate.js`。
- 合计 148 个文件 242.7MB；课程 JS 本地仍保留用于本地走查与版本管理，每次升级后重跑 `scripts/apply_course_auth_v268.cjs` 灌库即可。

## 4. 测试

- 新增 `tests/verify_v268_course_auth.cjs`（15 项）；夹具 `tests/lib/course_auth_fixture.cjs` 在测试运行时经本地 `.env` 的数据库连接临时插入一条 2 小时有效的激活记录 + 调 `mint_token` 领游客 JWT，测试结束即删，不向仓库写入任何长期凭据。
  - A1 9 页均为 course_auth 加载器（无直接课程脚本、无 course_gate.js）；A2 加载器含 RPC 调用；
  - B1 未登录（强制服务端分支）9 页全部被拦、`COURSE` 未定义、不下发内容；
  - C1 已登录 + 有效 JWT 但无邀请码，并**伪造 `aidax_redeem` 缓存** → 9 页仍被拒（证明服务端权威，客户端缓存不可信）；
  - D1–D4 临时开通邀请码身份：dev 课 65 单元 / 8 模块正常渲染、hr 课 64 单元正常渲染、下发 bytes/sha256 与源文件一致、JWT 有效期 12h；
  - E1 篡改 JWT → 401 被拒；E2 已登录但无 JWT → 提示回学习中心刷新，不加载内容；
  - F1 匿名直调 RPC → 401 permission denied；F2 伪造 JWT 直调 RPC → 401；
  - G1 线上公开静态课程 JS 地址（当前 9 个 + 历史版本抽样）全部 404；
  - L1 localhost 本地回退加载正常；H1 授权加载无 JS 报错。
- 更新 `tests/verify_v261_deliverable_review.cjs`、`tests/verify_course_walkthrough.cjs`：在线运行时自动使用上述临时授权夹具，版本断言兼容服务端注入模式。
- 移除已被 v268 取代的 `tests/verify_v267_course_gate.cjs`（旧前端门控断言）。

## 5. 本地验证（2026-12-16）

- `verify_v268_course_auth.cjs`：**15/15** 通过（`review_v268_course_auth_20261216/result.json`）。
- 课程走查 4 门（hr / mkt / finance / fde_internal）：**77/77** 通过（本地回退，`review_v268_course_auth_20261216/walkthrough_local/`）。
- `verify_v261_deliverable_review.cjs`：**45/45** 通过。

## 6. 线上验证（`https://aidax.cn`）

- 推送与清理：
  - `tools/push_v268.cjs` 推送加载器、9 个课程页、脚本、测试、记录主站 `app.v195.js` 等；Pages 于 16:22 切到 `course_auth.js?v=268`，17:43 切到 `app.v195.js?v=268`；
  - `scripts/purge_public_course_content_v268.cjs --apply` 提交 `8adbc77` 从公开仓库 HEAD 删除 148 个文件（134 个课程 JS + 13 个旧内容页 + `course_gate.js`，242.7MB），17:25 起线上全部 404；
  - 过期测试 `tests/verify_v267_course_gate.cjs` 已从仓库删除。
- 线上复跑全通过：
  - `verify_v268_course_auth.cjs`：**15/15**（`review_v268_course_auth_20261216/result_online.json`）——9 页匿名全拦、无邀请码+伪造缓存全拒、有效邀请码 dev/hr 正常渲染且 bytes/sha 一致、JWT 12h、篡改/缺失 JWT 被拒、匿名/伪造直调 RPC 401、线上公开旧 JS 与旧内容页全 404；
  - 课程走查 4 门（hr / mkt / finance / fde_internal）：**77/77**（`walkthrough_online/walkthrough_report.json`）；
  - 主站回归：v261 **45/45**、v266 **22/22**、v262 **13/13**、v259 **24/24**、v260 **6/6**、v253 **23/23** 全通过。
- 测试期临时授权记录由夹具在每次运行结束时删除，未留长期测试凭证。

## 7. 边界与后续建议

- 本次阻止了「未登录/无邀请码直接打开课程页或下载当前公开 JS」的绕过；但**公开仓库的 Git 历史提交中仍保留旧 JS 文件**（可按 commit SHA 通过 GitHub raw 读取），彻底消除需将仓库转为私有或重写历史（破坏性操作，需单独确认）。
- 课程配音 `audio/`（810MB）仍在公开仓库，知道文件 URL 可直接访问；若要防止音频被外部复用，需迁到私有存储并做签名 URL（第二阶段）。
- 课程内容一旦下发到已授权学员浏览器，无法阻止其复制/另存；服务端鉴权控制的是「谁可以被下发」。
