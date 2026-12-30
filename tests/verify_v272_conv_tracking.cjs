#!/usr/bin/env node
/* v272 结果页转化埋点回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：主站 app.v197.js?v=272、trackConv、conv_events 匿名只写/不可读、结果页④曝光去重、
        四入口点击埋点（试看/邀请码/价格/客服）、试看页 preview_view + 横幅邀请码/价格点击、
        管理后台「转化漏斗」页（仅平台管理员）聚合/按天/角色分布/CSV/权限，测试数据用完即删。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v272_conv_tracking.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v272_conv_tracking_20261217');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 300) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 200) : ''));
}
function req(method, url, body, headers) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
    const d = body == null ? '' : JSON.stringify(body);
    const r = mod.request({ hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, method,
      headers: Object.assign({ 'User-Agent': 'aidax-test-v272', 'Content-Type': 'application/json' }, d ? { 'Content-Length': Buffer.byteLength(d) } : {}, headers || {}) },
      res => { let s = ''; res.on('data', c => s += c); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
    r.on('error', reject); r.setTimeout(60000, () => r.destroy(new Error('timeout')));
    if (d) r.write(d);
    r.end();
  });
}
const get = u => req('GET', u, null, {});
function dbClient() {
  const { Client } = require('pg');
  let url = '';
  for (const line of fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/); if (m) url = m[1].replace(/^["']|["']$/g, '');
  }
  return new Client({ connectionString: url });
}
const VISITOR_SESSION = () => ({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试科技有限公司', phone: '13800001272', loginId: 'stu_test272', loginType: 'user', verified: true, timestamp: Date.now() });
const ADMIN_SESSION = () => ({ user: '管理员', name: '管理员', role: 'admin', company: '测试科技有限公司', phone: '13800001272', loginId: 'admin272', loginType: 'user', verified: true, timestamp: Date.now() });

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });

  // ===== A. 静态 + 接口权限 =====
  const appHtml = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  ck('A1 app.html 已切到 v272+ 主站脚本（主 + 兜底 2 处）', (appHtml.match(/\.\/js\/app\.v(?:19|20)\d\.js\?v=2(72|73|74|75|76|77|79|80)/g) || []).length === 2 && !/app\.v196\.js/.test(appHtml), (appHtml.match(/app\.v(?:19|20)\d\.js\?v=\d+/g) || []).join(','));
  const appRef = /\.\/js\/(app\.v\d+\.js)\?v=\d+/.exec(appHtml) || [null, 'app.v197.js'];
  const appSrc = (await get(BASE + '/js/' + appRef[1] + '?t=' + Date.now())).body || '';
  ck('A2 ' + appRef[1] + ' 含 trackConv + 5 个结果页事件 + 转化漏斗后台页', /function trackConv\(/.test(appSrc) && /result_view/.test(appSrc) && /preview_click/.test(appSrc) && /redeem_click/.test(appSrc) && /price_click/.test(appSrc) && /contact_click/.test(appSrc) && /function renderAdminConv\(/.test(appSrc) && /\['conv','转化漏斗'\]/.test(appSrc), appSrc.length + 'B');
  const COURSES = ['course_dev_deep.html', 'course_mkt_deep.html', 'course_hr_deep.html', 'course_fde_internal_deep.html', 'course_finance_pm_deep.html', 'course_newbie_deep.html', 'course_retail_pm_deep.html', 'course_auto_ai_pm_deep.html', 'course_fde_deep.html'];
  let pagesOk = true; const bad = [];
  for (const pg of COURSES) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    if (!/js\/course_auth(?:\.v\d+)?\.js\?v=\d+/.test(h)) { pagesOk = false; bad.push(pg); }
  }
  ck('A3 9 个课程页均引用 course_auth 加载器（v272+）', pagesOk, bad.join(','));
  const ldRef = /js\/(course_auth(?:\.v\d+)?\.js\?v=\d+)/.exec((await get(BASE + '/' + COURSES[2] + '?t=' + Date.now())).body || '') || ['', ''];
  const loaderSrc = ldRef[1] ? ((await get(BASE + '/js/' + ldRef[1])).body || '') : '';
  ck('A4 当前课程加载器(' + ldRef[1] + ') 含试看埋点 preview_view / preview_redeem_click / preview_price_click → conv_events', /preview_view/.test(loaderSrc) && /preview_redeem_click/.test(loaderSrc) && /preview_price_click/.test(loaderSrc) && /conv_events/.test(loaderSrc), loaderSrc.length + 'B');
  const probeId = '__probe_v272_' + Date.now();
  const ins = await req('POST', SB + '/rest/v1/conv_events', { id: probeId, doc: { ev: 'probe', ts: Date.now() } }, { apikey: ANON, Authorization: 'Bearer ' + ANON, Prefer: 'return=minimal' });
  const sel = await req('GET', SB + '/rest/v1/conv_events?select=id&id=eq.' + encodeURIComponent(probeId), null, { apikey: ANON, Authorization: 'Bearer ' + ANON });
  ck('A5 conv_events 匿名可写（201）且匿名不可读（401/403 或空）', ins.status === 201 && (sel.status === 401 || sel.status === 403 || (sel.status === 200 && sel.body.trim() === '[]')), 'insert=' + ins.status + ' select=' + sel.status);
  const db0 = dbClient(); await db0.connect();
  await db0.query("delete from public.conv_events where id=$1", [probeId]);
  await db0.end();

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    // ===== B. 结果页 + 试看页埋点 =====
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript(`(() => { try { localStorage.setItem('ai_training_session', JSON.stringify(${JSON.stringify(VISITOR_SESSION())})); localStorage.setItem('aidax_conv_test', '1'); } catch(e){} })()`);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1000);
    const b1 = await p.evaluate(async () => {
      S.role = 'hr'; S.industry = 'general';
      S.quizAnswers = { tools: 1, content: 1, data: 1, prompt: 1, security: 2, strategy: 2, workflow: 2, dev: 2 };
      S._quizWeights = getWeights('general', 'hr');
      const r = calculateAdaptiveScores(); r.quality = null;
      S._quizResult = r; S.quizScores = r.dimScores;
      S._baseSkipped = true; S._selfSkipped = true; S._normsLoaded = true; S._norms = { _unavailable: true };
      S.view = 'results'; render();
      await new Promise(res => setTimeout(res, 500));
      const card = document.getElementById('rsp-convert');
      const local = JSON.parse(localStorage.getItem('aidax_conv_local') || '[]');
      const oncl = {};
      ['rsp-preview-btn', 'rsp-redeem-btn', 'rsp-price-link', 'rsp-contact-link'].forEach(id => { const el = document.getElementById(id); oncl[id] = el ? (el.getAttribute('onclick') || '') : ''; });
      const rv1 = local.filter(e => e.ev === 'result_view').length;
      render(); render();
      const local2 = JSON.parse(localStorage.getItem('aidax_conv_local') || '[]');
      return { card: !!card, rv1, rv2: local2.filter(e => e.ev === 'result_view').length, last: local2[local2.length - 1] || null, oncl };
    });
    ck('B1 结果页④曝光写入 result_view（role/industry/qa 标记），重复 render 不重复计数', b1.card && b1.rv1 === 1 && b1.rv2 === 1 && b1.last && b1.last.ev === 'result_view' && b1.last.role === 'hr' && b1.last.industry === 'general' && b1.last.qa === 1, JSON.stringify(b1.last));
    ck('B2 四个入口均挂 trackConv 点击埋点（试看/邀请码/价格/客服）', /preview_click/.test(b1.oncl['rsp-preview-btn']) && /redeem_click/.test(b1.oncl['rsp-redeem-btn']) && /price_click/.test(b1.oncl['rsp-price-link']) && /contact_click/.test(b1.oncl['rsp-contact-link']), JSON.stringify(b1.oncl).slice(0, 200));

    const b3 = await (async () => {
      await p.click('#rsp-redeem-btn');
      await p.waitForTimeout(300);
      const s = await p.evaluate(() => ({
        modal: !!document.getElementById('redeemInput'),
        evs: (JSON.parse(localStorage.getItem('aidax_conv_local') || '[]') || []).filter(e => e.ev === 'redeem_click').length
      }));
      return s;
    })();
    ck('B3 点「输入邀请码开通」：弹出邀请码输入框 + 记录 redeem_click', b3.modal && b3.evs === 1, JSON.stringify(b3));

    // 试看：新标签打开 hr 课 preview（先关掉邀请码弹窗，避免遮罩挡住点击）
    await p.evaluate(() => { try { if (typeof S.closeRedeemModal === 'function') S.closeRedeemModal(); } catch (e) {} });
    await p.waitForTimeout(200);
    const [pv] = await Promise.all([
      ctx.waitForEvent('page', { timeout: 20000 }),
      p.evaluate(() => document.getElementById('rsp-preview-btn').click())
    ]);
    const pvErrs = []; pv.on('pageerror', e => pvErrs.push(e.message));
    await pv.waitForLoadState('domcontentloaded', { timeout: 60000 });
    await pv.waitForFunction(() => typeof window.AX_COURSE_AUTH !== 'undefined', null, { timeout: 30000 }).catch(() => {});
    await pv.waitForTimeout(800);
    const b4 = await pv.evaluate(() => {
      const bar = document.getElementById('ax-preview-bar');
      const local = JSON.parse(localStorage.getItem('aidax_conv_local') || '[]') || [];
      return {
        url: location.pathname + location.search, auth: window.AX_COURSE_AUTH || null,
        bar: !!bar, redeemLink: !!(bar && bar.querySelector('#ax-pv-redeem')), priceLink: !!(bar && bar.querySelector('#ax-pv-price')),
        clickEvs: local.filter(e => e.ev === 'preview_click').length,
        viewEvs: local.filter(e => e.ev === 'preview_view' && e.slug === 'hr_deep').length
      };
    });
    ck('B4 点试看：新页 ?preview=1 渲染（mode=preview）+ 横幅带 id 入口', /preview=1/.test(b4.url) && b4.auth && b4.auth.mode === 'preview' && b4.bar && b4.redeemLink && b4.priceLink, JSON.stringify({ url: b4.url, mode: b4.auth && b4.auth.mode }));
    ck('B5 试看点击 preview_click 与试看页到达 preview_view(slug=hr_deep) 均落本地埋点', b4.clickEvs === 1 && b4.viewEvs === 1, JSON.stringify({ click: b4.clickEvs, view: b4.viewEvs }));

    const b6 = await pv.evaluate(async () => {
      const a = document.getElementById('ax-pv-redeem');
      a.addEventListener('click', e => e.preventDefault());
      a.click();
      await new Promise(r => setTimeout(r, 200));
      const c = document.getElementById('ax-pv-price');
      c.addEventListener('click', e => e.preventDefault());
      c.click();
      await new Promise(r => setTimeout(r, 200));
      const local = JSON.parse(localStorage.getItem('aidax_conv_local') || '[]') || [];
      return { redeem: local.filter(e => e.ev === 'preview_redeem_click' && e.slug === 'hr_deep').length, price: local.filter(e => e.ev === 'preview_price_click' && e.slug === 'hr_deep').length };
    });
    ck('B6 试看横幅「输入邀请码开通」「查看价格」点击分别记录 preview_redeem_click / preview_price_click', b6.redeem === 1 && b6.price === 1, JSON.stringify(b6));
    ck('B7 结果页与试看页无 JS 报错', errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)).length === 0 && pvErrs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)).length === 0, errs.concat(pvErrs).join(' | ').slice(0, 200));
    await pv.close(); await p.close(); await ctx.close();

    // ===== C. 管理员「转化漏斗」页 =====
    const actx = await b.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await actx.addInitScript(`(() => { try { localStorage.setItem('ai_training_session', JSON.stringify(${JSON.stringify(ADMIN_SESSION())})); } catch(e){} })()`);
    const ap = await actx.newPage();
    const aerrs = []; ap.on('pageerror', e => aerrs.push(e.message));
    await ap.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await ap.waitForFunction(() => typeof S !== 'undefined' && typeof renderAdminConv === 'function', null, { timeout: 30000 });
    await ap.waitForTimeout(900);
    const c1 = await ap.evaluate(async () => {
      const nav = adminNavVisible(true).filter(g => g.tabs.some(t => t[0] === 'conv')).map(g => g.g + ':' + g.tabs.map(t => t[1]).join('|'));
      const navEnt = adminNavVisible(false).filter(g => g.tabs.some(t => t[0] === 'conv')).length;
      const now = Date.now();
      S._convData = { list: [
        { ev: 'result_view', ts: now, role: 'hr', industry: 'general' }, { ev: 'result_view', ts: now, role: 'hr', industry: 'general' },
        { ev: 'result_view', ts: now, role: 'pm', industry: 'finance' }, { ev: 'result_view', ts: now, role: 'pm', industry: 'finance' },
        { ev: 'preview_click', ts: now, role: 'hr', industry: 'general', page: 'course_hr_deep.html' }, { ev: 'preview_click', ts: now, role: 'pm', industry: 'finance', page: 'course_finance_pm_deep.html' },
        { ev: 'preview_view', ts: now, slug: 'hr_deep' }, { ev: 'preview_view', ts: now, slug: 'finance_pm' },
        { ev: 'redeem_click', ts: now, role: 'hr', industry: 'general' }, { ev: 'preview_redeem_click', ts: now, slug: 'hr_deep' },
        { ev: 'price_click', ts: now, role: 'hr', industry: 'general' }, { ev: 'preview_price_click', ts: now, slug: 'hr_deep' },
        { ev: 'contact_click', ts: now, role: 'pm', industry: 'finance' }
      ] };
      S._convLoading = false; S.adminTab = 'conv'; render();
      await new Promise(r => setTimeout(r, 200));
      const t = document.body.innerText.replace(/\s+/g, ' ');
      const cards = Array.from(document.querySelectorAll('.stat-card')).map(e => e.innerText.replace(/\s+/g, ' '));
      return { nav, navEnt, hasTitle: /结果页转化漏斗/.test(t), cards: cards.slice(0, 6), hasRate: /点击率 50%/.test(t) && /到达率 100%/.test(t), hasDay: /按天明细/.test(t) && new RegExp('按角色').test(t) };
    });
    await ap.screenshot({ path: path.join(SHOTS, 'admin_conv.png') }).catch(() => {});
    ck('C1 管理后台「分析」组出现「转化漏斗」（企业管理员不可见）', c1.nav.some(x => /转化漏斗/.test(x)) && c1.navEnt === 0, JSON.stringify(c1.nav));
    ck('C2 漏斗 KPI 聚合正确（曝光 4 / 试看 2 点击率 50% / 到达 2 到达率 100% / 邀请码 2 / 价格 2 / 客服 1）', c1.hasTitle && c1.hasRate && /结果页曝光/.test(c1.cards.join(' ')) && /4/.test(c1.cards[0] || '') && /试看点击/.test(c1.cards[1] || '') && /50%/.test(c1.cards[1] || '') && /到达率 100%/.test(c1.cards[2] || '') && /邀请码点击/.test(c1.cards[3] || '') && /2/.test(c1.cards[3] || '') && /客服点击/.test(c1.cards[5] || ''), c1.cards.join(' || ').slice(0, 260));
    ck('C3 按天明细 + 按角色/行业分布渲染', c1.hasDay, '');
    const c4 = await (async () => {
      const [dl] = await Promise.all([ap.waitForEvent('download', { timeout: 20000 }), ap.evaluate(() => S.convCsv())]);
      const pth = await dl.path(); const txt = fs.readFileSync(pth, 'utf8');
      return { name: dl.suggestedFilename(), head: txt.split('\n')[0], lines: txt.trim().split('\n').length, hasPreview: /preview_click/.test(txt) && /试看点击/.test(txt) };
    })();
    ck('C4 导出事件 CSV（表头 + 13 条事件行）', /结果页转化漏斗_.*\.csv/.test(c4.name) && /事件/.test(c4.head) && c4.lines === 14 && c4.hasPreview, JSON.stringify({ name: c4.name, lines: c4.lines }));
    const c5 = await ap.evaluate(async () => {
      S._convData = undefined; S._convLoading = false; S.adminTab = 'conv';
      S.convLoad();
      await new Promise(r => setTimeout(r, 700));
      const err = S._convData && S._convData.err || '';
      localStorage.setItem('ai_training_session', JSON.stringify({ user: '企业管理员', name: '企业管理员', role: 'ent', company: '测试科技有限公司', timestamp: Date.now() }));
      const entHtml = renderAdminConv();
      return { err, entOnlyAdmin: /仅平台管理员可用/.test(entHtml) };
    });
    ck('C5 无云端 JWT 时给出登录提示；企业管理员直接调用被拒', /需要管理员登录/.test(c5.err) && c5.entOnlyAdmin, JSON.stringify(c5));
    ck('C6 转化漏斗页无 JS 报错', aerrs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)).length === 0, aerrs.join(' | ').slice(0, 200));
    await actx.close();
  } finally {
    await b.close();
  }

  // ===== 清理测试埋点（qa=1）=====
  const db = dbClient(); await db.connect();
  let delN = 0;
  try {
    const r = await db.query("delete from public.conv_events where (doc->>'qa')='1'");
    delN = r.rowCount;
    const remain = await db.query("select count(*)::int n from public.conv_events where (doc->>'qa')='1'");
    if (remain.rows[0].n === 0) console.log('CLEANUP OK: 删除 qa 测试事件 ' + delN + ' 条');
  } catch (e) { console.log('CLEANUP WARN: ' + e.message); }
  await db.end();

  const pass = results.filter(r => r.ok).length;
  const report = { base: BASE, at: new Date().toISOString(), passed: pass, total: results.length, checks: results };
  fs.writeFileSync(path.join(OUT, /aidax\.cn/.test(BASE) ? 'result_online.json' : 'result_local.json'), JSON.stringify(report, null, 2));
  console.log('\n==== v272 结果页转化埋点：' + pass + '/' + results.length + ' 通过 ====');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
