# AIDAX v276 · 制造×PM / 互联网×PM 深版课集成上线记录（B5）

> 日期：2026-12-21 ｜ 版本：v276（主站 `app.v201.js?v=276`、加载器 `course_auth.v276.js?v=276`）
> 一句话：两门 PM 深版课（各 8 模块 64 单元）完成灌库、试看、入口放开并上线；线上课程数 9 → **11 门**。

---

## 1. 做了什么

### 1.1 内容与数据库（只灌库，内容 JS 不进公开仓）
- `scripts/apply_course_auth_v268.cjs`：`PAGES` 增 `course_mfg_pm_deep.html`、`course_internet_pm_deep.html`；`--seed-only` 后 `course_payloads` **11 行 17.7MB**：
  - `mfg_pm` → `course_mfg_pm_deep.v1.js`（1.82MB，sha `7b6182dae60e…`）
  - `internet_pm` → `course_internet_pm_deep.v1.js`（1.82MB，sha `86145aa2108c…`）
- `scripts/apply_course_preview_v269.cjs`：两门试看各 1 模块 1 单元，222KB / 11.9%（<20%）。
- `scripts/apply_audio_preview_ticket_v270.cjs`：两门课暂无配音 → 跳过 `_pv` 前缀（9 门有配音课程 95 行照旧），试看 RPC 音频票据逻辑不变。
- 两门课程**无配音**：构建器已关闭系统朗读，按估算时长走字幕；配音见 B6（待拍板）。

### 1.2 主站入口（`tools/patch_app_v276.py`：app.v200 → app.v201）
- `COURSES` 增 `mfg_pm_deep` / `internet_pm_deep` 各 8 张模块卡（id `mfg_pm_m0..m7`、`internet_pm_m0..m7`，标题与 `COURSE.modules` 逐字一致）。
- `isDeepCourse` 产品经理线：`finance / auto / retail / mfg / internet`。
- `courseListFor`：`pm×mfg` → `mfg_pm_deep`、`pm×internet` → `internet_pm_deep`（各 8 张卡）。
- `ENTRY_COURSES.pm`：`pmIndustries` 放开 `mfg / internet`，note「金融 / 汽车 / 零售 / 制造 / 互联网 已上线」。
- `deepCourseUrlOf`：`mfg → course_mfg_pm_deep.html`、`internet → course_internet_pm_deep.html`。
- `S.openCourse`：新增 mfg / internet 两通道（`?m=Mx` + `&weak=` + admin 参数）。
- `afCourseIdx`：PM 前缀匹配 `^(fin|auto|retail|mfg|internet)_pm_m`；筹备中提示文案同步 5 个行业。
- 文案：「先看 9 门实战课」→ 11 门；结果页「全量 9 门课」→ 11 门（主站 + 加载器试看横幅）。
- `app.html` 两处 → `./js/app.v201.js?v=276`。

### 1.3 加载器与页面
- `tools/patch_course_auth_v276.py`：`course_auth.v275.js` → `course_auth.v276.js`（仅试看价格文案 11 门；登录态/鉴权逻辑与 v275 相同）。
- `tools/patch_course_pages_v276.py`：11 个深版课页（含两门新课）loader → `course_auth.v276.js?v=276`。
- 两门新课静态页 `course_mfg_pm_deep.html` / `course_internet_pm_deep.html`：标题无「在建」，`data-slug="mfg_pm"/"internet_pm"`，`data-src` 指向 `js/course_*_deep.v1.js`。

### 1.4 走查暴露并修复的问题（构建器固化）
首轮走查两门各 16/19，三个共性问题（模板 `course_fde_internal_deep.v251.js` 早于 v255/v257 修复）：
1. 陪练「≥2 轮有据 / 划责任边界」是 advice 不是 block；
2. 通关页缺「回看视频 / 讲义」入口；
3. 「再练一遍」无二次确认。

修复：`tools/build_pm_deep_course.cjs` 增 `engineFix` 5 处（同 v255/v257 各课口径）并全量重建 → 重新灌库 → 走查 **19/19 + 19/19**。
同时构建器页面加载器引用由写死的 `v272` 改为 `v276`（防重建回退）。

---

## 2. 本地验证（全过）

| 项 | 结果 |
|---|---|
| lint 11 门 | 120/121、**P0=0**（仅 finance_pm 1 项 P1） |
| 走查（两门新课） | mfg_pm **19/19**、internet_pm **19/19**（`review_v276_pm_walkthrough/`） |
| `verify_v266_entry_scene` | **23/23**（PM 5 个行业可选、2 个筹备中；选制造/互联网分别进入新课；E1/E2 更新为深版卡） |
| `verify_v268_course_auth` | **16/16**（11 页：未登录/无权益拦截、授权加载、本地回退） |
| `verify_v269_result_conversion` | **25/25**（11 门试看全渲染 1×1 + 横幅；deepCourseUrlOf 11 门映射） |
| `verify_v270_audio_gate` | **29/29** |
| `verify_v272_conv_tracking` | **18/18** |
| `verify_v273_learn_report` | **13/13** |
| `verify_v275_session_long` | **15/15**（动态主脚本/加载器版本 + 11 页） |
| `verify_v274_login_persist` | **14/14** |
| `verify_v261` / `v262` / `v259` / `v260` | 45/45、13/13、24/24、6/6 |
| DB 自检 | `apply_course_preview_v269.cjs --check` 11 门 OK；试看票据 `_pv` 9 slugs / 95 行 + 2 门无配音跳过 |

---

## 3. 推送与线上核验

- `tools/push_v276.cjs`：推 `js/app.v201.js`、`js/course_auth.v276.js`、`app.html`、11 个课程页（含两门新课静态页）、脚本/测试/记录。
- **不推**：`js/course_mfg_pm_deep.v1.js`、`js/course_internet_pm_deep.v1.js`（内容只在库内 `course_payloads`）。
- 线上核验：待推送后填写（见下节）。
- 回滚：主站指回 `app.v200.js?v=275` + 9 个原课程页 loader 回 `course_auth.v275.js?v=275`；两门新课页面与库内行可保留（入口置灰即可）。

---

## 4. 线上验证结果（2026-12-21 10:24 生效，约 50 秒）

- **生效核对**：`aidax.cn/app.html` → `app.v201.js?v=276`（2 处）；`course_mfg_pm_deep.html` 200；`js/course_auth.v276.js` 200；页面 loader `course_auth.v276.js?v=276`。推送 34 文件全部 blob 校验 OK。
- **内容红线**：`/js/course_mfg_pm_deep.v1.js`、`/js/course_internet_pm_deep.v1.js` 线上 **404**（v268 G1：当前 11 个课程 JS + 历史抽样全 404）；内容仅经 `aidax_course_content` RPC 下发（JWT + 权益）。
- **线上回归**：
  - `verify_v266_entry_scene` **23/23**（PM 5 行业可选 / 2 筹备中；制造、互联网入口跳转新课正确；无 JS 报错）
  - `verify_v268_course_auth` **16/16**（11 页未登录/无权益拦截、授权加载、伪造 JWT 拒绝）
  - `verify_v269_result_conversion` **24/24**（11 门课免登录 `?preview=1` 全部 1×1 渲染 + 横幅；`deepCourseUrlOf` 11 门映射；线上 D5 skip）
  - `verify_v275_session_long` **15/15**、`verify_v274_login_persist` **14/14**
- **线上走查（两门新课，临时授权夹具用完即删）**：mfg_pm **19/19**、internet_pm **19/19**（`review_v276_pm_walkthrough_online/walkthrough_report.json`）；演示真调模型、陪练硬门槛、结算页回看/再练确认、390px 无溢出、零 JS 报错全部通过。
- 结论：**B5 完成**，线上课程 11 门（hr/mkt/dev/fde/fde_internal/newbie/finance_pm/auto_ai_pm/retail_pm/mfg_pm/internet_pm）。
