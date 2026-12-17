#!/usr/bin/env node
/* AIDAX 课程内容质量通用检查（v1，2026-12-15）
   沉淀自 AI 人资实战 v253 走查修复；供 9 门深版课批量复用。

   用法：
     node tools/course_content_lint.cjs                # 检查全部课程
     node tools/course_content_lint.cjs --course hr_deep
     node tools/course_content_lint.cjs --course hr_deep,mkt_deep --json out.json
     node tools/course_content_lint.cjs --strict       # 有 P0 失败时退出码 1（CI/上线门禁）

   说明：脚本直接解析各课程页面引用的课程脚本（自动读 HTML 中的 <script src>），
   不依赖浏览器，可在本机或 CI 秒级跑完。配套标准见《AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md》。
*/
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

/* 课程清单：page 为入口页，js 为回退值；实际以页面引用为准 */
const COURSES = [
  { key: 'hr_deep', page: 'course_hr_deep.html', name: 'AI 人资实战' },
  { key: 'mkt_deep', page: 'course_mkt_deep.html', name: 'AI 营销实战' },
  { key: 'fde_internal', page: 'course_fde_internal_deep.html', name: 'FDE 企业内部版' },
  { key: 'fde_deep', page: 'course_fde_deep.html', name: 'FDE 前线部署' },
  { key: 'dev_deep', page: 'course_dev_deep.html', name: 'AI Coding（研发）' },
  { key: 'newbie_deep', page: 'course_newbie_deep.html', name: 'AI 通识（新人与应届生）' },
  { key: 'auto_ai_pm', page: 'course_auto_ai_pm_deep.html', name: '汽车 AI 产品经理' },
  { key: 'finance_pm', page: 'course_finance_pm_deep.html', name: '金融 AI 产品经理' },
  { key: 'retail_pm', page: 'course_retail_pm_deep.html', name: '零售 AI 产品经理' },
];

/* ---------- 工具 ---------- */
function jsOf(pageFile) {
  try {
    const html = fs.readFileSync(path.join(ROOT, pageFile), 'utf8');
    const m = /<script[^>]+src=["']\.?\/?(js\/course_(?!gate)[^"']+\.js)[^"']*["']/.exec(html);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

/* 从源码中切出 `const NAME = <对象/数组>` 并 JSON.parse；字符串常量（TEACHER_PHOTO 等）原样返回 */
function cutConst(src, name) {
  const m = new RegExp('const\\s+' + name + '\\s*=').exec(src);
  if (!m) return null;
  let j = m.index + m[0].length;
  while (/\s/.test(src[j])) j++;
  const open = src[j], close = open === '{' ? '}' : open === '[' ? ']' : null;
  if (!close) {
    let k = j + 1;
    for (; k < src.length; k++) { if (src[k] === '\\') { k++; continue; } if (src[k] === open) break; }
    try { return JSON.parse(src.slice(j, k + 1)); } catch (e) { return null; }
  }
  let d = 0, st = false, es = false;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (st) { if (es) es = false; else if (c === '\\') es = true; else if (c === '"') st = false; continue; }
    if (c === '"') st = true;
    else if (c === open) d++;
    else if (c === close) { d--; if (!d) { try { return JSON.parse(src.slice(j, k + 1)); } catch (e) { return { __parseError: String(e.message).slice(0, 120) }; } } }
  }
  return null;
}

const optKey = (s) => String(s == null ? '' : s).replace(/^\s*[A-Ea-e][.、．]\s*/, '').replace(/\s+/g, '');
const pct = (n, d) => (d ? Math.round((n / d) * 1000) / 10 : 0);
const ansOf = (q) => (typeof q.a === 'number' ? q.a : (typeof q.b === 'number' ? q.b - 1 : -1));

/* 收集题库：支持 {M0U1:[...]} 与嵌套结构，凡「对象含 q + opts + a/b」都算一道题 */
function collectQuestions(bank) {
  const out = [];
  if (!bank || typeof bank !== 'object') return out;
  (function walk(o, pathStr, depth) {
    if (!o || typeof o !== 'object' || depth > 6) return;
    if (Array.isArray(o)) { o.forEach((v, i) => walk(v, pathStr + '[' + i + ']', depth + 1)); return; }
    if (typeof o.q === 'string' && Array.isArray(o.opts)) { out.push({ path: pathStr, ...o }); return; }
    Object.keys(o).forEach(k => walk(o[k], pathStr ? pathStr + '.' + k : k, depth + 1));
  })(bank, '', 0);
  return out;
}

function distOf(qs) {
  const d = [0, 0, 0, 0, 0];
  qs.forEach(q => { const a = ansOf(q); if (a >= 0 && a <= 4) d[a]++; });
  return d;
}

/* Word 文档/纲要类字段里的「三栏讲义」：{method, case, demo} */
const PPT_KEYS = ['method', 'case', 'demo'];

/* ---------- 单门课检查 ---------- */
function lintCourse(c) {
  const js = jsOf(c.page);
  const result = { key: c.key, name: c.name, page: c.page, js, checks: [], metrics: {} };
  const add = (id, level, title, ok, detail) => result.checks.push({ id, level, title, ok: !!ok, detail: detail === undefined ? '' : String(detail).slice(0, 300) });
  if (!js || !fs.existsSync(path.join(ROOT, js))) {
    add('C0', 'P0', '课程脚本存在', false, '未找到页面引用的脚本 ' + js);
    return result;
  }
  const src = fs.readFileSync(path.join(ROOT, js), 'utf8');
  const COURSE = cutConst(src, 'COURSE');
  const QUIZ = cutConst(src, 'QUIZ');
  const QUIZ_BANK = cutConst(src, 'QUIZ_BANK');
  if (!COURSE) { add('C0', 'P0', 'COURSE 数据可解析', false, 'const COURSE 解析失败'); return result; }
  if (QUIZ_BANK && QUIZ_BANK.__parseError) add('C0', 'P0', 'QUIZ_BANK 数据可解析', false, QUIZ_BANK.__parseError);

  /* 展开单元 */
  const units = [];
  (COURSE.modules || []).forEach(m => (m.units || []).forEach(u => units.push(Object.assign({ _mid: m.id }, u))));
  const byStep = {};
  units.forEach(u => { const s = u.step || u.kind || 'unknown'; byStep[s] = (byStep[s] || 0) + 1; });
  result.metrics = {
    modules: (COURSE.modules || []).length, units: units.length, steps: byStep,
    unitQuizTotal: 0, moduleQuizTotal: 0,
  };

  /* C1 结构完整性 */
  {
    const okMod = (COURSE.modules || []).length >= 8;
    const okUnits = units.length >= 64;
    add('C1', 'P0', '课程结构 ≥8 模块 / ≥64 单元', okMod && okUnits, JSON.stringify(result.metrics.steps));
  }

  /* C2 单元题库（理解题）答案位置均衡 */
  const bankQ = collectQuestions(QUIZ_BANK);
  result.metrics.unitQuizTotal = bankQ.length;
  if (!bankQ.length) {
    add('C2', 'P1', '单元理解题题库非空且答案均衡', false, 'QUIZ_BANK 为空：学员端单元理解题无题可出');
  } else {
    const d = distOf(bankQ);
    const used = d.slice(0, 4).filter(x => x > 0).length;
    const maxShare = Math.max(...d.slice(0, 4)) / bankQ.length;
    result.metrics.unitQuizDist = d.slice(0, 4);
    add('C2', 'P0', '单元理解题答案位置均衡（四位置均出现且最高占比 ≤40%）', used >= 4 && maxShare <= 0.40, `n=${bankQ.length} dist=${JSON.stringify(d.slice(0, 4))} max=${pct(Math.max(...d.slice(0, 4)), bankQ.length)}%`);
  }

  /* C3 模块测验答案均衡 + 蒙题通关率 */
  const moduleQs = [];
  if (QUIZ && typeof QUIZ === 'object') {
    Object.keys(QUIZ).forEach(k => collectQuestions(QUIZ[k]).forEach(q => moduleQs.push(Object.assign({ _m: k }, q))));
  }
  result.metrics.moduleQuizTotal = moduleQs.length;
  {
    const d = distOf(moduleQs);
    const used = d.slice(0, 4).filter(x => x > 0).length;
    const maxShare = moduleQs.length ? Math.max(...d.slice(0, 4)) / moduleQs.length : 1;
    result.metrics.moduleQuizDist = d.slice(0, 4);
    add('C3', 'P0', '模块测验答案位置均衡（四位置均出现且最高占比 ≤40%）', moduleQs.length > 0 && used >= 4 && maxShare <= 0.40, `n=${moduleQs.length} dist=${JSON.stringify(d.slice(0, 4))} max=${pct(Math.max(...d.slice(0, 4)), moduleQs.length)}%`);
    /* 全选同一字母（A/B/C/D）能通过的模块数 */
    const mods = {};
    moduleQs.forEach(q => { if (!mods[q._m]) mods[q._m] = []; mods[q._m].push(q); });
    let worst = 0, worstLetter = '';
    ['A', 'B', 'C', 'D'].forEach((L, li) => {
      let pass = 0;
      Object.keys(mods).forEach(mk => {
        const arr = mods[mk];
        const hit = arr.filter(q => ansOf(q) === li).length;
        if (arr.length && hit / arr.length >= 0.6) pass++;
      });
      if (pass > worst) { worst = pass; worstLetter = L; }
    });
    result.metrics.allSameLetterPass = worst;
    add('C4', 'P0', '全选同一字母能通过的模块测验 = 0', worst === 0, `最多「全选 ${worstLetter}」通过 ${worst} 个模块`);
  }

  /* C5 解析清洗：空解析 / 尾部 --- */
  {
    const all = bankQ.concat(moduleQs);
    const noWhy = all.filter(q => !(q.why || q.tip || '').trim()).length;
    const tailDash = all.filter(q => /---\s*$/.test(q.why || '')).length;
    const midDash = all.filter(q => (q.why || '').includes('---') && !/---\s*$/.test(q.why || '')).length;
    result.metrics.noWhy = noWhy; result.metrics.tailDash = tailDash; result.metrics.midDash = midDash;
    add('C5', 'P1', '每题有解析且无模板残留「---」', noWhy === 0 && tailDash === 0, `空解析 ${noWhy} / 尾部 --- ${tailDash} / 中段 --- ${midDash}`);
  }

  /* C6 题干/选项质量：重复题、重复选项、可疑凑字尾巴、超长选项 */
  {
    const all = bankQ.concat(moduleQs);
    const stems = new Map();
    let dupStem = 0, dupOpt = 0, dirtyTail = 0, longOpt = 0;
    all.forEach(q => {
      const k = String(q.q || '').replace(/\s+/g, '');
      if (k) { if (stems.has(k)) dupStem++; stems.set(k, 1); }
      const opts = q.opts || [];
      const keys = opts.map(optKey);
      if (new Set(keys).size !== keys.length) dupOpt++;
      opts.forEach(o => {
        if (/，(先按这个推进|后续再校准|先这么做|再优化|后续再看)$/.test(o)) dirtyTail++;
        if (String(o).length > 42) longOpt++;
      });
    });
    result.metrics.dupStem = dupStem; result.metrics.dupOpt = dupOpt; result.metrics.dirtyTail = dirtyTail; result.metrics.longOpt = longOpt;
    add('C6', 'P2', '题库无重复题干/重复选项/凑字尾巴/超长选项', dupStem === 0 && dupOpt === 0 && dirtyTail === 0 && longOpt <= 2,
      `重复题干 ${dupStem} / 同题重复选项 ${dupOpt} / 凑字尾巴 ${dirtyTail} / 超长选项 ${longOpt}`);
  }

  /* C7 讲义三栏：{method, case, demo} 每栏非空且不是交付物名/截断 */
  {
    const bad = [];
    units.forEach(u => {
      const p = u.ppt;
      if (!p || typeof p !== 'object' || Array.isArray(p)) { bad.push((u.id || '?') + ':无三栏对象'); return; }
      PPT_KEYS.forEach(k => {
        const v = String(p[k] || '').trim();
        if (v.length < 6) bad.push((u.id || '?') + ':' + k + ' 过短');
        else if (/…\s*$/.test(v) || /\.\.\.\s*$/.test(v)) bad.push((u.id || '?') + ':' + k + ' 截断');
        if (u.deliverable && u.deliverable.name && v === String(u.deliverable.name).trim()) bad.push((u.id || '?') + ':' + k + ' 等于交付物名');
        if (/^={1,}\s*交付物/.test(v)) bad.push((u.id || '?') + ':' + k + ' 是占位符');
      });
    });
    add('C7', 'P1', '64 单元讲义均为完整三栏（method/case/demo）', bad.length === 0, bad.length ? bad.slice(0, 6).join('; ') + (bad.length > 6 ? ` …共${bad.length}处` : '') : 'OK');
  }

  /* C8 做单元（step=todo）模板：不得为通用四行空骨架 */
  {
    const todos = units.filter(u => u.step === 'todo');
    const generic = [];
    todos.forEach(u => {
      const t = String(u.template || '');
      const lines = t.split(/\n/).map(s => s.trim()).filter(Boolean);
      const blankLines = lines.filter(s => /^(?:\d+\s*[｜|.\u3001、]\s*)?_{2,}$/.test(s)).length;
      const blankHeavy = blankLines >= 3 && lines.filter(s => /[\u4e00-\u9fa5A-Za-z0-9]/.test(s.replace(/_{2,}/g, ''))).length <= 2;
      if (!t.trim() || blankHeavy) generic.push(u.id || '?');
    });
    result.metrics.todoN = todos.length; result.metrics.genericTemplate = generic.length;
    add('C8', 'P1', '做单元模板为专属字段（非通用空行骨架）', todos.length > 0 && generic.length === 0, `通用骨架 ${generic.length}/${todos.length}` + (generic.length ? ' :: ' + generic.slice(0, 8).join(',') : ''));
  }

  /* C9 rubric：做单元评分标准 ≥2 条、每条有信息量、不重复 */
  {
    const todos = units.filter(u => u.step === 'todo');
    const bad = [];
    todos.forEach(u => {
      const r = Array.isArray(u.rubric) ? u.rubric : (u.deliverable && Array.isArray(u.deliverable.rubric) ? u.deliverable.rubric : []);
      const uniq = [...new Set(r.map(x => String(x).trim()).filter(Boolean))];
      if (uniq.length < 2) bad.push((u.id || '?') + ':不足2条');
      else if (uniq.some(x => x.length < 2)) bad.push((u.id || '?') + ':项过短');
      else if (r.length !== uniq.length) bad.push((u.id || '?') + ':有重复项');
      else if (uniq.join('').length < 12) bad.push((u.id || '?') + ':总信息量不足');
    });
    add('C9', 'P1', '做单元 rubric ≥2 条、无重复、每条有实际内容', bad.length === 0, bad.length ? bad.slice(0, 8).join('; ') : `共 ${todos.length} 个做单元`);
  }

  /* C10 陪练（step=spar）：显式 spar 设定（角色/人设/≥3 必问点） */
  {
    const spars = units.filter(u => u.step === 'spar');
    const bad = spars.filter(u => !(u.spar && u.spar.role && u.spar.persona && Array.isArray(u.spar.mustAsk) && u.spar.mustAsk.length >= 3)).map(u => u.id || '?');
    result.metrics.sparN = spars.length; result.metrics.sparBad = bad.length;
    add('C10', 'P1', '陪练单元均有显式 spar 角色设定（role/persona/≥3 mustAsk）', spars.length > 0 && bad.length === 0, `显式 ${spars.length - bad.length}/${spars.length}` + (bad.length ? ' 缺:' + bad.slice(0, 8).join(',') : ''));
  }

  /* C11 交付物/验收字段齐全 */
  {
    const todos = units.filter(u => u.step === 'todo');
    const bad = todos.filter(u => !(u.deliverable && u.deliverable.name && u.deliverable.acceptance && u.task)).map(u => u.id || '?');
    add('C11', 'P1', '做单元交付物名/验收/任务描述齐全', todos.length > 0 && bad.length === 0, bad.length ? '缺:' + bad.slice(0, 8).join(',') : 'OK');
  }

  return result;
}

/* ---------- 主流程 ---------- */
const args = process.argv.slice(2);
let only = null, jsonOut = '', strict = false;
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--course') only = String(args[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
  else if (args[i] === '--json') jsonOut = args[++i] || '';
  else if (args[i] === '--strict') strict = true;
}
const list = COURSES.filter(c => !only || only.includes(c.key));
if (!list.length) { console.error('未知课程 key：' + (only || []).join(',')); process.exit(2); }
const reports = list.map(lintCourse);

let totalP0 = 0, totalFail = 0, totalChecks = 0;
for (const r of reports) {
  console.log('\n════════════════════════════════════════════════════');
  console.log(`${r.name}（${r.key}）· ${r.js}`);
  const p0f = r.checks.filter(c => !c.ok && c.level === 'P0').length;
  const fails = r.checks.filter(c => !c.ok).length;
  totalP0 += p0f; totalFail += fails; totalChecks += r.checks.length;
  for (const c of r.checks) {
    console.log(`${c.ok ? '  ✅' : '  ❌'} [${c.id}·${c.level}] ${c.title}` + (c.detail ? `\n        ↳ ${c.detail}` : ''));
  }
  console.log(`  ── 小计：${r.checks.length - fails}/${r.checks.length} 通过，P0 失败 ${p0f}`);
  if (r.metrics && r.metrics.unitQuizDist) console.log('  ── 指标：' + JSON.stringify(r.metrics));
}
console.log('\n════════════════════════════════════════════════════');
console.log(`总计：${reports.length} 门课，${totalChecks - totalFail}/${totalChecks} 检查通过，P0 失败 ${totalP0} 项`);

if (jsonOut) {
  const out = path.isAbsolute(jsonOut) ? jsonOut : path.join(ROOT, jsonOut);
  fs.writeFileSync(out, JSON.stringify({ ts: new Date().toISOString(), totalP0, totalFail, reports }, null, 2));
  console.log('报告已写入：' + out);
}
process.exit(strict && totalP0 > 0 ? 1 : 0);
