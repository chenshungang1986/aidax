# AIDAX v263 — mkt_deep P0 清零（2026-12-16）

## 1. 基线与目标
复盘手册基线：`mkt_deep` 线上 `course_mkt_deep.v8.js`，lint **6/11、P0 3 项**；backlog 列出 5 类问题：理解题 88% 在 B、模块测验 84% 在 B、全选 B 过 8/8 模块、16 处讲义 demo 等于交付物名/过短、16 个陪练单元无显式 spar。

## 2. 修复内容（v8 → v9，旧版保留）

| 检查项 | 修法 | 结果 |
|---|---|---|
| C2 单元理解题分布 | `rebalance_quiz_options.cjs --seed=20261216` 对 192 题按四位置均衡，只调选项顺序与 `a`，不改题干/解析 | `[13,169,8,2] → [48,48,48,48]` |
| C3 模块测验分布 | 同上，对 32 题均衡 | `[1,27,4,0] → [9,7,7,9]` |
| C4 全选同字母通关 | 逐模块压同字母三连：`patch_mkt_c4_post_v263.py` 把某模块中第 3 个同字母正确项与欠代表字母选项对调 | 全选同字母通过模块 `8 → 0` |
| C7 讲义三栏 | 15 个单元的 `ppt.demo` 从「交付物名」重写为**示范动作**（如「现场把一段产品说明拆成三个事实块，标出每块可被抽取的关键词」）；M5U2 同时命中过短+同名，lint 共 16 处 | 16/16 清零 |
| C10 显式陪练设定 | 16 个陪练单元补 `u.spar = {role, persona, mustAsk[≥3]}`，角色按场景定制（CMO、法务合规评审、复盘会主持人、CFO、带教主管等），必问点全部指向证据、边界、责任人和止损线 | 显式 0/16 → **16/16** |

复跑顺序固化在 `tools/run_mkt_p0_v263.sh`：内容补丁 → 题库均衡 → C4 逐模块收口 → lint。

## 3. 版本与文件
- `js/course_mkt_deep.v9.js`（新版本），`course_mkt_deep.html` 引用切到 v9；8→9 的旧版保留。
- 新脚本：`tools/patch_mkt_p0_v263.py`、`tools/patch_mkt_c4_post_v263.py`、`tools/run_mkt_p0_v263.sh`。
- 同步：`tests/verify_course_walkthrough.cjs`、`tests/verify_v261_deliverable_review.cjs` 的 mkt 版本断言；`tools/data/course_content_lint_latest.json` 刷新。
- 线上推送：`tools/push_v263.cjs`。

## 4. 验证
- `course_content_lint --strict --course mkt_deep`：**11/11，P0 0**。
- 全课程 lint：**91/99，P0 3**（剩余 3 项 P0 全在 `fde_internal`，属 ① 下一批）。
- `verify_course_walkthrough --courses mkt_deep`：**18/18**；桌面/390px 零 JS 报错。
- 既有回归：`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13**。
- 报告：`review_mkt_v263_walkthrough_local/walkthrough_report.json`。

## 4.1 线上复核（推送后）
Pages 生效后线上：`verify_course_walkthrough --courses mkt_deep` **18/18**；线上 JS 与本地 `course_mkt_deep.v9.js` SHA-256 完全一致（`91daf5ad…864b`），因此本地 lint **11/11 / P0 0** 结论适用于线上；`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**、`verify_v262_learnboard` **13/13** 全部通过。

## 5. 下一步
① 余下：`fde_internal` 的 P0（全选 B 过 7/8、rubric 4 处不足、15 陪练无 spar、每模块仅 2 题）；4 门已上线课 hr/mkt/finance/fde_internal 演示 `shPromptText` 补素材原文兜底；走查脚本补 `hr_deep` 配置。
