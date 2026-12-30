#!/usr/bin/env node
/* v260 回归（本地 8777）：本地兜底题回查歧义修复
   背景：v253 的 A4b 断言随随机抽题偶发失败——题库里多道题共用通用题干（如「分析方案？」），
   quizLocalSource 只比题干+选项个数，会回查到另一道题，正确项定位 -1、得分 0。
   本脚本确定性覆盖：所有「同题干多场景」的题，按场景/选项文本回查都能定位到正确项并拿到 4 分。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v260_quiz_source.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v260_quiz_source_20261216');
const SHOTS = path.join(OUT, 'shots');
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const initScript = () => {
  try {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试智能制造有限公司', phone: '13800001215', loginId: 'stu_test260', loginType: 'user', verified: true }));
    localStorage.setItem('aidax_last_scene::user:stu_test260', JSON.stringify({ role: 'hr', industry: 'mfg', course: 'hr', at: Date.now() }));
  } catch (e) {}
};
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(initScript);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(2000);

    const a1 = await p.evaluate(() => ({
      src: (document.querySelector('script[src*="app.v"]') || {}).src || '',
      hasFn: typeof quizLocalSource === 'function' && typeof quizMappedScores === 'function'
    }));
    ck('A1 页面引用 app.v192.js?v=261 且回查函数存在', /app\.v(?:19|20)[0-9]\.js\?v=2(60|61|62|66|68|69|72|73|74|75|76|77|79|80)/.test(a1.src) && a1.hasFn, a1.src);

    const loaded = await p.evaluate(async () => {
      for (let i = 0; i < 3; i++) {
        const ok = await new Promise(r => { let d = false; loadQuizBanks(v => { d = true; r(v); }); setTimeout(() => { if (!d) r(false); }, 120000); });
        if (ok) return true;
        await new Promise(r => setTimeout(r, 1200));
      }
      return false;
    });
    ck('A2 题库加载完成', loaded === true, loaded);

    const scan = await p.evaluate(() => {
      const combos = [['hr', 'mfg'], ['graduate', 'newbie'], ['pm', 'finance']];
      const out = { dupQ: 0, checked: 0, bad: [] };
      for (const [role, ind] of combos) {
        S.role = role; S.industry = ind;
        S._quizPools = getQuizPools(role, ind);
        const all = [];
        for (const d of Object.keys(S._quizPools)) for (const lv of [0, 1, 2]) for (const q of (S._quizPools[d][lv] || [])) all.push({ d, lv, q });
        const byStem = new Map();
        all.forEach(it => { const k = it.q.q; if (!byStem.has(k)) byStem.set(k, []); byStem.get(k).push(it); });
        for (const [stem, arr] of byStem) {
          if (arr.length < 2) continue;
          out.dupQ++;
          for (const it of arr) {
            out.checked++;
            // 模拟云端洗牌：只看题面（不带 scores/best）
            const shown = { q: it.q.q, scenario: it.q.scenario, explain: it.q.explain, opts: it.q.opts.slice().reverse() };
            const src = quizLocalSource(shown);
            const m = quizMappedScores(shown);
            const bestIdx = it.q.scores.indexOf(4);
            // 洗牌后正确项应落在（原长-1-bestIdx），且该位置得 4 分
            const wantAt = shown.opts.length - 1 - bestIdx;
            const ok = !!src && src.scenario === it.q.scenario && Array.isArray(m) && m[wantAt] === 4 && m.filter(x => x === 4).length === 1;
            if (!ok) out.bad.push({ role, ind, d: it.d, lv: it.lv, stem: String(stem).slice(0, 24), scenario: String(it.q.scenario || '').slice(0, 24), gotAt: m ? m.indexOf(4) : -1, wantAt, gotScen: src && String(src.scenario || '').slice(0, 24) });
          }
        }
      }
      return out;
    });
    const dupOk = scan.dupQ > 0;
    ck('A3 题库存在同题干多场景题（样本充足）', dupOk, JSON.stringify({ dupQ: scan.dupQ, checked: scan.checked }));
    ck('A4 同题干多场景题：按场景+选项回查均命中本题正确项（洗牌后仍 4 分）', scan.bad.length === 0, JSON.stringify({ checked: scan.checked, badN: scan.bad.length, bad: scan.bad.slice(0, 3) }));

    const e2e = await p.evaluate(async () => {
      S.role = 'hr'; S.industry = 'mfg';
      S._basePhase = 'done'; S._baseResult = { correct: 8, total: 10, pct: 80, perTheme: {} };
      S._selfResult = null; S._selfSkipped = false; S._selfPhase = null;
      S._quizPlan = []; S._quizAllDone = false; S._cloudJwt = '';
      startAdaptiveQuiz(); S.view = 'quiz'; render();
      await new Promise(r => setTimeout(r, 2200));
      const t = S._quizPlan[0];
      if (!t || !t.q) return { err: 'no q' };
      const src = quizLocalSource(t.q);
      const bestIdx = src && Array.isArray(src.scores) ? src.scores.indexOf(4) : -1;
      S._quizStartAt = S._quizStartAt || {}; S._quizStartAt[S.quizIdx] = Date.now() - 30000;
      commitAnswer(S.quizIdx, bestIdx);
      await new Promise(r => setTimeout(r, 500));
      return { score: t.score, isBest: t.isBest, correctIdx: t.correctIdx, bestIdx, stem: String(t.q.q).slice(0, 20) };
    });
    ck('B1 逻辑题提交正确项拿满分 4 且 correctIdx 指向该项',
      e2e.score === 4 && e2e.isBest === true && e2e.correctIdx === e2e.bestIdx && e2e.bestIdx >= 0,
      JSON.stringify(e2e));
    ck('D 页面无 JS 报错', errs.length === 0, errs.join(' | ').slice(0, 200));
    await ctx.close();
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUT, 'verify_report.json'), JSON.stringify({ ts: new Date().toISOString(), base: BASE, results }, null, 2));
  const bad = results.filter(r => !r.ok).map(r => r.name);
  console.log('\n===== v260 回查歧义回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：' + bad.join('；')); process.exit(1); }
})().catch(e => { console.error('ERR', e); process.exit(2); });
