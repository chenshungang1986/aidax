#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v276（B5）课程加载器补丁：course_auth.v275.js -> course_auth.v276.js（幂等，支持 --check）

只改试看价格文案：两门新深版课上线的 11 门课，「全量 9 门课」→「全量 11 门课」。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'course_auth.v275.js')
DST = os.path.join(ROOT, 'js', 'course_auth.v276.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

reps = [
    ('/* AIDAX 课程内容服务端鉴权加载器 v275（2026-12-18）\n',
     '/* AIDAX 课程内容服务端鉴权加载器 v276（2026-12-21）\n * v276：试看价格文案同步 11 门课（制造×PM / 互联网×PM 上线）。\n'),
    ('（全量 9 门课）', '（全量 11 门课）'),
]
errs = []
for a, b in reps:
    if a in s:
        s = s.replace(a, b)
    elif b not in s:
        errs.append('片段未找到: ' + a[:36])
if '全量 11 门课' not in s or '全量 9 门课' in s:
    errs.append('文案未替换干净')
if CHECK:
    if errs:
        print('CHECK FAIL ' + '; '.join(errs)); sys.exit(1)
    cur = open(DST, encoding='utf-8').read() if os.path.exists(DST) else ''
    print('CHECK OK' if cur == s else 'CHECK FAIL 目标文件与补丁结果不一致')
    sys.exit(0 if cur == s else 1)
if errs:
    print('FAIL ' + '; '.join(errs)); sys.exit(1)
open(DST, 'w', encoding='utf-8').write(s)
print('PATCH OK -> js/course_auth.v276.js', len(s), 'B')
