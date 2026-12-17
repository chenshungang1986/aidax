#!/usr/bin/env node
/* v245 · 两处修复，一次上线：
 *
 * A) 配音缓冲：不再降级到机读语音。用户要的是「缓冲可以等，但等完必须用原配音继续」。
 *    各课程 onStall 的线路切换（CDN 节点 / 站内 / blob 缓存）保留不动 —— 那些还是同一份真人配音；
 *    只把最后的 `audioFail(); ttsSlide();` 降级尾巴换成：停在当前位置 + 角标常驻 + 每 8 秒原 src 重试。
 *    onwaiting 记住位置；oncanplay 从 posOf 原位继续；onerror / play().catch 同样不降级。
 *
 * B) 陪练空白：部分单元 step='spar' 但没有 u.spar 字段（FDE 企业内部版 15 个、AI Coding 7 个），
 *    renderActivity() 直接读 u.spar.role 抛 TypeError → 做任务区空白。
 *    新增 sparOf(u) 兜底，所有 u.spar 读取点改走它，陪练真正可用。
 *
 * 用法：node tools/patch_buffer_wait_and_spar_fallback.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TARGETS = [
  { from: 'js/course_fde_internal_deep.v244.js', to: 'js/course_fde_internal_deep.v245.js', page: 'course_fde_internal_deep.html' },
  { from: 'js/course_fde_deep.v20.js',           to: 'js/course_fde_deep.v21.js',           page: 'course_fde_deep.html' },
  { from: 'js/course_auto_ai_pm_deep.v187.js',   to: 'js/course_auto_ai_pm_deep.v188.js',   page: 'course_auto_ai_pm_deep.html' },
  { from: 'js/course_retail_pm_deep.v185.js',    to: 'js/course_retail_pm_deep.v186.js',    page: 'course_retail_pm_deep.html' },
  { from: 'js/course_finance_pm_deep.v185.js',   to: 'js/course_finance_pm_deep.v186.js',   page: 'course_finance_pm_deep.html' },
  { from: 'js/course_newbie_deep.v187.js',       to: 'js/course_newbie_deep.v188.js',       page: 'course_newbie_deep.html' },
  { from: 'js/course_dev_deep.v2.js',            to: 'js/course_dev_deep.v3.js',            page: 'course_dev_deep.html' }
];

function rep(s, oldStr, newStr, label) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) throw new Error(label + ': expected 1 match, got ' + n);
  return s.replace(oldStr, newStr);
}
function repRe(s, re, newStr, label) {
  const m = s.match(re);
  if (!m || m.length !== 1) throw new Error(label + ': regex matches=' + (m ? m.length : 0));
  return s.replace(re, newStr);
}
function repAll(s, oldStr, newStr, want, label) {
  const n = s.split(oldStr).length - 1;
  if (n !== want) throw new Error(label + ': expected ' + want + ' matches, got ' + n);
  return s.split(oldStr).join(newStr);
}

/* ---------- A) 缓冲等待，不降级机读 ---------- */

/* A1) onStall 尾部：三种变体（clockSlide(cur) / clockSlide(cur, off)）
     统一替换为「暂停在当前位置 + 8 秒原 src 重试」。前面的线路切换全部保留。 */
const STALL_TAIL_RE = /bufWatch\(false\); clearStall\(\);\n\s*audioFail\('网络较慢，已切换本机语音播报（音色会略有不同）'\);\n\s*try\{ audio\.pause\(\); \}catch\(e\)\{\}\n\s*try\{ ttsSlide\(cur, posOf\[cur\]\|\|0\); \}catch\(e\)\{ clockSlide\(cur(?:, posOf\[cur\]\|\|0)?\); \}/;
const STALL_TAIL_NEW = String.raw`/* v245：线路都换过还卡 —— 停在当前位置等原配音，不切机读语音 */
    try{ posOf[cur]=audio.currentTime||posOf[cur]||0; }catch(e){}
    bufOn('配音缓冲中，已暂停在当前位置，请稍候…'); bufWatch(true);
    if(playBtn) playBtn.innerHTML='\u23F8 缓冲中';
    clearStall();
    stallTimer=setTimeout(function(){
      if(!playing||mode!=='audio'||audioIdx!==cur||!audio) return;
      try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
      armStall();
    }, 8000);`;

/* A2) onwaiting：记住位置 + 角标文案 */
const WAIT_OLD = String.raw`      playBtn&&(playBtn.innerHTML='\u23F3 缓冲中');
      bufWatch(true);
      armStall();`;
const WAIT_NEW = String.raw`      try{ posOf[cur]=audio.currentTime||posOf[cur]||0; }catch(e){}
      playBtn&&(playBtn.innerHTML='\u23F8 缓冲中');
      bufOn('配音缓冲中，已暂停在当前位置'); bufWatch(true);
      armStall();`;

/* A3) oncanplay：从 posOf 原位继续（各脚本单行写法一致） */
const CANPLAY_OLD = "audio.oncanplay=function(){ if(playing&&mode==='audio'&&audioIdx===cur) { clearStall(); bufWatch(false); } };";
const CANPLAY_NEW = String.raw`audio.oncanplay=function(){
      if(playing&&mode==='audio'&&audioIdx===cur){
        clearStall();
        const at=posOf[cur]||0;
        try{ if(Math.abs((audio.currentTime||0)-at)>0.4) audio.currentTime=at; }catch(e){}
        bufWatch(false);
        if(playBtn) playBtn.innerHTML='\u23F8 暂停';
      }
    };`;

/* A4) onerror 尾部：不降机读，停在当前位置等重试 */
const ERR_TAIL_RE = /bufWatch\(false\); clearStall\(\);\n\s*audioFail\(\);\n\s*if\(playing\) ttsSlide\(cur, posOf\[cur\]\|\|0\);/;
const ERR_TAIL_NEW = String.raw`/* v245：原配音所有线路都失败 —— 停在当前位置等重试，绝不切本机语音 */
      try{ posOf[cur]=audio.currentTime||posOf[cur]||0; }catch(e){}
      bufOn('配音加载失败，已暂停在当前位置，请稍候重试…'); bufWatch(true);
      clearStall();
      if(playBtn) playBtn.innerHTML='\u23F8 缓冲中';
      stallTimer=setTimeout(function(){
        if(!playing||mode!=='audio'||audioIdx!==cur||!audio) return;
        try{ audio.src=audUrl(aud[cur]); const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
        armStall();
      }, 8000);`;

/* A5) play().catch：自动播放被拦/还在缓冲时不降机读 */
const PLAY_RE = /if\(mode==='audio'&&audioIdx===i&&playing&&!\(a\.duration>0\)\)\{ audioFail\(\); ttsSlide\(i, off\); \}/;
const PLAY_NEW = String.raw`if(mode==='audio'&&audioIdx===i&&playing){
            /* v245：停在当前位置等原配音，不降机读语音 */
            try{ posOf[i]=off; }catch(e){}
            bufOn('配音缓冲中，已暂停在当前位置'); bufWatch(true);
            armStall();
          }`;

/* A6) audioFail 默认文案：改成不提机读 */
const FAILMSG_RE = /audioFail\(msg \|\| '\\u26a0 配音加载失败，已改用本机语音代读（音色会明显不同）'/;
const FAILMSG_NEW = String.raw`audioFail(msg || '\u26a0 配音暂时无法加载，已暂停在当前位置，请稍候重试'`;

/* ---------- B) 陪练 sparOf 兜底 ---------- */
const SPAR_HELPER = String.raw`/* v245：陪练数据兜底。部分单元 step='spar' 却没有 u.spar 字段，
   直接读 u.spar.role 会抛错、把做任务区清空（FDE 企业内部版 / AI Coding 均有）。
   统一从标题 / brief / task 推断角色与追问方向，保证陪练真正可用。 */
function sparOf(u){
  if(u && u.spar && u.spar.role) return u.spar;
  const title=sub((u&&u.title)||'');
  const task=sub((u&&u.task)||'');
  const brief=sub((u&&u.brief)||'');
  let role='业务方评审';
  const m=title.match(/[\u8fbe\u7ec3]\s*[：:]\s*["\u201c]?([^"\u201d\uff09]{2,18})/);
  if(m) role=m[1].trim().replace(/["\u201d].*$/,'');
  else {
    const m2=task.match(/([\u603b\u76d1\u8001\u677f\u4e1a\u52a1\u65b9\u5408\u4f5c\u4f19\u4f34\u5ba2\u6237\u8bc4\u5ba1\u7ba1\u7406\u5c42])/);
    if(m2) role=m2[1];
  }
  const mustAsk=[
    '你这条结论的依据能指回哪份数据、条款或看板？',
    '如果依据本身不成立，你的结论要不要降级？',
    '哪一部分你不敢下结论、要交给谁确认？'
  ];
  const probes=(brief||task).match(/[0-9]+(?:\.[0-9]+)?%|[0-9]+\u4e2a|\u6761\u6b3e|\u53e3\u5f84|\u770b\u677f|\u8bbf\u8c08|\u5256\u9664|\u8131\u654f/g);
  if(probes && probes.length) mustAsk.unshift('\u4f60\u521a\u624d\u8bf4\u7684\u300c'+probes[0]+'\u300d\u80fd\u6307\u56de\u54ea\u4efd\u539f\u59cb\u8bb0\u5f55\uff1f');
  return {role:role, persona:'\u53ea\u8ba4\u4f9d\u636e\u4e0e\u5236\u5ea6\uff0c\u4e13\u6311\u6ca1\u6709\u51fa\u5904\u7684\u7ed3\u8bba', mustAsk:mustAsk};
}
`;

const SPAR_READS = [
  [String.raw`'<div class="card"><h3>\uD83E\uDD4A 陪练环节 · '+esc(sub(u.spar.role))+'</h3>'`,
   String.raw`'<div class="card"><h3>\uD83E\uDD4A 陪练环节 · '+esc(sub(sparOf(u).role))+'</h3>'`, 1, 'render-spar-role'],
  [String.raw`+ u.spar.mustAsk.map((q,i)=>`, String.raw`+ sparOf(u).mustAsk.map((q,i)=>`, 1, 'render-spar-asks'],
  ['if(!f||!f.u.spar) return;', 'if(!f) return;', 2, 'guard'],
  ['const q=(i<0)? u.spar.mustAsk[0] : u.spar.mustAsk[i];', 'const q=(i<0)? sparOf(u).mustAsk[0] : sparOf(u).mustAsk[i];', 1, 'askQ-q'],
  ["('（'+sub(u.spar.role)+'）'+sub(q))", "('（'+sub(sparOf(u).role)+'）'+sub(q))", 1, 'askQ-role'],
  ['if(u.spar&&u.spar.role) return sparSystem(u);', "if(u.step==='spar') return sparSystem(u);", 1, 'chat-system'],
  ['const firstQ=u.spar? matFirstQ(u)', "const firstQ=(u.step==='spar')? matFirstQ(u)", 1, 'chat-firstQ'],
  ["esc(u.spar?sub(u.spar.role):'本单元陪练')", "esc((u.step==='spar')?sub(sparOf(u).role):'本单元陪练')", 1, 'chat-role'],
  ["sub((u.spar&&u.spar.role)||'本单元带教')", 'sub(sparOf(u).role)', 1, 'chat-local-role'],
  ['const sp=u.spar||{};', 'const sp=sparOf(u);', 3, 'sp-reads'],
];

for (const t of TARGETS) {
  let s = fs.readFileSync(path.join(ROOT, t.from), 'utf8');

  // A) 缓冲等待，不降级机读
  s = repRe(s, STALL_TAIL_RE, STALL_TAIL_NEW, t.from + ':stall-tail');
  // 暴露 audio 引用，便于自动化测试注入 waiting/canplay 事件（对生产行为无影响）
  if (/window\.__playerAudio=audio/.test(s)) throw new Error(t.from + ': test hook already present (already patched?)');
  s = rep(s, String.raw`    audio=new Audio(); audio.preload='auto';`,
             String.raw`    audio=new Audio(); audio.preload='auto'; window.__playerAudio=audio;`,
             t.from + ':test-hook');
  s = rep(s, WAIT_OLD, WAIT_NEW, t.from + ':onwaiting');
  s = rep(s, CANPLAY_OLD, CANPLAY_NEW, t.from + ':oncanplay');
  s = repRe(s, ERR_TAIL_RE, ERR_TAIL_NEW, t.from + ':onerror-tail');
  s = repRe(s, PLAY_RE, PLAY_NEW, t.from + ':playcatch');
  if (FAILMSG_RE.test(s)) s = s.replace(FAILMSG_RE, FAILMSG_NEW);

  // 断言：缓冲路径里的 TTS 降级尾巴已清零（rate 按钮处的 ttsSlide 是合法的本机语音模式，保留）
  if (/audioFail\('网络较慢，已切换本机语音播报/.test(s)) throw new Error(t.from + ': stall TTS remains');
  if (/if\(playing\) ttsSlide\(cur, posOf\[cur\]\|\|0\);/.test(s)) throw new Error(t.from + ': onerror TTS remains');

  // B) 陪练兜底 helper + 读点
  s = rep(s, 'function renderActivity(u,uid){', SPAR_HELPER + 'function renderActivity(u,uid){', t.from + ':spar-helper');
  for (const [oldStr, newStr, want, label] of SPAR_READS) {
    s = repAll(s, oldStr, newStr, want, t.from + ':' + label);
  }
  let inHelper = false;
  const leftovers = [];
  s.split('\n').forEach(function(l, i){
    if (/^function sparOf\(/.test(l)) inHelper = true;
    if (inHelper && /^}/.test(l)) inHelper = false;
    const t2 = l.trim();
    if (/u\.spar\./.test(l) && !inHelper && !/^\*|^\/\/|直接读|以前直接取|没有 u\.spar/.test(t2)) leftovers.push((i+1)+':'+t2.slice(0,80));
  });
  if (leftovers.length) throw new Error(t.from + ': raw u.spar reads remain: ' + leftovers.join(' | '));

  const out = path.join(ROOT, t.to);
  fs.writeFileSync(out, s, 'utf8');
  console.log('WROTE JS', t.to, s.length, 'bytes');

  const pagePath = path.join(ROOT, t.page);
  let h = fs.readFileSync(pagePath, 'utf8');
  h = rep(h, path.basename(t.from), path.basename(t.to), t.page + ':script-ref');
  fs.writeFileSync(pagePath, h, 'utf8');
  console.log('WROTE PAGE', t.page, '->', path.basename(t.to));
}
