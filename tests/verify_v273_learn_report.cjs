#!/usr/bin/env node
/* v273 学员学习报告回归（本地 8777 / 线上 aidax.cn 均可）
   覆盖：学习看板每行「📄 报告」按钮、打印版报告内容（学员信息/4 KPI/8 维得分条/模块进度/评审记录）、
        自动 window.print()、A4 打印样式、可导出 PDF（popup.pdf 生成样例）、ent 仅本企业学员、零报错。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v273_learn_report.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const http = require('http'); const https = require('https');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v273_learn_report_20261217');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 300) });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 200) : ''));
}
function get(url) {
  return new Promise((resolve, reject) => {
    const u = new URL(url); const mod = u.protocol === 'https:' ? https : http;
    const r = mod.get({ hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80), path: u.pathname + u.search, headers: { 'User-Agent': 'aidax-test-v273' } },
      res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    r.on('error', reject); r.setTimeout(60000, () => r.destroy(new Error('timeout')));
  });
}
function seedAdmin(role) {
  try {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: role === 'admin' ? '管理员' : '企业管理员', name: role === 'admin' ? '管理员' : '企业管理员', role: role, company: '测试智能制造有限公司', phone: '13800001273', loginId: role === 'admin' ? 'admin273' : 'ent273', loginType: 'user', verified: true, timestamp: Date.now() }));
    const emps = [
      { id: 'e_a', ownerKey: 'user:stu_a', name: '张三', company: '测试智能制造有限公司', role: '生产主管', finalScore: 78 },
      { id: 'e_b', ownerKey: 'user:stu_b', name: '李四', company: '测试智能制造有限公司', role: 'HRBP', finalScore: 66 },
      { id: 'e_c', ownerKey: 'user:stu_c', name: '王五', company: '别家公司', role: '运营', finalScore: 55 }
    ];
    localStorage.setItem('ai_training_employees', JSON.stringify(emps));
    localStorage.setItem('aidax_quiz_results', JSON.stringify([
      { id: 'q1', owner: 'user:stu_a', ownerKey: 'user:stu_a', ts: Date.now() - 1000, composite: 78, dims: { dev: 3, data: 2, tools: 1, prompt: 3, content: 2, security: 2, strategy: 4, workflow: 4 } },
      { id: 'q2', owner: 'user:stu_b', ownerKey: 'user:stu_b', ts: Date.now() - 2000, composite: 66, dims: {} }
    ]));
    const units = {}; for (let i = 1; i <= 8; i++) units['M0U' + i] = { done: i <= 6 };
    localStorage.setItem('ai_training_progress::user:stu_a', JSON.stringify({
      newbie_grad_m0: { done: false, pct: 75, doneCount: 6, unitCount: 8, units: units, updatedAt: Date.now() - 1000,
        reviews: { M0U3: { score: 82, ok: true, verdict: '通过', source: 'ai', ts: Date.now() - 3600 * 1000 } } }
    }));
    const units2 = {}; for (let i = 1; i <= 8; i++) units2['M0U' + i] = { done: i <= 2 };
    localStorage.setItem('ai_training_progress::user:stu_b', JSON.stringify({
      newbie_grad_m0: { done: false, pct: 25, doneCount: 2, unitCount: 8, units: units2, updatedAt: Date.now() - 90000,
        reviews: { M0U3: { score: 45, ok: false, verdict: '待改进', source: 'ai', ts: Date.now() - 7200 * 1000 } } }
    }));
    localStorage.setItem('ai_training_progress::user:stu_c', JSON.stringify({
      hr_m2: { done: false, pct: 50, doneCount: 4, unitCount: 8, units: {}, updatedAt: Date.now() - 120000 }
    }));
  } catch (e) {}
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });

  // ===== A. 静态 =====
  const appHtml = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  const _am = /\.\/js\/(app\.v\d+\.js)\?v=(\d+)/.exec(appHtml) || [];
  const _appFile = _am[1] || 'app.v198.js', _appVer = _am[2] || '273';
  ck('A1 app.html 主脚本引用一致（主 + 兜底 2 处）', _am.length > 0 && (appHtml.match(new RegExp('\\./js/' + _appFile.replace(/\./g, '\\.') + '\\?v=' + _appVer, 'g')) || []).length === 2 && !/app\.v197\.js/.test(appHtml), _appFile + '?v=' + _appVer + ' | ' + (appHtml.match(/app\.v(?:19|20)\d\.js\?v=\d+/g) || []).join(','));
  const appSrc = (await get(BASE + '/js/' + _appFile + '?t=' + Date.now())).body || '';
  ck(_appFile + ' 含学员报告函数 + 看板报告按钮 + A4 打印样式', /function learnReportHtml\(/.test(appSrc) && /S\.learnReport = function/.test(appSrc) && /data-action=\\?"learnReport\\?"/.test(appSrc) && /@media print/.test(appSrc) && /@page\{size:A4;margin:12mm\}/.test(appSrc) && /<th>学习报告<\/th>/.test(appSrc), appSrc.length + 'B');

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    // ===== B. 管理员：学习看板 → 学员报告 =====
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(seedAdmin, 'admin');
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof learnReportHtml === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(900);
    const b1 = await p.evaluate(async () => {
      S._learnFilter = { q: '', course: 'all', status: 'all' };
      S.view = 'admin'; S.adminTab = 'learnboard'; render();
      await new Promise(r => setTimeout(r, 300));
      const btns = Array.from(document.querySelectorAll('button[data-action="learnReport"]'));
      return { n: btns.length, owners: btns.map(b => b.getAttribute('data-owner')), hasTh: /学习报告/.test(document.body.innerText) };
    });
    ck('B1 学习看板学员表新增「学习报告」列，每行一个「📄 报告」按钮（3 人）', b1.hasTh && b1.n === 3 && b1.owners.includes('user:stu_a') && b1.owners.includes('user:stu_b'), JSON.stringify(b1));
    await p.screenshot({ path: path.join(SHOTS, 'learnboard_with_report_btn.png') }).catch(() => {});

    const [rp] = await Promise.all([
      ctx.waitForEvent('page', { timeout: 20000 }),
      p.click('button[data-action="learnReport"][data-owner="user:stu_a"]')
    ]);
    const rerrs = []; rp.on('pageerror', e => rerrs.push(e.message));
    await rp.waitForLoadState('domcontentloaded', { timeout: 30000 });
    // 用闸门替代真实打印弹窗（headless 下 print() 会占用打印会话，导致后面 pdf() 报 Page is already being printed）
    await rp.evaluate(() => { window.__printStubCount = 0; window.print = function () { window.__printStubCount++; }; });
    await rp.waitForFunction(() => window.__lrPrintCalled === true && window.__printStubCount >= 1, null, { timeout: 8000 }).catch(() => {});
    await rp.waitForTimeout(200);
    const b2 = await rp.evaluate(() => {
      const t = document.body.innerText.replace(/\s+/g, ' ');
      const dims = Array.from(document.querySelectorAll('.lr-dim')).map(e => e.innerText.replace(/\s+/g, ' '));
      const tables = Array.from(document.querySelectorAll('table')).map(tb => tb.innerText.replace(/\s+/g, ' '));
      return {
        title: document.title, text: t, dims, tables,
        printed: window.__lrPrintCalled === true && window.__printStubCount >= 1,
        printBtn: !!document.getElementById('lr-print-btn'),
        style: (document.querySelector('style') || {}).textContent || ''
      };
    });
    ck('B2 报告窗口抬头/学员信息齐全（学员学习报告 · 张三 · 企业 · 岗位 · 出具日期）', /学员学习报告/.test(b2.title) && /AIDAX · 企业 AI 落地实战培训/.test(b2.text) && /张三/.test(b2.text) && /测试智能制造有限公司/.test(b2.text) && /生产主管/.test(b2.text) && /出具日期：\d{4}-\d{2}-\d{2}/.test(b2.text), b2.title);
    ck('B3 四个 KPI 正确（78 分 / 75%（6/8 单元）/ 1 通过 / 评审通过）', /78 分/.test(b2.text) && /75%/.test(b2.text) && /6\/8 单元/.test(b2.text) && /1 通过/.test(b2.text) && /评审通过/.test(b2.text), b2.text.slice(0, 220));
    ck('B4 8 维能力条渲染（8 条 + dev 3/4=75%）', b2.dims.length === 8 && b2.dims.some(x => /75%/.test(x)), b2.dims.join(' | ').slice(0, 220));
    ck('B5 课程模块进度表含 newbie_grad_m0 6/8 75%，评审记录含 M0U3 82 通过', /newbie_grad_m0/.test(b2.tables[0] || '') && /6\/8/.test(b2.tables[0] || '') && /75%/.test(b2.tables[0] || '') && /M0U3/.test(b2.tables[1] || '') && /82/.test(b2.tables[1] || '') && /通过/.test(b2.tables[1] || ''), (b2.tables[0] || '').slice(0, 120));
    ck('B6 报告加载后自动调用 window.print()（可直接另存 PDF）+ 含打印按钮与媒体打印样式', b2.printed && b2.printBtn && /@media print/.test(b2.style) && /@page\{size:A4;margin:12mm\}/.test(b2.style), JSON.stringify({ printed: b2.printed, btn: b2.printBtn }));
    await rp.screenshot({ path: path.join(SHOTS, 'report_sample.png'), fullPage: true }).catch(() => {});
    let pdfOk = false, pdfSize = 0;
    try {
      await rp.pdf({ path: path.join(OUT, 'sample_report.pdf'), format: 'A4', printBackground: true });
      pdfSize = fs.statSync(path.join(OUT, 'sample_report.pdf')).size; pdfOk = pdfSize > 15000;
    } catch (e) { console.log('pdf err', e.message); }
    ck('B7 Playwright 导出 A4 PDF 成功（样例 sample_report.pdf）', pdfOk, pdfSize + 'B');
    ck('B8 报告页无 JS 报错', rerrs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)).length === 0, rerrs.join(' | ').slice(0, 200));
    await rp.close(); await p.close(); await ctx.close();

    // ===== C. 企业管理员：仅本企业学员 =====
    const ectx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ectx.addInitScript(seedAdmin, 'ent');
    const ep = await ectx.newPage();
    const eerrs = []; ep.on('pageerror', e => eerrs.push(e.message));
    await ep.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await ep.waitForFunction(() => typeof S !== 'undefined' && typeof learnReportHtml === 'function', null, { timeout: 30000 });
    await ep.waitForTimeout(900);
    const c1 = await ep.evaluate(async () => {
      S._learnFilter = { q: '', course: 'all', status: 'all' };
      S.view = 'admin'; S.adminTab = 'learnboard'; render();
      await new Promise(r => setTimeout(r, 300));
      const btns = Array.from(document.querySelectorAll('button[data-action="learnReport"]')).map(b => b.getAttribute('data-owner'));
      let crossOpened = null;
      try { crossOpened = S.learnReport('user:stu_c'); } catch (e) { crossOpened = 'err'; }
      const direct = (function(){ try { return !!learnBoardRows().filter(function(r){ return r.owner === 'user:stu_c'; }).length; } catch (e) { return null; } })();
      return { btns, crossOpened, direct };
    });
    ck('C1 企业管理员看板只列本企业 2 名学员（无王五/别家公司）', c1.btns.length === 2 && !c1.btns.includes('user:stu_c') && c1.direct === false, JSON.stringify(c1));
    ck('C2 企业管理员越权打开别家企业学员报告被拒（learnReport 返回 false）', c1.crossOpened === false, String(c1.crossOpened));
    ck('C3 企业管理员页无 JS 报错', eerrs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e)).length === 0, eerrs.join(' | ').slice(0, 200));
    await ep.close(); await ectx.close();
  } finally {
    await b.close();
  }

  const pass = results.filter(r => r.ok).length;
  const report = { base: BASE, at: new Date().toISOString(), passed: pass, total: results.length, checks: results };
  fs.writeFileSync(path.join(OUT, /aidax\.cn/.test(BASE) ? 'result_online.json' : 'result_local.json'), JSON.stringify(report, null, 2));
  console.log('\n==== v273 学员学习报告：' + pass + '/' + results.length + ' 通过 ====');
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('FATAL', e); process.exit(1); });
