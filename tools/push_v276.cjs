#!/usr/bin/env node
/* v276 上线（B5，2026-12-21）：制造×PM / 互联网×PM 两门深版课集成上线
   用法：node tools/push_v276.cjs
   顺序：主站/加载器 js 先上 → app.html + 11 个深版课页（含两门新课静态页）→ 脚本/测试/记录 → 本脚本。
   红线：两门课的课程内容 JS（js/course_mfg_pm_deep.v1.js、js/course_internet_pm_deep.v1.js）只灌库，不推公开仓库。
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
  ['js/app.v201.js', 'v276 主站：制造×PM / 互联网×PM 入口放开 + 深版课通道（app.v200 保留）'],
  ['js/course_auth.v276.js', 'v276 课程加载器：试看价格文案 11 门课（v275 保留）'],
  ['app.html', 'v276 主站引用 app.v201.js?v=276（主 + 兜底 2 处）'],
  ['course_mfg_pm_deep.html', 'v276 新上线：制造×AI 产品经理深版课静态页（内容走库内 RPC，不推 JS）'],
  ['course_internet_pm_deep.html', 'v276 新上线：互联网×AI 产品经理深版课静态页（内容走库内 RPC，不推 JS）'],
  ['course_auto_ai_pm_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_dev_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_fde_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_fde_internal_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_finance_pm_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_hr_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_mkt_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_newbie_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['course_retail_pm_deep.html', 'v276 课程页切 course_auth.v276.js?v=276'],
  ['tools/patch_app_v276.py', 'v276 主站补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_auth_v276.py', 'v276 加载器补丁脚本（幂等，支持 --check）'],
  ['tools/patch_course_pages_v276.py', 'v276 页面引用补丁脚本（幂等，支持 --check）'],
  ['scripts/apply_course_auth_v268.cjs', 'v276 灌库脚本：PAGES 加两门新课'],
  ['scripts/apply_course_preview_v269.cjs', 'v269 试看脚本（11 门课通用）'],
  ['scripts/apply_audio_preview_ticket_v270.cjs', 'v270 试看票据脚本：无配音课程跳过'],
  ['tests/verify_course_walkthrough.cjs', '走查脚本：纳入 mfg_pm / internet_pm（11 门）'],
  ['tests/verify_v266_entry_scene.cjs', 'v266 回归：PM 行业 5 个可选 + 制造/互联网入口断言'],
  ['tests/verify_v268_course_auth.cjs', 'v268 回归：11 个课程页'],
  ['tests/verify_v269_result_conversion.cjs', 'v269 回归：11 门试看 + deepCourseUrlOf 11 门'],
  ['tests/verify_v272_conv_tracking.cjs', 'v272 回归版本正则兼容 76'],
  ['tests/verify_v274_login_persist.cjs', 'v274 回归：11 个课程页'],
  ['tests/verify_v275_session_long.cjs', 'v275 回归：动态主脚本/加载器版本 + 11 个课程页'],
  ['tests/verify_v273_learn_report.cjs', 'v273 回归兼容新主脚本'],
  ['tests/verify_v262_learnboard.cjs', 'v262 回归版本正则兼容 76'],
  ['tests/verify_v261_deliverable_review.cjs', 'v261 回归版本正则兼容 76'],
  ['tests/verify_v260_quiz_source.cjs', 'v260 回归版本正则兼容 76'],
  ['tests/verify_v259_assessment.cjs', 'v259 回归版本正则兼容 76'],
  ['AIDAX-v276-制造互联网PM深版课上线记录.md', 'v276 记录：灌库/试看/入口/验证/回滚 + 线上核验结果'],
  ['AIDAX-制造PM与互联网PM-深版课开工方案-20261217.md', '开工方案状态更新：B0–B5 完成，仅 B6 待拍板'],
  ['review_v276_pm_walkthrough_online/walkthrough_report.json', 'v276 线上走查明细：mfg_pm / internet_pm 各 19/19'],
  ['tools/push_v276.cjs', 'v276 推送脚本']
];
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v276', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('超时'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
(async () => {
  for (const [local, message] of FILES) {
    if (!fs.existsSync(path.join(ROOT, local))) { console.log('SKIP(not local) ' + local); continue; }
    if (/js\/course_(mfg|internet)_pm_deep\./.test(local)) { console.log('SKIP(内容JS不进公开仓) ' + local); continue; }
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
  console.log('V276_DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
