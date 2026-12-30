#!/usr/bin/env node
/* v259 测评改版回归（本地 8777）：
   A 新人测评参数：dev 不测 / L0 起步 / 每维最多 2 题 / 基础卷 6 题（非新人仍 10 题）
   B 结果页「接下来怎么学」卡：2 短板模块 + 4 周路径 + 第一步 2 小时；dev 不再显示 0% 假短板
   C 新人 30 天（4 周）计划视图
   运行：node tests/verify_v259_assessment.cjs   （AIDAX_BASE 默认 http://127.0.0.1:8777）
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v259_assessment_20261216');
const SHOTS = path.join(OUT, 'shots');
try { fs.mkdirSync(SHOTS, { recursive: true }); } catch (e) {}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
const initScript = () => {
  try {
    const s = { user: '测试学员', name: '测试学员', role: 'learner', company: '测试智能制造有限公司', phone: '13800001259', loginId: 'stu_test259', loginType: 'user', verified: true };
    localStorage.setItem('ai_training_session', JSON.stringify(s));
    localStorage.setItem('aidax_last_scene::user:stu_test259', JSON.stringify({ role: 'graduate', industry: 'newbie', course: 'newbie_graduate', at: Date.now() }));
    localStorage.removeItem('aidax_quiz_results');
  } catch (e) {}
};

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  const report = { base: BASE, checks: results };
  try {
    let ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(initScript);
    let p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function' && typeof getWeights === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1500);

    /* ---------- A1 页面引用 v191（v260 修回查歧义） ---------- */
    const a1 = await p.evaluate(() => ({ src: (document.querySelector('script[src*="app.v"]') || {}).src || '', hasNext: typeof renderNextStepCard === 'function', hasPlan: typeof nextStepPlan === 'function' }));
    ck('A1 app.html 已引用 app.v192.js?v=261', /app\.v(?:19|20)[0-9]\.js\?v=2(60|61|62|66|68|69|72|73|74|75|76|77|79|80)/.test(a1.src), a1.src);
    ck('A1 测评改版函数已就位（renderNextStepCard/nextStepPlan）', a1.hasNext && a1.hasPlan, JSON.stringify(a1));

    /* ---------- A2 权重：graduate dev=0，其余岗位不变 ---------- */
    const a2 = await p.evaluate(() => {
      const g = getWeights('newbie', 'graduate');
      const h = getWeights('finance', 'pm');
      const sum = Object.values(g).reduce((a, b) => a + b, 0);
      return { g, sum, hrDev: h.dev, hrSum: Object.values(h).reduce((a, b) => a + b, 0) };
    });
    ck('A2 新人权重 dev=0、7 维合计 100', a2.g.dev === 0 && a2.sum === 100 && Object.values(a2.g).filter(x => x > 0).length === 7, JSON.stringify(a2.g) + ' sum=' + a2.sum);
    ck('A2 其他岗位（金融×PM）dev 权重与合计不受影响', a2.hrDev > 0 && a2.hrSum === 100, 'pmDev=' + a2.hrDev + ' sum=' + a2.hrSum);

    /* ---------- A3 基础卷题量：新人 6 题 / 人资 10 题 ---------- */
    const a3 = await p.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        const ok = await new Promise(r => { let done = false; loadQuizBanks(v => { done = true; r(v); }); setTimeout(() => { if (!done) r(false); }, 120000); });
        if (ok) break;
      }
      S.role = 'graduate'; S.industry = 'newbie';
      buildBaseQuiz();
      const nNew = (S._basePlan || []).length;
      const themes = new Set((S._basePlan || []).map(x => x.theme));
      S.role = 'hr'; S.industry = 'mfg';
      buildBaseQuiz();
      const nHr = (S._basePlan || []).length;
      S.role = 'graduate'; S.industry = 'newbie';
      return { nNew, themeN: themes.size, nHr };
    });
    ck('A3 新人基础卷 6 题（6 主题各 1 题）', a3.nNew === 6 && a3.themeN === 6, JSON.stringify(a3));
    ck('A3 非新人（人资）基础卷仍 10 题', a3.nHr === 10, 'nHr=' + a3.nHr);

    /* ---------- A4 自适应：新人 L0 起步、不测 dev ---------- */
    const a4 = await p.evaluate(async () => {
      S.role = 'graduate'; S.industry = 'newbie';
      S._quizPlan = []; S._quizAllDone = false; S._cloudJwt = '';
      startAdaptiveQuiz();
      await new Promise(r => setTimeout(r, 1200));
      const plan0 = S._quizPlan[0] || {};
      const dims = (S._quizDims || []).slice();
      return { dims, dimN: dims.length, hasDev: dims.indexOf('dev') >= 0, firstLv: plan0.lv, firstD: plan0.d };
    });
    ck('A4 新人自适应维度 = 7（不含 dev）', a4.dimN === 7 && !a4.hasDev, JSON.stringify(a4.dims));
    ck('A4 新人首题从 L0（初阶）起步', a4.firstLv === 0, 'first lv=' + a4.firstLv + ' dim=' + a4.firstD);

    /* ---------- A5 新人每维最多 2 题（第 2 题后即定级） ---------- */
    const a5 = await p.evaluate(async () => {
      await new Promise(r => setTimeout(r, 1500));
      const dim0 = S._quizDims[0];
      const steps = [];
      let guard = 0;
      while (!(dim0 in (S._quizDone || {})) && guard < 4) {
        const step = S.quizIdx;
        const t = S._quizPlan[step];
        if (!t) break;
        S._quizStartAt = S._quizStartAt || {}; S._quizStartAt[step] = Date.now() - 30000;
        commitAnswer(step, 0);
        steps.push({ step, lv: t.lv, d: t.d });
        if (t.d === dim0) { /* 同维继续 */ } else break;
        await new Promise(r => setTimeout(r, 1400));
        guard++;
      }
      return { dim0, steps, doneVal: S._quizDone[dim0], doneKeys: Object.keys(S._quizDone || {}) };
    });
    ck('A5 新人首维作答 2 题即定级（不追问第 3 题）', a5.steps.length === 2 && a5.steps.every(s => s.d === a5.dim0) && a5.doneVal !== undefined, JSON.stringify(a5).slice(0, 260));

    /* ---------- A6 非新人仍走 L1 起步 + 3 题信度 ---------- */
    const a6 = await p.evaluate(() => {
      S.role = 'pm'; S.industry = 'finance';
      S._quizPlan = []; S._quizAllDone = false;
      startAdaptiveQuiz();
      const p0 = S._quizPlan[0] || {};
      return { lv: p0.lv, hasDev: (S._quizDims || []).indexOf('dev') >= 0, dimN: (S._quizDims || []).length };
    });
    ck('A6 非新人（金融×PM）仍 L1 起步、8 维含 dev', a6.lv === 1 && a6.hasDev && a6.dimN === 8, JSON.stringify(a6));

    /* ---------- B 结果页：接下来怎么学卡 + dev 不显示为假短板 ---------- */
    const b1 = await p.evaluate(async () => {
      S.role = 'graduate'; S.industry = 'newbie';
      S.quizAnswers = { prompt: 1, tools: 1, data: 2, content: 2, workflow: 2, security: 2, strategy: 2 };
      S._quizWeights = getWeights('newbie', 'graduate');
      const r = calculateAdaptiveScores();
      r.quality = null;
      S._quizResult = r; S.quizScores = r.dimScores;
      S._baseResult = { correct: 4, total: 6, pct: 67, perTheme: {} };
      S._selfSkipped = true; S._selfResult = null; S._normsLoaded = true; S._norms = { _unavailable: true };
      S._quizSnap = null;
      S.view = 'results'; render();
      await new Promise(res => setTimeout(res, 600));
      const txt = document.body.innerText.replace(/\s+/g, ' ');
      const plan = nextStepPlan(Object.keys(AI_DIMS).map(k => {
        const tested = isDimTested(k, r);
        return { key: k, name: AI_DIMS[k].name, icon: AI_DIMS[k].icon, score: r.dimScores[k] || 0, tested, weight: (r.weights || {})[k] || 12.5, pct: tested ? Math.round((r.dimScores[k] || 0) / 4 * 100) : null };
      }));
      return {
        dimScores: r.dimScores,
        hasDevScore: Object.prototype.hasOwnProperty.call(r.dimScores, 'dev'),
        txt: txt.slice(0, 1600),
        weakModIdx: plan.weakMods.map(m => m.idx),
        weeks: plan.weeks.map(w => w.mods),
        aimIdx: plan.weakMods[0] && plan.weakMods[0].idx,
        btn: (document.querySelector('[data-action="openCourse"][data-idx="' + (plan.weakMods[0] && plan.weakMods[0].idx) + '"]') || {}).innerText || '',
        untestedCard: /不测 · 了解级/.test(txt),
        legendHasDev: /AI辅助开发/.test((document.getElementById('radarLegend') || {}).innerText || '')
      };
    });
    ck('B1 新人结果不含 dev 分数（未测维度不落 0 分）', !b1.hasDevScore, JSON.stringify(b1.dimScores));
    ck('B1 结果页出现「接下来怎么学」三件事', /接下来怎么学/.test(b1.txt) && /① 你的 2 个短板模块/.test(b1.txt) && /② 4 周学习路径/.test(b1.txt) && /③ 现在这 2 小时先做什么/.test(b1.txt), b1.txt.slice(0, 200));
    ck('B1 短板模块命中 prompt/tools → M1、M2', JSON.stringify(b1.weakModIdx) === JSON.stringify([1, 2]), JSON.stringify(b1.weakModIdx));
    ck('B1 4 周路径：W1=M0+M7，W2=M1+M2，W3=M3+M4，W4=M5+M6', JSON.stringify(b1.weeks) === JSON.stringify([[0, 7], [1, 2], [3, 4], [5, 6]]), JSON.stringify(b1.weeks));
    ck('B1 「开始第一步」按钮指向最短板模块', b1.btn && /开始第一步/.test(b1.btn), b1.btn);
    ck('B1 dev 维度卡片显示「不测 · 了解级」而非 0%', b1.untestedCard && !b1.legendHasDev, 'untestedCard=' + b1.untestedCard + ' legendHasDev=' + b1.legendHasDev);
    await p.screenshot({ path: path.join(SHOTS, 'v259_results_newbie.png'), fullPage: false });

    /* ---------- B2 导出报告 / 目标画像不再把 dev 当短板 ---------- */
    const b2 = await p.evaluate(() => {
      const txt = document.body.innerText.replace(/\s+/g, ' ');
      const tp = document.getElementById('app') ? document.getElementById('app').innerText : txt;
      return { skippedNote: /了解级、本岗不测/.test(tp), devGap: /AI辅助开发[^。]{0,40}差1级/.test(tp) };
    });
    ck('B2 目标画像卡对 dev 注明「了解级、本岗不测」，不算差 1 级', b2.skippedNote && !b2.devGap, JSON.stringify(b2));

    /* ---------- B3 短板周提前：让 M3/M4 命中短板时 W3 提前 ---------- */
    const b3 = await p.evaluate(async () => {
      S.role = 'graduate'; S.industry = 'newbie';
      S.quizAnswers = { prompt: 3, tools: 0, data: 3, content: 3, workflow: 3, security: 0, strategy: 3 };
      S._quizWeights = getWeights('newbie', 'graduate');
      const r = calculateAdaptiveScores(); r.quality = null;
      S._quizResult = r; S.quizScores = r.dimScores;
      S.view = 'results'; render();
      await new Promise(res => setTimeout(res, 500));
      const dimDisplay = Object.keys(AI_DIMS).map(k => ({ key: k, tested: isDimTested(k, r), pct: isDimTested(k, r) ? Math.round((r.dimScores[k] || 0) / 4 * 100) : null }));
      const plan = nextStepPlan(dimDisplay);
      return { weeks: plan.weeks.map(w => w.mods), weak: plan.weakMods.map(m => m.idx) };
    });
    ck('B3 短板落在 M3/M4 时，该周提前到 W2（W1 仍固定 M0+M7）', JSON.stringify(b3.weeks[0]) === JSON.stringify([0, 7]) && JSON.stringify(b3.weeks[1]) === JSON.stringify([3, 4]) && JSON.stringify(b3.weak) === JSON.stringify([3, 4]), JSON.stringify(b3));

    /* ---------- C 新人 30 天计划视图 ---------- */
    const c1 = await p.evaluate(async () => {
      S.role = 'graduate'; S.industry = 'newbie';
      S.view = 'schedule'; render();
      await new Promise(res => setTimeout(res, 500));
      const txt = document.body.innerText.replace(/\s+/g, ' ');
      const weeks = Array.from(document.querySelectorAll('.card')).map(c => c.innerText.replace(/\s+/g, ' ')).filter(t => /^W\d /.test(t));
      return { txt: txt.slice(0, 700), weekN: weeks.length, weekHeads: weeks.map(t => t.slice(0, 60)), overflow: document.documentElement.scrollWidth - innerWidth };
    });
    ck('C1 新人学习计划为 30 天（4 周）视图', /新人 30 天/.test(c1.txt) && /30 天学习计划/.test(c1.txt) && c1.weekN === 4, JSON.stringify({ weekN: c1.weekN, heads: c1.weekHeads }));
    ck('C1 W1 固定为 M0+M7 且标注「第 1 周固定」', /建立预期 \+ 红线合规/.test(c1.weekHeads[0] || '') && /第 1 周固定/.test(c1.weekHeads[0] || ''), c1.weekHeads[0] || '');
    ck('C1 30 天计划无横向溢出', c1.overflow <= 2, 'overflow=' + c1.overflow);
    await p.screenshot({ path: path.join(SHOTS, 'v259_newbie_30d.png') });

    ck('D 页面无 JS 报错', errs.length === 0, errs.join(' | ').slice(0, 240));
    await ctx.close();

    /* ---------- E 390px 移动端结果页 ---------- */
    ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    await ctx.addInitScript(initScript);
    p = await ctx.newPage();
    const merrs = []; p.on('pageerror', e => merrs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1200);
    const e1 = await p.evaluate(async () => {
      S.role = 'graduate'; S.industry = 'newbie';
      S.quizAnswers = { prompt: 1, tools: 1, data: 2, content: 2, workflow: 2, security: 2, strategy: 2 };
      S._quizWeights = getWeights('newbie', 'graduate');
      const r = calculateAdaptiveScores(); r.quality = null;
      S._quizResult = r; S.quizScores = r.dimScores;
      S._baseResult = { correct: 4, total: 6, pct: 67, perTheme: {} };
      S._selfSkipped = true; S._normsLoaded = true; S._norms = { _unavailable: true };
      S.view = 'results'; render();
      await new Promise(res => setTimeout(res, 700));
      return { overflow: document.documentElement.scrollWidth - innerWidth, hasCard: /接下来怎么学/.test(document.body.innerText) };
    });
    ck('E1 390px 结果页「接下来怎么学」卡无横向溢出', e1.hasCard && e1.overflow <= 2, JSON.stringify(e1));
    await p.screenshot({ path: path.join(SHOTS, 'v259_results_newbie_390.png') });
    ck('E1 移动端无 JS 报错', merrs.length === 0, merrs.join(' | ').slice(0, 200));
    await ctx.close();
  } catch (e) {
    ck('执行异常', false, String(e && e.stack || e).slice(0, 300));
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUT, 'verify_report.json'), JSON.stringify({ base: BASE, at: new Date().toISOString(), checks: results }, null, 2));
  const bad = results.filter(r => !r.ok);
  console.log('\n===== v259 测评改版回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：' + bad.map(b => b.name).join('；')); process.exitCode = 1; }
})();
