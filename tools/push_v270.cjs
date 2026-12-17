#!/usr/bin/env node
/* v270 上线（2026-12-16）：音频私有化 + 签名网关（Edge Function aidax-audio + course_auth.v270.js）
   用法：node tools/push_v270.cjs [--report]
   注意：只推加载器/页面/脚本/函数源码/测试/记录；课程内容 JS 不推公开仓库（仍只存 Supabase course_payloads）。
   推送顺序：新 js → 9 个课程页（切 v270 加载器）→ 函数源码/脚本/测试/记录 → 本脚本。
   （Edge Function 与 Storage/RPC 已在推送前部署/执行完毕，推送后轮询线上生效再跑 verify_v270。）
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
  ['js/course_auth.v270.js', 'v270 课程加载器：音频签名网关（prelude 写入 window.audUrl → /functions/v1/aidax-audio?p=...&t=...）；试看受限票据（旧加载器保留）'],
  ['course_dev_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_mkt_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_hr_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_fde_internal_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_finance_pm_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_newbie_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_retail_pm_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_auto_ai_pm_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['course_fde_deep.html', 'v270 课程页切 course_auth.v270.js?v=270'],
  ['supabase/functions/aidax-audio/index.ts', 'v270 音频签名网关 Edge Function（验 HMAC 票据 + 课前缀 + 302 到 Storage 签名 URL）'],
  ['supabase/config.toml', 'v270 注册函数 aidax-audio（verify_jwt=false）'],
  ['scripts/migrate_audio_storage_v270.cjs', 'v270 音频迁移到 Storage 私有桶（幂等可续跑，支持 --check）'],
  ['scripts/apply_audio_gate_v270.cjs', 'v270 数据库：aidax_secrets / course_audio_prefixes / RPC 追加 audio 票据（幂等）'],
  ['scripts/apply_audio_preview_ticket_v270.cjs', 'v270 试看受限票据：<slug>_pv 前缀 + aidax_course_preview 追加 audio（幂等）'],
  ['tools/patch_course_auth_v270.py', 'v270 课程页加载器切换脚本（幂等，支持 --check）'],
  ['tests/verify_v270_audio_gate.cjs', 'v270 音频网关回归（29 项：网关安全/票据签发/9 门课浏览器播放/试看/本地回退）'],
  ['tests/verify_v268_course_auth.cjs', 'v268 回归兼容任意版本号加载器（v270）'],
  ['tests/verify_v269_result_conversion.cjs', 'v269 回归兼容任意版本号加载器（v270）'],
  ['review_v270_audio_gate/result.json', 'v270 本地回归报告（29/29）'],
  ['review_v270_audio_gate/shots/hr_deep_play.png', 'v270 人资课播放走网关截图（currentTime 5.2s）'],
  ['review_v270_audio_gate/shots/dev_deep_play.png', 'v270 AI Coding 课播放截图'],
  ['review_v270_audio_gate/shots/preview_390.png', 'v270 试看模式 390px 截图（受限票据播放）'],
  ['AIDAX-v270-音频签名访问记录.md', 'v270 上线记录：迁移/网关/加载器/测试/置私有/回滚/配额'],
  ['tools/push_v270.cjs', 'v270 推送脚本（支持 --report）']
];
const REPORT_FILES = new Set([
  'AIDAX-v270-音频签名访问记录.md',
  'review_v270_audio_gate/result_online.json',
  'tests/verify_v270_audio_gate.cjs',
  'tests/verify_v268_course_auth.cjs',
  'tests/verify_v269_result_conversion.cjs',
  'tools/push_v270.cjs'
]);
const ONLY_REPORT = process.argv.includes('--report');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v270', Accept: 'application/vnd.github+json' } };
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
  console.log('V270_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
