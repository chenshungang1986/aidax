# AIDAX v279 · 第 12 门课「能源基建与公共 × AI 产品经理」集成上线记录

> 日期：2026-12-30 ｜ 版本：`app.v202.js?v=279` + `course_auth.v278.js?v=278`（12 门课）
> 课程：`mega_pm`（能源基建与公共 × AI 产品经理，8 模块 / 64 单元 / 654 分镜 / 99,040 字旁白 / 383.8 分钟）
> 红线：课程 JS 不进公开仓、只经 `course_payloads` 鉴权下发；不消耗积分、不升级付费套餐；不改音频网关与登录态逻辑。

## 一、背景与范围
12-29 起按「能源基建与公共 × PM」开产第 12 门深版课，12-29 完成 M0–M5，12-30 上午补齐 M6（合规、安全与红线）与 M7（综合实战），全稿完成。
本版做 **B5 集成上线**：主站入口接线、课程页切 v278 加载器、灌库与试看裁剪、回归与推送。内容篇章 0 项未完成。

## 二、改动清单
| 文件 | 变化 |
|---|---|
| `js/app.v202.js`（新文件，由 `app.v201.js` 生成） | COURSES 增 `mega_pm_deep` 8 张模块卡（标题与课程 JS 逐字一致）；`COURSE_BRAND`、`isDeepCourse`、`courseListFor`、`ENTRY_COURSES.pm`、`afCourseIdx`、`deepCourseUrlOf`、`S.openCourse` 全部放行 `mega`；文案 11→12 门；PM 行业网格「能源基建与公共」开放、「医疗与生命科学」仍置灰筹备中 |
| `app.html` | 3 处主脚本指针切 `app.v202.js?v=279`（jsDelivr CDN 优先 + 同域兜底 2 处） |
| `index.html` | 首页课程数文案 11→12 门（4 处，保留「8 维」） |
| `course_mega_pm_deep.html` | 加载器 `course_auth.v276.js?v=276` → `course_auth.v278.js?v=278`（与其他 11 门一致，含学习进度记忆 `aidax_p`） |
| `scripts/apply_course_auth_v268.cjs` | PAGES 加 `course_mega_pm_deep.html`，`--seed-only` 灌库 |
| `scripts/apply_course_preview_v279.cjs`（新，本地） | 单课试看裁剪，复用 v269 `trimCourseJs`，规避 12 门全表重跑触发 Supabase `statement_timeout` |
| `tools/patch_v279.py` / `tools/push_v279.cjs` | 幂等补丁（`--check`）与按红线顺序推送 |
| 回归脚本 11 个 | 版本正则补 79；课程清单 11→12；v266 入口断言同步（mega 可选、healthcare 筹备中） |
| `tests/verify_v279_mega_integration.cjs`（新） | 第 12 门课集成专项 9 项 |

## 三、数据库变更（已完成）
- `course_payloads`：**12 行 / 19.5MB**，新增 `mega_pm`（`course_mega_pm_deep.v1.js`，1,872KB，sha256 `ef06e1b0cb35…`）；其余 11 门未变。
- `preview_content`：`mega_pm` 裁剪为 **222KB / 1,872KB = 11.9%**（<20% 门槛），`unit=M0U1`。
- RPC `aidax_course_preview('mega_pm')` 匿名核验：`ok=true, preview=true, mods=1, units=1, bytes=227334`；`audio.ticket` 签 `mega_pm_pv.*`，本课无配音、不写 `_pv` 前缀表（与 mfg_pm/internet_pm 一致）。
- 说明：全量 `apply_course_preview_v269.cjs` 与 `apply_audio_preview_ticket_v270.cjs --check` 读全表时遇到 Supabase `statement_timeout`，已用单课脚本完成且不改 11 门既有数据；后续维护优先用 `--slug` 单课模式。

## 四、回归结果
**本地**（`http://127.0.0.1:8777`）：
- 内容 lint：12 门 **131/132，P0=0**（仅既有 `finance_pm` C7 一处 P1）；
- v279 专项 **9/9**；v268 16/16、v269 25/25、v275 15/15、v274 14/14、v272 18/18、v277 10/10、v278 9/9；
- v259 24/24、v260 6/6、v261 45/45、v262 13/13、v266 23/23、v273 13/13、v253 23/23；
- 合计 **265/265**，P0=0；`mega_pm` 单门走查 19/19（12-30 上午）。
- 线上核验：见文末补齐（推送后执行）。

## 五、回滚
1. 页面回滚：`app.html` 三处指针改回 `app.v201.js?v=277`；`index.html` 4 处「12 门」→「11 门」；`course_mega_pm_deep.html` 隐藏或指回 `course_auth.v276.js`；
2. 主站入口回滚：继续用 `js/app.v201.js`（v202 保留不删）；
3. 数据库回滚：`delete from public.course_payloads where slug='mega_pm'`（不影响其他 11 门）；
4. 无需动音频网关、登录态 Cookie（`aidax_m`/`aidax_p`）或 Supabase 其他表。

## 六、已知边界
- `mega_pm` 无配音（B6 暂缓），与 `mfg_pm`/`internet_pm` 同为字幕版；
- PM 行业线仅剩 `healthcare`（医疗与生命科学）筹备中；岗位课 `fc`（AI 财务实战）、`legal`（AI 法务实战）仍筹备中；
- 个人 ICP 备案仍在广东管局终审，线上音频未切；主站国内化未启动；
- 首页价格主体声明（v278 待办）仍待拍板。

---
## 七、线上核验（2026-12-30 已执行）
- 推送 21 个文件全部成功（最终提交 `0de52e1`）；`app.v202.js`/`app.html`/`index.html`/`course_mega_pm_deep.html`/`course_auth.v278.js` 均 200，课程 JS `course_mega_pm_deep.v1.js` 公开仓仍 **404**。
- GitHub Pages 边缘缓存约 2–3 分钟传播：首轮带 `?t=` 请求命中旧缓存，刷新后全部为新版本。
- 线上回归：v279 专项 **9/9**、v268 16/16、v269 24/24、v275 15/15、v277 10/10、v278 静态 2/2；手机试看 1 模块 1 单元、0 溢出 / 0 报错。
- 线上 RPC `aidax_course_preview('mega_pm')`：`ok=true, preview=true, mods=1, units=1, bytes=227334`。
