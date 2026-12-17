#!/usr/bin/env node
/* v244 · 修复「深度演示」单元做任务空白卡死：
 * 这些单元的数据只有 ppt/task/template，没有 demoScript/demo.sheet，
 * renderActivity() 直接读 u.demoScript.prompt 抛 TypeError，
 * 导致 cp 只剩标题、act-area 空、renderStepper() 也不执行 → 既不能返回也不能前进。
 *
 * 修法：加 demoPromptOf(u) 统一兜底（demoScript → ppt/task/template 组装），
 * 三处取值点改走它；再给 renderActivity 加 try/catch，任何单元渲染异常都降级成
 * 一张「内容加载异常」卡片并保留返回/继续按钮，绝不把学员卡死。
 *
 * 用法：node tools/patch_demo_no_script_fallback.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const TARGETS = [
  { from: 'js/course_fde_internal_deep.v243.js', to: 'js/course_fde_internal_deep.v244.js' },
  { from: 'js/course_fde_deep.v19.js',           to: 'js/course_fde_deep.v20.js' }
];

function rep(s, oldStr, newStr, label) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) throw new Error(label + ': expected 1 match, got ' + n);
  return s.replace(oldStr, newStr);
}

const HELPER = String.raw`/* v244：演示单元提示词兜底。部分「深度演示」单元数据只有 ppt/task/template，
   没有 demoScript / demo.sheet；直接读 u.demoScript.prompt 会抛错并把学员卡在空白做任务页。
   统一从现有字段组装一段可复制的提示词，保证每个演示单元都能跑一遍并提交。 */
function demoPromptOf(u){
  if(!u) return '';
  if(u.demoScript && u.demoScript.prompt) return sub(u.demoScript.prompt);
  if(u.demo && u.demo.prompt) return sub(u.demo.prompt);
  const p=u.ppt||{};
  return [
    '你是一名内部 FDE。请围绕本单元主题做一次真实演练，输出可直接交出的结果。',
    '',
    '【主题】'+sub(p.method||u.title||''),
    '【背景】'+sub(p.case||''),
    '【演示目标】'+sub(p.demo||''),
    '【我的任务】'+sub(u.task||''),
    '',
    '请按下面的框架逐项填写，每项写具体对象、口径或数字，不要写空话：',
    sub(u.template||''),
    '',
    '输出要求：先给结论，再给依据；讲清哪些可由 AI 生成、哪些必须人来判断；最后给一句下次能直接复用的句式。'
  ].join('\n');
}
`;

for (const t of TARGETS) {
  let s = fs.readFileSync(path.join(ROOT, t.from), 'utf8');

  // 1) 注入兜底 helper（放在 renderActivity 之前，保证声明先于使用）
  s = rep(s, 'function renderActivity(u,uid){', HELPER + 'function renderActivity(u,uid){', t.from + ':helper');

  // 2) 演示卡片的提示词 textarea
  s = rep(s,
    String.raw`+'<textarea id="p-text">'+esc(sub(u.demoScript.prompt))+'</textarea></div>'`,
    String.raw`+'<textarea id="p-text">'+esc(demoPromptOf(u))+'</textarea></div>'`,
    t.from + ':render-prompt');

  // 3) runWb 取提示词
  s = rep(s,
    String.raw`  const raw=(ta&&ta.value.trim())? ta.value : (sh? shPromptText(u) : sub(u.demoScript.prompt));`,
    String.raw`  const raw=(ta&&ta.value.trim())? ta.value : (sh? shPromptText(u) : demoPromptOf(u));`,
    t.from + ':runWb');

  // 4) shPromptText 兜底
  s = rep(s,
    String.raw`  const sh=shOf(u); if(!sh) return sub(u.demoScript.prompt);`,
    String.raw`  const sh=shOf(u); if(!sh) return demoPromptOf(u);`,
    t.from + ':shPromptText');

  // 5) 渲染异常兜底：renderActivity 抛错时降级卡片 + 保留导航；stepper 一定还能渲染
  s = rep(s,
    String.raw`      +'<div id="act-area"></div>';
    renderActivity(u,uid);`,
    String.raw`      +'<div id="act-area"></div>'
      /* v244：不管任务内容出什么问题，返回 / 继续两个按钮必须在，绝不能把学员卡死 */
      +'<div class="cp-actions" id="task-nav">'
      +'<button class="btn" onclick="prevCheck()">\u2190 返回看视频</button>'
      +'<button class="btn" id="task-skip" onclick="taskSkip(\''+uid+'\')">跳过任务，去结算 \u2192</button>'
      +'</div>';
    try{ renderActivity(u,uid); }
    catch(e){
      console.error('renderActivity failed for '+uid, e);
      const box=document.getElementById('act-area');
      if(box) box.innerHTML='<div class="card"><h3>\uD83D\uDCDD 做任务</h3>'
        +'<div class="ip-task">'+esc(sub(u.task||''))+'</div>'
        +'<p style="font-size:13px;color:#b45309;margin-top:10px">本环节内容加载异常，可点下方按钮返回重看或直接去结算，不影响继续学习。</p></div>';
    }`,
    t.from + ':trycatch');

  // 6) 跳过按钮的可点性：有可计分内容时才亮，纯异常时也能点（不再卡死）
  s = rep(s,
    'function prevCheck(){ if(!CHECK) return; if(CHECK.idx>0){ CHECK.idx--; renderCheckpoint(); } }',
    String.raw`function prevCheck(){ if(!CHECK) return; if(CHECK.idx>0){ CHECK.idx--; renderCheckpoint(); } }
/* v244：任务渲染异常时的兜底出口。管理员预览直接结算；普通学员按现有计分规则走，
   计分不通过就照常显示缺项提示，不会白给分。 */
function taskSkip(uid){
  const b=document.getElementById('task-skip');
  if(ADMIN){ submitTask(uid,b); return; }
  const r=computeUnit(uid);
  if(r.ok){ submitTask(uid,b); return; }
  showSubErr(r,b);
}`,
    t.from + ':taskSkip');

  const out = path.join(ROOT, t.to);
  fs.writeFileSync(out, s, 'utf8');
  console.log('WROTE', t.to, s.length, 'bytes');
}
