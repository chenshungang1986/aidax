#!/usr/bin/env node
/* v253 人资课程修复：基于 js/course_hr_deep.v2.js 生成 js/course_hr_deep.v3.js
   内容补丁（tools/data/hr_content_v253.json）：
     - 64 单元讲义三栏 ppt.method/case/demo（替换截断目标句 / 交付物名）
     - 16 个做单元专属模板（替换通用 4 行骨架）
     - 16 个做单元 rubric 从 acceptance 全量重建（修截断/错项）
     - 16 个练单元补 spar {role,persona,mustAsk}
     - 清理 QUIZ_BANK / QUIZ 解析尾部 ---
   代码补丁：
     - llmChat 预算不足重试（max_tokens -> 2400~3200）+ 超时 90s
     - runWb 失败不再落入规则骨架、不提前记 ran
     - 陪练判定：边界/2 轮依据成为硬门槛；sparSystem 用 sparOf；通过后延迟 1.8s 切结算
     - 演示记录「可复用句式」判定接受「请按/帮我/你是一名」等句式
     - 学习指引文案与模块测验实际入口一致；通关页可回看视频/讲义；再练一遍加确认
   用法：node tools/patch_hr_v253.cjs
*/
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'js/course_hr_deep.v2.js');
const OUT = path.join(ROOT, 'js/course_hr_deep.v3.js');
const DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'tools/data/hr_content_v253.json'), 'utf8'));
let s = fs.readFileSync(SRC, 'utf8');
const miss = [];
function rep(name, oldStr, newStr) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) { miss.push(`${name}: 命中 ${n} 次`); return; }
  s = s.replace(oldStr, newStr);
}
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
function cutJson(src, marker) {
  const i = src.indexOf(marker);
  if (i < 0) throw new Error('未找到 ' + marker);
  const start = src.indexOf('{', i + marker.length - 1);
  if (start < 0) throw new Error('未找到 { ' + marker);
  const end = findJsonEnd(src, start);
  return { start, end, json: src.slice(start, end) };
}
function rubricFromAcceptance(acc) {
  let out = [];
  String(acc || '').split(/[；;]/).forEach(p => {
    let x = p.trim().replace(/^(一张表|一页表|一页纸|一张|一份)[——\-]+/, '');
    x.split(/[、，,]/).forEach(y => {
      y = y.trim().replace(/^[并且再和]\s*/, '').replace(/[。.]$/, '');
      if (y) out.push(y);
    });
  });
  out = [...new Set(out)];
  return out.slice(0, 6);
}

/* ===================== 1. 代码补丁（先做，避免数据字符串干扰） ===================== */
s = `/* AIDAX v253 (2026-12-15)：人资课学员端修复（基于 v2；v2 保留可回滚）
   - 讲义三栏/做单元模板/rubric/陪练 spar 数据整备
   - llmChat 推理预算重试；演示跑一遍失败不再用规则骨架顶替
   - 陪练通过门槛：≥3 轮 + ≥2 轮有据 + 划边界；通过后延迟结算，先看终轮回复
   - 学习指引与模块测验入口一致；通关页可回看视频；再练一遍二次确认
*/
` + s;

rep('llm-timeout',
  "const ctl=new AbortController(); const tm=setTimeout(()=>ctl.abort(),45000);",
  "const ctl=new AbortController(); const tm=setTimeout(()=>ctl.abort(),90000);");

rep('llm-retry-block',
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
    /* v253：deepseek-flash 属推理模型，reasoning_tokens 会先吃掉预算：max_tokens 700~1600 常出现
       finish_reason=length 且正文为空。代理侧已默认 reasoning_effort="none"（v254 部署），
       这里再兜一层：被截断/空正文时把预算提到 2400（代理上限）重试一次。 */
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
  } finally { clearTimeout(tm); }`);

rep('runWb-ran-remove',
`  setAct(uid,'ran',1);
  const ds=document.getElementById('demo-submit'); if(ds) ds.style.display='';`,
`  const ds=document.getElementById('demo-submit'); if(ds) ds.style.display='';`);

rep('runWb-success-ran',
`      fillOut(txt);
      if(!sh){`,
`      setAct(uid,'ran',1);
      fillOut(txt);
      if(!sh){`);

rep('runWb-catch-return',
`    }catch(e){
      out.innerHTML='<div class="wb"><div class="me">'+esc(first)+'</div><div class="ai" style="color:#ffb4b4">模型调用失败：'+esc(e.message)+'</div></div>';
    }
  }
  if(sh){`,
`    }catch(e){
      out.innerHTML='<div class="wb"><div class="me">'+esc(first)+'</div><div class="ai" style="color:#ffb4b4">模型调用失败：'+esc(e.message)+'</div>'
        +'<div class="hl-line">本次没有拿到模型结果，也没有用规则骨架顶替。可再点一次「▶ 跑一遍」重试，或把已复制的提示词贴到 WorkBuddy 跑完把结果贴进终稿框。</div></div>';
      return;
    }
  }
  if(sh){`);

rep('runWb-max-tokens',
  "      ],{temperature:0.5});",
  "      ],{temperature:0.5,max_tokens:1800});");

rep('demo-reuse-regex',
`    const reuse    = P[4].filled && /以后|下次|复用|固定句式|句式|模板|沉淀|通用|照这个|每次都/.test(P[4].text);`,
`    const reuse    = P[4].filled && /以后|下次|复用|固定句式|句式|模板|沉淀|通用|照这个|每次都|请按|请帮|帮我|你是一名|给我/.test(P[4].text);`);

rep('spar-blockers',
`    if(rounds<3) block.push('陪练还要继续（已完成 '+rounds+' 轮，至少 3 轮）');
    if(best<2) advice.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');
    if(!bd) advice.push('说清哪部分结论你不下、留给谁判断');`,
`    if(rounds<3) block.push('陪练还要继续（已完成 '+rounds+' 轮，至少 3 轮）');
    if(best<2) block.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');
    if(!bd) block.push('说清哪部分结论你不下、留给谁判断（划出责任边界）');`);

rep('sparSystem-use-sparOf',
`function sparSystem(u){
  const m=u.spar||{};`,
`function sparSystem(u){
  const m=sparOf(u);`);

rep('spar-pass-delay',
`  if(r.ok){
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
  } else if(flow.tries>=3){`);

rep('guide-next-1',
`    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b>。'+(QUIZ[m.id]?' → ③ 本模块全部通关后，在左侧栏点开 <b>📝 模块测验</b>。':'');`,
`    next='✅ 本单元已通关。建议：'+delivTodo+'② 进入<b>下一单元</b>。'+(QUIZ[m.id]?' → ③ 在左侧栏点开 <b>📝 模块测验</b>（建议学完本模块 8 单元再测）。':'');`);

rep('guide-next-2',
`    next='完成本单元活动、达到 60 分结算后，点底部<b>「下一单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元。'+(QUIZ[m.id]?'全部通关后左侧栏会出现 <b>📝 模块测验</b>入口。':'');`,
`    next='完成本单元活动、达到 60 分结算后，点底部<b>「继续下一个单元」</b>继续。本模块已通关 <b>'+modDone+'/'+total+'</b> 单元。'+(QUIZ[m.id]?'左侧栏的 <b>📝 模块测验</b>随时可点，建议学完 8 单元再测。':'');`);

rep('settle-links',
`      +((u.step==='todo'||u.step==='spar')?'<span class="lnk" onclick="openScore(\\''+uid+'\\')">请 AI 评审官给这份产出打分 ›</span>　':'')
      +'<span class="lnk" onclick="replayUnit(\\''+uid+'\\')">再练一遍本单元 ›</span></div>';`,
`      +((u.step==='todo'||u.step==='spar')?'<span class="lnk" onclick="openScore(\\''+uid+'\\')">生成评审指令（去 WorkBuddy 跑，回来填分）›</span>　':'')
      +'<span class="lnk" onclick="reviewUnit(\\''+uid+'\\')">回看视频 / 讲义 ›</span>　'
      +'<span class="lnk" onclick="confirmReplay(\\''+uid+'\\')">再练一遍本单元 ›</span></div>';`);

rep('replay-guard',
`function replayUnit(uid){`,
`function reviewUnit(uid){ openUnit(uid); if(CHECK){ CHECK.idx=0; renderCheckpoint(); } }
function confirmReplay(uid){
  if(typeof confirm==='function' && !confirm('再练一遍会清空本单元的通关记录与得分，从看视频重新开始。确定吗？')) return;
  replayUnit(uid);
}
function replayUnit(uid){`);

rep('done-card-buttons',
`    +'<button class="btn ghost" onclick="openUnit(\\''+uid+'\\')">再练一遍本单元</button></div></div>';`,
`    +'<button class="btn ghost" onclick="reviewUnit(\\''+uid+'\\')">回看视频/讲义</button>'
    +'<button class="btn ghost" onclick="confirmReplay(\\''+uid+'\\')">再练一遍本单元</button></div></div>';`);

/* ===================== 2. 数据补丁 ===================== */
const courseCut = cutJson(s, 'const COURSE = ');
const C = JSON.parse(courseCut.json);
const unitIndex = {};
C.modules.forEach(m => m.units.forEach(u => { unitIndex[u.id] = u; }));

// 2.1 ppt 三栏
let pptN = 0, pptMiss = [];
Object.keys(DATA.ppt).forEach(id => {
  const u = unitIndex[id];
  if (!u) { pptMiss.push(id + '(无此单元)'); return; }
  const a = DATA.ppt[id];
  u.ppt = { method: a[0], case: a[1], demo: a[2] };
  pptN++;
});
Object.keys(unitIndex).forEach(id => { if (!DATA.ppt[id]) pptMiss.push(id); });

// 2.2 template + rubric（16 个做单元）
let tplN = 0, rubN = 0, rubPreview = [];
Object.keys(DATA.template).forEach(id => {
  const u = unitIndex[id];
  if (!u) throw new Error('template 单元不存在 ' + id);
  u.template = DATA.template[id];
  tplN++;
  const rb = (DATA.rubric && DATA.rubric[id]) || rubricFromAcceptance(u.deliverable && u.deliverable.acceptance);
  if (!rb.length) throw new Error('rubric 生成为空 ' + id);
  u.rubric = rb;
  if (u.deliverable) u.deliverable.rubric = rb.slice();
  rubN++;
  rubPreview.push(id + ': ' + JSON.stringify(rb));
});

// 2.3 spar（16 个练单元）
let sparN = 0, sparMiss = [];
Object.keys(DATA.spar).forEach(id => {
  const u = unitIndex[id];
  if (!u) { sparMiss.push(id); return; }
  u.spar = DATA.spar[id];
  sparN++;
});
Object.keys(unitIndex).forEach(id => { if (unitIndex[id].step === 'spar' && !DATA.spar[id]) sparMiss.push(id); });

s = s.slice(0, courseCut.start) + JSON.stringify(C) + s.slice(courseCut.end);

// 2.4 清理 QUIZ_BANK / QUIZ 的 why 尾部 ---
function cleanWhy(arr) {
  let n = 0;
  (arr || []).forEach(q => {
    if (q && typeof q.why === 'string' && /-{3,}\s*$/.test(q.why)) {
      q.why = q.why.replace(/\s*-{3,}\s*$/, '').trim();
      n++;
    }
  });
  return n;
}
let cleanN = 0;
const qzCut = cutJson(s, 'const QUIZ = ');
const QZ = JSON.parse(qzCut.json);
Object.keys(QZ).forEach(k => { cleanN += cleanWhy(QZ[k]); });
s = s.slice(0, qzCut.start) + JSON.stringify(QZ) + s.slice(qzCut.end);

const qbCut = cutJson(s, 'const QUIZ_BANK = ');
const QB = JSON.parse(qbCut.json);
Object.keys(QB).forEach(k => { cleanN += cleanWhy(QB[k]); });
s = s.slice(0, qbCut.start) + JSON.stringify(QB) + s.slice(qbCut.end);

/* ===================== 3. 输出 ===================== */
if (miss.length) { console.error('❌ 代码替换未命中：\n  ' + miss.join('\n  ')); process.exit(1); }
if (pptMiss.length) { console.error('❌ ppt 覆盖异常：' + pptMiss.join(',')); process.exit(1); }
if (sparMiss.length) { console.error('❌ spar 覆盖异常：' + sparMiss.join(',')); process.exit(1); }
fs.writeFileSync(OUT, s, 'utf8');
console.log('OK', path.basename(OUT), s.length, 'chars');
console.log('ppt 单元', pptN, '| 模板', tplN, '| rubric', rubN, '| spar', sparN, '| why 清理', cleanN);
console.log('rubric 预览：\n  ' + rubPreview.join('\n  '));
