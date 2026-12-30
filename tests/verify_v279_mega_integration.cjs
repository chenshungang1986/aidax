#!/usr/bin/env node
/* v279 第 12 门课 mega_pm（能源基建与公共 × AI 产品经理）集成上线专项回归
   覆盖：主站 app.v202.js?v=279 与首页 12 门文案、12 页 v278 加载器、mega 8 卡片与课程 JS 标题一致、
        入口行业可选/深链/试看映射、手机试看渲染无报错。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v279_mega_integration.cjs
         AIDAX_BASE=https://aidax.cn       node tests/verify_v279_mega_integration.cjs
*/
const { chromium, devices } = require('playwright');
const http = require('http'); const https = require('https');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const ROOT = path.join(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
function get(url) {
  return new Promise((resolve, reject) => {
    const mod = url.startsWith('https') ? https : http;
    const req = mod.get(url, { headers: { 'User-Agent': 'aidax-v279' } }, r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => resolve({ status: r.statusCode, body: d }));
    });
    req.setTimeout(60000, () => req.destroy(new Error('timeout'))); req.on('error', reject);
  });
}

(async () => {
  console.log('=== v279 第 12 门课集成回归 @', BASE, '===');
  const idx = (await get(BASE + '/index.html?t=' + Date.now())).body || '';
  const app = (await get(BASE + '/app.html?t=' + Date.now())).body || '';
  const main = (await get(BASE + '/js/app.v202.js?t=' + Date.now())).body || '';
  const courseJs = fs.existsSync(path.join(ROOT, 'js/course_mega_pm_deep.v1.js'))
    ? fs.readFileSync(path.join(ROOT, 'js/course_mega_pm_deep.v1.js'), 'utf8') : '';

  ck('A1 首页 12 门文案（4 处）且 8 维保留',
    !/8 门/.test(idx) && (idx.match(/12 门/g) || []).length >= 4 && /8 维/.test(idx),
    '12 门=' + (idx.match(/12 门/g) || []).length);
  ck('A2 app.html 主脚本 app.v202.js?v=279（CDN + 同域兜底 2 处）',
    /cdn\.jsdelivr\.net\/gh\/chenshungang1986\/aidax@main\/js\/app\.v202\.js\?v=279/.test(app)
    && (app.match(/\.\/js\/app\.v202\.js\?v=279/g) || []).length === 2
    && !/app\.v201\.js/.test(app));

  const modules = [...courseJs.matchAll(/"id":"(M\d)","title":"([^"]+)"/g)].map(m => ({ id: m[1], title: m[2] }));
  const cardTitles = [...main.matchAll(/\{id:'mega_pm_m\d', title:'([^']+)'/g)].map(m => m[1]);
  ck('A3 主站 8 张 mega_pm 卡片标题与课程 JS 逐字一致',
    modules.length === 8 && cardTitles.length === 8 && modules.every((m, i) => m.title === cardTitles[i]),
    'course=' + modules.length + ' cards=' + cardTitles.length);
  ck('A4 主站放行 mega 行业入口/映射/深链',
    /pmIndustries:\['finance','auto','retail','mfg','internet','mega'\]/.test(main)
    && /if \(ind === 'mega'\) return 'course_mega_pm_deep\.html'/.test(main)
    && /if \(S\.industry === 'mega' && S\.role === 'pm'\)/.test(main)
    && /if \(industryId === 'mega' && roleId === 'pm'\)/.test(main)
    && /\['finance', 'auto', 'retail', 'mfg', 'internet', 'mega'\]/.test(main)
    && /先看 12 门实战课/.test(main) && /全量 12 门课/.test(main));

  const pages = fs.readdirSync(ROOT).filter(f => /^course_.*_deep\.html$/.test(f)).sort();
  let pagesOk = true; const bad = [];
  for (const pg of pages) {
    const h = (await get(BASE + '/' + pg + '?t=' + Date.now())).body || '';
    if (!/course_auth\.v278\.js\?v=278/.test(h) || !/data-slug="[^"]+"/.test(h)) { pagesOk = false; bad.push(pg); }
  }
  ck('A5 12 个课程页均切 course_auth.v278.js?v=278 且带 data-slug', pagesOk && pages.length === 12, bad.join(',') || pages.length + ' 页');

  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(() => {
      try { localStorage.setItem('ai_training_session', JSON.stringify({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试科技有限公司', phone: '13800001216', loginId: 'stu_test279', loginType: 'user', verified: true })); } catch (e) {}
    });
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1500);

    const entry = await p.evaluate(() => {
      S.entryPickCourse('pm'); render();
      const chips = [...document.querySelectorAll('[data-action="entryInd"]')];
      return { enabled: chips.filter(x => !x.classList.contains('off')).map(x => x.dataset.id),
        disabled: chips.filter(x => x.classList.contains('off')).map(x => x.dataset.id) };
    });
    ck('B1 PM 行业选择：能源基建与公共可选，医疗与生命科学筹备中',
      JSON.stringify(entry.enabled) === JSON.stringify(['finance', 'auto', 'mfg', 'internet', 'retail', 'mega'])
      && JSON.stringify(entry.disabled) === JSON.stringify(['healthcare']), JSON.stringify(entry));

    const flow = await p.evaluate(() => {
      const ow = window.open; const opened = [];
      window.open = u => { opened.push(u); return null; };
      const orig = S.canOpenCourse; S.canOpenCourse = () => true;
      S._entryCourse = 'pm'; S._entryPosition = 'pm'; S._entryIndustry = null; S._flow = 'pickScene'; render();
      const chip = document.querySelector('[data-action="entryInd"][data-id="mega"]');
      if (chip) chip.click();
      S.entryEnterCourse();
      const enterUrl = opened[0] || '';
      const cards = courseListFor('pm', 'mega');
      const idx = afCourseIdx('pm', cards);
      opened.length = 0;
      if (idx >= 0) S.openCourse(idx);
      const r = {
        enterUrl, deep: isDeepCourse('pm', 'mega'), urlOf: deepCourseUrlOf('pm', 'mega'),
        cards: cards.length, ids: cards.map(x => x.id), idx, cardUrl: opened[0] || ''
      };
      S.canOpenCourse = orig; window.open = ow;
      return r;
    });
    ck('B2 选能源基建进入 course_mega_pm_deep.html 且 8 张模块卡齐备',
      flow.enterUrl.indexOf('course_mega_pm_deep.html') === 0 && flow.deep === true
      && flow.urlOf === 'course_mega_pm_deep.html' && flow.cards === 8
      && flow.ids[0] === 'mega_pm_m0' && flow.ids[7] === 'mega_pm_m7', JSON.stringify({ enterUrl: flow.enterUrl, cards: flow.cards, urlOf: flow.urlOf }));
    ck('B3 点模块卡带 ?m=M0 深链进入课程页',
      /^course_mega_pm_deep\.html\?m=M0/.test(flow.cardUrl), flow.cardUrl);

    const mob = await b.newContext({ ...devices['iPhone 13'] });
    const mp = await mob.newPage();
    const merrs = []; mp.on('pageerror', e => merrs.push(e.message));
    await mp.goto(BASE + '/course_mega_pm_deep.html?preview=1', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await mp.waitForSelector('#ax-preview-bar', { timeout: 45000 });
    await mp.waitForTimeout(600);
    const mv = await mp.evaluate(() => ({
      ov: document.documentElement.scrollWidth - window.innerWidth,
      mods: (typeof COURSE !== 'undefined' && COURSE.modules) ? COURSE.modules.length : -1,
      units: (typeof COURSE !== 'undefined' && COURSE.modules && COURSE.modules[0]) ? COURSE.modules[0].units.length : -1
    }));
    ck('B4 手机试看：1 模块 1 单元 + 横幅 + 0 溢出/报错',
      mv.mods === 1 && mv.units === 1 && mv.ov <= 2 && merrs.length === 0 && errs.length === 0,
      JSON.stringify({ ...mv, errs: errs.concat(merrs).slice(0, 2) }));
    await mob.close();
  } finally { await b.close(); }

  const pass = results.filter(x => x.ok).length, fail = results.length - pass;
  console.log('===== 结果 =====\n通过 ' + pass + ' 失败 ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e.stack || e.message); process.exit(2); });
