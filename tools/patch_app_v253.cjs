#!/usr/bin/env node
/* v253 学员端体验修复（平台侧）
   基于 js/app.v188.js 生成 js/app.v189.js，并更新 app.html 引用与移动端样式。
   每处替换都断言 only-once，避免大文件里错配。
   用法：node tools/patch_app_v253.cjs
*/
const fs = require('fs'); const path = require('path');
const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'js/app.v188.js');
const OUT = path.join(ROOT, 'js/app.v189.js');
let s = fs.readFileSync(SRC, 'utf8');
const miss = [];
function rep(name, oldStr, newStr) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) { miss.push(`${name}: 命中 ${n} 次`); return; }
  s = s.replace(oldStr, newStr);
}

s = `/* AIDAX v253 (2026-12-15)：学员端体验/测评链路修复（基于 v188；v188 保留可回滚）
   - 题库懒加载在基础卷/自评入口兜底，0 题不再开考
   - 自适应首题异步重绘，修复同步重入导致「正在抽取本题…」常驻
   - fetchCloud 10s 超时；本地兜底题不再携带 _scores/_best
   - 从 quiz_results 回填最近测评，仪表盘/学习地图/学习计划识别已测
   - 登录后恢复上次场景（岗位/行业/课程），学习中心不再被拦
   - 常模失败/未授权时显示不可用而非永久加载
   - 学习计划周数对齐、工具名对齐；账号页手机号/邀请码打码；历史测评阶段标注
   - 未测时学习地图不再重复渲染专属路径
*/
` + s;

/* ---------- 1. 常模：失败/无 token 不再永久 loading ---------- */
rep('norms-card',
`function renderNormsCard(dimDisplay, comp) {
  const n = S._norms;
  if (!n) {
    return '<div class="card mt-3" style="text-align:center;color:var(--text2);font-size:13px;padding:18px;">📊 正在加载全平台能力常模…</div>';
  }`,
`function renderNormsCard(dimDisplay, comp) {
  const n = S._norms;
  if (!n || n._unavailable) {
    return '<div class="card mt-3" style="text-align:center;color:var(--text2);font-size:13px;padding:18px;">📊 常模对比暂不可用（不影响你的测评结果与推荐）。</div>';
  }`);

rep('norms-fetch',
`  if (!S._normsLoaded && S._cloudJwt) {
    S._normsLoaded = true;
    fetchNorms(function (st, j) {
      if (st === 200 && j && j.ok) { S._norms = j; render(); }
    });
  }`,
`  if (!S._normsLoaded) {
    S._normsLoaded = true;
    if (S._cloudJwt) {
      fetchNorms(function (st, j) {
        S._norms = (st === 200 && j && j.ok) ? j : { _unavailable: true };
        render();
      });
    } else {
      S._norms = { _unavailable: true };
    }
  }`);

/* ---------- 2. fetchCloud 超时 ---------- */
rep('fetchCloud-timeout',
`  fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) })
    .then(function (r) { return r.json().then(function (j) { return { status: r.status, json: j }; }); })
    .then(function (res) { cb(res.status, res.json); })
    .catch(function () { cb(0, null); }); // 网络错误 → 走兜底`,
`  var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
  var tm = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 10000) : null;
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined })
    .then(function (r) { return r.json().then(function (j) { if (tm) clearTimeout(tm); return { status: r.status, json: j }; }); })
    .then(function (res) { cb(res.status, res.json); })
    .catch(function () { if (tm) clearTimeout(tm); cb(0, null); }); // 网络错误/超时 → 走兜底`);

/* ---------- 3. 本地兜底题不再携带答案字段 ---------- */
rep('localDraw-no-answer',
`  cb({ q: q.q, scenario: q.scenario, explain: q.explain, opts: q.opts, _scores: q.scores, _best: q.best });`,
`  /* v253：不把判分依据带进题对象；判分时由 localScore/quizCorrectIdx 按题面回查本地题库 */
  cb({ q: q.q, scenario: q.scenario, explain: q.explain, opts: q.opts });`);

/* ---------- 4. renderQuiz：抽题回调异步重绘 ---------- */
rep('renderQuiz-async',
`    // 懒加载本题（云端抽题，失败兜底本地）；加载中显示占位，完成后重渲染
    loadQuizQuestion(step, function () { if (typeof render === 'function') render(); });`,
`    // 懒加载本题（云端抽题，失败兜底本地）；加载中显示占位，完成后重渲染
    // v253：本地兜底是同步回调，必须异步触发 render，否则同步重入会被外层加载占位覆盖
    loadQuizQuestion(step, function () {
      setTimeout(function () { if (typeof render === 'function' && S.view === 'quiz') render(); }, 0);
    });`);

/* ---------- 5. 基础卷入口兜底加载题库 + loading 态 ---------- */
rep('renderBaseIntro-guard',
`function renderBaseIntro() {
  let totalQ = 0;`,
`function renderBaseIntro() {
  /* v253：外置题库未就绪时不渲染「共 0 道题库」，先加载再渲染 */
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    if (window._quizBanksFailed) {
      return headerHtml('第一部分 · AI 基础素养测评', '题库加载失败', true) +
        '<div class="card text-center"><p style="padding:28px 12px;color:var(--text2)">题库加载失败，请检查网络后重试</p><button class="btn btn-primary" data-action="baseReloadBanks" onclick="window._quizBanksFailed=false;window._quizBanksLoading=false;render()">重新加载题库</button></div>';
    }
    if (!window._quizBanksLoading) {
      window._quizBanksLoading = true;
      loadQuizBanks(function (ok) {
        window._quizBanksLoading = false;
        if (!ok) window._quizBanksFailed = true;
        render();
      });
    }
    return headerHtml('第一部分 · AI 基础素养测评', '题库加载中…', true) +
      '<div class="card text-center"><p style="padding:40px;color:var(--text2)">⏳ 正在加载题库…</p></div>';
  }
  let totalQ = 0;`);

rep('baseStart-guard',
`S.baseStart = function() { S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render(); };
S.baseSkip = function()`,
`S.baseStart = function() {
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    loadQuizBanks(function (ok) { if (ok) S.baseStart(); else { if (typeof showToast === 'function') showToast('题库加载失败，请检查网络后重试'); render(); } });
    return;
  }
  S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render();
};
S.baseSkip = function()`);

rep('baseRetake-guard',
`S.baseRetake = function() { S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render(); };`,
`S.baseRetake = function() {
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    loadQuizBanks(function (ok) { if (ok) S.baseRetake(); else render(); });
    return;
  }
  S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render();
};`);

rep('selfStart-guard',
`S.selfStart = function() { S._selfSkipped = false; buildSelfQuiz(); S.view = 'quiz'; startPartTimer('self'); render(); };`,
`S.selfStart = function() {
  if (!SELF_ASSESS_QUIZ || !SELF_ASSESS_QUIZ.length) {
    loadQuizBanks(function (ok) { if (ok) S.selfStart(); else render(); });
    return;
  }
  S._selfSkipped = false; buildSelfQuiz(); S.view = 'quiz'; startPartTimer('self'); render();
};`);

rep('finishBaseQuiz-guard',
`function finishBaseQuiz() {
  const answers = S._baseAnswers || [];
  const plan = S._basePlan || [];
  const perTheme = {};`,
`function finishBaseQuiz() {
  const answers = S._baseAnswers || [];
  const plan = S._basePlan || [];
  /* v253：题库未加载/异常时不落「0 题 0% 基础偏弱」的假结果，退回介绍页 */
  if (!plan.length || !answers.length) {
    S._basePhase = 'intro'; S._baseResult = null; S._basePlan = []; S._baseIdx = 0; S._baseAnswers = [];
    if (typeof showToast === 'function') showToast('题目还没有加载好，请稍等重试');
    return;
  }
  const perTheme = {};`);

rep('entry-prefetch',
`S.entryChoosePath = function(p) {
  S._flow = (p === 'quiz') ? 'pickJob' : 'pickCourse';`,
`S.entryChoosePath = function(p) {
  if (p === 'quiz') { try { loadQuizBanks(function () {}); } catch (e) {} }  /* v253：选测评路径时预取题库 */
  S._flow = (p === 'quiz') ? 'pickJob' : 'pickCourse';`);

/* ---------- 6. 场景恢复 / 测评回填 ---------- */
rep('restore-scene-helper',
`function loadScene(){
  try {
    var sc = JSON.parse(localStorage.getItem(sceneKey()) || 'null');
    if (!sc || !sc.role || !ROLES[sc.role]) return null;
    return sc;
  } catch(e){ return null; }
}`,
`function loadScene(){
  try {
    var sc = JSON.parse(localStorage.getItem(sceneKey()) || 'null');
    if (!sc || !sc.role || !ROLES[sc.role]) return null;
    return sc;
  } catch(e){ return null; }
}
/* v253：登录成功后立刻把上次场景（岗位/行业/课程）恢复到内存，并回填最近一次测评 */
function restoreSceneAfterLogin(){
  try {
    var sc = loadScene();
    if (sc) {
      if (ROLES[sc.role]) S.role = sc.role;
      if (sc.industry) S.industry = sc.industry;
      if (sc.course) S._entryCourse = sc.course;
    }
  } catch (e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}
}`);

rep('doLoginAccount-restore',
`    S.mintCloudToken({ type:'user', loginId: id.trim(), password: pwd }); // v75b：注册用户租户 JWT
    S.rebindOwned(); recordAccess('login'); S.view='role'; S._flow='entry'; render(); return;`,
`    S.mintCloudToken({ type:'user', loginId: id.trim(), password: pwd }); // v75b：注册用户租户 JWT
    S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); S.view='role'; S._flow='entry'; render(); return;`);

rep('doLoginGuest-restore',
`  S.rebindOwned(); recordAccess('login'); S.view='role'; S._flow='entry'; render();
};
S.doRegister`,
`  S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); S.view='role'; S._flow='entry'; render();
};
S.doRegister`);

rep('doRegister-restore',
`  S.rebindOwned(); recordAccess('login'); showToast(inviteCompany ? ('注册成功，已绑定「'+compName+'」企业席位') : '注册成功，已自动登录'); S.view='role'; S._flow='entry'; render();`,
`  S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); showToast(inviteCompany ? ('注册成功，已绑定「'+compName+'」企业席位') : '注册成功，已自动登录'); S.view='role'; S._flow='entry'; render();`);

rep('needRoleOrBack-restore',
`function needRoleOrBack(tip){
  if (S.role && ROLES[S.role]) return true;
  S._flow = 'entry'; S.view = 'role';`,
`function needRoleOrBack(tip){
  if (!S.role || !ROLES[S.role]) { try { restoreSceneAfterLogin(); } catch (e) {} }
  if (S.role && ROLES[S.role]) return true;
  S._flow = 'entry'; S.view = 'role';`);

rep('goDashboard-hydrate',
`S.goDashboard = function() {
  stopVoice();
  // v247：没有岗位就进看板会拿到空课表（历史上还会因 ROLES[null] 白屏），先回入口选课
  if (!S.role || !ROLES[S.role]) {`,
`S.goDashboard = function() {
  stopVoice();
  try { restoreSceneAfterLogin(); } catch (e) {}
  // v247：没有岗位就进看板会拿到空课表（历史上还会因 ROLES[null] 白屏），先回入口选课
  if (!S.role || !ROLES[S.role]) {`);

rep('rebind-hydrate',
`  try { S.courseProgress = loadOwnedJSON('ai_training_progress'); } catch (e) {}
  try { S.questProg = loadOwnedJSON('ai_training_quest'); } catch (e) {}
};`,
`  try { S.courseProgress = loadOwnedJSON('ai_training_progress'); } catch (e) {}
  try { S.questProg = loadOwnedJSON('ai_training_quest'); } catch (e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}
};`);

rep('init-hydrate',
`      if (_sc) {
        S.role = _sc.role;
        S.industry = _sc.industry || null;
        if (_sc.course) S._entryCourse = _sc.course;
      }
    }
  } catch(e) {}`,
`      if (_sc) {
        S.role = _sc.role;
        S.industry = _sc.industry || null;
        if (_sc.course) S._entryCourse = _sc.course;
      }
    }
  } catch(e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}`);

rep('hasQuiz-hydrate',
`function hasQuiz() {
  if (S._quizResult && S._quizResult.dimScores) return true;
  if (S.quizScores && typeof S.quizScores === 'object') {
    for (var k in S.quizScores) { if (typeof S.quizScores[k] === 'number') return true; }
  }
  return false;
}`,
`/* v253：从落库的 quiz_results 回填最近一次测评结果。
   此前 hasQuiz 只读内存，刷新/重登后仪表盘/学习地图/学习计划全部退回「未测·全开放」。 */
function hydrateQuizFromHistory() {
  try {
    if (S._quizResult && S._quizResult.dimScores) return true;
    if (S.quizScores && typeof S.quizScores === 'object') {
      for (var k in S.quizScores) { if (typeof S.quizScores[k] === 'number') return true; }
    }
    if (typeof myQuizHistory !== 'function') return false;
    var hist = myQuizHistory();
    if (!hist || !hist.length) return false;
    var r = hist[0];
    if (!r || !r.dims || typeof r.dims !== 'object') return false;
    S.quizScores = r.dims;
    S._quizResult = { dimScores: r.dims, overall: (typeof r.adaptive === 'number' ? r.adaptive : 0), _fromHistory: true };
    if (r.industry && !S.industry) S.industry = r.industry;
    if (r.role && !S.role && ROLES[r.role]) S.role = r.role;
    return true;
  } catch (e) { return false; }
}
function hasQuiz() {
  if (hydrateQuizFromHistory()) return true;
  if (S._quizResult && S._quizResult.dimScores) return true;
  if (S.quizScores && typeof S.quizScores === 'object') {
    for (var k in S.quizScores) { if (typeof S.quizScores[k] === 'number') return true; }
  }
  return false;
}`);

/* ---------- 7. 学习计划周数与工具名 ---------- */
rep('schedule-weeks',
`  // 周计划容量：按每周 2 门 + 约 180 分钟上限取较大者，避免「2h 学完 64 单元」这种失真承诺
  const weeks = Math.max(Math.ceil(ordered.length / 2), Math.ceil(totalMinutes / 180));`,
`  // v253：标签周数与下方列出的周数对齐（每周 2 门，最多列 8 周）
  const weeks = Math.min(8, Math.ceil(ordered.length / 2));`);

rep('schedule-tools',
`      ③ <strong>工具配套</strong>：先准备好ChatGPT/Copilot账号，学习时同步实操<br>`,
`      ③ <strong>工具配套</strong>：先在 WorkBuddy（或同类 DeepSeek 助手）里建好会话，学习时同步实操<br>`);

/* ---------- 8. 学习地图：未测时不重复渲染专属路径 ---------- */
rep('map-noquiz',
`  // ---- 我的路径 card ----
  html += \`<div class="card mt-3 slide-up"><div class="map-stage-title">🎯 我的专属路径（按测评结果筛选）</div>\`;
  if (!myPath.length) {`,
`  // ---- 我的路径 card ----
  if (!hasQuiz()) {
    html += \`<div class="card mt-3 slide-up"><div class="map-stage-title">🎯 我的专属路径</div>
      <p style="font-size:13px;color:var(--text2);line-height:1.8;">你还没做能力测评，暂按上方「全量学习路径」学习；做完测评后，这里会按你的短板筛出专属路径并标出必修/选修。</p>
      <button class="btn btn-primary btn-sm" style="margin-top:8px;" data-action="startQuiz">去测一测 →</button></div>\`;
  } else {
  html += \`<div class="card mt-3 slide-up"><div class="map-stage-title">🎯 我的专属路径（按测评结果筛选）</div>\`;
  if (!myPath.length) {`);

rep('map-noquiz-close',
`      html += mapNodeHtml(c, { isCurrent: i === currentIdx });
      if (i < myPath.length - 1) html += \`<div class="map-connector"></div>\`;
    });
  }
  html += \`</div>\`;

  // ---- 已达标·免修 card ----`,
`      html += mapNodeHtml(c, { isCurrent: i === currentIdx });
      if (i < myPath.length - 1) html += \`<div class="map-connector"></div>\`;
    });
  }
  html += \`</div>\`;
  }

  // ---- 已达标·免修 card ----`);

/* ---------- 9. 账号页：打码 + 测评阶段 ---------- */
rep('acct-phone-mask',
`function renderAccountPage(){
  var s = getSessionSafe() || {};
  var rl = ROLES[S.role] || null;`,
`function maskPhone4(p){
  p = String(p || '');
  if (p.length < 7) return p || '—';
  return p.slice(0, 3) + '****' + p.slice(-4);
}
function maskRedeemCode(c){
  c = String(c || '');
  if (c.length <= 8) return c || '—';
  return c.slice(0, 6) + '****' + c.slice(-4);
}
function renderAccountPage(){
  var s = getSessionSafe() || {};
  var rl = ROLES[S.role] || null;`);

rep('acct-phone-row',
`    ['手机号', s.phone || '—'],`,
`    ['手机号', s.phone ? maskPhone4(s.phone) : '—'],`);

rep('acct-code-mask',
`<span style="font-weight:600;">\${escHtml(c.code || '—')}</span>`,
`<span style="font-weight:600;">\${escHtml(maskRedeemCode(c.code))}</span>`);

rep('acct-hist-phase',
`    hist.slice(0, 20).forEach(function(r){`,
`    hist.slice(0, 20).forEach(function(r, ri){`);

rep('acct-hist-phase2',
`      var phase = r.phase === 'pre' ? '前测' : r.phase === 'post' ? '后测' : '';`,
`      /* v253：没有期次的记录不再一律标「后测」，按第 N 次标注 */
      var phase = r.phase === 'pre' ? '前测' : (r.cycleId && r.phase === 'post' ? '后测' : '第 ' + (hist.length - ri) + ' 次');`);

/* ---------- 写文件 ---------- */
if (miss.length) {
  console.error('❌ 有替换未命中唯一位置：\n  ' + miss.join('\n  '));
  process.exit(1);
}
fs.writeFileSync(OUT, s, 'utf8');
console.log('OK app.v189.js', s.length, 'B');

/* ---------- app.html：引用 + 移动端样式 ---------- */
let html = fs.readFileSync(path.join(ROOT, 'app.html'), 'utf8');
const nRef = html.split('app.v188.js?v=249').length - 1;
if (nRef !== 2) { console.error('❌ app.html 引用命中 ' + nRef + ' 次'); process.exit(1); }
html = html.split('app.v188.js?v=249').join('app.v189.js?v=253');
if (!html.includes('id="v253-mobile"')) {
  const css = `
<style id="v253-mobile">
  @media(max-width:640px){
    .course-card{flex-wrap:wrap;row-gap:8px;gap:8px 10px;align-items:flex-start;padding:12px;}
    .course-card > div[style*="flex:1"]{flex:1 1 calc(100% - 54px)!important;min-width:0!important;}
    .course-card > span{margin-left:0!important;}
    .course-card .course-title{white-space:normal!important;word-break:break-word;line-height:1.45;}
  }
</style>
</head>`;
  const i = html.indexOf('</head>');
  if (i < 0) { console.error('❌ app.html 未找到 </head>'); process.exit(1); }
  html = html.slice(0, i) + css + html.slice(i + '</head>'.length);
}
fs.writeFileSync(path.join(ROOT, 'app.html'), html, 'utf8');
console.log('OK app.html refs -> app.v189.js?v=253, mobile css added');
console.log('DONE');
