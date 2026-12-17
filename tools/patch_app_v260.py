#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v260 补丁：本地兜底题按题面回查时，必须同时比对场景与选项文本
背景：v259 线上回归 verify_v253_fixes A4b 失败（正确项定位 -1、得分 0）。
根因：quizLocalSource 只比 q 文本 + 选项个数；题库里多道题共用通用题干（如「分析方案？」），
      会命中另一道题（甚至别的维度/场景），选项文本映射不到 4 分 → 判 0 分。
做法：js/app.v190.js → js/app.v191.js，仅替换 quizLocalSource；app.html 引用切到 app.v191.js?v=260。
用法：python3 tools/patch_app_v260.py [--check]
"""
import os, sys, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'js', 'app.v190.js')
DST = os.path.join(ROOT, 'js', 'app.v191.js')
HTML = os.path.join(ROOT, 'app.html')
CHECK = '--check' in sys.argv

OLD = """function quizLocalSource(q) {
  try {
    const pools = (typeof S !== 'undefined' && S._quizPools) ? S._quizPools
                : (typeof getQuizPools === 'function' ? getQuizPools(S.role, S.industry) : null);
    if (!pools) return null;
    for (const d of Object.keys(pools)) {
      for (const lv of [0, 1, 2]) {
        const arr = (pools[d] && pools[d][lv]) || [];
        for (const x of arr) {
          if (x && x.q === q.q && Array.isArray(x.opts) && x.opts.length === (q.opts || []).length) return x;
        }
      }
    }
  } catch (e) { /* 题库未就绪时返回 null，调用方降级 */ }
  return null;
}"""

NEW = """function quizLocalSource(q) {
  try {
    const pools = (typeof S !== 'undefined' && S._quizPools) ? S._quizPools
                : (typeof getQuizPools === 'function' ? getQuizPools(S.role, S.industry) : null);
    if (!pools) return null;
    // v260：题干 q 可能在不同维度/级别重复（如都叫「分析方案？」），必须同时比对场景与选项文本，
    // 否则会回查到另一道题，正确项映射不到 4 分被判 0 分、correctIdx=-1
    const wantN = (q.opts || []).length;
    const wantSig = (q.opts || []).map(quizNormOpt).slice().sort().join('\\u0001');
    let fallback = null;
    for (const d of Object.keys(pools)) {
      for (const lv of [0, 1, 2]) {
        const arr = (pools[d] && pools[d][lv]) || [];
        for (const x of arr) {
          if (!x || x.q !== q.q || !Array.isArray(x.opts) || x.opts.length !== wantN) continue;
          if (q.scenario && x.scenario && x.scenario !== q.scenario) { if (!fallback) fallback = x; continue; }
          const sig = x.opts.map(quizNormOpt).slice().sort().join('\\u0001');
          if (sig === wantSig) return x;
          if (q.scenario && x.scenario === q.scenario) return x;
          if (!fallback) fallback = x;
        }
      }
    }
    return fallback;
  } catch (e) { /* 题库未就绪时返回 null，调用方降级 */ }
  return null;
}"""


def main():
    src = open(SRC, encoding='utf-8').read()
    c = src.count(OLD)
    assert c == 1, f'quizLocalSource 旧文本命中 {c} 次（应为 1）'
    out = src.replace(OLD, NEW)
    assert out.count(NEW) == 1
    if CHECK:
        print('OK check: 1 处可替换')
        return
    shutil.copyfile(SRC, DST)
    open(DST, 'w', encoding='utf-8').write(out)
    print('written', DST, len(out))
    html = open(HTML, encoding='utf-8').read()
    o = './js/app.v190.js?v=259'
    n = './js/app.v191.js?v=260'
    c2 = html.count(o)
    assert c2 == 2, f'app.html 旧引用命中 {c2} 次（应为 2）'
    open(HTML, 'w', encoding='utf-8').write(html.replace(o, n))
    print('patched app.html ->', n, 'x2')


if __name__ == '__main__':
    main()
