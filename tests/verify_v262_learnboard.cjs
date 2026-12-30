#!/usr/bin/env node
/* v262 回归：企业侧轻量学习看板
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v262_learnboard.cjs
   覆盖：admin/企业账号入口、按账号分桶聚合、KPI、学员表、课程汇总、筛选、CSV、移动端、零报错。
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v262_learnboard_20261216');
const SHOTS = path.join(OUT, 'shots');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
function seedAdmin(role) {
    try {
      localStorage.setItem('ai_training_session', JSON.stringify({ user: '管理员', name: '管理员', role: role, company: '测试智能制造有限公司', phone: '13800001262', loginId: role === 'admin' ? 'admin262' : 'ent262', loginType: 'user', verified: true }));
      const emps = [
        { id: 'e_a', ownerKey: 'user:stu_a', name: '张三', company: '测试智能制造有限公司', role: '生产主管', finalScore: 78 },
        { id: 'e_b', ownerKey: 'user:stu_b', name: '李四', company: '测试智能制造有限公司', role: 'HRBP', finalScore: 66 },
        { id: 'e_c', ownerKey: 'user:stu_c', name: '王五', company: '别家公司', role: '运营', finalScore: 55 }
      ];
      localStorage.setItem('ai_training_employees', JSON.stringify(emps));
      localStorage.setItem('aidax_quiz_results', JSON.stringify([
        { id: 'q1', owner: 'user:stu_a', ownerKey: 'user:stu_a', ts: Date.now(), composite: 78, dims: {} },
        { id: 'q2', owner: 'user:stu_b', ownerKey: 'user:stu_b', ts: Date.now(), composite: 66, dims: {} }
      ]));
      const units = {}; for (let i = 1; i <= 8; i++) units['M0U' + i] = { done: i <= 6 };
      localStorage.setItem('ai_training_progress::user:stu_a', JSON.stringify({
        newbie_grad_m0: { done: false, pct: 75, doneCount: 6, unitCount: 8, units: units, updatedAt: Date.now(),
          reviews: { M0U3: { score: 82, ok: true, verdict: '通过', source: 'ai', ts: Date.now() } } }
      }));
      const units2 = {}; for (let i = 1; i <= 8; i++) units2['M0U' + i] = { done: i <= 2 };
      localStorage.setItem('ai_training_progress::user:stu_b', JSON.stringify({
        newbie_grad_m0: { done: false, pct: 25, doneCount: 2, unitCount: 8, units: units2, updatedAt: Date.now(),
          reviews: { M0U3: { score: 45, ok: false, verdict: '待改进', source: 'ai', ts: Date.now() } } }
      }));
      localStorage.setItem('ai_training_progress::user:stu_c', JSON.stringify({
        hr_m2: { done: false, pct: 50, doneCount: 4, unitCount: 8, units: {}, updatedAt: Date.now() }
      }));
    } catch (e) {}
}
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    await ctx.addInitScript(seedAdmin, 'admin');
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof renderAdminLearnBoard === 'function', null, { timeout: 30000 });
    ck('A1 主站引用 app.v193.js?v=262', /app\.v(?:19|20)[0-9]\.js\?v=2(62|66|68|69|72|73|74|75|76|77|79|80)/.test(await p.evaluate(() => (document.querySelector('script[src*="app.v"]') || {}).src || '')));

    const view = await p.evaluate(() => {
      S.view = 'admin'; S.adminTab = 'learnboard'; render();
      const t = document.body.innerText.replace(/\s+/g, ' ');
      return { text: t.slice(0, 900), nav: /学习看板/.test(t), rows: document.querySelectorAll('.adm-table tbody tr').length };
    });
    ck('A2 后台「分析」组出现学习看板入口', view.nav === true, view.text.slice(0, 160));
    ck('A3 学员表按账号分桶聚合出 3 人', view.rows === 3, JSON.stringify({ rows: view.rows }));
    ck('A4 KPI 显示测评 / 单元完成 / 评审通过', /已测评/.test(view.text) && /单元完成/.test(view.text) && /评审通过学员/.test(view.text), view.text.slice(0, 260));
    ck('A5 学员表显示姓名、综合分与评审结论', /张三/.test(view.text) && /78 分/.test(view.text) && /评审通过/.test(view.text) && /待改进/.test(view.text), view.text.slice(0, 420));
    ck('A6 课程模块汇总出现 newbie_grad_m0 与 hr_m2', /newbie_grad_m0/.test(view.text) && /hr_m2/.test(view.text));

    const filtered = await p.evaluate(() => {
      const set = (k, v) => { const el = document.querySelector('[data-key="' + k + '"]'); if (el) el.value = v; };
      set('learnQ', '李四'); set('learnStatus', 'fail'); S.learnBoardFilter();
      const t = document.body.innerText.replace(/\s+/g, ' ');
      return { rows: document.querySelectorAll('.adm-table tbody tr').length, hasLi: /李四/.test(t), hasZhang: /张三/.test(t) };
    });
    ck('B1 姓名 + 状态筛选生效（只剩李四）', filtered.rows === 1 && filtered.hasLi && !filtered.hasZhang, JSON.stringify(filtered));

    const cleared = await p.evaluate(() => { S.learnBoardFilterClear(); return document.querySelectorAll('.adm-table tbody tr').length; });
    ck('B2 重置后恢复 3 人', cleared === 3, cleared);

    const csvText = await (async () => {
      const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 20000 }), p.evaluate(() => S.learnBoardCsv())]);
      try { return fs.readFileSync(await dl.path(), 'utf8'); } catch (e) { return String(e); }
    })();
    ck('B3 CSV 导出含表头与学员数据', /姓名/.test(csvText) && /张三/.test(csvText) && /newbie_grad_m0/.test(csvText), csvText.length + 'B');
    await p.screenshot({ path: path.join(SHOTS, 'v262_learnboard_admin.png') });
    ck('B4 桌面端无 JS 报错', errs.length === 0, errs.join(' | ').slice(0, 160));
    await ctx.close();

    // 企业账号：只能看本企业学员（张三/李四），第三人不可见
    const ctxE = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await ctxE.addInitScript(seedAdmin, 'ent');
    const pE = await ctxE.newPage();
    const errsE = []; pE.on('pageerror', e => errsE.push(e.message));
    await pE.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await pE.waitForFunction(() => typeof S !== 'undefined' && typeof renderAdminLearnBoard === 'function', null, { timeout: 30000 });
    const ent = await pE.evaluate(() => {
      S.view = 'admin'; S.adminTab = 'learnboard'; render();
      const t = document.body.innerText.replace(/\s+/g, ' ');
      return { text: t.slice(0, 500), rows: document.querySelectorAll('.adm-table tbody tr').length, sw: document.documentElement.scrollWidth, iw: innerWidth };
    });
    ck('C1 企业账号只见本企业学员（2 人）', ent.rows === 2 && /张三/.test(ent.text) && /李四/.test(ent.text) && !/王五/.test(ent.text), JSON.stringify({ rows: ent.rows, head: ent.text.slice(0, 180) }));
    ck('C2 390px 看板无横向溢出', ent.sw <= ent.iw, JSON.stringify({ sw: ent.sw, iw: ent.iw }));
    ck('C3 移动端无 JS 报错', errsE.length === 0, errsE.join(' | ').slice(0, 160));
    await pE.screenshot({ path: path.join(SHOTS, 'v262_learnboard_390.png') });
    await ctxE.close();
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUT, 'verify_report.json'), JSON.stringify({ ts: new Date().toISOString(), base: BASE, results }, null, 2));
  const bad = results.filter(r => !r.ok).map(r => r.name);
  console.log('\n===== v262 企业学习看板回归：' + (results.length - bad.length) + '/' + results.length + ' 通过 =====');
  if (bad.length) { console.log('失败项：\n- ' + bad.join('\n- ')); process.exit(1); }
})().catch(e => { console.error('ERR', e); process.exit(2); });
