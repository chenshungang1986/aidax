# AIDAX v269 · 结果页转化闭环上线记录

- 日期：2026-12-16
- 目标：测评结果页是最大免费获客入口，之前只有「开始第一步 →」（游客会被门控拦住），没有下一步。v269 在结果页补上「免费试看第 1 个单元 → 升级路径 → 直达动作」三段，形成转化闭环。
- 结果：**已上线**（app.v196.js?v=269 / course_auth.v269.js?v=269 / RPC `aidax_course_preview`）。

## 1. 服务端：试看内容裁剪 + 匿名试看 RPC

脚本 `scripts/apply_course_preview_v269.cjs`（幂等，支持 `--check`）：

- 在 `public.course_payloads` 追加三列 `preview_content / preview_bytes / preview_sha256`，从 9 门课 `content`（课程 JS 全文）裁剪生成预览脚本并写回：
  - `COURSE`：只保留 `modules[0]`，且该模块 `units` 只保留 `units[0]`；
  - `AUDIO`：只保留首单元 key；`QUIZ_BANK`：只保留首单元 key；`CAP_ALIGN`：只保留首单元前缀；`QUIZ`（模块测验）：置空 `{}`（M0 测验覆盖整模块，会泄后续单元）；
  - 去纯注释行/空行压体积；`new Function` 校验语法。
- 新建 `public.aidax_course_preview(p_slug text) returns jsonb`（SECURITY DEFINER，`search_path=public, pg_temp`），只读 `preview_content`，**授 anon + authenticated**（试看无需登录），返回：
  `{ ok:true, preview:true, slug, version, bytes, sha256, updated_at, content }`；不存在返回 `{ ok:false, reason:'not-found' }`。
- 9 门课预览体量（均 < 整课 20%）：
  auto_ai_pm 224KB/1873KB 11.9%｜dev_deep 224KB/1146KB 19.6%｜fde_deep 236KB/1844KB 12.8%｜fde_internal 227KB/1398KB 16.2%｜finance_pm 221KB/1605KB 13.8%｜hr_deep 237KB/1781KB 13.3%｜mkt_deep 240KB/1654KB 14.5%｜newbie_deep 219KB/1738KB 12.6%｜retail_pm 216KB/1375KB 15.7%。
- 维护提示：**每次重跑 `apply_course_auth_v268.cjs` 灌入新课程内容后，需再跑一次 `apply_course_preview_v269.cjs` 刷新预览**（`--check` 会报 STALE）。

## 2. 课程页试看模式：`js/course_auth.v269.js?v=269`

以 v268 加载器为底，保留全部服务端鉴权逻辑（RPC、loopback 回退、`AX_COURSE_AUTH_FORCE_SERVER`），新增：

- URL 带 `?preview=1` 时：已登录先照常走 `aidax_course_content`（有权益 → 完整课 `mode:'server'`，不受试看限制）；未登录/无权益/登录过期 → 走匿名 `aidax_course_preview`，注入裁剪内容，`AX_COURSE_AUTH={ok:true,mode:'preview',slug,version,bytes,sha256,preview:true}`、`AX_GATE={ok:true,reason:'preview'}`；失败铺 `#ax-gate` 「试看加载失败」。
- 试看模式在 `<body>` 顶部插入 sticky 蓝色横幅 `#ax-preview-bar`（可关闭）：
  `试看版 · 仅开放第 1 个单元「开篇」｜体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 9 门课）｜[输入邀请码开通 →](app.html?redeem=1) [查看价格 →](index.html#price)`。
- 9 个课程页由 `tools/patch_course_auth_v269.py` 统一切到 `./js/course_auth.v269.js?v=269`（旧 `js/course_auth.js` 保留）。
- 非试看行为与 v268 完全一致（未登录 no-session / 已登录无权益 no-entitlement / 过期 auth-expired 全被拦）。

## 3. 主站结果页 CTA：`js/app.v196.js?v=269`

`tools/patch_app_v269.py`（幂等，`--check`）；`app.html` 两处引用切 `./js/app.v196.js?v=269`（旧 v195 保留）：

- 新增 `deepCourseUrlOf(role, industry)`：覆盖 9 门深版课（pm×finance/auto/retail、mkt、hr、dev、fde、graduate→newbie，fde_internal 兜底，其余岗位回退通识课），保证任何测评结果都有可试看课。
- `renderNextStepCard` 在「③ 现在这 2 小时先做什么」后新增 **「④ 现在就动手」**（`#rsp-convert`）：
  - 主按钮 `#rsp-preview-btn`：`免费试看第 1 个单元 →` → `course_<x>.html?preview=1`（新标签）；
  - 升级路径：`体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 9 门课）`；
  - 直达动作：`#rsp-redeem-btn` 输入邀请码开通（`data-action="openRedeem"` → `S.openRedeemModal()`）、`#rsp-price-link` → `index.html#price`、`#rsp-contact-link` → `index.html#contact`。
- `app.html?redeem=1`（或 `#redeem`）进入时自动弹邀请码输入框（试看横幅「输入邀请码开通 →」落地）。
- 游客（已注册未激活）与已开通用户都照常显示，不报错。

## 4. 测试

- 新增 `tests/verify_v269_result_conversion.cjs`（25 项）：结果页转化区块/文案/三入口/邀请码弹窗/自动弹窗/`deepCourseUrlOf` 映射；未登录 `?preview=1` 9 门课全部渲染 1 模块 1 单元 + 横幅 + 无 JS 报错；试看页只含首单元 key、无第 2 模块标题；anon 直调 RPC 裁剪版且 bytes < 20%；不存在 slug → not-found；无权益带 preview 走试看；授权用户带 preview 拿完整课（8 模块 64 单元，无横幅）；未登录/无权益不带 preview 仍被拦；本地 loopback 回退正常；390px 无溢出。
- 兼容更新：`verify_v268_course_auth.cjs`（加载器文件名/版本正则、注入选择器）、`verify_v259/260/261/262/266`（app 版本正则扩 269）。
- **本地验证**（2026-12-16）：
  - v269 **25/25**（`review_v269_conversion_20261216/result_local.json`）
  - v268 **15/15**
  - v261 **45/45**｜v266 **22/22**｜v262 **13/13**｜v259 **24/24**｜v260 **6/6**｜v253 **23/23**
  - 课程走查 9 门 **175/175**（`review_courses_20261215/walkthrough_report.json`）

## 5. 上线与线上验证

- 推送：`node tools/push_v269.cjs`（先 js/脚本/9 个课程页，最后 app.html 切 `app.v196.js?v=269`），36 个文件全部成功。
- 线上生效确认：`app.html` 2 处 `./js/app.v196.js?v=269`；9 个课程页均为 `./js/course_auth.v269.js?v=269`；`/js/course_auth.v269.js?v=269` 200。
- 线上验证（2026-12-16，`AIDAX_BASE=https://aidax.cn`）：
  - `tests/verify_v269_result_conversion.cjs` **24/24**（D5 仅本地跑，线上跳过；`review_v269_conversion_20261216/result_online.json`）
  - 线上回归：v268 **15/15**｜v261 **45/45**｜v266 **22/22**｜v262 **13/13**｜v259 **24/24**｜v260 **6/6**｜v253 **23/23**，全部通过。
- 备注：v270 上线后 9 个课程页加载器改为 `course_auth.v270.js?v=270`（v269 版新增的试看 RPC/横幅/价格与邀请码入口全部保留；`verify_v269` 的 A2/A3 已改成匹配任意版本号加载器，A2 仍校验当前加载器含试看能力）。

## 6. 回滚

1. `app.html` 两处回 `./js/app.v195.js?v=268`；
2. 9 个课程页加载器回 `./js/course_auth.js?v=268`（`python3 tools/patch_course_auth_v269.py` 的逆操作，或重新执行 `patch_course_auth_v268.py` 等价替换）；
3. RPC `aidax_course_preview` 与 `preview_*` 列留着无害；无需回滚数据库。
