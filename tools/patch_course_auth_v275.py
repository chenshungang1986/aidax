#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v275 登录态延长补丁：course_auth.v274.js -> course_auth.v275.js（幂等，支持 --check）

只把「保持登录」的时长按行业通用规则延长（服务端续期窗口同步 90 天 / 绝对上限 180 天）：
  - 镜像 Cookie `aidax_m` 写入 max-age 30 天 → 90 天；
  - 镜像 Cookie 读取的本地过期判定 30 天 → 90 天；
  - 注释同步。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'course_auth.v274.js')
DST = os.path.join(ROOT, 'js', 'course_auth.v275.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

reps = [
    ('/* AIDAX 课程内容服务端鉴权加载器 v274（2026-12-18）\n * v274：新增登录态持久化 —— JWT 将过期/已过期时同步滑动续期（aidax_renew_token，过期 30 天内可续）；',
     '/* AIDAX 课程内容服务端鉴权加载器 v275（2026-12-18）\n * v275：登录态保持按行业通用规则延长 —— 滑动续期窗口 90 天、首次登录起绝对上限 180 天、镜像 Cookie 90 天。\n * v274：新增登录态持久化 —— JWT 将过期/已过期时同步滑动续期（aidax_renew_token，过期 90 天内可续）；'),
    ('(Date.now() - o.t > 30 * 86400 * 1000)', '(Date.now() - o.t > 90 * 86400 * 1000)'),
    ("max-age=' + (30 * 86400)", "max-age=' + (90 * 86400)"),
    ('过期 30 天内可续一次', '过期 90 天内可续一次'),
    ('过期 30 天内可续', '过期 90 天内可续'),
]
errs = []
for a, b in reps:
    if a in s:
        s = s.replace(a, b, 1)
    elif b not in s:
        errs.append('片段未找到: ' + a[:36])
if '90 * 86400 * 1000' not in s or "max-age=' + (90 * 86400)" not in s:
    errs.append('90 天常量未生效')
if CHECK:
    if errs:
        print('CHECK FAIL ' + '; '.join(errs)); sys.exit(1)
    cur = open(DST, encoding='utf-8').read() if os.path.exists(DST) else ''
    print('CHECK OK' if cur == s else 'CHECK FAIL 目标文件与补丁结果不一致')
    sys.exit(0 if cur == s else 1)
if errs:
    print('FAIL ' + '; '.join(errs)); sys.exit(1)
open(DST, 'w', encoding='utf-8').write(s)
print('PATCH OK -> js/course_auth.v275.js', len(s), 'B')
