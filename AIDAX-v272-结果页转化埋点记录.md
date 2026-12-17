# v272 结果页转化埋点记录（2026-12-17）

## 1. 目标

给 v269「结果页转化闭环」补上漏斗统计：免费测评结果页「④ 现在就动手」曝光 → 试看点击 → 试看页到达 → 邀请码 / 价格 / 客服点击。零积分、不改既有业务流程；访客（无登录、无 JWT）也能记；只在平台管理员后台可见。

## 2. 数据层（`scripts/apply_conv_events_v272.cjs`，幂等，支持 `--check`）

- 新表 `public.conv_events(id text primary key, doc jsonb not null, created_at timestamptz not null default now())`。
- 权限：`revoke all from anon, authenticated` → 仅 `grant insert (id, doc) to anon, authenticated` + `grant select to authenticated`；RLS 两条策略：
  - `conv_events_insert`：anon/authenticated `with check (true)`（只写）；
  - `conv_events_admin_select`：authenticated 且 `aidax_app_role() = 'admin'` 可读。
- `--check` 在事务内做行为自检（learner 读 0 行 / admin 可读 / 匿名只可写不可读）；线上 REST 实测 anon 写入 201、anon 读 401。

## 3. 事件口径

| 事件 | 触发点 | 位置 | 附带字段 |
|---|---|---|---|
| `result_view` | 结果页「④ 现在就动手」渲染（每页只记一次，`S._convViewSent` 去重） | 主站结果页 | role, industry, src:'result' |
| `preview_click` | 点「免费试看第 1 个单元 →」 | 主站结果页 | page, role, industry |
| `redeem_click` | 点「输入邀请码开通」 | 主站结果页 | role, industry |
| `price_click` | 点「查看价格与升级说明」 | 主站结果页 | role, industry |
| `contact_click` | 点「联系客服开通」 | 主站结果页 | role, industry |
| `preview_view` | 试看页（`?preview=1`）渲染成功并铺出横幅 | 课程加载器 | slug, src:'preview', page |
| `preview_redeem_click` | 试看横幅「输入邀请码开通 →」 | 课程加载器 | slug |
| `preview_price_click` | 试看横幅「查看价格 →」 | 课程加载器 | slug |

- 写入：`POST {supabaseUrl}/rest/v1/conv_events`（anon key，`Prefer: return=minimal`，`keepalive`），失败静默；同时本机留 `localStorage.aidax_conv_local` 最近 200 条。测试置 `localStorage.aidax_conv_test=1` 时事件带 `qa:1`，回归结束按该标记清理。

## 4. 前端改动

- `js/app.v196.js` → **`js/app.v197.js`**（`tools/patch_app_v272.py`，幂等 + `--check`；`app.html` 主 + 兜底两处切 `./js/app.v197.js?v=272`）：
  - 新增 `trackConv(ev, extra)`；
  - 结果页「④ 现在就动手」：曝光 `result_view`；试看 / 邀请码 / 价格 / 客服四入口点击埋点（邀请码按钮由 `data-action="openRedeem"` 改为 inline `onclick="trackConv(...);S.openRedeemModal()"`，避免委托处理器「有 onclick 就跳过」导致弹窗不弹）；
  - 管理后台「分析」组新增 **「转化漏斗」** 页（`renderAdminConv`，`ADMIN_ONLY_TABS.conv=1`，企业管理员不可见）：KPI（曝光 / 试看点击·点击率 / 试看页到达·到达率 / 邀请码点击·结果页+试看页 / 价格点击 / 客服点击）+ 按天明细则（最近 10 天）+ 按角色/行业（曝光→试看点击）+ 刷新 + 导出事件 CSV；数据来自云端 `conv_events` 最近 5000 条（需管理员云端 JWT）。
- 课程加载器 `js/course_auth.v270.js` → **`js/course_auth.v272.js`**（9 页 `patch_course_auth_v272.py` 切 `course_auth.v272.js?v=272`，旧加载器本地保留）：只新增 `trackPv()` 与试看横幅两个链接 id（`#ax-pv-redeem` / `#ax-pv-price`）+ `preview_view`，其余（服务端鉴权 / 试看 / 音频签名网关）与 v270 完全一致。

## 5. 测试

- 新增 `tests/verify_v272_conv_tracking.cjs`（18 项）：A 静态/权限（app.v197 版本、trackConv/事件/漏斗页、9 页加载器、加载器含试看埋点、conv_events 匿名可写 201 且不可读 401）；B 结果页（result_view 写入且去重、四入口 onclick、点邀请码弹框+redeem_click、试看新页 preview 渲染、preview_click+preview_view、试看横幅两个点击、零报错）；C 管理后台（页签仅管理员、KPI 与转化率、按天+角色分布、CSV、无 JWT 提示与企业管理员被拒、零报错）。测试事件带 `qa:1`，结束按标记删除。
- 本地（8777）：v272 **18/18**；回归 v269 **25/25**、v268 **15/15**、v262 **13/13**、v266 **22/22**、v261 **45/45**、v259 **24/24**、v260 **6/6**、v253 **23/23**。
- 兼容更新：v259/260/261/262/266 版本正则加 `72`；v269 A1 断言改为 `app.v197.js?v=272`。

## 6. 上线与回滚

- 推送：`node tools/push_v272.cjs`（加载器 → 9 页 → app.v197.js → app.html → 脚本/测试/记录）；Pages 生效后跑 v272 + 回归。
- 回滚：`app.html` 两处回 `app.v196.js?v=269`；9 页回 `course_auth.v270.js?v=270`；`conv_events` 表与 RPC 留着无害（旧版本不写）。
