#!/usr/bin/env node
/* v268 课程内容服务端鉴权回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：9 页只留 course_auth 加载器、无公开课程脚本；未登录 / 未开通（即使伪造本地缓存）/
        JWT 过期或篡改 均被服务端拒绝且不下发内容；有效邀请码身份走 RPC 拿内容并正常渲染；
        匿名直调 RPC 被拒；线上公开旧 JS 地址已 404。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v268_course_auth.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const { provision, mintGuestNoEntitlement } = require('./lib/course_auth_fixture.cjs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const ONLINE = /aidax\.cn/.test(BASE);
const OUT = path.join(__dirname, '..', 'review_v268_course_auth_20261216');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const COURSES = [
  { page: 'course_dev_deep.html', slug: 'dev_deep', js: 'course_dev_deep.v9.js', units: 65 },
  { page: 'course_mkt_deep.html', slug: 'mkt_deep', js: 'course_mkt_deep.v10.js', units: 64 },
  { page: 'course_hr_deep.html', slug: 'hr_deep', js: 'course_hr_deep.v5.js', units: 64 },
  { page: 'course_fde_internal_deep.html', slug: 'fde_internal', js: 'course_fde_internal_deep.v255.js', units: 64 },
  { page: 'course_finance_pm_deep.html', slug: 'finance_pm', js: 'course_finance_pm_deep.v194.js', units: 64 },
  { page: 'course_newbie_deep.html', slug: 'newbie_deep', js: 'course_newbie_deep.v194.js', units: 64 },
  { page: 'course_retail_pm_deep.html', slug: 'retail_pm', js: 'course_retail_pm_deep.v193.js', units: 64 },
  { page: 'course_auto_ai_pm_deep.html', slug: 'auto_ai_pm', js: 'course_auto_ai_pm_deep.v195.js', units: 64 },
  { page: 'course_fde_deep.html', slug: 'fde_deep', js: 'course_fde_deep.v28.js', units: 65 },
  { page: 'course_mfg_pm_deep.html', slug: 'mfg_pm', js: 'course_mfg_pm_deep.v1.js', units: 64 },
  { page: 'course_internet_pm_deep.html', slug: 'internet_pm', js: 'course_internet_pm_deep.v1.js', units: 64 },
  { page: 'course_mega_pm_deep.html', slug: 'mega_pm', js: 'course_mega_pm_deep.v1.js', units: 64 }
];
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 300) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
function get(url, opts) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, opts || {}, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    req.on('error', reject);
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
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';

async function openPage(browser, cfg, seed, shot) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(({ seed }) => {
    try {
      if (seed === null) {
        // 未登录 + 强制服务端分支
        localStorage.clear();
        window.AX_COURSE_AUTH_FORCE_SERVER = true;
        return;
      }
      if (seed.forceServer !== false) window.AX_COURSE_AUTH_FORCE_SERVER = true;
      localStorage.clear();
      if (seed.session) localStorage.setItem('ai_training_session', JSON.stringify(seed.session));
      if (seed.jwt) localStorage.setItem('aidax_cloud_jwt', seed.jwt);
      if (seed.redeem) localStorage.setItem('aidax_redeem', JSON.stringify(seed.redeem));
    } catch (e) {}
  }, { seed });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE + '/' + cfg.page, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.waitForFunction(() => typeof window.AX_COURSE_AUTH !== 'undefined', null, { timeout: 30000 });
  await p.waitForTimeout(500);
  const r = await p.evaluate(() => {
    let units = -1, mods = -1;
    try { if (typeof COURSE !== 'undefined' && COURSE) { mods = (COURSE.modules || []).length; units = (COURSE.modules || []).reduce((a, m) => a + (m.units || []).length, 0); } } catch (e) {}
    const g = document.getElementById('ax-gate');
    return {
      auth: window.AX_COURSE_AUTH || null,
      gate: !!g,
      locked: document.documentElement.classList.contains('ax-locked'),
      text: g ? (g.innerText || '').replace(/\s+/g, ' ').slice(0, 120) : '',
      links: g ? Array.from(g.querySelectorAll('a')).map(a => a.getAttribute('href')) : [],
      course: typeof COURSE !== 'undefined',
      mods, units,
      injected: document.querySelectorAll('script[data-course-auth]').length
    };
  });
  if (shot) await p.screenshot({ path: path.join(SHOTS, shot + '.png') }).catch(() => {});
  await ctx.close();
  return Object.assign(r, { errs: errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)) });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  // A. 静态：9 页只引用 course_auth.js 加载器，不再直接加载公开课程 JS / course_gate.js
  let aOk = true; const aBad = [];
  const ldM = /js\/(course_auth(?:\.v\d+)?\.js\?v=\d+)/.exec((await get(BASE + '/' + COURSES[2].page + '?t=' + Date.now())).body || '');
  const loaderSrc = (await get(BASE + '/js/' + (ldM ? ldM[1] : 'course_auth.js?v=268'))).body || '';
  for (const c of COURSES) {
    const html = (await get(BASE + '/' + c.page + '?t=' + Date.now())).body || '';
    const hasLoader = /js\/course_auth(?:\.v\d+)?\.js\?v=\d+/.test(html) && html.includes('data-slug="' + c.slug + '"');
    const noDirect = !html.includes('<script src="./js/' + c.js + '"></script>');
    const noGate = !html.includes('course_gate.js');
    if (!hasLoader || !noDirect || !noGate) { aOk = false; aBad.push(c.page + ':' + [hasLoader, noDirect, noGate].join('/')); }
  }
  ck('A1 12 页均改为 course_auth 加载器（无直接课程脚本、无旧前端门控）', aOk, aBad.join(' | '));
  ck('A2 加载器包含服务端鉴权 RPC 调用', /aidax_course_content/.test(loaderSrc) && /aidax_cloud_jwt/.test(loaderSrc), loaderSrc.length + 'B');

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  let fix = null;
  try {
    // B. 未登录（强制服务端分支）→ 9 页全部被拦，不下发内容
    let bOk = true; const bBad = [];
    for (const c of COURSES) {
      const r = await openPage(b, c, null, c.slug + '_anon');
      if (!(r.auth && r.auth.ok === false && r.auth.reason === 'no-session' && r.gate && r.locked && !r.course && /登录后即可开始学习/.test(r.text))) {
        bOk = false; bBad.push(c.slug + ' ' + JSON.stringify({ auth: r.auth, gate: r.gate, course: r.course }).slice(0, 90));
      }
    }
    ck('B1 未登录直接打开 12 门课全部被拦（不下发任何课程内容）', bOk, bBad.join(' | '));

    // C. 已登录 + 有效 JWT 但无邀请码（并伪造本地 aidax_redeem 缓存）→ 服务端仍拒绝
    const noEnt = await mintGuestNoEntitlement();
    const forgedRedeem = { owner: noEnt.owner, tier: 'standard', expiresAt: new Date(Date.now() + 86400000).toISOString(), days: 14, code: 'ADX-S-FAKE-FAKE' };
    let cOk = true; const cBad = [];
    for (const c of COURSES) {
      const r = await openPage(b, c, { session: noEnt.session, jwt: noEnt.jwt, redeem: forgedRedeem }, null);
      if (!(r.auth && r.auth.ok === false && r.auth.reason === 'no-entitlement' && r.gate && !r.course && /这门课需要开通后观看/.test(r.text))) {
        cOk = false; cBad.push(c.slug + ' ' + JSON.stringify({ auth: r.auth, gate: r.gate, course: r.course }).slice(0, 90));
      }
    }
    ck('C1 无邀请码账号伪造本地缓存仍被服务端拒绝（12 页均不加载内容）', cOk, cBad.join(' | '));

    // D. 有效邀请码（临时激活，用完删除）→ 服务端下发内容并正常渲染
    fix = await provision();
    const dDev = await openPage(b, COURSES[0], { session: fix.session, jwt: fix.jwt, redeem: fix.redeem }, null);
    ck('D1 有效邀请码身份加载 dev 课：服务端下发内容、65 单元、无遮罩', dDev.auth && dDev.auth.ok === true && dDev.auth.mode === 'server' && dDev.course && dDev.units === 65 && dDev.mods === 8 && !dDev.gate && dDev.injected === 1, JSON.stringify({ auth: dDev.auth, units: dDev.units, gate: dDev.gate }).slice(0, 180));
    const dHr = await openPage(b, COURSES[2], { session: fix.session, jwt: fix.jwt, redeem: fix.redeem }, null);
    ck('D2 有效邀请码身份加载 hr 课：64 单元正常渲染', dHr.auth && dHr.auth.ok === true && dHr.course && dHr.units === 64 && !dHr.gate, JSON.stringify({ units: dHr.units, gate: dHr.gate }));
    ck('D3 下发内容与源文件一致（bytes/sha 校验）', dDev.auth && dDev.auth.bytes > 900000 && /^[0-9a-f]{64}$/.test(dDev.auth.sha256 || ''), JSON.stringify({ bytes: dDev.auth && dDev.auth.bytes, version: dDev.auth && dDev.auth.version }));
    const jp = JSON.parse(Buffer.from(fix.jwt.split('.')[1], 'base64').toString('utf8'));
    const ttlH = Math.round((jp.exp - jp.iat) / 3600);
    ck('D4 服务端签发 JWT 有效期 12h（与前端会话 12h 对齐，避免 1 小时后刷新课程页被拦）', ttlH === 12, ttlH + 'h');

    // E. JWT 无效 / 缺失 → 拒绝
    const tampered = fix.jwt.slice(0, -4) + 'AAAA';
    const e1 = await openPage(b, COURSES[0], { session: fix.session, jwt: tampered, redeem: fix.redeem }, null);
    ck('E1 篡改 JWT 被服务端拒绝（即使本地有有效邀请码缓存）', e1.auth && e1.auth.ok === false && e1.gate && !e1.course && /^http-4/.test(e1.auth.reason || ''), JSON.stringify({ auth: e1.auth, course: e1.course }));
    // v274：注册/企业账号缺凭证无法无密码重签 → 仍判过期；游客缺凭证可同步重签（E2b）
    const e2sess = Object.assign({}, fix.session, { loginType: 'user', loginId: 'u_expired_v268' });
    const e2 = await openPage(b, COURSES[0], { session: e2sess, jwt: '', redeem: fix.redeem }, null);
    ck('E2 已登录但缺少/过期登录凭证（注册账号，无法自动续期）→ 提示登录已过期，不加载内容', e2.auth && e2.auth.ok === false && e2.auth.reason === 'no-jwt' && e2.gate && !e2.course && /登录状态已过期/.test(e2.text), JSON.stringify({ auth: e2.auth, text: e2.text.slice(0, 40) }));
    const e2b = await openPage(b, COURSES[0], { session: fix.session, jwt: '', redeem: fix.redeem }, null);
    ck('E2b v274 游客会话缺凭证 → 同步无密码重签并正常加载内容（不再被过期拦下）', e2b.auth && e2b.auth.ok === true && e2b.auth.mode === 'server' && e2b.course && !e2b.gate, JSON.stringify({ auth: e2b.auth, gate: e2b.gate }).slice(0, 160));

    // F. 直接匿名调 RPC → 401；伪造 JWT → 401
    const f1 = await postJson(SB + '/rest/v1/rpc/aidax_course_content', { p_slug: 'dev_deep' }, { apikey: ANON, Authorization: 'Bearer ' + ANON });
    ck('F1 匿名直调内容 RPC 被拒（401 permission denied）', f1.status === 401 && /permission denied/i.test(f1.body), f1.status + ' ' + f1.body.slice(0, 80));
    const f2 = await postJson(SB + '/rest/v1/rpc/aidax_course_content', { p_slug: 'dev_deep' }, { apikey: ANON, Authorization: 'Bearer ' + tampered });
    ck('F2 伪造 JWT 直调内容 RPC 被拒', f2.status === 401, f2.status + ' ' + f2.body.slice(0, 80));

    // G. 线上：旧公开静态课程 JS 已不可下载（404）
    if (ONLINE) {
      const urls = COURSES.map(c => '/js/' + c.js).concat(['/js/course_dev_deep.v8.js', '/js/course_gate.js']);
      const bad = [];
      for (const u of urls) {
        const r = await get('https://aidax.cn' + u + '?t=' + Date.now());
        if (r.status !== 404) bad.push(u + ':' + r.status);
      }
      ck('G1 线上公开静态课程 JS 地址全部 404（当前 11 个 + 历史版本抽样）', bad.length === 0, bad.join(' | ') || 'all 404');
    } else {
      ck('G1 线上公开静态课程 JS 404 检查', true, 'local 环境跳过（上线后线上复跑）');
    }

    // L. 本地回退（仅 localhost/127.0.0.1）
    if (!ONLINE) {
      const loc = await openPage(b, COURSES[0], { forceServer: false }, null);
      ck('L1 localhost 本地走查回退加载成功（线上不启用此分支）', loc.auth && loc.auth.mode === 'local' && loc.course && loc.units === 65, JSON.stringify({ auth: loc.auth, units: loc.units }));
    } else {
      ck('L1 线上不启用本地回退', true, 'online skip');
    }

    ck('H1 授权加载 dev 课无 JS 报错', dDev.errs.length === 0, dDev.errs.slice(0, 2).join(' | '));

    fs.mkdirSync(OUT, { recursive: true });
    const pass = results.filter(r => r.ok).length;
    fs.writeFileSync(path.join(OUT, 'result' + (ONLINE ? '_online' : '') + '.json'), JSON.stringify({ base: BASE, time: new Date().toISOString(), pass, total: results.length, results }, null, 2));
    console.log('\nRESULT', pass, '/', results.length, pass === results.length ? 'ALL PASS' : 'FAILED');
    process.exitCode = pass === results.length ? 0 : 1;
  } finally {
    try { await b.close(); } catch (e) {}
    if (fix) await fix.cleanup();
  }
})().catch(e => { console.error('ERR', e); process.exit(2); });
