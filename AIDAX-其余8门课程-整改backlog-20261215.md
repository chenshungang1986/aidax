# AIDAX 其余 8 门深版课 · 整改 Backlog（v1，2026-12-15）

> 依据：`node tools/course_content_lint.cjs` 全量结果（报告：`tools/data/course_content_lint_latest.json`）+ 人资 v253 修复经验
> 基线：**AI 人资实战已 11/11 通过、P0 失败 0**，本表只列其余 8 门
> 通用工具：`tools/rebalance_quiz_options.cjs`（题库均衡）、`tools/course_content_lint.cjs --strict`（门禁）、`tests/verify_v253_fixes.cjs`（第二关模板）、`tests/verify_course_walkthrough.cjs --courses <key>`（单课学员轻量走查，18 项）
> 首批 3 门轻量走查实测（2026-12-15，报告 `review_courses_20261215/walkthrough_report.json`）：金融 14/18、营销 15/18、FDE 内部 15/18；三门共同失败项为「陪练无责任边界仍可通关」「结算页无回看入口、再练一遍无二次确认」，金融另有 `QUIZ_BANK` 为空。走查发现的脚本未覆盖问题需在对应 B0/B3 修复后复跑。
> **共性问题已修（v255 批次，2026-12-15）**：`tools/patch_walkthrough_common_v255.cjs` 统一生成金融 `v191` / 营销 `v7` / FDE 内部 `v252` 并改页面引用；复跑报告 `review_courses_20261215_v255/walkthrough_report.json`：**53/54 通过**（金融 17/18、营销 18/18、FDE 内部 18/18）。三门共性问题全部通过；金融仅剩 `QUIZ_BANK` 为空（属 B1 补题，非共性问题）。
> **金融补题已完成（v256 批次，2026-12-15，本地）**：`tools/gen_finance_quiz_bank.cjs` 按 64 单元 × 3 题生成 192 道理解题（核心方法 / 案例判断 / 迁移动作），并用 `tools/rebalance_quiz_options.cjs` 均衡：`QUIZ_BANK` 192 题 `[48,48,48,48]`，模块测验 32 题 `[8,8,8,8]`，全选同一字母通关 0/8。金融 v192 走查 **18/18**；lint **10/11、P0 失败 0**（仅剩 C7 P1：M2U5 / M3U5 讲义 demo 过短）。报告 `review_finance_quiz_v256/walkthrough_report.json`。
> **AI 通识学员轻量走查（2026-12-15，报告 `review_newbie_20261215/walkthrough_report.json`）**：**15/18**；失败 3 项与首批共性相同——陪练「划责任边界」未作为硬门槛（不划边界仍以 75 分通关）、结算页无「回看视频/讲义」入口、「再练一遍」无二次确认且取消后仍清空进度。演示真调拿到 1770 字正文、模块测验真实交卷 4/4、390px 无溢出、零 JS 报错。另发现学习目标障碍：演示正文以「素材内容缺失」开头，课程示例素材只有编号无字段，新学员照做会得到空结果，需在 B3 补示例素材；结合 lint 基线，B1 需补 C 位置（`[64,64,0,64]`）、B2 需清 81 处凑字尾巴。
> 标准文档：《AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md》
> 排期表（Excel）：`AIDAX-其余8门课程-整改排期表-20261215.xlsx`（总览 / 排期甘特图 / 任务明细 / 课程问题台账 / 里程碑 / 验收看板 / 周负荷 / 说明）

## 剩余 5 门 · 走查与整改结果（v257 批次，2026-12-15，本地）

### 第一阶段 · 5 门轻量走查基线（`tests/verify_course_walkthrough.cjs`，每门 18 项）

| 课程 | key | 基线通过 | 基线失败项 | lint 基线（P0/P1/P2 主要问题） | 复跑结果 |
|---|---|---|---|---|---|
| AI 通识（新人与应届生） | newbie_deep | 15/18 | 陪练「划责任边界」非硬门槛；结算页无回看；再练无二次确认（取消后清空进度） | C2 理解题 `[64,64,0,64]`；C6 凑字尾巴 81（含同类尾巴共 163 处） | **18/18**（`review_newbie_deep_v257_20261215`） |
| 零售 AI 产品经理 | retail_pm | 15/18 | 同上 3 项 | C2 `[63,64,0,64]`；C6 重复题干 22 / 同题重复选项 1 / 凑字尾巴 156 | **18/18**（`review_retail_pm_v257_20261215`） |
| 汽车 AI 产品经理 | auto_ai_pm | 15/18 | 同上 3 项 | C6 超长选项 7（>42 字），无 P0 | **18/18**（`review_auto_ai_pm_v257_20261215`） |
| FDE 前线部署 | fde_deep | 15/18 | 同上 3 项 | C2 `[2,114,11,1]`、C3 `[0,12,4,0]`、C4 全选 B 过 4/8；C6 重复题干 16；C7 讲义 18 处 | **18/18**（`review_fde_deep_v257_20261215`） |
| AI Coding（研发） | dev_deep | 15/18 | 同上 3 项 | C2 `[6,109,8,6]`、C3 `[1,13,1,1]`、C4 全选 B 过 5/8；C6 重复题干 18；C7 71 处（52 单元 demo）；C9 M6U8；C10 spar 0/7 | **18/18**（`review_dev_deep_v257_20261215`，无 demo 步骤按 todo 等价验收） |

> 说明：`fde_deep` / `dev_deep` 实际为 65 单元（含开篇单元），走查配置 `expectUnits: 65`；其余 3 门 64 单元。走查脚本 `COURSES` 已补齐 5 门当前版本 js 文件名。5 门基线失败项完全一致（均为 B0 共性问题），已按 B0+B1+B2+B3 逐门修复，详见《AIDAX-v257-剩余5门修复记录.md》。

## 线上复核与 v258 补修（2026-12-16）

- v257 已推送 GitHub Pages（`tools/push_v257.cjs`，24 文件），aidax.cn 5 门课程页已切新版本；v257 线上走查 5 门均 18/18。
- **线上复核新发现**：`retail_pm`、`auto_ai_pm` 演示单元未填表格时提示词只带素材编号，模型回复「素材正文是空的，只有编号」（与 v257 已修的 newbie 同源）。已按同一方案补修：retail → `v192`、auto → `v194`（`tools/patch_demo_raw_v258.cjs`），走查脚本演示项新增「非空素材提示」反断言；`tools/push_v258.cjs` 推 10 文件。
- v258 线上复验：5 门均 **18/18**（`review_<key>_online_v258/walkthrough_report.json`）。
- 同源隐患（未改，下一批处理）：`hr_deep.v3`、`mkt_deep.v7`、`finance_pm_deep.v192`、`fde_internal_deep.v252` 的 `shPromptText` 同样缺未填格素材原文兜底。

## 总览（第一关实测）

| 课程 | key | 通过/检查 | P0 失败 | 主要问题（按优先级） |
|---|---|---|---|---|
| AI 营销实战 | mkt_deep | 6/11 | 3 | 理解题 88% 在 B、模块测验 84% 在 B、全选 B 过 8/8 模块；16 个陪练单元无显式 spar；讲义三栏 16 处 demo=交付物名；模板仍偏通用 |
| FDE 企业内部版 | fde_internal | 4/11 | 3 | 理解题 85% 在 B、模块测验 93.8% 在 B、全选 B 过 7/8；重复题干 16；讲义 16 处问题；rubric 信息量不足 4 处；陪练 15/15 无显式 spar |
| FDE 前线部署 | fde_deep | 6/11 | 3 | 理解题 89% 在 B、模块测验 75% 在 B、全选 B 过 4/8；重复题干 16；讲义 18 处截断/过短 |
| AI Coding（研发） | dev_deep | 4/11 | 3 | 理解题 84.5% 在 B、模块测验 81% 在 B、全选 B 过 5/8；重复题干 18；讲义 71 处（demo=交付物名/过短）；rubric 1 处；陪练 7/7 无显式 spar |
| AI 通识（新人与应届生） | newbie_deep | 9/11 | 1 | 理解题只用了 3 个位置（C 位置 0 题）`[64,64,0,64]`；选项凑字尾巴 81 处 |
| 汽车 AI 产品经理 | auto_ai_pm | 10/11 | 0 | 仅 P2：超长选项 7 处（>42 字） |
| 金融 AI 产品经理 | finance_pm | 7/11 | 2 | **单元理解题题库 `QUIZ_BANK` 为空**（学员端无理解题可出）；模块测验 68.8% 在 B、全选 B 过 5/8；讲义 2 处 demo 过短 |
| 零售 AI 产品经理 | retail_pm | 9/11 | 1 | 理解题只用了 3 个位置 `[63,64,0,64]`；重复题干 22；同题重复选项 1；凑字尾巴 156 处 |

---

## 通用批次（先做，收益最大）

### B0 · 课程页引擎修复迁移（8 门课，代码层）
人资 v3 里已修但**其余课程脚本各自一份播放器代码**，需逐门迁移（可照 `tools/patch_hr_v253.cjs` 的 `rep` 列表改）：
- [ ] `runWb` 演示失败不再回落规则骨架、不提前记 `ran`，失败给可重试提示（对应代理已修，正文能拿到）
- [ ] `llmChat` 推理预算重试 + `runWb` 传 `max_tokens:1800`
- [ ] 陪练通过门槛：≥3 轮 + ≥2 轮有据 + 划边界（原为 advice → block）；`sparSystem` 用 `sparOf(u)`；通过后延迟结算
- [ ] 做任务 `reuse` 句式识别补词（请按/请帮/帮我/你是一名/给我）
- [ ] 再练一遍二次确认 + 通关页「回看视频/讲义」
- [ ] 学习指引/结算页文案与侧栏、实际按钮一致
> 验收：每门课挑 1 个 demo 单元真跑一次模型、1 个 spar 单元故意"无依据/不划边界"应答应不通过。

### B1 · 题库答案均衡（C2/C3/C4，8 门一起跑）
- [ ] 对 8 门课程脚本依次执行并复核：
  `node tools/rebalance_quiz_options.cjs js/<course>.js --write`
  复制为新版本文件名（如 `course_mkt_deep.v7.js`）再改页面引用，旧版保留。
- [ ] 重点：`mkt_deep / fde_internal / fde_deep / dev_deep / finance_pm` 的模块测验；`newbie_deep / retail_pm` 需补第 3 个正确位置（当前 `[...,0,...]`）。
- [ ] 金融 PM 另需补齐 `QUIZ_BANK`（64 单元 × 3 题）——当前为空是内容缺口，须从单元 `objective/task` 出题。
> 验收：`node tools/course_content_lint.cjs --course <key> --strict` 中 C2/C3/C4 绿；全选任一字母通关模块数 = 0。

### B2 · 题库脏项（C6，P2）
- [ ] 重复题干：`fde_internal 16 / fde_deep 16 / dev_deep 18 / retail_pm 22`（同一题面在 QUIZ 与 QUIZ_BANK 或不同单元重复）→ 改写或按单元差异化。
- [ ] 凑字尾巴：`newbie_deep 81 / retail_pm 156`（选项末尾「，先按这个推进」「，后续再校准」等）→ 重写为等长干扰项，不加尾巴。
- [ ] 超长选项：`auto_ai_pm 7` 处 >42 字 → 压缩到 30 字内。
- [ ] `retail_pm` 同题重复选项 1 处 → 改错项。

### B3 · 讲义三栏 / 模板 / rubric / spar（C7–C10，内容层）
按 §3.2 的人资模式：`tools/data/<课程>_content_vNNN.json` + `patch_<课程>_vNNN.cjs`。
- [ ] **mkt_deep**：16 处 `demo` 栏等于交付物名 → 改写为示范动作；16 陪练补显式 `spar`；做单元模板仍是"1. 2. 3. ____"通用骨架 → 按交付物字段重写。
- [ ] **fde_internal**：讲义 16 处（过短/等于交付物名）→ 重写；4 个做单元 rubric 信息量不足 → 拆验收全部要件；15 个陪练补显式 `spar`（数量口径以 lint 为准）。
- [ ] **fde_deep**：18 处 `case` 截断 / `method` 过短 → 重写（16 个陪练已有显式 spar，保持）。
- [ ] **dev_deep**：71 处讲义问题（`demo` 等于交付物名为主）→ 重写；7 个陪练补显式 `spar`；1 处 rubric（M6U8）补要件。
- [ ] **finance_pm**：2 处 `demo` 过短（M2U5/M3U5）→ 重写。
- [ ] **newbie_deep / auto_ai_pm / retail_pm**：C7/C8/C9/C10 已通过，仅随 B0 迁移代码修复即可。

### B4 · 解析清洗（C5）
8 门课 C5 当前均已通过（无 `---` 残留），维持；后续改题时禁止把 `---` 带入 `why` 尾部。

---

## 建议排期（按投入产出）

| 批次 | 内容 | 涉及课程 | 产出 |
|---|---|---|---|
| 第 1 批 | B1 题库均衡 + B2 脏项（纯数据、脚本半自动） | 8 门 | 每门新 js 版本 + lint 绿 |
| 第 2 批 | 金融 PM 补 `QUIZ_BANK`；营销/FDE/研发补 spar 与讲义 | mkt / fde_internal / fde_deep / dev_deep / finance_pm | 内容 JSON + 补丁脚本 |
| 第 3 批 | B0 引擎修复迁移 + 逐门第二关回归 | 8 门 | `tests/verify_v2xx_<课>.cjs` + 上线记录 |
| 第 4 批 | 第三关真实学员体验复走（每门 1 个 demo 单元真调模型 + 1 个 spar 不通过用例） | 8 门 | 复核记录 |

---

## 验收口径（每门课完成定义 DoD）
1. `node tools/course_content_lint.cjs --course <key> --strict` 退出码 0（P0 全绿，P1 全绿或豁免已记录）。
2. 课程页 Playwright 回归：0 pageerror；1 个演示单元真调模型返回正文；1 个陪练单元无依据应答不通过。
3. 页面引用新版本 js（破缓存），旧版本保留；`tools/audit_courses_inventory.cjs` 能正常盘点。
4. 写上线记录（对照标准文档 §4），并回写本 backlog 勾选状态。
