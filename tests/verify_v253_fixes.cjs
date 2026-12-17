#!/usr/bin/env node
/* v253 回归：平台学员端链路 + 人资课程内容/测评效度
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v253_fixes.cjs
   （默认 http://127.0.0.1:8777；线上验收传 https://aidax.cn）
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const SHOTS = path.join(__dirname, '..', 'review_student_hr_20261215', 'shots');
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ONLINE = /aidax\.cn/.test(BASE);
const { provision } = require('./lib/course_auth_fixture.cjs');
const seedAuth = ({ session, jwt, redeem }) => { try { localStorage.setItem('ai_training_session', JSON.stringify(session)); localStorage.setItem('aidax_cloud_jwt', jwt); localStorage.setItem('aidax_redeem', JSON.stringify(redeem)); } catch (e) {} };
const initScript = () => {
  try {
    const s = { user: '测试学员', name: '测试学员', role: 'learner', company: '测试智能制造有限公司', phone: '13800001215', loginId: 'stu_test253', loginType: 'user', verified: true };
    localStorage.setItem('ai_training_session', JSON.stringify(s));
    localStorage.setItem('aidax_last_scene::user:stu_test253', JSON.stringify({ role: 'hr', industry: 'mfg', course: 'hr', at: Date.now() }));
    localStorage.setItem('aidax_quiz_results', JSON.stringify([{
      id: 'q_test253', ts: Date.now(), owner: 'user:stu_test253', ownerKey: 'user:stu_test253',
      industry: 'mfg', role: 'hr', dims: { prompt: 2, tools: 2, data: 1, content: 2, dev: 1, workflow: 2, security: 2, strategy: 1 },
      composite: 55, adaptive: 50, base: 70, phase: 'post', cycleId: ''
    }]));
  } catch (e) {}
};

(async () => {
  const authFix = ONLINE ? await provision() : null;
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    /* ================= A. 平台学员端 ================= */
    let ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(initScript);
    let p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(2500);

    // A1 重登/刷新后场景恢复 + 续学入口
    const a1 = await p.evaluate(() => ({
      view: S.view, role: S.role, ind: S.industry, course: S._entryCourse,
      hasLast: document.body.innerText.includes('上次在学'),
      txt: document.body.innerText.replace(/\s+/g, ' ').slice(0, 220)
    }));
    ck('A1 刷新后恢复上次场景（role/行业/课程）', a1.role === 'hr' && a1.ind === 'mfg' && a1.course === 'hr', JSON.stringify(a1).slice(0, 200));
    ck('A1 入口页显示「上次在学」续学条', a1.hasLast, a1.txt.slice(0, 120));

    // A2 从落库 quiz_results 识别已测 + 仪表盘区分必修/选修
    const a2 = await p.evaluate(() => {
      S.goDashboard();
      return { view: S.view, hasQuiz: hasQuiz(), txt: document.body.innerText.replace(/\s+/g, ' ').slice(0, 900) };
    });
    await p.waitForTimeout(500);
    const a2b = await p.evaluate(() => document.body.innerText.replace(/\s+/g, ' ').slice(0, 900));
    ck('A2 hasQuiz() 从历史记录回填为 true', a2.hasQuiz === true, JSON.stringify({ view: a2.view, hasQuiz: a2.hasQuiz }));
    ck('A2 仪表盘不再显示「未做过能力测评」', !/你还没做过能力测评/.test(a2b) && /必修/.test(a2b), a2b.slice(0, 160));

    // A3 基础卷入口：从零进入不再「共 0 道题库」，可开始 10 题
    const a3 = await p.evaluate(async () => {
      /* 线上首访题库要下载（网络慢时可达数十秒）：先等题库就绪再断言，避免把加载中误判成「0 道题库」 */
      for (let i = 0; i < 3; i++) {
        const ok = await new Promise(r => { let done = false; loadQuizBanks(v => { done = true; r(v); }); setTimeout(() => { if (!done) r(false); }, 120000); });
        if (ok) break;
        await new Promise(r => setTimeout(r, 1500));
      }
      S.view = 'quiz'; S.role = 'hr'; S.industry = 'mfg';
      S._baseResult = null; S._baseSkipped = false; S._basePhase = null; S._basePlan = []; S._baseAnswers = [];
      S._selfPhase = null; S._selfResult = null; S._selfSkipped = false; S._quizPlan = []; S._quizAllDone = false;
      S.startQuiz();
      await new Promise(r => setTimeout(r, 1500));
      const intro0 = document.body.innerText.replace(/\s+/g, ' ').slice(0, 260);
      const totalQ = (typeof AI_BASE_QUIZ !== 'undefined' && AI_BASE_QUIZ) ? Object.keys(AI_BASE_QUIZ).reduce((a, k) => a + AI_BASE_QUIZ[k].length, 0) : -1;
      S.baseStart();
      await new Promise(r => setTimeout(r, 1200));
      return { intro0, totalQ, plan: (S._basePlan || []).length, phase: S._basePhase, qText: document.body.innerText.replace(/\s+/g, ' ').slice(0, 260) };
    });
    ck('A3 题库已加载（totalQ>0）', a3.totalQ > 0, 'totalQ=' + a3.totalQ);
    ck('A3 基础卷介绍页不再「共 0 道题库」', !/共 0 道题库/.test(a3.intro0), a3.intro0.slice(0, 120));
    ck('A3 baseStart 生成 10 题并进入答题', a3.plan === 10 && a3.phase === 'active' && /第 1\/10 题/.test(a3.qText), JSON.stringify({ plan: a3.plan, phase: a3.phase }));
    await p.screenshot({ path: path.join(SHOTS, 'v253_A3_base_quiz.png') });

    // A4 自适应首题：注册学员无云端 token 时，不手动 render 也能出题；题对象不带答案
    const a4 = await p.evaluate(async () => {
      await new Promise(res => loadQuizBanks(res));
      S.role = 'hr'; S.industry = 'mfg';
      S._basePhase = 'done'; S._baseResult = { correct: 8, total: 10, pct: 80, perTheme: {} };
      S._selfResult = null; S._selfSkipped = false; S._selfPhase = null;
      S._quizPlan = []; S._quizAllDone = false; S._cloudJwt = '';
      startAdaptiveQuiz(); S.view = 'quiz'; render();
      await new Promise(r => setTimeout(r, 2600));
      const q = S._quizPlan[0] && S._quizPlan[0].q;
      return {
        text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 260),
        loading: /正在抽取本题/.test(document.body.innerText),
        optCount: document.querySelectorAll('[data-action="selectQuizOption"]').length,
        qKeys: q ? Object.keys(q).join(',') : '',
        hasAnswerLeak: !!(q && (q._best !== undefined || q._scores !== undefined || q.best !== undefined || q.scores !== undefined))
      };
    });
    ck('A4 自适应首题自动出题（无「正在抽取本题」常驻）', !a4.loading && a4.optCount >= 2, JSON.stringify({ loading: a4.loading, optCount: a4.optCount }));
    ck('A4 本地兜底题对象不含答案字段', a4.qKeys && !a4.answerLeak, a4.qKeys);
    await p.screenshot({ path: path.join(SHOTS, 'v253_A4_adaptive_first.png') });

    // A4b 去掉题对象 _scores/_best 后，本地兜底题仍能按题面回查判分
    const a4b = await p.evaluate(async () => {
      const t = S._quizPlan[0];
      if (!t) return { err: 'no plan' };
      S._quizStartAt = S._quizStartAt || {}; S._quizStartAt[S.quizIdx] = Date.now() - 30000;
      commitAnswer(S.quizIdx, 0);
      await new Promise(r => setTimeout(r, 500));
      const src = quizLocalSource(t.q);
      return {
        score: t.score, isBest: t.isBest, correctIdx: t.correctIdx,
        srcBest: src ? src.best : undefined,
        mapped: quizMappedScores(t.q),
        planLen: S._quizPlan.length,
        picked: S._quizSelectedStep && S._quizSelectedStep[0]
      };
    });
    ck('A4b 本地兜底题提交后拿到 0–4 分且定位到正确项',
      typeof a4b.score === 'number' && a4b.score >= 0 && a4b.score <= 4 &&
      a4b.correctIdx >= 0 && a4b.correctIdx <= 3 &&
      (a4b.srcBest === undefined || a4b.correctIdx === a4b.srcBest),
      JSON.stringify(a4b));
    ck('A 平台页无 JS 报错', errs.length === 0, errs.join(' | ').slice(0, 200));
    await ctx.close();

    // A5 移动端课程卡：标题列不再被压成竖排
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(initScript);
    p = await ctx.newPage();
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(2000);
    await p.evaluate(() => S.goDashboard());
    await p.waitForTimeout(800);
    const a5 = await p.evaluate(() => {
      const card = document.querySelector('.course-card'); const t = card && card.querySelector('.course-title');
      return {
        w: t ? Math.round(t.getBoundingClientRect().width) : 0,
        h: t ? Math.round(t.getBoundingClientRect().height) : 0,
        cw: card ? Math.round(card.getBoundingClientRect().width) : 0,
        sw: document.documentElement.scrollWidth, iw: innerWidth
      };
    });
    ck('A5 390px 课程卡标题列宽度正常（>120px）', a5.w > 120, JSON.stringify(a5));
    await p.screenshot({ path: path.join(SHOTS, 'v253_A5_mobile_dashboard.png') });
    await ctx.close();

    /* ================= B. 人资课程（v3） ================= */
    ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      try {
        localStorage.setItem('ai_training_session', JSON.stringify({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试智能制造有限公司', phone: '13800001215', loginId: 'stu_test253', loginType: 'user', verified: true }));
        localStorage.setItem('aidax_last_scene::user:stu_test253', JSON.stringify({ role: 'hr', industry: 'mfg', course: 'hr', at: Date.now() }));
      } catch (e) {}
    });
    if (authFix) await ctx.addInitScript(seedAuth, authFix);
    p = await ctx.newPage();
    const cerrs = []; p.on('pageerror', e => cerrs.push(e.message));
    await p.goto(BASE + '/course_hr_deep.html?m=M0', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof COURSE !== 'undefined' && typeof QUIZ_BANK !== 'undefined' && typeof QUIZ !== 'undefined', null, { timeout: 60000 });
    await p.waitForTimeout(1500);
    const b1 = await p.evaluate(() => {
      const all = []; COURSE.modules.forEach(m => m.units.forEach(u => all.push(u)));
      const todo = all.filter(u => u.step === 'todo'), spar = all.filter(u => u.step === 'spar');
      const genRe = /^【[^】]+】\n[^\n]+\n1｜______\n2｜______\n3｜______\n____________$/;
      const pptBad = all.filter(u => {
        const p = u.ppt || {};
        return !p.method || /…$/.test(p.method) || /…$/.test(p.case) || /…$/.test(p.demo) || p.case === (u.deliverable || {}).name || p.demo === (u.deliverable || {}).name;
      });
      const qdist = [0, 0, 0, 0, 0]; Object.keys(QUIZ_BANK).forEach(k => QUIZ_BANK[k].forEach(q => qdist[q.a]++));
      const qzdist = [0, 0, 0, 0, 0]; Object.keys(QUIZ).forEach(k => QUIZ[k].forEach(q => qzdist[q.a]++));
      let whyDash = 0, whyMid = 0;
      Object.keys(QUIZ_BANK).forEach(k => QUIZ_BANK[k].forEach(q => { if (/---\s*$/.test(q.why || '')) whyDash++; if (/---/.test(q.why || '')) whyMid++; }));
      Object.keys(QUIZ).forEach(k => QUIZ[k].forEach(q => { if (/---\s*$/.test(q.why || '')) whyDash++; }));
      return {
        n: all.length,
        pptBad: pptBad.map(u => u.id),
        genTpl: todo.filter(u => genRe.test(u.template || '')).length,
        todoN: todo.length,
        sparN: spar.filter(u => u.spar && u.spar.role && u.spar.persona && Array.isArray(u.spar.mustAsk) && u.spar.mustAsk.length >= 3).length,
        rubSmall: todo.filter(u => !Array.isArray(u.rubric) || u.rubric.length < 2).map(u => u.id),
        qdist, qzdist, whyDash, whyMid,
        allB: (function () { let pass = 0; Object.keys(QUIZ).forEach(k => { const c = QUIZ[k].filter(q => q.a === 1).length; if (c / QUIZ[k].length >= 0.6) pass++; }); return pass; })()
      };
    });
    ck('B1 64 单元讲义三栏已重写（无截断/无=交付物名）', b1.pptBad.length === 0, JSON.stringify(b1.pptBad));
    ck('B1 做单元无通用四行骨架（0/16）', b1.genTpl === 0, 'gen=' + b1.genTpl + '/' + b1.todoN);
    ck('B1 16 个陪练单元均有 spar(role/persona/3问)', b1.sparN === 16, 'spar=' + b1.sparN);
    ck('B1 做单元 rubric 均 ≥2 条', b1.rubSmall.length === 0, b1.rubSmall.join(','));
    ck('B1 理解题答案位置均衡（48/48/48/48）', b1.qdist.slice(0, 4).every(x => x === 48), JSON.stringify(b1.qdist));
    ck('B1 模块测验答案位置均衡（8/8/8/8）', b1.qzdist.slice(0, 4).every(x => x === 8), JSON.stringify(b1.qzdist));
    ck('B1 「全选 B」能蒙过的模块测验 <=1/8', b1.allB <= 1, 'pass=' + b1.allB);
    ck('B1 why 尾部 --- 已清理', b1.whyDash === 0, 'end=' + b1.whyDash + ' mid=' + b1.whyMid);

    // B2 陪练判定：无依据/无边界不可通过
    const b2 = await p.evaluate(() => {
      const f = findUnit('M0U7'); const u = f.u;
      const sp = sparOf(u);
      return { role: sp.role, mustAsk: sp.mustAsk.length };
    });
    ck('B2 陪练角色取显式 spar（业务总监）', b2.role === '业务总监' && b2.mustAsk >= 3, JSON.stringify(b2));

    // B3 演示单元「▶ 跑一遍」走真实模型（预算重试）
    const b3 = await p.evaluate(async () => {
      openUnit('M0U3');
      if (typeof setWatched === 'function') setWatched('M0U3');
      await new Promise(r => setTimeout(r, 800));
      if (CHECK && CHECK.idx === 0) { CHECK.idx = 1; renderCheckpoint(); }
      await new Promise(r => setTimeout(r, 600));
      try { await runWb('M0U3'); } catch (e) { return { err: String(e).slice(0, 160) }; }
      const out = (document.getElementById('wb-out') || {}).innerText || '';
      const a = actsOf('M0U3');
      return {
        len: out.length, ran: a.ran === 1,
        head: out.replace(/\s+/g, ' ').slice(0, 200),
        isSkeleton: /方法骨架|本地规则引擎/.test(out), isFail: /模型调用失败/.test(out)
      };
    });
    ck('B3 演示单元拿到模型正文（非骨架/非失败）', b3.len > 80 && !b3.isSkeleton && !b3.isFail && b3.ran, JSON.stringify(b3).slice(0, 220));
    await p.screenshot({ path: path.join(SHOTS, 'v253_B3_demo_run.png') });
    ck('B 课程页无 JS 报错', cerrs.length === 0, cerrs.join(' | ').slice(0, 200));
    await ctx.close();
  } catch (e) {
    ck('执行异常', false, String(e && e.stack || e).slice(0, 300));
  } finally {
    await browser.close();
    if (authFix) await authFix.cleanup();
  }
  const bad = results.filter(r => !r.ok);
  console.log('\n===== v253 回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：' + bad.map(b => b.name).join('；')); process.exitCode = 1; }
})();
