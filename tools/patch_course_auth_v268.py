#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v268 课程页接入服务端鉴权加载器（替换前端门控与公开静态课程脚本）

对 9 门课页面：
  1) 删掉 <head> 里的 course_gate.js（新加载器自带服务端鉴权与遮罩）；
  2) 把 <script src="./js/course_xxx.vN.js"></script> 换成
     <script src="./js/course_auth.js?v=268" data-slug="..." data-src="./js/course_xxx.vN.js"></script>；
     线上由加载器带 JWT 调 aidax_course_content RPC 取内容并注入；localhost 回退本地 JS。
用法：python3 tools/patch_course_auth_v268.py [--check]
"""
import os, sys, re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
MAP = [
    ('course_dev_deep.html', 'dev_deep', 'course_dev_deep.v9.js'),
    ('course_mkt_deep.html', 'mkt_deep', 'course_mkt_deep.v10.js'),
    ('course_hr_deep.html', 'hr_deep', 'course_hr_deep.v5.js'),
    ('course_fde_internal_deep.html', 'fde_internal', 'course_fde_internal_deep.v255.js'),
    ('course_finance_pm_deep.html', 'finance_pm', 'course_finance_pm_deep.v194.js'),
    ('course_newbie_deep.html', 'newbie_deep', 'course_newbie_deep.v194.js'),
    ('course_retail_pm_deep.html', 'retail_pm', 'course_retail_pm_deep.v193.js'),
    ('course_auto_ai_pm_deep.html', 'auto_ai_pm', 'course_auto_ai_pm_deep.v195.js'),
    ('course_fde_deep.html', 'fde_deep', 'course_fde_deep.v28.js'),
]
GATE = '<script src="./js/course_gate.js"></script>\n'


def main():
    changed = []
    for page, slug, js in MAP:
        p = os.path.join(ROOT, page)
        s = open(p, encoding='utf-8').read()
        old = '<script src="./js/%s"></script>' % js
        new = '<script src="./js/course_auth.js?v=268" data-slug="%s" data-src="./js/%s"></script>' % (slug, js)
        assert s.count(old) == 1, (page, 'course script', s.count(old))
        assert s.count(GATE) == 1, (page, 'gate tag', s.count(GATE))
        s2 = s.replace(GATE, '', 1).replace(old, new, 1)
        # 校验：loader 是唯一课程脚本入口，不再引用 course_gate.js / 直接加载课程 js
        assert 'course_gate.js' not in s2, page
        assert s2.count('js/course_auth.js?v=268') == 1, page
        assert s2.count('data-slug="%s"' % slug) == 1, page
        assert ('<script src="./js/%s"></script>' % js) not in s2, page
        # 确认无内联课程内容（页面本身只是外壳）
        assert len(s2) < 120000, (page, len(s2))
        changed.append(page)
        if not CHECK:
            open(p, 'w', encoding='utf-8').write(s2)
    print(('CHECK OK | will patch: ' if CHECK else 'PATCHED: ') + ', '.join(changed))


if __name__ == '__main__':
    main()
