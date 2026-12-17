# AIDAX 入口「行业选择」三项不一致改进方案

> 版本目标：v266（主站 `app.v193.js` → `app.v194.js`，9 门课程内容不动）
> 状态：已按推荐方案落地 v266（2026-12-16 上线，见 `AIDAX-v266-入口场景一致性记录.md`）。
> 范围：只改主站入口与测评/统计的行业口径，不改任何 `course_*_deep.*.js`。

## 0. 一张表看清目标

| 入口课程 | 是否选行业 | 选岗 | 入口行为（目标） |
|---|---|---|---|
| AI 产品实战（产品经理线） | 需要，且必选 | 固定产品经理 | 进入场景页，只给 3 个已上线行业（金融 / 汽车 / 零售）；其余置灰「筹备中」 |
| AI Coding 实战（研发） | 不需要 | 固定研发 | 不再进场景页，直接开课 |
| AI 营销实战 | 不需要 | 固定市场营销 | 不再进场景页，直接开课 |
| AI 人资实战 | 不需要 | 固定人资 | 不再进场景页，直接开课 |
| FDE 实战 | 不需要 | 固定 FDE | 不再进场景页，直接开课（锁定 `fde`） |
| AI 通识实战（新人） | 不需要 | 固定应届生 | 维持现状（已直达） |
| FDE 企业内部版 | 不需要 | 固定企业内训 | 维持现状（独立页直达） |
| AI 财务实战 / AI 法务实战 | — | — | 维持「筹备中」置灰，不动 |

结论：**入口只有「产品经理线」需要问行业；其余课程不应该让学员在行业上做选择。**

---

## 1. 问题一：入口场景页对所有课程都展示行业选项，选了也不生效

**现状证据（`js/app.v193.js`）**

- `ENTRY_COURSES`（L5087）没有描述「本课是否按行业分叉」的字段，`entryPickCourse`（L5281）除 `newbie` / `fde_internal` 外一律进 `pickScene`（L5234）。
- `pickScene` 固定渲染全部 `IND_VISIBLE` 行业 chip（L5237）和全部岗位 chip（L5240），文案却写「行业决定课内案例包，岗位决定练习的交付物与最终课程」。
- 实际结果：
  - `dev` / `mkt` / `hr`：`courseListFor`（L1739）直接返回 `COURSES.dev_deep / mkt_deep / hr_deep`，行业与岗位选择不影响课程；
  - `fde`：`entryEnterCourse`（L5324）强制 `if (role === 'fde') ind = 'fde'`，用户选的行业被丢弃；
  - `pm`：只有 `finance / auto / retail` 三个行业映射到深版课，其余行业落到旧轻课（见问题三）。
- 相关测试把当前行为固化了下来：`tests/verify_entry_fde_internal_v241.cjs` 断言 `dev / pm / fde` 都进 `pickScene`；`tests/qa_login_learn_center.cjs` T11 断言人资进 `pickScene`。

**影响**：学员多走一步无意义操作；选了行业以为会影响课程，实际没有；FDE 出现「选了 A 却被当成 fde」的错觉。

**改进方案（P1）**

1. `ENTRY_COURSES` 每项补两个字段，描述「这门课到底问什么」：
   - `scene: 'industry'`：产品经理线（需要选行业）；
   - `scene: 'none'`：其余课程（不需要行业、不需要选岗）；
   - 同时保留显式 `role`（如 `dev / mkt / hr / fde / pm`），不再用课程 key 猜岗位。
2. `entryPickCourse(k)` 按 `scene` 分流：
   - `scene === 'none'`：写入固定 `role`、固定 `industry`（见 P2），直接调用 `entryEnterCourse()` 开课（`fde` 固定 `fde / fde`，`dev / mkt / hr` 固定各自 role + `general`）；
   - `scene === 'industry'`：进 `pickScene`，**只渲染行业选择**，岗位以只读标签展示「产品经理」，不再渲染全岗位 chip，避免「选了 AI 产品实战又跳去别的课」。
3. `pickScene` 文案改为按课程类型分支：
   - 产品经理线：「行业决定你进入哪门深版课，本课共 3 个行业已上线」；
   - 删除「不选也能进，将使用通用版」这句（对 PM 不成立，对通用课又无意义）。
4. `entrySetPosition` 在课程入口路径停用；测评路径的 `ENTRY_JOBS` 岗位选择保持原样。
5. 旧入口函数 `goCourseByKeyPreview` 等保持兼容，内部仍走 `entryPickCourse`。

**验收**

- `dev / mkt / hr / fde` 点击课程卡后 `S._flow` 不出现 `pickScene`，直接开对应深版课新标签页；
- `pm` 点击后只看到 3 个可选行业，看不到岗位 chip；
- `newbie / fde_internal` 行为与现网一致；
- 更新 `verify_entry_fde_internal_v241.cjs`、`qa_login_learn_center.cjs` 相关断言，并新增 `tests/verify_v266_entry_scene.cjs`。

---

## 2. 问题二：非产品岗位的行业默认落到 `mfg`，污染测评权重与后台口径

**现状证据**

- 测评路径 `entryPickRole`（L5272）：`S.industry = r.ind || S.industry || 'mfg'`，除产品经理外 `ENTRY_JOBS` 的 `ind` 均为 `null`（L5045），所以研发 / 市场 / 人资 / 财务 / 法务 默认都记成 `mfg`。
- 直接上课路径 `entryEnterCourse`（L5324）：`S.industry = ind || 'mfg'`，同理。
- `getWeights`（L262）会用 `INDUSTRY_MODIFIERS[industryId]`（L248）加权，`mfg` 的系数不是全 1，导致非产品岗位的测评维度权重被「制造行业」悄悄改过。
- 后台「按行业汇总」「leads / quiz_results 行业筛选」把非产品岗位的记录全算进「智能制造」，统计失真；且 `mfg` 本身是真实行业，无法事后区分。

**改进方案（P2，推荐）**

1. 在 `INDUSTRIES` 增加隐藏项：
   ```js
   general: { id:'general', name:'不限行业', desc:'通用岗位 / 不按行业分叉', hidden:true, color:'gray' }
   ```
   - `hidden: true` → 不进 7 个行业卡片、不进销售方案下拉，不影响现有入口；
   - `industryLabel('general')` 自动显示「不限行业」；
   - `resolveIndustry('general')` 原样返回；历史数据 `mfg` 仍按原样读取，不回填、不迁移。
2. `INDUSTRY_MODIFIERS.general` 显式写全 1.0（与 `fde` 同样写法，让「无行业属性」在代码里可见）。
3. 入口默认值改为：
   - 非产品岗位（dev / mkt / hr / fc / legal）：`S.industry = 'general'`；
   - `newbie` 维持 `newbie`，`fde` 维持 `fde`，`pm` 必须由用户选择行业；
   - `quizBankFor` 对非产品岗位不读行业，无需改动；`TARGET_PROFILES` 未命中返回 `null` 走通用阈值，无需改动。
4. 后台与统计：新增 `general` 后，`INDUSTRIES[g.key].name` 自动显示「不限行业」；`caseSel` 过滤与 CSV 导出标出「不限行业」；旧的 `mfg` 数据仍显示「智能制造」，可在统计页加一句说明「v266 前的非产品岗位记录按历史默认值 mfg 统计」。
5. 销售方案表单维持只列 7 个真实行业 + 新人通道，不加入 `general`（销售方案必须落到真实行业）。

**备选方案（不推荐）**

- 继续写 `mfg`，只在 `getWeights` 里对非产品岗位忽略行业系数。改动更小，但后台统计继续失真，且无法区分「真的制造行业」与「默认值」，不解决根因。

**验收**

- `dev / mkt / hr / fc / legal` 从两个入口进入后 `S.industry === 'general'`，`getWeights('general', role)` 等于基础权重（无 `mfg` 修正）；
- `pm` 仍按所选行业取权重；`newbie / fde` 不变；
- 后台学员列表、按行业汇总、CSV 中出现「不限行业」，历史 `mfg` 记录正常回显；
- 回归 `verify_v259_assessment`、`verify_v253_fixes`、`verify_v262_learnboard`；若有用例依赖默认 `mfg` 权重，按新口径修正并在测试注释标明。

---

## 3. 问题三：产品经理线行业与深版课不对齐，且旧轻课查找键写反

**现状证据**

- `ENTRY_JOBS` 产品岗位列了 5 个行业：制造 `mfg`、金融 `finance`、汽车 `auto`、零售 `retail`、互联网 `internet`（L5045 起）。
- `pickScene` 里可选全部 7 个 `IND_VISIBLE` 行业（金融 / 汽车 / 制造 / 互联网 / 零售 / 能源 / 医疗）。
- 实际有深版课的只有 `finance / auto / retail` 三个（`courseListFor` L1750/1758/1762）；选其它行业后 `deep` 判定为 false，走主站内嵌 `COURSES.pm` 旧轻课，课程深度、评审、陪练全部降级。
- 另发现一个隐藏 Bug：`courseListFor`（L1770）拼 key 用 `roleId + '_' + industryId`（如 `pm_mfg`），而 `COURSES` 里的行业课 key 是 `mfg_pm / internet_pm / mega_pm / cpg_pm`（行业在前），所以 `mfg_pm` 等旧轻课永远查不到，统一回退到泛 `COURSES.pm`。后台另一处（L9082）是两种顺序都试的，说明口径本身不统一。

**改进方案（P3）**

**阶段 A：入口先对齐（随 v266 上线）**

1. `ENTRY_COURSES` 产品经理线增加已上线行业白名单：`pmIndustries: ['finance', 'auto', 'retail']`。
2. `pickScene` 对产品经理线：
   - 白名单内 3 个行业可点；
   - 其余行业 chip 置灰并标「筹备中」，点击 toast「该行业深版课筹备中，可先学金融 / 汽车 / 零售，或从『测一测』做能力诊断」，不写入 `S._entryIndustry`；
   - 未选行业时「进入我的课程」禁用或提示先选行业（不再允许跳过进入降级课）。
3. 测评路径 `ENTRY_JOBS` 产品岗位保留 5 个行业（题库 `MFG_PM_QUIZ / INTERNET_PM_QUIZ` 真实存在，测一测不应砍）；但在结果页推荐课程时，若结果是 `mfg / internet` 等无深版课的 PM 行业，明确展示「该行业深版课筹备中，当前推荐先学《AI 产品实战》通用轻课」，避免用户以为有深版课。
4. 修 `courseListFor` 的 key 查找：按 `industry_role` 与 `role_industry` 两种顺序回退（与 L9082 口径一致），并把「深版课判定」抽成单一函数 `isDeepCourse(role, industry)`，`entryEnterCourse` 与学习地图共用，防止两处口径分叉。

**阶段 B：补课（后续独立版本，不在 v266）**

- 按现有 8 模块 × 64 单元生产线补《制造 × 产品经理》《互联网 × 产品经理》深版课；上线一门、白名单放开一个行业。
- 医疗、能源基建暂不排期，入口保持「筹备中」。

**验收**

- 产品经理线场景页 3 个行业可选、4 个置灰并 toast；未选行业无法进入；
- 旧深链（如 `?course=pm&industry=mfg`）仍能打开原轻课且不报错；`courseListFor('pm','mfg')` 能命中 `mfg_pm`（修复后）；
- 测评路径 5 个 PM 行业仍可答题，结果页对无深版课的行业有明确提示；
- 新增 `verify_v266_entry_scene.cjs` 覆盖以上断言。

---

## 4. 改动清单

| 文件 | 改动 |
|---|---|
| `js/app.v194.js`（新，由 `app.v193.js` 生成，保留 v193） | P1 场景分流、P2 `general` 行业、P3 白名单与查找修复 |
| `app.html` | 脚本引用切 `./js/app.v194.js?v=266` |
| `tests/verify_v266_entry_scene.cjs`（新） | 入口矩阵、行业默认值、PM 白名单与提示、旧深链 |
| `tests/verify_entry_fde_internal_v241.cjs`、`tests/qa_login_learn_center.cjs` | 更新「dev / hr / fde 进 pickScene」旧断言 |
| `tests/verify_v259_assessment.cjs`、`verify_v253_fixes.cjs`、`verify_v260_quiz_source.cjs`、`verify_v261_deliverable_review.cjs`、`verify_v262_learnboard.cjs` | 版本匹配与新行业口径回归 |
| `AIDAX-v266-入口场景一致性记录.md`（新） | 上线后记录 |
| `tools/patch_app_v266.py`、`tools/push_v266.cjs`（新） | 生成与推送 |

不改动：9 门课程 JS、课程题库、交付物评审、企业看板数据结构。

---

## 5. 风险与回滚

- **历史数据**：老记录里的 `industry: 'mfg'` 表示「旧默认值」，无法区分真实制造行业；本次不迁移，仅在后台口径说明。新数据用 `general` 区分。
- **权重变化**：v266 后非产品岗位不再叠加 `mfg` 行业系数，测评维度权重会回归基础权重；历史成绩不回算。上线前用 `verify_v259_assessment` 核对新会话分数计算。
- **深链/书签**：`app.v193.js` 保留，回滚只需把 `app.html` 引用切回 `./js/app.v193.js?v=265`。
- **测试**：入口相关旧用例 2 处会因行为变化失败，属于预期更新，不跳过。

## 6. 待拍板（3 个决策点）

1. 无行业课程：**建议直接跳过场景页开课**；备选是保留一个「确认进入」页（多一次点击，不推荐）。
2. 非产品岗位行业值：**建议新增隐藏项 `general`（不限行业）**；备选是保留 `mfg` 仅权重忽略（后台统计继续失真）。
3. PM 非 3 行业：**建议 v266 先置灰「筹备中」并明确提示**；制造 / 互联网深版课放后续版本补。
