#!/usr/bin/env node
/* 登录 / 学习 / 个人中心 三链路验收（本地 8777）
   目标：把「业务规则」变成可重复跑的断言，跑完输出 PASS/FAIL 清单。
   用法：node tests/qa_login_learn_center.cjs
*/
const { chromium } = require('playwright');

const BASE = process.env.BASE || 'http://127.0.0.1:8777';   // BASE=https://aidax.cn 可跑线上
const results = [];
function ok(name, pass, detail) {
  results.push({ name, pass, detail });
  console.log((pass ? '✅ ' : '❌ ') + name + (detail ? ' — ' + detail : ''));
}

(async () => {
  const b = await chromium.launch({
    headless: true,
    executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const dialogs = [];
  p.on('dialog', async d => { dialogs.push(d.message()); await d.accept(); });
  const errs = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 140)));
  const popups = [];
  ctx.on('page', pg => popups.push(pg));

  const boot = async (clear) => {
    await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
    if (clear) { await p.evaluate(() => localStorage.clear()); await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); }
    await p.waitForTimeout(1200);
  };

  /* ---------- 一、登录 ---------- */
  await boot(true);
  const t1 = await p.evaluate(() => ({ view: S.view, login: !!document.querySelector('.login-v2') }));
  ok('T1 未登录首屏就是登录页', t1.view === 'login' && t1.login, JSON.stringify(t1));

  await p.click('.login-tab[data-mode="guest"]');
  await p.waitForTimeout(200);
  await p.fill('#guestCompany', '验收公司');
  await p.fill('#guestLoginId', 'qa_guest');
  await p.fill('#guestPhone', '123');
  await p.click('.login-submit');
  await p.waitForTimeout(300);
  ok('T2 游客手机号非法被拦', dialogs.some(d => d.includes('11 位手机号')), dialogs.slice(-1)[0]);

  await p.fill('#guestPhone', '13800002222');
  await p.fill('#guestLoginId', 'a!');
  await p.click('.login-submit');
  await p.waitForTimeout(300);
  ok('T3 游客登录ID非法被拦', dialogs.some(d => d.includes('3-20位')), dialogs.slice(-1)[0]);

  await p.fill('#guestLoginId', 'qa_guest');
  await p.click('.login-submit');
  await p.waitForTimeout(1800);
  const t4 = await p.evaluate(() => ({ view: S.view, flow: S._flow, sess: JSON.parse(localStorage.getItem('ai_training_session') || '{}').loginType }));
  ok('T4 游客正常进入选课流程', t4.view === 'role' && t4.flow === 'entry' && t4.sess === 'guest', JSON.stringify(t4));

  // 账号登录：错误密码
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1200);
  await p.fill('#accId', 'admin'); await p.fill('#accPwd', 'wrong-pwd');
  await p.click('.login-submit'); await p.waitForTimeout(400);
  ok('T5 管理员密码错误被拦', dialogs.some(d => d.includes('账号或密码错误')), dialogs.slice(-1)[0]);

  await p.fill('#accPwd', 'aidax2026');
  await p.click('.login-submit'); await p.waitForTimeout(2500);
  const t6 = await p.evaluate(() => ({ view: S.view, role: JSON.parse(localStorage.getItem('ai_training_session') || '{}').role }));
  ok('T6 管理员正常登录进后台', t6.view === 'admin' && t6.role === 'admin', JSON.stringify(t6));

  // 注册：密码不一致 / 重复ID
  await p.evaluate(() => localStorage.clear());
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1200);
  await p.click('.login-tab[data-mode="register"]'); await p.waitForTimeout(200);
  await p.fill('#regCompany', '验收公司'); await p.fill('#regId', 'qa_user'); await p.fill('#regPhone', '13700003333');
  await p.fill('#regPwd', 'abc123'); await p.fill('#regPwd2', 'abc124');
  await p.click('.login-submit'); await p.waitForTimeout(300);
  ok('T7 注册两次密码不一致被拦', dialogs.some(d => d.includes('不一致')), dialogs.slice(-1)[0]);

  await p.fill('#regPwd2', 'abc123');
  await p.click('.login-submit'); await p.waitForTimeout(1800);
  const t8 = await p.evaluate(() => ({ view: S.view, users: JSON.parse(localStorage.getItem('aidax_users') || '[]').map(u => u.id) }));
  ok('T8 注册成功并进入选课', t8.view === 'role' && t8.users.includes('qa_user'), JSON.stringify(t8));

  // 重复注册同一个 ID
  await p.evaluate(() => { localStorage.removeItem('ai_training_session'); });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1200);
  await p.click('.login-tab[data-mode="register"]'); await p.waitForTimeout(200);
  await p.fill('#regCompany', '验收公司'); await p.fill('#regId', 'qa_user'); await p.fill('#regPhone', '13700003333');
  await p.fill('#regPwd', 'abc123'); await p.fill('#regPwd2', 'abc123');
  await p.click('.login-submit'); await p.waitForTimeout(400);
  ok('T9 重复注册ID被拦', dialogs.some(d => d.includes('已') && (d.includes('注册') || d.includes('存在'))), dialogs.slice(-1)[0]);

  /* ---------- 二、学习：无权限 → 邀请码引导 ---------- */
  await p.evaluate(() => {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '验收公司', name: '验收公司', role: 'learner', company: '验收公司', phone: '13700003333', loginId: 'qa_user', loginType: 'user', verified: true }));
    localStorage.setItem('aidax_users', JSON.stringify([{ id: 'qa_user', company: '验收公司', pwdHash: '' }]));
  });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
  // 选课程 → 选场景 → 进入
  const flow = await p.evaluate(() => {
    S._flow = 'pickCourse'; render();
    return document.querySelectorAll('[data-action="entryCourse"]').length;
  });
  ok('T10 选课页列出课程卡', flow >= 8, '课程卡 ' + flow + ' 张');

  // v266：人资课程不再进场景页（无行业/岗位分叉），点课程卡直接开课；无权限仍弹邀请码
  const before = popups.length;
  await p.click('[data-action="entryCourse"][data-id="hr"]');
  await p.waitForTimeout(900);
  const t11 = await p.evaluate(() => ({ flow: S._flow, course: S._entryCourse, role: S.role, ind: S.industry }));
  ok('T11 人资卡直接开课（不再进场景页）', t11.flow === 'entry' && t11.course === 'hr' && t11.role === 'hr' && t11.ind === 'general', JSON.stringify(t11));
  const t12 = await p.evaluate(() => ({ modal: !!document.querySelector('.redeem-card'), toast: (document.querySelector('.toast, #toast') || {}).textContent || '' }));
  ok('T12 无权限点进入课程 → 弹邀请码（不白屏不跳走）', t12.modal === true && popups.length === before, JSON.stringify({ modal: t12.modal, popups: popups.length - before }));

  /* ---------- 三、个人中心：进度展示 ---------- */
  // 给这个账号写一份「学完 1/8 单元」的深版课进度（用课程页自己的函数写，保证口径一致）
  const hrPage = await ctx.newPage();
  await hrPage.goto(BASE + '/course_hr_deep.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await hrPage.waitForFunction(() => typeof COURSE !== 'undefined', null, { timeout: 60000 });
  await hrPage.evaluate(() => {
    prog.units['M0U1'] = { done: true, watched: true, score: 80 };
    saveProg();
  });
  await hrPage.waitForTimeout(600);
  const written = await hrPage.evaluate(() => {
    const k = Object.keys(localStorage).find(x => x.startsWith('ai_training_progress'));
    return { key: k, val: k ? JSON.parse(localStorage.getItem(k)) : null };
  });
  await hrPage.close();
  const m0 = written.val && written.val.hr_m0;
  ok('T13 深版课进度已回写主站键', !!m0 && m0.pct > 0 && m0.done === false, JSON.stringify({ key: written.key, pct: m0 && m0.pct, done: m0 && m0.done }));

  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
  const t14 = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet'; S.goDashboard();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { view: S.view, txt: txt.slice(0, 400), hasPct: /12%|13%|1\/8/.test(txt) };
  });
  ok('T14 学习仪表盘显示模块内进度（1/8 单元）', t14.hasPct === true, t14.hasPct ? '已显示' : '未显示任何部分进度：' + t14.txt.slice(0, 120));

  // S.role 为空时进仪表盘（刷新后直接进 / 旧链接）
  const t15 = await p.evaluate(() => {
    S.role = null; S.industry = null;
    try { S.goDashboard(); return { ok: true, txt: (document.getElementById('app').innerText || '').replace(/\s+/g, ' ').slice(0, 80) }; }
    catch (e) { return { ok: false, err: e.message.slice(0, 80) }; }
  });
  ok('T15 未选岗位进仪表盘不崩（有兜底）', t15.ok === true, JSON.stringify(t15));

  // 刷新后是否记住上次场景（历史需求：登录后只选一次）
  await p.evaluate(() => { S.role = 'hr'; S.industry = 'internet'; S.view = 'dashboard'; render(); });
  await p.waitForTimeout(300);
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
  const t16 = await p.evaluate(() => ({ view: S.view, role: S.role, flow: S._flow }));
  ok('T16 刷新后保持上次岗位/视图（登录后只选一次）', t16.view === 'dashboard' || t16.role === 'hr', JSON.stringify(t16));

  // 退出登录
  await p.evaluate(() => { S.view = 'dashboard'; S.role = 'hr'; S.industry = 'internet'; render(); });
  await p.waitForTimeout(400);
  const logoutClicked = await p.evaluate(() => { const el = document.querySelector('[data-action="logout"]'); if (!el) return false; el.click(); return true; });
  await p.waitForTimeout(2000);
  await p.waitForLoadState('domcontentloaded').catch(() => {});
  const t17 = await p.evaluate(() => ({ sess: localStorage.getItem('ai_training_session'), href: location.pathname.split('/').pop() }));
  ok('T17 退出登录清会话并回站点首页', logoutClicked && !t17.sess && t17.href === 'index.html', JSON.stringify(t17));

  // 回课程应用继续后续用例
  await p.goto(BASE + '/app.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await p.waitForTimeout(1200);

  // 换账号后看不到上一个账号的进度
  const t18 = await p.evaluate(() => {
    const k = Object.keys(localStorage).filter(x => x.startsWith('ai_training_progress'));
    return { keys: k };
  });
  ok('T18 进度按账号分桶（键带 owner 后缀）', t18.keys.some(k => k.includes('::')), JSON.stringify(t18.keys));

  /* ---------- 四、学习地图 & 整模块通关 ---------- */
  await p.evaluate(() => {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '验收公司', name: '验收公司', role: 'learner', company: '验收公司', phone: '13700003333', loginId: 'qa_user', loginType: 'user', verified: true }));
  });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
  const t19 = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet';
    S.goLearningMap();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { view: S.view, hasUnit: /1\/8 单元|进行中 \d+%/.test(txt), head: txt.slice(0, 220) };
  });
  ok('T19 学习地图显示单元进度与「进行中 x%」', t19.hasUnit === true, t19.hasUnit ? '已显示' : t19.head.slice(0, 120));

  // 整模块 8 单元做完 → 主站应算「已完成」
  const hrPage2 = await ctx.newPage();
  await hrPage2.goto(BASE + '/course_hr_deep.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await hrPage2.waitForFunction(() => typeof COURSE !== 'undefined', null, { timeout: 60000 });
  const full = await hrPage2.evaluate(() => {
    const m = COURSE.modules[0];
    m.units.forEach(u => { prog.units[u.id] = { done: true, watched: true, score: 88 }; });
    saveProg();
    const k = Object.keys(localStorage).find(x => x.startsWith('ai_training_progress'));
    const cp = JSON.parse(localStorage.getItem(k));
    return { id: m.units.length, m0: cp.hr_m0 };
  });
  await hrPage2.close();
  ok('T20 整模块 8 单元完成 → 回写 done=true', full.m0 && full.m0.done === true && full.m0.pct === 100, JSON.stringify({ pct: full.m0 && full.m0.pct, done: full.m0 && full.m0.done }));

  /* ---------- 五、企业账号：从后台看学员学习页 ---------- */
  const t21 = await p.evaluate(() => {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '企业管理员', name: '企业管理员', role: 'ent', company: '验收公司', companyId: 'CO-QA', loginId: 'CO-QA', loginType: 'ent', verified: true, plan: 'pro' }));
    localStorage.setItem('ai_training_employees', JSON.stringify([{ id: 'emp_1', name: '张三', role: 'hr', industry: 'internet', company: '验收公司', companyId: 'CO-QA', ownerKey: 'ent:acct:CO-QA', quizScores: { prompt: 2, tools: 2, data: 1, content: 2, workflow: 1, security: 1, strategy: 1, dev: 0 }, courseProgress: {}, questProg: {} }]));
    return true;
  });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1600);
  const t22 = await p.evaluate(() => {
    try {
      S.loadEmployee('emp_1');
      S.goDashboard();
      const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
      return { ok: true, view: S.view, role: S.role, head: txt.slice(0, 140) };
    } catch (e) { return { ok: false, err: e.message.slice(0, 90) }; }
  });
  ok('T21 企业账号查看学员学习页不崩且带对岗位', t22.ok === true && t22.view === 'dashboard' && t22.role === 'hr', JSON.stringify(t22));

  const t23 = await p.evaluate(() => {
    // 切回学员视角看个人中心的权益入口（企业账号本来就有席位，不应出现邀请码按钮）
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '验收公司', name: '验收公司', role: 'learner', company: '验收公司', phone: '13700003333', loginId: 'qa_user', loginType: 'user', verified: true }));
    S.role = 'hr'; S.industry = 'internet'; S.view = 'dashboard'; render();
    return { redeemBtn: !!document.querySelector('[data-action="openRedeem"]'), banner: !!document.querySelector('.redeem-banner') };
  });
  ok('T22 学员个人中心/顶栏有邀请码与权益入口', t23.redeemBtn === true, JSON.stringify(t23));

  // 回站首页应能看到「上次在学」并一键继续
  const t24 = await p.evaluate(() => {
    S.view = 'role'; S._flow = 'entry'; render();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { hasLast: txt.includes('上次在学'), continueBtn: !!document.querySelector('[data-action="goDashboard"]') };
  });
  ok('T23 入口页显示「上次在学」与继续学习', t24.hasLast && t24.continueBtn, JSON.stringify(t24));

  // 空岗位点学习地图应被引导，而不是白屏
  const t25 = await p.evaluate(() => {
    S.role = null; S.industry = null;
    try { S.goLearningMap(); return { view: S.view, txt: (document.getElementById('app').innerText || '').replace(/\s+/g, ' ').slice(0, 40) }; }
    catch (e) { return { err: e.message.slice(0, 80) }; }
  });
  ok('T24 空岗位点学习地图被引导回入口（不崩）', !t25.err && t25.view === 'role', JSON.stringify(t25));

  /* ---------- 六、v248：未测全开放 / 账号资料页 / 屏级进度 ---------- */
  await p.evaluate(() => {
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '验收公司', name: '验收公司', role: 'learner', company: '验收公司', phone: '13700003333', loginId: 'qa_user', loginType: 'user', verified: true }));
  });
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);

  // T25：未测评账号 → 全部标「未测 · 全开放」，不再误标「必修」
  const t25v = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet'; S.quizScores = null; S._quizResult = null; S.goDashboard();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    const cards = document.querySelectorAll('.course-card').length;
    const openBadges = [...document.querySelectorAll('.course-card .tag')].filter(x => x.textContent.includes('未测 · 全开放')).length;
    return { view: S.view, cards, openBadges, hasOpen: txt.includes('未测 · 全开放'), headOpen: txt.includes('未测评 · 全部 8 门开放'), hasMust: txt.includes('门必修') || txt.includes('📌 必修') };
  });
  ok('T25 未测评：全部课程标「未测 · 全开放」且不出现必修', t25v.hasOpen && t25v.headOpen && !t25v.hasMust && t25v.cards === 8 && t25v.openBadges === 8, JSON.stringify(t25v));

  // T26：有测评成绩后恢复「必修 / 选修」
  const t26v = await p.evaluate(() => {
    S.quizScores = { prompt: 1, tools: 1, data: 1, content: 1, workflow: 1, security: 1, strategy: 1, dev: 1 };
    S._quizResult = { dimScores: S.quizScores, overall: 25 };
    S.goDashboard();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { hasMustCount: txt.includes('门必修'), hasMustBadge: txt.includes('📌 必修'), noOpen: !txt.includes('未测 · 全开放') };
  });
  ok('T26 有测评成绩后恢复「必修/选修」标注', t26v.hasMustCount && t26v.hasMustBadge && t26v.noOpen, JSON.stringify(t26v));

  // T27：顶栏 / 仪表盘入口 → 账号资料页
  const entryOk = await p.evaluate(() => {
    S.quizScores = null; S._quizResult = null; S.role = 'hr'; S.industry = 'internet'; S.goDashboard();
    const btn = document.querySelector('[data-action="goAccount"]');
    if (!btn) return { exists: false };
    btn.click(); return { exists: true };
  });
  await p.waitForTimeout(500);
  const t27v = await p.evaluate(() => {
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { view: S.view, txt: txt.slice(0, 400), hasTitle: txt.includes('账号信息'), hasId: txt.includes('qa_user'), hasPhone: txt.includes('13700003333'), hasCompany: txt.includes('验收公司'), hasType: txt.includes('个人注册账号') };
  });
  ok('T27 个人中心可进「账号资料」页并显示账号信息', entryOk.exists && t27v.view === 'account' && t27v.hasTitle && t27v.hasId && t27v.hasPhone && t27v.hasCompany && t27v.hasType, JSON.stringify({ view: t27v.view, hasId: t27v.hasId, hasPhone: t27v.hasPhone, hasType: t27v.hasType }));

  // T28：邀请码 / 权益到期时间 / 剩余天数 / 有效期状态
  const t28v = await p.evaluate(() => {
    const exp = new Date(Date.now() + 10 * 86400000).toISOString();
    localStorage.setItem('aidax_redeem', JSON.stringify({ owner: 'user:qa_user', tier: 'trial', expiresAt: exp, code: 'ADX-T-QA01' }));
    S.goAccount();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    const d = new Date(exp), p2 = n => n < 10 ? '0' + n : '' + n;
    const wantDate = d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
    return { hasTier: txt.includes('体验版'), hasDate: txt.includes(wantDate), wantDate, hasDays: txt.includes('剩余') && txt.includes('天'), hasCode: txt.includes('ADX-T-QA01') };
  });
  ok('T28 账号资料显示邀请码、版本、到期时间与剩余天数', t28v.hasTier && t28v.hasDate && t28v.hasDays && t28v.hasCode, JSON.stringify(t28v));

  const t28b = await p.evaluate(() => {
    localStorage.setItem('aidax_redeem', JSON.stringify({ owner: 'user:someone_else', tier: 'standard', expiresAt: new Date(Date.now() + 86400000).toISOString(), code: 'ADX-S-OTHER' }));
    S.goAccount();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { notLeak: !txt.includes('ADX-S-OTHER') && !txt.includes('生效中') && txt.includes('未激活邀请码'), snip: txt.slice(0, 240) };
  });
  ok('T28b 别的账号的激活缓存不串到本账号', t28b.notLeak, JSON.stringify({ notLeak: t28b.notLeak, snip: t28b.snip }));

  const t28c = await p.evaluate(() => {
    localStorage.setItem('aidax_redeem', JSON.stringify({ owner: 'user:qa_user', tier: 'trial', expiresAt: new Date(Date.now() - 86400000).toISOString(), code: 'ADX-T-QA01' }));
    S.goAccount();
    return { expired: (document.getElementById('app').innerText || '').includes('已过期') };
  });
  ok('T28c 邀请码到期后显示「已过期」', t28c.expired, JSON.stringify(t28c));

  // T29：历史测评列表（只列本人、按时间倒序）
  const t29v = await p.evaluate(() => {
    const now = Date.now();
    localStorage.setItem('aidax_quiz_results', JSON.stringify([
      { id: 'q_qa_1', ts: now - 3600000, owner: 'user:qa_user', ownerKey: 'user:qa_user', industry: 'internet', role: 'hr', composite: 87, adaptive: 80, base: 75, phase: 'post', dims: { prompt: 3, tools: 3, data: 2, content: 3, workflow: 2, security: 2, strategy: 3, dev: 1 } },
      { id: 'q_qa_2', ts: now - 8600000, owner: 'user:qa_user', ownerKey: 'user:qa_user', industry: 'internet', role: 'hr', composite: 61, adaptive: 58, base: 66, phase: 'pre', dims: {} },
      { id: 'q_other', ts: now - 1000, owner: 'user:other', ownerKey: 'user:other', industry: 'internet', role: 'hr', composite: 99, adaptive: 99, base: 99, phase: 'post', dims: {} }
    ]));
    S.goAccount();
    const txt = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { hasHistory: txt.includes('历史测评记录'), cnt2: txt.includes('共 2 次'), has87: txt.includes('87'), has61: txt.includes('61'), noOther: !txt.includes('99'), hasPre: txt.includes('前测'), hasPost: txt.includes('后测') };
  });
  ok('T29 账号资料列历史测评（仅本人、含前后测）', t29v.hasHistory && t29v.cnt2 && t29v.has87 && t29v.has61 && t29v.noOther && t29v.hasPre && t29v.hasPost, JSON.stringify(t29v));

  // T30：课程页切屏即回写屏级进度（不结算也计入）
  const hrPage3 = await ctx.newPage();
  await hrPage3.goto(BASE + '/course_hr_deep.html', { waitUntil: 'domcontentloaded', timeout: 120000 });
  await hrPage3.waitForFunction(() => typeof COURSE !== 'undefined', null, { timeout: 60000 });
  await hrPage3.evaluate(() => {
    for (const k of Object.keys(localStorage)) { if (k.startsWith('aidax_hr_deep_v1') || k.startsWith('ai_training_progress')) localStorage.removeItem(k); }
  });
  await hrPage3.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
  await hrPage3.waitForFunction(() => typeof COURSE !== 'undefined', null, { timeout: 60000 });
  await hrPage3.waitForTimeout(500);
  const t30open = await hrPage3.evaluate(() => {
    openUnit('M3U5');
    return { slides: (findUnit('M3U5').u.vslides || []).length, pos0: prog.pos.M3U5 };
  });
  await hrPage3.waitForTimeout(500);
  await hrPage3.evaluate(() => { const dots = document.querySelectorAll('#p-dots > *'); if (dots[3]) dots[3].click(); });
  await hrPage3.waitForTimeout(600);
  const t30v = await hrPage3.evaluate(() => {
    const cp = JSON.parse(localStorage.getItem('ai_training_progress::user:qa_user') || 'null');
    const m3 = cp && cp.hr_m3, u = m3 && m3.units && m3.units.M3U5;
    return { pos: prog.pos.M3U5, pct: m3 && m3.pct, started: m3 && m3.startedCount, done: m3 && m3.done, u: u };
  });
  await hrPage3.close();
  ok('T30 切屏即回写屏级进度（未结算也计入）', t30open.pos0 === 0 && t30v.pos === 3 && t30v.u && t30v.u.pos === 3 && t30v.u.slides === t30open.slides && t30v.u.seen === true && t30v.pct > 0 && t30v.pct < 100 && t30v.started >= 1 && t30v.done === false, JSON.stringify(t30v));

  // T31：主站仪表盘 / 学习地图显示「上次看到 M3U5 4/12 屏」与按屏折算的进度
  await p.reload({ waitUntil: 'domcontentloaded', timeout: 120000 }); await p.waitForTimeout(1500);
  const t31v = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet'; S.goDashboard();
    const dash = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    S.goLearningMap();
    const map = (document.getElementById('app').innerText || '').replace(/\s+/g, ' ');
    return { dashHasSeen: /上次看到 M3U5 4\/\d+ 屏/.test(dash), dashIng: /进行中 \d+ 个/.test(dash), mapHasSeen: /上次看到 M3U5 4\/\d+ 屏/.test(map), dashSnip: dash.slice(0, 150) };
  });
  ok('T31 主站仪表盘/地图显示「上次看到 M3U5 4/N 屏」', t31v.dashHasSeen && t31v.dashIng && t31v.mapHasSeen, JSON.stringify({ dashHasSeen: t31v.dashHasSeen, dashIng: t31v.dashIng, mapHasSeen: t31v.mapHasSeen }));

  /* ---------- 七、v249：每一页右上角都有「我的」账号入口 ---------- */
  // T32：没有顶栏的入口选择页也显示「我的」+ 账号名，点开含个人学习中心 / 退出
  const t32 = await p.evaluate(() => {
    S._flow = 'entry'; S.view = 'role'; S.role = null; S.industry = null; render();
    const dock = document.querySelector('#app .acct-dock');
    const chip = dock && dock.querySelector('.acct-chip');
    const txt = ((chip && chip.innerText) || '').replace(/\s+/g, ' ').trim();
    if (chip) chip.click();
    const menu = dock && dock.querySelector('.acct-menu');
    const shown = !!menu && getComputedStyle(menu).display !== 'none';
    const hasCenter = !!(menu && menu.querySelector('[data-action="goDashboard"]'));
    const hasAcct = !!(menu && menu.querySelector('[data-action="goAccount"]'));
    const hasLogout = !!(menu && menu.querySelector('[data-action="logout"]'));
    return { view: S.view, hasDock: !!dock, txt, shown, hasCenter, hasAcct, hasLogout };
  });
  ok('T32 入口选择页右上角有「我的」账号入口与菜单', t32.hasDock && t32.txt.includes('我的') && t32.txt.includes('验收公司') && t32.shown && t32.hasCenter && t32.hasAcct && t32.hasLogout, JSON.stringify(t32));

  // T33：从「我的」菜单进入个人学习中心（账号资料页），菜单自动收起、入口仍在
  await p.waitForTimeout(150);
  const t33 = await p.evaluate(() => {
    const b = document.querySelector('#app .acct-menu [data-action="goAccount"]');
    if (!b) return { exists: false };
    b.click(); return { exists: true };
  });
  await p.waitForTimeout(350);
  const t33v = await p.evaluate(() => {
    const dock = document.querySelector('#app .acct-dock');
    const txt = (document.getElementById('app').innerText || '');
    return { view: S.view, hasDock: !!dock, open: !!(dock && dock.classList.contains('open')), hasInfo: txt.includes('账号信息') };
  });
  ok('T33 「我的」菜单可进个人学习中心且菜单收起', t33.exists && t33v.view === 'account' && t33v.hasDock && !t33v.open && t33v.hasInfo, JSON.stringify(t33v));

  // T34：各主要视图（含入口页 / 账号页 / 管理后台）都恰好有一个「我的」入口
  const t34 = await p.evaluate(() => {
    const res = {};
    S.role = 'hr'; S.industry = 'internet';
    ['role', 'dashboard', 'map', 'schedule', 'account', 'cases'].forEach(v => {
      if (v === 'role') { S._flow = 'entry'; S.view = 'role'; render(); }
      else { S.view = v; render(); }
      const ds = document.querySelectorAll('#app .acct-dock');
      const chip = ds[0] && ds[0].querySelector('.acct-chip');
      const txt = ((chip && chip.innerText) || '').replace(/\s+/g, ' ');
      res[v] = { n: ds.length, me: /我的/.test(txt) && /验收公司/.test(txt) };
    });
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '平台管理员', name: '平台管理员', role: 'admin', company: 'AI达学', loginId: 'admin', loginType: 'user', verified: true }));
    S.view = 'admin'; render();
    const ad = document.querySelectorAll('#app .acct-dock');
    const atxt = ((ad[0] && ad[0].querySelector('.acct-chip') && ad[0].querySelector('.acct-chip').innerText) || '').replace(/\s+/g, ' ');
    res.admin = { n: ad.length, me: /我的/.test(atxt) && /平台管理员/.test(atxt) };
    localStorage.setItem('ai_training_session', JSON.stringify({ user: '验收公司', name: '验收公司', role: 'learner', company: '验收公司', phone: '13700003333', loginId: 'qa_user', loginType: 'user', verified: true }));
    return res;
  });
  const t34ok = Object.keys(t34).every(k => t34[k].n === 1 && t34[k].me);
  ok('T34 入口/仪表盘/地图/计划/账号/案例/后台每页都有「我的」', t34ok, JSON.stringify(t34));

  // T35：移动端 390px 顶栏「我的」可见且无横向溢出
  await p.setViewportSize({ width: 390, height: 844 });
  await p.waitForTimeout(200);
  const t35 = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet'; S.view = 'dashboard'; render();
    const chip = document.querySelector('#app .acct-chip');
    const r = chip ? chip.getBoundingClientRect() : null;
    return { sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, vis: !!r && r.width > 0 && r.right <= window.innerWidth + 0.5 && r.top >= 0 };
  });
  await p.setViewportSize({ width: 1440, height: 900 });
  ok('T35 移动端 390px 顶栏「我的」可见且不横向溢出', t35.sw <= t35.cw && t35.vis, JSON.stringify(t35));

  // T36：从「我的」菜单退出登录 → 清会话回站点首页
  const t36 = await p.evaluate(() => {
    S.role = 'hr'; S.industry = 'internet'; S.view = 'dashboard'; render();
    const chip = document.querySelector('#app .acct-chip');
    if (!chip) return { click: false };
    chip.click();
    const b = document.querySelector('#app .acct-menu [data-action="logout"]');
    if (!b) return { click: false };
    b.click(); return { click: true };
  });
  await p.waitForTimeout(2000);
  await p.waitForLoadState('domcontentloaded').catch(() => {});
  const t36v = await p.evaluate(() => ({ sess: localStorage.getItem('ai_training_session'), href: location.pathname.split('/').pop() }));
  ok('T36 「我的」菜单可退出登录并回站点首页', t36.click && !t36v.sess && t36v.href === 'index.html', JSON.stringify(t36v));

  console.log('\n页面错误：', errs.length ? errs.slice(0, 5) : '无');
  const bad = results.filter(r => !r.pass);
  console.log(`\n合计 ${results.length} 项，通过 ${results.length - bad.length}，失败 ${bad.length}`);
  if (bad.length) bad.forEach(x => console.log('  ❌ ' + x.name + ' — ' + (x.detail || '')));
  await b.close();
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error('ERR', e); process.exit(2); });
