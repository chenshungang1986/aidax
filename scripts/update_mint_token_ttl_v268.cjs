#!/usr/bin/env node
/* v268：把 mint_token 签发的 JWT 有效期从 1h 调到 12h（与前端会话 12h 对齐）
 * 原因：课程内容改为服务端鉴权后，课程页需携带 JWT 调 aidax_course_content；
 *      原 1h 有效期会让已登录学员 1 小时后刷新课程页被拦（注册/企业/管理员无密码不落地，无法静默续签）。
 * 做法：ack 数据库内现有 mint_token 定义，仅替换 exp := iat + 3600 → iat + 43200，不改其他分支与签名逻辑。
 * 用法：node scripts/update_mint_token_ttl_v268.cjs [--check]
 */
const fs = require('fs'); const path = require('path'); const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
const CHECK = process.argv.includes('--check');
let DB = '';
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/);
  if (m) DB = m[1].replace(/^["']|["']$/g, '');
}
(async () => {
  const c = new Client({ connectionString: DB, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const r = await c.query("select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='mint_token'");
    if (!r.rows.length) throw new Error('mint_token not found');
    const def = r.rows[0].d;
    if (def.includes('exp int := iat + 43200;')) { console.log('already 12h (43200s)'); return; }
    if (!def.includes('exp int := iat + 3600;')) throw new Error('未找到预期的 exp int := iat + 3600');
    const nd = def.replace('exp int := iat + 3600;', 'exp int := iat + 43200; -- v268: JWT 12h，对齐前端会话');
    if (CHECK) { console.log('CHECK OK: will update exp to 43200s'); return; }
    await c.query(nd);
    await c.query("notify pgrst, 'reload schema'");
    console.log('UPDATED mint_token exp -> iat + 43200 (12h)');
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
