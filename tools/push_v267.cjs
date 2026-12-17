#!/usr/bin/env node
/* v267 上线（2026-12-16）：补齐 6 门课程页的统一门控脚本引用（course_gate.js）
   用法：node tools/push_v267.cjs [--report]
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
  ['course_auto_ai_pm_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['course_dev_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['course_fde_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['course_finance_pm_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['course_newbie_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['course_retail_pm_deep.html', 'v267 补回课程门控 course_gate.js 引用（原缺失）'],
  ['tools/patch_course_gate_v267.py', 'v267 门控补齐补丁脚本（幂等，支持 --check）'],
  ['tests/verify_v267_course_gate.cjs', 'v267 门控回归（10 项）'],
  ['AIDAX-v267-课程页门控补齐记录.md', 'v267 上线记录：改动、验证、回滚与边界说明'],
  ['review_v267_course_gate_20261216/result.json', 'v267 本地门控回归报告（10/10）'],
  ['review_v267_course_gate_20261216/walkthrough_local/walkthrough_report.json', 'v267 本地 4 门课走查报告（77/77）'],
  ['review_v267_course_gate_20261216/result_online.json', 'v267 线上门控回归报告（10/10）'],
  ['review_v267_course_gate_20261216/walkthrough_online/walkthrough_report.json', 'v267 线上 4 门课走查报告（77/77）'],
  ['tools/push_v267.cjs', 'v267 推送脚本（支持 --report 只推记录与线上报告）']
];
const REPORT_FILES = new Set([
  'AIDAX-v267-课程页门控补齐记录.md',
  'review_v267_course_gate_20261216/result_online.json',
  'review_v267_course_gate_20261216/walkthrough_online/walkthrough_report.json',
  'tools/push_v267.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v267', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    if (ONLY_REPORT && !REPORT_FILES.has(local)) continue;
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
  console.log('V267_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
