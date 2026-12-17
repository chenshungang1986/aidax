#!/usr/bin/env node
/* v270 音频迁移：把 9 门课当前引用的全部音频（约 5040 个 / 848MB）迁入 Supabase Storage 私有桶 aidax-audio
 *
 * 源：公开仓库 chenshungang1986/aidax-audio（main）—— raw.githubusercontent 主源、gcore jsdelivr 备源。
 * 目标：私有桶 aidax-audio（public=false），路径保持 audio/... 不变。
 * 可断点续跑：先查 storage.objects 已有对象（size 相同跳过），进度落 review_v270_audio_storage/upload_progress.json。
 * 配额：若 Storage 拒收（413 / quota exceeded）→ 立即中止并打印 QUOTA_BLOCKED（不升级套餐）。
 *
 * 用法：node scripts/migrate_audio_storage_v270.cjs [--check] [--concurrency=8] [--limit=N]
 */
const fs = require('fs'); const path = require('path'); const https = require('https');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'review_v270_audio_storage');
const PROGRESS = path.join(OUT, 'upload_progress.json');
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const i = line.indexOf('='); if (i > 0 && !line.trim().startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
const REF = 'nyqiwjwzbpnepamldqto';
const BUCKET = 'aidax-audio';
const CHECK = process.argv.includes('--check');
const ARG = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? Number(a.split('=')[1]) : d; };
const CONC = ARG('concurrency', 24);
const LIMIT = ARG('limit', 0);

function request(url, { method = 'GET', headers = {}, body = null, binary = false, timeout = 90000 } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers }, x => {
      const chunks = []; x.on('data', c => chunks.push(c));
      x.on('end', () => { const buf = Buffer.concat(chunks); resolve({ status: x.statusCode, headers: x.headers, buf, text: binary ? '' : buf.toString() }); });
    });
    r.on('error', reject); r.setTimeout(timeout, () => r.destroy(new Error('timeout')));
    if (body) r.write(body); r.end();
  });
}
async function serviceKey() {
  const r = await request(`https://api.supabase.com/v1/projects/${REF}/api-keys?reveal=true`, { headers: { Authorization: 'Bearer ' + env.SUPABASE_ACCESS_TOKEN } });
  const arr = JSON.parse(r.text);
  const k = arr.find(x => x.name === 'service_role');
  if (!k || !k.api_key) throw new Error('无法获取 service_role key');
  return k.api_key;
}
function mimeOf(p) {
  if (/\.m4a$/i.test(p)) return 'audio/mp4';
  if (/\.mp3$/i.test(p)) return 'audio/mpeg';
  if (/\.ogg$/i.test(p)) return 'audio/ogg';
  if (/\.wav$/i.test(p)) return 'audio/wav';
  return 'application/octet-stream';
}
async function refsFromDb() {
  const c = new Client({ connectionString: env.AIDAX_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const rows = (await c.query('select slug, content from public.course_payloads order by slug')).rows;
    const set = new Set();
    for (const r of rows) {
      const re = /"(audio\/[^"]+\.(?:m4a|mp3|wav|ogg))"/g; let m;
      while ((m = re.exec(r.content))) set.add(m[1]);
    }
    return [...set].sort();
  } finally { await c.end(); }
}
async function remoteObjects() {
  const c = new Client({ connectionString: env.AIDAX_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const rows = (await c.query(`select name, (metadata->>'size')::bigint as size from storage.objects where bucket_id=$1`, [BUCKET])).rows;
    const m = new Map(); rows.forEach(r => m.set(r.name, Number(r.size)));
    return m;
  } finally { await c.end(); }
}
async function audioTree() {
  const cache = '/tmp/audio_tree_v270.json';
  if (fs.existsSync(cache) && !process.argv.includes('--fresh-tree')) {
    const t = JSON.parse(fs.readFileSync(cache, 'utf8'));
    return { map: new Map(t), sha: null };
  }
  const repo = await request('https://api.github.com/repos/chenshungang1986/aidax-audio', { headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'aidax-v270' } });
  const rj = JSON.parse(repo.text);
  const sha = rj.default_branch;
  const t = await request(`https://api.github.com/repos/chenshungang1986/aidax-audio/git/trees/${sha}?recursive=1`, { headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'aidax-v270' } });
  const tj = JSON.parse(t.text);
  if (tj.truncated) throw new Error('tree truncated');
  const blobs = tj.tree.filter(x => x.type === 'blob');
  fs.writeFileSync(cache, JSON.stringify(blobs.map(b => [b.path, b.size])));
  return { map: new Map(blobs.map(b => [b.path, b.size])), sha: null };
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const refs = await refsFromDb();
  const { map: tree } = await audioTree();
  const existing = await remoteObjects();
  const missingInTree = refs.filter(p => !tree.has(p));
  const expectedBytes = refs.reduce((a, p) => a + (tree.get(p) || 0), 0);
  console.log('refs', refs.length, 'expectedBytes', (expectedBytes / 1048576).toFixed(1) + 'MB', 'missingInTree', missingInTree.length, 'bucketObjects', existing.size);
  if (CHECK) {
    let have = 0, haveBytes = 0; const bad = [];
    for (const p of refs) { const s = existing.get(p); if (s !== undefined && s === tree.get(p)) { have++; haveBytes += s; } else bad.push(p); }
    console.log((bad.length === 0 ? 'BUCKET_OK ' : 'BUCKET_INCOMPLETE ') + have + '/' + refs.length + ' ' + (haveBytes / 1048576).toFixed(1) + 'MB' + (bad.length ? ' missing sample=' + bad.slice(0, 5).join(',') : ''));
    if (bad.length) process.exitCode = 2;
    return;
  }
  if (missingInTree.length) throw new Error('引用文件在音频仓库不存在: ' + missingInTree.slice(0, 5).join(','));
  const sr = await serviceKey();

  let progress = { done: {}, failed: {}, startedAt: new Date().toISOString() };
  if (fs.existsSync(PROGRESS)) { try { progress = JSON.parse(fs.readFileSync(PROGRESS, 'utf8')); } catch (e) {} }
  const todo = [];
  for (const p of refs) {
    const sz = tree.get(p);
    if (existing.get(p) === sz) { progress.done[p] = sz; continue; }
    todo.push([p, sz]);
  }
  console.log('already in bucket', refs.length - todo.length, 'to upload', todo.length, 'concurrency', CONC);
  if (todo.length) {
    const t0 = Date.now();
    let idx = 0, ok = 0, fail = 0, bytes = 0; let quotaBlocked = false;
    const save = () => { try { progress.updatedAt = new Date().toISOString(); fs.writeFileSync(PROGRESS, JSON.stringify(progress)); } catch (e) {} };
    async function one(p, sz) {
      const dest = `${SB}/storage/v1/object/${BUCKET}/${p.split('/').map(encodeURIComponent).join('/')}`;
      let lastErr = '';
      // 本地仓库留有非 p1split 音频副本（约 3186 个）：优先本地读，省网络下载；p1split 走远端备用源
      let localBuf = null;
      try { const lp = path.join(ROOT, p); if (fs.existsSync(lp) && fs.statSync(lp).size === sz) localBuf = fs.readFileSync(lp); } catch (e) {}
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          let buf = localBuf;
          if (!buf) {
            const srcs = [
              `https://gcore.jsdelivr.net/gh/chenshungang1986/aidax-audio@main/${p}`,
              `https://raw.githubusercontent.com/chenshungang1986/aidax-audio/main/${p.split('/').map(encodeURIComponent).join('/')}`
            ];
            const dl = await request(srcs[attempt % 2], { binary: true, timeout: 120000 });
            if (dl.status !== 200 || dl.buf.length !== sz) throw new Error('src ' + dl.status + ' len=' + dl.buf.length + ' want=' + sz);
            buf = dl.buf;
          }
          const up = await request(dest, { method: 'POST', headers: { apikey: sr, Authorization: 'Bearer ' + sr, 'Content-Type': mimeOf(p), 'x-upsert': 'true', 'Cache-Control': 'max-age=3600' }, body: buf, timeout: 120000 });
          if (up.status === 413 || /quota|exceed|limit|too large|storage/i.test(up.text && up.status >= 400 ? up.text : '')) {
            if (up.status !== 200) { const e = new Error('QUOTA_OR_LIMIT ' + up.status + ' ' + up.text.slice(0, 160)); e.quota = true; throw e; }
          }
          if (up.status !== 200) throw new Error('up ' + up.status + ' ' + up.text.slice(0, 120));
          progress.done[p] = sz; delete progress.failed[p];
          ok++; bytes += sz;
          return;
        } catch (e) {
          lastErr = e.message || String(e);
          if (e.quota) { quotaBlocked = true; throw e; }
          await new Promise(r => setTimeout(r, 400 * (attempt + 1)));
        }
      }
      fail++; progress.failed[p] = lastErr;
      if (fail <= 10) console.log('FAIL', p, lastErr);
    }
    const list = LIMIT ? todo.slice(0, LIMIT) : todo;
    async function worker() {
      while (true) {
        if (quotaBlocked) return;
        const i = idx++; if (i >= list.length) return;
        const [p, sz] = list[i];
        try { await one(p, sz); } catch (e) { quotaBlocked = true; console.log('ABORT:', e.message); return; }
        if ((ok + fail) % 10 === 0) {
          const el = (Date.now() - t0) / 1000;
          console.log(`progress ${ok + fail}/${list.length} ok=${ok} fail=${fail} ${(bytes / 1048576).toFixed(1)}MB ${el.toFixed(0)}s ${(bytes / 1048576 / el).toFixed(1)}MB/s`);
          save();
        }
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));
    save();
    console.log(`UPLOAD_END ok=${ok} fail=${fail} bytes=${(bytes / 1048576).toFixed(1)}MB elapsed=${((Date.now() - t0) / 1000).toFixed(0)}s` + (quotaBlocked ? ' QUOTA_BLOCKED' : ''));
    if (quotaBlocked) process.exitCode = 3;
  }
  const after = await remoteObjects();
  let have = 0, haveBytes = 0;
  for (const p of refs) { if (after.get(p) === tree.get(p)) { have++; haveBytes += after.get(p); } }
  console.log('VERIFY', have + '/' + refs.length, (haveBytes / 1048576).toFixed(1) + 'MB', (have === refs.length ? 'ALL_PRESENT' : 'INCOMPLETE'));
}
main().catch(e => { console.error('ERR', e.message); process.exit(1); });
