#!/usr/bin/env node
/* 批量推送配音到站点仓库（站内备用线路）。
   为什么不用 push_gitdata.cjs：那脚本一次一个文件、一次一个 commit，
   549 段音频会产生 549 个提交且每个都跑 7 秒核验，接近一小时。

   这里：分批（默认 100 个/批）建 blob → 建 tree → commit → 更新 ref。
   GitHub 对内容创建请求有二级限流（约 80 次/分钟），所以顺序执行 + 节流 +
   403 退避；分批提交保证中途被限流时已完成的部分不会白费，重跑可跳过。

   用法：
     node tools/push_audio_bulk.cjs <本地目录> <仓库内目录> [提交信息] [批大小]
*/
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const LOCAL_DIR = path.join(ROOT, process.argv[2] || 'audio/fde_internal_deep_clone');
const REPO_DIR = (process.argv[3] || process.argv[2] || 'audio/fde_internal_deep_clone').replace(/\/+$/, '');
const MSG = process.argv[4] || '音频站内备用线路：FDE 企业内部版 549 段真人配音';
const BATCH = Math.max(1, Number(process.argv[5]) || 100);

const TOKEN = process.env.GH_TOKEN || '';
if (!TOKEN) { console.error('未设置 GH_TOKEN 环境变量'); process.exit(1); }
const REPO = 'chenshungang1986/aidax';
const BRANCH = 'main';
/* GitHub 二级限流约 80 次内容创建/分钟；顺序 + 780ms 间隔 ≈ 77 次/分钟 */
const GAP_MS = 780;
let lastBlobAt = 0;

function api(ep, method = 'GET', body = null) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const opt = {
      hostname: 'api.github.com', path: ep, method,
      headers: {
        Authorization: `Bearer ${TOKEN}`,
        'User-Agent': 'aidax-audio-bulk',
        Accept: 'application/vnd.github+json',
      },
    };
    if (payload) {
      opt.headers['Content-Type'] = 'application/json';
      opt.headers['Content-Length'] = Buffer.byteLength(payload);
    }
    const req = https.request(opt, res => {
      let d = '';
      res.on('data', c => d += c);
      res.on('end', () => {
        const headers = res.headers || {};
        try { resolve({ status: res.statusCode, headers, data: JSON.parse(d) }); }
        catch { resolve({ status: res.statusCode, headers, data: d }); }
      });
    });
    req.setTimeout(180000, () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const gitBlobSha1 = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');

/* 限流退避：优先用 Retry-After，否则指数退避 20s 起，最多 8 次 */
async function createBlob(name, buf) {
  const want = gitBlobSha1(buf);
  for (let attempt = 0; attempt < 8; attempt++) {
    const gap = GAP_MS - (Date.now() - lastBlobAt);
    if (gap > 0) await sleep(gap);
    lastBlobAt = Date.now();
    const r = await api(`/repos/${REPO}/git/blobs`, 'POST', {
      content: buf.toString('base64'), encoding: 'base64',
    });
    if (r.status === 201) {
      if (r.data.sha !== want) throw new Error(`blob sha 不符 ${String(r.data.sha).slice(0, 8)} vs ${want.slice(0, 8)}`);
      return r.data.sha;
    }
    if (r.status === 403 || r.status === 429) {
      const ra = Number(r.headers['retry-after']);
      const wait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(60000, 20000 * (attempt + 1));
      console.log(`  ⏳ 限流（${r.status}），等待 ${Math.round(wait / 1000)}s 后重试 ${name}`);
      await sleep(wait);
      continue;
    }
    throw new Error(`HTTP ${r.status} ${JSON.stringify(r.data).slice(0, 120)}`);
  }
  throw new Error('限流重试 8 次仍失败');
}

async function head() {
  const ref = await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`);
  if (ref.status !== 200) throw new Error('取 ref 失败: ' + ref.status);
  const commitSha = ref.data.object.sha;
  const cmt = await api(`/repos/${REPO}/git/commits/${commitSha}`);
  if (cmt.status !== 200) throw new Error('取 commit 失败: ' + cmt.status);
  return { commitSha, treeSha: cmt.data.tree.sha };
}

/* 读远端已有 blob，跳过内容一致的文件（断点续传的关键） */
async function remoteBlobs(treeSha) {
  const map = new Map();
  const r = await api(`/repos/${REPO}/git/trees/${treeSha}?recursive=1`);
  if (r.status === 200 && Array.isArray(r.data.tree)) {
    r.data.tree.forEach(e => { if (e.type === 'blob') map.set(e.path, e.sha); });
  }
  return map;
}

async function commitBatch(entries) {
  const h = await head();
  const tree = await api(`/repos/${REPO}/git/trees`, 'POST', { base_tree: h.treeSha, tree: entries });
  if (tree.status !== 201) throw new Error('建 tree 失败: ' + tree.status + ' ' + JSON.stringify(tree.data).slice(0, 200));
  const cm = await api(`/repos/${REPO}/git/commits`, 'POST', { message: MSG, tree: tree.data.sha, parents: [h.commitSha] });
  if (cm.status !== 201) throw new Error('建 commit 失败: ' + cm.status + ' ' + JSON.stringify(cm.data).slice(0, 200));
  let upd = await api(`/repos/${REPO}/git/refs/heads/${BRANCH}`, 'PATCH', { sha: cm.data.sha, force: false });
  if (upd.status !== 200) throw new Error('更新 ref 失败: ' + upd.status + ' ' + JSON.stringify(upd.data).slice(0, 200));
  return cm.data.sha;
}

(async () => {
  if (!fs.existsSync(LOCAL_DIR)) { console.error('本地目录不存在:', LOCAL_DIR); process.exit(1); }
  const files = fs.readdirSync(LOCAL_DIR).filter(f => f.endsWith('.m4a')).sort();
  if (!files.length) { console.error('目录内没有 .m4a 文件'); process.exit(1); }
  const totalBytes = files.reduce((n, f) => n + fs.statSync(path.join(LOCAL_DIR, f)).size, 0);
  console.log(`待推送 ${files.length} 个文件，合计 ${(totalBytes / 1024 / 1024).toFixed(1)} MB → ${REPO}:${REPO_DIR}/`);

  const h0 = await head();
  console.log(`基线 commit ${h0.commitSha.slice(0, 7)}`);
  const existing = await remoteBlobs(h0.treeSha);
  console.log(`远端已有 blob ${existing.size} 条`);

  let pushed = 0, skipped = 0;
  for (let start = 0; start < files.length; start += BATCH) {
    const group = files.slice(start, start + BATCH);
    const entries = [];
    for (const name of group) {
      const repoPath = `${REPO_DIR}/${name}`;
      const buf = fs.readFileSync(path.join(LOCAL_DIR, name));
      const want = gitBlobSha1(buf);
      if (existing.get(repoPath) === want) { skipped++; continue; }
      const sha = await createBlob(name, buf);
      entries.push({ path: repoPath, mode: '100644', type: 'blob', sha });
      pushed++;
      if (pushed % 20 === 0) console.log(`  已上传 ${pushed}（跳过 ${skipped}）`);
    }
    if (!entries.length) { console.log(`批 ${start}-${start + group.length - 1}: 全部已存在，跳过提交`); continue; }
    const c = await commitBatch(entries);
    console.log(`批 ${start}~${start + group.length - 1}: 提交 ${c.slice(0, 7)}，本批 ${entries.length} 个文件`);
  }
  console.log(`✅ 完成：新上传 ${pushed}，已存在跳过 ${skipped}`);

  const h1 = await head();
  const now = await remoteBlobs(h1.treeSha);
  const sample = [files[0], files[Math.floor(files.length / 2)], files[files.length - 1]];
  for (const name of sample) {
    const buf = fs.readFileSync(path.join(LOCAL_DIR, name));
    const want = gitBlobSha1(buf);
    const got = now.get(`${REPO_DIR}/${name}`);
    console.log(`  ${got === want ? '✅' : '⚠'} ${name} ${got === want ? 'blob 一致' : 'blob 不符/缺失'}`);
  }
  console.log('DONE');
})().catch(e => { console.error('ERR', e.message); process.exit(2); });
