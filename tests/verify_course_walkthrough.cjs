#!/usr/bin/env node
/* 上线课程「学员轻量走查」通用脚本
 * 覆盖：页面/版本 → 单元理解题 → 模块测验（真实点击）→ 演示真调模型 → 陪练不合格应答
 *       → 陪练硬门槛 → 结算页回看/二次确认 → 390px 移动端
 * 用法：
 *   node tests/verify_course_walkthrough.cjs
 *   node tests/verify_course_walkthrough.cjs --courses finance_pm,mkt_deep,fde_internal
 *   AIDAX_BASE=https://aidax.cn node tests/verify_course_walkthrough.cjs --out review_courses_online
 * 说明：每门课独立浏览器上下文，不写学员真实数据；失败项为走查发现，供 B0/B1/B3 修复使用。
 */
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
const BASE = (process.env.AIDAX_BASE || arg('base', 'http://127.0.0.1:8777')).replace(/\/$/, '');
const ONLINE = /aidax\.cn/.test(BASE);
const { provision } = require('./lib/course_auth_fixture.cjs');
const seedAuth = ({ session, jwt, redeem }) => { try { localStorage.setItem('ai_training_session', JSON.stringify(session)); localStorage.setItem('aidax_cloud_jwt', jwt); localStorage.setItem('aidax_redeem', JSON.stringify(redeem)); } catch (e) {} };
const OUT = path.join(__dirname, '..', arg('out', 'review_courses_20261215'));
const SHOTS = path.join(OUT, 'shots');
const COURSES = {
  hr_deep: { label: 'AI 人资实战', page: 'course_hr_deep.html', js: 'course_hr_deep.v5.js', expectUnits: 64 },
  finance_pm: { label: '金融 AI 产品经理', page: 'course_finance_pm_deep.html', js: 'course_finance_pm_deep.v194.js', expectUnits: 64 },
  mkt_deep: { label: 'AI 营销实战', page: 'course_mkt_deep.html', js: 'course_mkt_deep.v10.js', expectUnits: 64 },
  fde_internal: { label: 'FDE 企业内部版', page: 'course_fde_internal_deep.html', js: 'course_fde_internal_deep.v255.js', expectUnits: 64 },
  newbie_deep: { label: 'AI 通识（新人与应届生）', page: 'course_newbie_deep.html', js: 'course_newbie_deep.v194.js', expectUnits: 64 },
  retail_pm: { label: '零售 AI 产品经理', page: 'course_retail_pm_deep.html', js: 'course_retail_pm_deep.v193.js', expectUnits: 64 },
  auto_ai_pm: { label: '汽车 AI 产品经理', page: 'course_auto_ai_pm_deep.html', js: 'course_auto_ai_pm_deep.v195.js', expectUnits: 64 },
  fde_deep: { label: 'FDE 前线部署', page: 'course_fde_deep.html', js: 'course_fde_deep.v28.js', expectUnits: 65 },
  dev_deep: { label: 'AI Coding（研发）', page: 'course_dev_deep.html', js: 'course_dev_deep.v9.js', expectUnits: 65 },
  mfg_pm: { label: '智能制造 AI 产品经理', page: 'course_mfg_pm_deep.html', js: 'course_mfg_pm_deep.v1.js', expectUnits: 64 },
  internet_pm: { label: '互联网 AI 产品经理', page: 'course_internet_pm_deep.html', js: 'course_internet_pm_deep.v1.js', expectUnits: 64 }
};
const selected = arg('courses', Object.keys(COURSES).join(',')).split(',').map(s => s.trim()).filter(s => COURSES[s]);
if (!selected.length) { console.error('没有匹配课程，可用：' + Object.keys(COURSES).join(',')); process.exit(2); }
fs.mkdirSync(SHOTS, { recursive: true });

const report = { ts: new Date().toISOString(), base: BASE, courses: {} };
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const cleanErr = e => !/favicon|net::ERR|Failed to load resource|supabase|jsdelivr|gcore/i.test(String(e));

async function walkthrough(browser, key, cfg, fix) {
  const checks = [];
  const ck = (id, ok, info) => {
    checks.push({ id, ok: !!ok, info: info === undefined ? '' : String(info).slice(0, 400) });
    console.log((ok ? '  PASS ' : '  FAIL ') + key + ' · ' + id + (info !== undefined ? ' :: ' + String(info).slice(0, 260) : ''));
  };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  if (fix) await ctx.addInitScript(seedAuth, fix);
  const p = await ctx.newPage();
  p.setDefaultTimeout(120000);
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  try {
    await p.goto(BASE + '/' + cfg.page, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await p.waitForFunction(() => typeof COURSE !== 'undefined' && typeof QUIZ !== 'undefined' && typeof openUnit === 'function', null, { timeout: 60000 });

    // 1 页面与版本
    const meta = await p.evaluate(() => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      const units = COURSE.modules.flatMap(m => m.units);
      const bank = (typeof QUIZ_BANK !== 'undefined') ? QUIZ_BANK : {};
      const first = t => { const u = units.find(x => x.step === t && !/^M0*U1$/.test(x.id)); return u ? u.id : ''; };
      return {
        units: units.length, quizeN: Object.keys(QUIZ).length,
        bankKeys: Object.keys(bank).length, bankQ: Object.values(bank).reduce((a, x) => a + x.length, 0),
        understand: first('understand'),
        demo: (units.find(x => x.step === 'demo' && x.id !== 'M0U1') || units.find(x => x.step === 'todo' && x.id !== 'M0U1') || {}).id || '',
        hasDemoStep: units.some(x => x.step === 'demo'),
        todo: (units.find(x => x.step === 'todo' && x.id !== 'M0U1') || {}).id || '',
        spar: first('spar'), mod: COURSE.modules[0].id,
        js: Array.from(document.scripts).map(s => s.src.split('/').pop()).filter(s => /course_.*\.js$/.test(s)),
        authVer: (window.AX_COURSE_AUTH || {}).version || '', authMode: (window.AX_COURSE_AUTH || {}).mode || ''
      };
    });
    ck('页面加载指定版本脚本', meta.js.some(s => s === cfg.js) || meta.authVer === cfg.js, JSON.stringify({ js: meta.js, authVer: meta.authVer, authMode: meta.authMode }));
    ck('课程单元数正常', meta.units === cfg.expectUnits, meta.units);
    ck('模块测验 8 个模块齐备', meta.quizeN === 8, meta.quizeN);

    // 2 单元理解题：有题库走完整提交，无题库走通用自检（金融当前为空）
    const uid = meta.understand;
    const unitQ = await p.evaluate(u => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      openUnit(u); setWatched(u);
      const bank = (typeof QUIZ_BANK !== 'undefined' && QUIZ_BANK[u]) || [];
      return {
        bankLen: bank.length,
        opCount: document.querySelectorAll('#act-area #qzb0 .op').length,
        fallbackOp: document.querySelectorAll('#act-area #uop0').length,
        areaLen: (document.getElementById('act-area') || {}).innerHTML.length || 0,
        degraded: /加载异常/.test((document.getElementById('act-area') || {}).innerText || '')
      };
    }, uid);
    if (unitQ.bankLen > 0) {
      const answered = await p.evaluate(u => {
        const bank = QUIZ_BANK[u];
        for (let i = 0; i < bank.length; i++) pickBankQ(u, i, bank[i].a);
        submitBank(u);
        return {
          done: !!(actsOf(u).qzDone),
          rightTip: (document.getElementById('qzb-tip0') || {}).innerText || '',
          progress: (document.getElementById('qzb-progress') || {}).innerText || ''
        };
      }, uid);
      ck('单元理解题可答可交且给出解析', answered.done && /答对/.test(answered.rightTip), JSON.stringify(answered));
    } else {
      const fallback = await p.evaluate(u => {
        const op = document.getElementById('uop1'); if (op) op.click();
        return { quiz: (actsOf(u).quiz || 0), tip: (document.getElementById('u-tip') || {}).innerText || '' };
      }, uid);
      ck('单元理解题题库为空（学员端只剩通用自检）', false, 'QUIZ_BANK 题量=0；fallback=' + JSON.stringify(fallback));
    }
    ck('做任务区正常渲染（非空/非降级卡）', unitQ.areaLen > 500 && !unitQ.degraded, JSON.stringify(unitQ));

    // 3 模块测验：真实点击全部题目，验得分与通关标记
    const modQ = await p.evaluate(mid => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      openQuiz(mid);
      const qs = QUIZ[mid];
      const firstQ = (document.getElementById('quiz-box') || {}).innerText || '';
      for (let i = 0; i < qs.length; i++) {
        const op = document.getElementById('op' + qs[i].a); if (op) op.click();
        const btn = document.querySelector('#quiz-box .acts .btn'); if (btn) btn.click();
      }
      const out = (document.getElementById('quiz-box') || {}).innerText || '';
      return { n: qs.length, firstQ: firstQ.slice(0, 120), out: out.slice(0, 200), passed: !!(prog.quizzes[mid]) };
    }, meta.mod);
    ck('模块测验能出题并能交卷得分', modQ.n >= 2 && /得分/.test(modQ.out) && modQ.passed, JSON.stringify(modQ).slice(0, 300));

    // 4 演示真调模型（当前旧引擎：看是否静默骨架 / ran 提前记分）；无 demo 步骤的课（dev_deep）按 todo 单元等价验收
    const llmState = await p.evaluate(async () => ({ before: LLM.state, after: await llmProbe(true) }));
    ck('模型服务探测为已连接', llmState.after === 'proxy', JSON.stringify(llmState));
    let demo;
    if (meta.hasDemoStep) {
      demo = await p.evaluate(async uid => {
        const g = document.getElementById('ax-gate'); if (g) g.remove();
        openUnit(uid); setWatched(uid);
        if (CHECK && CHECK.idx === 0) { CHECK.idx = 1; renderCheckpoint(); }
        await new Promise(r => setTimeout(r, 300));
        if (typeof runWb !== 'function') return { err: 'runWb 不存在' };
        try { await runWb(uid); } catch (e) { return { err: String(e).slice(0, 160) }; }
        const out = (document.getElementById('wb-out') || {}).innerText || '';
        const ta = document.getElementById('p-text');
        const prompt = ta ? ta.value : '';
        const fu = findUnit(uid).u;
        const hasSheet = !!(fu.demo && fu.demo.sheet && fu.demo.sheet.mats && fu.demo.sheet.mats.length);
        return {
          len: out.length, ran: (actsOf(uid).ran === 1),
          skeleton: /方法骨架|本地规则引擎/.test(out),
          fail: /模型调用失败|空回复/.test(out),
          emptyMat: /正文是空的|内容为空|只有编号|素材(正文|内容)?是空的|素材为空|素材内容缺失|缺少素材/.test(out),
          hasSheet: hasSheet, promptLen: prompt.length, promptRaw: /素材原文【/.test(prompt),
          head: out.replace(/\s+/g, ' ').slice(0, 120)
        };
      }, meta.demo);
      ck('演示「跑一遍」拿到模型正文（非骨架/非失败/非空素材提示）', demo.len > 80 && !demo.skeleton && !demo.fail && !demo.emptyMat, JSON.stringify(demo).slice(0, 300));
      if (demo.hasSheet) ck('演示提示词未填格时附素材原文（防只剩编号）', demo.promptRaw && demo.promptLen > 120, JSON.stringify({ promptLen: demo.promptLen, promptRaw: demo.promptRaw }).slice(0, 200));
    } else {
      demo = await p.evaluate(uid => {
        const g = document.getElementById('ax-gate'); if (g) g.remove();
        openUnit(uid); setWatched(uid);
        if (CHECK && CHECK.idx === 0) { CHECK.idx = 1; renderCheckpoint(); }
        const ta = document.getElementById('work-text');
        if (!ta) return { err: 'todo 单元缺少 work-text 输入区' };
        ta.value = '1. 场景：客服工单分类接口，日均 2 万条，人工分单耗时 40 分钟/批。\n2. 方案：按 rubric 的三条验收口径逐条实现，先用 200 条标注样本做回归，准确率不足 90% 则回退人工复核。\n3. 依据：以工单系统导出字段和抽检记录为准，结果写进测试报告并注明样本量。\n4. 责任边界：模型只给分类建议，最终改派与人审由值班主管签字，指标异常时按回滚开关切回旧流程。';
        ta.dispatchEvent(new Event('input'));
        if (typeof gradeWork === 'function') gradeWork(uid);
        const out = (document.getElementById('work-out') || {}).innerText || '';
        return { len: out.length, scored: /得分\s*\d+/.test(out), todoUnit: uid, head: out.replace(/\s+/g, ' ').slice(0, 140) };
      }, meta.todo);
      ck('做任务单元可提交并自动评分（本课无演示步骤，按 todo 等价验收）', demo.scored && demo.len > 30, JSON.stringify(demo).slice(0, 300));
    }
    ck('演示正文不含空素材提示（全局 emptyMat 反断言）', !(demo && demo.emptyMat), demo && demo.emptyMat ? JSON.stringify(demo).slice(0, 220) : '');
    await p.screenshot({ path: path.join(SHOTS, key + '_demo.png') });

    // 5 陪练：真发一条无依据、无边界的应答
    const spar = await p.evaluate(uid => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      openUnit(uid); setWatched(uid);
      if (CHECK && CHECK.idx === 0) { CHECK.idx = 1; renderCheckpoint(); }
      const u = findUnit(uid).u;
      return { role: sparOf(u).role, input: !!document.getElementById('spar-text'), uid };
    }, meta.spar);
    if (spar.input) {
      await p.evaluate(() => { document.getElementById('spar-text').value = '我觉得可以，应该没问题，先按这个推进，后续再校准。'; });
      await p.evaluate(() => {
        const btn = Array.from(document.querySelectorAll('#act-area button')).find(x => /^发送$/.test((x.textContent || '').trim()));
        if (btn) btn.click();
      });
      await p.waitForFunction(() => /第\s*1\s*轮/.test((document.getElementById('spar-out') || {}).innerText || ''), null, { timeout: 90000 }).catch(() => {});
    }
    const spar1 = await p.evaluate(uid => {
      const a = actsOf(uid), r = computeUnit(uid);
      return { rounds: a.rounds || 0, best: a.best || 0, boundary: !!a.boundary, ok: r.ok, need: r.need };
    }, meta.spar);
    ck('陪练单元可打开且角色有效', !!spar.role && spar.role.length >= 2 && spar.input, JSON.stringify(spar));
    ck('无依据应答不计为有效轮次且不能通关', spar1.rounds === 1 && spar1.best === 0 && spar1.boundary === false && spar1.ok === false, JSON.stringify(spar1));

    // 6 陪练判定阈值（不依赖模型，直接复核 computeUnit 口径）
    const gate = await p.evaluate(uid => {
      const probe = (rounds, best, boundary) => {
        setAct(uid, 'rounds', rounds); setAct(uid, 'best', best); setAct(uid, 'boundary', boundary ? 1 : 0);
        const r = computeUnit(uid);
        return { ok: r.ok, score: r.score, blocked: (r.blockers || []).join('；') };
      };
      return { noEvidence: probe(3, 0, 0), noBoundary: probe(3, 2, 0), proper: probe(3, 2, 1) };
    }, meta.spar);
    ck('陪练「≥2 轮有据」为硬门槛', gate.noEvidence.ok === false, JSON.stringify(gate.noEvidence));
    ck('陪练「划责任边界」为硬门槛', gate.noBoundary.ok === false, JSON.stringify(gate.noBoundary));
    ck('合格陪练应答可通关', gate.proper.ok === true, JSON.stringify(gate.proper));

    // 7 结算页：回看入口 + 再练二次确认
    const settle = await p.evaluate(uid => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      openUnit(uid); CHECK.idx = CHECK.steps.length - 1; renderCheckpoint();
      const cp = document.getElementById('cp') || {};
      let confirmed = null;
      const old = window.confirm;
      window.confirm = function (msg) { confirmed = msg; return false; };
      const links = Array.from(cp.querySelectorAll ? cp.querySelectorAll('.lnk') : []);
      const replay = links.find(x => /再练一遍/.test(x.textContent || ''));
      if (replay) replay.click();
      window.confirm = old;
      const st = (prog.units[uid] || {});
      return {
        hasReview: /回看视频|讲义/.test(cp.innerText || ''),
        hasReplay: !!replay, confirm: confirmed,
        progressKept: !!(st.acts && Object.keys(st.acts).length)
      };
    }, meta.spar);
    ck('结算页有「回看视频/讲义」入口', settle.hasReview, JSON.stringify(settle));
    ck('「再练一遍」有二次确认且取消后不清空进度', settle.hasReplay && !!settle.confirm && settle.progressKept, JSON.stringify(settle));
    await p.screenshot({ path: path.join(SHOTS, key + '_settle.png') });
    await ctx.close();

    // 8 390px 移动端快检
    const m = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
    if (fix) await m.addInitScript(seedAuth, fix);
    const mp = await m.newPage();
    mp.setDefaultTimeout(90000);
    const merr = [];
    mp.on('pageerror', e => merr.push(e.message));
    await mp.goto(BASE + '/' + cfg.page, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await mp.waitForFunction(() => typeof openUnit === 'function', null, { timeout: 60000 });
    const mob = await mp.evaluate(uid => {
      const g = document.getElementById('ax-gate'); if (g) g.remove();
      openUnit(uid);
      const cp = document.getElementById('cp') || {};
      const rect = cp.getBoundingClientRect ? cp.getBoundingClientRect() : { width: 0 };
      return { sw: document.documentElement.scrollWidth, iw: window.innerWidth, cpw: Math.round(rect.width), body: (document.body.innerText || '').slice(0, 120) };
    }, meta.demo);
    ck('390px 无横向溢出', mob.sw <= mob.iw + 2, JSON.stringify(mob));
    ck('390px 主内容区有正常宽度', mob.cpw > 250, JSON.stringify(mob));
    await mp.screenshot({ path: path.join(SHOTS, key + '_390.png') });
    await m.close();

    const realErrs = errs.filter(cleanErr).concat(merr.filter(cleanErr));
    ck('桌面 + 移动端零 JS 报错', realErrs.length === 0, realErrs.slice(0, 3).join(' | '));
  } catch (e) {
    ck('走查执行异常', false, String(e && e.stack || e).slice(0, 400));
  } finally {
    report.courses[key] = { label: cfg.label, checks, pass: checks.filter(c => c.ok).length, total: checks.length };
    await ctx.close().catch(() => {});
  }
}

(async () => {
  const authFix = ONLINE ? await provision() : null;
  const browser = await chromium.launch({ headless: true, executablePath: CHROME });
  try {
    for (const key of selected) {
      console.log('\n===== ' + key + ' · ' + COURSES[key].label + ' =====');
      await walkthrough(browser, key, COURSES[key], authFix);
    }
  } finally {
    await browser.close();
    if (authFix) await authFix.cleanup();
    fs.writeFileSync(path.join(OUT, 'walkthrough_report.json'), JSON.stringify(report, null, 2));
  }
  let pass = 0, total = 0;
  for (const key of selected) {
    const r = report.courses[key];
    if (!r) continue;
    pass += r.pass; total += r.total;
    console.log(key + ': ' + r.pass + '/' + r.total + ' 通过；失败 ' + r.checks.filter(c => !c.ok).map(c => c.id).join(', '));
  }
  console.log('\n结果 ' + pass + '/' + total + ' 通过；明细 ' + path.join(OUT, 'walkthrough_report.json'));
  process.exit(pass === total ? 0 : 1);
})().catch(e => { console.error('FATAL', e.message); process.exit(2); });
