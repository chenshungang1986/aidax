# AIDAX v262 — 企业侧轻量学习看板（2026-12-16）

## 1. 做了什么

在主站管理后台「分析」组新增 **「学习看板」** 页（`admin/ent` 角色可见），把原来分散在测评、课程进度、交付物评审里的数据按学员汇总，给企业管理员一屏可验收的轻量视图。

### 1.1 视图
- **KPI**：学员数、已测评人数 / 平均分、单元完成率、评审通过学员数。
- **学员表**：姓名、企业 / 岗位、测评综合分、课程进度条（done/total + %）、交付物评审状态（评审通过 / 待改进 / 学习中 / 未开始，含通过/待改进单元数）、最近活跃。
- **课程模块汇总**：按 `cid` 聚合完成率与评审通过/待改进数。
- **筛选**：姓名/企业/岗位搜索、课程模块选择、状态选择；支持「重置」与 **CSV 导出**（带 BOM，Excel 中文不乱码）。

### 1.2 数据口径
- 课程进度与 v261 交付物评审：读取本机 `ai_training_progress::ownerKey` 分桶（同一台设备切换账号学习会自动汇总），管理员看全部、企业账号按 `teamEmployees()` 只看本企业。
- 测评：`quiz_results` 云端/本机记录，取每人最新一条的 `composite`。
- 预留：若 `feedback` 表出现 `type='deliverable_review'` 的上云记录，会自动并入评审统计。
- 看板页明确标注口径：**跨设备完整汇总需企业账号统一登录后再统计**（本版不新增后端表，保持轻量）。
- 越权防护：非 `admin/ent` 角色进入时 `render()` 原有校验会退回入口页；看板渲染函数本身也返回空态提示。

## 2. 版本与文件
- 主站：`js/app.v192.js` → **`js/app.v193.js?v=262`**，旧版保留；`app.html` 两处引用同步。
- 新工具：`tools/patch_learnboard_v262.py`（补丁脚本，可复跑、`--check` 干跑）；`tests/verify_v262_learnboard.cjs`（13 项）。
- 同步更新：`tests/verify_v261_deliverable_review.cjs` / `verify_v259_assessment.cjs` / `verify_v260_quiz_source.cjs` 版本断言兼容 v262。

## 3. 验证
- 本地：`verify_v262_learnboard` **13/13**（入口、3 人账号分桶聚合、KPI、表格、课程汇总、搜索+状态筛选、CSV、企业账号隔离、390px 无溢出、零报错）。
- 既有回归本地：`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**。
- 报告：`review_v262_learnboard_20261216/verify_report.json`；截图 `shots/v262_learnboard_admin.png`、`v262_learnboard_390.png`。

## 3.1 线上复核（推送后）
Pages 生效后线上跑同样五套：`verify_v262_learnboard` **13/13**、`verify_v261_deliverable_review` **45/45**、`verify_v259_assessment` **24/24**、`verify_v260_quiz_source` **6/6**、`verify_v253_fixes` **23/23**，全部通过。

## 4. 未纳入本版
- 学员学习报告 PDF：已有测评报告可导出且 v261 起含评审记录表；独立「学员学期报告 PDF」留待后续。
- L3（30/60/90 天行为）跟踪与云端跨设备学习进度回流：需后端表与 Edge Function，后置。
- ① 0–1 周收尾：`mkt_deep` / `fde_internal` 6 项 P0、4 门演示原文兜底、走查脚本补 `hr_deep`。
