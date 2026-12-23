# AIDAX v277 手机体验与首屏加载优化上线记录（2026-12-23）

## 一、背景与目标
12 月 23 日手机巡检（iPhone 13 390×664 / SE 320×568，8 组页面）结论：0 横向溢出、0 裁切、0 pageerror，但存在两处 P0 慢与若干 P1 体验问题：
- `app.html` 19.5–20.8s，主因 `app.v201.js` 走主站下载 16.5s（实测主站 1.41MB 30s 仅下 535KB / 17.8KB/s）；
- 新课试看 21.4–32.5s，主因 `teacher_chenguan.png` 472KB 下载 18.6s；
- 首页仍写「8 门岗位实战课」（实际已上线 11 门）；
- 试看条手机端 3 行、按钮 28px，课程页顶栏按钮 30px，反馈/客服悬浮按钮遮挡首屏与登录卡；
- 每次开课都向同源 `/ping`（GitHub Pages 404）与 `https://chat.aidax.cn/ping`（DNS 失败）发无效探测，控制台产生 404 / ERR_NAME_NOT_RESOLVED。

v277 目标：**只做前端体验与加载优化，不动课程业务逻辑、不重灌课程 payload、不动音频网关**。

## 二、改动清单（新文件不覆盖旧文件名）
| 文件 | 改动 |
|---|---|
| `js/course_auth.v277.js`（新） | ① 短路两个确定无效的 `/ping`（同源、`chat.aidax.cn`），Supabase 陪练探测保持原样；② 试看条手机端短文案 + 按钮热区 36px / 关闭 36×36（桌面完整文案保留，v269 断言不变）；③ 注入手机端 CSS：顶栏 ≥40px、反馈悬浮按钮收起为 44×44 圆标 |
| `app.html` | 主脚本改 **jsDelivr CDN 优先 + 同域同步兜底 2 处**（`app.v201.js?v=277` 内容未改，避免 CDN+同域双加载导致 `INDUSTRIES` 重复声明）；手机端反馈/客服悬浮按钮 44px、密码可见性按钮 44×44 |
| `index.html` | 课程数「8 门」→「11 门」4 处（保留全部「8 维」）；手机客服球 44px |
| 11 个 `course_*_deep.html` | 加载器切 `course_auth.v277.js?v=277` |
| `images/teachers/*.png` ×4 | 256 色 FASTOCTREE + Floyd-Steinberg 量化，520×780 / PNG 格式 / 文件名不变；472KB→98KB、467KB→98KB（省 ~79%），11 门课与首页同时受益，零代码改动 |
| `tools/patch_v277.py` | 幂等补丁脚本（`--check`） |
| `tests/verify_v277_mobile_perf.cjs` | v277 专项回归（静态 + 手机浏览器 + 桌面文案） |
| 7 个历史回归脚本 | 版本正则兼容 77（v259/v260/v261/v262/v266/v269/v272） |

## 三、性能与体验实测
- 主脚本下载：`cdn.jsdelivr.net` 1.41MB / 3.08s（459KB/s） vs `aidax.cn` 30s 仅 535KB（17.8KB/s，超时）→ 预计 `app.html` 首屏 19.5s 显著下降。
- 讲师图：4 张合计 1,878KB → 401KB（单张 ~98KB），首屏图片下载量减少约 79%。
- 手机试看页（本地）首屏 3.15s；试看条由 3 行降为 2 行；顶栏/试看条/悬浮按钮热区全部 ≥36–44px；控制台 404 与 ERR_NAME_NOT_RESOLVED 归零。

## 四、本地回归（AIDAX_BASE=http://127.0.0.1:8777，全部通过）
- `tools/patch_v277.py --check`：OK；`node --check js/course_auth.v277.js`：SYNTAX OK
- `tests/verify_v277_mobile_perf.cjs`：**10/10**
- `verify_v268_course_auth` 16/16；`verify_v269_result_conversion` 25/25；`verify_v275_session_long` 15/15；`verify_v274_login_persist` 14/14；`verify_v272_conv_tracking` 18/18
- `verify_v259_assessment` 24/24；`verify_v260_quiz_source` 6/6；`verify_v261_deliverable_review` 45/45；`verify_v262_learnboard` 13/13；`verify_v266_entry_scene` 23/23；`verify_v273_learn_report` 13/13；`verify_v253_fixes` 23/23
- `tools/course_content_lint.cjs`：120/121，**P0 失败 0**（余额 1 项 P1 为历史已知）
- 合计 245/245 回归项通过，无 JS 报错、无横向溢出。

## 五、上线顺序与红线
`node tools/push_v277.cjs`：新加载器 + 4 张压缩讲师图 → `app.html` / `index.html` + 11 个课程页 → 补丁/测试/记录 → 推送脚本。
- 红线保持：`app.v201.js` 内容未改不推；课程 JS 仅 `course_payloads` 鉴权，不进公开仓；不改线上 `audio.base`；不消耗积分、不升级付费套餐。
- 个人备案域名 `xuexibuddy.com` 本次不启用，价格/课程目录仍在 `aidax.cn`。

## 六、回滚方式
1. `app.html` 去掉 CDN 行，两处兜底恢复为同域 `./js/app.v201.js?v=276`；
2. 11 个课程页加载器 `course_auth.v277.js?v=277` → `course_auth.v276.js?v=276`（v276 文件保留不动）；
3. `index.html` 4 处 11 门 → 8 门；
4. 讲师图如需还原：备份在 `/tmp/v277_teacher_backup/`，覆盖后重推同名文件；
5. 无数据库、无课程 payload、无音频网关变更，无需回滚线上数据。

## 七、线上核验（2026-12-23 14:36–14:50，GitHub Pages 边缘缓存全量生效后）
- 上线：30 个文件全部 `OK`（最后提交 `5db2c95`）；13 个页面/资源 200，公开课程 JS `course_mfg_pm_deep.v1.js` 仍 404（内容不出公开仓）。
- 线上回归：`verify_v277_mobile_perf` 10/10、`verify_v268_course_auth` 16/16、`verify_v269_result_conversion` 24/24、`verify_v275_session_long` 15/15；0 pageerror、0 横向溢出、试看页 404 / ERR_NAME_NOT_RESOLVED 归零。
- 手机实测（iPhone 13，对比 12-23 巡检基线）：

| 页面 | v276 基线 | v277 实测 | 变化 |
|---|---|---|---|
| `index.html` | 2.06s | 2.66s | 基本持平（网络波动） |
| `app.html` | 19.5–20.8s | **5.44s** | 主脚本走 CDN（3.40s），降约 73% |
| `course_mfg_pm_deep.html?preview=1` | 25.9–32.5s | **8.73s** | 讲师图 472KB→98KB（1.38s），降约 73% |

- 说明：GitHub Pages 边缘缓存传播约 1–2 分钟；首次推送后短暂出现部分旧 HTML/404，待同步后全部通过。首页仍有 1 个 favicon 404（历史已知，无影响）。
