#!/usr/bin/env node
/* v268 上线（2026-12-16）：课程页服务端鉴权（私有内容表 + RPC + course_auth 加载器）
   用法：node tools/push_v268.cjs [--report]
   注意：只推页面/加载器/脚本/测试/记录；课程 JS 与旧内容页不推（由 purge 脚本从仓库删除）。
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
  ['js/course_auth.js', 'v268 课程内容服务端鉴权加载器（带 JWT 调 aidax_course_content RPC 下发；本地回退仅限 loopback）'],
  ['js/app.v195.js', 'v268 主站 JWT 有效期阈值对齐 12h（app.v194 → v195，旧版保留）'],
  ['app.html', 'v268 主站引用 app.v195.js?v=268'],
  ['tools/patch_app_jwt_ttl_v268.py', 'v268 主站 JWT 阈值补丁脚本（幂等，支持 --check）'],
  ['scripts/update_mint_token_ttl_v268.cjs', 'v268 mint_token JWT 有效期 1h→12h（幂等，支持 --check）'],
  ['course_dev_deep.html', 'v268 课程页接入 course_auth.js?v=268（服务端鉴权，移除前端门控与公开 JS 引用）'],
  ['course_mkt_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_hr_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_fde_internal_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_finance_pm_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_newbie_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_retail_pm_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_auto_ai_pm_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['course_fde_deep.html', 'v268 课程页接入 course_auth.js?v=268'],
  ['tools/patch_course_auth_v268.py', 'v268 课程页补丁脚本（幂等，支持 --check）'],
  ['scripts/apply_course_auth_v268.cjs', 'v268 建私有内容表 + 鉴权 RPC + 灌入 9 门课当前内容'],
  ['scripts/purge_public_course_content_v268.cjs', 'v268 清理公开仓库课程内容文件（Git Data API 单次提交）'],
  ['tests/lib/course_auth_fixture.cjs', 'v268 在线测试临时授权夹具（用完即删）'],
  ['tests/verify_v268_course_auth.cjs', 'v268 服务端鉴权回归（15 项，含 JWT 12h 断言）'],
  ['tests/verify_v259_assessment.cjs', 'v268 版本断言兼容 app.v195.js?v=268'],
  ['tests/verify_v260_quiz_source.cjs', 'v268 版本断言兼容 app.v195.js?v=268'],
  ['tests/verify_v262_learnboard.cjs', 'v268 版本断言兼容 app.v195.js?v=268'],
  ['tests/verify_v266_entry_scene.cjs', 'v268 版本断言兼容 app.v195.js?v=268'],
  ['tests/verify_v261_deliverable_review.cjs', 'v268 适配服务端鉴权（在线用临时授权夹具、版本断言兼容注入模式）'],
  ['tests/verify_course_walkthrough.cjs', 'v268 适配服务端鉴权（在线用临时授权夹具、版本断言兼容注入模式）'],
  ['tests/verify_v253_fixes.cjs', 'v268 适配服务端鉴权（在线人资课程页用临时授权夹具）'],
  ['AIDAX-v267-课程页门控补齐记录.md', 'v267 记录加注：门控已被 v268 服务端鉴权取代'],
  ['AIDAX-v268-课程页服务端鉴权记录.md', 'v268 上线记录：架构、改动、验证、边界'],
  ['review_v268_course_auth_20261216/result.json', 'v268 本地服务端鉴权回归报告（14/14）'],
  ['review_v268_course_auth_20261216/v261_local.json', 'v268 本地 v261 回归报告（45/45）'],
  ['review_v268_course_auth_20261216/walkthrough_local/walkthrough_report.json', 'v268 本地 4 门课走查报告（77/77）'],
  ['review_v268_course_auth_20261216/result_online.json', 'v268 线上服务端鉴权回归报告（15/15）'],
  ['review_v268_course_auth_20261216/v261_online.json', 'v268 线上 v261 回归报告（45/45）'],
  ['review_v268_course_auth_20261216/walkthrough_online/walkthrough_report.json', 'v268 线上 4 门课走查报告（77/77）'],
  ['tools/push_v268.cjs', 'v268 推送脚本（支持 --report）']
];
const REPORT_FILES = new Set([
  'AIDAX-v267-课程页门控补齐记录.md',
  'AIDAX-v268-课程页服务端鉴权记录.md',
  'tests/verify_v253_fixes.cjs',
  'review_v268_course_auth_20261216/result_online.json',
  'review_v268_course_auth_20261216/v261_online.json',
  'review_v268_course_auth_20261216/walkthrough_online/walkthrough_report.json',
  'tools/push_v268.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
const DELETE_FILES = ['tests/verify_v267_course_gate.cjs'];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v268', Accept: 'application/vnd.github+json' } };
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
  if (!ONLY_REPORT) {
    for (const local of DELETE_FILES) {
      const r0 = await api(`/repos/${REPO}/contents/${encodeURI(local)}?ref=${BRANCH}`);
      if (r0.status !== 200) { console.log('SKIP delete ' + local + ' status=' + r0.status); continue; }
      const r = await api(`/repos/${REPO}/contents/${encodeURI(local)}`, 'DELETE', { message: 'v268 移除已被服务端鉴权取代的旧前端门控测试', sha: r0.data.sha, branch: BRANCH });
      console.log((r.status === 200 ? 'DEL ' : 'FAIL DEL ') + local, r.status);
    }
  }
  console.log('V268_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
