# AIDAX v260 — 本地兜底题「同题干多场景」回查歧义修复（2026-12-16）

## 现象
v259 上线后线上跑 `tests/verify_v253_fixes.cjs`，A4b 偶发失败：
`本地兜底题提交后拿到 0–4 分且定位到正确项 :: {"score":0,"correctIdx":-1,"srcBest":2,"mapped":null}`。
正确项定位 -1、作答正确也判 0 分。

## 根因
`quizLocalSource(q)` 只用「题干文本 + 选项个数」回查本地题库。
平台题库里存在 **16 组同题干多场景题**（例如「分析方案？」「Prompt设计？」），
回查会命中另一道题（甚至别的维度/场景），选项文本映射不到 4 分 → `quizMappedScores` 返回 `null`，
`localScore` 落 0、`quizCorrectIdx` 返回 -1。

影响面：本地兜底判分 / 云端算分失败时的降级判分 / 结果页错题正确项定位，
在自适应测评与课程模块测验中只要抽到这类题就可能误判。

## 修复（`js/app.v191.js`，`app.html` 引用改为 `app.v191.js?v=260`）
`quizLocalSource` 改为逐项比对：题干相同、选项个数相同，且 **场景相同 + 选项文本集合一致** 才命中；
场景不同或选项文本不同的同题干题不再误配；保留 fallback 保证旧数据可回退。
旧版 `js/app.v190.js` 保留可回滚。

## 验证
- 本地：`tests/verify_v260_quiz_source.cjs` **6/6**（3 组岗位池 / 16 组同题干多场景 / 67 题逐题洗牌回查全部命中本题正确项，0 失败；逻辑题提交正确项 4 分、correctIdx 正确）。
- 本地回归：`tests/verify_v253_fixes.cjs` **23/23**（A4b 修复确认）；`tests/verify_v259_assessment.cjs` **24/24**（仅把 A1 版本断言同步到 v191?v=260）。
- 报告：`review_v260_quiz_source_20261216/verify_report.json`。

## 改动文件
- `js/app.v191.js`（新版本，`app.v190.js` 保留）
- `app.html`（引用 `app.v191.js?v=260`）
- `tools/patch_app_v260.py`（补丁脚本，可复跑，`--check` 仅校验）
- `tests/verify_v260_quiz_source.cjs`、`tests/verify_v259_assessment.cjs`（A1 断言同步）
- 线上复核：`AIDAX_BASE=https://aidax.cn node tests/verify_v260_quiz_source.cjs`

## 备注
- 线上 `verify_v253_fixes` 的 B3 偶发失败是模型代理 HTTP 405（上游限流/超时），与前端无关，重试即可。
- 待办不变：③ 交付物评审改必修 + 陪练 AI 判分；④ 企业看板 + 学员报告 PDF；① 0–1 周收尾（mkt_deep/fde_internal P0、4 门已上线课演示原文兜底、走查脚本补 `hr_deep`）。
