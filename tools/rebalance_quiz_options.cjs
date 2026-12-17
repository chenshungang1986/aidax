#!/usr/bin/env node
/* rebalance_quiz_options.cjs —— 把课程脚本里的 QUIZ_BANK / QUIZ 正确项位置均衡打散
   背景：人资 v2 的 192 道理解题 161 道（84%）正确项在 B、32 道模块测验 28 道在 B
   （M2/M4/M5/M6/M7 四题全 B）——「全选 B」即可通过 7/8 模块测验、37/64 单元满分。
   做法：
     1. 解析 `const QUIZ = {...}` 与 `const QUIZ_BANK = {...}`（支持外置 JS 课程脚本）；
     2. 以固定种子为全部题目分配均衡的目标正确位（A/B/C/D 各约 1/4）；
     3. 正确项搬到目标位，其余选项保持原相对顺序补空位；只改 opts 顺序与 a，不改内容；
     4. 序列化回原位置，其余字节不动。
   用法：node tools/rebalance_quiz_options.cjs <course.js> [--write] [--seed=20261215]
   （课程页内联 HTML 仍可用 tools/shuffle_module_quiz.py）
*/
const fs = require('fs');
const args = process.argv.slice(2);
const file = args.find(a => !a.startsWith('--'));
const WRITE = args.includes('--write');
const seedArg = args.find(a => a.startsWith('--seed='));
const SEED = seedArg ? parseInt(seedArg.split('=')[1], 10) : 20261215;
if (!file) { console.error('用法：node tools/rebalance_quiz_options.cjs <course.js> [--write]'); process.exit(1); }
let s = fs.readFileSync(file, 'utf8');

function findJsonEnd(src, start) {
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < src.length; k++) {
    const ch = src[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return k + 1; }
  }
  throw new Error('JSON 括号未闭合');
}
function cutJsons(src, name) {
  const re = new RegExp('const\\s+' + name + '\\s*=\\s*');
  const m = re.exec(src);
  if (!m) return null;
  const start = m.index + m[0].length;
  if (src[start] !== '{') return null;
  const end = findJsonEnd(src, start);
  return { start, end, json: src.slice(start, end) };
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
function shuffle(arr, rnd) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function distOf(questions) {
  const d = [0, 0, 0, 0, 0];
  questions.forEach(q => { if (q && typeof q.a === 'number') d[q.a]++; });
  return d;
}
function rebalance(Q, rnd) {
  const refs = [];
  Object.keys(Q).forEach(k => {
    if (!Array.isArray(Q[k])) return;
    Q[k].forEach(q => { if (q && Array.isArray(q.opts) && q.opts.length >= 2 && typeof q.a === 'number') refs.push(q); });
  });
  const before = distOf(refs);
  // 均衡目标位：按 0,1,2,3 循环后整体洗牌
  const targets = refs.map((_, i) => i % 4);
  shuffle(targets, rnd);
  refs.forEach((q, idx) => {
    const n = q.opts.length;
    let t = targets[idx];
    while (t >= n) t = (t - 1 + n) % n; // 选项少于 4 个时折回
    const correctOpt = q.opts[q.a];
    const others = q.opts.filter((_, i) => i !== q.a);
    const out = new Array(n);
    out[t] = correctOpt;
    let p = 0;
    for (let i = 0; i < n; i++) { if (i !== t) out[i] = others[p++]; }
    q.opts = out;
    q.a = t;
  });
  const after = distOf(refs);
  return { n: refs.length, before, after };
}

const rnd = mulberry32(SEED);
let total = 0;
const cuts = [];
for (const name of ['QUIZ', 'QUIZ_BANK']) {
  const c = cutJsons(s, name);
  if (!c) { console.log('SKIP(未找到)', name); continue; }
  const obj = JSON.parse(c.json);
  const r = rebalance(obj, rnd);
  total += r.n;
  console.log('const ' + name, '题数', r.n, '前', JSON.stringify(r.before), '→ 后', JSON.stringify(r.after));
  cuts.push({ start: c.start, end: c.end, json: JSON.stringify(obj) });
}
if (!cuts.length) { console.error('❌ 未找到 const QUIZ / const QUIZ_BANK'); process.exit(1); }
cuts.sort((a, b) => b.start - a.start).forEach(c => { s = s.slice(0, c.start) + c.json + s.slice(c.end); });
if (WRITE) {
  fs.writeFileSync(file, s, 'utf8');
  console.log('WROTE', file, '总题数', total);
} else {
  console.log('dry-run：未写入（加 --write 生效）总题数', total);
}
