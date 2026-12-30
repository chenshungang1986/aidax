#!/usr/bin/env node
/* v279 上线（2026-12-30）：第 12 门课 mega_pm（能源基建与公共 × AI 产品经理）集成上线
   用法：node tools/push_v279.cjs
   顺序：新主脚本 app.v202.js 先上 → 页面 → 灌库脚本/测试/记录 → 本脚本。
   红线：课程 JS（仅库内 course_payloads）不推公开仓。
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
  ['js/app.v202.js', 'v279 主站脚本：接入第 12 门课 mega_pm（能源基建与公共 × PM）入口/卡片/试看映射'],
  ['app.html', 'v279 主脚本切 app.v202.js?v=279'],
  ['index.html', 'v279 首页课程数文案 11→12 门'],
  ['course_mega_pm_deep.html', 'v279 第 12 门课页面切 course_auth.v278.js?v=278'],
  ['scripts/apply_course_auth_v268.cjs', 'v279 灌库清单加 course_mega_pm_deep.html'],
  ['tools/patch_v279.py', 'v279 补丁脚本（幂等，支持 --check）'],
  ['tests/verify_v259_assessment.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v260_quiz_source.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v261_deliverable_review.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v262_learnboard.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v266_entry_scene.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v268_course_auth.cjs', 'v279 12 门课程鉴权清单'],
  ['tests/verify_v269_result_conversion.cjs', 'v279 12 门试看与映射清单'],
  ['tests/verify_v272_conv_tracking.cjs', 'v279 版本正则兼容'],
  ['tests/verify_v274_login_persist.cjs', 'v279 12 页登录态清单'],
  ['tests/verify_v275_session_long.cjs', 'v279 12 页登录态清单'],
  ['tests/verify_v277_mobile_perf.cjs', 'v279 12 页与文案断言同步'],
  ['tests/verify_v278_progress_memory.cjs', 'v279 12 页进度记忆断言同步'],
  ['tests/verify_v279_mega_integration.cjs', 'v279 专项回归：第 12 门课入口/映射/12 页/试看'],
  ['AIDAX-v279-第12门课能源基建PM上线记录.md', 'v279 上线记录：B5 集成与回归核验'],
  ['tools/push_v279.cjs', 'v279 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v279', Accept: 'application/vnd.github+json' } };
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
  console.log('V279_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
