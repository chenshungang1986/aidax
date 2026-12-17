#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""fde_internal_deep v264（①收尾）：P0/P1 清零的内容部分（基于 v253）。

本脚本只做内容修订（C7/C9/C10），题库均衡交给后续步骤：
  1) python3 tools/patch_fde_internal_content_v264.py      # 内容修订 → js/course_fde_internal_deep.v254.js
  2) node tools/rebalance_quiz_options.cjs js/course_fde_internal_deep.v254.js --write --seed=20261216
  3) python3 tools/patch_fde_internal_quiz_v264.py          # 模块测验换新题（去重 C6）+ 单元题库同步进 COURSE

修订内容：
- C7：10 处讲义 method/demo 过短或等于交付物名 → 改写成具体教研动作
- C9：5 个做单元 rubric 总信息量不足（<12 字）→ 补到可判定
- C10：15 个陪练单元补显式 u.spar = {role, persona, mustAsk[>=3]}
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/course_fde_internal_deep.v253.js'
DST = 'js/course_fde_internal_deep.v254.js'
HEADER = ('/* v264（2026-12-16 · ①收尾）：fde_internal P0/P1 清零 —— '
          '模块测验换新题并均衡答案位置、去重复题干；10 处讲义三栏补具体内容；'
          '5 处 rubric 补信息量；15 个陪练补显式 spar 角色设定。 */\n\n')

# C7：10 处（key = unit id，字段见 PPT_KEYS）
PPT_FIX = {
    ('M3U1', 'method'): '输入·约束·输出三件套拆解',
    ('M3U7', 'method'): '20 条评测集的建制与预期标注',
    ('M4U1', 'method'): '方案结构图四要素与失败兜底',
    ('M4U5', 'method'): '接入前的数据准入判断与更新机制',
    ('M5U3', 'method'): '交付前写死验收线的四口径',
    ('M6U3', 'demo'):   '逐类标注处理方式并落到责任人',
    ('M6U4', 'method'): '用边界清单与留痕回应合规追问',
    ('M6U5', 'method'): '输入·过程·输出三类护栏设计',
    ('M7U1', 'method'): '沉淀与复盘的取舍判断线',
    ('M7U7', 'demo'):   '12 周逐周落点与 Gate 标准',
}

# C9：5 个 rubric（总字数 <12）
RUBRIC_FIX = {
    'M4U3': ['四项要素齐全：环节、失败兜底、数据流向、人工确认点',
             '别人能直接照图搭建，出问题能照图定位到具体环节'],
    'M5U7': ['变更对范围与时间的影响写清楚', '有明确的批准人签字', '排期与回滚安排写清楚'],
    'M6U3': ['每条数据逐类标注可用、需脱敏或禁用', '处理方式与责任人具体到人'],
    'M6U7': ['每项自检都有通过与否的明确结论', '责任落到具体的人，出问题可追溯'],
    'M7U3': ['资产包五件套齐全：说明、评测、模板、维护人、更新记录',
             '每件内容写到新人能照着用，不用再问原作者'],
}

# C10：15 个陪练单元的显式 spar 角色设定
SPAR = {
 'M0U5': ('分管副总', '只关心投入产出和业务结果，对工具清单和趋势不感兴趣', [
   '你说的这个场景，现在一个月要花多少人天、错多少单？',
   '上线后能改善到什么数，什么时候能看到？',
   '为什么非得招 FDE，不能让 IT 或供应商做？',
   '如果三个月没效果，你怎么止损？']),
 'M1U4': ('一线主管', '觉得现状还能忍，不想多担责任，被追问会先说"挺好"', [
   '你说这是卡点，最近一次出问题是什么时候、谁受影响了？',
   '现在这一步具体怎么做、花多长时间？',
   '如果一直不改，一个月会多出多少返工？',
   '你说能改，那我这边要配合到什么程度？']),
 'M1U8': ('业务一号位', '只认数字和依据，质疑你为什么要占他的人和预算', [
   '这个命题不做会怎样，代价能量化吗？',
   '为什么选它不选另外两个，依据是什么？',
   '要我出人配合，你得给我什么承诺？',
   '多久能看到第一个结果，达不到怎么办？']),
 'M2U4': ('一线班组长', '怕麻烦、怕担责，用"先看效果"把球踢回来', [
   '你先给我看效果，做不出来我白配合怎么办？',
   '我要投入多少时间，会不会影响我手上的活？',
   '这个事最后算谁的成绩，出了错谁负责？',
   '如果只抽你半小时，你愿意从哪儿开始说？']),
 'M2U8': ('一线老员工', '担心被 AI 替代，对落地有抵触但愿意听具体安排', [
   '上线了是不是就不需要我们了？',
   'AI 接管哪部分，我以后具体干什么？',
   '我原来会的经验还用得上吗？',
   '如果 AI 判错了，我能不能改、怎么改？']),
 'M3U4': ('隔壁组同事', '严格按规格执行、遇到含糊就来问，不留情面', [
   '这一步的输入从哪来，格式是什么？',
   '遇到你说的"特殊情况"，按哪条规则处理？',
   '输出到什么程度算完成，谁来验收？',
   '这里两种理解都说得通，你写清楚按哪一种？']),
 'M3U8': ('业务验收方', '凭经验判断，认为你的规则太死板，要求一条条说清', [
   '这条为什么算不过，依据是哪条业务规则？',
   '同样的内容换个说法，算不算通过？',
   '边界情况按什么标准判，谁来拍板？',
   '规则写下来后，以后谁维护、多久复核？']),
 'M4U4': ('IT 数据负责人', '守合规底线，不肯为项目破例，但愿意给替代方案', [
   '数据不能出内网，你的方案怎么跑？',
   '接口一时给不了，你用什么替代、覆盖到哪？',
   '绕过系统手工导数据，出了问题谁负责？',
   '要开放接口，你得说清范围、频率和审计要求。']),
 'M4U8': ('业务骨干', '拿一个真实错例质疑整体效果，不轻信评测分数', [
   '这一个错例你怎么解释，是个例还是普遍问题？',
   '评测集里同类样本表现是多少，数据拿出来看？',
   '这个错例会不会再发生，怎么补进去？',
   '你说整体没问题，凭什么让我相信？']),
 'M5U4': ('业务方负责人', '表达模糊、对结果不满意但说不出具体指标', [
   '你说没达到效果，具体是哪一项、差多少？',
   '当初定的验收线是什么，现在对齐哪一条？',
   '你希望改成什么样，能不能用数字说？',
   '如果要调整，走什么流程、谁来批？']),
 'M5U8': ('业务方负责人', '在验收会上临时提需求，习惯说"顺手一起做了"', [
   '这个小功能很简单，为什么不能顺手做？',
   '不做的话，我们验收是不是就不通过？',
   '要走变更的话，要多久、影响什么？',
   '你先答应下来，回头再补流程不行吗？']),
 'M6U4': ('合规风控专员', '只认凭证和留痕，不接受口头保证', [
   '你怎么证明这些数据没有被拿去训练？',
   '用了哪些数据、没用什么，有清单吗？',
   '脱敏是谁做的、记录在哪？',
   '如果出了问题，能追溯到哪一步、谁负责？']),
 'M6U8': ('内审专员', '要可追溯的证据链，对"系统自动"的说法一律追问', [
   '这条结论是 AI 出的还是人确认的，日志在哪？',
   '确认的人是谁、什么时候确认的、依据是什么？',
   '如果是人改的，改前改后怎么留存？',
   '审计来抽检，你能当场拿出哪几份记录？']),
 'M7U4': ('接手部门负责人', '担心人走系统就瘫，要求新人能独立复现', [
   '你撤了以后，这个场景谁来维护、出问题找谁？',
   '新人只拿你的资产包，多久能跑起来？',
   '哪些东西只在你脑子里，没写下来？',
   '复现卡住时，有没有人能顶上？']),
 'M7U8': ('跨部门评审', '想复制成绩但怕照搬失败，追问前置条件', [
   '哪些能直接复用，哪些必须按新部门重做？',
   '下一个部门要投入多少人、多长时间？',
   '他们的数据条件和我们一样吗，差在哪？',
   '如果复制失败了，责任和止损怎么算？']),
}


def cut_course(s):
    key = 'const COURSE = '
    i = s.index(key) + len(key)
    obj, end = json.JSONDecoder().raw_decode(s[i:])
    return i, i + end, obj


def main():
    src = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    i, end, course = cut_course(src)
    units = [u for m in course['modules'] for u in m['units']]
    assert len(units) == 64

    # C7
    assert len(PPT_FIX) == 10
    for (uid, field), val in PPT_FIX.items():
        u = next(x for x in units if x['id'] == uid)
        assert isinstance(u.get('ppt'), dict) and field in u['ppt'], (uid, field)
        u['ppt'][field] = val

    # C9
    assert len(RUBRIC_FIX) == 5
    for uid, rub in RUBRIC_FIX.items():
        u = next(x for x in units if x['id'] == uid)
        assert u['step'] == 'todo', uid
        assert len(rub) >= 2 and len(''.join(rub)) >= 12
        u['rubric'] = rub

    # C10
    assert len(SPAR) == 15
    for uid, (role, persona, asks) in SPAR.items():
        u = next(x for x in units if x['id'] == uid)
        assert u['step'] == 'spar', uid
        assert len(asks) >= 3
        u['spar'] = {'role': role, 'persona': persona, 'mustAsk': asks}

    new_raw = json.dumps(course, ensure_ascii=False, separators=(',', ':'))
    out = HEADER + src[:i] + new_raw + src[end:]
    if CHECK:
        print('CHECK OK ppt', len(PPT_FIX), 'rubric', len(RUBRIC_FIX), 'spar', len(SPAR), 'bytes', len(out))
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(out)
    print('WROTE', DST, len(out))


if __name__ == '__main__':
    main()
