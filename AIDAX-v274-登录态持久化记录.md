# AIDAX v274 · 登录态持久化（修复「手机 web 退出后再进又要重新登录」）

> 日期：2026-12-18 ｜ 触发：用户反馈「手机 web 页面登录之后，每次退出之后又需要重新登录」

## 一、根因（两条，都指向同一个体感）

1. **登录凭证 12h 到期后没有任何自动续签路径**（主因，确定缺陷）
   - 登录时 `mint_token` 签发租户 JWT（`aidax_cloud_jwt`，12h，v268 调过 TTL），存在 localStorage；密码不落前端，`user/ent/admin` 到期后无法无密码重签。
   - **主站 `app.v198.js` 启动时从不续签**；只有登录那一刻会签一次（`getQuizToken` 也只认 token，过期不补）。
   - 隔天再打开课程页：`course_auth*.js` 拿过期 JWT 调 `aidax_course_content` → PostgREST 401 → 遮罩「登录状态已过期」。
   - 遮罩按钮「回学习中心刷新」→ 进 `app.html`，会话还在（显示已登录），但**并不会续签** → 再点课程还是过期 → 死循环，学员只能「退出登录再重登」。
   - 手机端更常踩：学员从微信/链接直接进课程页，隔天/隔半天再来就撞上。桌面端因为常开标签页、当天登录当天看完，感知少。

2. **手机 webview 偶发清 localStorage**（次因，兜底）
   - 微信内置浏览器 / 省电回收 / 后台被杀，WKWebView 偶发丢 localStorage 或写入未落盘 → 会话直接没了，打开就是登录页。
   - `ai_training_session` 没有其它副本，丢了只能重新登录。

3. **顺带发现的 UX 误触点**
   - 课程页学习中心抽屉底部有个红色按钮文案只有「退出」（`title="退出登录"` 手机上看不到），紧挨「继续学习」；点中会弹「下次要重新登录」并清掉会话。已改名「退出登录」并把确认文案写全。

## 二、改法

### 服务端（不建表、不落库，只加一个 RPC）
`public.aidax_renew_token(p_jwt text)`（`scripts/apply_renew_token_v274.cjs`，幂等，`--check`）：
- 校验旧 JWT 签名（`aidax_private.secrets` 的 jwt secret，同 `mint_token`）；只认本服务签发（`iss`/`aud=authenticated`/`app_role ∈ admin|ent|learner`）。
- **过期后 30 天内允许滑动续期**（`old_exp >= now - 30d`）：原样沿用身份 claims（`owner/company/companyId/plan/isSub/app_role/...`），只换 `iat/exp` 重新签 12h 新令牌。
- 篡改签名 / 超宽限期 / 缺凭证 → 返回 `{error}`，不签发。`grant execute` 给 anon / authenticated / service_role。
- `mint_token` 未改动。

### 前端 1：`js/app.v198.js → js/app.v199.js`（`tools/patch_app_v274.py`，幂等）
- `S.renewCloudToken()`：调 `aidax_renew_token` 续期，成功后写回 `aidax_cloud_jwt` / `aidax_cloud_jwt_at`、重建 sbClient、刷新镜像 Cookie。
- `S.ensureFreshToken()`：无凭证（游客可无密码重签）/ 2h 内到期 / 距上次签发 >6h → 续期（滑动窗口，隔天打开也能接上）。
- 触发点：启动 init IIFE、`visibilitychange`（手机切回前台）、5 分钟定时器、`getQuizToken`（注册/企业/管理员也续，不再只有游客）。
- **Cookie 镜像 `aidax_m`**（首方，30 天，`path=/; SameSite=Lax; Secure`）：`render()` 每个登录态页面写入 `{s: 会话, j: 凭证, a: 签发时间, t: 写入时间}`；启动时**仅在 localStorage 没有会话时**才恢复（不覆盖本机新登录态）；带 timestamp 的老会话过期清理不动。
- `S.logout()`：额外清 `aidax_cloud_jwt` / `aidax_cloud_jwt_at` 与镜像 Cookie（否则会被 Cookie 自动恢复）。

### 前端 2：`js/course_auth.v272.js → js/course_auth.v274.js`（`tools/patch_course_auth_v274.py`）
- 课程页加载器在调 `aidax_course_content` 前：JWT 5 分钟内到期 / 已过期 → **同步 XHR** 调 `aidax_renew_token` 换新并写回 localStorage（并刷新镜像 Cookie）。
- 游客会话缺凭证 → 同步 `mint_token` 重签（带正确 `p_owner`）。
- localStorage 缺会话但镜像 Cookie 在 → 同步恢复会话与凭证后再判定。
- 「登录状态已过期」文案改为「登录凭证已失效…打开学习中心会自动续上；如仍提示请重新登录」，按钮改「打开学习中心」。

### 前端 3：9 个线上深版课页（`tools/patch_course_pages_v274.py`）
- 加载器改 `course_auth.v274.js?v=274`。
- `lcLogout()` 与主站对齐：清 `ai_training_session` + `aidax_cloud_jwt` + `aidax_cloud_jwt_at` + 镜像 Cookie；确认文案写「退出登录」。
- 抽屉按钮文案 `退出` → `退出登录`。
- `course_dev_deep_local.html` 的 lcLogout 同步改（本地开发页）；本地在建的 `course_mfg_pm_deep.html` / `course_internet_pm_deep.html` 也一并改好但**不推线上**（线上不存在）。

## 三、验证（零积分）

- **RPC 自检**：`node scripts/apply_renew_token_v274.cjs` → DDL OK；自检 续期 claims 保留 + 篡改被拒。另测：过期 1 天可续、过期 40 天被拒（「登录已过期」）、续出的新令牌可再续、`exp-iat=43200`。
- **本地回归** `AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v274_login_persist.cjs` → **14/14**：
  - 静态：app.html 2 处 `app.v199.js?v=274`；9 课程页 `course_auth.v274.js?v=274` + lcLogout 清理 + 文案；loader/app 含续期/镜像/登出清理。
  - 接口：mint→renew claims 保留、新 12h；篡改被拒；空凭证被拒。
  - 手机视口：7h 旧凭证打开 app 自动续成新 12h；写入镜像 Cookie；清 localStorage 后刷新由 Cookie 恢复原账号登录态；`S.logout()` 清会话/凭证/Cookie 后重开回登录页；全流程零报错；无权益账号进课程页显示「需要开通」而非登录过期。
- **回归**：
  - `verify_v273_learn_report` 13/13、`verify_v272_conv_tracking` 18/18、`verify_v269_result_conversion` 25/25、`verify_v268_course_auth` **16/16**、`verify_v270_audio_gate` 29/29（均为本地 8777）。
  - v268 的 E2 按 v274 新语义调整：注册/企业缺凭证仍判过期；新增 E2b 验证游客缺凭证同步重签后正常加载（内容字节/sha 一致）。
  - 7 个老回归的版本号正则补 `74`。
- **线上验证（2026-12-18 11:33 生效后实测）**：`AIDAX_BASE=https://aidax.cn node tests/verify_v274_login_persist.cjs` → **14/14**；线上回归 v273 13/13、v268 16/16、v272 18/18、v269 24/24；`app.html` 两处 `app.v199.js?v=274`、9 课程页 `course_auth.v274.js?v=274`，`js/app.v199.js` / `js/course_auth.v274.js` 线上 200。

## 四、回滚

- 服务端新增函数可保留（旧前端不调用，无副作用）。
- 回滚主站：`app.html` 2 处 `app.v199.js?v=274` → `app.v198.js?v=273`。
- 回滚课程页：`course_auth.v274.js?v=274` → `course_auth.v272.js?v=272`（旧文件仍在仓库）。
- 镜像 Cookie 仅新脚本读写；回滚后残留 `aidax_m` 无效（旧脚本不读），下次新版本再上线才会用。

## 五、涉及文件

| 文件 | 说明 |
|---|---|
| `scripts/apply_renew_token_v274.cjs` | 新增 RPC `aidax_renew_token` 的幂等 DDL 脚本（已执行） |
| `js/app.v199.js` | 主站新版本（续期 + Cookie 镜像 + 登出清理），`app.v198.js` 保留 |
| `js/course_auth.v274.js` | 课程鉴权加载器新版本（同步续期 + Cookie 恢复 + 游客重签） |
| `app.html` | 主脚本 2 处 → `./js/app.v199.js?v=274` |
| 9 个 `course_*_deep.html` | 加载器 → `course_auth.v274.js?v=274`；lcLogout/退出登录按钮 |
| `tools/patch_app_v274.py` / `patch_course_auth_v274.py` / `patch_course_pages_v274.py` | 可复现补丁脚本（幂等，`--check`） |
| `tests/verify_v274_login_persist.cjs` | 本次回归（14 项） |
| `tests/verify_v273_learn_report.cjs` 等 8 个测试 | 版本号断言兼容 v274 / v274 新语义 |
| `tools/push_v274.cjs` | 推送脚本 |
