# AIDAX 学员端体验与内容质量 · 修复与准入标准 v1.0

> 产物日期：2026-12-15 ｜ 基线课程：AI 人资实战（v253 修复后）
> 适用：AIDAX 已上线的 9 门深版课 + 主站测评/学习中心链路
> 来源：《AIDAX-AI人资实战-学员体验走查-20261215.md》64 单元内容质量分析 → 逐项修复后的沉淀

---

## 0. 一句话结论（给后续课程负责人）

后续每门课上线前，必须按本文的**三道关**检查，且**第一关必须脚本全绿**：

```bash
# 第一关（内容数据，秒级，9 门课一次跑完）
node tools/course_content_lint.cjs --json tools/data/course_content_lint_latest.json
node tools/course_content_lint.cjs --course hr_deep --strict   # 上线门禁：P0 不过则退出码 1
```

当前基线（2026-12-15，人资 v253 修复后）：**人资 11/11 通过、P0 失败 0**；其余 8 门共 16 项 P0 失败，整改清单见《AIDAX-其余8门课程-整改backlog-20261215.md》。

---

## 1. 三道关（谁在什么时候跑什么）

| 关卡 | 时机 | 做了什么 | 工具 / 文件 | 通过条件 |
|---|---|---|---|---|
| **第一关 · 内容数据** | 每次改课程脚本后、推送前 | 解析课程脚本里的 `COURSE / QUIZ / QUIZ_BANK`，检查结构、答案分布、蒙题率、讲义三栏、模板、rubric、spar、解析清洗、题库脏项 | `tools/course_content_lint.cjs`（`--strict` 作门禁） | 全部 P0 通过；P1 无阻断项；P2 记录在 backlog |
| **第二关 · 浏览器端到端** | 推送前（本地 8777）与推送后（线上） | Playwright 注入真实账号态走完：场景恢复、测评入口、自适应出题与判分、移动端布局、课程内容断言、真实模型调用 | `tests/verify_v253_fixes.cjs`（`AIDAX_BASE=` 可切线上） | 断言全过（当前 23/23）、页面 `pageerror` 为 0 |
| **第二关 · 单课学员轻量走查** | 每门课修复前先跑一次，修复后再跑一次 | Playwright 真实点击走完：单元理解题提交、模块测验交卷、演示真调模型、陪练不合格应答与硬门槛、结算页回看/二次确认、390px 快检 | `tests/verify_course_walkthrough.cjs --courses <key>`（`--out` 指定留档目录） | 18 项断言全过；失败项写入该课 backlog 后再动手 |
| **第三关 · 模型与真实体验** | 涉及 AI 链路改动时 | 真实调用线上代理跑最长演示提示词；模拟「全选同一字母」「只看视频不做题」等偷懒学员 | 见 §3.6、§4 | 演示能拿到正文且非骨架；蒙题不能通关；陪练无依据不能通过 |

已有回归测试保持全绿（第二关补充）：
```bash
node tests/verify_hr_course.cjs                                   # 全稿结构/字数
python3 tools/course_quality_scan.py course_hr_deep.html          # 课程质量扫描
node tools/audit_courses_inventory.cjs                            # 9 门课盘点
AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_buffer_wait_and_spar_v245.cjs
AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_demo_no_script_v244.cjs
node tests/verify_mkt_audio.cjs
```
> 本地验收先起服务：在仓库根 `python3 -m http.server 8777 --bind 127.0.0.1`（后台运行）。

---

## 2. 检查项与判定口径（第一关 · 内容数据）

编号与 `tools/course_content_lint.cjs` 输出一一对应。**P0 = 不过不许上线；P1 = 上线前修或明确豁免并记录；P2 = 记入 backlog 排期**。

| 编号 | 级别 | 检查项 | 判定口径（脚本实现） | 修复方法 |
|---|---|---|---|---|
| C1 | P0 | 课程结构 | 模块 ≥ 8、单元 ≥ 64 | 补模块/补单元 |
| C2 | P0 / P1 | 单元理解题（`QUIZ_BANK`）答案位置均衡 | 题库非空（空则 P1「无题可出」）；`a ∈ {0,1,2,3}` 四个位置都出现，且最高占比 ≤ 40% | `tools/rebalance_quiz_options.cjs <course.js> --write` |
| C3 | P0 | 模块测验（`QUIZ`）答案位置均衡 | 同上（题目通常 32 题，四位置各 8 为均衡） | 同上 |
| C4 | P0 | 蒙题防护 | 「全选 A/B/C/D」任一字母能通过（≥60%）的模块数 = 0 | 同上；同时检查每题选项数与正确答案位置 |
| C5 | P1 | 解析清洗 | 每题 `why`/`tip` 非空；无尾部 `---`（模板残留）；中段 `---` 记入 detail | 脚本化清洗：把 `why` 尾部 `---` 去掉；`---` 仅作为题干内分隔时保留并复核 |
| C6 | P2 | 题库脏项 | 重复题干（同题面出现 >1 次）= 0；同题选项去空格后重复 = 0；选项凑字尾巴（`，先按这个推进` / `，后续再校准` 等）= 0；超长选项（>42 字）≤ 2 | 重写错项表述为等长干扰项，不靠加尾巴拉开差异 |
| C7 | P1 | 讲义三栏 | 每单元 `ppt` 为 `{method, case, demo}` 对象；每栏 ≥ 6 字；不以 `…`/`...` 截断；不等于交付物名；不是 `=交付物` 占位 | 为每单元重写三栏短讲义（方法一句 / 案例一条数据或事实 / 示范一个动作） |
| C8 | P1 | 做单元模板 | `step === 'todo'` 的单元，`template` 不得是 ≥3 行 `1｜____` 的空骨架 | 按交付物字段写专属模板（字段标题 + 填写提示） |
| C9 | P1 | 做单元 rubric | `rubric`（或 `deliverable.rubric`）去重后 ≥ 2 条、每条 ≥ 2 字、总字数 ≥ 12、无重复项 | 从 `deliverable.acceptance` 拆出全部要件（不要只截前 3 项）；能写成判断句更好（含数量/动作/可观察结果） |
| C10 | P1 | 陪练单元设定 | `step === 'spar'` 的单元必须有显式 `spar: {role, persona, mustAsk[≥3]}` | 逐单元补角色（谁在对面）、人设、3 个必问点；不再让运行时用标题前 18 字瞎猜 |
| C11 | P1 | 交付物字段齐全 | 做单元 `deliverable.name / acceptance` 与 `task` 均非空 | 补字段 |

> 说明：C2 的阈值「最高占比 ≤ 40%」是对 192 题/32 题规模的经验值（均衡 = 25%），不是要求严格等分；关键是**四个位置都出现**且**不能靠单字母蒙过**。

---

## 3. 逐类问题的修复方法（平台 + 内容）

### 3.1 题库答案均衡与蒙题（C2/C3/C4）
- 工具：`node tools/rebalance_quiz_options.cjs <course.js> [--write] [--seed=20261215]`
- 做法：`mulberry32` 种子随机，先把每题目标正确位按 `i%4` 循环后用种子整体洗牌，再搬迁正确项（其余选项保序补空位），只改 `opts` 顺序与 `a`，**不动题干/解析/答案语义**。
- 自检：脚本运行前后会打印 `[前] → [后]` 分布；再跑一次第一关确认 C2/C3/C4 绿。
- 人资实测：`QUIZ` `[1,28,3,0,0] → [8,8,8,8,0]`；`QUIZ_BANK` `[2,161,26,3,0] → [48,48,48,48,0]`；全选 B 蒙过模块测验 `0/8`（修复前可过 7/8）。

### 3.2 讲义三栏 / 做单元模板 / rubric / spar（C7–C10）
- 人资做法：新建 `tools/data/hr_content_v253.json`（按单元 id 存放 `ppt / template / spar / rubric`），由补丁脚本合并进课程脚本；别再手改 1.3MB 单文件。
- 补丁脚本模式（可复制到其他课程）：`tools/patch_hr_v253.cjs`
  - 先做代码补丁（`rep(name, old, new)` 断言唯一命中），再做数据 JSON 整体重写 `COURSE`；
  - 数据补丁只动 `COURSE`，避免误伤 `QUIZ`/`QUIZ_BANK` 字符串；
  - 输出新版本文件名（v2 → v3），旧文件保留可回滚，并改课程页 `<script src>`。
- 引擎共性问题（陪练硬门槛、结算回看、再练二次确认）的可复用小补丁：`tools/patch_walkthrough_common_v255.cjs`。它按「断言唯一命中 → 生成新版本 → 改页面引用」把三处代码补丁应用到任意同构课程脚本；首批用于金融 `v191` / 营销 `v7` / FDE 内部 `v252`，复跑 `tests/verify_course_walkthrough.cjs` 验证。
- 空题库补齐模式（金融 v192）：`tools/gen_finance_quiz_bank.cjs` 从每单元 `ppt.method` / `video.script[0]` / `transfer` 各出一题（核心方法 / 案例判断 / 迁移动作），干扰项取自其他单元并做重合度排序；生成后必须接 `tools/rebalance_quiz_options.cjs --write` 做 A/B/C/D 均衡。生成脚本内置硬断言：单元数 64、题数 192、最长选项 ≤42 字、题干不重复。
- rubric 拆解规则：按 `；` 切段 → 去前缀（一张表/一页表/一页纸）→ 按 `、，,` 拆项 → 去重 → 上限 6 项；拆不出的 4 个单元（M1U6/M2U5/M5U5/M7U6）走 JSON 手工覆盖。

### 3.3 演示「▶ 跑一遍」拿不到模型正文（P0-3，**根因在代理**）
- 根因：上游 `deepseek-flash` 是推理模型，默认 `reasoning_effort=high`，推理 token 把预算吃光 → `finish_reason=length`、`content=""`；而 `supabase/functions/aidax-chat/index.ts` 里 `MAX_TOKENS=800`、`TIMEOUT_MS=25000` 更放大了问题。**在客户端调大 `max_tokens` 无效（代理会截到 800）。**
- 修复（v254 代理，已部署）：
  - `supabase/functions/aidax-chat/index.ts`：`MAX_TOKENS 800 → 2400`、`TIMEOUT_MS 25000 → 45000`，新增 `reasoning_effort` 白名单（默认 `none`，请求体可覆盖为 `low/medium/high/max`），`/ping` 回显 `reasoning_effort`。
  - 部署命令（需要 `.env` 里的 `SUPABASE_ACCESS_TOKEN`）：
    ```bash
    set -a; . ./.env; set +a
    npx --yes supabase@latest functions deploy aidax-chat \
      --project-ref nyqiwjwzbpnepamldqto --use-api --no-verify-jwt --yes
    ```
  - 部署后必须验证：`curl .../functions/v1/aidax-chat/ping` 出现 `"reasoning_effort":"none"`，且用真实长提示词 POST `/chat` 返回 `finish_reason=stop` + 正文 > 1500 字。
- 客户端兜底（`llmChat`）：空正文/被截断时把预算抬到 2400 重试一次；`runWb` 调用显式传 `max_tokens:1800`；失败时**不再回落规则骨架**、不提前记 `ran`，明确提示"本次没拿到模型结果，可重试或把提示词贴到 WorkBuddy 跑"。
- ⚠️ 防复发：以后任何课程若在客户端「加预算」仍拿不到正文，**先查代理**（`grep MAX_TOKENS supabase/functions/*/index.ts`），不要只改前端。

### 3.4 陪练 / 做任务判定（学习目标效度）
- 陪练通过条件必须同时满足：≥3 轮、≥2 轮答案含具体依据、**说清责任边界**（哪些结论不下、留给谁判断）——后两条原为 `advice`，已改为 `block`（不满足不能通关）。
- 陪练角色取显式 `u.spar`（`sparOf` 不再只用 `u.spar||{}`）。
- 陪练通过后延迟 1.8s 结算并提示，先让学员看到终轮回复，再切结算页（避免"刚发出就被切走"）。
- 做任务 `reuse` 句式识别补充「请按/请帮/帮我/你是一名/给我」等，避免学员明明写了固定句式却判未填。
- 再练一遍加二次确认；通关页可「回看视频/讲义」，不必从零再练。

### 3.5 平台测评与学习中心链路（主站 `js/app.v189.js`，补丁见 `tools/patch_app_v253.cjs`）
| 问题 | 修法 | 验收断言 |
|---|---|---|
| 刷新/重登丢场景（role/industry/课程） | `restoreSceneAfterLogin()`：读 `localStorage['aidax_last_scene::<ownerKey>']` 恢复，并挂到登录/注册/游客入口、`needRoleOrBack`、`goDashboard`、`rebindOwned` | A1 |
| 已测学员被当"未测"、仪表盘推荐全乱 | `hydrateQuizFromHistory()`：内存无结果时从 `DB.all('quiz_results')` 最新一条回填 `quizScores` / `_quizResult`；`hasQuiz()` 先回填再判断 | A2 |
| 测评入口显示「共 0 道题库」/ 开始按钮无反应 | `renderBaseIntro` 未加载时显示「⏳ 正在加载题库…」或失败+重试按钮；`refetchCloud` 失败状态 `_quizBanksFailed`；`baseStart/baseRetake/selfStart` 先确保题库加载再启动；`finishBaseQuiz` 无题可交时退回 intro 并 toast | A3 |
| 自适应首题卡「正在抽取本题」 | `renderQuiz` 回调改为 `setTimeout(...,0)` 且守卫 `S.view==='quiz'`，避免同步回调重入 | A4 |
| 本地兜底题对象带答案（`_scores/_best` 泄露） | `localDrawQuestion` 只回 `q/scenario/explain/opts`；判分走 `localScore → quizMappedScores → quizLocalSource` 按题面/选项文本回查 | A4 / A4b |
| 无云端 token 时常模区空白 | `renderResults` 在无 `_cloudJwt` 时置 `_norms={_unavailable:true}`；`renderNormsCard` 显示「📊 常模对比暂不可用（不影响你的测评结果与推荐）」 | 手动看结果页 |
| 云端请求可能永久挂起 | `fetchCloud` 加 `AbortController` 10s 超时 | 代码审计 |
| 学习计划周数与实际不符 / 建议提 ChatGPT | `weeks = min(8, ceil(ordered.length/2))`；建议改为「WorkBuddy（或同类 DeepSeek 助手）」 | 手动看学习计划 |
| 账号页手机号/邀请码明文、历史测评阶段乱标 | `maskPhone4` / `maskRedeemCode` 打码；阶段按 `phase==='pre' ? 前测 : (cycleId && phase==='post' ? 后测 : 第 N 次)` | 手动看账号页 |
| 移动端 390px 课程卡标题被压成竖排 | `app.html` 加 `#v253-mobile` 媒体查询：`.course-card` 换行、`course-title` 恢复横向断词 | A5 |

### 3.6 课程页入口与文案一致
- 学习指引不再说「全部通关后左侧栏才出现测验入口」；与侧栏实际入口（随时可点 📝 模块测验，建议学完 8 单元再测）一致。
- 结算页服务类按钮文案改为「生成评审指令（去 WorkBuddy 跑，回来填分）」，不误导为自动打分。

---

## 4. 上线与留档规范

1. **版本文件名破缓存**：改动 `js/app.v*.js`、`js/course_*.js` 一律另存新版本号（如 v2→v3、v188→v189），页面引用同步改；旧文件保留。
2. **推送脚本**：`tools/push_vNNN.cjs`（GitHub Contents API，从 `.env` 读 `GH_TOKEN`），每文件写清 commit message；推完等 Pages 构建，再 `AIDAX_BASE=https://aidax.cn node tests/verify_v253_fixes.cjs` 线上复核。
3. **上线记录**：`AIDAX-vNNN-<主题>上线记录.md`，必须包含：问题清单 → 改动文件与版本 → 第一/二/三关结果 → 线上复核输出 → 未解决项。
4. **数据/工具脚本一并入库**：`tools/data/*.json`（内容数据）、`tools/patch_*.cjs`、`tools/rebalance_quiz_options.cjs`、`tools/course_content_lint.cjs`、`tests/verify_*.cjs`，保证下门课可复制流程。
5. **代理改动单独记录**：`supabase/functions/*/index.ts` 改动属于线上服务变更，必须在记录里写明部署命令、部署前后 ping 输出、真实长提示词验证结果。

---

## 5. 后续课程复用的操作顺序（SOP）

1. 跑 `node tools/course_content_lint.cjs --course <key>`，把失败项按 P0/P1/P2 归类（结果同时写入 `tools/data/course_content_lint_latest.json`）。
2. 题库类（C2/C3/C4/C6）：先跑 `rebalance_quiz_options.cjs` 预览，再 `--write`；C6 重复题干/凑字尾巴单独修文案。
3. 内容类（C7/C8/C9/C10）：建 `tools/data/<课程>_content_vNNN.json` + `tools/patch_<课程>_vNNN.cjs`（复制人资脚本改 id 列表与数据），生成新版本课程脚本并改页面引用。
4. 第二关：跑 `verify_v253_fixes.cjs`（课程段按新课程 key/unit 改写），再跑本课程已有回归。
5. 推送 + 线上复核 + 写上线记录；更新 backlog 勾选状态。

---

## 附：v253 人资基线实测数字（供后续课程对照）
- 单元 64（understand 16 / demo 16 / todo 16 / spar 16），模块 8。
- 理解题 192 题：`[48,48,48,48]`（修复前 `[2,161,26,3]`，84% 在 B）；模块测验 32 题：`[8,8,8,8]`（修复前 87.5% 在 B，M2/M4/M5/M6/M7 四题全 B）。
- 全选 B 蒙过模块测验：0/8（修复前 7/8）；全选 B 可过的单元：0。
- `why` 尾部 `---`：0（修复前 62 处）；`why` 中段 `---`：1（保留，属正常分隔）。
- 模板：通用四行骨架 0/16；rubric：16/16 ≥2 条；spar：16/16 显式设定。
- 演示模型：M0U3 真提示词经代理返回 2955 字正文（修复前 `content=""`、`reasoning_tokens=800`）。
- 第二关：23/23 通过；本地原有回归：全稿验收通过、质量扫描通过、盘点 9 门、buffer/spar 25/25、demo 22/22、配音映射 0 问题。
