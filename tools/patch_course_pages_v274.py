#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v274 课程页补丁（幂等，支持 --check）：
  1) 11 个深版课页加载器指向 js/course_auth.v274.js?v=274（登录凭证自动续期 + Cookie 镜像恢复）
  2) 学习中心抽屉「退出」按钮文案改「退出登录」（避免手机上误以为只是关闭面板而点掉登录态）
  3) lcLogout 同时清云端凭证与镜像 Cookie（与主站 S.logout 对齐；否则回归 Cookie 恢复会让退出失效）
  4) 退出确认文案写明「退出登录」
"""
import sys, os, re
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CHECK = '--check' in sys.argv
PAGES = ['course_auto_ai_pm_deep.html','course_dev_deep.html','course_fde_deep.html','course_fde_internal_deep.html',
         'course_finance_pm_deep.html','course_hr_deep.html','course_internet_pm_deep.html','course_mfg_pm_deep.html',
         'course_mkt_deep.html','course_newbie_deep.html','course_retail_pm_deep.html']
LOCAL = 'course_dev_deep_local.html'
OLD_LOGOUT = """    if(!confirm('退出后学习进度仍留在这台设备上，但下次要重新登录。确定退出？')) return;
    try{ localStorage.removeItem('ai_training_session'); }catch(e){}"""
NEW_LOGOUT = """    if(!confirm('退出登录后，下次打开需重新登录；学习进度仍留在这台设备上。确定退出登录？')) return;
    try{ localStorage.removeItem('ai_training_session'); localStorage.removeItem('aidax_cloud_jwt'); localStorage.removeItem('aidax_cloud_jwt_at'); }catch(e){}
    try{ document.cookie='aidax_m=; path=/; max-age=0'+(location.protocol==='https:'?'; Secure':''); }catch(e){}"""
OLD_BTN = 'title="退出登录">退出</button>'
NEW_BTN = 'title="退出登录">退出登录</button>'

errs = []; changed = 0
for fn in PAGES + [LOCAL]:
    p = os.path.join(ROOT, fn)
    s = open(p, encoding='utf-8').read(); orig = s
    if fn in PAGES:
        if s.count('course_auth.v272.js?v=272') == 1:
            s = s.replace('course_auth.v272.js?v=272', 'course_auth.v274.js?v=274', 1)
        elif s.count('course_auth.v274.js?v=274') != 1:
            errs.append(fn + ' loader count v272=' + str(s.count('course_auth.v272.js?v=272')) + ' v274=' + str(s.count('course_auth.v274.js?v=274')))
    if s.count(OLD_LOGOUT) == 1:
        s = s.replace(OLD_LOGOUT, NEW_LOGOUT, 1)
    elif NEW_LOGOUT not in s:
        errs.append(fn + ' lcLogout snippet not found')
    if s.count(OLD_BTN) == 1:
        s = s.replace(OLD_BTN, NEW_BTN, 1)
    elif NEW_BTN not in s:
        errs.append(fn + ' danger btn not found')
    if CHECK:
        if s != orig: errs.append(fn + ' 未打补丁')
    else:
        if s != orig:
            open(p, 'w', encoding='utf-8').write(s); changed += 1
print(('CHECK OK' if not errs else 'CHECK FAIL ' + '; '.join(errs)) if CHECK else ('PATCH OK, changed ' + str(changed) + ' pages' if not errs else 'FAIL ' + '; '.join(errs)))
sys.exit(1 if errs else 0)
