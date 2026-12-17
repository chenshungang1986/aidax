# AIDAX v255 上线记录 · 三门课走查共性问题修复（2026-12-15）

## 一、范围

首批优先的 3 门课：**金融 AI 产品经理 / AI 营销实战 / FDE 企业内部版**。
本批次只修轻量走查发现的 3 项共性问题，不含金融 `QUIZ_BANK` 补题、题库均衡、内容层整改。

## 二、修复项

1. 陪练硬门槛：`computeUnit()` 中「≥2 轮有据」「划责任边界」从 `advice` 改为 `block`，不划责任边界不再能通关。
2. 通关页新增「回看视频 / 讲义」入口。
3. 「再练一遍本单元」增加二次确认；取消确认后不清空进度。

统一补丁：`tools/patch_walkthrough_common_v255.cjs`（断言唯一命中 → 生成新版本 → 改页面引用）。

## 三、版本与引用

| 课程 | 旧版本 | 新版本 | 页面 |
|---|---|---|---|
| 金融 AI 产品经理 | `course_finance_pm_deep.v190.js` | `course_finance_pm_deep.v191.js` | `course_finance_pm_deep.html` |
| AI 营销实战 | `course_mkt_deep.v6.js` | `course_mkt_deep.v7.js` | `course_mkt_deep.html` |
| FDE 企业内部版 | `course_fde_internal_deep.v251.js` | `course_fde_internal_deep.v252.js` | `course_fde_internal_deep.html` |

旧文件保留用于回滚；三个页面已切到新版本引用。

## 四、验证

- 本地复走：`review_courses_20261215_v255/walkthrough_report.json` → **53/54 通过**
  - 金融 17/18（仅剩 `QUIZ_BANK` 为空）
  - 营销 18/18
  - FDE 内部 18/18
- 线上复走（`AIDAX_BASE=https://aidax.cn`）：`review_courses_online_v255/walkthrough_report.json` → **53/54 通过**，与本地一致。
- 线上页面引用核对：三门均加载新版本脚本。
- 既有回归：配音映射 0 问题、buffer/spar 25/25、圆点跳转 10/10、9 门课程盘点正常。
- 演示真调模型：三门均拿到 1800–2000 字正文，非骨架、非失败提示。
- 桌面端与 390px 移动端均零 JS 报错、无横向溢出。

## 五、推送与构建

- 推送脚本：`tools/push_v255.cjs`
- 首个 commit：`f5d8d98`（金融 v191），末个 commit：`5db6ff4`（标准文档）
- GitHub Pages：已构建完成（`built`，commit `5db6ff4`）
- 推送文件：3 个课程 js + 3 个课程页 + 补丁脚本 + 走查/回归脚本 + 盘点结果 + 两份复走报告 + backlog 与标准文档

## 六、遗留

- 金融 PM 的 `QUIZ_BANK` 仍为空，学员端只有通用自检题；属于 B1 补题任务（计划 12/17–12/18 补 192 题），不在本批次范围。
- 其余 5 门课程尚未做学员轻量走查，按原排期 12/23–01/06 推进。
