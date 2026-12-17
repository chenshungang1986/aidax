#!/usr/bin/env node
/* v273 上线（2026-12-17）：学员学习报告（学习看板每行 📄 报告 → A4 打印版可另存 PDF）
   用法：node tools/push_v273.cjs [--report]
   注意：只推加载器/页面/主站脚本/脚本/测试/记录；课程内容 JS 不推公开仓库。
   推送顺序：js/app.v198.js → app.html（切 v198?v=273）→ 脚本/测试/记录 → 本脚本。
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
  ['js/app.v198.js', 'v273 主站：学习看板学员报告（📄 报告按钮 + A4 打印版报告 + 自动 window.print 可另存 PDF；app.v197 → v198，旧版保留）'],
  ['app.html', 'v273 主站引用 app.v198.js?v=273（主 + 兜底 2 处）'],
  ['tools/patch_app_v273.py', 'v273 主站补丁脚本（幂等，支持 --check）'],
  ['tests/verify_v273_learn_report.cjs', 'v273 学员学习报告回归（13 项）'],
  ['tests/verify_v259_assessment.cjs', 'v273 版本正则兼容 273'],
  ['tests/verify_v260_quiz_source.cjs', 'v273 版本正则兼容 273'],
  ['tests/verify_v261_deliverable_review.cjs', 'v273 版本正则兼容 273'],
  ['tests/verify_v262_learnboard.cjs', 'v273 版本正则兼容 273'],
  ['tests/verify_v266_entry_scene.cjs', 'v273 版本正则兼容 273'],
  ['tests/verify_v269_result_conversion.cjs', 'v273 版本断言区间 269|272|273'],
  ['tests/verify_v272_conv_tracking.cjs', 'v273 版本断言动态读取当前主站脚本'],
  ['AIDAX-v273-学员学习报告记录.md', 'v273 上线记录：报告版式/权限/测试/回滚'],
  ['review_v273_learn_report_20261217/result_local.json', 'v273 本地回归报告'],
  ['review_v273_learn_report_20261217/result_online.json', 'v273 线上回归报告'],
  ['review_v273_learn_report_20261217/shots/learnboard_with_report_btn.png', 'v273 学习看板新增报告列截图'],
  ['review_v273_learn_report_20261217/shots/report_sample.png', 'v273 学员学习报告样例截图'],
  ['review_v273_learn_report_20261217/sample_report.pdf', 'v273 样例 PDF（演示数据）'],
  ['tools/push_v273.cjs', 'v273 推送脚本（支持 --report）']
];
const REPORT_FILES = new Set([
  'AIDAX-v273-学员学习报告记录.md',
  'review_v273_learn_report_20261217/result_online.json',
  'review_v273_learn_report_20261217/shots/learnboard_with_report_btn.png',
  'review_v273_learn_report_20261217/shots/report_sample.png',
  'review_v273_learn_report_20261217/sample_report.pdf',
  'tests/verify_v273_learn_report.cjs',
  'tests/verify_v272_conv_tracking.cjs',
  'tools/push_v273.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v273', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    if (ONLY_REPORT && !REPORT_FILES.has(local)) continue;
    if (!fs.existsSync(path.join(ROOT, local))) { console.log('SKIP(not local yet, 稍后用 --report 推) ' + local); continue; }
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
  console.log('V273_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
