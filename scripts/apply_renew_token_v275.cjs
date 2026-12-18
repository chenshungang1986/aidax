#!/usr/bin/env node
/* v275 登录态延长：aidax_renew_token(p_jwt) 宽限期 30 天 → 90 天，并加 180 天绝对上限（幂等，支持 --check）
 *
 * 规则（行业通用「短期凭证 + 滑动续期 + 绝对上限」）：
 *   - 访问凭证有效期仍为 12h（mint_token 不变），每次活跃自动滑动续期；
 *   - 滑动窗口 90 天：到期后 90 天内打开仍可续期（即连续 90 天不访问才要求重新登录）；
 *   - 绝对上限 180 天：自首次登录（auth_time，首次续期时由旧 iat 固化）起最多 180 天，到期必须重新登录；
 *   - 身份 claims 原样沿用，只替换时间字段；签名无效 / 超窗口 / 超上限 / 空凭证 → {error}。
 *
 * 用法：node scripts/apply_renew_token_v275.cjs [--check]
 */
const fs = require('fs'); const path = require('path');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
let DB_URL = '';
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/);
  if (m) DB_URL = m[1].replace(/^["']|["']$/g, '');
}
if (!DB_URL) { console.error('缺少 AIDAX_DB_URL'); process.exit(1); }
const CHECK = process.argv.includes('--check');

const FN = `
create or replace function public.aidax_renew_token(p_jwt text)
returns jsonb
language plpgsql
security definer
set search_path to 'public', 'aidax_private', 'extensions'
as $function$
declare
  secret text := (select val from aidax_private.secrets where key = 'jwt');
  hdr text := '{"alg":"HS256","typ":"JWT"}';
  url text := 'https://nyqiwjwzbpnepamldqto.supabase.co';
  iat int := extract(epoch from now())::int;
  exp int := iat + 43200;          -- 短期访问凭证 12h（每次滑动续期重置）
  grace int := 90 * 86400;         -- v275：到期后 90 天内仍可续期（= 连续 90 天不活跃才失效）
  max_life int := 180 * 86400;     -- v275：自首次登录起最长 180 天（绝对上限）
  parts text[];
  hb text; pb text; sg text; want text; pl text;
  payload jsonb; claims jsonb; hdr_b64 text; nb text;
  old_exp int; old_iat int; auth_t bigint;
begin
  if secret is null then
    return jsonb_build_object('error','server not configured');
  end if;
  if p_jwt is null or length(p_jwt) < 20 then
    return jsonb_build_object('error','缺少登录凭证');
  end if;

  parts := string_to_array(p_jwt, '.');
  if array_length(parts, 1) <> 3 then
    return jsonb_build_object('error','登录凭证格式不正确');
  end if;
  hb := parts[1]; pb := parts[2]; sg := parts[3];

  -- 1) 验签：必须由本服务私钥签出
  want := aidax_hmac(secret, hb || '.' || pb);
  if sg is null or length(sg) <> length(want) or sg <> want then
    return jsonb_build_object('error','登录凭证无效');
  end if;

  -- 2) 解码 claims（base64url）
  begin
    pl := convert_from(decode(translate(pb, '-_', '+/') || repeat('=', (4 - (length(pb) % 4)) % 4), 'base64'), 'utf8');
    payload := pl::jsonb;
  exception when others then
    return jsonb_build_object('error','登录凭证解析失败');
  end;
  if payload is null or jsonb_typeof(payload) <> 'object' then
    return jsonb_build_object('error','登录凭证解析失败');
  end if;

  -- 3) 只认本服务签发的租户令牌
  if coalesce(payload ->> 'aud','') <> 'authenticated'
     or coalesce(payload ->> 'iss','') <> url || '/auth/v1'
     or coalesce(payload ->> 'app_role','') not in ('admin','ent','learner') then
    return jsonb_build_object('error','登录凭证无效');
  end if;
  begin
    old_exp := coalesce((payload ->> 'exp')::int, 0);
    old_iat := coalesce((payload ->> 'iat')::int, 0);
  exception when others then
    return jsonb_build_object('error','登录凭证有效期缺失');
  end;
  if old_exp <= 0 then
    return jsonb_build_object('error','登录凭证有效期缺失');
  end if;

  -- 4) 滑动窗口：到期后 90 天内可续；超过则要求重新登录
  if old_exp < iat - grace then
    return jsonb_build_object('error','登录已过期，请重新登录');
  end if;
  if old_iat > iat + 300 then
    return jsonb_build_object('error','登录凭证时间异常');
  end if;

  -- 5) 绝对上限：首次登录时间 auth_time（老令牌没有则取本次旧 iat），最多 180 天
  begin
    auth_t := coalesce((payload ->> 'auth_time')::bigint, old_iat);
  exception when others then
    auth_t := old_iat;
  end;
  if auth_t is null or auth_t <= 0 or auth_t > old_iat then
    auth_t := old_iat;
  end if;
  if iat - auth_t > max_life then
    return jsonb_build_object('error','登录已超过最长有效期，请重新登录');
  end if;

  -- 6) 沿用原身份 claims，仅替换时间字段（保留 auth_time），重新签发 12h 新令牌
  claims := (payload - 'iat' - 'exp' - 'iss' - 'aud' - 'nbf' - 'auth_time')
            || jsonb_build_object('iss', url || '/auth/v1', 'aud','authenticated', 'iat', iat, 'exp', exp, 'auth_time', auth_t);
  hdr_b64 := aidax_b64url(convert_to(hdr,'utf8'));
  nb := aidax_b64url(convert_to(claims::text,'utf8'));
  return jsonb_build_object(
    'jwt', hdr_b64 || '.' || nb || '.' || aidax_hmac(secret, hdr_b64 || '.' || nb),
    'claims', claims
  );
end $function$;
revoke all on function public.aidax_renew_token(text) from public;
grant execute on function public.aidax_renew_token(text) to anon, authenticated, service_role;
comment on function public.aidax_renew_token(text) is 'v275 登录凭证滑动续期：验签旧 JWT（过期 90 天内可续，自首次登录起最长 180 天），沿用身份 claims 重新签发 12h 新令牌';
`;

(async () => {
  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!CHECK) {
      await c.query(FN);
      await c.query("notify pgrst, 'reload schema'");
      console.log('DDL OK: public.aidax_renew_token(text) v275');
    }
    const r = await c.query("select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='aidax_renew_token'");
    if (!r.rows.length) throw new Error('未找到 aidax_renew_token');
    const def = r.rows[0].d;
    if (!def.includes('iat + 43200') || !def.includes('90 * 86400') || !def.includes('180 * 86400') || !def.includes('auth_time')) throw new Error('函数定义不符合 v275 预期');
    const g = await c.query("select has_function_privilege('anon','public.aidax_renew_token(text)','EXECUTE') as a, has_function_privilege('authenticated','public.aidax_renew_token(text)','EXECUTE') as b");
    console.log((g.rows[0].a && g.rows[0].b ? 'OK  ' : 'BAD ') + 'aidax_renew_token 12h + 90d grace + 180d max life, anon=' + g.rows[0].a + ' authenticated=' + g.rows[0].b);
    if (CHECK) return;

    // 行为自检：手工签令牌（用库内私钥）
    const crypto = require('crypto');
    const sec = (await c.query("select val from aidax_private.secrets where key='jwt'")).rows[0].val;
    const b64u = b => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
    const sign = p => { const body = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' })) + '.' + b64u(JSON.stringify(p)); return body + '.' + b64u(crypto.createHmac('sha256', sec).update(body).digest()); };
    const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
    const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
    const call = async (path2, body) => {
      const res = await fetch(SB + '/rest/v1/rpc/' + path2, { method: 'POST', headers: { 'Content-Type': 'application/json', 'apikey': ANON, 'Authorization': 'Bearer ' + ANON }, body: JSON.stringify(body) });
      return { status: res.status, json: await res.json().catch(() => null) };
    };
    const now = Math.floor(Date.now() / 1000);
    const base = { role: 'authenticated', app_role: 'learner', company: '自检公司', companyId: '', owner: 'guest:自检公司:13800138000:v275t', iss: SB + '/auth/v1', aud: 'authenticated' };
    const mk = (expOff, iatOff, authTime) => sign(Object.assign({}, base, { iat: now + iatOff, exp: now + expOff }, authTime ? { auth_time: authTime } : {}));

    const t89 = mk(-89 * 86400, -89 * 86400 - 60);
    let rn = await call('aidax_renew_token', { p_jwt: t89 });
    if (rn.status !== 200 || !rn.json || !rn.json.jwt) throw new Error('89 天过期续期失败: ' + JSON.stringify(rn).slice(0, 200));
    const c1 = JSON.parse(Buffer.from(rn.json.jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    if (c1.exp - c1.iat !== 43200 || c1.auth_time !== (now - 89 * 86400 - 60)) throw new Error('89 天续期 claims 异常: ' + JSON.stringify(c1).slice(0, 200));
    const t91 = mk(-91 * 86400, -91 * 86400 - 60);
    const r91 = await call('aidax_renew_token', { p_jwt: t91 });
    if (!r91.json || r91.json.jwt || !r91.json.error) throw new Error('91 天过期未被拒: ' + JSON.stringify(r91).slice(0, 200));
    const tAbs = mk(3600, -3600, now - 181 * 86400);
    const rAbs = await call('aidax_renew_token', { p_jwt: tAbs });
    if (!rAbs.json || rAbs.json.jwt || !rAbs.json.error || !/最长有效期/.test(rAbs.json.error)) throw new Error('180 天绝对上限未生效: ' + JSON.stringify(rAbs).slice(0, 200));
    console.log('SELFTEST OK: 过期 89 天可续（auth_time 固化，12h 新令牌）/ 91 天拒（' + r91.json.error + '）/ 181 天拒（' + rAbs.json.error + '）');
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
