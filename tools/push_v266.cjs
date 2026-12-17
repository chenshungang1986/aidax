#!/usr/bin/env node
/* v266 上线（2026-12-16）：入口场景一致性（仅 PM 选行业、非 PM 用 general、PM 行业白名单 + 查找修复）
   用法：node tools/push_v266.cjs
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
  ['js/app.v194.js', 'v266 主站入口场景一致性：仅 PM 选行业、非 PM 用 general 不限行业、PM 行业白名单 + courseListFor 查找修复（旧 app.v193 保留）'],
  ['app.html', 'v266 主站引用 app.v194.js?v=266'],
  ['tools/patch_app_v266.py', 'v266 主站补丁脚本（可复跑，含 --check）'],
  ['tests/verify_v266_entry_scene.cjs', 'v266 入口场景一致性回归（22 项）'],
  ['tests/qa_login_learn_center.cjs', 'v266 更新 T11/T12：人资卡直接开课、无权限弹邀请码'],
  ['tests/verify_entry_fde_internal_v241.cjs', 'v266 更新入口断言：dev/fde 直接开课、筹备中改用 fc'],
  ['tests/verify_v259_assessment.cjs', 'v266 版本断言兼容 v=266'],
  ['tests/verify_v260_quiz_source.cjs', 'v266 版本断言兼容 v=266'],
  ['tests/verify_v261_deliverable_review.cjs', 'v266 版本断言兼容 v=266'],
  ['tests/verify_v262_learnboard.cjs', 'v266 版本断言兼容 v=266'],
  ['AIDAX-入口场景选择改进方案.md', 'v266 入口三项不一致改进方案（已落地）'],
  ['AIDAX-v266-入口场景一致性记录.md', 'v266 上线记录：改动、入口矩阵、验证结果、回滚'],
  ['review_v266_entry_scene_20261216/result.json', 'v266 本地入口回归报告（22/22）'],
  ['review_v266_entry_scene_20261216/result_online.json', 'v266 线上入口回归报告（22/22）'],
  ['tools/push_v266.cjs', 'v266 推送脚本（支持 --report 只推记录与线上报告）']
];
const REPORT_FILES = new Set([
  'AIDAX-v266-入口场景一致性记录.md',
  'review_v266_entry_scene_20261216/result_online.json',
  'tools/push_v266.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v266', Accept: 'application/vnd.github+json' } };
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
  console.log('V266_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
