# v275 登录态延长记录（2026-12-18）

> 用户反馈：关闭页面后，希望登录信息保持更长时间（一个月或更长），按行业通用规则设置。
> 结论：**短期凭证 12 小时自动续期 + 90 天滑动窗口 + 180 天绝对上限**；镜像 Cookie 同步 90 天。

## 一、行业通用规则与本项目取值

| 机制 | 行业常见做法 | v275 取值 | 说明 |
|---|---|---|---|
| 访问凭证有效期 | 15 分钟–12 小时 | **12 小时**（不变） | `mint_token` / `aidax_renew_token` 签发，短期凭证不落长期风险 |
| 滑动续期（保持登录） | 30 天常见；消费级/学习平台 90 天+ | **90 天**（原 30 天） | 到期后 90 天内打开一次即自动续期；= 连续 90 天不访问才需重登 |
| 绝对上限（首次登录起） | 企业安全基线 90–180 天 | **180 天** | 新增 `auth_time` claim，首次续期时由旧 `iat` 固化；超 180 天即使凭证未过期也要求重新登录 |
| 设备端镜像（Cookie） | 30–180 天 | **90 天**（原 30 天） | 首方 Cookie `aidax_m`，localStorage 被手机 webview 清掉时兜底恢复 |
| 活跃时刷新阈值 | — | 主站距签发 >6h 或 2h 内到期续期；课程页 5 分钟内到期/已过期同步续期 | 沿用 v274 |

一句话：**用户只要 90 天内打开过一次，就一直不用重新登录；最长 180 天后强制重新认证一次**（到期后重新登录即重新计时）。

## 二、改动清单

### 服务端（数据库 RPC，已应用）
- `scripts/apply_renew_token_v275.cjs`：`public.aidax_renew_token(p_jwt)` 升级（幂等，支持 `--check`）
  - `grace` 30 天 → **90 天**；
  - 新增 `max_life = 180 天` + `auth_time` claim：首次续期由旧 `iat` 固化，续期沿用不重置；`iat - auth_time > max_life` → `{error:'登录已超过最长有效期，请重新登录'}`；
  - 其余不变：验签、只认本服务 `iss/aud/app_role`、身份 claims 原样保留、只替换 `iat/exp`（12h）、篡改/空凭证拒绝。
  - 自检：过期 89 天可续（`auth_time` 固化 + 12h 新令牌）/ 91 天拒（登录已过期，请重新登录）/ 181 天拒（登录已超过最长有效期，请重新登录）。

### 前端
- `js/app.v200.js`（`tools/patch_app_v275.py` 由 `app.v199.js` 生成）：
  - 镜像 Cookie `aidax_m` `max-age` 30 天 → **90 天**；镜像读取的本地过期判定 30 天 → 90 天；其余（续期、恢复、登出清理）不动。
- `js/course_auth.v275.js`（`tools/patch_course_auth_v275.py` 由 `course_auth.v274.js` 生成）：
  - 镜像 Cookie 读写 30 天 → **90 天**；注释同步。
- `app.html`：两处主脚本 → `./js/app.v200.js?v=275`。
- 9 个线上深版课页（`tools/patch_course_pages_v275.py`）：loader → `./js/course_auth.v275.js?v=275`（本地在建的 mfg/internet 页面同步但不推线上）。

### 测试
- 新增 `tests/verify_v275_session_long.cjs`（15 项，本地/线上均可跑）：
  - A1–A4 静态：版本引用、90 天常量、续期/镜像/登出清理仍在；
  - B1–B5 RPC：过期 40 天可续、89 天可续、91 天拒、181 天绝对上限拒、179 天可续且 `auth_time` 不被续期重置；
  - C1–C6 手机模拟：40 天过期凭证打开 app 自动续期直达已登录页；镜像 Cookie 有效期 ≈90 天；清 localStorage 后镜像恢复原账号；课程页 40 天过期凭证同步续期后走正常鉴权（无权益显示「需要开通」）；零报错。
- `tests/verify_v274_login_persist.cjs`：A1–A4 改为动态读取当前主脚本/加载器版本（>=274），不再随版本升级失效。
- 其余 8 个回归测试的版本正则补 `75` / `v(19|20)\d`（v259/v260/v261/v262/v266/v269/v272/v273）。

## 三、验证结果

- 数据库：`node scripts/apply_renew_token_v275.cjs` → DDL OK + 自检 OK（89 天可续 / 91 天拒 / 181 天拒）。
- 本地（`AIDAX_BASE=http://127.0.0.1:8777`）：
  - `verify_v275_session_long` **15/15**；
  - 回归：`verify_v274_login_persist` 14/14、`verify_v273_learn_report` 13/13、`verify_v268_course_auth` 16/16、`verify_v272_conv_tracking` 18/18、`verify_v269_result_conversion` 25/25。
- 线上（部署后补跑）：见下方「线上验证」。

## 四、回滚
- 前端：`app.html` 改回 `./js/app.v199.js?v=274`、9 课程页改回 `course_auth.v274.js?v=274`（旧文件均在）；
- 数据库：`node scripts/apply_renew_token_v275.cjs` 前的定义在 `scripts/apply_renew_token_v274.cjs`，重跑即可回滚到 30 天 / 无绝对上限。

## 五、线上验证（2026-12-18 11:51 生效后实测）
- `AIDAX_BASE=https://aidax.cn node tests/verify_v275_session_long.cjs` → **15/15**（含 B1 过期 40 天可续、B3 91 天拒、B4 181 天拒、C1 手机 40 天过期凭证打开自动续期、C3 镜像 Cookie 90.0 天、C5 课程页过期 40 天续期后正常鉴权）；
- 线上回归：v274 14/14、v273 13/13、v268 16/16、v272 18/18、v269 24/24；
- 线上 `app.html` 两处 `app.v200.js?v=275`、9 课程页 `course_auth.v275.js?v=275`；`js/app.v200.js` / `js/course_auth.v275.js` 线上 200。
- 数据库：`aidax_renew_token` 线上定义已是 90 天窗口 + 180 天绝对上限（`--check` OK）。
