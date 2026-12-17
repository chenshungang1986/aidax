#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v267 补齐 6 门课程页的统一门控脚本引用

背景：2026-12-16 线上逐页复核发现 9 门课里只有 mkt / hr / fde_internal 三页
      还带 <script src="./js/course_gate.js"></script>，其余 6 页（auto / dev /
      fde / finance / newbie / retail）被后续页面改写时丢了这一行，导致未登录游客
      直接打开课程页地址即可看到正文（绕过主站入口门控）。
做法：幂等给缺少引用的课程页在 </head> 前补回门控脚本（与既有 3 页放法一致），
      不改课程 JS、不改任何内容数据。
用法：python3 tools/patch_course_gate_v267.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
ALL = [
    'course_auto_ai_pm_deep.html', 'course_dev_deep.html', 'course_fde_deep.html',
    'course_finance_pm_deep.html', 'course_newbie_deep.html', 'course_retail_pm_deep.html',
    'course_hr_deep.html', 'course_mkt_deep.html', 'course_fde_internal_deep.html',
]
TAG = '<script src="./js/course_gate.js"></script>\n'


def main():
    changed = []
    after = {}
    for name in ALL:
        p = os.path.join(ROOT, name)
        s = open(p, encoding='utf-8').read()
        if 'course_gate.js' not in s:
            assert s.count('</head>') == 1, (name, 'head count', s.count('</head>'))
            s = s.replace('</head>', TAG + '</head>', 1)
            changed.append(name)
            if not CHECK:
                open(p, 'w', encoding='utf-8').write(s)
        after[name] = s
    # 复核：9 页都在 </head> 前、课程脚本之前加载门控
    for name in ALL:
        s = after[name]
        assert s.count('course_gate.js') == 1, (name, 'gate refs', s.count('course_gate.js'))
        gi = s.find('course_gate.js')
        hi = s.find('</head>')
        cj = s.find('js/course_', gi + 1)
        assert 0 < gi < hi, (name, gi, hi)
        assert cj < 0 or gi < cj, (name, 'gate after course js', gi, cj)
    if CHECK:
        print('CHECK OK | will patch:', changed or 'none')
    else:
        print('PATCHED', changed or 'none', '| all 9 pages gated')


if __name__ == '__main__':
    main()
