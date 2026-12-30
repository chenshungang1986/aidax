#!/usr/bin/env node
/* v277 手机体验与首屏加载优化回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：
     A. 静态：index.html 课程数 8→11（保留 8 维）、app.html CDN 优先 + 同域兜底 2 处 + v277-mobile、
              11 页 course_auth.v277.js、加载器含无效 ping 短路与手机 CSS、4 张讲师图 <150KB。
     B. 手机浏览器（iPhone 13 390×664）：首页 11 门文案 + 客服球 44px；app.html 悬浮按钮 44px +
              密码热区 ≥40px；试看课精简条 + 热区 ≥36px + 顶栏 ≥40px + 反馈按钮 44px；
              无 404 / ERR_NAME_NOT_RESOLVED 控制台错误；0 横向溢出 / 0 pageerror。
     C. 桌面浏览器：试看条完整文案（v269 断言口径）仍在。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v277_mobile_perf.cjs
         AIDAX_BASE=https://aidax.cn       node tests/verify_v277_mobile_perf.cjs
*/
const { chromium, devices } = require('playwright');
const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..');
const CACHE = process.env.HOME + '/Library/Caches/ms-playwright';
let exe = process.env.CHROME_PATH || '';
if (!exe && fs.existsSync(CACHE)) {
  for (const d of fs.readdirSync(CACHE)) {
    if (!/^chromium-\d+$/.test(d)) continue;
    const p = CACHE + '/' + d + '/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing';
    if (fs.existsSync(p)) { exe = p; break; }
  }
}
const COURSES = ['course_auto_ai_pm_deep.html', 'course_dev_deep.html', 'course_fde_deep.html',
  'course_fde_internal_deep.html', 'course_finance_pm_deep.html', 'course_hr_deep.html',
  'course_internet_pm_deep.html', 'course_mfg_pm_deep.html', 'course_mega_pm_deep.html', 'course_mkt_deep.html',
  'course_newbie_deep.html', 'course_retail_pm_deep.html'];
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 400) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
function get(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'aidax-v277' } }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d }));
    });
    req.on('error', reject); req.setTimeout(60000, () => req.destroy(new Error('timeout')));
  });
}

(async () => {
  // ===== A. 静态 =====
  const idx = (await get(BASE + '/index.html?t=' + Date.now())).body || '';
  ck('A1 首页课程数文案 8→12（4 处）且 8 维保留',
    !/8 门/.test(idx) && (idx.match(/12 门/g) || []).length >= 4 && /8 维/.test(idx),
    '12 门=' + (idx.match(/12 门/g) || []).length + ' 8 门=' + (idx.match(/8 门/g) || []).length);
  ck('A2 首页手机端客服球规则', /v277-mobile/.test(idx) && /\.cs-btn\{width:44px;height:44px\}/.test(idx));

  const app = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  ck('A3 app.html CDN 优先 + 同域兜底 2 处 + v277-mobile',
    /cdn\.jsdelivr\.net\/gh\/chenshungang1986\/aidax@main\/js\/app\.v203\.js\?v=280/.test(app)
    && (app.match(/\.\/js\/app\.v203\.js\?v=280/g) || []).length === 2
    && /id="v277-mobile"/.test(app) && /\.login-pwd-eye/.test(app),
    '同域兜底=' + (app.match(/\.\/js\/app\.v203\.js\?v=280/g) || []).length);

  let pagesOk = true; const bad = [];
  for (const pg of COURSES) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    if (!/course_auth\.v27[78]\.js\?v=27[78]/.test(h)) { pagesOk = false; bad.push(pg); }
  }
  ck('A4 12 个课程页切 course_auth.v277/v278', pagesOk, bad.join(','));

  const ldPath = fs.existsSync(path.join(ROOT, 'js/course_auth.v278.js')) ? 'js/course_auth.v278.js' : 'js/course_auth.v277.js';
  const ld = (await get(BASE + '/' + ldPath + '?t=' + Date.now())).body || '';
  ck('A5 加载器含无效 ping 短路 + 手机热区 CSS + 试看条短文案',
    /__AX_PING_STUB/.test(ld) && /ax-v277-mobile/.test(ld) && /ax-pb-short/.test(ld)
    && /全量 11 门课/.test(ld) && /aidax_renew_token/.test(ld) && /cookieMirror/.test(ld), ld.length + 'B');

  let photosOk = true; const photoInfo = [];
  for (const fn of ['teacher_chenguan.png', 'teacher_chenguan_v2.png', 'teacher_wanjun.png', 'teacher_wanjun_v2.png']) {
    const sz = fs.existsSync(path.join(ROOT, 'images/teachers', fn)) ? fs.statSync(path.join(ROOT, 'images/teachers', fn)).size : 0;
    photoInfo.push(fn + '=' + Math.round(sz / 1024) + 'KB');
    if (sz > 150 * 1024) photosOk = false;
  }
  ck('A6 4 张讲师图均 <150KB（原 ~460KB）', photosOk, photoInfo.join(' '));

  // ===== B. 手机浏览器 =====
  const b = await chromium.launch({ executablePath: exe || undefined, args: ['--autoplay-policy=no-user-gesture-required'] });
  const ctx = await b.newContext({ ...devices['iPhone 13'] });
  const watch = p => {
    const errs = []; const cerrs = [];
    p.on('pageerror', e => errs.push(e.message));
    p.on('console', m => { if (m.type() === 'error') cerrs.push(m.text()); });
    return { errs, cerrs };
  };
  const badNet = a => a.filter(x => /404|ERR_NAME_NOT_RESOLVED|Failed to load resource/.test(x));

  // B1 首页
  {
    const p = await ctx.newPage(); const w = watch(p);
    await p.goto(BASE + '/index.html', { waitUntil: 'load', timeout: 90000 });
    const m = await p.evaluate(() => {
      const b = document.querySelector('.cs-widget .cs-btn');
      const r = b && b.getBoundingClientRect();
      return { ov: document.documentElement.scrollWidth - window.innerWidth,
        csW: r ? Math.round(r.width) : 0, csH: r ? Math.round(r.height) : 0,
        txt: (document.body.innerText || '').slice(0, 700) };
    });
    ck('B1 首页手机：12 门文案 + 客服球 44px + 0 溢出/报错',
      /12 门岗位实战课/.test(m.txt) && !/8 门岗位实战课/.test(m.txt)
      && m.csW <= 48 && m.csH <= 48 && m.ov === 0 && w.errs.length === 0,
      JSON.stringify({ csW: m.csW, csH: m.csH, ov: m.ov, errs: w.errs, cerrs: badNet(w.cerrs) }));
    await p.close();
  }

  // B2 app.html
  {
    const p = await ctx.newPage(); const w = watch(p);
    await p.goto(BASE + '/app.html', { waitUntil: 'load', timeout: 90000 });
    await p.waitForTimeout(1200);
    await p.evaluate(() => { if (typeof S !== 'undefined') S.loginMode('account'); });
    await p.waitForTimeout(300);
    const m = await p.evaluate(() => {
      const rect = s => { const e = document.querySelector(s); const r = e && e.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; };
      return { ov: document.documentElement.scrollWidth - window.innerWidth,
        hasS: typeof S !== 'undefined', fb: rect('.fb-fab'), cs: rect('.cs-widget .cs-btn'),
        eye: rect('.login-pwd-eye'), fbFont: getComputedStyle(document.querySelector('.fb-fab')).fontSize };
    });
    ck('B2 app.html 手机：CDN 主脚本就绪 + 悬浮按钮 44px + 密码热区 ≥40px',
      m.hasS && m.fb && m.fb.w <= 48 && m.fb.h <= 48 && m.cs && m.cs.w <= 48 && m.cs.h <= 48
      && m.eye && m.eye.w >= 40 && m.eye.h >= 40 && m.ov === 0 && w.errs.length === 0,
      JSON.stringify(m));
    await p.close();
  }

  // B3 试看课手机
  {
    const p = await ctx.newPage(); const w = watch(p);
    await p.goto(BASE + '/course_mfg_pm_deep.html?preview=1', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForSelector('#ax-preview-bar', { timeout: 45000 });
    await p.waitForTimeout(800);
    const m = await p.evaluate(() => {
      const rect = s => { const e = document.querySelector(s); const r = e && e.getBoundingClientRect(); return r ? { w: Math.round(r.width), h: Math.round(r.height) } : null; };
      const short = document.querySelector('#ax-preview-bar .ax-pb-short');
      const long = document.querySelector('#ax-preview-bar .ax-pb-long');
      return { ov: document.documentElement.scrollWidth - window.innerWidth,
        shortShown: short ? getComputedStyle(short).display !== 'none' : false,
        longHidden: long ? getComputedStyle(long).display === 'none' : false,
        redeem: rect('#ax-pv-redeem'), price: rect('#ax-pv-price'), x: rect('.ax-pb-x'),
        home: rect('.lc-home'), sb: rect('.sb-btn'), gear: rect('.gear'), fab: rect('#lf-fab'),
        shortTxt: short ? short.textContent : '' };
    });
    const hot = m.redeem && m.price && m.x && m.redeem.h >= 36 && m.price.h >= 36 && m.x.w >= 36 && m.x.h >= 36;
    const top = m.home && m.sb && m.gear && m.home.h >= 40 && m.sb.h >= 40 && m.gear.h >= 40;
    const fab = m.fab && m.fab.w <= 48 && m.fab.h <= 48;
    ck('B3 试看课手机：精简条 + 热区 + 顶栏 ≥40px + 反馈收起 + 无无效 ping 报错',
      m.shortShown && m.longHidden && hot && top && fab && m.ov === 0
      && w.errs.length === 0 && badNet(w.cerrs).length === 0,
      JSON.stringify({ m, errs: w.errs, cerrs: badNet(w.cerrs) }));
    await p.close();
  }

  // ===== C. 桌面试看条完整文案 =====
  {
    const ctxD = await b.newContext({ viewport: { width: 1280, height: 800 } });
    const p = await ctxD.newPage();
    await p.goto(BASE + '/course_mfg_pm_deep.html?preview=1', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForSelector('#ax-preview-bar', { timeout: 45000 });
    const m = await p.evaluate(() => {
      const long = document.querySelector('#ax-preview-bar .ax-pb-long');
      const short = document.querySelector('#ax-preview-bar .ax-pb-short');
      return { longVisible: long ? getComputedStyle(long).display !== 'none' : false,
        shortHidden: short ? getComputedStyle(short).display === 'none' : false,
        txt: long ? long.textContent : '' };
    });
    ck('C1 桌面试看条保留完整价格文案（v269 口径）',
      m.longVisible && m.shortHidden && /体验版 ¥199 \/ 14 天/.test(m.txt) && /全量 11 门课/.test(m.txt), m.txt);
    await ctxD.close();
  }

  await b.close();
  const pass = results.filter(r => r.ok).length;
  console.log('V277_RESULT ' + pass + '/' + results.length + (pass === results.length ? ' ALL_PASS' : ' HAS_FAIL'));
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(2); });
