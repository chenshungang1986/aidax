# AIDAX v266 · 入口场景一致性上线记录

- 日期：2026-12-16
- 目标：落地《入口「行业选择」三项不一致改进方案》三个决策点（均按推荐项）
- 主站：`js/app.v193.js` → `js/app.v194.js`（旧版保留）；`app.html` 引用 `./js/app.v194.js?v=266`
- 9 门课程 JS、题库、交付物评审、企业学习看板数据均未改动

## 1. 三个决策点落地结果

1. **无行业课程直接跳过场景页开课**：`ENTRY_COURSES` 增加 `scene` / `role` 声明；仅 `pm`（`scene:'industry'`）进 `pickScene`。
   - 研发 / 营销 / 人资 / FDE / 新人点课程卡直接开对应深版课，不再做无效行业/岗位选择；
   - 场景页去掉岗位 chip（岗位只读展示），并移除「不选也能进，将使用通用版」。
2. **非产品岗位使用中性行业 `general`（不限行业）**：新增隐藏行业 `general`（不进行业网格、不进销售方案下拉）；`INDUSTRY_MODIFIERS.general` 全 1.0；`entryPickRole`、`entryEnterCourse` 的非产品岗位默认改为 `general`。历史 `mfg` 记录不迁移、按原样回显。
3. **产品经理线只开放 3 个已上线深版课行业**：场景页金融 / 汽车 / 零售可选，其余 4 个（制造 / 互联网 / 能源基建与公共 / 医疗）置灰标「筹备中」，点击 toast 且不写入选择；未选行业时进入按钮禁用、直接调用 `entryEnterCourse` 也会被拦并提示「请先选择行业」。测评路径 5 个 PM 行业题库保留，不砍。
4. **顺带修复**：`courseListFor` 行业课查找键写反（原只试 `role_industry`，COURSES 实际键为 `industry_role`，导致 `mfg_pm / internet_pm` 等永远查不到）。现在两种顺序回退，`pm×mfg → mfg_pm1`、`pm×internet → internet_pm1`；深版课判定收敛为 `isDeepCourse(role, industry)`，入口与学习地图共用。

## 2. 入口行为矩阵（v266）

| 课程 | scene | 入口行为 | 行业写入 |
|---|---|---|---|
| AI 产品实战（产品经理线） | industry | 进场景页，只选 3 个已上线行业；岗位固定产品经理 | 用户所选（finance/auto/retail） |
| AI Coding 实战 | none | 直接开 `course_dev_deep.html` | general |
| AI 营销实战 | none | 直接开 `course_mkt_deep.html` | general |
| AI 人资实战 | none | 直接开 `course_hr_deep.html` | general |
| FDE 实战 | none | 直接开 `course_fde_deep.html` | fde |
| AI 通识实战 | none | 直接开 `course_newbie_deep.html` | newbie |
| FDE 企业内部版 | none | 维持独立页直达（`fdeInternalPeek`） | — |
| AI 财务实战 / AI 法务实战 | none | 维持「筹备中」拦截 | — |

## 3. 改动文件

- `js/app.v194.js`（新）：P1 场景分流、P2 `general`、P3 白名单 + 查找修复 + `isDeepCourse`；后台销售方案默认行业避开隐藏项。
- `app.html`：脚本引用切 `app.v194.js?v=266`（两处）。
- `tools/patch_app_v266.py`（新）：可复跑补丁脚本（`--check` 通过后写入）。
- `tests/verify_v266_entry_scene.cjs`（新）：22 项入口一致性回归。
- `tests/qa_login_learn_center.cjs`：T11/T12 改为「人资卡直接开课 + 无权限弹邀请码」。
- `tests/verify_entry_fde_internal_v241.cjs`：dev/fde 改为直接开课断言；筹备中拦截改用仍为 `ready:false` 的 `fc`（原用已上线的 `hr` 已失效）。
- `tests/verify_v259_assessment.cjs` / `verify_v260_quiz_source.cjs` / `verify_v261_deliverable_review.cjs` / `verify_v262_learnboard.cjs`：主站版本断言兼容 `v266`。
- `AIDAX-入口场景选择改进方案.md`：状态更新为已落地。

## 4. 本地验证（2026-12-16）

- `verify_v266_entry_scene.cjs`：**22/22** 通过
  - general 隐藏项与「不限行业」标签、权重中性（general vs mfg 不同且合计 100）、PM 行业加权保留；
  - dev / mkt / hr / fde / newbie 直达深版课且行业值正确（general / fde / newbie）；
  - PM 场景页 7 个行业仅 finance/auto/retail 可选、4 个置灰筹备中、按钮禁用、点击置灰 toast 且不写入；
  - 未选行业被拦；金融 × PM 正确进入 `course_finance_pm_deep.html?m=M0`；
  - `courseListFor('pm','mfg')` → `mfg_pm1`、`('pm','internet')` → `internet_pm1`；`isDeepCourse` 各组合正确；
  - 测评路径非产品岗位默认 `general`、产品经理按所选行业。
- 回归：v261 **45/45**、v259 **24/24**、v260 **6/6**、v253 **23/23**、v262 **13/13**、v241 入口 **18/18** 全通过。
- `qa_login_learn_center.cjs`：新 T11/T12 通过（人资卡直达、无权限弹邀请码）；总计 35/38，3 个失败为历史用例漂移、与本版无关：
  - T24：`needRoleOrBack` 会先恢复已保存场景（v253 设计），用例仍期望回入口；
  - T27：账号页手机号按隐私脱敏显示 `137****3333`，用例仍断言明文；
  - T28：无邀请码权益时页面不展示邀请码，用例仍断言 `hasCode`。
- JS 语法检查 `node --check js/app.v194.js` 通过；页面无 JS 运行时报错。

## 5. 线上验证（`https://aidax.cn`）

- 推送：`tools/push_v266.cjs`（GitHub Contents API，13 个文件）；Pages 于 2026-12-16 15:44 生效：`app.html` 引用 `app.v194.js?v=266`，新脚本 200。
- 线上复跑全通过：
  - `verify_v266_entry_scene.cjs`：**22/22**（报告 `review_v266_entry_scene_20261216/result_online.json`）
  - `verify_v262_learnboard.cjs`：**13/13**
  - `verify_v259_assessment.cjs`：**24/24**
  - `verify_v261_deliverable_review.cjs`：**45/45**
  - `verify_v260_quiz_source.cjs`：**6/6**
  - `verify_v253_fixes.cjs`：**23/23**

## 6. 回滚

- `app.v193.js` 保留；回滚将 `app.html` 两处引用切回 `./js/app.v193.js?v=262` 即可，不涉及数据迁移。
