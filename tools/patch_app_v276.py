#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v276（B5）主线补丁：app.v200.js -> app.v201.js（幂等，支持 --check）

制造×PM / 互联网×PM 两门深版课集成上线：
  - COURSES 增 mfg_pm_deep / internet_pm_deep 各 8 张模块卡（标题与课程 JS 的 COURSE.modules 逐字一致）；
  - COURSE_BRAND 增两门品牌名；isDeepCourse 产品经理线加 mfg / internet；
  - courseListFor 增 pm×mfg / pm×internet 深版课分支；deepCourseUrlOf 增两门课页面映射；
  - S.openCourse 增 mfg / internet 两个深版课通道（?m=Mx + weak + admin）；
  - 入口 ENTRY_COURSES.pm 的 pmIndustries 放开 mfg / internet，note 与 pickScene 文案更新；
  - 文案「9 门」→「11 门」（入口、结果页升级路径）。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'app.v200.js')
DST = os.path.join(ROOT, 'js', 'app.v201.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

MFG_CARDS = """  // v276（B5）：制造 × 产品经理：课程实体 = 64 单元深版课（course_mfg_pm_deep.html）的 8 个模块。
  mfg_pm_deep: [
    {id:'mfg_pm_m0', title:'M0 导论：AI 产品经理在制造现场的位置', desc:'四本账、质检上线到停用、预测性维护变日报、工具数据栈与质检成本、向厂长要预算', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'mfg_pm_m1', title:'M1 行业洞察：智能制造到底在哪些环节赚钱', desc:'离散与流程两张地图、三条曲线、黑灯产线账单、预算拦截点、机会地图、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m2', title:'M2 需求与用户研究：车间里的人怎么想', desc:'三类用户、不打扰的访谈、4 小时跟班、质检员拒用五因、200 条抱怨聚类、工艺专家质疑', type:'video', dur:'8 单元', dims:['prompt','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能验收的需求', desc:'三张单、指标口径、视觉质检 PRD 评审、AI 排产、写质检 PRD、评审意见回填 v2、三方九问', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m4', title:'M4 数据与上市决策：工业数据怎么用才敢用', desc:'工业数据四坑、数据不出厂、良率归因、质检模型三个月、监控看板、人机对照、质量总监汇报', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m5', title:'M5 研发协同与交付：和 OT、IT、算法一起把东西搬上产线', desc:'工厂铁三角、PoC 到量产五段节奏、PoC 验收复盘、4 小时停机窗口、验收单、三档回滚', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m6', title:'M6 合规、安全与 AI 红线：工厂里什么不能碰', desc:'制造数据四道红线、功能安全与签字权限、配方外泄复盘、摄像头与员工三问、数据分级、责任链', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m7', title:'M7 综合实战：从 0 到 1 交付一条 AI 产线', desc:'四阶段三道门、立项书五段、质检线 90 天全记录、没人用怎么救、投委会答辩、半年复盘', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['mfg_pm_m3','mfg_pm_m5']}
  ],
  // v276（B5）：互联网 × 产品经理：课程实体 = 64 单元深版课（course_internet_pm_deep.html）的 8 个模块。
  internet_pm_deep: [
    {id:'internet_pm_m0', title:'M0 导论：AI 产品经理在互联网的位置', desc:'平台里的三个位置、AI 四本账、推荐改版起落、增长实验变报表、工具数据栈、向 CEO 要实验平台', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'internet_pm_m1', title:'M1 行业洞察：平台的钱从哪来，AI 改哪一段', desc:'四种商业模式切入位、双边冷启动、AI 改版账单、AI 搜索改指标、机会地图、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['internet_pm_m0']},
    {id:'internet_pm_m2', title:'M2 需求与用户研究：从行为数据里读出真需求', desc:'三把尺、三种偏差、1 万评论到 5 条真需求、次留下滑归因链、RICE/KANO、增长负责人评审', type:'video', dur:'8 单元', dims:['data','content'], requires:['internet_pm_m0']},
    {id:'internet_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能评审、能回滚的需求', desc:'PRD 三件套、指标口径、推荐改版评审、AI 客服人机协同、写 AI 摘要 PRD、86 条反馈回填 v2', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['internet_pm_m0']},
    {id:'internet_pm_m4', title:'M4 数据分析与增长：让实验说话，让指标不打架', desc:'A/B 四件套、辛普森悖论与分群、显著提升复盘、次留/时长/多样性拉扯、六格看板、流失归因', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['internet_pm_m0']},
    {id:'internet_pm_m5', title:'M5 研发协同与运营：把功能送上线、送进用户手里', desc:'协作链五角色、灰度/A/B/四道门/三层回滚、大版本 24 小时、模型更新误杀复盘、上线检查单', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['internet_pm_m0']},
    {id:'internet_pm_m6', title:'M6 数据安全、合规与 AI 红线：平台不能碰什么', desc:'个人信息与内容合规四条高压线、算法推荐三可、生成内容越界复盘、训练数据三道关、审核四层', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['internet_pm_m0']},
    {id:'internet_pm_m7', title:'M7 综合实战：从 0 到 1 做一个 AI 功能', desc:'星澜 App「AI 摘要」贯穿：立项→PRD→灰度→上线→复盘，含指标口径、回滚与合规全案', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['internet_pm_m3','internet_pm_m5']}
  ],
"""

OPEN_MFG = """  // v276（B5）制造 × 产品经理：进入深版 64 单元课程（course_mfg_pm_deep.html），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1。
  // ⚠️ 与 COURSES.mfg_pm_deep 的模块卡 id（mfg_pm_m0..m7）是原子改动。
  if (S.industry === 'mfg' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /mfg_pm_m(\\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/mfg_pm_m(\\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_mfg_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // v276（B5）互联网 × 产品经理：进入深版 64 单元课程（course_internet_pm_deep.html），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1。
  // ⚠️ 与 COURSES.internet_pm_deep 的模块卡 id（internet_pm_m0..m7）是原子改动。
  if (S.industry === 'internet' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /internet_pm_m(\\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/internet_pm_m(\\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_internet_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
"""

reps = [
    # 1) COURSES 新增两门课的 8 张模块卡
    ("  newbie_graduate: [\n", MFG_CARDS + "  newbie_graduate: [\n"),
    # 2) 品牌名
    ("    cpg_pm:'AI 产品实战 · 快消进阶', newbie_graduate:'AI 通识实战', fde:'FDE 实战'\n",
     "    cpg_pm:'AI 产品实战 · 快消进阶', newbie_graduate:'AI 通识实战', fde:'FDE 实战',\n"
     "    mfg_pm_deep:'AI 产品实战 · 制造进阶', internet_pm_deep:'AI 产品实战 · 互联网进阶'\n"),
    # 3) isDeepCourse
    ("  if (roleId === 'pm') return ['finance', 'auto', 'retail'].indexOf(industryId) >= 0;",
     "  if (roleId === 'pm') return ['finance', 'auto', 'retail', 'mfg', 'internet'].indexOf(industryId) >= 0;"),
    # 4) courseListFor 分支
    ("  if (industryId === 'retail' && roleId === 'pm') return (COURSES.retail_pm || []).slice();\n",
     "  if (industryId === 'retail' && roleId === 'pm') return (COURSES.retail_pm || []).slice();\n"
     "  // v276（B5）制造 × 产品经理：课程实体 = 64 单元深版课（course_mfg_pm_deep.html）的 8 个模块。\n"
     "  if (industryId === 'mfg' && roleId === 'pm') return (COURSES.mfg_pm_deep || []).slice();\n"
     "  // v276（B5）互联网 × 产品经理：课程实体 = 64 单元深版课（course_internet_pm_deep.html）的 8 个模块。\n"
     "  if (industryId === 'internet' && roleId === 'pm') return (COURSES.internet_pm_deep || []).slice();\n"),
    # 5) 入口 ENTRY_COURSES
    ("note:'金融 / 汽车 / 零售 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail']}",
     "note:'金融 / 汽车 / 零售 / 制造 / 互联网 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail','mfg','internet']}"),
    # 6) 文案
    ("先看 9 门实战课，选课后按行业与岗位适配", "先看 11 门实战课，选课后按行业与岗位适配"),
    ("本课按行业分为不同深版课：金融 / 汽车 / 零售 已上线，其余行业筹备中。",
     "本课按行业分为不同深版课：金融 / 汽车 / 零售 / 制造 / 互联网 已上线，其余行业筹备中。"),
    ("全量 9 门课", "全量 11 门课"),
    ("覆盖全部 9 门课", "覆盖全部 11 门课"),
    # 6b) 入口课程索引匹配 PM 新课 id 前缀 + 筹备中提示文案
    ("else if (k === 'pm' && ['finance','auto','retail'].indexOf(S.industry) >= 0) pat = /^(fin|auto|retail)_pm_m/;",
     "else if (k === 'pm' && ['finance','auto','retail','mfg','internet'].indexOf(S.industry) >= 0) pat = /^(fin|auto|retail|mfg|internet)_pm_m/;"),
    ("showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售');",
     "showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售 / 制造 / 互联网');"),
    # 7) deepCourseUrlOf
    ("    if (ind === 'auto') return 'course_auto_ai_pm_deep.html';\n",
     "    if (ind === 'mfg') return 'course_mfg_pm_deep.html';\n"
     "    if (ind === 'internet') return 'course_internet_pm_deep.html';\n"
     "    if (ind === 'auto') return 'course_auto_ai_pm_deep.html';\n"),
    # 8) S.openCourse 通道
    ("  // v201 FDE 通道：进入深版 64 单元课程（course_fde_deep.html），\n", OPEN_MFG + "  // v201 FDE 通道：进入深版 64 单元课程（course_fde_deep.html），\n"),
]

errs = []
for a, b in reps:
    if a in s:
        s = s.replace(a, b, 1)
    elif b not in s:
        errs.append('片段未找到: ' + a[:50].replace('\n', '\\n'))

# 自检
for must in ["mfg_pm_deep: [", "internet_pm_deep: [", "'mfg', 'internet'].indexOf(industryId)",
             "if (industryId === 'mfg' && roleId === 'pm')", "if (industryId === 'internet' && roleId === 'pm')",
             "pmIndustries:['finance','auto','retail','mfg','internet']",
             "if (ind === 'mfg') return 'course_mfg_pm_deep.html'",
             "if (S.industry === 'mfg' && S.role === 'pm')", "if (S.industry === 'internet' && S.role === 'pm')",
             "/^(fin|auto|retail|mfg|internet)_pm_m/", '可先选金融 / 汽车 / 零售 / 制造 / 互联网',
             '先看 11 门实战课', '全量 11 门课']:
    if must not in s:
        errs.append('自检缺失: ' + must)

if CHECK:
    if errs:
        print('CHECK FAIL ' + '; '.join(errs)); sys.exit(1)
    cur = open(DST, encoding='utf-8').read() if os.path.exists(DST) else ''
    print('CHECK OK' if cur == s else 'CHECK FAIL 目标文件与补丁结果不一致')
    sys.exit(0 if cur == s else 1)
if errs:
    print('FAIL ' + '; '.join(errs)); sys.exit(1)
open(DST, 'w', encoding='utf-8').write(s)
print('PATCH OK -> js/app.v201.js', len(s), 'B')
