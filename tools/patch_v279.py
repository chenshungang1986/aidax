#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v279（第 12 门课 mega_pm 集成上线）：app.v201.js -> app.v202.js + 页面/灌库/回归同步（幂等，支持 --check）

能源基建与公共 × AI 产品经理（mega_pm，M0–M7 / 64 单元）接入主站：
  - COURSES 增 mega_pm_deep 8 张模块卡（标题与 js/course_mega_pm_deep.v1.js 逐字一致）；
  - COURSE_BRAND / isDeepCourse / courseListFor / ENTRY_COURSES.pm / afCourseIdx /
    deepCourseUrlOf / S.openCourse 全部放行 mega；
  - 课程数文案 11→12（index.html 4 处 + app.v202.js 3 处）；
  - course_mega_pm_deep.html 切 course_auth.v278.js?v=278（与其他 11 门一致，含进度记忆）；
  - apply_course_auth_v268.cjs PAGES 加 mega 页，供 --seed-only 灌库；
  - 回归脚本课程清单与版本正则同步（加载器试看条「全量 11 门课」文案不改，避免破坏 v277 断言）。
"""
import os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CHECK = '--check' in sys.argv

def rd(rel):
    return open(os.path.join(ROOT, rel), encoding='utf-8').read()

def rep(s, a, b, tag, errs):
    if a in s:
        return s.replace(a, b, 1)
    if b not in s:
        errs.append('片段未找到[' + tag + ']: ' + a[:70].replace('\n', '\\n'))
    return s

def rep_all(s, a, b, tag, errs):
    if a not in s and b.replace(a, '') not in s:
        pass
    return s.replace(a, b)

errs = []

# ========== 1) 主站脚本 app.v201.js -> app.v202.js ==========
s = rd('js/app.v201.js')

MEGA_CARDS = """  // v279（第 12 门课）：能源基建与公共 × 产品经理：课程实体 = 64 单元深版课（course_mega_pm_deep.html）的 8 个模块。
  mega_pm_deep: [
    {id:'mega_pm_m0', title:'M0 导论：AI 产品经理在能源基建与公共的位置', desc:'四本账、风电场巡检停用复盘、预测性维护变日报、工具数据栈与安全账、向投委会要预算', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'mega_pm_m1', title:'M1 行业洞察：能源基建与公共的钱和风险在哪些环节', desc:'电力/基建/政务公共四赛道、项目制多主体、机会地图、预算拦截点、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['mega_pm_m0']},
    {id:'mega_pm_m2', title:'M2 需求与用户研究：从班组、调度到窗口的真需求', desc:'三类用户+中间层、跟班五规矩、四小时变电站跟班、办件投诉五层归因、180 条抱怨聚类', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['mega_pm_m0']},
    {id:'mega_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能验收、能担责的需求', desc:'三张单、漏报/误报口径、六页过会 PRD、政务人机协同三红线、评审意见回填 v2', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['mega_pm_m0']},
    {id:'mega_pm_m4', title:'M4 数据与决策：让孤岛、敏感、极端天气下的数据敢用、能用', desc:'四坑体检、分区分域与边缘、功率预测五环归因、巡检漂移与回滚、监控看板、人机对照', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['mega_pm_m0']},
    {id:'mega_pm_m5', title:'M5 研发协同与交付：把多方协同和现场窗口管成可验收的里程碑', desc:'五方协同链、三级交付节奏、95% 验收之争、六小时窗口部署、里程碑与回滚预案', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['mega_pm_m0']},
    {id:'mega_pm_m6', title:'M6 合规、安全与红线：电力监控分区、测绘地理信息与安全生产签字权', desc:'三层分区、四道红线、AI 建议/人签字四段留痕、站内原图外传复盘、测绘与保密检查', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['mega_pm_m0']},
    {id:'mega_pm_m7', title:'M7 综合实战：从 0 到 1 交付一个能源基建 AI 项目', desc:'四阶段三道门、一页立项书、90 天立项到试点、使用率 4% 救回、投委会答辩、半年复盘', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['mega_pm_m3','mega_pm_m5']}
  ],
"""

OPEN_MEGA = """  // v279（第 12 门课）能源基建与公共 × 产品经理：进入深版 64 单元课程（course_mega_pm_deep.html）。
  // ⚠️ 与 COURSES.mega_pm_deep 的模块卡 id（mega_pm_m0..m7）是原子改动。
  if (S.industry === 'mega' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /mega_pm_m(\\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/mega_pm_m(\\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_mega_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
"""

reps = [
    ('cards', "  newbie_graduate: [\n", MEGA_CARDS + "  newbie_graduate: [\n"),
    ('brand', "    mfg_pm_deep:'AI 产品实战 · 制造进阶', internet_pm_deep:'AI 产品实战 · 互联网进阶'\n",
     "    mfg_pm_deep:'AI 产品实战 · 制造进阶', internet_pm_deep:'AI 产品实战 · 互联网进阶',\n"
     "    mega_pm_deep:'AI 产品实战 · 能源基建与公共进阶'\n"),
    ('isDeep', "  if (roleId === 'pm') return ['finance', 'auto', 'retail', 'mfg', 'internet'].indexOf(industryId) >= 0;",
     "  if (roleId === 'pm') return ['finance', 'auto', 'retail', 'mfg', 'internet', 'mega'].indexOf(industryId) >= 0;"),
    ('listFor', "  if (industryId === 'internet' && roleId === 'pm') return (COURSES.internet_pm_deep || []).slice();\n",
     "  if (industryId === 'internet' && roleId === 'pm') return (COURSES.internet_pm_deep || []).slice();\n"
     "  // v279（第 12 门课）：能源基建与公共 × 产品经理 = 64 单元深版课（course_mega_pm_deep.html）的 8 个模块。\n"
     "  if (industryId === 'mega' && roleId === 'pm') return (COURSES.mega_pm_deep || []).slice();\n"),
    ('entry', "note:'金融 / 汽车 / 零售 / 制造 / 互联网 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail','mfg','internet']}",
     "note:'金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail','mfg','internet','mega']}"),
    ('afCourseIdx', "else if (k === 'pm' && ['finance','auto','retail','mfg','internet'].indexOf(S.industry) >= 0) pat = /^(fin|auto|retail|mfg|internet)_pm_m/;",
     "else if (k === 'pm' && ['finance','auto','retail','mfg','internet','mega'].indexOf(S.industry) >= 0) pat = /^(fin|auto|retail|mfg|internet|mega)_pm_m/;"),
    ('toast', "showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售 / 制造 / 互联网');",
     "showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共');"),
    ('deepUrl', "    if (ind === 'mfg') return 'course_mfg_pm_deep.html';\n",
     "    if (ind === 'mega') return 'course_mega_pm_deep.html';\n"
     "    if (ind === 'mfg') return 'course_mfg_pm_deep.html';\n"),
    ('openCourse', "  // v201 FDE 通道：进入深版 64 单元课程（course_fde_deep.html），\n",
     OPEN_MEGA + "  // v201 FDE 通道：进入深版 64 单元课程（course_fde_deep.html），\n"),
    ('copy1', "先看 11 门实战课，选课后按行业与岗位适配", "先看 12 门实战课，选课后按行业与岗位适配"),
    ('copy2', "本课按行业分为不同深版课：金融 / 汽车 / 零售 / 制造 / 互联网 已上线，其余行业筹备中。",
     "本课按行业分为不同深版课：金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共 已上线，其余行业筹备中。"),
    ('copy3', "覆盖全部 11 门课", "覆盖全部 12 门课"),
    ('copy4', "全量 11 门课", "全量 12 门课"),
]
for tag, a, b in reps:
    s = rep(s, a, b, 'app:' + tag, errs)

for must in ["mega_pm_deep: [", "'mega'].indexOf(industryId)", "if (industryId === 'mega' && roleId === 'pm')",
             "pmIndustries:['finance','auto','retail','mfg','internet','mega']",
             "if (ind === 'mega') return 'course_mega_pm_deep.html'", "if (S.industry === 'mega' && S.role === 'pm')",
             "/^(fin|auto|retail|mfg|internet|mega)_pm_m/", "先看 12 门实战课", "全量 12 门课"]:
    if must not in s: errs.append('自检缺失: ' + must)

# ========== 2) 页面与灌库清单 ==========
mega_html = rep(rd('course_mega_pm_deep.html'),
    'course_auth.v276.js?v=276', 'course_auth.v278.js?v=278', 'mega_loader', errs)
app_html = rd('app.html')
app_html = app_html.replace('app.v201.js?v=277', 'app.v202.js?v=279')
index_html = rd('index.html').replace('11 门', '12 门')
seed_js = rep(rd('scripts/apply_course_auth_v268.cjs'),
    "  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html'\n",
    "  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html',\n"
    "  // v279（第 12 门课）：能源基建与公共 × PM\n"
    "  'course_mega_pm_deep.html'\n", 'seed_pages', errs)

# ========== 3) 回归脚本同步 ==========
TESTS = {}
for fn in ['verify_v259_assessment.cjs', 'verify_v260_quiz_source.cjs', 'verify_v261_deliverable_review.cjs',
           'verify_v262_learnboard.cjs', 'verify_v266_entry_scene.cjs', 'verify_v269_result_conversion.cjs',
           'verify_v272_conv_tracking.cjs']:
    t = rd('tests/' + fn).replace('|76|77)', '|76|77|79)')
    TESTS['tests/' + fn] = t

# v268 课程鉴权：12 门清单 + 文案
t = TESTS['tests/verify_v268_course_auth.cjs'] if 'tests/verify_v268_course_auth.cjs' in TESTS else rd('tests/verify_v268_course_auth.cjs')
t = rep(t, "  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'course_internet_pm_deep.v1.js', units: 64 }\n",
        "  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'course_internet_pm_deep.v1.js', units: 64 },\n"
        "  { page: 'course_mega_pm_deep.html', slug: 'mega_pm', js: 'course_mega_pm_deep.v1.js', units: 64 }\n", 'v268_list', errs)
t = t.replace('11 门', '12 门')
t = t.replace('11 页', '12 页')
TESTS['tests/verify_v268_course_auth.cjs'] = t

# v269 结果页转化：12 门清单 + 映射 + 文案
t = TESTS['tests/verify_v269_result_conversion.cjs']
t = rep(t, "  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'js/course_internet_pm_deep.v1.js', mods: 8 }\n",
        "  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'js/course_internet_pm_deep.v1.js', mods: 8 },\n"
        "  { page: 'course_mega_pm_deep.html', slug: 'mega_pm', js: 'js/course_mega_pm_deep.v1.js', mods: 8 }\n", 'v269_list', errs)
t = rep(t, "['pm', 'mfg'], ['pm', 'internet'], ['mkt', 'general']",
        "['pm', 'mfg'], ['pm', 'internet'], ['pm', 'mega'], ['mkt', 'general']", 'v269_maploop', errs)
if "'pm/mega': 'course_mega_pm_deep.html'," not in t:
    t = t.replace("'pm/internet': 'course_internet_pm_deep.html',",
                  "'pm/internet': 'course_internet_pm_deep.html', 'pm/mega': 'course_mega_pm_deep.html',", 1)
t = t.replace('11 门课', '12 门课')
t = t.replace('|76|77)', '|76|77|79)')
TESTS['tests/verify_v269_result_conversion.cjs'] = t

# v274 / v275 / v277：课程页清单 + 文案、版本指针
for fn in ['verify_v274_login_persist.cjs', 'verify_v275_session_long.cjs']:
    t = rd('tests/' + fn)
    t = rep(t, "  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html'];",
            "  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html', 'course_mega_pm_deep.html'];", fn + '_list', errs)
    TESTS['tests/' + fn] = t

t = rd('tests/verify_v277_mobile_perf.cjs')
t = rep(t, "  'course_internet_pm_deep.html', 'course_mfg_pm_deep.html', 'course_mkt_deep.html',",
        "  'course_internet_pm_deep.html', 'course_mfg_pm_deep.html', 'course_mega_pm_deep.html', 'course_mkt_deep.html',", 'v277_list', errs)
t = rep(t, "  ck('A1 首页课程数文案 8→11（4 处）且 8 维保留',\n    !/8 门/.test(idx) && (idx.match(/11 门/g) || []).length >= 4 && /8 维/.test(idx),\n    '11 门=' + (idx.match(/11 门/g) || []).length + ' 8 门=' + (idx.match(/8 门/g) || []).length);",
        "  ck('A1 首页课程数文案 8→12（4 处）且 8 维保留',\n    !/8 门/.test(idx) && (idx.match(/12 门/g) || []).length >= 4 && /8 维/.test(idx),\n    '12 门=' + (idx.match(/12 门/g) || []).length + ' 8 门=' + (idx.match(/8 门/g) || []).length);", 'v277_a1', errs)
t = rep(t, "/cdn\\.jsdelivr\\.net\\/gh\\/chenshungang1986\\/aidax@main\\/js\\/app\\.v201\\.js\\?v=277/.test(app)\n    && (app.match(/\\.\\/js\\/app\\.v201\\.js\\?v=277/g) || []).length === 2",
        "/cdn\\.jsdelivr\\.net\\/gh\\/chenshungang1986\\/aidax@main\\/js\\/app\\.v202\\.js\\?v=279/.test(app)\n    && (app.match(/\\.\\/js\\/app\\.v202\\.js\\?v=279/g) || []).length === 2", 'v277_a3', errs)
t = t.replace("'同域兜底=' + (app.match(/\\.\\/js\\/app\\.v201\\.js\\?v=277/g) || []).length",
              "'同域兜底=' + (app.match(/\\.\\/js\\/app\\.v202\\.js\\?v=279/g) || []).length")
t = t.replace("ck('A4 11 个课程页切 course_auth.v277/v278'", "ck('A4 12 个课程页切 course_auth.v277/v278'")
t = t.replace("/11 门岗位实战课/.test(m.txt) && !/8 门岗位实战课/.test(m.txt)",
              "/12 门岗位实战课/.test(m.txt) && !/8 门岗位实战课/.test(m.txt)")
t = t.replace("ck('B1 首页手机：11 门文案", "ck('B1 首页手机：12 门文案")
TESTS['tests/verify_v277_mobile_perf.cjs'] = t

t = rd('tests/verify_v278_progress_memory.cjs')
t = rep(t, "  ck('A2 11 个课程页切 course_auth.v278.js?v=278', pagesOk && COURSES.length === 11, bad.join(','));",
        "  ck('A2 12 个课程页切 course_auth.v278.js?v=278', pagesOk && COURSES.length === 12, bad.join(','));", 'v278_a2', errs)
TESTS['tests/verify_v278_progress_memory.cjs'] = t

# v266 入口场景：能源基建与公共从筹备中转为可选，筹备中改为医疗与生命科学
t = TESTS['tests/verify_v266_entry_scene.cjs']
t = rep(t, "    ck('D2 金融 / 汽车 / 零售 / 制造 / 互联网可选，其余 2 个置灰筹备中', JSON.stringify(pmScene.enabled) === JSON.stringify(['finance', 'auto', 'mfg', 'internet', 'retail']) && pmScene.disabled.length === 2, JSON.stringify({ enabled: pmScene.enabled, disabled: pmScene.disabled }));",
        "    ck('D2 金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共可选，其余 1 个置灰筹备中', JSON.stringify(pmScene.enabled) === JSON.stringify(['finance', 'auto', 'mfg', 'internet', 'retail', 'mega']) && pmScene.disabled.length === 1, JSON.stringify({ enabled: pmScene.enabled, disabled: pmScene.disabled }));", 'v266_d2', errs)
t = rep(t, 'const off = document.querySelector(\'[data-action="entryInd"].off[data-id="mega"]\');',
        'const off = document.querySelector(\'[data-action="entryInd"].off[data-id="healthcare"]\');', 'v266_d4', errs)
t = rep(t, "      for (const ind of ['mfg', 'internet']) {",
        "      for (const ind of ['mfg', 'internet', 'mega']) {", 'v266_d5b_inds', errs)
t = rep(t, "    ck('D5b 选制造/互联网后分别进入两门新深版课', (pmDeep.mfg.opened[0] || '').indexOf('course_mfg_pm_deep.html') === 0 && (pmDeep.internet.opened[0] || '').indexOf('course_internet_pm_deep.html') === 0, JSON.stringify(pmDeep));",
        "    ck('D5b 选制造/互联网/能源基建与公共后分别进入三门深版课', (pmDeep.mfg.opened[0] || '').indexOf('course_mfg_pm_deep.html') === 0 && (pmDeep.internet.opened[0] || '').indexOf('course_internet_pm_deep.html') === 0 && (pmDeep.mega.opened[0] || '').indexOf('course_mega_pm_deep.html') === 0, JSON.stringify(pmDeep));", 'v266_d5b', errs)
TESTS['tests/verify_v266_entry_scene.cjs'] = t

TARGETS = dict({
    'js/app.v202.js': s,
    'course_mega_pm_deep.html': mega_html,
    'app.html': app_html,
    'index.html': index_html,
    'scripts/apply_course_auth_v268.cjs': seed_js,
}, **TESTS)

if errs:
    print('FAIL ' + '; '.join(errs)); sys.exit(1)

if CHECK:
    bad = []
    for rel, want in TARGETS.items():
        cur = rd(rel) if os.path.exists(os.path.join(ROOT, rel)) else ''
        if cur != want:
            bad.append(rel)
            import difflib
            print('--- DIFF', rel, '---')
            for line in list(difflib.unified_diff(cur.splitlines(), want.splitlines(), lineterm=''))[:20]:
                print(line)
    print('CHECK OK' if not bad else 'CHECK FAIL ' + ','.join(bad))
    sys.exit(0 if not bad else 1)

for rel, content in TARGETS.items():
    open(os.path.join(ROOT, rel), 'w', encoding='utf-8').write(content)
    print('WROTE', rel, len(content), 'B')
print('PATCH OK -> js/app.v202.js?v=279（第 12 门课 mega_pm）')
