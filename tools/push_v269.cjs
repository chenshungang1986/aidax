#!/usr/bin/env node
/* v269 上线（2026-12-16）：结果页转化闭环（免费试看第 1 单元 + 邀请码/价格/客服直达）
   用法：node tools/push_v269.cjs [--report]
   注意：只推页面/加载器/脚本/测试/记录；课程内容 JS 不推公开仓库（仍只存 Supabase course_payloads）。
   推送顺序：新 js → 9 个课程页（切 v269 加载器）→ app.html（最后切 app.v196.js?v=269）。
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
  ['js/course_auth.v269.js', 'v269 课程加载器：新增 ?preview=1 免费试看第 1 单元（服务端裁剪）+ 试看横幅（旧 course_auth.js 保留）'],
  ['js/app.v196.js', 'v269 主站：结果页「④ 现在就动手」转化区块 + deepCourseUrlOf + ?redeem=1 自动弹邀请码框（app.v195 保留）'],
  ['tools/patch_app_v269.py', 'v269 主站补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_auth_v269.py', 'v269 课程页加载器切换脚本（幂等，支持 --check）'],
  ['scripts/apply_course_preview_v269.cjs', 'v269 试看内容裁剪 + aidax_course_preview RPC（幂等，支持 --check）'],
  ['course_dev_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_mkt_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_hr_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_fde_internal_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_finance_pm_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_newbie_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_retail_pm_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_auto_ai_pm_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['course_fde_deep.html', 'v269 课程页切 course_auth.v269.js?v=269'],
  ['tests/verify_v269_result_conversion.cjs', 'v269 结果页转化闭环回归（25 项，本地/线上）'],
  ['tests/verify_v268_course_auth.cjs', 'v268 回归兼容 v269/v270 新加载器文件名与版本'],
  ['tests/verify_v259_assessment.cjs', 'v269 版本断言兼容 app.v196.js?v=269'],
  ['tests/verify_v260_quiz_source.cjs', 'v269 版本断言兼容 app.v196.js?v=269'],
  ['tests/verify_v261_deliverable_review.cjs', 'v269 版本断言兼容 app.v196.js?v=269'],
  ['tests/verify_v262_learnboard.cjs', 'v269 版本断言兼容 app.v196.js?v=269'],
  ['tests/verify_v266_entry_scene.cjs', 'v269 版本断言兼容 app.v196.js?v=269'],
  ['AIDAX-v269-结果页转化闭环记录.md', 'v269 上线记录：试看 RPC、加载器、结果页 CTA、验证与回滚'],
  ['review_v269_conversion_20261216/result_local.json', 'v269 本地回归报告（25/25）'],
  ['review_v269_conversion_20261216/result_online.json', 'v269 线上回归报告（25/25）'],
  ['review_v269_conversion_20261216/shots/results_convert_hr.png', 'v269 结果页转化区块截图'],
  ['review_v269_conversion_20261216/shots/preview_hr_anon.png', 'v269 免费试看页截图（未登录）'],
  ['app.html', 'v269 主站引用 app.v196.js?v=269（主 + 兜底 2 处）'],
  ['tools/push_v269.cjs', 'v269 推送脚本（支持 --report）']
];
const REPORT_FILES = new Set([
  'AIDAX-v269-结果页转化闭环记录.md',
  'review_v269_conversion_20261216/result_online.json',
  'review_v269_conversion_20261216/shots/results_convert_hr.png',
  'review_v269_conversion_20261216/shots/preview_hr_anon.png',
  'tests/verify_v269_result_conversion.cjs',
  'tools/push_v269.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v269', Accept: 'application/vnd.github+json' } };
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
    if (ONLY_REPORT && r0.status !== 200) { console.log('SKIP(report not on remote) ' + local); continue; }
    const body = { message, content: buf.toString('base64'), branch: BRANCH };
    if (sha) body.sha = sha;
    const r = await api(`/repos/${REPO}/contents/${encodeURI(local)}`, 'PUT', body);
    if (r.status !== 200 && r.status !== 201) { console.error('FAIL', local, r.status, JSON.stringify(r.data).slice(0, 200)); process.exit(2); }
    const want = crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
    const got = r.data.content && r.data.content.sha;
    console.log((got === want ? 'OK ' : 'WARN ') + local, buf.length + 'B', 'commit', (r.data.commit && r.data.commit.sha || '').slice(0, 7));
  }
  console.log('V269_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
