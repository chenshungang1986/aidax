#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v265：4 门已上线课（hr / mkt / finance / fde_internal）演示提示词补「未填格素材原文」兜底
   - 与 v258（retail / auto）同一实现：未填格时在提示词里附 素材原文【来源】：原文前 160 字，
     并说明不含昵称、手机号、订单号、收货城市
   - 保留各课原有 shOf(u) 为空时的回退（hr/mkt/fde_internal=demoPromptOf(u)，finance=sub(u.demoScript.prompt)）
   - 旧版本文件保留，新版本号：hr v4→v5、mkt v9→v10、finance v193→v194、fde_internal v254→v255
用法：python3 tools/patch_demo_raw_v265.py --check   只校验
      python3 tools/patch_demo_raw_v265.py           生成新版本 JS 并切换 HTML 引用
"""
import os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')

FILES = [
    ('js/course_hr_deep.v4.js', 'js/course_hr_deep.v5.js', 'course_hr_deep.html', 'demoPromptOf(u)'),
    ('js/course_mkt_deep.v9.js', 'js/course_mkt_deep.v10.js', 'course_mkt_deep.html', 'demoPromptOf(u)'),
    ('js/course_finance_pm_deep.v193.js', 'js/course_finance_pm_deep.v194.js', 'course_finance_pm_deep.html', 'sub(u.demoScript.prompt)'),
    ('js/course_fde_internal_deep.v254.js', 'js/course_fde_internal_deep.v255.js', 'course_fde_internal_deep.html', 'demoPromptOf(u)'),
]

NEW_FN = r'''function shPromptText(u){
  const sh=shOf(u); if(!sh) return __FALLBACK__;
  const vals=shVals(u.id), rows=[]; let needRaw=false;
  sh.mats.forEach(function(m){
    const v=vals[m.id]||{}, parts=[];
    sh.cols.forEach(function(c){
      if(c.type==='text') return;               /* 原话单独放末尾，不混在字段里 */
      let x=v[c.k];
      if(c.type==='multi') x=(x&&x.length)?x.join('、'):'';
      if(x) parts.push(c.name.replace(/[（(].*$/,'')+'：'+x);
    });
    const q=String((vals[m.id]||{}).quote||'').trim();
    if(!parts.length && !q){ rows.push(m.id+'｜素材原文【'+m.src+'】：'+String(m.text||'').slice(0,160)); needRaw=true; }
    else rows.push(m.id+(parts.length?('｜'+parts.join('｜')):'')+(q?('｜原话：'+q):''));
  });
  return '以下是「'+((COURSE.customization&&COURSE.customization.product)||'本店')+'」的 '+sh.mats.length
    +' 份素材'+(needRaw?'（你还没填的格子已附素材原文，可按框架照原文整理后再交给模型；不含昵称、手机号、订单号、收货城市）':'，已按框架整理成结构化字段（不含昵称、手机号、订单号、收货城市）')+'：\n\n'
    +rows.join('\n')+'\n\n'+sh.gen;
}
'''

CHECK = '--check' in sys.argv
for src_rel, dst_rel, html_rel, fallback in FILES:
    src_path = os.path.join(ROOT, src_rel)
    s = open(src_path, encoding='utf-8').read()
    i = s.find('function shPromptText(u){')
    j = s.find('function shRefreshPrompt', i)
    if i < 0 or j < 0:
        raise SystemExit('anchor missing: ' + src_rel)
    new_fn = NEW_FN.replace('__FALLBACK__', fallback)
    out = s[:i] + new_fn + s[j:]
    if out.count('素材原文【') != s.count('素材原文【') + 1:
        raise SystemExit('raw fallback not inserted once: ' + src_rel)
    if '/**/素材原文【' in out and '/**/素材原文【' not in s:
        raise SystemExit('unexpected comment hit: ' + src_rel)
    html_path = os.path.join(ROOT, html_rel)
    html = open(html_path, encoding='utf-8').read()
    old_ref = './' + src_rel
    new_ref = './' + dst_rel
    if CHECK:
        print('CHECK', src_rel, '->', dst_rel, '| html has old ref:', html.count(old_ref), '| new fn len:', len(new_fn))
        continue
    open(os.path.join(ROOT, dst_rel), 'w', encoding='utf-8').write(out)
    if html.count(old_ref) != 1:
        raise SystemExit('html ref count != 1: %s (%d)' % (html_rel, html.count(old_ref)))
    open(html_path, 'w', encoding='utf-8').write(html.replace(old_ref, new_ref))
    print('WROTE', dst_rel, len(out), '| html ->', dst_rel.split('/')[-1])
