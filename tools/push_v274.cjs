#!/usr/bin/env node
/* v274 上线（2026-12-18）：登录态持久化（修复手机 web 退出后再进又要重新登录）
   用法：node tools/push_v274.cjs
   顺序：js/app.v199.js + js/course_auth.v274.js（新文件先上）→ app.html + 9 个深版课页 → 脚本/测试/记录 → 本脚本。
   注意：本地在建的 course_mfg_pm_deep.html / course_internet_pm_deep.html（线上 404）不推；课程内容 JS 不推公开仓库。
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
  ['js/app.v199.js', 'v274 主站：登录凭证滑动续期（aidax_renew_token）+ Cookie 镜像兜底 + 登出清理（app.v198 保留）'],
  ['js/course_auth.v274.js', 'v274 课程鉴权加载器：JWT 将过期/已过期同步续期 + 镜像 Cookie 恢复 + 游客缺凭证重签（v272 保留）'],
  ['app.html', 'v274 主站引用 app.v199.js?v=274（主 + 兜底 2 处）'],
  ['course_auto_ai_pm_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_dev_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_fde_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_fde_internal_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_finance_pm_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_hr_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_mkt_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_newbie_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['course_retail_pm_deep.html', 'v274 课程页切 course_auth.v274 + 退出登录按钮/清理'],
  ['tools/patch_app_v274.py', 'v274 主站补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_auth_v274.py', 'v274 课程加载器补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_pages_v274.py', 'v274 课程页补丁脚本（幂等，支持 --check）'],
  ['scripts/apply_renew_token_v274.cjs', 'v274 续期 RPC DDL 脚本（aidax_renew_token，已执行）'],
  ['tests/verify_v274_login_persist.cjs', 'v274 登录态持久化回归（14 项）'],
  ['tests/verify_v273_learn_report.cjs', 'v273 回归兼容动态主脚本版本'],
  ['tests/verify_v268_course_auth.cjs', 'v268 回归按 v274 语义调整 E2 + 新增 E2b'],
  ['tests/verify_v272_conv_tracking.cjs', 'v272 回归版本正则兼容 274'],
  ['tests/verify_v269_result_conversion.cjs', 'v269 回归版本正则兼容 274'],
  ['tests/verify_v259_assessment.cjs', 'v259 回归版本正则兼容 274'],
  ['tests/verify_v260_quiz_source.cjs', 'v260 回归版本正则兼容 274'],
  ['tests/verify_v261_deliverable_review.cjs', 'v261 回归版本正则兼容 274'],
  ['tests/verify_v262_learnboard.cjs', 'v262 回归版本正则兼容 274'],
  ['tests/verify_v266_entry_scene.cjs', 'v266 回归版本正则兼容 274'],
  ['AIDAX-v274-登录态持久化记录.md', 'v274 记录：根因 / 改法 / 验证 / 回滚 / 文件'],
  ['tools/push_v274.cjs', 'v274 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v274', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    if (!fs.existsSync(path.join(ROOT, local))) { console.log('SKIP(not local) ' + local); continue; }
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
  console.log('V274_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
