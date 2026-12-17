#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mkt_deep v263 收尾：题库均衡后仍有个别模块的 4 道题里同一字母占 3 道（全选该字母 ≥60% 通关）。
逐模块把多出来的正确项与欠代表字母的选项对调，确保任一字母在模块内 ≤2/4。
用法：python3 tools/patch_mkt_c4_post_v263.py [--check]
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
FILE = 'js/course_mkt_deep.v9.js'


def main():
    p = os.path.join(ROOT, FILE)
    s = open(p, encoding='utf-8').read()
    key = 'const QUIZ = '
    i = s.index(key) + len(key)
    obj, end = json.JSONDecoder().raw_decode(s[i:])
    end += i
    changed = []
    for mod, arr in obj.items():
        if not isinstance(arr, list) or len(arr) < 4:
            continue
        qs = [q for q in arr if isinstance(q, dict) and isinstance(q.get('a'), int) and isinstance(q.get('opts'), list)]
        counts = [sum(1 for q in qs if q['a'] == L) for L in range(4)]
        steps = 0
        while max(counts) >= 3 and steps < 4:
            L = counts.index(max(counts))
            T = min(range(4), key=lambda k: counts[k])
            donor = next(q for q in qs if q['a'] == L)
            donor['opts'][L], donor['opts'][T] = donor['opts'][T], donor['opts'][L]
            donor['a'] = T
            counts[L] -= 1; counts[T] += 1
            changed.append((mod, L, T))
            steps += 1
        if max(counts) >= 3:
            raise AssertionError('无法压到 ≤2：' + mod + ' ' + str(counts))
    new_raw = json.dumps(obj, ensure_ascii=False, separators=(',', ':'))
    if CHECK:
        print('CHECK OK swaps', len(changed), changed[:8])
        return
    open(p, 'w', encoding='utf-8').write(s[:i] + new_raw + s[end:])
    print('PATCHED', FILE, 'swaps', len(changed), changed)


if __name__ == '__main__':
    main()
