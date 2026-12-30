#!/usr/bin/env node
/* v274 登录态持久化回归（本地 8777 / 线上 aidax.cn 均可）
   背景：手机 web 登录后「退出再进又要重新登录」——
     ① 12h 登录凭证（aidax_cloud_jwt）到期后主站不续签，课程页服务端鉴权 401「登录状态已过期」，
        "回学习中心刷新" 也刷不出新凭证 → 只能退出重登；
     ② 手机 webview 偶发清 localStorage → 会话直接丢失。
   本版修复：
     A. 新增 RPC aidax_renew_token（旧 JWT 验签，过期 30 天内滑动续期 12h）；主站启动/切前台/定时器 +
        课程加载器同步续期；游客缺凭证可同步重签。
     B. 首方 Cookie 镜像 aidax_m（30 天）兜底 localStorage；退出登录（主站 S.logout + 课程页 lcLogout）
        同时清会话/凭证/镜像 Cookie。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v274_login_persist.cjs
         AIDAX_BASE=https://aidax.cn       node tests/verify_v274_login_persist.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
const COURSES = ['course_dev_deep.html', 'course_mkt_deep.html', 'course_hr_deep.html', 'course_fde_internal_deep.html',
  'course_finance_pm_deep.html', 'course_newbie_deep.html', 'course_retail_pm_deep.html', 'course_auto_ai_pm_deep.html', 'course_fde_deep.html',
  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html', 'course_mega_pm_deep.html'];
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
function req(method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
    const d = body == null ? '' : JSON.stringify(body);
    const r = mod.request({ hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method,
      headers: Object.assign({ 'User-Agent': 'aidax-test-v274', 'Content-Type': 'application/json' }, d ? { 'Content-Length': Buffer.byteLength(d) } : {}, headers || {}) },
      res => { let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
    r.on('error', reject); r.setTimeout(90000, () => r.destroy(new Error('timeout')));
    if (d) r.write(d); r.end();
  });
}
const get = u => req('GET', u, null, {});
function decodeJwt(t) {
  try { return JSON.parse(Buffer.from(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return null; }
}
async function rpc(name, body, bearer) {
  const r = await req('POST', SB + '/rest/v1/rpc/' + name, body, { apikey: ANON, Authorization: 'Bearer ' + (bearer || ANON) });
  let j = null; try { j = JSON.parse(r.body); } catch (e) {}
  return { status: r.status, json: j };
}

(async () => {
  // ===== A. 静态 =====
  const appHtml = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  const _am = /\.\/js\/(app\.v\d+\.js)\?v=(\d+)/.exec(appHtml) || [];
  ck('A1 app.html 主脚本引用一致且 >= v274（主 + 兜底 2 处）', _am.length > 0 && Number(_am[2]) >= 274 && (appHtml.match(new RegExp('\\./js/' + _am[1].replace(/\./g, '\\.') + '\\?v=' + _am[2], 'g')) || []).length === 2 && !/app\.v198\.js\?v=273/.test(appHtml), (appHtml.match(/app\.v\d+\.js\?v=\d+/g) || []).join(','));
  const appSrc = (await get(BASE + '/js/' + (_am[1] || 'app.v199.js') + '?t=' + Date.now())).body || '';
  ck('A2 app.v199.js 含 Cookie 镜像 + 续期入口 + 定时/切前台续期 + 登出清理', /__aidaxMirror/.test(appSrc) && /S\.renewCloudToken = function/.test(appSrc) && /S\.ensureFreshToken = function/.test(appSrc) && /aidax_renew_token/.test(appSrc) && /visibilitychange/.test(appSrc) && /aidax_cloud_jwt/.test(appSrc.slice(appSrc.indexOf('S.logout = function'), appSrc.indexOf('S.logout = function') + 900)) && /__aidaxMirror && window\.__aidaxMirror\.clear/.test(appSrc), appSrc.length + 'B');

  let pagesOk = true; const badPages = [];
  for (const pg of COURSES) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    const _lm = /js\/(course_auth\.v\d+\.js)\?v=(\d+)/.exec(h);
    const ok = !!_lm && Number(_lm[2]) >= 274 && /aidax_cloud_jwt/.test(h) && /退出登录<\/button>/.test(h) && /aidax_m=; path=\//.test(h);
    if (!ok) { pagesOk = false; badPages.push(pg); }
  }
  ck('A3 11 个课程页换成 course_auth.v274 且 lcLogout 清凭证/镜像、按钮写「退出登录」', pagesOk, badPages.join(','));

  const _lh = (await get(BASE + '/' + COURSES[0] + '?t=' + Date.now())).body || '';
  const _lfn = (/js\/(course_auth\.v\d+\.js)\?v=\d+/.exec(_lh) || [])[1] || 'course_auth.v274.js';
  const loaderSrc = (await get(BASE + '/js/' + _lfn + '?t=' + Date.now())).body || '';
  ck('A4 course_auth.v274.js 含同步续期 + 镜像 Cookie 恢复 + 游客重签', /aidax_renew_token/.test(loaderSrc) && /cookieMirror/.test(loaderSrc) && /mint_token/.test(loaderSrc) && /jwtExpMs/.test(loaderSrc), loaderSrc.length + 'B');

  // ===== B. 续期 RPC =====
  const OWNER = 'guest:测试科技有限公司:13800001274:v274tester';
  const m = await rpc('mint_token', { p_type: 'guest', p_company: '测试科技有限公司', p_phone: '13800001274', p_loginId: 'v274tester', p_owner: OWNER });
  ck('B1 mint_token 取得初始登录凭证', !!(m.json && m.json.jwt), m.status);
  await new Promise(r => setTimeout(r, 1100)); // 同一秒内签名输入完全相同会得到相同字符串，跨秒才看得出「新令牌」
  const rn = await rpc('aidax_renew_token', { p_jwt: m.json.jwt });
  const rc = decodeJwt(rn.json && rn.json.jwt), oc = decodeJwt(m.json.jwt);
  ck('B2 aidax_renew_token 续期成功：身份 claims 保留 + 新 12h 有效期 + 新签名', !!(rn.json && rn.json.jwt) && rn.json.jwt !== m.json.jwt && rc && rc.app_role === 'learner' && rc.owner === OWNER && rc.company === '测试科技有限公司' && rc.exp - rc.iat === 43200 && rc.iat >= oc.iat, rn.status + ' exp-iat=' + (rc ? rc.exp - rc.iat : ''));
  const tam = m.json.jwt.replace(/\.([^.]+)$/, '.' + 'A'.repeat(Math.max(10, m.json.jwt.split('.')[2].length - 2)) + 'zz');
  const bad = await rpc('aidax_renew_token', { p_jwt: tam });
  ck('B3 篡改签名被拒（返回 error 而非 jwt）', !!(bad.json && bad.json.error && !bad.json.jwt), JSON.stringify(bad.json).slice(0, 120));
  const empty = await rpc('aidax_renew_token', { p_jwt: '' });
  ck('B4 空凭证被拒（不签发令牌）', !(empty.json && empty.json.jwt) && empty.status === 200 && !!(empty.json && empty.json.error), JSON.stringify(empty.json).slice(0, 120));

  // ===== C. 手机浏览器行为 =====
  const SESSION = { user: '测试科技有限公司', name: '测试科技有限公司', role: 'learner', company: '测试科技有限公司', phone: '13800001274', loginId: 'v274tester', loginType: 'guest', verified: true };
  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    // 只首屏种一次：有效凭证 + 7h 前签发（触发滑动续期）
    await page.addInitScript(({ sess, tok }) => {
      try {
        if (!sessionStorage.getItem('v274_seed')) {
          sessionStorage.setItem('v274_seed', '1');
          localStorage.setItem('ai_training_session', JSON.stringify(sess));
          localStorage.setItem('aidax_cloud_jwt', tok);
          localStorage.setItem('aidax_cloud_jwt_at', String(Date.now() - 7 * 3600 * 1000));
        }
      } catch (e) {}
    }, { sess: SESSION, tok: m.json.jwt });
    await page.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForTimeout(3000);
    let st = await page.evaluate(() => ({ view: S.view, jwt: localStorage.getItem('aidax_cloud_jwt') || '', at: localStorage.getItem('aidax_cloud_jwt_at') || '0', cookie: document.cookie.includes('aidax_m=') }));
    const nc = decodeJwt(st.jwt);
    ck('C1 手机打开 app：已登录直达（S.view=role）且 7h 旧凭证已滑动续期成新 12h 令牌', st.view === 'role' && st.jwt !== m.json.jwt && nc && nc.owner === OWNER && nc.exp - Math.floor(Date.now() / 1000) > 11 * 3600, 'view=' + st.view + ' exp-left-h=' + (nc ? ((nc.exp * 1000 - Date.now()) / 3600000).toFixed(1) : 'bad'));
    ck('C2 登录态写入镜像 Cookie aidax_m', st.cookie === true);

    // 模拟 webview 清 localStorage（Cookie 还在）→ 刷新应由镜像 Cookie 恢复
    await page.evaluate(() => { localStorage.clear(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2000);
    st = await page.evaluate(() => ({ view: S.view, sess: localStorage.getItem('ai_training_session') || '', jwt: localStorage.getItem('aidax_cloud_jwt') || '' }));
    const rs = st.sess ? JSON.parse(st.sess) : {};
    ck('C3 localStorage 被清后靠 Cookie 镜像恢复登录态（仍是 role + 原账号 + 有凭证）', st.view === 'role' && rs.loginId === 'v274tester' && !!st.jwt, 'view=' + st.view + ' loginId=' + rs.loginId);

    // 退出登录：清会话 + 清凭证 + 清镜像 Cookie → 重新打开是登录页
    const preCookie = await page.evaluate(() => document.cookie.includes('aidax_m='));
    await page.evaluate(() => { S.logout(); });
    await page.waitForTimeout(1200);
    const post = await page.evaluate(() => ({ cookie: document.cookie.includes('aidax_m='), sess: localStorage.getItem('ai_training_session'), jwt: localStorage.getItem('aidax_cloud_jwt') }));
    await page.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 }); await page.waitForTimeout(1500);
    const v2 = await page.evaluate(() => S.view);
    ck('C4 退出登录清空会话/凭证/镜像 Cookie，再打开回到登录页（不被 Cookie 复活）', preCookie && !post.cookie && !post.sess && !post.jwt && v2 === 'login', 'preCookie=' + preCookie + ' view=' + v2);
    ck('C5 手机全流程无 JS 报错', errs.length === 0, errs.slice(0, 2).join(' | '));

    // 课程页加载器 v274：带有效凭证（无权益）访问 → 正常走到「需要开通」遮罩（未登录/过期判定未被破坏）
    const p2 = await ctx.newPage();
    await p2.addInitScript(({ sess, tok }) => {
      try {
        window.AX_COURSE_AUTH_FORCE_SERVER = true; // 本地 8777 也强制走服务端鉴权分支
        localStorage.setItem('ai_training_session', JSON.stringify(sess));
        localStorage.setItem('aidax_cloud_jwt', tok);
        localStorage.setItem('aidax_cloud_jwt_at', String(Date.now()));
      } catch (e) {}
    }, { sess: SESSION, tok: rn.json.jwt });
    await p2.goto(BASE + '/' + COURSES[4], { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p2.waitForTimeout(2500);
    const g = await p2.evaluate(() => ({ h2: (document.querySelector('#ax-gate h2') || {}).textContent || '', auth: window.AX_COURSE_AUTH || null }));
    ck('C6 课程页 v274 鉴权链路正常（无权益＝「这门课需要开通后观看」而非登录过期）', g.h2.indexOf('需要开通') >= 0 && g.auth && g.auth.reason === 'no-entitlement', g.h2 + ' | ' + JSON.stringify(g.auth));
  } finally { await b.close(); }

  const pass = results.filter(r => r.ok).length;
  console.log('\n==== v274 登录态持久化：' + pass + '/' + results.length + ' 通过 ====');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
