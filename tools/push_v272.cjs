#!/usr/bin/env node
/* v272 上线（2026-12-17）：结果页转化埋点（trackConv + conv_events 匿名只写 / 管理员转化漏斗页）+ 试看页埋点
   用法：node tools/push_v272.cjs [--report]
   注意：只推加载器/页面/主站脚本/脚本/测试/记录；课程内容 JS 不推公开仓库。
   推送顺序：新加载器 → 9 个课程页 → js/app.v197.js → app.html（切 v197?v=272）→ 脚本/测试/记录 → 本脚本。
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
  ['js/course_auth.v272.js', 'v272 课程加载器：v270 基础上只新增试看转化埋点（preview_view / preview_redeem_click / preview_price_click → conv_events）'],
  ['course_dev_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_mkt_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_hr_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_fde_internal_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_finance_pm_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_newbie_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_retail_pm_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_auto_ai_pm_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['course_fde_deep.html', 'v272 课程页切 course_auth.v272.js?v=272'],
  ['js/app.v197.js', 'v272 主站：trackConv 埋点 + 结果页④曝光/四入口点击 + 管理后台「转化漏斗」页（app.v196 → v197，旧版保留）'],
  ['app.html', 'v272 主站引用 app.v197.js?v=272（主 + 兜底 2 处）'],
  ['scripts/apply_conv_events_v272.cjs', 'v272 建 conv_events（匿名只写/管理员只读）+ RLS 自检（幂等，支持 --check）'],
  ['tools/patch_app_v272.py', 'v272 主站补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_auth_v272.py', 'v272 课程页加载器切换脚本（幂等，支持 --check）'],
  ['tests/verify_v272_conv_tracking.cjs', 'v272 转化埋点回归（18 项）'],
  ['tests/verify_v269_result_conversion.cjs', 'v269 回归版本断言兼容 app.v197.js?v=272'],
  ['tests/verify_v259_assessment.cjs', 'v259 回归版本正则兼容 v272'],
  ['tests/verify_v260_quiz_source.cjs', 'v260 回归版本正则兼容 v272'],
  ['tests/verify_v261_deliverable_review.cjs', 'v261 回归版本正则兼容 v272'],
  ['tests/verify_v262_learnboard.cjs', 'v262 回归版本正则兼容 v272'],
  ['tests/verify_v266_entry_scene.cjs', 'v266 回归版本正则兼容 v272'],
  ['AIDAX-v272-结果页转化埋点记录.md', 'v272 上线记录：事件口径/表权限/漏斗页面/测试/回滚'],
  ['review_v272_conv_tracking_20261217/result_local.json', 'v272 本地回归报告'],
  ['review_v272_conv_tracking_20261217/result_online.json', 'v272 线上回归报告'],
  ['review_v272_conv_tracking_20261217/shots/admin_conv.png', 'v272 管理后台「转化漏斗」页截图'],
  ['tools/push_v272.cjs', 'v272 推送脚本（支持 --report）']
];
const REPORT_FILES = new Set([
  'AIDAX-v272-结果页转化埋点记录.md',
  'review_v272_conv_tracking_20261217/result_online.json',
  'review_v272_conv_tracking_20261217/shots/admin_conv.png',
  'tests/verify_v272_conv_tracking.cjs',
  'tools/push_v272.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v272', Accept: 'application/vnd.github+json' } };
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
    if (ONLY_REPORT && r0.status !== 200) { console.log('SKIP(report not on remote) ' + local); continue; }
    const body = { message, content: buf.toString('base64'), branch: BRANCH };
    if (sha) body.sha = sha;
    const r = await api(`/repos/${REPO}/contents/${encodeURI(local)}`, 'PUT', body);
    if (r.status !== 200 && r.status !== 201) { console.error('FAIL', local, r.status, JSON.stringify(r.data).slice(0, 200)); process.exit(2); }
    const want = crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
    const got = r.data.content && r.data.content.sha;
    console.log((got === want ? 'OK ' : 'WARN ') + local, buf.length + 'B', 'commit', (r.data.commit && r.data.commit.sha || '').slice(0, 7));
  }
  console.log('V272_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
