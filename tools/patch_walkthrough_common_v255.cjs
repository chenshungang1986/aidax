/*
 * v255 · 三门课学员走查共性问题统一补丁
 * 适用：finance_pm / mkt_deep / fde_internal
 * 修复：
 *   1) 陪练「≥2 轮有据」「划责任边界」从 advice 升级为 block（硬门槛）
 *   2) 通关页增加「回看视频/讲义」
 *   3) 「再练一遍」增加二次确认，取消后不清空进度
 * 用法：node tools/patch_walkthrough_common_v255.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const JOBS = [
  {
    key: 'finance_pm',
    src: 'js/course_finance_pm_deep.v190.js',
    dst: 'js/course_finance_pm_deep.v191.js',
    page: 'course_finance_pm_deep.html',
    header: '/* v191（2026-12-15 · 走查批次 v255）：陪练有据/划边界改为硬门槛；通关页加回看；再练一遍二次确认。 */\n\n'
  },
  {
    key: 'mkt_deep',
    src: 'js/course_mkt_deep.v6.js',
    dst: 'js/course_mkt_deep.v7.js',
    page: 'course_mkt_deep.html',
    header: '/* v7（2026-12-15 · 走查批次 v255）：陪练有据/划边界改为硬门槛；通关页加回看；再练一遍二次确认。 */\n\n'
  },
  {
    key: 'fde_internal',
    src: 'js/course_fde_internal_deep.v251.js',
    dst: 'js/course_fde_internal_deep.v252.js',
    page: 'course_fde_internal_deep.html',
    header: '/* v252（2026-12-15 · 走查批次 v255）：陪练有据/划边界改为硬门槛；通关页加回看；再练一遍二次确认。 */\n\n'
  }
];

const OLD_SPAR_BEST = String.raw`if(best<2) advice.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');`;
const NEW_SPAR_BEST = String.raw`if(best<2) block.push('至少 2 轮答案里要有具体依据（数字/条款/口径），当前 '+best+' 轮');`;
const OLD_SPAR_BD = String.raw`if(!bd) advice.push('说清哪部分结论你不下、留给谁判断');`;
const NEW_SPAR_BD = String.raw`if(!bd) block.push('说清哪部分结论你不下、留给谁判断（划出责任边界）');`;

const OLD_CP_LINK = String.raw`      +'<span class="lnk" onclick="replayUnit(\''+uid+'\')">再练一遍本单元 ›</span></div>';`;
const NEW_CP_LINK = String.raw`      +'<span class="lnk" onclick="reviewUnit(\''+uid+'\')">回看视频 / 讲义 ›</span>　'
      +'<span class="lnk" onclick="confirmReplay(\''+uid+'\')">再练一遍本单元 ›</span></div>';`;

const OLD_REPLAY_FN = String.raw`function replayUnit(uid){ const st=prog.units[uid]||{}; prog.units[uid]=Object.assign({},st,{watched:false,taskDone:false,delivSeen:false,done:false,acts:{},score:0,detail:[]}); saveProg(); refreshProg(); renderSidebar(); openUnit(uid); }`;
const NEW_REPLAY_FN = String.raw`function reviewUnit(uid){ openUnit(uid); if(CHECK){ CHECK.idx=0; renderCheckpoint(); } }
function confirmReplay(uid){
  if(typeof confirm==='function' && !confirm('再练一遍会清空本单元的通关记录与得分，从看视频重新开始。确定吗？')) return;
  replayUnit(uid);
}
function replayUnit(uid){ const st=prog.units[uid]||{}; prog.units[uid]=Object.assign({},st,{watched:false,taskDone:false,delivSeen:false,done:false,acts:{},score:0,detail:[]}); if(prog.pos) prog.pos[uid]=0; if(prog.posAt) prog.posAt[uid]=Date.now(); saveProg(); refreshProg(); renderSidebar(); openUnit(uid); }`;

const OLD_DONE_BTN = String.raw`    +'<button class="btn ghost" onclick="openUnit(\''+uid+'\')">再练一遍本单元</button></div></div>';`;
const NEW_DONE_BTN = String.raw`    +'<button class="btn ghost" onclick="reviewUnit(\''+uid+'\')">回看视频/讲义</button>'
    +'<button class="btn ghost" onclick="confirmReplay(\''+uid+'\')">再练一遍本单元</button></div></div>';`;

function rep(name, s, oldStr, newStr) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) {
    console.error('MISS ' + name + ' hits=' + n + ' head=' + oldStr.slice(0, 70));
    process.exit(1);
  }
  return s.replace(oldStr, newStr);
}

for (const job of JOBS) {
  const srcPath = path.join(ROOT, job.src);
  const dstPath = path.join(ROOT, job.dst);
  const pagePath = path.join(ROOT, job.page);
  let js = fs.readFileSync(srcPath, 'utf8');

  js = job.header + js;

  js = rep(job.key + '/spar-best', js, OLD_SPAR_BEST, NEW_SPAR_BEST);
  js = rep(job.key + '/spar-bd', js, OLD_SPAR_BD, NEW_SPAR_BD);
  js = rep(job.key + '/cp-link', js, OLD_CP_LINK, NEW_CP_LINK);
  js = rep(job.key + '/replay-fn', js, OLD_REPLAY_FN, NEW_REPLAY_FN);
  js = rep(job.key + '/done-btn', js, OLD_DONE_BTN, NEW_DONE_BTN);

  fs.writeFileSync(dstPath, js, 'utf8');

  let page = fs.readFileSync(pagePath, 'utf8');
  const from = './js/' + path.basename(job.src);
  const to = './js/' + path.basename(job.dst);
  page = rep(job.key + '/page-ref', page, from, to);
  fs.writeFileSync(pagePath, page, 'utf8');

  console.log(job.key + ' -> ' + job.dst + ' (' + js.length + ' chars), page ' + job.page);
}
