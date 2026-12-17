#!/usr/bin/env node
/*
 * 金融 AI 产品经理 · 单元理解题补齐（192 道）
 * 素材：每单元 ppt.method / video.script[0] / transfer
 * 题型：① 核心方法识别 ② 案例判断 ③ 迁移动作
 * 输出：新版本 js（v191 → v192），QUIZ_BANK = 64 单元 × 3 题
 * 用法：node tools/gen_finance_quiz_bank.cjs [--src <js>] [--dst <js>]
 */
const fs = require('fs');
const path = require('path');

const argv = process.argv.slice(2);
function arg(name, dflt) {
  const i = argv.indexOf('--' + name);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : dflt;
}
const ROOT = path.join(__dirname, '..');
const SRC = path.resolve(ROOT, arg('src', 'js/course_finance_pm_deep.v191.js'));
const DST = path.resolve(ROOT, arg('dst', 'js/course_finance_pm_deep.v192.js'));
const SEED = 20261215;

function findJsonEnd(src, start) {
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < src.length; k++) {
    const ch = src[k];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return k + 1; }
  }
  throw new Error('JSON 括号未闭合');
}
function cutJson(src, marker) {
  const i = src.indexOf(marker);
  if (i < 0) return null;
  const start = src.indexOf('{', i + marker.length - 1);
  const end = findJsonEnd(src, start);
  return { start, end, json: src.slice(start, end) };
}
function parseConst(src, name) {
  const c = cutJson(src, 'const ' + name + ' = ');
  if (!c) throw new Error('未找到 const ' + name);
  return { value: JSON.parse(c.json), cut: c };
}
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);

function clean(s) {
  return String(s == null ? '' : s).replace(/---/g, '').replace(/\s+/g, ' ').trim();
}
function short(s, max) {
  max = max || 42;
  s = clean(s);
  if (s.length <= max) return s;
  const cuts = [s.lastIndexOf('，', max), s.lastIndexOf('、', max), s.lastIndexOf('；', max),
    s.lastIndexOf('：', max), s.lastIndexOf('（', max), s.lastIndexOf(' ', max)];
  const p = Math.max.apply(null, cuts);
  return (p >= Math.ceil(max * 0.6) ? s.slice(0, Math.min(p, max - 1)) : s.slice(0, max - 1)) + '…';
}
function bigrams(s) {
  const t = clean(s).replace(/[，、；：。！？「」（）\s]/g, '');
  const out = [];
  for (let i = 0; i + 1 < t.length; i++) out.push(t.slice(i, i + 2));
  return out;
}
function overlap(a, b) {
  const bs = new Set(bigrams(b));
  let n = 0;
  bigrams(a).forEach(g => { if (bs.has(g)) n++; });
  return n;
}
function pickDistractors(correct, pool, n) {
  const used = new Set([correct]);
  return pool
    .map(x => ({ text: short(x.text, 42), mod: x.mod, score: overlap(correct, x.text) + (x.mod === pool[0].mod ? 2 : 0) + rnd() }))
    .filter(x => x.text && x.text !== correct && !used.has(x.text))
    .sort((a, b) => a.score - b.score)
    .filter(x => { if (used.has(x.text)) return false; used.add(x.text); return true; })
    .slice(0, n)
    .map(x => x.text);
}
function makeQuestion(q, why, correct, pool) {
  const right = short(correct, 42);
  const others = pickDistractors(right, pool, 3);
  if (others.length < 3) throw new Error('干扰项不足：' + q);
  return { q: q, opts: [right].concat(others), a: 0, why: short(why, 110) };
}

const src = fs.readFileSync(SRC, 'utf8');
const parsed = parseConst(src, 'COURSE');
const C = parsed.value;
const units = C.modules.flatMap(m => m.units.map(u => ({ u, mod: m.id })));
if (units.length !== 64) throw new Error('单元数不是 64，实际 ' + units.length);

const pools = {
  method: units.map(x => ({ text: x.u.ppt && x.u.ppt.method, mod: x.mod })),
  insight: units.map(x => ({ text: x.u.video && x.u.video.script && x.u.video.script[0], mod: x.mod })),
  transfer: units.map(x => ({ text: x.u.transfer, mod: x.mod }))
};

const BANK = {};
const stems = new Set();
units.forEach(({ u, mod }) => {
  const list = [];
  const method = clean(u.ppt && u.ppt.method);
  const insight = clean(u.video && u.video.script && u.video.script[0]) || clean(u.ppt && u.ppt.case);
  const transfer = clean(u.transfer);

  const q1 = '「' + u.title + '」这一单元给出的核心方法，最准确的是？';
  if (stems.has(q1)) throw new Error('题干重复：' + q1);
  stems.add(q1);
  list.push(makeQuestion(q1, '本单元核心框架是「' + method + '」；其他选项属于别的单元。', method, pools.method));

  const q2 = '本单元案例最想提醒金融 PM 的是？';
  if (stems.has(q2 + u.id)) throw new Error('题干重复：' + q2 + u.id);
  stems.add(q2 + u.id);
  list.push(makeQuestion(q2 + '（' + u.id + '）', '案例对应的判断是「' + insight + '」，不是工具或口号层面的泛泛而谈。', insight, pools.insight));

  const q3 = '按本单元的学习目标，下面哪一步最能直接迁移回工位？';
  if (stems.has(q3 + u.id)) throw new Error('题干重复：' + q3 + u.id);
  stems.add(q3 + u.id);
  list.push(makeQuestion(q3 + '（' + u.id + '）', '本单元迁移动作要求「' + transfer + '」，强调可核验的动作。', transfer, pools.transfer));

  BANK[u.id] = list;
});

const n = Object.keys(BANK).reduce((a, k) => a + BANK[k].length, 0);
if (n !== 192) throw new Error('题量不是 192，实际 ' + n);
const maxOpt = Math.max.apply(null, Object.keys(BANK).flatMap(k => BANK[k].flatMap(q => q.opts.map(o => o.length))));
if (maxOpt > 42) throw new Error('存在超过 42 字的选项：' + maxOpt);

let out = src;
const bankCut = cutJson(out, 'const QUIZ_BANK = ');
if (!bankCut) throw new Error('未找到 QUIZ_BANK 声明');
out = out.slice(0, bankCut.start) + JSON.stringify(BANK) + out.slice(bankCut.end);
const header = '/* v192（2026-12-15）：补齐 64 单元 × 3 = 192 道单元理解题；方法/案例/迁移三类题干，选项均衡、解析无脏尾。 */\n\n';
out = header + out;
fs.writeFileSync(DST, out, 'utf8');
console.log('生成', path.relative(ROOT, DST), '| 单元', Object.keys(BANK).length, '| 题数', n, '| 最长选项', maxOpt);
