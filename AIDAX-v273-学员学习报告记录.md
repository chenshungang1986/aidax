# v273 学员学习报告（可打印 / 另存为 PDF）记录（2026-12-17）

## 1. 目标

v262 学习看板只有列表 + CSV，缺一份可直接交给企业/学员的成品报告。v273 在管理员后台「学习看板」每个学员行加「📄 报告」按钮，打开 A4 蓝白版式报告窗口并自动调起打印（可另存为 PDF）；口径完全复用看板现有数据（按账号分桶进度 + 云端测评 8 维 + v261 交付物评审）。

## 2. 改动（`js/app.v197.js` → `js/app.v198.js`，`tools/patch_app_v273.py` 幂等 + `--check`；`app.html` 两处切 `./js/app.v198.js?v=273`）

- `learnBoardRows()` 每行补 `dims`（最近一次测评 `q.dims`，0–4 分）与 `revs`（各模块 `reviews` 明细：cid / unit / score / ok / verdict / source / ts，按时间倒序）。
- 看板学员表新增「学习报告」列（每行 `data-action="learnReport" data-owner="..."` 按钮）；表格最小宽 860px。
- `S.learnReport(owner)`：仅 `admin`/`ent`；用 `learnBoardRows()` 查人，**ent 只能查到本企业学员**（越权返回 false + toast）；`window.open('', '_blank')` 写入报告 HTML。
- `learnReportHtml(row)`：抬头（学员学习报告 / AIDAX · 企业 AI 落地实战培训 / 出具日期）、学员信息（姓名 / 企业 / 岗位 / 出具人）、4 个 KPI（测评综合分、课程完成率与单元数、评审通过/待改进、当前学习状态）、① 8 维能力条（0–4 折算百分比）、② 课程模块进度表、③ 交付物评审记录表（最近 30 条）、页脚数据口径与生成时间。
- 打印样式：`@media print` 隐藏工具栏、去阴影、`@page{size:A4;margin:12mm}`、`print-color-adjust:exact`；页面加载 600ms 后自动 `window.print()`（内联脚本先置 `window.__lrPrintCalled=true`），同时提供「🖨️ 打印 / 另存为 PDF」按钮。
- 数据口径未变：看板仍只展示本机分桶 + 云端测评；跨设备完整汇总仍待云端回流。

## 3. 测试

- 新增 `tests/verify_v273_learn_report.cjs`（13 项）：A 静态（app.v198?v=273、报告函数/按钮/A4 打印样式）；B 管理员（3 行均有报告按钮、报告抬头与学员信息、4 KPI、8 维条、模块/评审表、自动 print 闸门 + 打印按钮 + 媒体打印样式、Playwright 导出 A4 PDF 样例 323KB、零报错）；C 企业管理员（只看本企业 2 人、越权打开别家学员报告返回 false、零报错）。
- 本地（8777）：v273 **13/13**；回归 v272 **18/18**、v262 **13/13**、v269 **25/25**。
- 兼容更新：v259/260/261/262/266 版本正则加 `73`；v269 A1 改为区间 `2(69|72|73)`；v272 A1/A2 改为从 app.html 动态取当前主站脚本。

## 4. 上线与回滚

- 推送：`node tools/push_v273.cjs`（app.v198.js → app.html → 补丁脚本/测试/记录）。Pages 生效后跑 v273 + 回归。
- 回滚：`app.html` 两处回 `app.v197.js?v=272`；其余文件留着无害。
- 样例产物：`review_v273_learn_report_20261217/sample_report.pdf`（演示数据，虚拟学员「张三」）、`shots/report_sample.png`。
