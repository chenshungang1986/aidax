# AIDAX-v257 · 剩余 5 门深版课学员体验与内容质量修复记录（本地）

> 日期：2026-12-15 ｜ 范围：newbie_deep / retail_pm / auto_ai_pm / fde_deep / dev_deep（本地修复与验证，**未推送上线**）
> 依据：《AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md》《AIDAX-其余8门课程-整改backlog-20261215.md》
> 产物脚本：`tools/patch_five_v257.cjs`（B0 引擎六项 + B2 脏项 + B3 内容一次生成新版本 js 并切换页面引用）

## 一、第一阶段 · 5 门走查基线（修前）

统一走查脚本：`tests/verify_course_walkthrough.cjs --courses <key> --out review_<key>_20261215`

- 先在脚本 `COURSES` 补齐 retail_pm / auto_ai_pm / fde_deep / dev_deep（newbie_deep 已存在）；`fde_deep`、`dev_deep` 实际 65 单元，`expectUnits` 设 65。
- dev_deep 无 `demo` 步骤（understand 46 / todo 12 / spar 7），走查第 8 项按 todo 单元真实提交 + 自动评分等价验收，仍保留 18 项断言。

| 课程 | 基线报告 | 通过 | 失败项（3 项） |
|---|---|---|---|
| newbie_deep | `review_newbie_deep_20261215/walkthrough_report.json`（`review_newbie_20261215` 同源） | 15/18 | 陪练「划责任边界」为硬门槛；结算页有「回看视频/讲义」；「再练一遍」二次确认且取消不清进度 |
| retail_pm | `review_retail_pm_20261215/walkthrough_report.json` | 15/18 | 同上 3 项 |
| auto_ai_pm | `review_auto_ai_pm_20261215/walkthrough_report.json` | 15/18 | 同上 3 项 |
| fde_deep | `review_fde_deep_20261215/walkthrough_report.json` | 15/18 | 同上 3 项 |
| dev_deep | `review_dev_deep_20261215/walkthrough_report.json` | 15/18 | 同上 3 项 |

其余通过项：页面加载指定版本、单元数正常、模块测验 8 个、理解题可答可交、做任务区正常、模块测验交卷得分、模型探测已连接、演示「跑一遍」拿到正文（或 dev 等价 todo 评分）、陪练无依据不计轮次、有据硬门槛、合格可通关、390px 无溢出、零 JS 报错。

基线 lint 问题（详见 §三 各门修复前后对比）：newbie/retail 缺 C 位理解题答案 + 凑字尾巴；auto 7 处超长选项；fde_deep C2/C3/C4 + 16 重复题干 + 18 处讲义；dev_deep C2/C3/C4 + 18 重复题干 + 71 处讲义 + M6U8 rubric + 7 个陪练缺显式 spar。

## 二、B0 引擎六项（5 门统一迁移）

`tools/patch_five_v257.cjs` 对 5 门同构引擎做了 13 处断言唯一命中的代码替换（5 门全部命中 1 次）：

1. `llmChat` 超时 45s → 90s；推理模型被截断/空正文时预算提到 2400 重试一次；空回复给可重试提示。
2. `runWb`：移除入口处提前 `setAct(uid,'ran',1)`，改为拿到模型正文后才记 `ran`；成功调用 `llmChat` 显式 `max_tokens:1800`；失败只报「模型调用失败」+ 重试/WorkBuddy 兜底指引，不再回落规则骨架。
3. 陪练判定：`≥2 轮有据`、`划责任边界` 由 `advice` 改为 `block`（硬门槛）；`sparSystem` 改用 `sparOf(u)`；通过后延迟 1.8s 结算，先让学员看到终轮回复。
4. 做任务 `reuse` 句式识别补齐 `请按/请帮/帮我/你是一名/给我`。
5. 结算页 add「回看视频 / 讲义」（`reviewUnit`）并把服务按钮文案改为「生成评审指令（去 WorkBuddy 跑，回来填分）」；通关卡片加「回看视频/讲义」；「再练一遍」走 `confirmReplay` 二次确认，取消不清空进度，确认后同时重置 `prog.pos/posAt`。
6. 学习指引文案与实际入口一致：侧栏「📝 模块测验」随时可点（建议学完 8 单元再测）；下一步按钮文案对齐「继续下一个单元」。

## 三、逐门修复与验证

### 1. newbie_deep → `js/course_newbie_deep.v193.js`（`course_newbie_deep.html`）

- B1 均衡：理解题 `[64,64,0,64]` → `[48,48,48,48]`；模块测验 `[8,8,8,8]`；全选同字母通关 0。
- B2 脏项：清理凑字尾巴 163 处（lint 统计 81 → 0，含同类「，先跑起来看效果」「，边做边调整细节」等）；重复题干/选项 0。
- B3 演示材料：`shPromptText` 在学员尚未填格的素材行附上原文（标注来源 `src` + 原文 160 字），提示词从「只有编号 T01–T06」变为带可照做素材原文；交付物要求与判分不变。走查演示正文由空结果变为 2146 字结构化整理结果。
- 验证：lint **11/11、P0 0**（`--strict` 退出码 0）；走查 **18/18**。

### 2. retail_pm → `js/course_retail_pm_deep.v191.js`（`course_retail_pm_deep.html`）

- B1 均衡：理解题 `[63,64,0,64]` → `[48,48,48,48]`。
- B2 脏项：清理尾巴 176 处（lint 156 → 0）；重复题干 22 → 0（12 个「放行标准之一是？」及「他问样本是否？」等按单元场景/why 改写成专属题干，并保留 BANK.M?U1 与模块题的差异）；`QUIZ.M2[2]` 重复占位选项「（其余三项已列出）」改为两个真错项「会员权益与积分」「复购提醒与召回」，答案仍为「老板心情」。
- 验证：lint **11/11、P0 0**；走查 **18/18**。

### 3. auto_ai_pm → `js/course_auto_ai_pm_deep.v193.js`（`course_auto_ai_pm_deep.html`）

- B1 均衡：理解题 `[49,48,47,48]` → `[48,48,48,48]`，模块 `[8,8,8,8]`。
- B2 脏项：7 处 >42 字选项压到 20–27 字（保留原意与正确答案位置语义），并清 1 处「，先跑起来」尾巴；lint C6 全 0。
- 验证：lint **11/11、P0 0**；走查 **18/18**。

### 4. fde_deep → `js/course_fde_deep.v27.js`（`course_fde_deep.html`）

- B1 均衡：理解题 `[2,114,11,1]` → `[32,32,32,32]`；模块测验 `[0,12,4,0]` → `[5,4,4,3]`；全选同字母通关 4 → 0。
  - 注：本课每模块仅 2 道模块题，rebalance 后 M2 两题同落 D 仍可「全选 D」通关，追加逐模块去重（M2 第二题选项互换至 A 位），全局占比仍 ≤40%。
- B2 脏项：重复题干 16 → 0（8 个模块的 `BANK.MxU1[0..1]` 按单元场景重写题干，QUIZ 模块题保留）。
- B3 讲义：C7 18 处全部重写（15 个单元）：截断的 case 补全为完整案例句，过短的 method/demo 补成可执行方法/示范动作；不再以 `…` 结尾、不再等于交付物名。16 个陪练显式 spar 保持原样。
- 验证：lint **11/11、P0 0**；走查 **18/18**（演示走 `demoPromptOf` 兜底，真调模型 2125 字）。

### 5. dev_deep → `js/course_dev_deep.v8.js`（`course_dev_deep.html`）

- B1 均衡：理解题 `[6,109,8,6]` → `[33,32,32,32]`；模块测验 `[1,13,1,1]` → `[5,4,4,3]`；全选同字母通关 5 → 0（同 fde 处理 M2 同字母重复）。
- B2 脏项：重复题干 18 → 0（`BANK.MxU1[0..1]` 16 条按单元场景重写 + `BANK.M0U6[1]`、`BANK.M5U8[1]` 2 条改写）。
- B3 讲义：C7 71 处（52 个单元的 `ppt.demo` 等于交付物名或过短）全部重写为「在 WorkBuddy 里真跑一遍 + 对照 rubric 首条自检 + 改稿提交」的示范动作；C9 `M6U8` rubric 扩为 4 条要件（代码可运行自测 / 测试覆盖边界 / 文档写清交接 / PR 含改动点与回滚）并同步 `deliverable.rubric`；C10 为 M1U7–M7U7 共 7 个陪练补显式 `spar{role, persona, mustAsk[3]}`。
- 验证：lint **11/11、P0 0**；走查 **18/18**（无 demo 步骤，第 8 项以 todo 单元真实提交 + 自动评分等价验收：`gradeWork` 返回 55 分与逐项建议）。

## 四、版本、引用与验证汇总

| 课程 | 旧版本（保留可回滚） | 新版本 | 页面 | lint（strict） | 走查 |
|---|---|---|---|---|---|
| newbie_deep | `course_newbie_deep.v192.js` | `course_newbie_deep.v193.js` | `course_newbie_deep.html` | 11/11 · P0 0 | 18/18 |
| retail_pm | `course_retail_pm_deep.v190.js` | `course_retail_pm_deep.v191.js` | `course_retail_pm_deep.html` | 11/11 · P0 0 | 18/18 |
| auto_ai_pm | `course_auto_ai_pm_deep.v192.js` | `course_auto_ai_pm_deep.v193.js` | `course_auto_ai_pm_deep.html` | 11/11 · P0 0 | 18/18 |
| fde_deep | `course_fde_deep.v26.js` | `course_fde_deep.v27.js` | `course_fde_deep.html` | 11/11 · P0 0 | 18/18 |
| dev_deep | `course_dev_deep.v7.js` | `course_dev_deep.v8.js` | `course_dev_deep.html` | 11/11 · P0 0 | 18/18 |

- 同步更新的硬编码引用：`tests/verify_course_walkthrough.cjs`（5 门配置 + dev 等价验收）、`tools/audit_courses_inventory.cjs`、`tests/qa_dotjump_v180.cjs`（newbie → v193）、`tests/verify_buffer_wait_and_spar_v245.cjs`（dev → v8）、`course_dev_deep_local.html`。
- 既有回归：`node tools/audit_courses_inventory.cjs` 正常盘点 9 门；`node tests/qa_dotjump_v180.cjs` **10/10 通过**；`AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_buffer_wait_and_spar_v245.cjs` **25/25 通过**。
- 全量 lint：`tools/data/course_content_lint_latest.json` 已更新（9 门 **86/99** 通过；剩余 6 项 P0 属 mkt_deep / fde_internal，不在本批次范围）。
- 5 门新走查报告：`review_<key>_v257_20261215/walkthrough_report.json`（均 18/18，含 shots）。

## 五、遗留与下一步

1. **未推送**：本轮仅本地修复与验证，未执行 GitHub Pages 推送；新版本 js / 页面 / 脚本 / 文档已就绪，待人工确认后走统一推送脚本并做线上复核。
2. 剩余 P0 课程：`mkt_deep`（C2/C3/C4）、`fde_internal`（C2/C3/C4）仍按 backlog 后续批次处理。
3. `fde_deep` / `dev_deep` 每模块模块测验仅 2 题，已通过「同模块两题不同字母」满足 C4；如后续扩题建议补到 4 题/模块。
4. 资料库/线上 `tools/gen_v253_schedule_materials.cjs`、`tools/patch_credit_voice_matched_v252.cjs` 属历史生成/补丁脚本，保留原基线版本不追改。

## 六、线上推送与复核（2026-12-16）

- **推送**：`tools/push_v257.cjs` 推 24 个文件（5 个新 js 先推、5 个课程页后推、工具脚本、lint 报告、5 份本地走查报告、留档）；GitHub API 回读 blob sha 全部 MATCH；Pages 约 2 分钟后生效，aidax.cn 页面引用与 5 个新 js 均 200。
- **v257 线上复核**（`AIDAX_BASE=https://aidax.cn`）：5 门 **18/18**。复核暴露一处本地 lint/走查未拦截的遗留：`retail_pm`、`auto_ai_pm` 演示单元与 newbie 同源缺陷——未填表格时 `shPromptText` 只发 `R01–R06` / `Z01–Z06` 编号，模型回复「素材正文是空的，只有编号」。本地走查只校验正文长度，未识别该退化输出。
- **v258 补修（retail / auto）**：`tools/patch_demo_raw_v258.cjs` 将两门 `shPromptText` 改为未填格时附「素材原文【来源】：原文 160 字」（与 newbie v193 一致，不改交付物/判分）；生成 `course_retail_pm_deep.v192.js`、`course_auto_ai_pm_deep.v194.js`（旧版 v191/v193 保留），页面与盘点脚本切新版本；走查脚本演示项增加 `emptyMat` 反断言（正文出现「正文是空的/只有编号/素材为空」即失败）。`tools/push_v258.cjs` 推 10 个文件。
- **v258 复验**：retail/auto lint 仍 11/11、P0 0；本地与线上走查均 18/18，演示正文 2410–2913 字且含素材原文（`emptyMat:false`）；newbie/fde_deep/dev_deep 用收紧后的走查脚本重跑线上也均 18/18。线上报告：`review_<key>_online_v258/walkthrough_report.json`。
- **同源排查**：`hr_deep.v3`、`mkt_deep.v7`、`finance_pm_deep.v192`、`fde_internal_deep.v252` 的 `shPromptText` 也尚无原文兜底（grep `素材原文【` = 0），属同源隐患，建议下一批按 v258 同一补丁处理。
- **结论**：v257+v258 线上生效，5 门 18/18 线上复核通过；bleed 风险项仅剩上述 4 门已上线课程的同源演示素材提示问题（另立待办）。
