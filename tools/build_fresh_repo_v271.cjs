#!/usr/bin/env node
/* v271 修复：GitHub「从模板生成」的仓库仍与源仓共享对象库，旧 commit 依旧可经
 * raw.githubusercontent / jsdelivr 匿名读取（实测 200）。故改为：全新独立仓库（非模板派生）
 * + Git Data API 写入「无历史单提交」快照（198 个非音频文件，排除 audio/ 810MB）。
 * 本脚本只做「建快照」，域名/Pages 切换见 tools/switch_pages_v271.cjs。
 * 用法：node tools/build_fresh_repo_v271.cjs [--check]
 */
const fs = require('fs'), https = require('https'), path = require('path');
const env = {}; fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim(); });
const OWNER = 'chenshungang1986';
const SRC = 'aidax-fresh-probe-20261217';   // 已建的全新空仓（auto_init，未派生自旧仓）
const DST = 'aidax-next-20261217';
const FILES = '/tmp/v271_fresh/files';
const CHECK = process.argv.includes('--check');

function api(ep, method = 'GET', body = null) {
  return new Promise((res, rej) => {
    const opt = { hostname: 'api.github.com', path: ep, method, headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'aidax-v271-fresh', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
    let d = null;
    if (body) { d = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; opt.headers['Content-Length'] = Buffer.byteLength(d); }
    const r = https.request(opt, x => { let s = ''; x.on('data', c => s += c); x.on('end', () => { try { res({ s: x.statusCode, d: JSON.parse(s) }); } catch (e) { res({ s: x.statusCode, d: s }); } }); });
    r.on('error', rej); r.setTimeout(120000, () => r.destroy(new Error('timeout ' + ep))); if (d) r.write(d); r.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

function walk(dir, base) {
  let out = [];
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n), rel = base ? base + '/' + n : n, st = fs.statSync(p);
    if (st.isDirectory()) out = out.concat(walk(p, rel)); else out.push(rel);
  }
  return out;
}

(async () => {
  // 1) 改名
  let r = await api('/repos/' + OWNER + '/' + SRC, 'PATCH', { name: DST, description: 'aidax.cn 站点快照（v271 干净仓库：全新独立仓、无历史、不含 audio/）' });
  if (r.s !== 200 && r.s !== 307) { console.log('rename fail', r.s, JSON.stringify(r.d).slice(0, 200)); process.exit(1); }
  if (r.s === 307) console.log('repo already renamed:', DST); else console.log('repo:', r.d.full_name, 'id=' + r.d.id, 'created=' + r.d.created_at);
  // 2) 当前 main head
  const ref0 = await api('/repos/' + OWNER + '/' + DST + '/git/ref/heads/main');
  if (ref0.s !== 200) { console.log('ref fail', ref0.s, JSON.stringify(ref0.d).slice(0, 200)); process.exit(1); }
  const parent = ref0.d.object.sha;
  console.log('parent(initial):', parent.slice(0, 10));
  const files = walk(FILES, '');
  console.log('files:', files.length);
  if (CHECK) { console.log('CHECK files=' + files.length); process.exit(0); }
  // 3) 上传 blobs（并发 6）
  const tree = new Array(files.length);
  let idx = 0, okN = 0;
  async function worker() {
    while (idx < files.length) {
      if (okN && okN % 25 === 0 && Math.random() < 0.05) await sleep(1200);
      const i = idx++;
      const rel = files[i];
      const buf = fs.readFileSync(path.join(FILES, rel));
      for (let att = 1; att <= 8; att++) {
        const b = await api('/repos/' + OWNER + '/' + DST + '/git/blobs', 'POST', { content: buf.toString('base64'), encoding: 'base64' });
        if (b.s === 201) { tree[i] = { path: rel, mode: '100644', type: 'blob', sha: b.d.sha }; okN++; await sleep(250); break; }
        const is429 = /rate limit|secondary rate|abuse/i.test(JSON.stringify(b.d));
        if (att === 8) console.log('blob fail', rel, b.s, JSON.stringify(b.d).slice(0, 120));
        await sleep((is429 ? 8000 : 2000) * att);
      }
      if (okN && okN % 20 === 0) console.log('blobs', okN + '/' + files.length);
    }
  }
  await Promise.all(Array.from({ length: 2 }, worker));
  const missing = tree.filter(x => !x);
  if (missing.length) { console.log('BLOBS_INCOMPLETE', missing.length); process.exit(1); }
  console.log('blobs all ok:', okN);
  // 4) tree
  const tr = await api('/repos/' + OWNER + '/' + DST + '/git/trees', 'POST', { tree });
  if (tr.s !== 201) { console.log('tree fail', tr.s, JSON.stringify(tr.d).slice(0, 300)); process.exit(1); }
  console.log('tree:', tr.d.sha);
  // 5) commit
  const cm = await api('/repos/' + OWNER + '/' + DST + '/git/commits', 'POST', { message: 'aidax.cn 快照（v271 干净仓库：单提交、无历史、不含 audio/）', tree: tr.d.sha, parents: [parent] });
  if (cm.s !== 201) { console.log('commit fail', cm.s, JSON.stringify(cm.d).slice(0, 300)); process.exit(1); }
  console.log('commit:', cm.d.sha);
  // 6) ref
  const up = await api('/repos/' + OWNER + '/' + DST + '/git/refs/heads/main', 'PATCH', { sha: cm.d.sha, force: false });
  if (up.s !== 200) { console.log('ref update fail', up.s, JSON.stringify(up.d).slice(0, 300)); process.exit(1); }
  console.log('main ->', up.d.object.sha);
  fs.writeFileSync('/tmp/v271_fresh/fresh_commit.json', JSON.stringify({ repo: OWNER + '/' + DST, commit: cm.d.sha, tree: tr.d.sha, files: files.length }, null, 2));
  console.log('FRESH_DONE');
})();
