/* v244 · 「深度演示」单元空白卡死回归：
 * 未看视频直接点下一步 → 做任务页必须有内容 + 返回/继续按钮 + stepper，
 * 且能正常完成结算。覆盖 FDE 企业内部版与 FDE 实战两门课。
 */
const { chromium } = require('playwright');

const CASES = [
  { file: 'course_fde_internal_deep.html', uid: 'M0U3' },
  { file: 'course_fde_deep.html',          uid: 'M0U2' }
];
const BASE = process.env.AIDAX_BASE || 'http://127.0.0.1:8765';

(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });
  let pass = 0, fail = 0;
  const ck = (name, cond, detail) => {
    if (cond) { pass++; console.log('  PASS', name, detail || ''); }
    else { fail++; console.log('  FAIL', name, detail || ''); }
  };

  for (const c of CASES) {
    console.log('\n== ' + c.file + ' ==');
    const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });

    await page.goto(BASE + '/' + c.file, { waitUntil: 'domcontentloaded', timeout: 40000 });
    await page.waitForFunction(() => typeof openUnit === 'function', null, { timeout: 30000 });

    // 版本从页面自身引用的 <script src> 动态取，不写死版本号
    const scriptInfo = await page.evaluate(async () => {
      const html = await (await fetch(location.href, { cache: 'no-store' })).text();
      const m = html.match(/<script[^>]+src="([^"]*course_(?:fde|fde_internal)_deep\.v\d+\.js)"/);
      const loaded = Array.from(document.scripts).map(s => s.src)
        .find(s => /course_(fde|fde_internal)_deep\.v\d+\.js/.test(s)) || '';
      return { ref: m ? m[1].replace(/^\.\//, '') : '', loaded };
    });
    ck('加载页面引用的课程脚本', !!scriptInfo.ref && scriptInfo.loaded.endsWith(scriptInfo.ref),
      (scriptInfo.loaded.split('/').pop() || '') + ' vs ' + (scriptInfo.ref || '未找到'));

    // 复现用户路径：进演示单元 → 未看视频直接点「下一步」
    const r = await page.evaluate((uid) => {
      const gate = document.getElementById('ax-gate'); if (gate) gate.remove();
      openUnit(uid);
      setWatched(uid);  // 即「我看完了，下一步」
      const cp = document.getElementById('cp'), act = document.getElementById('act-area');
      const nav = document.getElementById('task-nav'), st = document.getElementById('stepper');
      const ta = document.getElementById('p-text');
      return {
        idx: CHECK && CHECK.idx,
        title: (cp.querySelector('.cp-title') || {}).textContent || '',
        actLen: (act.innerHTML || '').length,
        promptLen: ta ? ta.value.length : 0,
        hasRec: !!document.getElementById('demo-rec'),
        hasSubmit: !!document.getElementById('demo-submit'),
        navBtns: nav ? Array.from(nav.querySelectorAll('button')).map(b => b.textContent.trim()) : [],
        stepper: (st.innerText || '').replace(/\s+/g, ' ')
      };
    }, c.uid);

    ck('进入做任务步骤', r.idx === 1 && /做任务/.test(r.title), r.title + ' idx=' + r.idx);
    ck('任务卡片非空', r.actLen > 500, 'actLen=' + r.actLen);
    ck('提示词由字段兜底生成', r.promptLen > 80, 'promptLen=' + r.promptLen);
    ck('演示记录/提交按钮在位', r.hasRec && r.hasSubmit, r.hasRec + '/' + r.hasSubmit);
    ck('返回按钮在位', r.navBtns.some(x => /返回看视频/.test(x)), r.navBtns.join(' | '));
    ck('继续按钮在位', r.navBtns.some(x => /去结算/.test(x)), r.navBtns.join(' | '));
    ck('步骤条正常渲染', /看视频/.test(r.stepper) && /结算/.test(r.stepper), r.stepper.slice(0, 80));

    // 完整结算：填演示记录 → 勾选 → 跑一遍 → 提交
    const done = await page.evaluate((uid) => {
      const rec = [
        '1) 我用的提示词：按四层拆解抱怨口径',
        '2) 哪里可用：结构可复用，能用；不可用：编的频次不能采信',
        '3) 我做了哪些人工修正：把结论改成可测口径并补充负责人',
        '4) 下次复用句式：请按四层拆解这条抱怨，给出可测口径'
      ].join('\n');
      const ta = document.getElementById('demo-rec'); ta.value = rec; ta.dispatchEvent(new Event('input'));
      const ck = document.getElementById('demo-check'); ck.checked = true; ck.dispatchEvent(new Event('change'));
      setAct(uid, 'ran', 1);
      const before = computeUnit(uid);
      submitTask(uid, document.getElementById('demo-submit'));
      const st = prog.units[uid] || {};
      return { ok: before.ok, score: before.score, done: !!st.done, idx: CHECK && CHECK.idx };
    }, c.uid);
    ck('计分规则可用', done.ok && done.score > 0, 'score=' + done.score);
    ck('可正常结算到下一步', done.done && done.idx === 2, 'done=' + done.done + ' idx=' + done.idx);

    const real = errs.filter(e => !/supabase|net::ERR|Failed to load|favicon|jsdelivr/i.test(e));
    ck('无 JS 运行时报错', real.length === 0, real.slice(0, 2).join(' | '));
    await ctx.close();
  }

  console.log('\nRESULT', pass, '/', (pass + fail), fail ? 'FAILED' : 'ALL PASS');
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
