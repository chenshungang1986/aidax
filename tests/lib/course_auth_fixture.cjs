/* v268 测试夹具：为在线端到端测试临时开通一个游客身份（用完即删）
 * 仅在本地测试运行时使用 .env 的 AIDAX_DB_URL 直连数据库；不向仓库写入任何长期有效凭据。
 * 返回：{ owner, session, jwt, redeem, cleanup() }
 */
const fs = require('fs'); const path = require('path'); const https = require('https');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..', '..');
const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
const HOST = 'nyqiwjwzbpnepamldqto.supabase.co';

function dbUrl() {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/);
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  throw new Error('缺少 AIDAX_DB_URL');
}
function rpc(name, body) {
  return new Promise((resolve, reject) => {
    const d = JSON.stringify(body);
    const r = https.request({ hostname: HOST, path: '/rest/v1/rpc/' + name, method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON, 'Content-Length': Buffer.byteLength(d) } },
      x => { let s = ''; x.on('data', c => s += c); x.on('end', () => { try { resolve(JSON.parse(s)); } catch { resolve({ raw: s }); } }); });
    r.on('error', reject); r.write(d); r.end();
  });
}

async function provision() {
  const c = new Client({ connectionString: dbUrl(), ssl: { rejectUnauthorized: false } });
  await c.connect();
  let code;
  try {
    const r = await c.query('select code from redeem_codes order by created_at asc limit 1');
    if (r.rows.length) code = r.rows[0].code;
    else {
      code = 'ADX-T-V268-TEST';
      await c.query("insert into redeem_codes(code,tier,days,max_uses,active,note) values ($1,'trial',14,0,true,'v268 e2e fixture') on conflict (code) do nothing", [code]);
    }
    const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
    const owner = 'guest:v268test:13800138000:' + suffix;
    await c.query(
      'insert into redeem_activations(owner_key,code,tier,expires_at) values ($1,$2,$3,now()+interval \'2 hours\') on conflict (owner_key,code) do update set expires_at=excluded.expires_at, tier=excluded.tier',
      [owner, code, 'standard']
    );
    const m = await rpc('mint_token', { p_type: 'guest', p_owner: owner, p_company: 'v268test', p_phone: '13800138000' });
    if (!m || !m.jwt) { await c.query('delete from redeem_activations where owner_key=$1', [owner]); await c.end(); throw new Error('mint_token 失败: ' + JSON.stringify(m).slice(0, 120)); }
    const session = { user: '测试学员', name: '测试学员', role: 'learner', loginType: 'guest', company: 'v268test', phone: '13800138000', loginId: suffix, verified: true, timestamp: Date.now() };
    const redeem = { owner: owner, tier: 'standard', expiresAt: new Date(Date.now() + 2 * 3600 * 1000).toISOString(), days: 14, code: code, daysLeft: 1 };
    let cleaned = false;
    async function cleanup() {
      if (cleaned) return; cleaned = true;
      try { await c.query('delete from redeem_activations where owner_key=$1 and code=$2', [owner, code]); } catch (e) {}
      try { await c.end(); } catch (e) {}
    }
    return { owner, session, jwt: m.jwt, redeem, cleanup };
  } catch (e) {
    try { await c.end(); } catch (_) {}
    throw e;
  }
}

async function mintGuestNoEntitlement() {
  const suffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  const owner = 'guest:v268none:13800138001:' + suffix;
  const m = await rpc('mint_token', { p_type: 'guest', p_owner: owner, p_company: 'v268none', p_phone: '13800138001' });
  if (!m || !m.jwt) throw new Error('mint_token 失败: ' + JSON.stringify(m).slice(0, 120));
  const session = { user: '未开通学员', name: '未开通学员', role: 'learner', loginType: 'guest', company: 'v268none', phone: '13800138001', loginId: suffix, verified: true, timestamp: Date.now() };
  return { owner, session, jwt: m.jwt };
}

module.exports = { provision, mintGuestNoEntitlement };
