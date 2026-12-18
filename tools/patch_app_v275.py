#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v275 登录态延长补丁：app.v199.js -> app.v200.js（幂等，支持 --check）

只把「保持登录」的时长按行业通用规则延长，不动短期凭证与续期机制：
  - 首方镜像 Cookie `aidax_m` 有效期 30 天 → 90 天（服务端滑动窗口同步 90 天）；
  - 镜像读取的本地过期判定 30 天 → 90 天。
"""
import sys, os, re

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'app.v199.js')
DST = os.path.join(ROOT, 'js', 'app.v200.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

reps = [
    ('// 镜像 Cookie `aidax_m` = encodeURIComponent(JSON.stringify({s:会话, j:凭证, a:凭证签发时间, t:写入时间}))，30 天。',
     '// v275：登录态保持按行业通用规则延长 —— 短期凭证 12h 自动滑动续期，镜像 Cookie `aidax_m` 90 天（与服务端滑动窗口一致）。'),
    ('(Date.now() - o.t > 30 * 86400 * 1000)',
     '(Date.now() - o.t > 90 * 86400 * 1000)'),
    ("max-age=' + (30 * 86400)",
     "max-age=' + (90 * 86400)"),
    ('// 规则：只在 localStorage 没有会话时才恢复（绝不覆盖本机更新过的登录态）；退出登录必须同时清 Cookie。',
     '// 规则：只在 localStorage 没有会话时才恢复（绝不覆盖本机更新过的登录态）；退出登录必须同时清 Cookie。\n// v275：镜像 90 天；服务端续期窗口 90 天、首次登录起绝对上限 180 天。'),
]
errs = []
for a, b in reps:
    if a in s:
        s = s.replace(a, b, 1)
    elif b not in s:
        errs.append('片段未找到: ' + a[:40])
if '30 * 86400' in s.replace('90 * 86400', ''):
    # 镜像相关以外若仍有 30*86400 不属于本补丁范围；这里只确认镜像两处已改
    pass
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
print('PATCH OK -> js/app.v200.js', len(s), 'B')
