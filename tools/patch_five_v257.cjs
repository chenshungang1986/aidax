#!/usr/bin/env node
/* v257 · 剩余 5 门深版课整改（B0 引擎 + B2 脏项 + B3 内容）本地补丁
 * 范围：newbie_deep / retail_pm / auto_ai_pm / fde_deep / dev_deep
 * 产出：各课新版本 js（旧版保留可回滚），并同步页面引用。
 * 说明：题库答案均衡由 tools/rebalance_quiz_options.cjs 在补丁后再跑（见 run_v257.sh）。
 * 用法：node tools/patch_five_v257.cjs
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');

const JOBS = [
  {
    key: 'newbie_deep', group: 'A',
    src: 'js/course_newbie_deep.v192.js', dst: 'js/course_newbie_deep.v193.js',
    page: 'course_newbie_deep.html',
    header: '/* v193（2026-12-15 · v257 整改）：引擎六项（演示不降级/预算重试/陪练硬门槛/延迟结算/回看/再练确认/reuse 句式/指引文案）；题库去凑字尾巴；演示提示词未填格附素材原文。 */\n\n'
  },
  {
    key: 'retail_pm', group: 'A',
    src: 'js/course_retail_pm_deep.v190.js', dst: 'js/course_retail_pm_deep.v191.js',
    page: 'course_retail_pm_deep.html',
    header: '/* v191（2026-12-15 · v257 整改）：引擎六项；题库去凑字尾巴/重复题干按单元场景差异化/修重复选项。 */\n\n'
  },
  {
    key: 'auto_ai_pm', group: 'A',
    src: 'js/course_auto_ai_pm_deep.v192.js', dst: 'js/course_auto_ai_pm_deep.v193.js',
    page: 'course_auto_ai_pm_deep.html',
    header: '/* v193（2026-12-15 · v257 整改）：引擎六项；7 处超长选项压到 30 字内；题库均衡。 */\n\n'
  },
  {
    key: 'fde_deep', group: 'B',
    src: 'js/course_fde_deep.v26.js', dst: 'js/course_fde_deep.v27.js',
    page: 'course_fde_deep.html',
    header: '/* v27（2026-12-15 · v257 整改）：引擎六项；讲义三栏 18 处重写；重复题干按单元场景差异化。 */\n\n'
  },
  {
    key: 'dev_deep', group: 'B',
    src: 'js/course_dev_deep.v7.js', dst: 'js/course_dev_deep.v8.js',
    page: 'course_dev_deep.html',
    header: '/* v8（2026-12-15 · v257 整改）：引擎六项；讲义 demo 52 单元重写；M6U8 rubric 补要件；7 个陪练补显式 spar；重复题干差异化。 */\n\n'
  }
];

/* ---------------- 通用代码补丁（5 门同构，断言唯一命中） ---------------- */
const P = {
  timeout: ["const ctl=new AbortController(); const tm=setTimeout(()=>ctl.abort(),45000);",
            "const ctl=new AbortController(); const tm=setTimeout(()=>ctl.abort(),90000);"],
  llm: [
`  try{
    const j=await once(body.max_tokens);
    const c0=_chatTextOf(j);
    /* deepseek-flash 属推理模型：reasoning_tokens 会先吃掉预算，max_tokens 偏小时正文被截成半句
       （finish_reason=length）。这里按倍数补一次预算，避免把「…那我问一句：」这种残句直接吐给学员。 */
    if(_chatByLength(j) && body.max_tokens<1200){
      const b2=Math.min(1200,Math.max(body.max_tokens*3,600));
      try{
        const j2=await once(b2);
        const c2=_chatTextOf(j2);
        if(c2 && (!_chatByLength(j2) || c2.length>=(c0||'').length)) return String(c2).trim();
      }catch(e){}
    }
    if(!c0) throw new Error('模型返回空回复');
    return String(c0).trim();
  } finally { clearTimeout(tm); }`,
`  try{
    const j=await once(body.max_tokens);
    const c0=_chatTextOf(j);
    /* v257：deepseek-flash 属推理模型，reasoning_tokens 会先吃预算：预算偏小常出现 finish_reason=length
       且正文为空/半句。代理侧已默认 reasoning_effort="none"，这里再兜一层：被截断/空正文时把预算提到 2400 重试一次。 */
    if(c0 && !_chatByLength(j)) return String(c0).trim();
    if(body.max_tokens<3000){
      const b2=Math.min(3200,Math.max(body.max_tokens*2,2400));
      try{
        const j2=await once(b2);
        const c2=_chatTextOf(j2);
        if(c2 && c2.length>=(c0||'').length) return String(c2).trim();
      }catch(e){ if(!c0) throw e; }
    }
    if(!c0) throw new Error('模型返回空回复（请重试）');
    return String(c0).trim();
  } finally { clearTimeout(tm); }`],
  earlyRan: [`  setAct(uid,'ran',1);
  const ds=document.getElementById('demo-submit'); if(ds) ds.style.display='';`,
`  const ds=document.getElementById('demo-submit'); if(ds) ds.style.display='';`],
  fillTxt: ["      fillOut(txt);\n      if(!sh){", "      setAct(uid,'ran',1);\n      fillOut(txt);\n      if(!sh){"],
  catchBlock: [`    }catch(e){
      out.innerHTML='<div class="wb"><div class="me">'+esc(first)+'</div><div class="ai" style="color:#ffb4b4">模型调用失败：'+esc(e.message)+'</div></div>';
    }`,
`    }catch(e){
      out.innerHTML='<div class="wb"><div class="me">'+esc(first)+'</div><div class="ai" style="color:#ffb4b4">模型调用失败：'+esc(e.message)+'</div>'
        +'<div class="hl-line">本次没有拿到模型结果，也没有用规则骨架顶替。可再点一次「▶ 跑一遍」重试，或把已复制的提示词贴到 WorkBuddy 跑完把结果贴进终稿框。</div></div>';
      return;
    }`],
  opt: ["      ],{temperature:0.5});", "      ],{temperature:0.5,max_tokens:1800});"],
  reuse: ["    const reuse    = P[4].filled && /以后|下次|复用|固定句式|句式|模板|沉淀|通用|照这个|每次都/.test(P[4].text);",
          "    const reuse    = P[4].filled && /以后|下次|复用|固定句式|句式|模板|沉淀|通用|照这个|每次都|请按|请帮|帮我|你是一名|给我/.test(P[4].text);"],
  sparBlock: [`    if(best<2) advice.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');
    if(!bd) advice.push('说清哪部分结论你不下、留给谁判断');`,
`    if(best<2) block.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');
    if(!bd) block.push('说清哪部分结论你不下、留给谁判断（划出责任边界）');`],
  sparSys: [`function sparSystem(u){
  const m=u.spar||{};`, `function sparSystem(u){
  const m=sparOf(u);`],
  sparPass: [`  if(r.ok){
    setAct(prog.cur,'passed',1);
    addBubble('sys','\\u2705 陪练通过：'+flow.tries+' 轮、'+flow.best+' 次给出依据'+(flow.boundary?'、已划清责任边界':'')+'。');
    finishUnit(prog.cur);
  } else if(flow.tries>=3){`,
`  if(r.ok){
    const _passUid=prog.cur;
    setAct(_passUid,'passed',1);
    addBubble('sys','\\u2705 陪练通过：'+flow.tries+' 轮、'+flow.best+' 次给出依据'+(flow.boundary?'、已划清责任边界':'')+'。');
    if(typeof showToast==='function') showToast('陪练通过，稍后进入结算…');
    setTimeout(function(){ if(prog.cur===_passUid && !(prog.units[_passUid]&&prog.units[_passUid].done)) finishUnit(_passUid); }, 1800);
  } else if(flow.tries>=3){`],
  settle: [`      +((u.step==='todo'||u.step==='spar')?'<span class="lnk" onclick="openScore(\\''+uid+'\\')">请 AI 评审官给这份产出打分 ›</span>　':'')
      +'<span class="lnk" onclick="replayUnit(\\''+uid+'\\')">再练一遍本单元 ›</span></div>';`,
`      +((u.step==='todo'||u.step==='spar')?'<span class="lnk" onclick="openScore(\\''+uid+'\\')">生成评审指令（去 WorkBuddy 跑，回来填分）›</span>　':'')
      +'<span class="lnk" onclick="reviewUnit(\\''+uid+'\\')">回看视频 / 讲义 ›</span>　'
      +'<span class="lnk" onclick="confirmReplay(\\''+uid+'\\')">再练一遍本单元 ›</span></div>';`],
  replay: [`function replayUnit(uid){ const st=prog.units[uid]||{}; prog.units[uid]=Object.assign({},st,{watched:false,taskDone:false,delivSeen:false,done:false,acts:{},score:0,detail:[]}); saveProg(); refreshProg(); renderSidebar(); openUnit(uid); }`,
`function reviewUnit(uid){ openUnit(uid); if(CHECK){ CHECK.idx=0; renderCheckpoint(); } }
function confirmReplay(uid){
  if(typeof confirm==='function' && !confirm('再练一遍会清空本单元的通关记录与得分，从看视频重新开始。确定吗？')) return;
  replayUnit(uid);
}
function replayUnit(uid){ const st=prog.units[uid]||{}; prog.units[uid]=Object.assign({},st,{watched:false,taskDone:false,delivSeen:false,done:false,acts:{},score:0,detail:[]}); if(prog.pos) prog.pos[uid]=0; if(prog.posAt) prog.posAt[uid]=Date.now(); saveProg(); refreshProg(); renderSidebar(); openUnit(uid); }`],
  doneBtn: [`    +'<button class="btn ghost" onclick="openUnit(\\''+uid+'\\')">再练一遍本单元</button></div></div>';`,
`    +'<button class="btn ghost" onclick="reviewUnit(\\''+uid+'\\')">回看视频/讲义</button>'
    +'<button class="btn ghost" onclick="confirmReplay(\\''+uid+'\\')">再练一遍本单元</button></div></div>';`]
};

const GUIDE_A = [
  [`    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b> → ③ 本模块 8 单元全部通关后，在左侧栏点开 <b>📝 模块测验</b>。';`,
   `    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b> → ③ 在左侧栏点开 <b>📝 模块测验</b>（建议学完本模块 8 单元再测）。';`],
  [`    next='完成本单元活动、达到 60 分结算后，点底部<b>「下一单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元，全部通关后左侧栏会出现 <b>📝 模块测验</b>入口。';`,
   `    next='完成本单元活动、达到 60 分结算后，点底部<b>「继续下一个单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元。左侧栏的 <b>📝 模块测验</b>随时可点，建议学完 8 单元再测。';`]
];
const GUIDE_B = [
  [`    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b>。'+(QUIZ[m.id]?' → ③ 本模块全部通关后，在左侧栏点开 <b>📝 模块测验</b>。':'');`,
   `    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b>。'+(QUIZ[m.id]?' → ③ 在左侧栏点开 <b>📝 模块测验</b>（建议学完本模块 8 单元再测）。':'');`],
  [`    next='完成本单元活动、达到 60 分结算后，点底部<b>「下一单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元。'+(QUIZ[m.id]?'全部通关后左侧栏会出现 <b>📝 模块测验</b>入口。':'');`,
   `    next='完成本单元活动、达到 60 分结算后，点底部<b>「继续下一个单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元。'+(QUIZ[m.id]?'左侧栏的 <b>📝 模块测验</b>随时可点，建议学完 8 单元再测。':'');`]
];

/* ---------------- JSON 区段工具 ---------------- */
function findJsonEnd(src, start) {
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < src.length; k++) {
    const ch = src[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return k + 1; }
  }
  throw new Error('JSON 括号未闭合');
}
function cutJson(s, name) {
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*');
  const m = re.exec(s);
  if (!m) throw new Error('未找到 const ' + name);
  const start = m.index + m[0].length;
  if (s[start] !== '{') throw new Error(name + ' 不是对象');
  const end = findJsonEnd(s, start);
  return { start, end, json: JSON.parse(s.slice(start, end)) };
}
function putJson(s, name, obj) {
  const c = cutJson(s, name);
  return s.slice(0, c.start) + JSON.stringify(obj) + s.slice(c.end);
}
function rep(name, s, oldStr, newStr) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) throw new Error('MISS ' + name + ' hits=' + n + ' :: ' + oldStr.slice(0, 60));
  return s.replace(oldStr, newStr);
}

/* ---------------- 内容数据（COURSE） ---------------- */
// fde: 18 处讲义三栏重写
const FDE_PPT = {
  M1U2: { case: '以客户法务每月人工比对 40 份供应商合同为例：先钉死三条可判定的验收口径，再备 20 条真实脱敏合同片段、搭技能、接数据、建评测集并写移交页。' },
  M1U3: { case: 'Skill 是把一套做法固化成可复用的能力：别人写好的可以直接装，自己的高频做法也能按「何时用、怎么做、交什么」写成三段骨架。' },
  M1U6: { case: 'WorkBuddy 的界面可以压成三个区：对话区给任务，工作区放文件与产物，记录区留每次运行的消耗与结果，三者都要在首个任务里用到。' },
  M2U1: { method: '五段规格：角色、输入、步骤、输出格式、失败处理缺一不可' },
  M2U3: { method: '上下文分三层：必须给、可以给、不给，按删掉后结论会不会变来取舍' },
  M4U3: { case: 'RAG 解决的是「模型不知道你公司的事」：把资料按语义切成片段存起来，检索命中后带原文出处再交给模型回答，而不是让它凭空编。' },
  M4U5: { method: '绿色放行：输出可自动执行，错了也能一键回退', demo: '黄色确认：写清人每天点几次、每次看原文还是依据才敢放行' },
  M4U7: { method: '评测集按正常、边界、负例、复杂四层分层抽样，先定 20 条再动手', case: '20 条是最小可用的量：少于 20 条误差太大，改一处可能只是运气；多于 20 条维护成本高，先把 20 条跑顺再扩。' },
  M4U8: { method: '先认下这一个错例，再用评测集把个案变成比例与改进计划' },
  M5U6: { case: '范围不会一次变大，它是一句一句变大的：顺手加个字段、能不能多个导出。每条都要先问属于哪条口径，再说清对工期与验收的影响。' },
  M6U1: { method: '双向蒸馏：向内变规则防再犯，向外变模板与评测集可复制' },
  M6U3: { method: 'Skill 四段结构：触发条件、步骤、产物、依赖' },
  M6U5: { method: '三态溯源：模型原始输出、人工修改版、最终定稿分别留痕', case: 'AI 参与的工作里，一份结果其实有三个版本：模型原始输出、人改过的版本、最终定稿；三态都留字段、时间戳和修改人，才能算出采纳率与返工点。' },
  M6U6: { case: '同类项目的成本曲线是前高后低：第一单最高，因为要摸索场景、建评测集、踩规则；第二单起复用资产，成本才降下来。' },
  M7U5: { case: '六项自检逐项打勾：口径是否已签字、评测通过率是否达标、护栏是否实测过、日志是否能答三问、回滚是否演练过、值守人是否到位；没过项写补法，全过才进上线评审。' }
};

// dev: 7 个陪练显式 spar
const DEV_SPAR = {
  M1U7: { role: '产品经理', persona: '只认场景与验收口径，追着问每个字段为什么收集、不填会怎样', mustAsk: ['这个字段为什么要收集？不填会怎样？', '用户、场景、输入、输出、算好这五问里，你还缺哪一问？', '这条需求的验收口径谁来签字、怎么测？'] },
  M2U7: { role: '刚入职的新人工程师', persona: '不懂业务背景，听完你的讲解就准备动手改代码，专挑没讲清的地方追问', mustAsk: ['这个模块负责什么、边界在哪？', '数据从哪进来、经过哪些关键函数？', '改这里会影响哪些上游和下游？'] },
  M3U7: { role: '资深代码 Reviewer', persona: '专挑事务、边界与异常处理的漏洞，不接受「能跑就行」', mustAsk: ['为什么这里不用事务？失败了怎么回滚？', '边界输入和异常路径你验证过哪几条？', '这段代码你自己逐行看懂了哪几处？'] },
  M4U7: { role: '安全专家', persona: '只认验证证据，不接受「看起来没有风险」这类口头结论', mustAsk: ['你怎么确认没有注入和越权风险？', '密钥与权限配置你实际检查了哪几项？', '你的审查结论里哪部分必须由人工复核？'] },
  M5U7: { role: '测试负责人 QA', persona: '追着要覆盖数据与失败用例，不接受「应该都测了」', mustAsk: ['你怎么证明边界和异常都覆盖了？', '覆盖率数字是多少、缺口在哪？', '哪条失败用例最可能漏到线上？'] },
  M6U7: { role: '技术负责人', persona: '关心改动影响面、回滚与交接，不接受只贴代码的 PR', mustAsk: ['这个改动会不会影响老客户？', 'PR 里的测试和文档能支撑别人接手吗？', '出问题怎么回滚、谁来确认？'] },
  M7U7: { role: '评审委员会（技术负责人 + 产品负责人 + 业务方）', persona: '三个角色轮番追问交付价值、风险与可维护性', mustAsk: ['这个结业项目解决了谁的什么问题？', '你怎么证明测试与审查都过了、风险可控？', '如果上线后出问题，责任边界与回滚方案是什么？'] }
};

// 重复题干差异化：BANK 侧按单元场景改写（QUIZ 模块题保留）
const FDE_STEMS = {
  M0U1: ['FDE 进场时发现合同签了却没人拆场景，最该先补哪一环？', '要判断一个 FDE 项目有没有真的跑起来，看哪一项最可靠？'],
  M1U1: ['客户要做一个要存数据、多人反复用的工具，FDE 选型该走哪条线？', '拿对话工具硬撑一个要长期运行的系统，交付后会怎样？'],
  M2U1: ['把提示词当工程规格写时，最容易被漏掉、却决定能否接程序的两段是什么？', '当输入材料缺了一段，提示词里该怎么约定模型的输出行为？'],
  M3U1: ['客户一开口就说「给我做个大屏」，FDE 应该把它当成什么？', '访谈问到第二层卡点时，FDE 最忌讳出现哪种反应？'],
  M4U1: ['方案阶段要画业务流程图、数据流图、Agent 图，正确顺序是什么？', '给业务方确认的业务流程图里，为什么不能写「模型」「接口」？'],
  M5U1: ['PEV 闭环里哪一段最常被跳过，却决定交付能不能算成立？', '一份验收口径要由谁来签字才算数？'],
  M6U1: ['判断一份项目总结是不是变成资产，最有效的标准是什么？', '把项目经验做「双向蒸馏」，指的是哪两个方向？'],
  M7U1: ['数据边界为什么不能只靠技术手段守住？', '判断一条 AI 使用制度是不是真的有约束力，看什么？']
};
const DEV_STEMS = Object.assign({}, FDE_STEMS, {
  M0U1: ['按人机分工红线，下面哪类工作可以放心让 AI 先出草稿？', '关于 AI Coding 的产出责任，哪句说法是对的？'],
  M1U1: ['只丢一句「做个用户反馈功能」给 AI，产出跑偏的根因是什么？', '需求卡里没写清的约束越多，AI 生成结果会怎样？'],
  M2U1: ['给 AI 喂代码上下文时，下面哪种做法是对的？', '把整个仓库不加筛选地塞给 AI，最可能发生什么？'],
  M3U1: ['第一次用 AI 生成一个复杂功能，从哪种粒度切入最稳？', '把任务拆成多大一块交给 AI，主要看什么？'],
  M4U1: ['用 AI 初审 AI 生成的代码，下面哪种定位是准确的？', '代码审查里哪类判断最不该交给 AI 单独下结论？'],
  M5U1: ['写单元测试时，下面哪类用例最适合先让 AI 生成？', 'AI 生成的测试用例为什么还需要人工补边界？'],
  M6U1: ['一份能被同事接手的交付物，不包括下面哪一项？', '为什么说「代码写完」还不算交付物？'],
  M7U1: ['定结业项目选题时，最先要保证的是什么？', '结业项目把范围选得过大，通常会怎样？'],
  _extra: { 'M0U6#1': '在「第一个 30 分钟」跑通任务后，提交前还必须做什么？', 'M5U8#1': '把 M5 的测试集交出去之前，必须先确认什么？' }
});
// retail 重复题干按单元场景差异化
const RETAIL_STEMS = {
  'M0U1#1': '新人把客户数据贴进外部工具前，守红线要做的标准三步是什么？',
  'M5U5#0': '营销自动化编排的三要素，除触发外还必须配齐哪两项？',
  'M1U4#2': '品牌总监追问洞察结论时，哪条放行标准能过关？',
  'M2U4#2': '用户研究负责人挑战样本时，什么标准说明研究站得住？',
  'M2U8#2': '技术负责人评估需求可行性，哪条放行标准不能少？',
  'M3U4#2': '研发负责人审 PRD 时，哪条标准决定它能放行？',
  'M3U8#2': '数据负责人盯指标口径，哪条写清了才能放行？',
  'M4U4#2': '增长负责人挑战诊断结论时，哪条让方案可以放行？',
  'M4U8#2': '数据负责人审看板口径，去重冲突怎么处理才算合格？',
  'M5U4#2': '运维负责人审上线方案，哪条放行标准最关键？',
  'M5U8#2': '运营总监审自动化编排，哪条止损标准必须写清？',
  'M6U4#2': '合规官审数据清单，哪条标准不过就不签字？',
  'M6U8#2': '法务审内容规范，哪条更新机制算过关？',
  'M7U4#2': '评审委员会审立项材料，哪条宣传边界能放行？',
  'M2U4#1': '用户研究负责人追问样本时，最担心漏掉哪类用户？',
  'M3U8#1': '数据负责人检查两组样本，首先要确认什么？',
  'M2U7#1': '需求优先级清单收敛时，一个迭代应该只留哪类条目？',
  'M4U3#1': '增长诊断后的行动清单，本迭代优先保留哪一类？',
  'M3U6#1': '用 AI 跑通推荐位配置方案时，AI 交出来的应该是什么？',
  'M4U6#1': '用 AI 辅助 AB 实验设计，AI 给出的是什么？',
  'M5U2#1': '用 AI 把需求改写成验收用例，AI 先出的是什么？',
  'M5U6#1': '用 AI 生成活动玩法与文案，AI 提供的是什么？',
  'M7U2#1': '用 AI 跑竞品与机会扫描，AI 先输出什么？',
  'M7U6#1': '用 AI 整合发布说明，它擅长先搭什么？',
  'M3U8#0': '数据负责人质疑指标口径时，他捍卫的核心是什么？',
  'M4U8#0': '数据负责人挑看板的口径问题，最在意什么一致？',
  'M5U3#1': '上线检查清单的灵魂是哪一项？',
  'M6U3#1': 'AI 数据使用合规清单的灵魂是什么？'
};
const AUTO_LONG = {
  'M1#3#0': '按 8 万×20% 配额，核交付周期与爬坡曲线',
  'M2#1#0': '写满五项触发条件，频次标需我补证',
  'M4#1#0': '它给 JOIN fact_dealer 补了 ON 关联键',
  'M4#1#2': '它把可退小定并入分母并用手机号去重',
  'M4#2#1': '按 ramp_stage 逐周取实际产能算周期',
  'M5#3#3': '给三档灰度、每档 72 小时观察与回滚条件',
  'M7#1#3': '车型节点、算力与 OTA、合规降级互咬，改一处要回写三处'
};

const TAIL_RE = /，?(?:先按这个推进|后续再校准|先这么做|再优化|后续再看|先跑起来看效果|先跑起来|边做边调整细节)$/;

function patchCourse(s, job) {
  const C = cutJson(s, 'COURSE');
  const course = C.json;
  const units = course.modules.flatMap(m => m.units);
  const byId = Object.fromEntries(units.map(u => [u.id, u]));

  if (job.key === 'fde_deep') {
    Object.entries(FDE_PPT).forEach(([id, patch]) => {
      const u = byId[id]; if (!u) throw new Error('fde unit missing ' + id);
      Object.assign(u.ppt, patch);
    });
  }
  if (job.key === 'dev_deep') {
    // C7：所有 demo 等于交付物名/过短的单元重写为「示范动作」
    let fixed = 0;
    units.forEach(u => {
      if (!u.ppt || typeof u.ppt !== 'object') return;
      const v = String(u.ppt.demo || '').trim();
      const dn = (u.deliverable && u.deliverable.name) ? String(u.deliverable.name).trim() : '';
      const bad = v.length < 6 || (dn && v === dn) || /…\s*$|\.\.\.\s*$/.test(v);
      if (!bad) return;
      const rub = (u.rubric && u.rubric[0]) ? u.rubric[0] : (dn ? '验收要点' : '交付要求');
      const taskTxt = String(u.task || '').trim().replace(/。$/, '');
      u.ppt.demo = '在 WorkBuddy 里真跑一遍：' + (taskTxt || ('产出《' + (dn || u.title) + '》')) + '；先对照「' + rub + '」自检，把 AI 草稿里缺依据的地方改掉再提交。';
      fixed++;
    });
    console.log('  [dev] ppt.demo 重写 ' + fixed + ' 个单元');
    // C9 M6U8 rubric 补要件
    const m6u8 = byId['M6U8'];
    if (!m6u8) throw new Error('dev M6U8 missing');
    const rb = ['代码可运行且通过自测', '测试覆盖主流程与边界', '文档写清运行与交接方式', 'PR 描述含改动点与回滚方案'];
    m6u8.rubric = rb;
    if (m6u8.deliverable) m6u8.deliverable.rubric = rb.slice();
    // C10 陪练显式 spar
    Object.entries(DEV_SPAR).forEach(([id, sp]) => {
      const u = byId[id]; if (!u) throw new Error('dev spar unit missing ' + id);
      u.spar = sp;
    });
  }
  s = s.slice(0, C.start) + JSON.stringify(course) + s.slice(C.end);

  // ---- 题库脏项（在 rebalance 前处理，按原始 key/index） ----
  if (job.key === 'newbie_deep' || job.key === 'retail_pm' || job.key === 'auto_ai_pm') {
    const Q = cutJson(s, 'QUIZ'), B = cutJson(s, 'QUIZ_BANK');
    const qz = Q.json, bk = B.json;
    const stripTails = (all) => {
      let n = 0;
      Object.values(all).forEach(arr => (arr || []).forEach(q => (q.opts || []).forEach((o, i) => {
        const t = String(o).replace(TAIL_RE, '').trim();
        if (t !== o) { q.opts[i] = t; n++; }
      })));
      return n;
    };
    let tailN = stripTails(qz) + stripTails(bk);
    if (job.key === 'retail_pm') {
      Object.entries(RETAIL_STEMS).forEach(([spec, stem]) => {
        const [uk, idx] = spec.split('#');
        if (!bk[uk] || !bk[uk][idx]) throw new Error('retail stem target missing ' + spec);
        bk[uk][idx].q = stem;
      });
      // QUIZ.M2[2] 同题重复选项 → 改成真错项（保持答案仍为「老板心情」）
      qz.M2[2].opts[2] = '会员权益与积分';
      qz.M2[2].opts[3] = '复购提醒与召回';
    }
    if (job.key === 'auto_ai_pm') {
      Object.entries(AUTO_LONG).forEach(([spec, txt]) => {
        const [mk, qi, oi] = spec.split('#');
        if (!qz[mk] || !qz[mk][+qi]) throw new Error('auto long target missing ' + spec);
        qz[mk][+qi].opts[+oi] = txt;
      });
    }
    s = s.slice(0, Q.start) + JSON.stringify(qz) + s.slice(Q.end);
    // 重新定位 QUIZ_BANK（前面替换可能改变长度）
    const B2 = cutJson(s, 'QUIZ_BANK');
    s = s.slice(0, B2.start) + JSON.stringify(bk) + s.slice(B2.end);
    console.log('  [' + job.key + '] 尾巴清理 ' + tailN + ' 处');
  }
  if (job.key === 'fde_deep' || job.key === 'dev_deep') {
    const B = cutJson(s, 'QUIZ_BANK');
    const bk = B.json;
    const map = job.key === 'fde_deep' ? FDE_STEMS : DEV_STEMS;
    Object.entries(map).forEach(([uk, arr]) => {
      if (uk === '_extra') return;
      if (!bk[uk]) throw new Error(job.key + ' stem bank missing ' + uk);
      arr.forEach((stem, i) => { if (!bk[uk][i]) throw new Error(job.key + ' stem idx missing ' + uk + '[' + i + ']'); bk[uk][i].q = stem; });
    });
    if (map._extra) {
      Object.entries(map._extra).forEach(([spec, stem]) => {
        const [uk, idx] = spec.split('#');
        if (!bk[uk] || !bk[uk][+idx]) throw new Error(job.key + ' extra stem missing ' + spec);
        bk[uk][+idx].q = stem;
      });
    }
    s = s.slice(0, B.start) + JSON.stringify(bk) + s.slice(B.end);
    console.log('  [' + job.key + '] 重复题干已差异化');
  }
  return s;
}

/* ---------------- 主循环 ---------------- */
let changed = [];
for (const job of JOBS) {
  const srcPath = path.join(ROOT, job.src), dstPath = path.join(ROOT, job.dst), pagePath = path.join(ROOT, job.page);
  let js = fs.readFileSync(srcPath, 'utf8');
  js = job.header + js;

  // B0 代码补丁
  js = rep(job.key + '/timeout', js, P.timeout[0], P.timeout[1]);
  js = rep(job.key + '/llm', js, P.llm[0], P.llm[1]);
  js = rep(job.key + '/earlyRan', js, P.earlyRan[0], P.earlyRan[1]);
  js = rep(job.key + '/fillTxt', js, P.fillTxt[0], P.fillTxt[1]);
  js = rep(job.key + '/catch', js, P.catchBlock[0], P.catchBlock[1]);
  js = rep(job.key + '/opt', js, P.opt[0], P.opt[1]);
  js = rep(job.key + '/reuse', js, P.reuse[0], P.reuse[1]);
  js = rep(job.key + '/sparBlock', js, P.sparBlock[0], P.sparBlock[1]);
  js = rep(job.key + '/sparSys', js, P.sparSys[0], P.sparSys[1]);
  js = rep(job.key + '/sparPass', js, P.sparPass[0], P.sparPass[1]);
  js = rep(job.key + '/settle', js, P.settle[0], P.settle[1]);
  js = rep(job.key + '/replay', js, P.replay[0], P.replay[1]);
  js = rep(job.key + '/doneBtn', js, P.doneBtn[0], P.doneBtn[1]);
  const guides = job.group === 'A' ? GUIDE_A : GUIDE_B;
  guides.forEach((g, i) => { js = rep(job.key + '/guide' + i, js, g[0], g[1]); });

  if (job.key === 'newbie_deep') {
    // B3：演示提示词在学员尚未填格时附素材原文，避免模型只收到编号
    const oldRow = `    rows.push(m.id+(parts.length?('｜'+parts.join('｜')):'')+(q?('｜原话：'+q):''));`;
    const newRow = `    if(!parts.length && !q){ rows.push(m.id+'｜素材原文【'+m.src+'】：'+String(m.text||'').slice(0,160)); needRaw=true; }
    else rows.push(m.id+(parts.length?('｜'+parts.join('｜')):'')+(q?('｜原话：'+q):''));`;
    js = rep('newbie/row', js, oldRow, newRow);
    js = rep('newbie/rows-init', js, `  const vals=shVals(u.id), rows=[];`, `  const vals=shVals(u.id), rows=[]; let needRaw=false;`);
    js = rep('newbie/ret', js,
      `  return '以下是「'+((COURSE.customization&&COURSE.customization.product)||'本店')+'」的 '+sh.mats.length
    +' 份素材，已按框架整理成结构化字段（不含昵称、手机号、订单号、收货城市）：\\n\\n'
    +rows.join('\\n')+'\\n\\n'+sh.gen;`,
      `  return '以下是「'+((COURSE.customization&&COURSE.customization.product)||'本店')+'」的 '+sh.mats.length
    +' 份素材'+(needRaw?'（你还没填的格子已附素材原文，可按框架照原文整理后再交给模型；不含昵称、手机号、订单号、收货城市）':'，已按框架整理成结构化字段（不含昵称、手机号、订单号、收货城市）')+'：\\n\\n'
    +rows.join('\\n')+'\\n\\n'+sh.gen;`);
  }

  // 数据补丁
  js += '\n';
  js = patchCourse(js, job);

  fs.writeFileSync(dstPath, js, 'utf8');

  // 页面引用
  let page = fs.readFileSync(pagePath, 'utf8');
  const from = './js/' + path.basename(job.src), to = './js/' + path.basename(job.dst);
  if (page.includes(from)) page = rep(job.key + '/page-ref', page, from, to);
  else if (!page.includes(to)) throw new Error('page-ref missing for ' + job.key);
  fs.writeFileSync(pagePath, page, 'utf8');

  changed.push({ key: job.key, src: job.src, dst: job.dst, bytes: js.length });
  console.log('OK ' + job.key + ' -> ' + job.dst + ' (' + js.length + ' chars)');
}
console.log(JSON.stringify(changed, null, 1));
