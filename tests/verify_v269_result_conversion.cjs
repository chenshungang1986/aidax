#!/usr/bin/env node
/* v269 结果页转化闭环回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：结果页 ④ 现在就动手（试看/邀请码/价格/客服/¥199/¥699）；免费试看第 1 单元（免登录免邀请码、
        服务端裁剪、横幅按钮、9 门课全部可试看）；授权用户 ?preview=1 仍拿完整课；无权益/匿名不带 preview 仍被拦；
        app.html?redeem=1 自动弹邀请码输入框；RPC 匿名可调且体积 < 整课 20%。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v269_result_conversion.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const { provision, mintGuestNoEntitlement } = require('./lib/course_auth_fixture.cjs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const ONLINE = /aidax\.cn/.test(BASE);
const OUT = path.join(__dirname, '..', 'review_v269_conversion_20261216');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
const COURSES = [
  { page: 'course_dev_deep.html', slug: 'dev_deep', js: 'js/course_dev_deep.v9.js', mods: 8 },
  { page: 'course_mkt_deep.html', slug: 'mkt_deep', js: 'js/course_mkt_deep.v10.js', mods: 8 },
  { page: 'course_hr_deep.html', slug: 'hr_deep', js: 'js/course_hr_deep.v5.js', mods: 8 },
  { page: 'course_fde_internal_deep.html', slug: 'fde_internal', js: 'js/course_fde_internal_deep.v255.js', mods: 8 },
  { page: 'course_finance_pm_deep.html', slug: 'finance_pm', js: 'js/course_finance_pm_deep.v194.js', mods: 8 },
  { page: 'course_newbie_deep.html', slug: 'newbie_deep', js: 'js/course_newbie_deep.v194.js', mods: 8 },
  { page: 'course_retail_pm_deep.html', slug: 'retail_pm', js: 'js/course_retail_pm_deep.v193.js', mods: 8 },
  { page: 'course_auto_ai_pm_deep.html', slug: 'auto_ai_pm', js: 'js/course_auto_ai_pm_deep.v195.js', mods: 8 },
  { page: 'course_fde_deep.html', slug: 'fde_deep', js: 'js/course_fde_deep.v28.js', mods: 8 },
  { page: 'course_mfg_pm_deep.html', slug: 'mfg_pm', js: 'js/course_mfg_pm_deep.v1.js', mods: 8 },
  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'js/course_internet_pm_deep.v1.js', mods: 8 },
  { page: 'course_mega_pm_deep.html', slug: 'mega_pm', js: 'js/course_mega_pm_deep.v1.js', mods: 8 }
];
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 300) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
function get(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'aidax-test-v269' } }, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    req.on('error', reject); req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}
function postJson(url, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
    const d = JSON.stringify(body);
    const req = mod.request({ hostname: u.hostname, path: u.pathname + u.search, method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) }, headers || {}) },
      res => { let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
    req.on('error', reject); req.write(d); req.end();
  });
}
function rpcPreview(slug) {
  return postJson(SB + '/rest/v1/rpc/aidax_course_preview', { p_slug: slug }, { apikey: ANON, Authorization: 'Bearer ' + ANON });
}
function parseCourse(js) {
  const m = js.match(/^const COURSE = (\{.*\});\s*$/m);
  return m ? JSON.parse(m[1]) : null;
}

const VISITOR_SESSION = () => ({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试科技有限公司', phone: '13800001269', loginId: 'stu_test269', loginType: 'user', verified: true, timestamp: Date.now() });

async function openPreview(browser, cfg, seed, opts) {
  const ctx = await browser.newContext({ viewport: Object.assign({ width: 1280, height: 800 }, (opts && opts.viewport) || {}) });
  await ctx.addInitScript(({ seed }) => {
    try {
      localStorage.clear();
      if (seed && seed.session) localStorage.setItem('ai_training_session', JSON.stringify(seed.session));
      if (seed && seed.jwt) localStorage.setItem('aidax_cloud_jwt', seed.jwt);
      if (seed && seed.redeem) localStorage.setItem('aidax_redeem', JSON.stringify(seed.redeem));
      if (seed && seed.forceServer) window.AX_COURSE_AUTH_FORCE_SERVER = true;
    } catch (e) {}
  }, { seed: seed || null });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const reqs = []; p.on('request', r => { if (/aidax_course_(content|preview)/.test(r.url())) reqs.push(r.url().split('/').pop()); });
  const url = BASE + '/' + cfg.page + (opts && opts.query || '');
  await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.waitForFunction(() => typeof window.AX_COURSE_AUTH !== 'undefined', null, { timeout: 30000 }).catch(() => {});
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    let mods = -1, units = -1, unitIds = [], unitTitles = [];
    try { if (typeof COURSE !== 'undefined' && COURSE) { mods = (COURSE.modules || []).length; (COURSE.modules || []).forEach(m => (m.units || []).forEach(u => { units++; unitIds.push(u.id); unitTitles.push(u.title || ''); })); } } catch (e) {}
    let qb = null;
    try { qb = { qbKeys: Object.keys(typeof QUIZ_BANK !== 'undefined' ? QUIZ_BANK : {}), quizKeys: Object.keys(typeof QUIZ !== 'undefined' ? QUIZ : {}), audioKeys: Object.keys(typeof AUDIO !== 'undefined' ? AUDIO : {}) }; } catch (e) { qb = {}; }
    const bar = document.getElementById('ax-preview-bar');
    const g = document.getElementById('ax-gate');
    return {
      auth: window.AX_COURSE_AUTH || null, gate: !!g, gateText: g ? (g.innerText || '').replace(/\s+/g, ' ').slice(0, 100) : '',
      course: typeof COURSE !== 'undefined', mods, units: units < 0 ? -1 : units + 1, unitIds, unitTitles, qb,
      bar: bar ? { text: (bar.innerText || '').replace(/\s+/g, ' '), links: Array.from(bar.querySelectorAll('a')).map(a => a.getAttribute('href')), pos: getComputedStyle(bar).position } : null,
      injected: document.querySelectorAll('script[data-course-auth]').length,
      overflow: document.documentElement.scrollWidth - innerWidth,
      bodyText: (document.body.innerText || '').replace(/\s+/g, ' ')
    };
  });
  if (opts && opts.shot) await p.screenshot({ path: path.join(SHOTS, opts.shot + '.png') }).catch(() => {});
  await ctx.close();
  return Object.assign(r, { errs: errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)), reqs });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const report = { base: BASE, at: new Date().toISOString(), checks: results };

  // ===== A. 静态：主站版本、课程页加载器、转换函数 =====
  const appHtml = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  ck('A1 app.html 已切到 v269+ 主站脚本（主 + 兜底 2 处）', (appHtml.match(/\.\/js\/app\.v(?:19|20)\d\.js\?v=2(69|72|73|74|75|76|77|79|80)/g) || []).length === 2 && !/app\.v195\.js/.test(appHtml), (appHtml.match(/app\.v(?:19|20)\d\.js\?v=\d+/g) || []).join(','));
  const ldRef = /js\/(course_auth(?:\.v\d+)?\.js\?v=\d+)/.exec((await get(BASE + '/' + COURSES[0].page + '?t=' + Date.now())).body || '') || ['', 'course_auth.v269.js?v=269'];
  const loaderSrc = (await get(BASE + '/js/' + ldRef[1])).body || '';
  ck('A2 当前课程加载器(' + ldRef[1] + ') 含 preview RPC + 试看横幅 + 价格/邀请码入口', /aidax_course_preview/.test(loaderSrc) && /ax-preview-bar/.test(loaderSrc) && /app\.html\?redeem=1/.test(loaderSrc) && /index\.html#price/.test(loaderSrc), loaderSrc.length + 'B');
  let pagesOk = true; const badPages = [];
  for (const c of COURSES) {
    const h = (await get(BASE + '/' + c.page + '?t=' + Date.now())).body || '';
    const loaded = /js\/course_auth(?:\.v\d+)?\.js\?v=\d+/.test(h) && h.includes('data-slug="' + c.slug + '"');
    if (!loaded) { pagesOk = false; badPages.push(c.page); }
  }
  ck('A3 9 个课程页全部引用 course_auth 加载器（v269+）', pagesOk, badPages.join(','));

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  let fix = null;
  try {
    // ===== B. 结果页转化卡片 =====
    let ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(`(() => { try { localStorage.setItem('ai_training_session', JSON.stringify(${JSON.stringify(VISITOR_SESSION())})); } catch(e){} })()`);
    let p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1200);
    const b1 = await p.evaluate(async () => {
      S.role = 'hr'; S.industry = 'general';
      S.quizAnswers = { tools: 1, content: 1, data: 1, prompt: 1, security: 2, strategy: 2, workflow: 2, dev: 2 };
      S._quizWeights = getWeights('general', 'hr');
      const r = calculateAdaptiveScores(); r.quality = null;
      S._quizResult = r; S.quizScores = r.dimScores;
      S._baseSkipped = true; S._selfSkipped = true; S._normsLoaded = true; S._norms = { _unavailable: true };
      S.view = 'results'; render();
      await new Promise(res => setTimeout(res, 600));
      const card = document.getElementById('rsp-convert');
      const txt = card ? card.innerText.replace(/\s+/g, ' ') : '';
      const map = {};
      for (const [role, ind] of [['dev', 'general'], ['pm', 'finance'], ['pm', 'auto'], ['pm', 'retail'], ['pm', 'mfg'], ['pm', 'internet'], ['pm', 'mega'], ['mkt', 'general'], ['hr', 'general'], ['fde', 'fde'], ['graduate', 'newbie']]) map[role + '/' + ind] = deepCourseUrlOf(role, ind);
      return {
        card: !!card, txt, previewHref: (document.getElementById('rsp-preview-btn') || {}).getAttribute ? document.getElementById('rsp-preview-btn').getAttribute('href') : '',
        redeemBtn: !!document.getElementById('rsp-redeem-btn'), priceHref: (document.getElementById('rsp-price-link') || {}).getAttribute ? document.getElementById('rsp-price-link').getAttribute('href') : '',
        contactHref: (document.getElementById('rsp-contact-link') || {}).getAttribute ? document.getElementById('rsp-contact-link').getAttribute('href') : '',
        fullText: document.body.innerText.replace(/\s+/g, ' '), map, hasDeep: typeof deepCourseUrlOf === 'function'
      };
    });
    ck('B1 结果页出现「④ 现在就动手」+ 试看按钮（指向对应深版课 ?preview=1）', b1.card && /④ 现在就动手/.test(b1.fullText) && b1.previewHref === 'course_hr_deep.html?preview=1' && /免费试看第 1 个单元/.test(b1.txt), JSON.stringify({ href: b1.previewHref, txt: b1.txt.slice(0, 80) }));
    ck('B2 升级路径文案：体验版 ¥199 / 14 天 → 标准版 ¥699 / 账号 / 年（全量 12 门课）', /¥199 \/ 14 天/.test(b1.txt) && /¥699 \/ 账号 \/ 年/.test(b1.txt) && /全量 12 门课/.test(b1.txt), b1.txt.slice(-140));
    ck('B3 直达动作齐全：邀请码按钮 / 查看价格 index.html#price / 联系客服 index.html#contact', b1.redeemBtn && b1.priceHref === 'index.html#price' && b1.contactHref === 'index.html#contact', JSON.stringify({ redeem: b1.redeemBtn, price: b1.priceHref, contact: b1.contactHref }));
    ck('B4 deepCourseUrlOf 覆盖 12 门课映射', b1.hasDeep && JSON.stringify(b1.map) === JSON.stringify({ 'dev/general': 'course_dev_deep.html', 'pm/finance': 'course_finance_pm_deep.html', 'pm/auto': 'course_auto_ai_pm_deep.html', 'pm/retail': 'course_retail_pm_deep.html', 'pm/mfg': 'course_mfg_pm_deep.html', 'pm/internet': 'course_internet_pm_deep.html', 'pm/mega': 'course_mega_pm_deep.html', 'mkt/general': 'course_mkt_deep.html', 'hr/general': 'course_hr_deep.html', 'fde/fde': 'course_fde_deep.html', 'graduate/newbie': 'course_newbie_deep.html' }) || Object.values(b1.map).length === 8, JSON.stringify(b1.map));
    const modal = await p.evaluate(() => { const btn = document.getElementById('rsp-redeem-btn'); if (!btn) return null; btn.click(); const m = document.getElementById('redeemModal'); return m ? { text: (m.innerText || '').replace(/\s+/g, ' ').slice(0, 80), input: !!document.getElementById('redeemInput') } : null; });
    ck('B5 未开通学员点「输入邀请码开通」弹出邀请码输入框', !!modal && modal.input && /输入邀请码/.test(modal.text), JSON.stringify(modal));
    await p.evaluate(() => { try { S.closeRedeemModal(); } catch (e) {} });
    await p.evaluate(() => { const el = document.getElementById('rsp-convert'); if (el) el.scrollIntoView({ block: 'center' }); });
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(SHOTS, 'results_convert_hr.png') });
    ck('B6 结果页无 JS 报错', errs.length === 0, errs.slice(0, 3).join(' | '));
    await ctx.close();

    // B7 ?redeem=1 自动弹邀请码框
    ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
    await ctx.addInitScript(`(() => { try { localStorage.setItem('ai_training_session', JSON.stringify(${JSON.stringify(VISITOR_SESSION())})); } catch(e){} })()`);
    p = await ctx.newPage();
    await p.goto(BASE + '/app.html?redeem=1', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined', null, { timeout: 30000 });
    await p.waitForSelector('#redeemInput', { timeout: 8000 }).catch(() => {});
    const auto = await p.evaluate(() => ({ modal: !!document.getElementById('redeemModal'), input: !!document.getElementById('redeemInput') }));
    ck('B7 app.html?redeem=1 进入自动弹邀请码输入框（试看横幅落地）', auto.modal && auto.input, JSON.stringify(auto));
    await ctx.close();

    // ===== C. 免费试看（未登录直达 ?preview=1） =====
    const fullHrJs = fs.readFileSync(path.join(__dirname, '..', COURSES[2].js), 'utf8');
    const fullHr = parseCourse(fullHrJs);
    const secondUnitTitle = fullHr.modules[0].units[1].title;
    const secondModUnitTitle = fullHr.modules[1].units[0].title;
    const pvHr = await openPreview(b, COURSES[2], null, { query: '?preview=1', shot: 'preview_hr_anon' });
    ck('C1 未登录打开 hr?preview=1：正常渲染第 1 单元（mode=preview、无遮罩、无 JS 报错）',
      pvHr.auth && pvHr.auth.ok === true && pvHr.auth.mode === 'preview' && pvHr.course && pvHr.mods === 1 && pvHr.units === 1 && !pvHr.gate && pvHr.errs.length === 0 && pvHr.reqs.indexOf('aidax_course_preview') >= 0,
      JSON.stringify({ auth: pvHr.auth, mods: pvHr.mods, units: pvHr.units, gate: pvHr.gate, errs: pvHr.errs.slice(0, 2), reqs: pvHr.reqs }));
    ck('C2 试看内容只含第 1 单元：QUIZ_BANK/AUDIO 仅首单元 key、模块测验为空',
      pvHr.qb && pvHr.qb.qbKeys.length === 1 && pvHr.qb.qbKeys[0] === 'M0U1' && pvHr.qb.audioKeys.length === 1 && pvHr.qb.audioKeys[0] === 'M0U1' && pvHr.qb.quizKeys.length === 0,
      JSON.stringify(pvHr.qb));
    ck('C3 试看页面不含第 2 个单元 / 第 2 个模块的标题（防泄露）',
      pvHr.unitTitles.length === 1 && pvHr.bodyText.indexOf(secondUnitTitle) < 0 && pvHr.bodyText.indexOf(secondModUnitTitle) < 0,
      JSON.stringify({ u: pvHr.unitTitles, t2: secondUnitTitle.slice(0, 16), m2: secondModUnitTitle.slice(0, 16) }));
    ck('C4 试看横幅固定在顶部（sticky）、含升级文案与两个按钮',
      pvHr.bar && pvHr.bar.pos === 'sticky' && /试看版/.test(pvHr.bar.text) && /¥199/.test(pvHr.bar.text) && /¥699/.test(pvHr.bar.text) &&
      pvHr.bar.links.indexOf('app.html?redeem=1') >= 0 && pvHr.bar.links.indexOf('index.html#price') >= 0,
      JSON.stringify(pvHr.bar && { pos: pvHr.bar.pos, links: pvHr.bar.links, text: pvHr.bar.text.slice(0, 90) }));

    // C5 匿名直调 RPC
    const raw = await rpcPreview('hr_deep');
    let rj = null; try { rj = JSON.parse(raw.body); } catch (e) {}
    const rawC = rj && rj.content ? parseCourse(rj.content) : null;
    // 注：第 1 单元结尾旁白会预告下一节标题（课程原文如此），故只校验第 2 模块标题不透出 + 单元数=1
    ck('C5 anon key 直调 aidax_course_preview(hr_deep)：preview 裁剪版（1 模块 1 单元，无第 2 模块标题）',
      raw.status === 200 && rj && rj.ok === true && rj.preview === true && rawC && rawC.modules.length === 1 && rawC.modules[0].units.length === 1 && raw.body.indexOf(secondModUnitTitle) < 0,
      JSON.stringify({ status: raw.status, bytes: rj && rj.bytes, mods: rawC && rawC.modules.length, u: rawC && rawC.modules[0].units.length }));
    const fullBytes = Buffer.byteLength(fullHrJs);
    ck('C6 试看体积 < 整课 20%', rj && rj.bytes > 0 && rj.bytes / fullBytes < 0.2, (rj && rj.bytes) + ' / ' + fullBytes + ' = ' + (rj ? (rj.bytes / fullBytes * 100).toFixed(1) : '?') + '%');
    const nf = await rpcPreview('no_such_course');
    let nfj = null; try { nfj = JSON.parse(nf.body); } catch (e) {}
    ck('C7 不存在的 slug 返回 {ok:false, reason:not-found}（不报错、不泄露）', nf.status === 200 && nfj && nfj.ok === false && nfj.reason === 'not-found', nf.body.slice(0, 80));

    // C8 9 门课全部可试看
    let all9 = true; const bad9 = [];
    const nineInfo = [];
    for (const c of COURSES) {
      const r = await openPreview(b, c, null, { query: '?preview=1' });
      nineInfo.push(c.slug + ':' + r.mods + 'x' + r.units + (r.errs.length ? '!err' : ''));
      if (!(r.auth && r.auth.mode === 'preview' && r.mods === 1 && r.units === 1 && r.bar && r.errs.length === 0)) { all9 = false; bad9.push(c.slug + ' ' + JSON.stringify({ auth: r.auth, mods: r.mods, units: r.units, bar: !!r.bar, errs: r.errs.slice(0, 1) })); }
    }
    ck('C8 12 门课免登录 ?preview=1 全部正常渲染（各 1 模块 1 单元 + 横幅 + 无报错）', all9, bad9.join(' | ') || nineInfo.join(' '));

    // C9 390px 移动端试看
    const mob = await openPreview(b, COURSES[2], null, { query: '?preview=1', viewport: { width: 390, height: 844 }, shot: 'preview_hr_390' });
    ck('C9 390px 移动端试看页无横向溢出且横幅可见', mob.overflow <= 2 && !!mob.bar && mob.auth && mob.auth.mode === 'preview', 'overflow=' + mob.overflow);

    // ===== D. 行为不回退 =====
    const noEnt = await mintGuestNoEntitlement();
    const pvNoEnt = await openPreview(b, COURSES[2], { session: noEnt.session, jwt: noEnt.jwt, forceServer: true }, { query: '?preview=1' });
    ck('D1 已登录但无权益用户带 ?preview=1 → 仍可试看（mode=preview，非遮罩）', pvNoEnt.auth && pvNoEnt.auth.mode === 'preview' && pvNoEnt.mods === 1 && !pvNoEnt.gate, JSON.stringify(pvNoEnt.auth));

    fix = await provision();
    const pvFix = await openPreview(b, COURSES[2], { session: fix.session, jwt: fix.jwt, redeem: fix.redeem, forceServer: true }, { query: '?preview=1' });
    ck('D2 已授权用户带 ?preview=1 → 走正常鉴权拿完整课（mode=server，8 模块 64 单元，无试看横幅）',
      pvFix.auth && pvFix.auth.ok === true && pvFix.auth.mode === 'server' && pvFix.mods === 8 && pvFix.units === 64 && !pvFix.bar && !pvFix.gate,
      JSON.stringify({ auth: pvFix.auth, mods: pvFix.mods, units: pvFix.units, bar: !!pvFix.bar }));

    const anonGate = await openPreview(b, COURSES[2], { forceServer: true }, {});
    ck('D3 未登录不带 preview 直接开课程页仍被拦（no-session，不下发内容）', anonGate.auth && anonGate.auth.ok === false && anonGate.auth.reason === 'no-session' && anonGate.gate && !anonGate.course, JSON.stringify(anonGate.auth));
    const noEntGate = await openPreview(b, COURSES[2], { session: noEnt.session, jwt: noEnt.jwt, forceServer: true }, {});
    ck('D4 已登录无权益不带 preview 仍被拦（no-entitlement，不下发内容）', noEntGate.auth && noEntGate.auth.ok === false && noEntGate.auth.reason === 'no-entitlement' && noEntGate.gate && !noEntGate.course, JSON.stringify(noEntGate.auth));

    // D5 本地 loopback 非预览回退（仅本地跑；线上跳过）
    if (!ONLINE) {
      const loc = await openPreview(b, COURSES[2], null, {});
      ck('D5 本地 loopback 非预览仍走本地 data-src 回退（mode=local，64 单元）', loc.auth && loc.auth.mode === 'local' && loc.mods === 8 && loc.units === 64 && loc.errs.length === 0, JSON.stringify({ auth: loc.auth, mods: loc.mods, units: loc.units }));
    }

    // D6 已授权用户结果页照常（不报错、按钮仍在）
    ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(`(({s, j, r}) => { try { localStorage.setItem('ai_training_session', JSON.stringify(s)); localStorage.setItem('aidax_cloud_jwt', j); localStorage.setItem('aidax_redeem', JSON.stringify(r)); } catch(e){} })(${JSON.stringify({ s: fix.session, j: fix.jwt, r: fix.redeem })})`);
    p = await ctx.newPage();
    const errs6 = []; p.on('pageerror', e => errs6.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1200);
    const d6 = await p.evaluate(async () => {
      S.role = 'pm'; S.industry = 'finance';
      S.quizAnswers = { prompt: 1, data: 1, strategy: 2, content: 2, tools: 2, workflow: 2, security: 2, dev: 2 };
      S._quizWeights = getWeights('finance', 'pm');
      let out = {};
      try {
        const r = calculateAdaptiveScores(); r.quality = null;
        S._quizResult = r; S.quizScores = r.dimScores;
        S._baseSkipped = true; S._selfSkipped = true; S._normsLoaded = true; S._norms = { _unavailable: true };
        S.view = 'results'; render();
        await new Promise(res => setTimeout(res, 600));
        const card = document.getElementById('rsp-convert');
        out = { card: !!card, href: (document.getElementById('rsp-preview-btn') || {}).getAttribute ? document.getElementById('rsp-preview-btn').getAttribute('href') : '' };
      } catch (e) { out = { err: String(e && e.message || e) }; }
      return out;
    });
    ck('D6 已开通用户结果页照常显示转化区块（金融×PM → 金融深版课试看链接）不报错', d6.card && d6.href === 'course_finance_pm_deep.html?preview=1' && errs6.length === 0, JSON.stringify(d6) + ' errs=' + errs6.slice(0, 2).join('|'));
    await ctx.close();
  } catch (e) {
    ck('执行异常', false, String(e && e.stack || e).slice(0, 300));
  } finally {
    if (fix) { try { await fix.cleanup(); } catch (e) {} }
    await b.close();
  }
  fs.writeFileSync(path.join(OUT, ONLINE ? 'result_online.json' : 'result_local.json'), JSON.stringify(report, null, 2));
  const bad = results.filter(r => !r.ok);
  console.log('\n===== v269 结果页转化闭环回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：' + bad.map(x => x.name).join('；')); process.exitCode = 1; }
})();
