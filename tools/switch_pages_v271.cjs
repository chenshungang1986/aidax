#!/usr/bin/env node
/* v271 收尾：把 aidax.cn 的 Pages 从「模板派生仓（仍暴露旧对象）」切到全新独立仓（无历史快照）。
 * 步骤：旧仓改名 aidax-tmpl-20261216 → 新仓改名 aidax → 删旧 Pages → 新仓开 Pages → 设 cname。
 * 之后用 --poll 轮询证书/站点，直到 https://aidax.cn/ 200。
 * 用法：node tools/switch_pages_v271.cjs [--switch|--poll|--verify]
 */
const fs = require('fs'), https = require('https'), path = require('path');
const env = {}; fs.readFileSync(path.join(__dirname, '..', '.env'), 'utf8').split('\n').forEach(l => { const m = l.match(/^([A-Z0-9_]+)=(.*)$/); if (m) env[m[1]] = m[2].trim(); });
const OWNER = 'chenshungang1986', OLD = 'aidax', TMP = 'aidax-tmpl-20261216', FRESH = 'aidax-next-20261217';
const sleep = ms => new Promise(r => setTimeout(r, ms));
function api(ep, method = 'GET', body = null) {
  return new Promise((res) => {
    const opt = { hostname: 'api.github.com', path: ep, method, headers: { Authorization: 'Bearer ' + env.GH_TOKEN, 'User-Agent': 'aidax-v271-switch', Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } };
    let d = null;
    if (body) { d = JSON.stringify(body); opt.headers['Content-Type'] = 'application/json'; opt.headers['Content-Length'] = Buffer.byteLength(d); }
    const r = https.request(opt, x => { let s = ''; x.on('data', c => s += c); x.on('end', () => { try { res({ s: x.statusCode, d: JSON.parse(s) }); } catch (e) { res({ s: x.statusCode, d: s }); } }); });
    r.on('error', e => res({ s: 0, d: String(e.message) })); r.setTimeout(60000, () => r.destroy(new Error('timeout'))); if (d) r.write(d); r.end();
  });
}
function get(url, method = 'GET') {
  return new Promise((res) => {
    const u = new URL(url);
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers: { 'User-Agent': 'aidax-v271-switch' } }, x => { let n = 0; let head = {}; x.on('data', c => n += c.length); x.on('end', () => res({ s: x.statusCode, n, loc: x.headers.location || '', cache: x.headers['x-cache'] || x.headers['cf-cache-status'] || '' })); });
    r.on('error', e => res({ s: 0, n: 0, err: String(e.code || e.message) })); r.setTimeout(25000, () => r.destroy(new Error('timeout'))); r.end();
  });
}
const mode = process.argv.includes('--switch') ? 'switch' : process.argv.includes('--verify') ? 'verify' : 'poll';

(async () => {
  if (mode === 'switch') {
    // 0) 旧仓恢复成 aidax（若上次出错留下中间态）—— 这里只做正向切换
    let a = await api('/repos/' + OWNER + '/' + OLD);
    console.log('aidax repo now:', a.s, a.d.full_name, 'id=' + a.d.id, 'sizeKB=' + a.d.size);
    if (a.d.full_name === OWNER + '/aidax' && a.d.id !== 1499988160) {
      let r1 = await api('/repos/' + OWNER + '/' + OLD, 'PATCH', { name: TMP });
      console.log('rename aidax ->', r1.s, (r1.d && (r1.d.full_name || r1.d.message)) || '');
      if (r1.s !== 200) { console.log('ABORT rename old failed'); process.exit(1); }
      await sleep(2000);
    }
    let r2 = await api('/repos/' + OWNER + '/' + FRESH, 'PATCH', { name: OLD });
    console.log('rename fresh -> aidax:', r2.s, (r2.d && (r2.d.full_name || r2.d.message)) || '');
    if (r2.s !== 200) { console.log('ABORT rename fresh failed'); process.exit(1); }
    await sleep(2000);
    // 删旧仓 Pages
    let pgOld = await api('/repos/' + OWNER + '/' + TMP + '/pages');
    if (pgOld.s === 200) { let del = await api('/repos/' + OWNER + '/' + TMP + '/pages', 'DELETE'); console.log('DELETE old pages:', del.s); await sleep(2000); }
    // 新仓开 Pages
    let pg = await api('/repos/' + OWNER + '/' + OLD + '/pages', 'POST', { source: { branch: 'main', path: '/' }, build_type: 'legacy' });
    console.log('POST new pages:', pg.s, JSON.stringify(pg.d).slice(0, 220));
    if (pg.s !== 201 && pg.s !== 409) { console.log('ABORT pages create failed'); process.exit(1); }
    let put = await api('/repos/' + OWNER + '/' + OLD + '/pages', 'PUT', { cname: 'aidax.cn', https_enforced: false });
    console.log('PUT cname:', put.s, JSON.stringify({ cname: put.d.cname, status: put.d.status, cert: put.d.https_certificate }).slice(0, 200));
    process.exit(0);
  }
  if (mode === 'poll') {
    for (let i = 0; i < 40; i++) {
      const p = await api('/repos/' + OWNER + '/' + OLD + '/pages');
      const h = await get('https://aidax.cn/?t=' + Date.now());
      const hp = await get('http://aidax.cn/?t=' + Date.now());
      console.log(new Date().toISOString().slice(11, 19), 'cname=' + p.d.cname, 'status=' + p.d.status, 'cert=' + (p.d.https_certificate && p.d.https_certificate.state), 'https=' + h.s + '/' + h.n, 'http=' + hp.s);
      if (p.d.cname === 'aidax.cn' && p.d.status === 'built' && p.d.https_certificate && p.d.https_certificate.state === 'approved' && h.s === 200) { console.log('PAGES_READY'); break; }
      await sleep(15000);
    }
    process.exit(0);
  }
  if (mode === 'verify') {
    const P = '52590660f9f1c011847e154403cff836adff1eb5';
    const checks = [
      'https://aidax.cn/?t=' + Date.now(), 'https://aidax.cn/app.html?t=' + Date.now(), 'https://aidax.cn/js/app.v196.js?t=' + Date.now(),
      'https://aidax.cn/course_hr_deep.html?t=' + Date.now(), 'https://aidax.cn/js/course_auth.v270.js?t=' + Date.now(),
      'https://raw.githubusercontent.com/chenshungang1986/aidax/' + P + '/js/course_hr_deep.v5.js?cb=' + Date.now(),
      'https://raw.githubusercontent.com/chenshungang1986/aidax/' + P + '/audio/hr_deep/M0U1_0.m4a?cb=' + Date.now(),
      'https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@' + P + '/js/course_hr_deep.v5.js',
      'https://api.github.com/repos/chenshungang1986/aidax/commits/' + P
    ];
    for (const u of checks) { const r = await get(u); console.log(r.s, r.n, u.replace(/\?.*$/, '').slice(0, 110)); }
    process.exit(0);
  }
})();
