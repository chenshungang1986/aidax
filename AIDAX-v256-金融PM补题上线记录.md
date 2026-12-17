# AIDAX v256 上线记录：金融 AI 产品经理补齐 192 道单元理解题

- 日期：2026-12-15
- 上线范围：仅金融 AI 产品经理课程（`course_finance_pm_deep.html`）
- 新版本：`js/course_finance_pm_deep.v192.js`（旧 `v191` 保留可回滚）
- 推送脚本：`tools/push_v256.cjs`
- GitHub Pages 构建：已完成（`built`，commit `1376b3a`）
- 线上复核：`AIDAX_BASE=https://aidax.cn node tests/verify_course_walkthrough.cjs --courses finance_pm --out review_finance_online_v256` → **18/18 通过**

## 一、本次变更

1. **补齐 192 道单元理解题**（64 单元 × 3 题）：
   - 题 1 核心方法识别：取单元 `ppt.method` 作为正确项；
   - 题 2 案例判断：取 `video.script[0]` 的风险/结论句；
   - 题 3 迁移动作：取单元 `transfer`。
   - 干扰项取自其他单元，按文字重合度排序，避免选项雷同与语义重叠。
2. **题库均衡**：理解题正确项分布 A/B/C/D = 48/48/48/48；模块测验顺带均衡为 8/8/8/8；全选同一字母可过模块测验数从 5/8 降为 0/8。
3. **数据清洗**：重复题干 0、解析尾部 `---` 残留 0、超长选项（>42 字）0。
4. **页面与回归脚本引用**：金融课程页、`tests/verify_course_walkthrough.cjs`、`tools/audit_courses_inventory.cjs`、`tests/qa_dotjump_v180.cjs` 全部切到 `v192.js`。

## 二、验证结果

| 检查 | 结果 |
|---|---|
| 内容 lint（第一关） | 金融 10/11 通过，P0 失败 0；剩余 1 项 P1 为 `M2U5`/`M3U5` 讲义 demo 栏过短（存量问题，非本次引入） |
| 本地轻量走查 | 18/18（`review_finance_quiz_v256/walkthrough_report.json`） |
| 线上轻量走查（aidax.cn） | **18/18**（`review_finance_online_v256/walkthrough_report.json`） |
| 课程盘点 | 9 门正常，金融指向 v192 |
| 圆点跳转回归 | 10/10 |
| 演示真调模型 | 拿到 1968 字正文，非骨架、非失败 |
| 390px 移动端 | 无横向溢出，主内容区 370px |
| JS 报错 | 桌面 + 移动端 0 |

线上复核中，单元理解题可答可交且给出解析（3/3 答对）、做任务区题库 3 题正常渲染（无降级卡）、模块测验真实交卷 4/4，陪练硬门槛与结算页回看/二次确认均保持通过。

## 三、留档与复用

- 题目生成器：`tools/gen_finance_quiz_bank.cjs`（从课程单元素材生成 64×3 题，可作其他课程补题模板）
- 均衡工具：`tools/rebalance_quiz_options.cjs`（修正为按 `const` 名定位 QUIZ / QUIZ_BANK）
- 走查工具：`tests/verify_course_walkthrough.cjs`（`--courses finance_pm` 单课复跑，`AIDAX_BASE=` 切线上）
- 数据报告：`tools/data/course_content_lint_latest.json`
- 本地与线上报告：`review_finance_quiz_v256/`、`review_finance_online_v256/`
- backlog 与标准文档已登记 v256 补题结果与生成器模式。
