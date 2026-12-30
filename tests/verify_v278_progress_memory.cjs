/* v278 学习进度记忆专项回归（本地 8777 全量；线上只跑静态检查）
 * 运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v278_progress_memory.cjs
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');
const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.AIDAX_BASE || 'http://127.0.0.1:8777';
const IS_LOCAL = /127\.0\.0\.1|localhost/.test(BASE);
const COURSES = fs.readdirSync(ROOT).filter(f => /^course_.*_deep\.html$/.test(f)).sort();
const CACHE = process.env.HOME + '/Library/Caches/ms-playwright';
let exe = '';
for (const d of fs.readdirSync(CACHE)) {
  if (!/^chromium-\d+$/.test(d)) continue;
  const p = CACHE + '/' + d + '/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
  if (fs.existsSync(p)) { exe = p; break; }
}
let pass = 0, fail = 0;
function ck(name, ok, detail) {
  if (ok) { pass++; console.log('  PASS', name, detail ? '(' + detail + ')' : ''); }
  else { fail++; console.log('  FAIL', name, detail ? '(' + detail + ')' : ''); }
}
function get(url) {
  return new Promise((res, rej) => {
    const mod = url.startsWith('https') ? require('https') : require('http');
    mod.get(url, { headers: { 'User-Agent': 'aidax-v278' } }, r => {
      let b = ''; r.on('data', c => b += c); r.on('end', () => res({ status: r.statusCode, body: b }));
    }).on('error', rej);
  });
}
const sess = (loginId, phone) => ({
  role: 'guest', loginType: 'guest', loginId, company: '测试公司', phone: phone || '13800000000',
  user: '测试学员', name: '测试学员', timestamp: Date.now()
});
function mirrorCookie(s, url) {
  return { name: 'aidax_m', value: encodeURIComponent(JSON.stringify({ s, j: '', a: '', t: Date.now() })), url };
}
(async () => {
  console.log('=== v278 学习进度记忆回归 @', BASE, '===');
  const loader = (await get(BASE + '/js/course_auth.v278.js?t=' + Date.now())).body || '';
  ck('A1 v278 加载器含进度镜像/恢复/深链保护',
    /aidax_p/.test(loader) && /ownerKeyOf/.test(loader) && /syncProgMirror/.test(loader)
    && /findProgStore/.test(loader) && /compactProg/.test(loader) && /history\.replaceState/.test(loader)
    && /__AX_PING_STUB/.test(loader) && /ax-v277-mobile/.test(loader), loader.length + 'B');
  let pagesOk = true, bad = [];
  for (const pg of COURSES) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    if (!/course_auth\.v278\.js\?v=278/.test(h)) { pagesOk = false; bad.push(pg); }
  }
  ck('A2 12 个课程页切 course_auth.v278.js?v=278', pagesOk && COURSES.length === 12, bad.join(','));

  if (!IS_LOCAL) {
    console.log('\n线上仅执行静态检查（动态场景需本地 8777 夹具）');
    console.log('RESULT', pass + '/' + (pass + fail), 'FAIL=' + fail);
    process.exit(fail ? 1 : 0);
  }

  const b = await chromium.launch({ executablePath: exe });
  const URL = BASE + '/course_mfg_pm_deep.html';
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  await ctx.addCookies([mirrorCookie(sess('g_test_1'), URL)]);
  const p = await ctx.newPage();
  await p.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await p.waitForTimeout(1000);
  await p.evaluate(() => {
    openUnit('M0U3');
    prog.pos['M0U3'] = 4; // 看到第 5 屏、尚未结算 → 重进应仍在看视频步并恢复到第 5 屏
    saveProg();
  });
  await p.waitForTimeout(500);
  const pc = await p.evaluate(() => document.cookie.match(/aidax_p=([^;]+)/) ? decodeURIComponent(document.cookie.match(/aidax_p=([^;]+)/)[1]) : '');
  let po = null; try { po = JSON.parse(pc); } catch (e) {}
  ck('A3 学习后写入 aidax_p 精简镜像', !!(po && po.v && po.v.cur === 'M0U3' && po.v.pos && po.v.pos.M0U3 === 4 && pc.length < 3600), pc.length + 'chars');

  // A4 保留 localStorage 重进
  const p2 = await ctx.newPage();
  await p2.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await p2.waitForTimeout(1000);
  ck('A4 localStorage 保留时恢复上次单元与屏位', await p2.evaluate(() =>
    typeof prog !== 'undefined' && prog.cur === 'M0U3' && prog.pos['M0U3'] === 4
    && document.querySelectorAll('#p-dots i')[4]?.classList.contains('on')));
  await p2.close();

  // A5 手机清 localStorage 保留 Cookie → 应恢复登录态 + 单元 + 屏位
  await p.evaluate(() => localStorage.clear());
  const p3 = await ctx.newPage();
  await p3.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await p3.waitForTimeout(1100);
  const r3 = await p3.evaluate(() => ({
    loginId: JSON.parse(localStorage.getItem('ai_training_session') || '{}').loginId,
    cur: typeof prog !== 'undefined' ? prog.cur : null,
    pos: typeof prog !== 'undefined' && prog.pos ? prog.pos['M0U3'] : null,
    dot: document.querySelectorAll('#p-dots i')[4]?.classList.contains('on')
  }));
  ck('A5 清 localStorage 后恢复登录态/上次单元/上次屏位',
    r3.loginId === 'g_test_1' && r3.cur === 'M0U3' && r3.pos === 4 && r3.dot === true, JSON.stringify(r3));
  await p3.close();

  // A6 同模块深链 ?m=M0 不覆盖上次单元
  await p.evaluate(() => { openUnit('M0U3'); prog.pos['M0U3'] = 4; saveProg(); });
  await p.waitForTimeout(300);
  const p4 = await ctx.newPage();
  await p4.goto(URL + '?m=M0', { waitUntil: 'load', timeout: 60000 });
  await p4.waitForTimeout(1000);
  ck('A6 主站 ?m=M0 同模块深链保留上次单元', await p4.evaluate(() => typeof prog !== 'undefined' && prog.cur === 'M0U3'));
  await p4.close();

  // A7 跨模块深链 ?m=M2 仍定位到 M2 首单元
  const p5 = await ctx.newPage();
  await p5.goto(URL + '?m=M2', { waitUntil: 'load', timeout: 60000 });
  await p5.waitForTimeout(1000);
  ck('A7 主站 ?m=M2 跨模块深链仍定位 M2U1', await p5.evaluate(() => typeof prog !== 'undefined' && prog.cur === 'M2U1'));
  await p5.close();

  // A8 换账号不串号
  const ctx2 = await b.newContext({ ...devices['iPhone 13'] });
  await ctx2.addCookies([mirrorCookie(sess('g_other', '13900000000'), URL)]);
  const p6 = await ctx2.newPage();
  await p6.goto(URL, { waitUntil: 'load', timeout: 60000 });
  await p6.waitForTimeout(1000);
  ck('A8 换账号隔离（不恢复他人进度）', await p6.evaluate(() =>
    typeof prog !== 'undefined' && prog.cur === 'M0U1' && !Object.keys(localStorage).some(k => k.indexOf('aidax_p') === 0)));
  await ctx2.close();

  // A9 试看页不写进度镜像
  const ctx3 = await b.newContext({ ...devices['iPhone 13'] });
  const p7 = await ctx3.newPage();
  await p7.goto(URL + '?preview=1', { waitUntil: 'load', timeout: 60000 });
  await p7.waitForTimeout(1000);
  ck('A9 试看页不写 aidax_p（不污染正式进度）', await p7.evaluate(() => !/aidax_p=/.test(document.cookie)));
  await ctx3.close();

  await b.close();
  console.log('RESULT', pass + '/' + (pass + fail), 'FAIL=' + fail);
  process.exit(fail ? 1 : 0);
})();
