#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AIDAX 课程质量机械扫描器（验收表 P0 机械项实现）。

解析 *_full.html 内联的 COURSE / QUIZ / QUIZ_BANK JSON，校验：
  S1 模块数=8 (M0..M7)        S2 单元=64 (M{n}U{1..8})
  S3 四步链路 understand/demo/todo/spar × basic/adv
  S4 每单元 vslides>=3        S5 每段旁白非空>=20字
  S6 QUIZ 8模块×4题           S7 QUIZ_BANK 64单元×3题
  S8 正确项下标合法且选项去重  X1 单元↔练习id一致  X2 模块↔测验id一致
  K1 机械脱敏（扫描禁用客户名）

用法：
  python3 tools/course_quality_scan.py course_retail_pm_full.html [course2 ...]
  python3 tools/course_quality_scan.py --all        # 扫工作区所有 *_full.html
"""
import os, re, sys, json, glob

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BANNED = ['海尔', 'haier']  # 禁用真实客户名（脱敏红线）
# 档位词表兼容：规范为 basic/adv，人资等课件用中文 基础/进阶；core 为不规范写法需报出
TIER_NORM = {'basic': 'basic', '基础': 'basic', 'adv': 'adv', '进阶': 'adv'}

def norm_tier(t):
    return TIER_NORM.get(str(t).strip().lower() if isinstance(t, str) else str(t), str(t))

def extract_json(text, var):
    """从 `var = {...}` 提取顶层对象 JSON（括号配对，容忍赋值两侧任意空白）。"""
    m = re.search(r'%s\s*=\s*' % re.escape(var), text)
    if not m:
        return None
    i = m.end()
    j = text.find('{', i)
    if j < 0:
        return None
    depth = 0
    for k in range(j, len(text)):
        c = text[k]
        if c == '{':
            depth += 1
        elif c == '}':
            depth -= 1
            if depth == 0:
                return text[j:k + 1]
    return None

def resolve_source(html_path):
    """返回 (含课程 JSON 的文本, 需脱敏扫描的全文)。

    现行深版课把 COURSE / QUIZ / QUIZ_BANK 外置到 <script src="./js/course_*.js">，
    页面本身不含内联 JSON，因此优先按页面引用的脚本解析；旧版内联页面保持兼容。
    """
    html = open(html_path, encoding='utf-8').read()
    if extract_json(html, 'COURSE'):
        return html, html
    base = os.path.dirname(os.path.abspath(html_path))
    for src in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', html):
        if not re.search(r'(?:^|/)course_[^/]+\.js(?:\?.*)?$', src):
            continue
        fp = os.path.normpath(os.path.join(base, src.split('?')[0]))
        if os.path.exists(fp):
            js = open(fp, encoding='utf-8').read()
            if extract_json(js, 'COURSE'):
                return js, html + '\n' + js
        continue
    raise ValueError('页面内联 JSON 与引用脚本中均未找到 COURSE（%s）' % os.path.basename(html_path))


def load(html_path):
    text, raw = resolve_source(html_path)
    def need(var):
        block = extract_json(text, var)
        if block is None:
            raise ValueError('缺少变量 %s（%s）' % (var, os.path.basename(html_path)))
        return json.loads(block)
    course = need('COURSE')
    quiz = need('QUIZ')
    qbank = need('QUIZ_BANK')
    return course, quiz, qbank, raw

def check(html_path):
    course, quiz, qbank, raw = load(html_path)
    mods = course['modules']
    problems = []
    # S1
    mids = [m['id'] for m in mods]
    if len(mods) != 8 or mids != ['M%d' % i for i in range(8)]:
        problems.append('S1 模块数/顺序异常: %s' % mids)
    # S2
    units = [(m['id'], u) for m in mods for u in m['units']]
    unit_ids = [u['id'] for _, u in units]
    exp_units = ['M%dU%d' % (mi, ui) for mi in range(8) for ui in range(1, 9)]
    if unit_ids != exp_units:
        problems.append('S2 单元数/顺序异常: 实=%d 期望64' % len(unit_ids))
    # S3 四步链路
    for m in mods:
        steps = {}
        for u in m['units']:
            steps.setdefault(u.get('step'), set()).add(norm_tier(u.get('tier')))
        for st in ('understand', 'demo', 'todo', 'spar'):
            if steps.get(st) != {'basic', 'adv'}:
                problems.append('S3 模块 %s 步骤%s缺失/档位错: %s' % (m['id'], st, {k: list(v) for k, v in steps.items()}))
    # S4 / S5
    for m in mods:
        for u in m['units']:
            vs = u.get('vslides') or []
            if len(vs) < 3:
                problems.append('S4 单元 %s vslides=%d(<3)' % (u['id'], len(vs)))
            for idx, v in enumerate(vs):
                n = (v.get('n') or '').strip()
                if len(n) < 20:
                    problems.append('S5 单元 %s 段%d 旁白过短(%d字)' % (u['id'], idx, len(n)))
    # S6
    if len(quiz) != 8:
        problems.append('S6 QUIZ 模块数=%d(期望8)' % len(quiz))
    for mid, qs in quiz.items():
        if len(qs) != 4:
            problems.append('S6 模块 %s 测验题=%d(期望4)' % (mid, len(qs)))
    # S7
    if len(qbank) != 64:
        problems.append('S7 QUIZ_BANK 单元数=%d(期望64)' % len(qbank))
    for uid, qs in qbank.items():
        if len(qs) != 3:
            problems.append('S7 单元 %s 练习题=%d(期望3)' % (uid, len(qs)))
        for q in qs:
            opts = q.get('opts') or []
            a = q.get('a')
            if not isinstance(a, int) or a < 0 or a >= len(opts):
                problems.append('S8 单元 %s 正确项下标非法 a=%s' % (uid, a))
            if len(set(opts)) != len(opts):
                problems.append('S8 单元 %s 选项重复' % uid)
    # X1
    if set(unit_ids) != set(qbank.keys()):
        problems.append('X1 单元↔练习id不一致 缺=%s 多=%s' % (
            set(exp_units) - set(qbank.keys()), set(qbank.keys()) - set(exp_units)))
    # X2
    if set(mids) != set(quiz.keys()):
        problems.append('X2 模块↔测验id不一致: %s vs %s' % (mids, list(quiz.keys())))
    # K1 机械脱敏（扫页面 + 外置脚本全文）
    for b in BANNED:
        if b.lower() in raw.lower():
            problems.append('K1 命中禁用客户名: %s' % b)
    # 汇总
    n_units = len(unit_ids)
    n_vslides = sum(len(u.get('vslides') or []) for _, u in units)
    return {
        'file': os.path.basename(html_path),
        'modules': len(mods), 'units': n_units, 'vslides': n_vslides,
        'quiz_mods': len(quiz), 'quiz_q': sum(len(v) for v in quiz.values()),
        'bank_units': len(qbank), 'bank_q': sum(len(v) for v in qbank.values()),
        'problems': problems,
    }

def main():
    paths = sys.argv[1:]
    if paths in (['--all'], []):
        paths = sorted(set(glob.glob(os.path.join(ROOT, '*_full.html')))
                       | set(glob.glob(os.path.join(ROOT, 'course_*deep*.html'))))
    print('=' * 72)
    all_ok = True
    for p in paths:
        if not os.path.exists(p):
            print('[skip] 不存在: %s' % p); continue
        try:
            r = check(p)
        except Exception as e:
            print('[ERR] %s: %s' % (os.path.basename(p), e)); all_ok = False; continue
        status = '✅ 通过' if not r['problems'] else '❌ %d 项' % len(r['problems'])
        if r['problems']:
            all_ok = False
        print('【%s】 %s' % (status, r['file']))
        print('  模块%d 单元%d 视频段%d | 测验%d×%d 练习%d×%d' % (
            r['modules'], r['units'], r['vslides'], r['quiz_mods'],
            r['quiz_q'] // max(r['quiz_mods'], 1), r['bank_units'], r['bank_q'] // max(r['bank_units'], 1)))
        for pr in r['problems']:
            print('    - ' + pr)
    print('=' * 72)
    print('总判定: %s' % ('全部通过 ✅' if all_ok else '存在 ❌ 项，需整改'))
    return 0 if all_ok else 1

if __name__ == '__main__':
    sys.exit(main())
