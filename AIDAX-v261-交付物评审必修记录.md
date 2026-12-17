# AIDAX v261 — 交付物评审改必修 + 陪练 AI rubric 判定 + 入学员档案（2026-12-16）

## 1. 做了什么

把复盘手册教学 P0 第 2 项（原「交付物评审选学自评」）改成必修闭环，覆盖 9 门深版课共 **140 个「我要做」单元**（其余理解/演示/陪练环节不改）。

### 1.1 学员端：从自评到「自检 → AI 判 → 存档」
- 评审弹窗改为 **rubric 自检 → 陪练 AI 判定**：
  - 自动带入本单元已提交的产出终稿，列出该单元 `rubric` + `deliverable.rubric` 去重后的 **2–3 条**评分要点；
  - 学员必须逐条勾选「我已按这条自检过」（至少 2 条）才能提交；
  - 提交后调用课程已有 AI 陪练通道 `llmChat`，按 2–3 条 rubric 逐条给 0–100 子分 + 一句具体判定，并给 2–3 条可执行改法，输出 JSON 机器可读。
- **硬门槛**：`computeUnit(uid)` 的 todo 分支新增校验——没有与当前终稿 hash 匹配的评审记录、或 AI 判定未达 60 分，结算会被拦住并提示「完成交付物评审（必修）」；通过后按「原自动评分 + AI 判定」各 50% 计入单元分。
- **改稿即失效**：修改产出终稿后旧评审 hash 不匹配，必须重新提交判定，不能拿旧分通关。
- **AI 未接通兜底**：代理不可用时自动退回本地规则判定（复用 `scoreWorkText`），明确标注「本地规则判定」并提示恢复连接后可重评；必修流程不因上游故障卡死。
- 旧版「复制评审指令 → 手动回填 0–100 分」改为可选辅助按钮，手动分数不再单独满足必修门禁。

### 1.2 学员档案：逐条判定与改法都留下
每次评审写入账号级 `prog.reviews['u_'+uid]`（分数、结论、2–3 条逐项子分与判定、改法、自检勾选、来源 ai/local、时间、产出 hash），同步写 `prog.scores`；`syncMapProgress()` 把 reviews 回写主站账号级 `ai_training_progress[课程模块].reviews`，主站导出的测评报告新增 **「交付物评审记录（必修 · rubric 交叉判定）」** 表格（课程模块 / 单元 / 分数 / 结论 / 判定来源）。
顺带修复历史遗留 Bug：导出报告模板引用 `dateStr` 但函数内未声明，会直接抛 `ReferenceError`；现已声明。

### 1.3 文案
学习指引、结算页「下一步」中的「可选 · 作能力佐证」统一改成「必修 · rubric 自检 + AI 判定」。

## 2. 版本与文件

| 课程 | 旧 → 新 | 课程 | 旧 → 新 |
|---|---|---|---|
| 人资 | v3 → **v4** | 营销 | v7 → **v8** |
| FDE 内部 | v252 → **v253** | 金融 PM | v192 → **v193** |
| 新人通识 | v193 → **v194** | 零售 PM | v192 → **v193** |
| 汽车 PM | v194 → **v195** | FDE 前线 | v27 → **v28** |
| AI Coding | v8 → **v9** | 主站 | v191 → **app.v192.js?v=261** |

旧版 JS 全部保留可回滚；9 个课程 HTML 与主站 `app.html` 引用已同步。
新工具：`tools/patch_deliverable_review_v261.py`（可复跑、`--check` 干跑）；`tests/verify_v261_deliverable_review.cjs`。
同步更新：`tests/verify_course_walkthrough.cjs` 8 门版本；`tests/verify_v259_assessment.cjs` / `tests/verify_v260_quiz_source.cjs` 的版本断言放宽为 v260/v261。

## 3. 验证（本地）

- `verify_v261_deliverable_review.cjs`：**45/45**（9 门引用；新人/人资/研发 3 门代表课逐课验证：未评审不能结算、自检弹窗、AI 判 3 条 + 3 条改法、档案落库、通过后可结算、改稿后旧评审失效、AI 断开本地兜底、主站导出报告含评审记录、零 JS 报错）。
- 课程走抽查（新人/研发）：**36/36**（各 18/18）。
- 既有回归：`verify_v253_fixes` **23/23**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**。
- 报告：`review_v261_deliverable_20261216/verify_report.json`；截图 `shots/course_newbie_deep_review.png` 等。

## 3.1 线上复核（推送后）
- Pages 构建完成后线上跑同样四套：`verify_v261_deliverable_review` **45/45**、`verify_course_walkthrough`（新人/研发）**36/36**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**。

## 4. 待办（不变）

- ④ 企业侧轻量学习看板 + 学员学习报告 PDF（L3 30/60/90 行为跟踪后置）。
- ① 0–1 周收尾：清 `mkt_deep` / `fde_internal` 的 6 项 P0；4 门已上线课 hr/mkt/finance/fde_internal 演示 `shPromptText` 补素材原文兜底；走查脚本补 `hr_deep` 配置。
- 观测项：AI 评审调用量/成本与本地兜底比例（上线后由④看板承接）。
