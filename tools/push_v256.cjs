#!/usr/bin/env node
/* v256 上线（2026-12-15）：金融 AI 产品经理补齐 192 道单元理解题
   js/course_finance_pm_deep.v192.js（由 v191 生成）
   同时均衡模块测验、清理解析尾部脏项，走查 18/18
   用法：node tools/push_v256.cjs
*/
const fs = require('fs'); const path = require('path'); const https = require('https'); const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  if (!line || line.trim().startsWith('#')) continue;
  const i = line.indexOf('='); if (i > 0) process.env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const TOKEN = process.env.GH_TOKEN || '';
if (!TOKEN) { console.error('未设置 GH_TOKEN'); process.exit(1); }
const REPO = 'chenshungang1986/aidax', BRANCH = 'main';
const FILES = [
  ['js/course_finance_pm_deep.v192.js', 'v256 金融 PM：补齐 192 道单元理解题 + 题库均衡'],
  ['course_finance_pm_deep.html', 'v256 金融课程页引用 course_finance_pm_deep.v192.js'],
  ['tools/gen_finance_quiz_bank.cjs', 'v256 金融理解题生成器（64 单元×3 题）'],
  ['tools/rebalance_quiz_options.cjs', 'v256 题库选项均衡工具修正（按 const 名定位）'],
  ['tests/verify_course_walkthrough.cjs', 'v256 轻量走查脚本金融课指向 v192'],
  ['tools/audit_courses_inventory.cjs', 'v256 课程盘点脚本金融课指向 v192'],
  ['tests/qa_dotjump_v180.cjs', 'v256 圆点跳转回归金融课指向 v192'],
  ['tools/data/course_content_lint_latest.json', 'v256 内容 lint 报告更新（金融 10/11，P0 失败 0）'],
  ['review_finance_quiz_v256/walkthrough_report.json', 'v256 金融补题后复走报告（18/18）'],
  ['AIDAX-其余8门课程-整改backlog-20261215.md', 'v256 backlog 登记金融补题完成'],
  ['AIDAX-学员端体验与内容质量-修复与准入标准-v1.0.md', 'v256 标准文档登记题库生成器模式']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v256', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    const buf = fs.readFileSync(path.join(ROOT, local));
    let sha = null;
    const r0 = await api(`/repos/${REPO}/contents/${encodeURI(local)}?ref=${BRANCH}`);
    if (r0.status === 200) sha = r0.data.sha;
    const body = { message, content: buf.toString('base64'), branch: BRANCH };
    if (sha) body.sha = sha;
    const r = await api(`/repos/${REPO}/contents/${encodeURI(local)}`, 'PUT', body);
    if (r.status !== 200 && r.status !== 201) { console.error('FAIL', local, r.status, JSON.stringify(r.data).slice(0, 200)); process.exit(2); }
    const want = crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
    const got = r.data.content && r.data.content.sha;
    console.log((got === want ? 'OK ' : 'WARN ') + local, buf.length + 'B', 'commit', (r.data.commit && r.data.commit.sha || '').slice(0, 7));
  }
  console.log('V256_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
