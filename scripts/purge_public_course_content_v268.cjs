#!/usr/bin/env node
/* v268 清理公开仓库中的课程内容文件（Git Data API 单次原子提交）
 * 删除：
 *   1) js/course_*_deep.v*.js 全部历史版本（203.8MB，含当前 9 门课用到的 vN 与旧版本）
 *   2) 旧版把整门课内联/引用旧 JS 的公开 HTML（full/voice/sample/历史演示页等）
 * 保留：9 个当前课程页外壳（course_*_deep.html，已改走 course_auth.js）、course_gate.js 等其他文件。
 * 用法：node scripts/purge_public_course_content_v268.cjs [--apply]   （默认只预演）
 * ⚠️ 提醒：GitHub 历史提交里仍保存旧文件（可被按 commit SHA 读取）；彻底清除需私有仓库或重写历史。
 */
const fs = require('fs'); const path = require('path'); const https = require('https');
const ROOT = path.join(__dirname, '..');
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim();
}
const TOKEN = env.GH_TOKEN; const REPO = 'chenshungang1986/aidax'; const BRANCH = 'main';
if (!TOKEN) { console.error('缺少 GH_TOKEN'); process.exit(1); }
const APPLY = process.argv.includes('--apply');
function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const opt = { hostname: 'api.github.com', path: ep, method,
      headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'aidax-v268-purge', Accept: 'application/vnd.github+json' } };
    if (body) opt.headers['Content-Type'] = 'application/json';
    const req = https.request(opt, res => { let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(d) }); } catch { resolve({ status: res.statusCode, data: d }); } }); });
    req.setTimeout(300000, () => req.destroy(new Error('timeout'))); req.on('error', reject);
    if (body) req.write(JSON.stringify(body)); req.end();
  });
}
const EXTRA_HTML = [
  'chapter_demo_m3.html', 'course_auto_pm_full.html', 'course_dev_deep_local.html', 'course_finance_pm.html',
  'course_finance_pm_full.html', 'course_finance_pm_voice.html', 'course_newbie_graduate.html', 'course_newbie_graduate_full.html',
  'course_retail_pm_full.html', 'course_retail_pm_sample.html', 'data/fin_pm_v2.html', 'sample.html', 'geely.html'
];
(async () => {
  const ref = await api(`/repos/${REPO}/git/ref/heads/${BRANCH}`);
  if (ref.status !== 200) { console.error('ref fail', ref.status, JSON.stringify(ref.data).slice(0, 200)); process.exit(2); }
  const headSha = ref.data.object.sha;
  const cm = await api(`/repos/${REPO}/git/commits/${headSha}`);
  const baseTree = cm.data.tree.sha;
  const tr = await api(`/repos/${REPO}/git/trees/${baseTree}?recursive=1`);
  if (tr.status !== 200 || tr.data.truncated) { console.error('tree fail/truncated', tr.status, tr.data && tr.data.truncated); process.exit(2); }
  const tree = tr.data.tree || [];
  const jsFiles = tree.filter(x => /^js\/course_.*_deep\.v[^/]*\.js$/.test(x.path));
  const htmlFiles = tree.filter(x => EXTRA_HTML.includes(x.path) && !/^course_.*_deep\.html$/.test(x.path));
  const gateFile = tree.filter(x => x.path === 'js/course_gate.js');
  const targets = jsFiles.concat(htmlFiles).concat(gateFile);
  const bytes = targets.reduce((a, x) => a + (x.size || 0), 0);
  console.log('HEAD', headSha.slice(0, 10), 'targets', targets.length, '(' + (bytes / 1048576).toFixed(1) + 'MB)');
  console.log('  course js:', jsFiles.length, '| old html:', htmlFiles.length, '| course_gate.js:', gateFile.length);
  htmlFiles.forEach(x => console.log('   - ' + x.path));
  if (!APPLY) { console.log('DRY-RUN（加 --apply 执行）'); return; }
  const newTree = await api(`/repos/${REPO}/git/trees`, 'POST', {
    base_tree: baseTree,
    tree: targets.map(x => ({ path: x.path, mode: x.mode || '100644', type: x.type || 'blob', sha: null }))
  });
  if (newTree.status !== 201) { console.error('tree create fail', newTree.status, JSON.stringify(newTree.data).slice(0, 300)); process.exit(2); }
  const commit = await api(`/repos/${REPO}/git/commits`, 'POST', {
    message: 'v268 课程内容迁入服务端鉴权：清理公开仓库中的课程 JS 与旧版内联内容页',
    tree: newTree.data.sha, parents: [headSha]
  });
  if (commit.status !== 201) { console.error('commit fail', commit.status, JSON.stringify(commit.data).slice(0, 300)); process.exit(2); }
  const upd = await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`, 'PATCH', { sha: commit.data.sha, force: false });
  if (upd.status !== 200) { console.error('ref update fail', upd.status, JSON.stringify(upd.data).slice(0, 300)); process.exit(2); }
  console.log('PURGED commit', commit.data.sha, 'tree', newTree.data.sha.slice(0, 10), 'removed', targets.length, 'files');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
