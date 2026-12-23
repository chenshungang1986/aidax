#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v277 手机体验与首屏加载优化（幂等，支持 --check）

覆盖（不动课程业务逻辑、不重灌课程 payload）：
  1) index.html：课程数量文案「8 门」→「11 门」（4 处，保留全部「8 维」）；手机端客服球收起为 44px。
  2) app.html：主脚本改 jsDelivr CDN 优先 + 同域兜底（app.v201.js 内容不变）；
     手机端反馈/客服悬浮按钮收起为 44px 圆标、密码可见性按钮热区扩至 44px。
  3) js/course_auth.v276.js → js/course_auth.v277.js：
     - 短路两个确定无效的 /ping 探测（同源 404、chat.aidax.cn DNS 失败），保留 Supabase 陪练探测；
     - 试看条手机端精简文案 + 按钮热区 36px / 关闭按钮 36×36（桌面文案与 v269 断言不变）；
     - 手机端课程页顶栏热区 ≥40px、反馈悬浮按钮收起为 44px 圆标。
  4) 11 个深版课页加载器切 course_auth.v277.js?v=277。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CHECK = '--check' in sys.argv
PAGES = ['course_auto_ai_pm_deep.html', 'course_dev_deep.html', 'course_fde_deep.html',
         'course_fde_internal_deep.html', 'course_finance_pm_deep.html', 'course_hr_deep.html',
         'course_internet_pm_deep.html', 'course_mfg_pm_deep.html', 'course_mkt_deep.html',
         'course_newbie_deep.html', 'course_retail_pm_deep.html']
errs = []
changed = []


def replace_once(s, a, b, tag):
    if a in s:
        return s.replace(a, b, 1)
    if b not in s:
        errs.append('片段未找到: ' + tag)
    return s


def write_if_changed(rel, s):
    p = os.path.join(ROOT, rel)
    old = open(p, encoding='utf-8').read() if os.path.exists(p) else ''
    if old == s:
        return
    changed.append(rel)
    if not CHECK:
        open(p, 'w', encoding='utf-8').write(s)


# ---------- 1) index.html ----------
p = os.path.join(ROOT, 'index.html')
s = open(p, encoding='utf-8').read()
for a, b in [
    ('8 门岗位实战课覆盖研发到法务', '11 门岗位实战课覆盖研发到法务'),
    ('8 门实战课按能力命名', '11 门实战课按能力命名'),
    ('8 门岗位实战课，<span class="hl"', '11 门岗位实战课，<span class="hl"'),
    ('8 门实战课 + 行业案例包', '11 门实战课 + 行业案例包'),
]:
    s = replace_once(s, a, b, a)
IDX_MOBILE = """@media(max-width:640px){.cs-widget{bottom:14px;right:14px}.cs-btn{width:44px;height:44px}.cs-panel{max-width:calc(100vw - 28px)}}
"""
if 'v277-mobile' not in s:
    s = replace_once(s, '/* Responsive */', '/* v277-mobile */\n' + IDX_MOBILE + '/* Responsive */', 'index responsive')
for must in ['11 门岗位实战课覆盖研发到法务', '11 门实战课按能力命名',
             '11 门岗位实战课，<span class="hl"', '11 门实战课 + 行业案例包', 'v277-mobile']:
    if must not in s:
        errs.append('index 自检缺失: ' + must)
write_if_changed('index.html', s)

# ---------- 2) app.html ----------
p = os.path.join(ROOT, 'app.html')
s = open(p, encoding='utf-8').read()
CDN_LINE = '<script src="https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@main/js/app.v201.js?v=277"></script>\n'
FALLBACK = 'app.v201.js?v=277'
if './js/' + FALLBACK not in s:
    s = replace_once(s, './js/app.v201.js?v=276', './js/' + FALLBACK, 'app fallback1')
    s = replace_once(s, './js/app.v201.js?v=276', './js/' + FALLBACK, 'app fallback2')
# 原主 script 改为「仅 CDN 失败时同步兜底」，避免 CDN + 同域双加载导致 INDUSTRIES 重复声明
FALLBACK1 = '<script>if(typeof S===\'undefined\'){document.write(\'<scr\'+\'ipt src="./js/' + FALLBACK + '"><\\/scr\'+\'ipt>\');}</script>\n'
UNCOND = '<script src="./js/' + FALLBACK + '"></script>\n'
if UNCOND in s:
    s = s.replace(UNCOND, '', 1)
if FALLBACK1 not in s:
    marker = '<script>if(!(typeof S!==\'undefined\')){document.write(\'<scr\'+\'ipt src="./js/' + FALLBACK + '"><\\/scr\'+\'ipt>\');}</script>'
    s = replace_once(s, marker, FALLBACK1 + marker, 'app fallback1')
if CDN_LINE not in s:
    s = replace_once(s, FALLBACK1, CDN_LINE + FALLBACK1, 'app cdn line')
APP_MOBILE = """<style id="v277-mobile">
  @media(max-width:640px){
    .fb-fab{left:14px;bottom:14px;width:44px;height:44px;padding:0;justify-content:center;font-size:0;}
    .fb-fab svg{width:20px;height:20px;}
    .cs-widget{bottom:14px;right:14px;}
    .cs-widget .cs-btn{width:44px!important;height:44px!important;}
    #csPanel2{width:min(300px,calc(100vw - 28px));bottom:56px;}
    .login-pwd-eye{min-width:44px!important;min-height:44px!important;display:inline-flex!important;align-items:center!important;justify-content:center!important;}
  }
</style>
"""
if 'id="v277-mobile"' not in s:
    s = replace_once(s, '</head>', APP_MOBILE + '</head>', 'app mobile style')
for must in [CDN_LINE, './js/' + FALLBACK, 'id="v277-mobile"', '.login-pwd-eye']:
    if must not in s:
        errs.append('app 自检缺失: ' + must)
if s.count('./js/' + FALLBACK) != 2:
    errs.append('app.html 同域兜底引用数应为 2，实际 ' + str(s.count('./js/' + FALLBACK)))
write_if_changed('app.html', s)

# ---------- 3) js/course_auth.v277.js ----------
src = os.path.join(ROOT, 'js', 'course_auth.v276.js')
s = open(src, encoding='utf-8').read() if os.path.exists(src) else ''
s = s.replace('课程内容服务端鉴权加载器 v276（2026-12-21）',
              '课程内容服务端鉴权加载器 v277（2026-12-23）', 1)
s = s.replace(' * v276：试看价格文案同步 11 门课（制造×PM / 互联网×PM 上线）。',
              ' * v277：手机体验与首屏优化 —— 去无效 /ping 探测、试看条精简+热区、课程页手机端热区与悬浮按钮收起。\n'
              ' * v276：试看价格文案同步 11 门课（制造×PM / 互联网×PM 上线）。', 1)

PING_STUB = """  // v277：去掉每次开课必发的无效 /ping 探测（同源 GitHub Pages 404、chat.aidax.cn 已下线 DNS 失败）。
  // 只短路这两个确定无效的目标；Supabase 陪练通道（/functions/v1/aidax-chat/ping）保持原样探测。
  (function () {
    var _f = window.fetch;
    if (typeof _f !== 'function' || window.__AX_PING_STUB) return;
    window.__AX_PING_STUB = true;
    window.fetch = function (input, init) {
      var u = '';
      try { u = (typeof input === 'string') ? input : (input && input.url) || ''; } catch (e) {}
      if (u && /\\/ping(?:\\?|$)/.test(u)) {
        var abs = '', origin = '';
        try { abs = new URL(u, location.href).href; origin = new URL(abs).origin; } catch (e) {}
        var dead = origin === location.origin
          || /chat\\.aidax\\.cn/.test(abs)
          || (/127\\.0\\.0\\.1:3000/.test(abs) && location.protocol === 'http:');
        if (dead && !/supabase\\.co\\/functions\\/v1\\/aidax-chat\\/ping/.test(abs)) {
          return Promise.resolve(new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }));
        }
      }
      return _f.apply(this, arguments);
    };
  })();

  // v277：手机端触控热区（≥40px）+ 悬浮反馈按钮收起为 44px 圆标
  (function () {
    if (document.getElementById('ax-v277-mobile')) return;
    var css = document.createElement('style');
    css.id = 'ax-v277-mobile';
    css.textContent = [
      '@media (max-width:640px){',
      'header{padding:8px 10px!important;gap:7px!important}',
      '.lc-home,.sb-btn,.gear,.ask-btn,.lc-user{min-height:40px!important;min-width:40px!important;justify-content:center!important}',
      '.lc-home .lc-tx,.lc-user .lc-nm{display:none!important}',
      '.gear{width:40px!important;height:40px!important}',
      '#lf-fab{width:44px!important;height:44px!important;min-width:44px!important;min-height:44px!important;padding:0!important;right:12px!important;bottom:12px!important;justify-content:center!important;font-size:0!important;overflow:hidden!important}',
      '#lf-fab::before{content:"💬";font-size:18px!important;line-height:1}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(css);
  })();

"""
if 'v277：去掉每次开课必发的无效 /ping' not in s:
    s = replace_once(s, '  // v272：试看转化埋点', PING_STUB + '  // v272：试看转化埋点', 'v277 ping stub')

# 试看条 CSS：手机端精简 + 扩大热区
s = replace_once(
    s,
    "'@media (max-width:640px){#ax-preview-bar{padding:7px 10px;font-size:12px}#ax-preview-bar .ax-pb-txt{min-width:100%}}'",
    "'#ax-preview-bar .ax-pb-short{display:none}',\n"
    "      '@media (max-width:640px){#ax-preview-bar{padding:7px 10px;font-size:12px;gap:7px}'\n"
    "      + '#ax-preview-bar .ax-pb-txt{min-width:100%;line-height:1.45}'\n"
    "      + '#ax-preview-bar .ax-pb-long{display:none}#ax-preview-bar .ax-pb-short{display:inline}'\n"
    "      + '#ax-preview-bar .ax-pb-btn{height:36px;padding:0 14px;font-size:13px}'\n"
    "      + '#ax-preview-bar .ax-pb-x{width:36px;height:36px;font-size:22px;display:inline-flex;align-items:center;justify-content:center;padding:0}}'",
    'preview bar mobile css')

# 试看条文案：桌面长文案保留（v269 断言），手机短文案
s = replace_once(
    s,
    "bar.innerHTML = '<div class=\"ax-pb-txt\"><b>试看版</b>仅开放第 1 个单元「开篇」｜体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 11 门课）</div>' +",
    "bar.innerHTML = '<div class=\"ax-pb-txt\"><b>试看版</b>' +\n"
    "      '<span class=\"ax-pb-long\">仅开放第 1 个单元「开篇」｜体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 11 门课）</span>' +\n"
    "      '<span class=\"ax-pb-short\">仅第 1 单元｜体验 ¥199/14天 → 标准 ¥699/年（11 门课）</span></div>' +",
    'preview bar html')
for must in ['__AX_PING_STUB', 'ax-v277-mobile', 'ax-pb-short', '36px', '全量 11 门课']:
    if must not in s:
        errs.append('course_auth.v277 自检缺失: ' + must)
write_if_changed('js/course_auth.v277.js', s)

# ---------- 4) 11 个课程页切加载器 ----------
OLD_L, NEW_L = 'course_auth.v276.js?v=276', 'course_auth.v277.js?v=277'
for fn in PAGES:
    p = os.path.join(ROOT, fn)
    t = open(p, encoding='utf-8').read(); orig = t
    if t.count(OLD_L) == 1:
        t = t.replace(OLD_L, NEW_L, 1)
    elif t.count(NEW_L) != 1:
        errs.append(fn + ' loader 引用异常 v276=' + str(t.count(OLD_L)) + ' v277=' + str(t.count(NEW_L)))
    write_if_changed(fn, t)

if CHECK:
    print('CHECK OK' if not errs else 'CHECK FAIL ' + '; '.join(errs))
else:
    print(('PATCH OK, changed ' + str(len(changed)) + ' files: ' + ', '.join(changed)) if not errs
          else 'FAIL ' + '; '.join(errs))
sys.exit(1 if errs else 0)
