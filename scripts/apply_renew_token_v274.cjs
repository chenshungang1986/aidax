#!/usr/bin/env node
/* v274 登录凭证滑动续期 RPC：aidax_renew_token(p_jwt)（幂等，支持 --check）
 *
 * 背景：登录时 mint_token 签发的租户 JWT 有效期 12h（v268 起）。到期后：
 *   - 课程页（course_auth*.js）拿旧 JWT 调 aidax_course_content 被 PostgREST 401 拦下 → 显示「登录状态已过期」；
 *   - 主站 app 启动时不会续签（注册/企业/管理员重签要密码，密码不落前端），"回学习中心刷新" 也刷不出新凭证；
 *   - 学员只能退出登录再重登 → 手机上「每次退出之后又要重新登录」。
 *
 * 本函数：校验旧 JWT 签名（本服务私钥）+ 只认本服务签发的租户令牌（iss/aud/app_role），
 *   过期后 30 天内允许滑动续期一次 → 原样沿用身份 claims（app_role/owner/company/companyId/plan/isSub），
 *   只替换 iat/exp 重新签发 12h 新令牌。签名无效 / 超宽限期 → 返回 {error}。
 *   ⚠️ 不改变 mint_token 与任何既有 RPC；不落库、不建表。
 *
 * 用法：node scripts/apply_renew_token_v274.cjs [--check]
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
  exp int := iat + 43200;          -- 与 mint_token 一致：12h
  grace int := 30 * 86400;         -- v274：到期后 30 天内可续期（滑动窗口）
  parts text[];
  hb text; pb text; sg text; want text; pl text;
  payload jsonb; claims jsonb; hdr_b64 text; nb text;
  old_exp int; old_iat int;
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

  -- 4) 宽限期：到期后 30 天内可续；超过则要求重新登录
  if old_exp < iat - grace then
    return jsonb_build_object('error','登录已过期，请重新登录');
  end if;
  if old_iat > iat + 300 then
    return jsonb_build_object('error','登录凭证时间异常');
  end if;

  -- 5) 沿用原身份 claims，仅替换时间字段，重新签发 12h 新令牌
  claims := (payload - 'iat' - 'exp' - 'iss' - 'aud' - 'nbf')
            || jsonb_build_object('iss', url || '/auth/v1', 'aud','authenticated', 'iat', iat, 'exp', exp);
  hdr_b64 := aidax_b64url(convert_to(hdr,'utf8'));
  nb := aidax_b64url(convert_to(claims::text,'utf8'));
  return jsonb_build_object(
    'jwt', hdr_b64 || '.' || nb || '.' || aidax_hmac(secret, hdr_b64 || '.' || nb),
    'claims', claims
  );
end $function$;
revoke all on function public.aidax_renew_token(text) from public;
grant execute on function public.aidax_renew_token(text) to anon, authenticated, service_role;
comment on function public.aidax_renew_token(text) is 'v274 登录凭证滑动续期：验签旧 JWT（过期 30 天内可续），沿用身份 claims 重新签发 12h 新令牌';
`;

(async () => {
  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!CHECK) {
      await c.query(FN);
      await c.query("notify pgrst, 'reload schema'");
      console.log('DDL OK: public.aidax_renew_token(text)');
    }
    const r = await c.query("select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='aidax_renew_token'");
    if (!r.rows.length) throw new Error('未找到 aidax_renew_token');
    const def = r.rows[0].d;
    if (!def.includes('iat + 43200') || !def.includes('30 * 86400')) throw new Error('函数定义不符合预期');
    const g = await c.query("select has_function_privilege('anon','public.aidax_renew_token(text)','EXECUTE') as a, has_function_privilege('authenticated','public.aidax_renew_token(text)','EXECUTE') as b");
    console.log((g.rows[0].a && g.rows[0].b ? 'OK  ' : 'BAD ') + 'aidax_renew_token 12h + 30d grace, anon=' + g.rows[0].a + ' authenticated=' + g.rows[0].b);
    if (CHECK) return;
    // 行为自检（不落库、不依赖前端）：真实 mint 一枚 guest 令牌 → 续期 → 验 claims 保留 & exp 更新
    const SB = 'https://nyqiwjwzbpnepamldqto.supabase.co';
    const ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
    const call = async (path, body, bearer) => {
      const r = await fetch(SB + '/rest/v1/rpc/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'apikey': ANON, 'Authorization': 'Bearer ' + (bearer || ANON) },
        body: JSON.stringify(body)
      });
      return { status: r.status, json: await r.json().catch(() => null) };
    };
    const m = await call('mint_token', { p_type: 'guest', p_company: '续期自检公司', p_phone: '13800138000', p_loginId: 'renewtest', p_owner: 'guest:续期自检公司:13800138000:renewtest' });
    if (!m.json || !m.json.jwt) throw new Error('mint_token 自检失败: ' + JSON.stringify(m).slice(0, 200));
    const rn = await call('aidax_renew_token', { p_jwt: m.json.jwt });
    if (rn.status !== 200 || !rn.json || !rn.json.jwt) throw new Error('renew 自检失败: ' + JSON.stringify(rn).slice(0, 200));
    const claims = JSON.parse(Buffer.from(rn.json.jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
    const ok = claims.app_role === 'learner' && claims.owner === 'guest:续期自检公司:13800138000:renewtest' && claims.exp - claims.iat === 43200 && rn.json.jwt !== m.json.jwt;
    if (!ok) throw new Error('续期 claims 校验失败: ' + JSON.stringify(claims).slice(0, 300));
    const bad = await call('aidax_renew_token', { p_jwt: m.json.jwt.slice(0, -4) + 'AAAA' });
    if (!bad.json || !bad.json.error) throw new Error('篡改令牌未被拒绝: ' + JSON.stringify(bad).slice(0, 200));
    console.log('SELFTEST OK: 续期 claims 保留（owner/app_role）+ 新 exp + 篡改被拒(' + bad.json.error + ')');
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
