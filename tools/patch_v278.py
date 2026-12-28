# -*- coding: utf-8 -*-
"""v278：学习进度记忆修复 —— 11 页切 course_auth.v278.js + 历史测试兼容。"""
import glob
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OLD = './js/course_auth.v277.js?v=277'
NEW = './js/course_auth.v278.js?v=278'


def fix():
    pages = sorted(glob.glob(os.path.join(ROOT, 'course_*_deep.html')))
    assert len(pages) == 11, 'expected 11 course pages, got %d' % len(pages)
    changed = []
    for p in pages:
        s = open(p, encoding='utf-8').read()
        if OLD in s:
            s = s.replace(OLD, NEW)
            open(p, 'w', encoding='utf-8').write(s)
            changed.append(os.path.basename(p))
    # v277 专项测试：A4/A5 接受 v277 或 v278 加载器
    t = os.path.join(ROOT, 'tests/verify_v277_mobile_perf.cjs')
    s = open(t, encoding='utf-8').read()
    s = s.replace(
        "if (!/course_auth\\.v277\\.js\\?v=277/.test(h)) { pagesOk = false; bad.push(pg); }",
        "if (!/course_auth\\.v27[78]\\.js\\?v=27[78]/.test(h)) { pagesOk = false; bad.push(pg); }")
    s = s.replace(
        "ck('A4 11 个课程页切 course_auth.v277.js?v=277', pagesOk, bad.join(','));",
        "ck('A4 11 个课程页切 course_auth.v277/v278', pagesOk, bad.join(','));")
    s = s.replace(
        "const ld = (await get(BASE + '/js/course_auth.v277.js?t=' + Date.now())).body || '';",
        "const ldPath = fs.existsSync(path.join(ROOT, 'js/course_auth.v278.js')) ? 'js/course_auth.v278.js' : 'js/course_auth.v277.js';\n  const ld = (await get(BASE + '/' + ldPath + '?t=' + Date.now())).body || '';")
    open(t, 'w', encoding='utf-8').write(s)
    # 头部注释版本
    ld = os.path.join(ROOT, 'js/course_auth.v278.js')
    s = open(ld, encoding='utf-8').read()
    s = s.replace('AIDAX 课程内容服务端鉴权加载器 v277（2026-12-23）',
                  'AIDAX 课程内容服务端鉴权加载器 v278（2026-12-28，学习进度记忆修复）')
    if ' * v278：' not in s:
        s = s.replace(' * v277：手机体验与首屏优化',
                      ' * v278：学习进度记忆 —— 首方 Cookie aidax_p 镜像精简恢复点，手机 localStorage 被清后\n'
                      ' *        恢复上次单元/屏位；?m=Mx 深链同模块不覆盖上次位置；屏级位置恢复；退出登录清镜像。\n'
                      ' * v277：手机体验与首屏优化')
    open(ld, 'w', encoding='utf-8').write(s)
    print('PATCHED', len(changed), 'pages;', ','.join(changed[:3]), '...')


def check():
    pages = sorted(glob.glob(os.path.join(ROOT, 'course_*_deep.html')))
    bad = [os.path.basename(p) for p in pages if NEW not in open(p, encoding='utf-8').read()]
    assert len(pages) == 11 and not bad, 'bad pages: %s' % bad
    ld = open(os.path.join(ROOT, 'js/course_auth.v278.js'), encoding='utf-8').read()
    for token in ['aidax_p', 'ownerKeyOf', 'syncProgMirror', 'findProgStore', 'compactProg', '_restoredCur']:
        assert token in ld, 'missing token ' + token
    print('CHECK OK: 11 pages on v278, loader tokens present')


if __name__ == '__main__':
    check() if '--check' in sys.argv else fix()
