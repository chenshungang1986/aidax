#!/usr/bin/env node
/* v280 上线（2026-12-30）：个性化学习 v0（四源掌握度画像 / 动态路径 / 今日 30 分钟 / 补救推荐）
   用法：node tools/push_v280.cjs
   顺序：新主脚本 app.v203.js 先上 → app.html → 构建/测试/记录 → 本脚本。
   红线：不改数据库、不改课程引擎、不推课程 JS、不消耗积分。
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
  ['js/app.v203.js', 'v280 主站脚本：个性化学习 v0（AXP 四源画像/动态路径/今日30分钟/补救推荐）'],
  ['app.html', 'v280 主脚本切 app.v203.js?v=280'],
  ['tools/build_v280_personal.py', 'v280 构建脚本（幂等，支持 --check）'],
  ['tests/verify_v259_assessment.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v260_quiz_source.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v261_deliverable_review.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v262_learnboard.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v266_entry_scene.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v269_result_conversion.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v272_conv_tracking.cjs', 'v280 版本正则兼容'],
  ['tests/verify_v277_mobile_perf.cjs', 'v280 主脚本指针同步'],
  ['tests/verify_v279_mega_integration.cjs', 'v280 主脚本指针同步'],
  ['tests/verify_v280_personalization_v0.cjs', 'v280 专项回归：画像/动态路径/今日30分钟/补救/手机无溢出'],
  ['AIDAX-v280-个性化学习v0上线记录.md', 'v280 上线记录'],
  ['tools/push_v280.cjs', 'v280 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v280', Accept: 'application/vnd.github+json' } };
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
  console.log('V280_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
