#!/usr/bin/env node
/* 深版课盘点 v2：抽出每门课的规模、教学法结构、交付物、配音、题库，输出表 + JSON。
   用法：node tools/audit_courses_inventory.cjs [--json]
*/
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');

const COURSES = [
  { key: 'hr_deep', page: 'course_hr_deep.html', js: 'course_hr_deep.v5.js', name: 'AI 人资实战' },
  { key: 'mkt_deep', page: 'course_mkt_deep.html', js: 'course_mkt_deep.v10.js', name: 'AI 营销实战' },
  { key: 'fde_internal', page: 'course_fde_internal_deep.html', js: 'course_fde_internal_deep.v255.js', name: 'FDE 企业内部版' },
  { key: 'fde_deep', page: 'course_fde_deep.html', js: 'course_fde_deep.v27.js', name: 'FDE 前线部署' },
  { key: 'dev_deep', page: 'course_dev_deep.html', js: 'course_dev_deep.v8.js', name: 'AI Coding（研发）' },
  { key: 'newbie_deep', page: 'course_newbie_deep.html', js: 'course_newbie_deep.v193.js', name: 'AI 通识（新人与应届生）' },
  { key: 'auto_ai_pm', page: 'course_auto_ai_pm_deep.html', js: 'course_auto_ai_pm_deep.v194.js', name: '汽车 AI 产品经理' },
  { key: 'finance_pm', page: 'course_finance_pm_deep.html', js: 'course_finance_pm_deep.v194.js', name: '金融 AI 产品经理' },
  { key: 'retail_pm', page: 'course_retail_pm_deep.html', js: 'course_retail_pm_deep.v192.js', name: '零售 AI 产品经理' },
];

function take(src, name) {
  const m = new RegExp('const\\s+' + name + '\\s*=').exec(src);
  if (!m) return null;
  let j = m.index + m[0].length;
  while (src[j] === ' ') j++;
  const open = src[j], close = open === '{' ? '}' : open === '[' ? ']' : null;
  if (!close) return null;
  let d = 0, st = false, es = false;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (st) { if (es) es = false; else if (c === '\\') es = true; else if (c === '"') st = false; continue; }
    if (c === '"') st = true;
    else if (c === open) d++;
    else if (c === close) { d--; if (!d) { try { return JSON.parse(src.slice(j, k + 1)); } catch (e) { return null; } } }
  }
  return null;
}

const rows = [];
for (const c of COURSES) {
  const p = path.join(ROOT, 'js', c.js);
  if (!fs.existsSync(p)) { rows.push({ ...c, error: '脚本不存在' }); continue; }
  const src = fs.readFileSync(p, 'utf8');
  const COURSE = take(src, 'COURSE') || {};
  const AUDIO = take(src, 'AUDIO') || {};
  const BANK = take(src, 'QUIZ_BANK') || {};
  const QUIZ = take(src, 'QUIZ') || {};
  const META = take(src, 'COURSE_META') || {};

  const mods = COURSE.modules || [];
  let units = 0, slides = 0, mins = 0, chars = 0, spars = 0, deliv = 0, withCase = 0, steps = {};
  const segsPerUnit = [];
  mods.forEach(m => (m.units || []).forEach(u => {
    units++;
    steps[u.step] = (steps[u.step] || 0) + 1;
    if (u.step === 'spar') spars++;
    if (u.deliverable && u.deliverable.name) deliv++;
    if (u.ppt && u.ppt.case && String(u.ppt.case).length >= 15) withCase++;
    const vs = u.vslides || [];
    slides += vs.length;
    vs.forEach(s => { chars += (s.n || '').length; });
    const mm = String(u.video && u.video.dur || '').match(/([0-9.]+)/);
    if (mm) mins += parseFloat(mm[1]);
    segsPerUnit.push(vs.length);
    segsPerUnit._ = 0;
  }));
  const segs = Object.values(AUDIO).reduce((a, b) => a + (Array.isArray(b) ? b.length : 0), 0);
  /* 音频目录：取 AUDIO 里出现最多的目录 */
  const dirs = {};
  Object.values(AUDIO).forEach(v => (Array.isArray(v) ? v : []).forEach(x => {
    const d = String(x).replace(/\/[^/]+$/, ''); dirs[d] = (dirs[d] || 0) + 1;
  }));
  const dirTop = Object.entries(dirs).sort((a, b) => b[1] - a[1])[0];
  const audioDir = dirTop ? dirTop[0] : '';
  const dirList = Object.keys(dirs);
  let disk = 0;
  dirList.forEach(d => {
    const fp = path.join(ROOT, d);
    if (fs.existsSync(fp)) disk += fs.readdirSync(fp).filter(f => /\.(m4a|mp3)$/.test(f)).length;
  });

  const bankKeys = Object.keys(BANK), bankQs = bankKeys.reduce((a, k) => a + (BANK[k] || []).length, 0);
  const quizKeys = Object.keys(QUIZ), quizQs = quizKeys.reduce((a, k) => a + (QUIZ[k] || []).length, 0);
  const unitIds = [];
  mods.forEach(m => (m.units || []).forEach(u => unitIds.push(u.id)));
  const noAudio = unitIds.filter(id => !AUDIO[id] || !AUDIO[id].length).length;

  rows.push({
    key: c.key, name: c.name, page: c.page, js: c.js,
    title: META.title || '', industry: META.industry || '', roleLabel: META.roleLabel || '',
    modules: mods.length, units, slides, mins: Math.round(mins),
    chars, avgChars: slides ? Math.round(chars / slides) : 0,
    steps, spars, deliv, delivRate: units ? Math.round(deliv / units * 100) : 0,
    withCase, caseRate: units ? Math.round(withCase / units * 100) : 0,
    audioDir, audioDirs: dirList.length, segs, disk, noAudio,
    bankUnits: bankKeys.length, bankQs, bankPerUnit: bankKeys.length ? +(bankQs / bankKeys.length).toFixed(2) : 0,
    quizMods: quizKeys.length, quizQs, credit: (src.match(/声音录制<\/b><span>([^<]*)<\/span>/) || [])[1] || '',
    teacher: (src.match(/const TEACHER_NAME='([^']*)'/) || [])[1] || '',
  });
}

if (process.argv.includes('--json')) {
  fs.writeFileSync(path.join(ROOT, 'tools/_inventory.json'), JSON.stringify(rows, null, 2));
  console.log(JSON.stringify(rows, null, 2));
} else {
  const p = (s, n) => String(s).padStart(n);
  console.log('课程'.padEnd(18) + p('模块', 4) + p('单元', 4) + p('分镜', 5) + p('课时h', 6) + p('旁白均字', 7) + p('交付物%', 7) + p('案例%', 6) + p('配音段', 6) + p('无配音', 6) + p('练习/单元', 8) + p('测验题', 6) + p('署名', 8));
  for (const r of rows) {
    if (r.error) { console.log(r.name, r.error); continue; }
    console.log(
      r.name.padEnd(16) + p(r.modules, 4) + p(r.units, 4) + p(r.slides, 5) + p((r.mins / 60).toFixed(1), 7) +
      p(r.avgChars, 9) + p(r.delivRate, 8) + p(r.caseRate, 8) + p(r.segs, 7) + p(r.noAudio, 7) +
      p(r.bankPerUnit, 9) + p(r.quizQs, 8) + '  ' + r.credit);
  }
  console.log('\n单元结构（understand/demo/todo/spar）：');
  for (const r of rows) if (!r.error) console.log(' ', r.name.padEnd(16), JSON.stringify(r.steps), '时长', r.mins + 'min');
}
