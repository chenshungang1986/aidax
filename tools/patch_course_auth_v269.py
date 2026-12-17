#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v269 课程页加载器切换：course_auth.js?v=268 -> course_auth.v269.js?v=269

只改 9 个课程页的加载器 <script> 标签（新文件名 + 新版本号，旧 js/course_auth.js 保留可回滚）；
加载器自身新增 ?preview=1 试看分支（服务端裁剪只下发第 1 单元），正常鉴权流程与 v268 一致。
用法：python3 tools/patch_course_auth_v269.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
PAGES = [
    'course_dev_deep.html', 'course_mkt_deep.html', 'course_hr_deep.html', 'course_fde_internal_deep.html',
    'course_finance_pm_deep.html', 'course_newbie_deep.html', 'course_retail_pm_deep.html',
    'course_auto_ai_pm_deep.html', 'course_fde_deep.html',
]
OLD = './js/course_auth.js?v=268'
NEW = './js/course_auth.v269.js?v=269'


def main():
    changed = []
    for page in PAGES:
        p = os.path.join(ROOT, page)
        s = open(p, encoding='utf-8').read()
        c_old, c_new = s.count(OLD), s.count(NEW)
        if c_old == 0 and c_new == 1:
            changed.append(page + '(already)')
            continue
        assert c_old == 1, (page, 'old loader count', c_old)
        assert c_new == 0, (page, 'new loader already present', c_new)
        s2 = s.replace(OLD, NEW, 1)
        assert s2.count(NEW) == 1 and OLD not in s2, page
        assert 'data-slug="' in s2 and 'data-src="./js/course_' in s2, page
        changed.append(page)
        if not CHECK:
            open(p, 'w', encoding='utf-8').write(s2)
    print(('CHECK OK | target loader: ' if CHECK else 'PATCHED: ') + ', '.join(changed))


if __name__ == '__main__':
    main()
