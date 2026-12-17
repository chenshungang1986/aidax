#!/usr/bin/env node
/* v270 音频签名网关回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：
   A. 网关安全：无票 / 坏票 / 坏签 / 篡改 / 过期 403；跨课票 403；路径遍历 400；
      授权用户拿到的票据 → 302 到 Storage 签名 URL，跟随 Range 请求返回 206 且为 audio/mp4；
      未签名直连私有桶被拒。
   B. 9 门课浏览器实测：强制服务端模式 + 临时邀请码身份 → 课程脚本注入前的 prelude 把 audUrl 指向网关；
      点击播放后音频请求全部走 /functions/v1/aidax-audio（302 → 签名 URL → 206），
      currentTime 走动、无 jsdelivr 音频请求、无 JS 报错。
   C. 试看模式（?preview=1）不带音频票据、不请求网关；本地回退（localhost 默认）不受影响。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v270_audio_gate.cjs
   线上可选：AIDAX_AUDIO_PRIVATE=1（音频仓置私有后校验旧 CDN 链接不再 200）
*/
const { chromium } = require('playwright');
const crypto = require('crypto');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const { provision } = require('./lib/course_auth_fixture.cjs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const ONLINE = /aidax\.cn/.test(BASE);
const OUT = path.join(__dirname, '..', 'review_v270_audio_gate');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
const GW = SB + '/functions/v1/aidax-audio';
const COURSES = [
  { page: 'course_dev_deep.html', slug: 'dev_deep', units: 65 },
  { page: 'course_mkt_deep.html', slug: 'mkt_deep', units: 64 },
  { page: 'course_hr_deep.html', slug: 'hr_deep', units: 64 },
  { page: 'course_fde_internal_deep.html', slug: 'fde_internal', units: 64 },
  { page: 'course_finance_pm_deep.html', slug: 'finance_pm', units: 64 },
  { page: 'course_newbie_deep.html', slug: 'newbie_deep', units: 64 },
  { page: 'course_retail_pm_deep.html', slug: 'retail_pm', units: 64 },
  { page: 'course_auto_ai_pm_deep.html', slug: 'auto_ai_pm', units: 64 },
  { page: 'course_fde_deep.html', slug: 'fde_deep', units: 65 }
];
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 300) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 220) : ''));
}
function envGet(k) {
  try {
    for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) {
      const m = line.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.+?)\\s*$'));
      if (m) return m[1].replace(/^["']|["']$/g, '');
    }
  } catch (e) {}
  return '';
}
const HMAC = process.env.AIDAX_AUDIO_HMAC || envGet('AIDAX_AUDIO_HMAC');
function sign(slug, exp) {
  return crypto.createHmac('sha256', HMAC).update('audio:v1:' + slug + ':' + exp).digest('hex');
}
function ticket(slug, exp) { return slug + '.' + exp + '.' + sign(slug, exp); }

function raw(url, opts) {
  opts = opts || {};
  return new Promise((resolve, reject) => {
    const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request({
      hostname: u.hostname, path: u.pathname + u.search, method: opts.method || 'GET',
      headers: Object.assign({ 'User-Agent': 'aidax-test-v270' }, opts.headers || {})
    }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}
async function postJson(url, body, headers) {
  const d = JSON.stringify(body);
  const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request({
      hostname: u.hostname, path: u.pathname + u.search, method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(d) }, headers || {})
    }, res => { let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
    req.setTimeout(30000, () => req.destroy(new Error('timeout')));
    req.on('error', reject); req.write(d); req.end();
  });
}
function gw(p, t) {
  return GW + '?p=' + encodeURIComponent(p) + (t !== undefined ? '&t=' + encodeURIComponent(t) : '');
}

async function openCourse(browser, cfg, seed, opts) {
  opts = opts || {};
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.addInitScript(({ seed, opts }) => {
    try { localStorage.clear(); } catch (e) {}
    if (seed) {
      window.AX_COURSE_AUTH_FORCE_SERVER = true;
      try {
        if (seed.session) localStorage.setItem('ai_training_session', JSON.stringify(seed.session));
        if (seed.jwt) localStorage.setItem('aidax_cloud_jwt', seed.jwt);
        if (seed.redeem) localStorage.setItem('aidax_redeem', JSON.stringify(seed.redeem));
      } catch (e) {}
    }
  }, { seed, opts });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(e.message));
  const reqs = []; const resps = [];
  p.on('request', r => {
    const u = r.url();
    if (/aidax-audio|\/storage\/v1\/object\/sign|\.m4a|\.mp3/i.test(u)) reqs.push({ m: r.method(), u });
  });
  p.on('response', r => {
    const u = r.url();
    if (/aidax-audio|\/storage\/v1\/object\/sign/i.test(u)) resps.push({ s: r.status(), u });
  });
  await p.goto(BASE + '/' + cfg.page, { waitUntil: 'domcontentloaded', timeout: 90000 });
  await p.waitForFunction(() => typeof window.AX_COURSE_AUTH !== 'undefined', null, { timeout: 30000 });
  if (opts.play) {
    await p.waitForTimeout(600);
    try {
      await p.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b => /播放/.test(b.innerText || '')), null, { timeout: 20000 });
    } catch (e) {}
    const before = await p.evaluate(() => {
      const a = window.__playerAudio || document.querySelector('audio');
      return a ? { src: a.src, paused: a.paused, ct: a.currentTime } : null;
    });
    if (!before || before.paused) {
      await p.evaluate(() => {
        const b = Array.from(document.querySelectorAll('button')).find(x => /播放/.test(x.innerText || ''));
        if (b) b.click();
      });
    }
    await p.waitForTimeout(4500);
    const st = await p.evaluate(() => {
      const a = window.__playerAudio || document.querySelector('audio');
      const info = {
        auth: window.AX_COURSE_AUTH || null, gate: !!document.getElementById('ax-gate'),
        ag: window.AX_AUDIO_GATE || null, audUrlType: typeof window.audUrl,
        sample: '', audio: null, units: -1, course: typeof COURSE !== 'undefined'
      };
      try { info.units = (COURSE.modules || []).reduce((x, m) => x + (m.units || []).length, 0); } catch (e) {}
      try { info.sample = window.audUrl('audio/hr_deep/M0U1_0.m4a'); } catch (e) { info.sample = 'ERR ' + e.message; }
      if (a) info.audio = { src: a.src, ct: a.currentTime, dur: a.duration, paused: a.paused, rs: a.readyState, err: a.error ? a.error.code : null };
      return info;
    });
    if (opts.shot) await p.screenshot({ path: path.join(SHOTS, opts.shot + '.png') }).catch(() => {});
    await ctx.close();
    return Object.assign(st, { errs, reqs, resps, pre: before });
  }
  await p.waitForTimeout(600);
  const r = await p.evaluate(() => {
    let units = -1;
    try { units = (COURSE.modules || []).reduce((x, m) => x + (m.units || []).length, 0); } catch (e) {}
    return {
      auth: window.AX_COURSE_AUTH || null, gate: !!document.getElementById('ax-gate'),
      ag: window.AX_AUDIO_GATE || null, audUrlType: typeof window.audUrl,
      units, course: typeof COURSE !== 'undefined',
      injected: document.querySelectorAll('script[data-course-auth]').length
    };
  });
  await ctx.close();
  return Object.assign(r, { errs: errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)), reqs, resps });
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  ck('A0 本地 .env 读到 AIDAX_AUDIO_HMAC（仅测试端用来造过期/跨课票）', /^[0-9a-f]{64}$/.test(HMAC || ''), HMAC ? HMAC.length + 'hex' : 'missing');
  const nowS = Math.floor(Date.now() / 1000);
  const P_HR = 'audio/hr_deep/M0U1_0.m4a';
  const P_DEV = 'audio/dev_deep/M00U1_0.m4a';

  // ===== A. 网关安全（不出网即可测的拒绝分支） =====
  let r = await raw(gw(P_HR));
  ck('A1 无票据请求网关 → 403 bad-ticket', r.status === 403 && /bad-ticket/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  r = await raw(gw(P_HR, 'hr_deep.' + (nowS + 600) + '.' + '0'.repeat(64)));
  ck('A2 伪造签名 → 403 bad-signature', r.status === 403 && /bad-signature/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  const goodHr = ticket('hr_deep', nowS + 600);
  r = await raw(gw(P_HR, goodHr.slice(0, -2) + (goodHr.slice(-2) === 'aa' ? 'bb' : 'aa')));
  ck('A3 篡改票据签名 → 403 bad-signature', r.status === 403 && /bad-signature/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  const expOld = nowS - 10;
  r = await raw(gw(P_HR, 'hr_deep.' + expOld + '.' + sign('hr_deep', expOld)));
  ck('A4 签名正确但已过期（exp=now-10）→ 403 ticket-expired', r.status === 403 && /ticket-expired/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  r = await raw(gw(P_DEV, goodHr));
  ck('A5 跨课用票（hr 票请求 dev 音频）→ 403 path-not-in-slug', r.status === 403 && /path-not-in-slug/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  r = await raw(gw('audio/hr_deep/../dev_deep/M00U1_0.m4a', goodHr));
  ck('A6 路径遍历 ../ → 400 bad-path', r.status === 400 && /bad-path/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  r = await raw(gw('audio/hr_deep/x.txt', goodHr));
  ck('A7 非音频扩展名 → 400 bad-path', r.status === 400 && /bad-path/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  r = await raw(gw(P_HR, ticket('no_such_slug', nowS + 600)));
  ck('A8 未知 slug 的有效签名票 → 403 unknown-slug', r.status === 403 && /unknown-slug/.test(r.body.toString()), r.status + ' ' + r.body.toString().slice(0, 60));
  // 未签名直连私有桶
  r = await raw(SB + '/storage/v1/object/aidax-audio/audio/hr_deep/M0U1_0.m4a');
  ck('A9 未签名直连私有桶对象被拒（非 200）', r.status !== 200 && r.status >= 400, r.status + ' ' + r.body.toString().slice(0, 60));
  // 有效票 → 302 → 签名 URL → Range 206
  r = await raw(gw(P_HR, goodHr));
  const loc = r.headers.location || '';
  ck('A10 有效票 → 302 到 Storage 签名 URL（Cache-Control: private, no-store）', r.status === 302 && loc.indexOf(SB + '/storage/v1/object/sign/aidax-audio/') === 0 && /token=/.test(loc) && /private/.test(r.headers['cache-control'] || ''), r.status + ' ' + loc.slice(0, 90));
  if (loc) {
    const r2 = await raw(loc, { headers: { Range: 'bytes=0-1023' } });
    ck('A11 跟随签名 URL 带 Range → 206、audio/mp4、首字节为 MP4 ftyp', r2.status === 206 && /audio\/mp4|audio\/m4a|video\/mp4|application\/octet-stream/.test(r2.headers['content-type'] || '') && /bytes 0-1023\//.test(r2.headers['content-range'] || '') && /ftyp/.test(r2.body.slice(0, 32).toString('latin1')), r2.status + ' ' + (r2.headers['content-type'] || '') + ' ' + (r2.headers['content-range'] || '') + ' ' + r2.body.slice(4, 8).toString('latin1'));
    ck('A12 签名 URL 返回 CORS 允许跨域（Access-Control-Allow-Origin）', !!r2.headers['access-control-allow-origin'], r2.headers['access-control-allow-origin'] || 'none');
  }

  // ===== D. RPC 票据签发（授权身份） =====
  let fix = null;
  const b = await chromium.launch({ headless: true, executablePath: CHROME, args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    fix = await provision();
    const hr = await postJson(SB + '/rest/v1/rpc/aidax_course_content', { p_slug: 'hr_deep' }, { apikey: ANON, Authorization: 'Bearer ' + fix.jwt });
    let hrj = null; try { hrj = JSON.parse(hr.body); } catch (e) {}
    const au = hrj && hrj.audio;
    ck('D1 授权身份调 RPC：响应带 audio{base,ticket,exp}，base 指向网关、ticket 三段式、exp 约 6h',
      !!au && au.base === GW && /^hr_deep\.\d+\.[0-9a-f]{64}$/.test(au.ticket || '') && au.exp > nowS + 5 * 3600 && au.exp <= nowS + 6 * 3600 + 60,
      JSON.stringify(au || {}).slice(0, 160));
    if (au && au.ticket) {
      const r3 = await raw(gw(P_HR, au.ticket));
      ck('D2 用 RPC 下发的票据请求网关 → 302（票据与网关密钥一致）', r3.status === 302 && /\/object\/sign\/aidax-audio\//.test(r3.headers.location || ''), r3.status + ' ' + (r3.headers.location || '').slice(0, 80));
    }
    const px = await postJson(SB + '/rest/v1/rpc/aidax_course_preview', { p_slug: 'hr_deep' }, { apikey: ANON, Authorization: 'Bearer ' + ANON });
    let pxj = null; try { pxj = JSON.parse(px.body); } catch (e) {}
    const pau = pxj && pxj.audio;
    ck('D3 匿名试看 RPC：下发受限票据（slug=hr_deep_pv，6h），试看页音频也能走网关',
      px.status === 200 && pxj && pxj.ok === true && !!pau && pau.base === GW && /^hr_deep_pv\.\d+\.[0-9a-f]{64}$/.test(pau.ticket || '') && pau.exp > nowS + 5 * 3600,
      JSON.stringify(pau || {}).slice(0, 140));
    if (pau && pau.ticket) {
      const p1 = await raw(gw('audio/hr_deep/M0U1_0.m4a', pau.ticket));
      const p2 = await raw(gw('audio/hr_deep/M0U2_0.m4a', pau.ticket));
      ck('D4 试看票据只放行第 1 单元音频（M0U1 → 302；M0U2 → 403 path-not-in-slug）',
        p1.status === 302 && /\/object\/sign\/aidax-audio\//.test(p1.headers.location || '') && p2.status === 403 && /path-not-in-slug/.test(p2.body.toString()),
        'u1=' + p1.status + ' u2=' + p2.status + ' ' + p2.body.toString().slice(0, 40));
    }

    // ===== B. 9 门课浏览器实测播放 =====
    let bOk = true; const bDet = [];
    for (const c of COURSES) {
      const st = await openCourse(b, c, fix, { play: true, shot: c.slug + '_play' });
      const fnReqs = st.reqs.filter(x => /\/functions\/v1\/aidax-audio\?p=/.test(x.u));
      const badCdn = st.reqs.filter(x => /jsdelivr|raw\.githubusercontent|\.github\.io/.test(x.u) && /\.m4a|\.mp3/i.test(x.u));
      const resp302 = st.resps.filter(x => /\/functions\/v1\/aidax-audio/.test(x.u) && x.s === 302).length;
      const resp206 = st.resps.filter(x => /\/object\/sign\/aidax-audio\//.test(x.u) && (x.s === 206 || x.s === 200)).length;
      const a = st.audio || {};
      const ok = st.auth && st.auth.ok === true && st.auth.mode === 'server' && st.auth.audioGated === true && st.course &&
        st.units === c.units && st.audUrlType === 'function' && /^https:\/\/nyqiwjwzbpnepamldqto\.supabase\.co\/functions\/v1\/aidax-audio\?p=audio(%2F|\/)hr_deep%2FM0U1_0\.m4a&t=[a-z0-9_]+\.[0-9]+\.[0-9a-f]{64}$/.test(st.sample || '') &&
        fnReqs.length >= 1 && badCdn.length === 0 && resp302 >= 1 && resp206 >= 1 &&
        a && /^(https:\/\/nyqiwjwzbpnepamldqto\.supabase\.co\/functions\/v1\/aidax-audio\?p=|blob:)/.test(a.src || '') && a.ct > 0.5 && !a.paused && !a.err &&
        st.errs.length === 0;
      if (!ok) { bOk = false; bDet.push(c.slug + ' ' + JSON.stringify({ ag: st.auth && st.auth.audioGated, units: st.units, sample: (st.sample || '').slice(0, 70), fn: fnReqs.length, bad: badCdn.length, r302: resp302, r206: resp206, audio: a, errs: st.errs.slice(0, 1) }).slice(0, 520)); }
      ck('B ' + c.slug + ' 播放走签名网关（302→206、currentTime ' + (a.ct || 0).toFixed(1) + 's、无 jsdelivr 音频、无报错）', ok, ok ? ('fn=' + fnReqs.length + ' 302=' + resp302 + ' 206=' + resp206 + ' dur=' + (a.dur || 0).toFixed(1)) : bDet[bDet.length - 1]);
    }
    ck('B10 9 门课全部通过网关播放', bOk, bDet.join(' | ').slice(0, 200));

    // ===== C. 试看 / 本地回退 =====
    const pctx = await b.newContext({ viewport: { width: 390, height: 800 } });
    await pctx.addInitScript(() => { try { localStorage.clear(); } catch (e) {} });
    const pp = await pctx.newPage();
    const pReqs = []; const pResps = []; const pErrs = [];
    pp.on('request', x => {
      const u = x.url();
      if (/aidax-audio|\/storage\/v1\/object\/sign|\.m4a/i.test(u)) pReqs.push(u);
    });
    pp.on('response', x => { if (/aidax-audio|\/object\/sign/.test(x.url())) pResps.push({ s: x.status(), u: x.url() }); });
    pp.on('pageerror', e => pErrs.push(e.message));
    await pp.goto(BASE + '/course_hr_deep.html?preview=1', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await pp.waitForFunction(() => typeof window.AX_COURSE_AUTH !== 'undefined', null, { timeout: 30000 });
    await pp.waitForTimeout(1200);
    try { await pp.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(b => /播放/.test(b.innerText || '')), null, { timeout: 15000 }); } catch (e) {}
    await pp.evaluate(() => { const b2 = Array.from(document.querySelectorAll('button')).find(x => /播放/.test(x.innerText || '')); if (b2) b2.click(); });
    await pp.waitForTimeout(4500);
    const pv = await pp.evaluate(() => {
      const a = window.__playerAudio || document.querySelector('audio');
      let units = -1; try { units = (COURSE.modules || []).reduce((x, m) => x + (m.units || []).length, 0); } catch (e) {}
      return {
        auth: window.AX_COURSE_AUTH || null, bar: !!document.getElementById('ax-preview-bar'),
        ag: window.AX_AUDIO_GATE || null, units,
        sample: typeof window.audUrl === 'function' ? window.audUrl('audio/hr_deep/M0U1_0.m4a') : '',
        audio: a ? { src: a.src, ct: a.currentTime, paused: a.paused, err: a.error ? a.error.code : null } : null
      };
    });
    await pp.screenshot({ path: path.join(SHOTS, 'preview_390.png') }).catch(() => {});
    await pctx.close();
    const fnPv = pReqs.filter(x => /\/functions\/v1\/aidax-audio\?p=/.test(x)).length;
    const cdnPv = pReqs.filter(x => /jsdelivr|raw\.githubusercontent/.test(x)).length;
    const r302 = pResps.filter(x => /aidax-audio/.test(x.u) && x.s === 302).length;
    const r206 = pResps.filter(x => /\/object\/sign\/aidax-audio\//.test(x.u) && (x.s === 206 || x.s === 200)).length;
    const pa = pv.audio || {};
    ck('C1 试看模式（?preview=1 未登录）：仅第 1 单元（' + pv.units + ' 个）、横幅在、受限票据走网关播放（' + fnPv + ' 次请求/302×' + r302 + '/206×' + r206 + '，无公开 CDN 音频）',
      pv.auth && pv.auth.mode === 'preview' && pv.auth.preview === true && pv.auth.audioGated === true && pv.bar && pv.units === 1 &&
      /^https:\/\/nyqiwjwzbpnepamldqto\.supabase\.co\/functions\/v1\/aidax-audio\?p=audio(%2F|\/)hr_deep%2FM0U1_0\.m4a&t=hr_deep_pv\./.test(pv.sample || '') &&
      fnPv >= 1 && cdnPv === 0 && r302 >= 1 && r206 >= 1 && pa && /\/functions\/v1\/aidax-audio\?p=/.test(pa.src || '') && pa.ct > 0.5 && !pa.paused && !pa.err && pErrs.length === 0,
      JSON.stringify({ mode: pv.auth && pv.auth.mode, units: pv.units, gated: pv.auth && pv.auth.audioGated, bar: pv.bar, fn: fnPv, cdn: cdnPv, r302, r206, ct: pa.ct, paused: pa.paused, err: pa.err, errs: pErrs.slice(0, 1) }).slice(0, 260));

    if (!ONLINE) {
      const loc = await openCourse(b, COURSES[0], null, {});
      ck('C2 本地回退（localhost 默认，无 FORCE_SERVER）仍加载静态课程，不经过网关',
        loc.auth && loc.auth.mode === 'local' && loc.course && loc.units === 65 && loc.reqs.filter(x => /functions\/v1\/aidax-audio/.test(x.u)).length === 0,
        JSON.stringify({ auth: loc.auth, course: loc.course, units: loc.units, gw: loc.reqs.filter(x => /functions\/v1\/aidax-audio/.test(x.u)).length, errs: loc.errs.slice(0, 2) }).slice(0, 260));
    } else {
      ck('C2 线上不启用本地回退', true, 'online skip');
    }

    // ===== E. 音频仓置私有后的旧 CDN 链接（线上 + AIDAX_AUDIO_PRIVATE=1 时校验） =====
    if (ONLINE && process.env.AIDAX_AUDIO_PRIVATE === '1') {
      const oldUrls = [
        'https://cdn.jsdelivr.net/gh/chenshungang1986/aidax-audio@main/audio/hr_deep/M0U1_0.m4a',
        'https://raw.githubusercontent.com/chenshungang1986/aidax-audio/main/audio/hr_deep/M0U1_0.m4a',
        'https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@main/audio/hr_deep/M0U1_0.m4a',
        'https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@main/audio/p1split/auto_M1U1_0.m4a'
      ];
      const bad = [];
      for (const u of oldUrls) {
        try { const x = await raw(u); if (x.status === 200 && x.body.length > 1000) bad.push(u.slice(0, 70) + ':' + x.status); } catch (e) { /* 网络拒绝也算不可访问 */ }
      }
      ck('E1 三个旧公开音频地址（jsdelivr 音频仓 / raw 音频仓 / jsdelivr 主仓 audio）全部不可下载', bad.length === 0, bad.join(' | ') || 'all blocked');
    }

    const pass = results.filter(x => x.ok).length;
    fs.writeFileSync(path.join(OUT, 'result' + (ONLINE ? '_online' : '') + '.json'), JSON.stringify({ base: BASE, time: new Date().toISOString(), pass, total: results.length, results }, null, 2));
    console.log('\nRESULT', pass, '/', results.length, pass === results.length ? 'ALL PASS' : 'FAILED');
    process.exitCode = pass === results.length ? 0 : 1;
  } finally {
    try { await b.close(); } catch (e) {}
    if (fix) await fix.cleanup();
  }
})().catch(e => { console.error('ERR', e); process.exit(2); });
