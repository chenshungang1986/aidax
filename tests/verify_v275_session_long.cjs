#!/usr/bin/env node
/* v275 登录态延长回归（本地 8777 / 线上 aidax.cn 均可）
   目标：按行业通用规则（短期凭证 12h + 滑动续期 + 绝对上限）把「保持登录」延长到
         90 天滑动 / 180 天绝对上限；镜像 Cookie 90 天。
   覆盖：
     A. 静态：app.html → app.v200.js?v=275（2 处）、9 课程页 → course_auth.v275.js?v=275、
             两个文件含 90 天常量与续期逻辑。
     B. RPC：过期 40 天 / 89 天可续（模拟关闭页面很久再打开）；91 天拒；
             绝对上限 181 天拒、179 天可续且 auth_time 保持。
     C. 手机浏览器：40 天过期凭证打开 app → 自动续期回到已登录；镜像 Cookie 有效期 ≈ 90 天；
             课程页 40 天过期凭证 → 同步续期后走鉴权链路（无权益显示「需要开通」）；零报错。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v275_session_long.cjs
         AIDAX_BASE=https://aidax.cn       node tests/verify_v275_session_long.cjs
*/
const { chromium } = require('playwright');
const crypto = require('crypto');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const { Client } = require('pg');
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
      headers: Object.assign({ 'User-Agent': 'aidax-test-v275', 'Content-Type': 'application/json' }, d ? { 'Content-Length': Buffer.byteLength(d) } : {}, headers || {}) },
      res => { let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
    r.on('error', reject); r.setTimeout(90000, () => r.destroy(new Error('timeout')));
    if (d) r.write(d); r.end();
  });
}
const get = u => req('GET', u, null, {});
function decodeJwt(t) {
  try { return JSON.parse(Buffer.from(String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); } catch (e) { return null; }
}
async function rpc(name, body) {
  const r = await req('POST', SB + '/rest/v1/rpc/' + name, body, { apikey: ANON, Authorization: 'Bearer ' + ANON });
  let j = null; try { j = JSON.parse(r.body); } catch (e) {}
  return { status: r.status, json: j };
}
function dbUrl() {
  const ROOT = path.join(__dirname, '..');
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  return '';
}

(async () => {
  // ===== A. 静态 =====
  const appHtml = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  const _am = /\.\/js\/(app\.v\d+\.js)\?v=(\d+)/.exec(appHtml) || [];
  ck('A1 app.html 主脚本引用一致且 >= v275（主 + 兜底 2 处）', _am.length > 0 && Number(_am[2]) >= 275 && (appHtml.match(new RegExp('\\./js/' + _am[1].replace(/\./g, '\\.') + '\\?v=' + _am[2], 'g')) || []).length === 2 && !/app\.v199\.js\?v=274/.test(appHtml), (appHtml.match(/app\.v\d+\.js\?v=\d+/g) || []).join(','));
  const appSrc = (await get(BASE + '/js/' + (_am[1] || 'app.v200.js') + '?t=' + Date.now())).body || '';
  ck('A2 主站脚本（' + (_am[1] || 'app.v200.js') + '）：镜像 Cookie 90 天 + 续期/镜像/登出清理仍在', /90 \* 86400 \* 1000/.test(appSrc) && /max-age=' \+ \(90 \* 86400\)/.test(appSrc) && /S\.renewCloudToken = function/.test(appSrc) && /aidax_renew_token/.test(appSrc) && /__aidaxMirror && window\.__aidaxMirror\.clear/.test(appSrc), appSrc.length + 'B');

  let pagesOk = true; const badPages = []; let loaderFile = 'course_auth.v275.js';
  for (const pg of COURSES) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    const lm = /js\/(course_auth\.v(\d+)\.js)\?v=(\d+)/.exec(h) || [];
    if (Number(lm[3]) >= 275) loaderFile = lm[1] || loaderFile;
    const ok = Number(lm[3]) >= 275 && /aidax_cloud_jwt/.test(h) && /退出登录<\/button>/.test(h) && /aidax_m=; path=\//.test(h);
    if (!ok) { pagesOk = false; badPages.push(pg); }
  }
  ck('A3 11 个课程页切到 course_auth >= v275（退出登录/镜像清理保留）', pagesOk, badPages.join(','));

  const loaderSrc = (await get(BASE + '/js/' + loaderFile + '?t=' + Date.now())).body || '';
  ck('A4 ' + loaderFile + '：镜像 Cookie 90 天 + 同步续期 + 镜像恢复 + 游客重签', /90 \* 86400 \* 1000/.test(loaderSrc) && /max-age=' \+ \(90 \* 86400\)/.test(loaderSrc) && /aidax_renew_token/.test(loaderSrc) && /cookieMirror/.test(loaderSrc) && /mint_token/.test(loaderSrc), loaderSrc.length + 'B');

  // ===== B. 续期 RPC 窗口 =====
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  let sec;
  try { sec = (await c.query("select val from aidax_private.secrets where key='jwt'")).rows[0].val; } finally { await c.end(); }
  const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  const sign = p => { const body = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64u(JSON.stringify(p)); return body + '.' + b64u(crypto.createHmac('sha256', sec).update(body).digest()); };
  const now = Math.floor(Date.now() / 1000);
  const OWNER = 'guest:测试科技有限公司:13800001275:v275tester';
  const base = { role: 'authenticated', app_role: 'learner', company: '测试科技有限公司', companyId: '', owner: OWNER, iss: SB + '/auth/v1', aud: 'authenticated' };
  const mk = (expOff, iatOff, authTime) => sign(Object.assign({}, base, { iat: now + iatOff, exp: now + expOff }, authTime ? { auth_time: authTime } : {}));

  const r40 = await rpc('aidax_renew_token', { p_jwt: mk(-40 * 86400, -40 * 86400 - 3600) });
  const c40 = decodeJwt(r40.json && r40.json.jwt);
  ck('B1 过期 40 天的凭证仍可续期（关闭页面 40 天后打开＝自动回到登录态）', !!(r40.json && r40.json.jwt) && c40 && c40.exp - c40.iat === 43200 && c40.owner === OWNER && Math.abs(c40.auth_time - (now - 40 * 86400 - 3600)) <= 3, r40.json && (r40.json.error || ('exp-iat=' + (c40 && (c40.exp - c40.iat)) + ' auth_time-ago-d=' + (c40 ? ((now - c40.auth_time) / 86400).toFixed(1) : '?'))));

  const r89 = await rpc('aidax_renew_token', { p_jwt: mk(-89 * 86400, -89 * 86400 - 3600) });
  ck('B2 过期 89 天（窗口内最后一段）可续', !!(r89.json && r89.json.jwt), r89.json && (r89.json.error || 'ok'));

  const r91 = await rpc('aidax_renew_token', { p_jwt: mk(-91 * 86400, -91 * 86400 - 3600) });
  ck('B3 过期 91 天（超出 90 天滑动窗口）被拒 → 要求重新登录', !!(r91.json && r91.json.error && !r91.json.jwt), JSON.stringify(r91.json).slice(0, 120));

  const rAbs = await rpc('aidax_renew_token', { p_jwt: mk(3600, -3600, now - 181 * 86400) });
  ck('B4 首次登录已 181 天（超 180 天绝对上限）即使凭证未过期也拒绝续期', !!(rAbs.json && rAbs.json.error && !rAbs.json.jwt) && /最长有效期/.test(rAbs.json.error), JSON.stringify(rAbs.json).slice(0, 120));

  const rIn = await rpc('aidax_renew_token', { p_jwt: mk(3600, -3600, now - 179 * 86400) });
  const cIn = decodeJwt(rIn.json && rIn.json.jwt);
  ck('B5 首次登录 179 天仍在绝对上限内可续，且 auth_time 原样保留（不被续期重置）', !!(rIn.json && rIn.json.jwt) && cIn && Math.abs(cIn.auth_time - (now - 179 * 86400)) <= 3, rIn.json && (rIn.json.error || ('auth_time=' + (cIn && cIn.auth_time))));

  // ===== C. 手机浏览器 =====
  const SESSION = { user: '测试科技有限公司', name: '测试科技有限公司', role: 'learner', company: '测试科技有限公司', phone: '13800001275', loginId: 'v275tester', loginType: 'guest', verified: true };
  const oldJwt = mk(-40 * 86400, -40 * 86400 - 3600); // 40 天前签发、已过期 40 天
  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', e => errs.push(e.message));
    await page.addInitScript(({ sess, tok }) => {
      try {
        if (!sessionStorage.getItem('v275_seed')) {
          sessionStorage.setItem('v275_seed', '1');
          localStorage.setItem('ai_training_session', JSON.stringify(sess));
          localStorage.setItem('aidax_cloud_jwt', tok);
          localStorage.setItem('aidax_cloud_jwt_at', String(Date.now() - 40 * 86400 * 1000));
        }
      } catch (e) {}
    }, { sess: SESSION, tok: oldJwt });
    await page.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForTimeout(3500);
    const st = await page.evaluate(() => ({ view: S.view, jwt: localStorage.getItem('aidax_cloud_jwt') || '', cookie: document.cookie.includes('aidax_m=') }));
    const nc = decodeJwt(st.jwt);
    ck('C1 手机打开 app（凭证已过期 40 天）：自动续期成功、直达已登录页', st.view === 'role' && st.jwt !== oldJwt && nc && nc.owner === OWNER && nc.exp - Math.floor(Date.now() / 1000) > 11 * 3600, 'view=' + st.view + ' exp-left-h=' + (nc ? ((nc.exp * 1000 - Date.now()) / 3600000).toFixed(1) : 'bad'));
    ck('C2 登录态写入镜像 Cookie aidax_m', st.cookie === true);
    const cks = await ctx.cookies(BASE);
    const mc = cks.find(x => x.name === 'aidax_m');
    const days = mc && mc.expires > 0 ? (mc.expires - Date.now() / 1000) / 86400 : -1;
    ck('C3 镜像 Cookie 有效期 ≈ 90 天', days > 85 && days <= 91, 'days=' + days.toFixed(1));

    // 模拟「关掉页面 40 天后再打开」等价路径：localStorage 被清 + Cookie 仍在 → 由镜像恢复并续期
    await page.evaluate(() => { localStorage.clear(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForTimeout(2500);
    const st2 = await page.evaluate(() => ({ view: S.view, sess: localStorage.getItem('ai_training_session') || '', jwt: localStorage.getItem('aidax_cloud_jwt') || '' }));
    const rs = st2.sess ? JSON.parse(st2.sess) : {};
    ck('C4 镜像 Cookie 恢复登录态（90 天内有效，原账号 + 新凭证）', st2.view === 'role' && rs.loginId === 'v275tester' && !!st2.jwt, 'view=' + st2.view + ' loginId=' + rs.loginId);

    // 课程页：40 天过期凭证 + FORCE_SERVER → 同步续期后走鉴权（无权益＝需要开通，不是登录过期）
    const p2 = await ctx.newPage();
    const errs2 = []; p2.on('pageerror', e => errs2.push(e.message));
    await p2.addInitScript(({ sess, tok }) => {
      try {
        window.AX_COURSE_AUTH_FORCE_SERVER = true;
        localStorage.setItem('ai_training_session', JSON.stringify(sess));
        localStorage.setItem('aidax_cloud_jwt', tok);
        localStorage.setItem('aidax_cloud_jwt_at', String(Date.now() - 40 * 86400 * 1000));
      } catch (e) {}
    }, { sess: SESSION, tok: oldJwt });
    await p2.goto(BASE + '/' + COURSES[4], { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p2.waitForTimeout(3000);
    const g = await p2.evaluate(() => ({ h2: (document.querySelector('#ax-gate h2') || {}).textContent || '', auth: window.AX_COURSE_AUTH || null, jwt: localStorage.getItem('aidax_cloud_jwt') || '' }));
    const gc = decodeJwt(g.jwt);
    ck('C5 课程页（凭证过期 40 天）同步续期成功 → 链路正常（无权益显示「需要开通」而非登录过期）', g.h2.indexOf('需要开通') >= 0 && g.auth && g.auth.reason === 'no-entitlement' && g.jwt !== oldJwt && gc && gc.exp - Math.floor(Date.now() / 1000) > 11 * 3600, g.h2 + ' | ' + JSON.stringify(g.auth) + ' | renewed=' + (g.jwt !== oldJwt));
    ck('C6 手机全流程无 JS 报错', errs.length === 0 && errs2.length === 0, errs.concat(errs2).slice(0, 2).join(' | '));
  } finally { await b.close(); }

  const pass = results.filter(r => r.ok).length;
  console.log('\n==== v275 登录态延长（90 天滑动 / 180 天上限）：' + pass + '/' + results.length + ' 通过 ====');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
