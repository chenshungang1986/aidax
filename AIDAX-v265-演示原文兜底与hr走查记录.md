# AIDAX v265：4 门课演示素材原文兜底 + 走查补 hr_deep（2026-12-16）

## 1. 范围与结论

v265 是 ①「0–1 周收尾」第 3 批：

1. 4 门已上线课（`hr` / `mkt` / `finance` / `fde_internal`）的 `shPromptText` 统一补「未填格时附素材原文」兜底，与 v258 的 `retail` / `auto`、v257 的 `newbie` 保持同一口径；
2. 走查脚本 `tests/verify_course_walkthrough.cjs`：
   - `COURSES` 补 `hr_deep` 配置（64 单元、`course_hr_deep.v5.js`）；
   - 演示项新增独立的全局 `emptyMat` 反断言；
   - 对有素材表（`demo.sheet.mats`）的课程，增加「未填格提示词必须带 `素材原文【`」检查，直接拦住 v258 同源缺陷。

## 2. 课程改动（4 门，旧版本保留）

| 课程 | 旧版本 | 新版本 | `shPromptText` 空素材表回退 |
|---|---|---|---|
| AI 人资实战 | `course_hr_deep.v4.js` | `course_hr_deep.v5.js` | `demoPromptOf(u)` |
| AI 营销实战 | `course_mkt_deep.v9.js` | `course_mkt_deep.v10.js` | `demoPromptOf(u)` |
| 金融 AI 产品经理 | `course_finance_pm_deep.v193.js` | `course_finance_pm_deep.v194.js` | `sub(u.demoScript.prompt)` |
| FDE 企业内部版 | `course_fde_internal_deep.v254.js` | `course_fde_internal_deep.v255.js` | `demoPromptOf(u)` |

统一替换后的 `shPromptText` 在学员未填格（`parts` 为空且 `quote` 为空）时，输出：

```
F01｜素材原文【来源】：原文前 160 字
```

并在开头注明「你还没填的格子已附素材原文，可按框架照原文整理后再交给模型；不含昵称、手机号、订单号、收货城市」。已填格时行为不变，仍按框架整理成结构化字段。

### 实测数据说明

- 4 门中当前只有 **finance_pm** 的演示单元内置 `demo.sheet`（16 个演示单元，各 6 份素材）。改前未填格提示词仅 `F01`–`F06` 编号（208 字），模型会回答「素材正文是空的，只有编号」；改后提示词带 `素材原文【…】`，实跑拿到 **1977 字**正文。
- `hr` / `mkt` / `fde_internal` 当前演示单元没有 `demo.sheet` 字段，`shOf(u)` 为空，走 `demoPromptOf(u)`（把 `ppt.case`、`ppt.demo`、`task`、`template` 组装成完整演练提示词）；实跑正文分别为 3714 / 1958 / 1975 字，无空素材提示。仍按手册要求在 4 门的 `shPromptText` 中都补了原文兜底分支，避免后续补素材表时再出现同类缺陷。

## 3. 走查脚本改动

- `COURSES` 新增：`hr_deep: { label: 'AI 人资实战', page: 'course_hr_deep.html', js: 'course_hr_deep.v5.js', expectUnits: 64 }`。
- 4 门课程的 `js` 字段切到新版本。
- 演示项：
  - `emptyMat` 正则扩展为 `正文是空的|内容为空|只有编号|素材(正文|内容)?是空的|素材为空|素材内容缺失|缺少素材`；
  - 新增独立检查「演示正文不含空素材提示（全局 emptyMat 反断言）」（所有课程，包括无演示步骤的 `dev_deep` 等价验收路径）；
  - 新增「演示提示词未填格时附素材原文（防只剩编号）」：仅当单元存在 `demo.sheet.mats` 时断言提示词含 `素材原文【` 且长度 > 120。

## 4. 本地验证结果

- 内容 lint（9 门）：**98/99，P0 0**（唯一剩余为 `finance_pm` C7 两处 demo 过短，P1 未纳入本批）。
- 4 门走查（`review_v265_demo_raw_20261216/local/walkthrough_report.json`）：
  - `hr_deep` **19/19**；
  - `mkt_deep` **19/19**；
  - `finance_pm` **20/20**（含提示词原文断言）；
  - `fde_internal` **19/19**；
  - 合计 **77/77**，桌面与 390px 均零溢出、零 JS 报错。
- 既有回归全通过：`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13**。

## 5. 线上复核（推送后）

Pages 构建完成后（4 门课页面均已引用新版本、JS 均 200）：

- 线上走查 `review_v265_demo_raw_20261216/online/walkthrough_report.json`：
  - `hr_deep` **19/19**、`mkt_deep` **19/19**、`finance_pm` **20/20**、`fde_internal` **19/19**，合计 **77/77**；
  - `finance_pm` 的「演示提示词未填格时附素材原文」断言通过（`promptRaw=true`、`promptLen≈1977`），演示正文 1977 字；
  - 4 门「演示正文不含空素材提示（全局 emptyMat 反断言）」全部通过，无空素材退化。
- 线上全量回归：`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13**。
- 内容 lint（9 门）：**98/99，P0 0**（唯一剩余 `finance_pm` C7 两处 P1，未纳入本批）。
