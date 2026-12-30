#!/usr/bin/env node
/* v261 回归：交付物评审改必修 + 陪练 AI rubric 判定 + 入学员档案
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v261_deliverable_review.cjs
   覆盖：9 门课程版本/函数、3 门代表课（新人/人资/dev）必修门禁、AI 判 3 条、本地兜底、
         修改产出后评审失效、账号档案回写、主站导出报告显示评审记录。
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v261_deliverable_20261216');
const SHOTS = path.join(OUT, 'shots');
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const ONLINE = /aidax\.cn/.test(BASE);
const { provision } = require('./lib/course_auth_fixture.cjs');
const seedAuth = ({ session, jwt, redeem }) => { try { localStorage.setItem('ai_training_session', JSON.stringify(session)); localStorage.setItem('aidax_cloud_jwt', jwt); localStorage.setItem('aidax_redeem', JSON.stringify(redeem)); } catch (e) {} };
const COURSES = [
  ['course_newbie_deep.html', 'course_newbie_deep.v194.js', 'newbie_grad'],
  ['course_hr_deep.html', 'course_hr_deep.v5.js', 'hr'],
  ['course_dev_deep.html', 'course_dev_deep.v9.js', 'dev_deep']
];
const ALL = [
  ['course_hr_deep.html', 'course_hr_deep.v5.js'], ['course_mkt_deep.html', 'course_mkt_deep.v10.js'],
  ['course_fde_internal_deep.html', 'course_fde_internal_deep.v255.js'],
  ['course_finance_pm_deep.html', 'course_finance_pm_deep.v194.js'],
  ['course_newbie_deep.html', 'course_newbie_deep.v194.js'],
  ['course_retail_pm_deep.html', 'course_retail_pm_deep.v193.js'],
  ['course_auto_ai_pm_deep.html', 'course_auto_ai_pm_deep.v195.js'],
  ['course_fde_deep.html', 'course_fde_deep.v28.js'],
  ['course_dev_deep.html', 'course_dev_deep.v9.js']
];
const WORK = '1. 场景：客服工单分类接口，日均 2 万条，人工分单耗时 40 分钟/批。\n'
  + '2. 方案：按 rubric 的三条验收口径逐条实现，先用 200 条标注样本做回归，准确率不足 90% 则回退人工复核。\n'
  + '3. 依据：以工单系统导出字段和抽检记录为准，结果写进测试报告并注明样本量。\n'
  + '4. 责任边界：模型只给分类建议，最终改派与人审由值班主管签字，指标异常时按回滚开关切回旧流程。';
const initScript = () => {
  try {
    const s = { user: '测试学员', name: '测试学员', role: 'learner', company: '测试智能制造有限公司', phone: '13800001301', loginId: 'stu_test261', loginType: 'user', verified: true };
    localStorage.setItem('ai_training_session', JSON.stringify(s));
    localStorage.setItem('aidax_last_scene::user:stu_test261', JSON.stringify({ role: 'hr', industry: 'mfg', course: 'hr', at: Date.now() }));
  } catch (e) {}
};
const AI_JSON = JSON.stringify({
  items: [
    { name: '结构完整', score: 88, note: '四段结构齐，缺验收口径的具体阈值' },
    { name: '有据可依', score: 80, note: '给了样本量与来源，未写统计区间' },
    { name: '可执行', score: 78, note: '责任边界清楚，回滚步骤需补触发人' }
  ],
  score: 82, verdict: '通过',
  tips: ['补上准确率不低于 90% 的统计区间', '写明样本导出时间窗', '给回滚开关指定触发人和审批人']
});

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const authFix = ONLINE ? await provision() : null;
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    /* A. 9 门版本 + 函数 */
    const ctxA = await browser.newContext();
    await ctxA.addInitScript(initScript);
    const pA = await ctxA.newPage();
    const errsA = []; pA.on('pageerror', e => errsA.push(e.message));
    await pA.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await pA.waitForFunction(() => typeof S !== 'undefined', null, { timeout: 30000 });
    ck('A0 主站引用 app.v193.js?v=262', /app\.v(?:19|20)[0-9]\.js\?v=2(60|61|62|66|68|69|72|73|74|75|76|77|79|80)/.test((await pA.evaluate(() => (document.querySelector('script[src*="app.v"]') || {}).src || ''))));
    for (const [html, js] of ALL) {
      const r = await pA.evaluate(async ({ html, js }) => {
        try {
          const t = await fetch('./' + html, { cache: 'no-store' }).then(x => x.text());
          return { has: t.includes('./js/' + js), head: t.slice(0, 80) };
        } catch (e) { return { err: String(e) }; }
      }, { html, js });
      ck('A ' + html + ' 引用 ' + js, r.has === true, JSON.stringify(r).slice(0, 120));
    }
    await ctxA.close();

    /* B/C. 代表课的必修门禁与 AI 判定 */
    for (const [html, js, cidPrefix] of COURSES) {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      await ctx.addInitScript(initScript);
      if (authFix) await ctx.addInitScript(seedAuth, authFix);
      const p = await ctx.newPage();
      const errs = []; p.on('pageerror', e => errs.push(e.message));
      await p.goto(BASE + '/' + html, { waitUntil: 'domcontentloaded', timeout: 90000 });
      await p.waitForFunction(() => typeof COURSE !== 'undefined' && typeof runAiReview === 'function', null, { timeout: 30000 });
      await p.waitForTimeout(1200);
      const tag = html.replace(/\.html$/, '');

      const ver = await p.evaluate(js => ({ src: Array.from(document.querySelectorAll('script[src]')).map(x => x.src).join('|'), authVer: (window.AX_COURSE_AUTH || {}).version || '', mode: (window.AX_COURSE_AUTH || {}).mode || '', injected: document.querySelectorAll('script[data-course-auth="v268"]').length, has: typeof runAiReview === 'function' && typeof buildReviewPrompt === 'function' }), js);
      ck(tag + ' B1 新版引擎就位', (ver.src.indexOf(js) >= 0 || ver.authVer === js || (ver.mode === 'server' && ver.injected === 1)) && ver.has, JSON.stringify(ver).slice(0, 180));

      const init = await p.evaluate(work => {
        const g = document.getElementById('ax-gate'); if (g) g.remove();
        const u = COURSE.modules.flatMap(m => m.units).find(x => x.step === 'todo');
        if (!u) return { err: 'no todo' };
        openUnit(u.id); setWatched(u.id);
        setAct(u.id, 'work', work);
        const r = computeUnit(u.id);
        return { uid: u.id, ok: r.ok, blockers: r.blockers || [], rub: (u.rubric || []).slice(0, 3), delivRub: ((u.deliverable || {}).rubric || []).slice(0, 3) };
      }, WORK);
      ck(tag + ' B2 未评审时「我要做」不能结算', init.ok === false && init.blockers.some(x => /交付物评审/.test(x)), JSON.stringify(init).slice(0, 220));

      const modal = await p.evaluate(uid => {
        openScore(uid);
        const box = document.getElementById('art-box');
        const checks = box.querySelectorAll('.rv-self').length;
        const ta = document.getElementById('score-ta');
        return { checks: checks, prefilled: !!ta && ta.value.length > 20, title: box.innerText.slice(0, 80) };
      }, init.uid);
      ck(tag + ' B3 评审弹窗有 ≥2 条自检并带入终稿', modal.checks >= 2 && modal.prefilled, JSON.stringify(modal).slice(0, 200));

      const ai = await p.evaluate(async ({ uid, json }) => {
        const checks = Array.from(document.querySelectorAll('#art-modal .rv-self'));
        checks.slice(0, 2).forEach(x => { x.checked = true; });
        const real = llmChat;
        window.__lastPrompt = '';
        window.llmChat = async function (msgs) {
          window.__lastPrompt = JSON.stringify(msgs);
          return json;
        };
        const rec = await runAiReview(uid);
        window.llmChat = real;
        const r = computeUnit(uid);
        return {
          rec: rec && { score: rec.score, source: rec.source, ok: rec.ok, n: (rec.items || []).length, tips: (rec.tips || []).length, verdict: rec.verdict },
          stored: (prog.reviews || {})['u_' + uid] || null,
          scores: (prog.scores || {})['u_' + uid],
          final: { ok: r.ok, score: r.score, blocked: r.blockers || [] },
          promptOk: /机器可读输出/.test(window.__lastPrompt) && /score/.test(window.__lastPrompt) && /rubric/.test(window.__lastPrompt),
          html: (document.getElementById('rv-out') || {}).innerText || ''
        };
      }, { uid: init.uid, json: AI_JSON });
      ck(tag + ' C1 陪练 AI 判 3 条 rubric + 2–3 条改法', ai.rec && ai.rec.source === 'ai' && ai.rec.score === 82 && ai.rec.n === 3 && ai.rec.tips === 3 && ai.rec.ok === true, JSON.stringify(ai.rec));
      ck(tag + ' C2 评审分与结论写入学员档案', !!ai.stored && ai.scores === 82 && /通过/.test(ai.html), JSON.stringify({ stored: !!ai.stored, scores: ai.scores, head: ai.html.slice(0, 100) }));
      ck(tag + ' C3 AI 评审通过后单元可结算', ai.final.ok === true && ai.final.score >= 60, JSON.stringify(ai.final).slice(0, 200));
      ck(tag + ' C4 评审指令携带 rubric 与机器可读输出要求', ai.promptOk === true);

      const stale = await p.evaluate(({ uid, work }) => {
        setAct(uid, 'work', work + '\n5. 补充：按本周复盘更新口径。');
        const r = computeUnit(uid);
        return { ok: r.ok, blocked: (r.blockers || []).join('；') };
      }, { uid: init.uid, work: WORK });
      ck(tag + ' C5 改产出后旧评审失效，需重新判定', stale.ok === false && /交付物评审/.test(stale.blocked), JSON.stringify(stale).slice(0, 200));

      const local = await p.evaluate(async ({ uid, work }) => {
        setAct(uid, 'work', work);
        const real = llmChat;
        window.llmChat = async function () { throw new Error('模拟 AI 未连接'); };
        const rec = await runAiReview(uid);
        window.llmChat = real;
        return rec && { source: rec.source, score: rec.score, n: (rec.items || []).length, ok: rec.ok };
      }, { uid: init.uid, work: WORK });
      ck(tag + ' C6 AI 未接通时本地规则兜底仍可必修', local && local.source === 'local' && local.n >= 2 && typeof local.score === 'number', JSON.stringify(local));

      const archive = await p.evaluate(uid => {
        const key = _axKey('ai_training_progress');
        const all = JSON.parse(localStorage.getItem(key) || '{}');
        const recs = Object.keys(all).reduce((a, cid) => a.concat(Object.keys(all[cid].reviews || {}).map(u => ({ cid: cid, unit: u, score: all[cid].reviews[u].score }))), []);
        return { key: key, recs: recs, uid: uid };
      }, init.uid);
      ck(tag + ' D1 评审记录写回主站账号级学习档案', archive.recs.some(x => x.unit === init.uid), JSON.stringify(archive).slice(0, 240));
      ck(tag + ' D2 页面无 JS 报错', errs.length === 0, errs.join(' | ').slice(0, 160));
      await p.screenshot({ path: path.join(SHOTS, tag + '_review.png') });
      await ctx.close();
    }

    /* E. 主站导出报告显示评审记录 */
    const ctxE = await browser.newContext({ acceptDownloads: true });
    await ctxE.addInitScript(initScript);
    const pE = await ctxE.newPage();
    const errsE = []; pE.on('pageerror', e => errsE.push(e.message));
    await pE.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await pE.waitForFunction(() => typeof S !== 'undefined' && typeof exportReport === 'function', null, { timeout: 30000 });
    await pE.evaluate(() => {
      S.role = 'hr'; S.industry = 'mfg';
      S._quizResult = { overall: 62, dimScores: { prompt: 2, tools: 2, data: 2, content: 2, dev: 2, workflow: 2, security: 2, strategy: 2 }, weights: {}, quality: null };
      const key = ownedKey('ai_training_progress');
      const cp = JSON.parse(localStorage.getItem(key) || '{}');
      cp.hr_m1 = Object.assign({}, cp.hr_m1, { reviews: { u_M1U2: { score: 82, ok: true, verdict: '通过', source: 'ai', ts: Date.now() } } });
      localStorage.setItem(key, JSON.stringify(cp));
    });
    let popupHtml = '';
    const [dl] = await Promise.all([
      pE.waitForEvent('download', { timeout: 20000 }),
      pE.evaluate(() => exportReport())
    ]);
    try { popupHtml = fs.readFileSync(await dl.path(), 'utf8'); } catch (e) { popupHtml = String(e); }
    ck('E1 导出报告包含「交付物评审记录」与单元分数', /交付物评审记录/.test(popupHtml) && /u_M1U2/.test(popupHtml) && /82/.test(popupHtml), popupHtml.length + 'B');
    ck('E2 主站无 JS 报错', errsE.length === 0, errsE.join(' | ').slice(0, 160));
    await ctxE.close();
  } finally {
    await browser.close();
    if (authFix) await authFix.cleanup();
  }
  fs.writeFileSync(path.join(OUT, 'verify_report.json'), JSON.stringify({ ts: new Date().toISOString(), base: BASE, results }, null, 2));
  const bad = results.filter(r => !r.ok).map(r => r.name);
  console.log('\n===== v261 交付物评审回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：\n- ' + bad.join('\n- ')); process.exit(1); }
})().catch(e => { console.error('ERR', e); process.exit(2); });
