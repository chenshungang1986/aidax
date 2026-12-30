#!/usr/bin/env node
/* v280 个性化学习 v0 专项回归（本地 8777 / 线上均可）
   覆盖：四源掌握度画像、动态路径重排、今日 30 分钟、补救推荐、结果页/学习地图插入与手机无溢出。
   纯前端，不写数据库、不改课程引擎。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v280_personalization_v0.cjs
*/
const { chromium, devices } = require('playwright');
const http = require('http'); const https = require('https');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
function get(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'aidax-v280' } }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => resolve({ status: r.statusCode, body: d }));
    });
    req.setTimeout(60000, () => req.destroy(new Error('timeout'))); req.on('error', reject);
  });
}
const SEED = () => {
  try { localStorage.setItem('ai_training_session', JSON.stringify({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试科技有限公司', phone: '13800001280', loginId: 'stu_test280', loginType: 'user', verified: true })); } catch (e) {}
};

(async () => {
  console.log('=== v280 个性化学习 v0 回归 @', BASE, '===');
  const app = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  const main = (await get(BASE + '/js/app.v203.js?t=' + Date.now())).body || '';
  ck('A1 app.html 主脚本 app.v203.js?v=280（CDN + 同域兜底 2 处）',
    /cdn\.jsdelivr\.net\/gh\/chenshungang1986\/aidax@main\/js\/app\.v203\.js\?v=280/.test(app)
    && (app.match(/\.\/js\/app\.v203\.js\?v=280/g) || []).length === 2);
  ck('A2 主脚本含四源画像/动态路径/今日30分钟/补救推荐与两处渲染钩子',
    /var AXP = \(function/.test(main) && /function profile\(\)/.test(main) && /function dynamicOrder\(/.test(main)
    && /function today30\(/.test(main) && /h \+= AXP\.renderResultCard\(\)/.test(main)
    && /html \+= AXP\.renderMapCard\(\)/.test(main));

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(SEED);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof AXP !== 'undefined', null, { timeout: 30000 });
    await p.waitForTimeout(1200);

    // B1 空数据降级
    const empty = await p.evaluate(() => {
      const prof = AXP.profile();
      return { dims: prof.dimOrder.length, pct: prof.masteryPct, rem: prof.remediation.length, err: !prof };
    });
    ck('B1 无测评分/无进度时安全降级（8 维结构、0 补救、无报错）',
      empty.dims === 8 && empty.rem === 0 && errs.length === 0, JSON.stringify(empty));

    // 注入四源数据：测评 + 单元进度 + 交付物/陪练评审
    const calc = await p.evaluate(() => {
      S.role = 'pm'; S.industry = 'mega';
      const dims = {}; Object.keys(AI_DIMS).forEach((k, i) => { dims[k] = [92, 88, 82, 78, 72, 64, 38, 32][i]; });
      S._quizResult = { dimScores: dims };
      S.quizScores = dims;
      const courses = getRoleCourses();
      const cp = {};
      // M0 已完成；M6（覆盖 security/workflow）有 1 个未过评审；M1 接近掌握；M2 未开始
      cp[courses[0].id] = { done: true, pct: 100, avgScore: 90, units: { M0U1: { done: true, score: 90 }, M0U2: { done: true, score: 92 } } };
      cp[courses[1].id] = { done: false, pct: 85, avgScore: 86, units: { M1U1: { done: true, score: 86 }, M1U2: { seen: true, pos: 2 } } };
      cp[courses[2].id] = { done: false, pct: 30, avgScore: 70, units: {
        M2U1: { done: true, score: 70 }, M2U2: { seen: true, pos: 1 }, M2U3: { seen: true, pos: 0 }
      }, reviews: { M2U3: { score: 45, verdict: '待改进', ok: false, source: 'ai' } } };
      S.courseProgress = cp;
      const prof = AXP.profile();
      const order = AXP.dynamicOrder(courses, prof);
      const today = AXP.today30(prof);
      return {
        weak: prof.weakDims.map(x => x.key),
        mastery: prof.masteryPct,
        unitStates: prof.unitStates,
        remediation: prof.remediation.map(r => ({ cid: r.cid, uid: r.uid, score: r.score })),
        order: order.map(x => ({ idx: x.idx, done: x.done, remedial: x.remedial, hit: x.hit })),
        today: today ? { idx: today.idx, uid: today.uid, remedial: today.remedial, url: today.url, hasTask: !!today.task, hasSpar: !!today.spar } : null
      };
    });
    ck('B2 掌握度画像四源聚合：8 维排序、最弱 2 维、单元状态统计与补救列表',
      calc.weak.length === 2 && calc.mastery > 0 && calc.unitStates.done === 4 && calc.unitStates.learning === 2
      && calc.unitStates.remedial === 1 && calc.remediation.length === 1 && calc.remediation[0].uid === 'M2U3',
      JSON.stringify({ weak: calc.weak, mastery: calc.mastery, states: calc.unitStates, rem: calc.remediation }));
    ck('B3 动态路径：导论置顶、已完成模块后置、待补救模块优先',
      calc.order[0].idx === 0 && calc.order[0].done === true
      && calc.order.findIndex(x => x.remedial) < calc.order.findIndex(x => x.idx === 1 && !x.done)
      && calc.order.filter(x => x.done).every(x => calc.order.slice(0, 1).includes(x) || calc.order.indexOf(x) > calc.order.findIndex(y => y.idx === 2)),
      JSON.stringify(calc.order.slice(0, 5)));
    ck('B4 今日 30 分钟：1 单元 + 1 小任务 + 1 陪练且带补救与深链',
      calc.today && calc.today.idx === 2 && calc.today.uid === 'M2U3' && calc.today.remedial === true
      && calc.today.hasTask && calc.today.hasSpar && /course_mega_pm_deep\.html\?m=M2&weak=/.test(calc.today.url),
      JSON.stringify(calc.today));

    // B5 结果页 ⑤ 区块
    const resView = await p.evaluate(() => {
      S.view = 'results'; render();
      const box = document.getElementById('axp-today');
      return { hasBox: !!box, txt: document.body.innerText.replace(/\s+/g, ' '),
        ov: document.documentElement.scrollWidth - window.innerWidth };
    });
    ck('B5 结果页渲染「个性化学习 v0」+ 今日 30 分钟 + 动态路径 + 补救推荐',
      resView.hasBox && /个性化学习 v0/.test(resView.txt) && /今日 30 分钟/.test(resView.txt)
      && /动态路径/.test(resView.txt) && /补救推荐/.test(resView.txt) && /M2U3/.test(resView.txt)
      && resView.ov <= 2 && errs.length === 0,
      'ov=' + resView.ov + ' errs=' + errs.length);

    // B6 学习地图顶部卡
    const mapView = await p.evaluate(() => {
      S.view = 'map'; render();
      return { hasBox: !!document.getElementById('axp-today'), txt: document.body.innerText.replace(/\s+/g, ' ') };
    });
    ck('B6 学习地图顶部渲染今日 30 分钟卡', mapView.hasBox && /今日 30 分钟/.test(mapView.txt) && errs.length === 0);

    // B7 手机 390px 结果页无溢出
    const mob = await b.newContext({ ...devices['iPhone 13'] });
    await mob.addInitScript(SEED);
    const mp = await mob.newPage();
    const merrs = []; mp.on('pageerror', e => merrs.push(e.message));
    await mp.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await mp.waitForFunction(() => typeof S !== 'undefined' && typeof AXP !== 'undefined', null, { timeout: 30000 });
    await mp.waitForTimeout(800);
    const mv = await mp.evaluate(() => {
      S.role = 'pm'; S.industry = 'mega';
      const dims = {}; Object.keys(AI_DIMS).forEach((k, i) => { dims[k] = 90 - i * 8; });
      S._quizResult = { dimScores: dims }; S.quizScores = dims;
      S.view = 'results'; render();
      return { ov: document.documentElement.scrollWidth - window.innerWidth, hasBox: !!document.getElementById('axp-today') };
    });
    ck('B7 手机 390px 结果页个性化区块无横向溢出/报错', mv.hasBox && mv.ov <= 2 && merrs.length === 0, JSON.stringify({ ...mv, merrs }));
    await mob.close();
  } finally { await b.close(); }

  const pass = results.filter(x => x.ok).length, fail = results.length - pass;
  console.log('===== 结果 =====\n通过 ' + pass + ' 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e.stack || e.message); process.exit(2); });
