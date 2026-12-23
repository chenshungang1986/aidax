#!/usr/bin/env node
/* v277 上线（2026-12-23）：手机体验与首屏加载优化
   用法：node tools/push_v277.cjs
   顺序：新加载器 + 压缩讲师图先上 → app.html/index.html + 11 个课程页 → 脚本/测试/记录 → 本脚本。
   红线：app.v201.js 内容未改不推；课程 JS 仅库内（course_payloads），不推公开仓。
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
  ['js/course_auth.v277.js', 'v277 加载器：去无效 /ping 探测 + 试看条手机精简/热区 + 手机顶栏热区与悬浮收起'],
  ['images/teachers/teacher_chenguan.png', 'v277 讲师图压缩：472KB→98KB，保持 PNG 格式/尺寸/文件名'],
  ['images/teachers/teacher_chenguan_v2.png', 'v277 讲师图压缩：472KB→98KB'],
  ['images/teachers/teacher_wanjun.png', 'v277 讲师图压缩：467KB→98KB'],
  ['images/teachers/teacher_wanjun_v2.png', 'v277 讲师图压缩：467KB→98KB'],
  ['app.html', 'v277 主站：app.v201.js 改 jsDelivr CDN 优先 + 同域兜底 2 处，手机悬浮收起/密码热区'],
  ['index.html', 'v277 首页：课程数 8→11 门（4 处）+ 手机客服球 44px'],
  ['course_auto_ai_pm_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_dev_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_fde_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_fde_internal_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_finance_pm_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_hr_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_internet_pm_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_mfg_pm_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_mkt_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_newbie_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['course_retail_pm_deep.html', 'v277 课程页切 course_auth.v277.js?v=277'],
  ['tools/patch_v277.py', 'v277 补丁脚本（幂等，支持 --check）'],
  ['tests/verify_v277_mobile_perf.cjs', 'v277 专项回归：手机体验/首屏优化/无无效 ping'],
  ['tests/verify_v259_assessment.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v260_quiz_source.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v261_deliverable_review.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v262_learnboard.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v266_entry_scene.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v269_result_conversion.cjs', '回归版本正则兼容 77'],
  ['tests/verify_v272_conv_tracking.cjs', '回归版本正则兼容 77'],
  ['AIDAX-v277-手机体验与首屏加载优化记录.md', 'v277 上线记录：改动/回归/性能/回滚'],
  ['tools/push_v277.cjs', 'v277 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v277', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    if (!fs.existsSync(path.join(ROOT, local))) { console.log('SKIP(not local) ' + local); continue; }
    if (/^js\/course_.*_deep\.v\d+\.js$/.test(local)) { console.log('SKIP(内容JS不进公开仓) ' + local); continue; }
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
  console.log('V277_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
