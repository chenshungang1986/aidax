#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v269 结果页转化闭环（js/app.v195.js -> js/app.v196.js + app.html 切 ?v=269）

在测评结果页「接下来怎么学」卡片 ③ 之后新增「④ 现在就动手」：
  - 主按钮：免费试看第 1 个单元 →（新标签打开对应深版课 ?preview=1，服务端裁剪只发第 1 单元，免登录/免邀请码）
  - 升级路径文案：体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 9 门课）
  - 直达动作：输入邀请码开通（S.openRedeemModal）/ 查看价格与升级说明（index.html#price）/ 联系客服开通（index.html#contact）
另：app.html 带 ?redeem=1（或 #redeem）进入时自动弹邀请码输入框（试看横幅「输入邀请码开通 →」落地用）。

用法：python3 tools/patch_app_v269.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/app.v195.js'
DST = 'js/app.v196.js'
PATCHES = []

# ---------- P1：新增 deepCourseUrlOf（9 门课全覆盖 + 兜底） ----------
PATCHES.append((
    "function renderNextStepCard(dimDisplay, comp) {\n",
    "// v269：按岗位/行业取对应深版课页面（测评结果页「免费试看第 1 个单元」入口，覆盖全部 9 门课）\n"
    "function deepCourseUrlOf(role, industry) {\n"
    "  role = resolveRole(role || (typeof S !== 'undefined' && S.role) || '');\n"
    "  var ind = industry;\n"
    "  if (ind === undefined || ind === null) ind = (typeof S !== 'undefined' && S.industry) || '';\n"
    "  if (role === 'pm') {\n"
    "    if (ind === 'auto') return 'course_auto_ai_pm_deep.html';\n"
    "    if (ind === 'retail') return 'course_retail_pm_deep.html';\n"
    "    return 'course_finance_pm_deep.html';   // 金融 + 历史遗留行业统一回退到金融×PM（已上线）\n"
    "  }\n"
    "  if (role === 'mkt') return 'course_mkt_deep.html';\n"
    "  if (role === 'hr') return 'course_hr_deep.html';\n"
    "  if (role === 'dev') return 'course_dev_deep.html';\n"
    "  if (role === 'fde') return (ind === 'fde_internal') ? 'course_fde_internal_deep.html' : 'course_fde_deep.html';\n"
    "  if (role === 'graduate') return 'course_newbie_deep.html';\n"
    "  if (ind === 'fde_internal') return 'course_fde_internal_deep.html';\n"
    "  return 'course_newbie_deep.html';         // 其他岗位（财务/法务等暂无深版课）→ 通识实战课试看\n"
    "}\n\n"
    "function renderNextStepCard(dimDisplay, comp) {\n"
))

# ---------- P2：结果页卡片 ③ 之后新增 ④ 现在就动手 ----------
PATCHES.append((
    "    + '<div style=\"margin-top:8px;\"><button class=\"btn btn-primary btn-sm\" data-action=\"openCourse\" data-idx=\"' + aimMod.idx + '\">开始第一步 →</button></div>'\n"
    "    + '</div>';\n"
    "  h += '</div></div>';\n"
    "  return h;\n"
    "}\n",
    "    + '<div style=\"margin-top:8px;\"><button class=\"btn btn-primary btn-sm\" data-action=\"openCourse\" data-idx=\"' + aimMod.idx + '\">开始第一步 →</button></div>'\n"
    "    + '</div>';\n"
    "\n"
    "  // v269：④ 现在就动手 —— 免费试看第 1 个单元（无需登录/邀请码，服务端只下发第 1 单元）+ 升级路径 + 直达动作\n"
    "  const _pvUrl = deepCourseUrlOf(S.role, S.industry);\n"
    "  h += '<div style=\"font-size:12px;color:var(--text3);font-weight:600;margin:14px 0 6px;\">④ 现在就动手</div>'\n"
    "    + '<div id=\"rsp-convert\" style=\"background:#f0f6ff;border:1px solid #d6e4ff;border-radius:10px;padding:10px 12px;\">'\n"
    "    + '<div style=\"font-size:13px;line-height:1.7;\">不用先登录、不用邀请码：<b>免费试看这门课的第 1 个单元</b>，看完再决定要不要开通全量课程。</div>'\n"
    "    + '<div style=\"font-size:12px;color:var(--text2);line-height:1.8;margin-top:4px;\">升级路径：<b>体验版 ¥199 / 14 天（第一章试听）</b> → <b>标准版 ¥699 / 账号 / 年（全量 9 门课）</b></div>'\n"
    "    + '<div style=\"display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center;\">'\n"
    "    + '<a class=\"btn btn-primary btn-sm\" id=\"rsp-preview-btn\" href=\"' + _pvUrl + '?preview=1\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">免费试看第 1 个单元 →</a>'\n"
    "    + '<button class=\"btn btn-outline btn-sm\" id=\"rsp-redeem-btn\" data-action=\"openRedeem\">输入邀请码开通</button>'\n"
    "    + '<a class=\"btn btn-outline btn-sm\" id=\"rsp-price-link\" href=\"index.html#price\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">查看价格与升级说明</a>'\n"
    "    + '<a class=\"btn btn-outline btn-sm\" id=\"rsp-contact-link\" href=\"index.html#contact\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">联系客服开通</a>'\n"
    "    + '</div></div>';\n"
    "  h += '</div></div>';\n"
    "  return h;\n"
    "}\n"
))

# ---------- P3：?redeem=1 / #redeem 进入自动弹邀请码输入框（试看横幅落地） ----------
PATCHES.append((
    "  if (app) app.innerHTML = '<div class=\"card\" style=\"margin:40px;padding:30px;text-align:center\"><h3 style=\"color:var(--red)\">页面渲染失败</h3><p style=\"color:var(--text2);margin:12px 0\">' + e.message + '</p><button class=\"btn btn-primary\" onclick=\"location.reload()\" style=\"margin-top:12px\">刷新重试</button></div>';\n"
    "}\n",
    "  if (app) app.innerHTML = '<div class=\"card\" style=\"margin:40px;padding:30px;text-align:center\"><h3 style=\"color:var(--red)\">页面渲染失败</h3><p style=\"color:var(--text2);margin:12px 0\">' + e.message + '</p><button class=\"btn btn-primary\" onclick=\"location.reload()\" style=\"margin-top:12px\">刷新重试</button></div>';\n"
    "}\n"
    "\n"
    "// v269：app.html?redeem=1（试看横幅/课程页引导）或 #redeem 进入时，自动弹出邀请码输入框\n"
    "try {\n"
    "  if (/[?&]redeem=1(?:&|#|$)/.test(location.search || '') || location.hash === '#redeem') {\n"
    "    setTimeout(function () { try { if (window.S && S.openRedeemModal) S.openRedeemModal(); } catch (e) {} }, 350);\n"
    "  }\n"
    "} catch (e) {}\n"
))


def main():
    src = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    for old, new in PATCHES:
        n = src.count(old)
        assert n == 1, (old[:80], 'count=' + str(n))
        src = src.replace(old, new)
    for needle in ['function deepCourseUrlOf', '④ 现在就动手', 'rsp-preview-btn', '¥199 / 14 天', '¥699 / 账号 / 年', 'data-action="openRedeem"', 'redeem=1']:
        assert needle in src, needle
    if CHECK:
        dstp = os.path.join(ROOT, DST)
        ok = os.path.exists(dstp) and open(dstp, encoding='utf-8').read() == src
        print('CHECK', 'OK' if ok else 'MISMATCH', SRC, '->', DST, len(src))
        if not ok:
            sys.exit(2)
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(src)
    p = os.path.join(ROOT, 'app.html')
    html = open(p, encoding='utf-8').read()
    oldref = './js/app.v195.js?v=268'
    assert html.count(oldref) == 2, html.count(oldref)
    open(p, 'w', encoding='utf-8').write(html.replace(oldref, './js/app.v196.js?v=269'))
    print('WROTE js/' + DST, len(src), '| app.html -> app.v196.js?v=269 (2 refs)')


if __name__ == '__main__':
    main()
