# AIDAX v264 — fde_internal P0 清零（2026-12-16）

## 1. 基线与目标
复盘手册 / backlog：`fde_internal` 线上 `course_fde_internal_deep.v253.js`，lint **4/11、P0 3 项**；问题集中在：
- C2 单元理解题 68 题中 58 题正确项在 B（85.3%），四位置不全；
- C3 模块测验 16 题中 15 题在 B（93.8%）；
- C4 全选 B 可通过 7/8 个模块测验；
- C6 模块测验 16 题全部照抄单元理解题题干（重复题干 16）；
- C7 讲义三栏 10 处过短/等于交付物名；C9 做单元 rubric 5 处总信息量不足；C10 15 个陪练单元无显式 `spar`。

目标是 **fde_internal 全项清零（11/11，P0 0）**，顺带把全课程基线从 91/99 拉到 98/99。

## 2. 修复内容（v253 → v254，旧版保留）

| 检查项 | 修法 | 结果 |
|---|---|---|
| C2 单元理解题（68 题） | `rebalance_quiz_options.cjs --seed=20261216` 均衡四位置，只调选项顺序与 `a`，不改题干/解析 | `[0,58,9,1] → [17,17,17,17]`，最高 25% |
| C3 模块测验（16 题） | 换 16 道**模块综合新题**（不重复单元题干），答案字母按设计放置：每模块 2 题字母互异、全局 A/B/C/D 各 4 题 | `[0,15,1,0] → [4,4,4,4]` |
| C4 全选同字母通关 | 每模块 2 题答案字母互不相同，任一字母最多命中 1/2=50% < 60% | 全选同字母通过模块 `7 → 0` |
| C6 重复题干 | 模块测验全部重写为模块级综合场景题（如「12 个场景先做哪个」「上线前团队说安全后面补」），与 68 道单元题零重合 | 重复题干 `16 → 0` |
| C7 讲义三栏 10 处 | `patch_fde_internal_content_v264.py`：M3U1/M3U7/M4U1/M4U5/M5U3/M6U4/M6U5/M7U1 的 `method`、M6U3/M7U7 的 `demo` 改写为具体教研动作（如「接入前的数据准入判断与更新机制」） | 10 处清零，64 单元三栏完整 |
| C9 rubric 5 处 | M4U3、M5U7、M6U3、M6U7、M7U3 的 rubric 补到可判定（总字数 ≥12、每条落到可检查项） | 16/16 做单元通过 |
| C10 显式陪练 15 个 | 补 `u.spar = {role, persona, mustAsk[4]}`，角色按 FDE 内部场景定制：分管副总、业务一号位、一线主管/班组长/老员工、IT 数据负责人、合规风控、内审、接手部门负责人、跨部门评审等；必问点指向证据、口径、责任人与止损 | 显式 `0/15 → 15/15` |

另：单元 `u.quiz` 与 `QUIZ_BANK` 同步脚本对齐（两处题库内容一致，运行时以 `QUIZ_BANK` 为准）。

复跑顺序固化在 `tools/run_fde_internal_p0_v264.sh`：内容补丁 → 题库均衡 → 模块测验换题+同步 → lint。

## 3. 版本与文件
- `js/course_fde_internal_deep.v254.js`（新版本），`course_fde_internal_deep.html` 引用切到 v254；v253 旧版保留可回滚。
- 新脚本：`tools/patch_fde_internal_content_v264.py`、`tools/patch_fde_internal_quiz_v264.py`、`tools/run_fde_internal_p0_v264.sh`。
- 同步：`tests/verify_course_walkthrough.cjs`、`tests/verify_v261_deliverable_review.cjs`、`tools/audit_courses_inventory.cjs` 的 fde_internal 版本引用；`tools/data/course_content_lint_latest.json` 刷新。
- 线上推送：`tools/push_v264.cjs`。

## 4. 验证（本地，127.0.0.1:8777）
- `course_content_lint --course fde_internal --strict`：**11/11，P0 0**（C4 全选同字母通过 0 模块、C6 重复题干 0）。
- 全课程 lint：**98/99，P0 0**（9 门全部 P0 清零；唯一剩余是 `finance_pm` 的 C7 两处 `demo` 过短，属 P1、非本次范围）。
- `verify_course_walkthrough --courses fde_internal`：**18/18**；演示正文 1956 字、陪练角色「分管副总」有效、390px 无溢出、零 JS 报错。
- 既有回归：`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13**。
- 报告：`review_fde_internal_v264_walkthrough_local/walkthrough_report.json`。

## 4.1 线上复核（推送后）
Pages 构建完成后线上：`verify_course_walkthrough --courses fde_internal` **18/18**；线上 `course_fde_internal_deep.v254.js` 与本地 SHA-256 完全一致（`b069a558…655f`，1,431,130 字节），因此本地 lint **11/11 / P0 0** 与全课程 **98/99 / P0 0** 结论适用于线上；`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13** 全部通过。

## 5. 下一步（① 收尾余项）
4 门已上线课 hr/mkt/finance/fde_internal 演示 `shPromptText` 补素材原文兜底（同 `patch_demo_raw_v258.cjs`）+ 走查加全局 `emptyMat` 反断言；走查脚本 `COURSES` 补 `hr_deep` 配置；顺手可清 `finance_pm` C7 两处 P1。
