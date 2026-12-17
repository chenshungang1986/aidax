#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""mkt_deep P0/P1 清零（v263 rollout，基于 v8）

- C2/C3/C4：题库与模块测验答案位置均衡 → 交给 tools/rebalance_quiz_options.cjs（补丁后另跑）
- C7：16 处 ppt.demo 等于交付物名/过短 → 改写成「示范动作」而非交付物名字
- C10：16 个陪练单元补显式 u.spar = {role, persona, mustAsk[≥3]}

用法：python3 tools/patch_mkt_p0_v263.py [--check]
然后：node tools/rebalance_quiz_options.cjs js/course_mkt_deep.v9.js --write --seed=20261216
"""
import os, json, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/course_mkt_deep.v8.js'
DST = 'js/course_mkt_deep.v9.js'
PAGE = 'course_mkt_deep.html'
HEADER = ('/* v263（2026-12-16 · ①收尾）：营销课 P0 清零 —— 单元/模块题库答案位置均衡、'
          '全选同字母不再通关；16 处讲义 demo 改为示范动作；16 个陪练补显式 spar 角色设定。 */\n\n')

DEMO = {
 'M2U2': '把同一题材按小红书/抖音/视频号/公众号各改写一版，逐条指出平台心智差异',
 'M2U6': '演示 30 秒口播的镜头与话术，并逐项核对 AI 标识与留痕位置',
 'M4U4': '现场把一段产品说明拆成三个事实块，标出每块可被抽取的关键词',
 'M4U5': '用一周模拟数据填写监测表，并给出下周三个动作的责任人',
 'M4U7': '现场写一页三维对比，并设计一个四周可验证的小实验',
 'M4U8': '逐条演示十条尽调清单的核验方法，标出三条一票否决项',
 'M5U2': '拿八个私域任务做分工演练，逐条说明 AI 接哪段、人接哪段',
 'M6U1': '用三个维度给同一批线索现场打分，并对照销售判断解释差异',
 'M6U6': '拿一份旧方案按错漏清单逐项核查，圈出三个数字错误',
 'M6U7': '把「贵 30%」现场拆成四项总成本，练一句不贬竞品的回应',
 'M6U8': '回放三轮陪练记录，逐轮指出一个可改行为与新说法',
 'M7U1': '拿一个真实度量需求现场选方法，并说明为何不用另两种',
 'M7U2': '用促销期销量反例演示相关性与因果的差别，列两处自查点',
 'M7U4': '复盘会上现场推翻一条归因，补上渠道改价的证据链',
 'M7U8': '把「预算翻倍」拆成两笔钱，逐笔演示论证与止损线',
}

SPAR = {
 'M0U7': ('CMO', '只批风险可控的预算申请，先问检查点和止损，不听趋势宣讲', [
   '这 20% 从哪个渠道挪，依据是什么？', '挪后两周内用什么检查点判断有效？',
   '如果 GEO 没起量，什么条件下止损、钱挪回哪里？', '这 200 字里哪句话是你敢签字负责的？']),
 'M0U8': ('业务负责人', '关心产能与责任，不接受岗位级一刀切结论', [
   '内容岗拆成哪几项任务，每项耗时多少？', 'AI 接管的任务出错谁复核，复核成本算进去了吗？',
   '裁两人后谁做策略与品牌口径，依据是什么？', '产能提升用什么指标验证，多久复盘？']),
 'M1U7': ('业务方负责人', '怀疑小样本，见到第二第三个证据源才松口', [
   '这个结论的样本量、时间窗和来源分别是什么？', '除问卷外还有哪两个独立证据源支持它？',
   '证据互相冲突时你信哪个，为什么？', '补证要多少钱和几天，值不值？']),
 'M1U8': ('品类总监', '先判降价性质，反对条件反射式跟价', [
   '竞品降价是清库存、获客还是长期调价，你怎么判？', '跟价对毛利影响多少，不跟对份额影响多少？',
   '72 小时内先动哪个内容动作，依据是什么？', '判断错了怎么撤回，损失谁担？']),
 'M2U7': ('品牌总监', '只认可定位的语言症状，不接受「再润色一下」', [
   '这五处 AI 味分别属于哪个症状，改前改后是什么？', '哪一句是用具体替换了抽象，而不是换同义词？',
   '哪处事实细节是你编的，标出来？', '改完谁拍板，验收标准是什么？']),
 'M2U8': ('法务合规评审', '逐条核依据，功效表述不超注册范围', [
   '这三处高危表述分别踩了哪条法规或平台规则？', '「七天美白」改成什么感受描述，依据写在哪？',
   '绝对化词删掉后，数据支撑还在吗？', '这批素材留痕给谁看，保存多久？']),
 'M3U7': ('复盘会主持人', '按四层归因追证据，不接受解释代替动作', [
   'ROI 掉 30%，流量/转化/成本/口径四层各贡献多少？', '每层验证动作谁做，什么时候出结果？',
   '哪一层是真问题，哪一层只是口径变化？', '下次复盘用什么指标确认改好了？']),
 'M3U8': ('老板', '要求条件式承诺，拒绝硬保证', [
   'ROI 翻倍的三个变量分别是什么，现实上限各多少？', '哪个变量不涨，这个目标就做不到？',
   '你要求的资源或权限是什么，不给会怎样？', '达不到时的止损线是什么？']),
 'M4U7': ('老板', '要判断依据和四周实验，不听趋势宣讲', [
   'GEO 和信息流在成本/周期/可验证性上各差多少？', '四周实验怎么设计，样本和指标是什么？',
   '实验失败钱怎么收，谁负责？', '为什么现在不是两个都投？']),
 'M4U8': ('采购尽调负责人', '只认审计证据，演示截图一律不算', [
   '「保上 AI 回答」用什么合同条款和监测记录证明？', '十条清单里哪三条一票否决，为什么？',
   '手法是白帽还是灰产，证据链怎么查？', '出事后退款和赔付条款怎么写？']),
 'M5U7': ('大客户采购', '先问参照，不接受无理由秒打折', [
   '你说贵，参照的是哪家、哪个配置、什么服务？', '如果不降价，你能给我什么非价格让步？',
   '价值重构后总价没变，凭什么值？', '这个条件你能签进合同吗？']),
 'M5U8': ('投诉客户', '先要止损和说法，不接受甩锅 AI', [
   '错误报价造成的差额你们什么时候退，谁签字？', '你说 AI 答错，那你们谁对答案负责？',
   '四步处置每一步多久给我回复？', '下次怎么保证不再发生，书面给我吗？']),
 'M6U7': ('大客户采购总监', '按总成本比价，不接受采购价单点比较', [
   '贵 30% 的口径是单价还是总成本，差异在哪四项？', '故障停机成本你们怎么算，有数据吗？',
   '不降价的话，服务或账期能让什么？', '如果你算错了，按什么口径复核？']),
 'M6U8': ('带教主管', '用陪练数据促改进，不排名不惩罚', [
   '三轮里哪两项行为最该改，证据是哪几句话？', '新说法具体是什么，下次怎么说？',
   '你打算练几次，怎么验证真的改了？', '这份数据谁能看，怎么保护隐私？']),
 'M7U7': ('管理层评审', '前两分钟定生死，追问到责任人和口径', [
   '三页里第一页的结论是什么，依据哪两个数？', 'ROI 口径变了没有，谁改的？',
   '下一步动作谁负责，什么时候完成？', '五个追问里你最怕哪个，为什么？']),
 'M7U8': ('CFO', '先问口径再谈倍数，分阶段带止损', [
   '翻倍的是哪一笔钱，基数怎么算？', '两笔钱各自的产出证据是什么，用自己的数据吗？',
   '多久出一次中期检查，达不到怎么砍？', '止损线写进预算文件了吗？']),
}


def main():
    src = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    prefix = 'const COURSE = '
    start = src.index(prefix) + len(prefix)
    end = src.index('\n', start)
    raw = src[start:end].rstrip()
    assert raw.endswith(';'), raw[-20:]
    course = json.loads(raw[:-1])
    units = [u for m in course['modules'] for u in m['units']]
    assert len(units) == 64

    done_demo, done_spar = [], []
    for u in units:
        uid = u.get('id')
        if uid in DEMO:
            assert isinstance(u.get('ppt'), dict), uid
            u['ppt']['demo'] = DEMO[uid]
            done_demo.append(uid)
        if uid in SPAR:
            assert u.get('step') == 'spar', uid
            role, persona, asks = SPAR[uid]
            assert len(asks) >= 3
            u['spar'] = {'role': role, 'persona': persona, 'mustAsk': asks}
            done_spar.append(uid)
    assert len(done_demo) == 15, done_demo  # M5U2 同时命中过短+等于交付物，lint 计 16 处
    assert len(done_spar) == 16, done_spar

    new_raw = json.dumps(course, ensure_ascii=False, separators=(',', ':')) + ';'
    out = src[:start] + new_raw + src[end:]
    if CHECK:
        print('CHECK OK demo', len(done_demo), 'spar', len(done_spar), 'bytes', len(out))
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(HEADER + out)
    p = os.path.join(ROOT, PAGE)
    html = open(p, encoding='utf-8').read()
    oldref = './js/course_mkt_deep.v8.js'
    assert html.count(oldref) >= 1
    open(p, 'w', encoding='utf-8').write(html.replace(oldref, './js/course_mkt_deep.v9.js'))
    print('WROTE', DST, len(out), '| demo', len(done_demo), 'spar', len(done_spar), '| page -> v9')


if __name__ == '__main__':
    main()
