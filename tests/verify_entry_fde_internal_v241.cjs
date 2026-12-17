/* v241 · 选课页第 9 门课（FDE 企业内部版）入口验收：卡片在位 + 门控拦截 + 正确跳转
 * v244 · 补：AI 通识实战定向应届生，跳过选行业/岗位直接开课；graduate→newbie 键映射修复 */
const { chromium } = require('playwright');

(async () => {
  const b = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  const p = await (await b.newContext({ viewport: { width: 1400, height: 900 } })).newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));

  let pass = 0, fail = 0;
  const ck = (n, c, d) => { if (c) { pass++; console.log('  PASS', n, d || ''); } else { fail++; console.log('  FAIL', n, d || ''); } };

  await p.goto('http://127.0.0.1:8765/app.html', { waitUntil: 'domcontentloaded', timeout: 40000 });
  await p.waitForFunction(() => typeof S !== 'undefined' && typeof S.entryPickCourse === 'function', null, { timeout: 30000 });
  await p.evaluate(() => { S.canOpenCourse = () => true; });

  // 渲染选课页（登录后才看得到；本地直接切视图）
  const cards = await p.evaluate(() => {
    try { S.view = 'role'; S._flow = 'pickCourse'; render(); } catch (e) { return { err: String(e) }; }
    const nodes = [...document.querySelectorAll('.af-course')];
    return {
      count: nodes.length,
      names: nodes.map(n => (n.querySelector('b') || {}).textContent || ''),
      tags: nodes.map(n => (n.querySelector('.af-role') || {}).textContent || ''),
      notes: nodes.map(n => (n.querySelector('.af-note') || {}).textContent || '')
    };
  });
  if (cards.err) { console.log('渲染异常', cards.err); }
  ck('课程卡共 9 张', cards.count === 9, String(cards.count));
  ck('含 FDE 企业内部版', (cards.names || []).some(x => /FDE 企业内部版/.test(x)), (cards.names || []).join(' / '));
  ck('角标为企业内训', (cards.tags || []).includes('企业内训'), (cards.tags || []).join('/'));
  ck('备注写清单元数', (cards.notes || []).some(x => /64 单元/.test(x)), (cards.notes || []).filter(Boolean).join(' | '));

  // 门控：无权限时不跳转
  const blocked = await p.evaluate(() => {
    window.__opened = null;
    window.open = u => { window.__opened = u; return null; };
    const orig = S.canOpenCourse;
    S.canOpenCourse = () => false;
    S.entryPickCourse('fde_internal');
    const r = window.__opened;
    S.canOpenCourse = orig;
    return r;
  });
  ck('未开通时不跳转', blocked === null, String(blocked));

  // 门控：有权限时跳到内训课页
  const opened = await p.evaluate(() => {
    window.__opened = null;
    window.open = u => { window.__opened = u; return null; };
    const orig = S.canOpenCourse;
    S.canOpenCourse = () => true;
    S.entryPickCourse('fde_internal');
    const r = window.__opened;
    S.canOpenCourse = orig;
    return r;
  });
  ck('开通后跳 course_fde_internal_deep.html', opened === 'course_fde_internal_deep.html', String(opened));

  // v244：AI 通识实战定向应届生，跳过选行业/岗位，直接锁 newbie × graduate 开课
  const newbie = await p.evaluate(() => {
    const opened = []; const ow = window.open; window.open = u => { opened.push(u); return null; };
    const toasts = []; const ost = window.showToast; window.showToast = m => { toasts.push(m); return ost && ost(m); };
    const orig = S.canOpenCourse; S.canOpenCourse = () => true;
    S._flow = 'pickCourse'; S._entryCourse = null; S._entryPosition = null; S._entryIndustry = null;
    S.entryPickCourse('newbie');
    const out = { flow: S._flow, role: S.role, industry: S.industry, opened: opened.slice(), toasts: toasts.slice() };
    S.canOpenCourse = orig; window.open = ow; window.showToast = ost;
    return out;
  });
  ck('newbie 不进 pickScene', newbie.flow === 'entry', newbie.flow);
  ck('newbie 锁定 graduate × newbie', newbie.role === 'graduate' && newbie.industry === 'newbie', newbie.role + '/' + newbie.industry);
  ck('newbie 直达深版课', (newbie.opened[0] || '').indexOf('course_newbie_deep.html') === 0, newbie.opened.join(' | '));
  ck('newbie 无「未上线」误报', !newbie.toasts.some(x => /即将上线/.test(x)), newbie.toasts.join(' | '));

  // 门控：AI 通识实战未开通时不跳转
  const newbieBlocked = await p.evaluate(() => {
    const opened = []; const ow = window.open; window.open = u => { opened.push(u); return null; };
    const orig = S.canOpenCourse; S.canOpenCourse = () => false;
    S._flow = 'pickCourse'; S.entryPickCourse('newbie');
    S.canOpenCourse = orig; window.open = ow;
    return opened;
  });
  ck('newbie 未开通时不跳转', newbieBlocked.length === 0, newbieBlocked.join(' | '));

  // v244：即使从 pickScene 进入，graduate 也命中 newbie 课而非误报未上线
  const gradEnter = await p.evaluate(() => {
    const toasts = []; const ost = window.showToast; window.showToast = m => { toasts.push(m); return ost && ost(m); };
    let opened = null; const ow = window.open; window.open = u => { opened = u; return null; };
    const orig = S.canOpenCourse; S.canOpenCourse = () => true;
    S._flow = 'pickScene'; S._entryCourse = 'newbie'; S._entryIndustry = null; S._entryPosition = 'graduate';
    S.entryEnterCourse();
    S.canOpenCourse = orig; window.open = ow; window.showToast = ost;
    return { opened, toasts };
  });
  ck('graduate→newbie 键映射正确', (gradEnter.opened || '').indexOf('course_newbie_deep.html') === 0, String(gradEnter.opened));
  ck('graduate 无「未上线」误报', !gradEnter.toasts.some(x => /即将上线/.test(x)), gradEnter.toasts.join(' | '));

  // v266：只有产品经理线进 pickScene；dev / fde 等无行业分叉课程直接开课
  const others = await p.evaluate(() => {
    const out = {};
    const ow = window.open; const opened = [];
    window.open = u => { opened.push(u); return null; };
    const orig = S.canOpenCourse; S.canOpenCourse = () => true;
    for (const k of ['dev', 'pm', 'fde']) {
      opened.length = 0;
      S._flow = 'pickCourse';
      S.entryPickCourse(k);
      out[k] = { flow: S._flow, role: S.role, ind: S.industry, opened: opened.slice() };
    }
    S.canOpenCourse = orig; window.open = ow;
    return out;
  });
  ck('dev 直接开课（不再进 pickScene）', others.dev.flow === 'entry' && others.dev.role === 'dev' && others.dev.ind === 'general' && (others.dev.opened[0] || '').indexOf('course_dev_deep.html') === 0, JSON.stringify(others.dev));
  ck('pm 仍进 pickScene', others.pm.flow === 'pickScene', others.pm.flow);
  ck('fde 直接开课并锁定 fde 通道', others.fde.flow === 'entry' && others.fde.role === 'fde' && others.fde.ind === 'fde' && (others.fde.opened[0] || '').indexOf('course_fde_deep.html') === 0, JSON.stringify(others.fde));

  // 筹备中的课仍被拦（v266 改用仍处于 ready:false 的财务课）
  const off = await p.evaluate(() => {
    S._flow = 'pickCourse';
    S.entryPickCourse('fc');
    return S._flow;
  });
  ck('筹备中课程仍拦截', off === 'pickCourse', off);

  const real = errs.filter(e => !/supabase|net::ERR|Failed to load|favicon/i.test(e));
  ck('无 JS 运行时报错', real.length === 0, real.slice(0, 2).join(' | '));

  console.log('\nRESULT', pass, '/', (pass + fail), fail ? 'FAILED' : 'ALL PASS');
  await b.close();
  process.exit(fail ? 1 : 0);
})();
