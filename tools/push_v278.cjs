#!/usr/bin/env node
/* v278 上线（2026-12-28）：学习进度记忆修复
   用法：node tools/push_v278.cjs
   顺序：新加载器先上 → 11 个课程页 → 测试/工具/记录 → 本脚本。
   红线：app.v201.js、课程 JS（仅库内 course_payloads）不推公开仓。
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
  ['js/course_auth.v278.js', 'v278 加载器：学习进度 Cookie 镜像/恢复、屏级位置恢复、?m= 深链保护'],
  ['course_auto_ai_pm_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_dev_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_fde_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_fde_internal_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_finance_pm_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_hr_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_internet_pm_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_mfg_pm_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_mkt_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_newbie_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['course_retail_pm_deep.html', 'v278 课程页切 course_auth.v278.js?v=278'],
  ['tools/patch_v278.py', 'v278 补丁脚本（幂等，支持 --check）'],
  ['tests/verify_v278_progress_memory.cjs', 'v278 专项回归：进度镜像/手机清缓存恢复/屏级恢复/深链/隔离'],
  ['tests/verify_v277_mobile_perf.cjs', 'v277 专项回归兼容 v278 加载器'],
  ['AIDAX-v278-学习进度记忆修复记录.md', 'v278 根因、修复、回归与回滚记录'],
  ['tools/push_v278.cjs', 'v278 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v278', Accept: 'application/vnd.github+json' } };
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
  console.log('V278_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
