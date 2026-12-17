# AIDAX v253 · 学员端体验修复上线记录

> 日期：2026-12-15 ｜ 范围：主站学员端链路 + AI 人资实战课程 + aidax-chat 代理（v254）
> 来源：《AIDAX-AI人资实战-学员体验走查-20261215.md》（评分 6.3/10：3 P0 / 7 P1 / 10 P2）与 64 单元内容质量评估
> 沉淀：《AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md》《AIDAX-其余8门课程-整改backlog-20261215.md》

## 一、修了什么

### 1. 平台学员端（`js/app.v189.js` + `app.html`，补丁 `tools/patch_app_v253.cjs`）
1. **场景恢复**：新增 `restoreSceneAfterLogin()`（登录/注册/游客、`needRoleOrBack`、`goDashboard`、`rebindOwned`、init 都会恢复上次 role/industry/课程），刷新或重登不再退回选角色页。
2. **已测回填**：新增 `hydrateQuizFromHistory()`，内存无结果时从 `quiz_results` 最新一条回填 `quizScores/_quizResult`；`hasQuiz()` 先回填。仪表盘不再把已测学员当"未做过能力测评"。
3. **题库加载**：`renderBaseIntro` 未加载时显示「⏳ 正在加载题库…」/失败+重试按钮；`baseStart/baseRetake/selfStart` 先确保加载；`finishBaseQuiz` 无题可交时退回介绍页并提示。
4. **自适应出题**：`renderQuiz` 加载回调改 `setTimeout(0)` + `S.view==='quiz'` 守卫，修复"正在抽取本题"常驻。
5. **答案不泄露**：`localDrawQuestion` 不再返回 `_scores/_best`；判分改由 `localScore → quizMappedScores → quizLocalSource` 按题面/选项文本回查。补测 A4b：提交后能拿到 0–4 分并定位正确项。
6. **常模降级**：无云端 JWT 时 `_norms={_unavailable:true}`，显示「📊 常模对比暂不可用（不影响你的测评结果与推荐）」；`fetchCloud` 加 10s 超时。
7. **文案/数据**：学习计划周数 `min(8, ceil(单元/2))`；建议改为 WorkBuddy；学习地图未测评时显示引导卡；账号页手机号/邀请码打码；历史测评阶段按 pre/post/第 N 次标注；390px 课程卡标题不再竖排（`#v253-mobile`）。

### 2. AI 人资实战课程（`js/course_hr_deep.v3.js` + 页面引用，补丁 `tools/patch_hr_v253.cjs`，数据 `tools/data/hr_content_v253.json`）
1. **讲义三栏**：64 单元 `ppt = {method, case, demo}` 全部重写为完整短讲义（不再截断/等于交付物名/占位）。
2. **做单元模板**：16 个做单元专属模板（字段标题+填写提示），通用四行空骨架 0/16。
3. **rubric**：16 个做单元 rubric ≥2 条（按验收全部要件拆解 + 4 个手工覆盖），无重复。
4. **陪练 spar**：16 个陪练单元补显式 `{role, persona, mustAsk[3]}`；`sparSystem` 改用 `sparOf(u)`。
5. **答案均衡**：`tools/rebalance_quiz_options.cjs --write` 重排选项：
   - 单元理解题 192 题：`[2,161,26,3,0] → [48,48,48,48,0]`；
   - 模块测验 32 题：`[1,28,3,0,0] → [8,8,8,8,0]`；
   - 全选 B 蒙过模块测验：`7/8 → 0/8`。
6. **解析清洗**：`why` 尾部 `---` 清理 62 处（中段 1 处属正常分隔保留）。
7. **判定与交互**：陪练通过需 ≥3 轮 + ≥2 轮有据 + 划责任边界（后两条改为 block）；通过后延迟 1.8s 结算；`reuse` 句式词表扩充；通关页加「回看视频/讲义」；再练一遍二次确认；学习指引/结算页文案与实际一致。
8. **演示失败不降级**：`runWb` 不再回落规则骨架、成功后才记 `ran`、失败给出重试/WorkBuddy 兜底指引。

### 3. 模型代理（`supabase/functions/aidax-chat/index.ts`，v254，已部署）
- 根因：上游 `deepseek-flash` 默认带思考，代理 `MAX_TOKENS=800` 被推理 token 吃光 → 正文为空（`finish_reason=length, reasoning_tokens=800`）。
- 改动：`MAX_TOKENS 800→2400`、`TIMEOUT_MS 25000→45000`，新增 `reasoning_effort` 白名单（默认 `none`），`/ping` 回显。
- 部署：`npx supabase functions deploy aidax-chat --project-ref nyqiwjwzbpnepamldqto --use-api --no-verify-jwt --yes` → Deployed。
- 验证：`/ping` 返回 `"reasoning_effort":"none"`；M0U3 真提示词 POST `/chat` 返回正文（线上页面实测 2500–3600 字）。

### 4. 沉淀物
- `tools/course_content_lint.cjs`：9 门课通用内容检查（11 项，C1–C11），`--strict` 可作上线门禁；报告 `tools/data/course_content_lint_latest.json`。
- `tools/rebalance_quiz_options.cjs`：通用题库选项均衡（种子随机）。
- 《AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md》：三道关、判定口径、修复方法、上线/留档规范、SOP。
- 《AIDAX-其余8门课程-整改backlog-20261215.md》：其余 8 门逐门问题、批次排期、DoD。

## 二、验证结果

### 第一关 · 内容数据
- 人资 v3：**11/11 通过，P0 失败 0**。
- 9 门全量：65→66/99 通过，其余 8 门 P0 失败 16 项（已入 backlog）。

### 第二关 · 回归
- `tests/verify_v253_fixes.cjs`（本地）：**23/23 通过**（A 平台 10 项 + B 课程 13 项）。
- 既有回归：`verify_hr_course.cjs` 全稿验收通过；`course_quality_scan.py` 通过（64 单元/8 模块/640 段）；`verify_buffer_wait_and_spar_v245.cjs` 25/25；`verify_demo_no_script_v244.cjs` 22/22；`verify_mkt_audio.cjs` 0 问题；`audit_courses_inventory.cjs` 9 门正常盘点。
- 线上复核（`AIDAX_BASE=https://aidax.cn`）：见第三节。

### 第三关 · 模型与真实体验
- 线上代理真提示词返回正文（非骨架/非失败），`ran=true`。

## 三、线上复核（2026-12-15）
- 推送：`node tools/push_v253.cjs` → 16 个文件全部 OK（app.v189.js `a5d5e5e`、course_hr_deep.v3.js `c211e25` 等），Pages build `built`。
- 线上回归：**22/23**；唯一失败 A4b 系本机到 aidax.cn 网络极慢导致题库加载竞态（独立探针在题库就绪后 `score=4, correctIdx=0, mapped=[4,0,0,0,0]` 正常）。测试 A3 已改为轮询等待题库；A4b 待网络正常或二次复核确认。
  - 待补：线上 A4b 复核结果。

## 四、未解决/后续
1. 线上 A4b 在本机慢网环境下不稳定（产品逻辑已由探针验证正常，见上）；下次网络良好时复跑确认即可。
2. `why` 中段仍有 1 处 `---`（正常分隔，保留）。
3. 其余 8 门课 16 项 P0 + 内容类 P1/P2 未修，按 backlog 分批推进。
4. 各课程页引擎（演示不降级/陪练门槛/再练确认等）目前只改了人资 v3，其余 8 门需按 backlog B0 迁移。
