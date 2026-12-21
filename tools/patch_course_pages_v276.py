#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v276（B5）页面引用切换（幂等，支持 --check）：
  1) 11 个深版课页加载器 course_auth.v275.js?v=275 → course_auth.v276.js?v=276
  2) app.html 主脚本 app.v200.js?v=275 → app.v201.js?v=276（主 + 兜底 2 处）
"""
import sys, os
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CHECK = '--check' in sys.argv
PAGES = ['course_auto_ai_pm_deep.html','course_dev_deep.html','course_fde_deep.html','course_fde_internal_deep.html',
         'course_finance_pm_deep.html','course_hr_deep.html','course_internet_pm_deep.html','course_mfg_pm_deep.html',
         'course_mkt_deep.html','course_newbie_deep.html','course_retail_pm_deep.html']
OLD_L, NEW_L = 'course_auth.v275.js?v=275', 'course_auth.v276.js?v=276'
OLD_A, NEW_A = './js/app.v200.js?v=275', './js/app.v201.js?v=276'
errs = []; changed = 0
for fn in PAGES:
    p = os.path.join(ROOT, fn)
    s = open(p, encoding='utf-8').read(); orig = s
    if s.count(OLD_L) == 1:
        s = s.replace(OLD_L, NEW_L, 1)
    elif s.count(NEW_L) != 1:
        errs.append(fn + ' loader count v275=' + str(s.count(OLD_L)) + ' v276=' + str(s.count(NEW_L)))
    # 两门新课页的 data-src 指向课程 JS（v1），确认未被误改
    if CHECK:
        if s != orig: errs.append(fn + ' 未打补丁')
    elif s != orig:
        open(p, 'w', encoding='utf-8').write(s); changed += 1

p = os.path.join(ROOT, 'app.html')
s = open(p, encoding='utf-8').read(); orig = s
if s.count(OLD_A) == 2:
    s = s.replace(OLD_A, NEW_A)
elif s.count(NEW_A) != 2:
    errs.append('app.html 主脚本引用数异常 v275=' + str(s.count(OLD_A)) + ' v276=' + str(s.count(NEW_A)))
if CHECK:
    if s != orig: errs.append('app.html 未打补丁')
elif s != orig:
    open(p, 'w', encoding='utf-8').write(s); changed += 1

print(('CHECK OK' if not errs else 'CHECK FAIL ' + '; '.join(errs)) if CHECK else ('PATCH OK, changed ' + str(changed) + ' files' if not errs else 'FAIL ' + '; '.join(errs)))
sys.exit(1 if errs else 0)
