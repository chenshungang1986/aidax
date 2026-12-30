#!/usr/bin/env node
/* v266 入口场景一致性回归（本地 8777 / 线上均可）
   覆盖：入口按课程声明分流、非产品岗位中性行业 general、PM 行业白名单与筹备中提示、
        courseListFor 行业课查找修复、深版课判定收敛。
   运行：AIDAX_BASE=http://127.0.0.1:8777 node tests/verify_v266_entry_scene.cjs
*/
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const BASE = (process.env.AIDAX_BASE || 'http://127.0.0.1:8777').replace(/\/$/, '');
const OUT = path.join(__dirname, '..', 'review_v266_entry_scene_20261216');
const SHOTS = path.join(OUT, 'shots');
const results = [];
function ck(name, ok, info) {
  results.push({ name, ok: !!ok });
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (info !== undefined ? ' :: ' + String(info).slice(0, 240) : ''));
}
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const initScript = () => {
  try {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '测试学员', name: '测试学员', role: 'learner', company: '测试科技有限公司', phone: '13800001216', loginId: 'stu_test266', loginType: 'user', verified: true }));
  } catch (e) {}
};
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const b = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
    await ctx.addInitScript(initScript);
    const p = await ctx.newPage();
    const errs = []; p.on('pageerror', e => errs.push(e.message));
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof S !== 'undefined' && typeof render === 'function', null, { timeout: 30000 });
    await p.waitForTimeout(1800);

    const a = await p.evaluate(() => {
      const src = (document.querySelector('script[src*="app.v"]') || {}).src || '';
      const g = (typeof INDUSTRIES !== 'undefined') ? INDUSTRIES.general : null;
      return {
        src,
        hasGeneral: !!g && g.hidden === true && g.name === '不限行业',
        visible: (typeof IND_VISIBLE !== 'undefined') ? IND_VISIBLE.indexOf('general') : -2,
        label: (typeof industryLabel === 'function') ? industryLabel('general') : '',
        flags: {
          entryCourseOf: typeof entryCourseOf === 'function',
          defaultIndustryForRole: typeof defaultIndustryForRole === 'function',
          isDeepCourse: typeof isDeepCourse === 'function'
        }
      };
    });
    ck('A1 页面引用 app.v194.js?v=266', /app\.v(?:19|20)[0-9]\.js\?v=2(66|68|69|72|73|74|75|76|77|79|80)/.test(a.src), a.src);
    ck('A2 general 为隐藏中性行业「不限行业」', a.hasGeneral && a.visible === -1 && a.label === '不限行业', JSON.stringify({ hasGeneral: a.hasGeneral, visible: a.visible, label: a.label }));
    ck('A3 分流与深版判定函数齐备', a.flags.entryCourseOf && a.flags.defaultIndustryForRole && a.flags.isDeepCourse, JSON.stringify(a.flags));

    // B. 权重中性：general 不带 mfg 行业修正
    const weights = await p.evaluate(() => {
      const wg = getWeights('general', 'mkt');
      const wm = getWeights('mfg', 'mkt');
      const wf = getWeights('finance', 'pm');
      const wa = getWeights('auto', 'pm');
      return { wg, wm, wf, wa, sumG: Object.values(wg).reduce((x, y) => x + y, 0) };
    });
    ck('B1 非产品岗位 general 权重等于基础权重且总和 100', weights.sumG === 100 && JSON.stringify(weights.wg) !== JSON.stringify(weights.wm), JSON.stringify({ general: weights.wg, mfg: weights.wm }).slice(0, 180));
    ck('B2 产品经理线仍按行业加权', JSON.stringify(weights.wf) !== JSON.stringify(weights.wa), JSON.stringify({ finance: weights.wf, auto: weights.wa }).slice(0, 180));

    // C. 入口按课程分流：dev / mkt / hr / fde / newbie 直接开课，不再进 pickScene
    const direct = await p.evaluate(() => {
      const out = {};
      const ow = window.open; const opened = [];
      window.open = u => { opened.push(u); return null; };
      const orig = S.canOpenCourse; S.canOpenCourse = () => true;
      for (const k of ['dev', 'mkt', 'hr', 'fde', 'newbie']) {
        opened.length = 0;
        S._flow = 'pickCourse'; S._entryCourse = null; S._entryPosition = null; S._entryIndustry = null;
        S.entryPickCourse(k);
        out[k] = { flow: S._flow, role: S.role, ind: S.industry, course: S._entryCourse, opened: opened.slice() };
      }
      S.canOpenCourse = orig; window.open = ow;
      return out;
    });
    ck('C1 dev 直接开课且行业为 general', direct.dev.flow === 'entry' && direct.dev.role === 'dev' && direct.dev.ind === 'general' && (direct.dev.opened[0] || '').indexOf('course_dev_deep.html') === 0, JSON.stringify(direct.dev));
    ck('C2 mkt 直接开课且行业为 general', direct.mkt.flow === 'entry' && direct.mkt.role === 'mkt' && direct.mkt.ind === 'general' && (direct.mkt.opened[0] || '').indexOf('course_mkt_deep.html') === 0, JSON.stringify(direct.mkt));
    ck('C3 hr 直接开课且行业为 general', direct.hr.flow === 'entry' && direct.hr.role === 'hr' && direct.hr.ind === 'general' && (direct.hr.opened[0] || '').indexOf('course_hr_deep.html') === 0, JSON.stringify(direct.hr));
    ck('C4 fde 直接开课并锁定 fde 通道', direct.fde.flow === 'entry' && direct.fde.role === 'fde' && direct.fde.ind === 'fde' && (direct.fde.opened[0] || '').indexOf('course_fde_deep.html') === 0, JSON.stringify(direct.fde));
    ck('C5 newbie 直接开课并锁定 newbie × graduate', direct.newbie.flow === 'entry' && direct.newbie.role === 'graduate' && direct.newbie.ind === 'newbie' && (direct.newbie.opened[0] || '').indexOf('course_newbie_deep.html') === 0, JSON.stringify(direct.newbie));

    // 筹备中的财务 / 法务仍拦截
    const blocked = await p.evaluate(() => {
      const out = {}; const toasts = []; const ost = window.showToast; window.showToast = m => { toasts.push(m); };
      for (const k of ['fc', 'legal']) { S._flow = 'pickCourse'; S.entryPickCourse(k); out[k] = S._flow; }
      window.showToast = ost;
      return { out, toasts };
    });
    ck('C6 财务 / 法务筹备中仍拦截', blocked.out.fc === 'pickCourse' && blocked.out.legal === 'pickCourse' && blocked.toasts.some(t => /筹备中/.test(t)), JSON.stringify(blocked));

    // D. 产品经理线：只进 pickScene、只选行业、7 个行业里 3 个可选 4 个置灰
    const pmScene = await p.evaluate(() => {
      S._flow = 'pickCourse'; S.entryPickCourse('pm');
      render();
      const chips = [...document.querySelectorAll('[data-action="entryInd"]')];
      const enabled = chips.filter(c => !c.classList.contains('off')).map(c => c.dataset.id);
      const disabled = chips.filter(c => c.classList.contains('off')).map(c => c.dataset.id);
      const hasPos = document.querySelectorAll('[data-action="entryPos"]').length;
      const btn = document.querySelector('[data-action="entryEnter"]');
      return { flow: S._flow, total: chips.length, enabled, disabled, hasPos, disabledBtn: !!(btn && btn.disabled), text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400) };
    });
    ck('D1 pm 进入 pickScene 且只渲染行业选择', pmScene.flow === 'pickScene' && pmScene.hasPos === 0 && pmScene.total === 7, JSON.stringify({ flow: pmScene.flow, hasPos: pmScene.hasPos, total: pmScene.total }));
    ck('D2 金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共可选，其余 1 个置灰筹备中', JSON.stringify(pmScene.enabled) === JSON.stringify(['finance', 'auto', 'mfg', 'internet', 'retail', 'mega']) && pmScene.disabled.length === 1, JSON.stringify({ enabled: pmScene.enabled, disabled: pmScene.disabled }));
    ck('D3 未选行业时进入按钮禁用', pmScene.disabledBtn === true, String(pmScene.disabledBtn));

    const pmReject = await p.evaluate(() => {
      const t = []; const ost = window.showToast; window.showToast = m => { t.push(m); };
      const off = document.querySelector('[data-action="entryInd"].off[data-id="healthcare"]');
      if (off) off.click();
      window.showToast = ost;
      return { toasts: t, ind: S._entryIndustry, flow: S._flow };
    });
    ck('D4 点击筹备中行业 → 提示且不写入选择', pmReject.toasts.some(x => /筹备中/.test(x)) && !pmReject.ind && pmReject.flow === 'pickScene', JSON.stringify(pmReject));

    const pmEnter = await p.evaluate(() => {
      const ow = window.open; const opened = []; window.open = u => { opened.push(u); return null; };
      const orig = S.canOpenCourse; S.canOpenCourse = () => true;
      const fin = document.querySelector('[data-action="entryInd"][data-id="finance"]');
      if (fin) fin.click();
      const chosen = S._entryIndustry;
      S.entryEnterCourse();
      const r = { chosen, role: S.role, ind: S.industry, opened: opened.slice() };
      S.canOpenCourse = orig; window.open = ow;
      return r;
    });
    ck('D5 选金融后进入金融 × PM 深版课', pmEnter.chosen === 'finance' && pmEnter.role === 'pm' && pmEnter.ind === 'finance' && (pmEnter.opened[0] || '').indexOf('course_finance_pm_deep.html') === 0, JSON.stringify(pmEnter));

    const pmDeep = await p.evaluate(() => {
      const ow = window.open; const opened = []; window.open = u => { opened.push(u); return null; };
      const orig = S.canOpenCourse; S.canOpenCourse = () => true;
      const out = {};
      for (const ind of ['mfg', 'internet', 'mega']) {
        opened.length = 0;
        S._entryCourse = 'pm'; S._entryPosition = 'pm'; S._entryIndustry = null;
        S._flow = 'pickScene'; render();
        const chip = document.querySelector('[data-action="entryInd"][data-id="' + ind + '"]');
        if (chip) chip.click();
        S.entryEnterCourse();
        out[ind] = { ind: S.industry, opened: opened.slice() };
      }
      S.canOpenCourse = orig; window.open = ow;
      return out;
    });
    ck('D5b 选制造/互联网/能源基建与公共后分别进入三门深版课', (pmDeep.mfg.opened[0] || '').indexOf('course_mfg_pm_deep.html') === 0 && (pmDeep.internet.opened[0] || '').indexOf('course_internet_pm_deep.html') === 0 && (pmDeep.mega.opened[0] || '').indexOf('course_mega_pm_deep.html') === 0, JSON.stringify(pmDeep));

    const pmNoInd = await p.evaluate(() => {
      const ow = window.open; const opened = []; window.open = u => { opened.push(u); return null; };
      const orig = S.canOpenCourse; S.canOpenCourse = () => true;
      const t = []; const ost = window.showToast; window.showToast = m => { t.push(m); };
      S._entryCourse = 'pm'; S._entryPosition = 'pm'; S._entryIndustry = null;
      S.entryEnterCourse();
      S.canOpenCourse = orig; window.open = ow; window.showToast = ost;
      return { t, opened };
    });
    ck('D6 产品经理未选行业不可进入', pmNoInd.opened.length === 0 && pmNoInd.t.some(x => /请先选择行业/.test(x)), JSON.stringify(pmNoInd));

    // E. courseListFor 修复 + isDeepCourse + 测评路径默认行业
    const look = await p.evaluate(() => {
      const mfgList = courseListFor('pm', 'mfg');
      const netList = courseListFor('pm', 'internet');
      const genList = courseListFor('hr', 'general');
      return {
        mfgFirst: (mfgList[0] || {}).id, netFirst: (netList[0] || {}).id, genFirst: (genList[0] || {}).id,
        d: {
          hrGen: isDeepCourse('hr', 'general'), devGen: isDeepCourse('dev', 'general'),
          pmFin: isDeepCourse('pm', 'finance'), pmMfg: isDeepCourse('pm', 'mfg'),
          newbie: isDeepCourse('graduate', 'newbie'), fde: isDeepCourse('fde', 'fde')
        }
      };
    });
    ck('E1 产品经理行业课查找（pm×mfg → mfg_pm_m0，pm×internet → internet_pm_m0 深版卡）', look.mfgFirst === 'mfg_pm_m0' && look.netFirst === 'internet_pm_m0', JSON.stringify({ mfgFirst: look.mfgFirst, netFirst: look.netFirst }));
    ck('E2 isDeepCourse 口径正确', look.d.hrGen && look.d.devGen && look.d.pmFin && look.d.pmMfg && look.d.newbie && look.d.fde, JSON.stringify(look.d));

    const quizPath = await p.evaluate(() => {
      const orig = S.startQuiz; S.startQuiz = () => {};
      const out = {};
      for (const id of ['hr', 'prod']) {
        const idx = ENTRY_JOBS.findIndex(j => j.id === id);
        S._entryJob = idx;
        S.entryPickRole(0);
        out[id] = { role: S.role, ind: S.industry };
      }
      // prod 第 2 个岗位是金融 PM
      const idx = ENTRY_JOBS.findIndex(j => j.id === 'prod');
      S._entryJob = idx; S.entryPickRole(1);
      out.prodFin = { role: S.role, ind: S.industry };
      S.startQuiz = orig;
      return out;
    });
    ck('E3 测评路径非产品岗位默认 general', quizPath.hr.role === 'hr' && quizPath.hr.ind === 'general', JSON.stringify(quizPath.hr));
    ck('E4 测评路径产品经理仍按所选行业', quizPath.prodFin.role === 'pm' && quizPath.prodFin.ind === 'finance', JSON.stringify(quizPath.prodFin));

    const real = errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e));
    ck('F1 无 JS 运行时报错', real.length === 0, real.slice(0, 2).join(' | '));

    fs.mkdirSync(OUT, { recursive: true });
    const pass = results.filter(r => r.ok).length;
    fs.writeFileSync(path.join(OUT, 'result' + (BASE.indexOf('aidax.cn') >= 0 ? '_online' : '') + '.json'), JSON.stringify({ base: BASE, time: new Date().toISOString(), pass, total: results.length, results }, null, 2));
    console.log('\nRESULT', pass, '/', results.length, pass === results.length ? 'ALL PASS' : 'FAILED');
    process.exit(pass === results.length ? 0 : 1);
  } finally { await b.close(); }
})();
