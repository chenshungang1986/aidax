#!/usr/bin/env node
/* v270 音频签名网关（SQL 侧）：HMAC 密钥 + 前缀表 + aidax_course_content 追加 audio 票据
 * ---------------------------------------------------------------------------
 * 1) public.aidax_secrets(k,v)：放 AIDAX_AUDIO_HMAC（32 字节随机 hex），RLS 开 + revoke，仅 definer 函数可读；
 *    同时把同一密钥写进 Supabase Secrets（函数环境变量 AIDAX_AUDIO_HMAC 用）与本地 .env（脚本本地自检用）。
 * 2) public.course_audio_prefixes(slug,prefix)：按 9 门课实际 AUDIO 引用推导的最小可区分前缀：
 *      - audio/hr_deep/ 这类整目录 → 目录前缀；
 *      - audio/p1split|patch_join 共享目录 → 再加「文件名前缀 token_」(finance_/newbie_/retail_/auto_)；
 *      - audio/teachers/intro_* 共享老师开篇 → 精确到具体文件名。
 * 3) public.aidax_course_content(p_slug) 在 v268 基础上追加：
 *      audio: { base, ticket: '<slug>.<exp>.<sig>', exp }
 *    sig = hmac_sha256_hex(secret, 'audio:v1:<slug>:<exp>')，exp = now()+6h。
 * 用法：node scripts/apply_audio_gate_v270.cjs [--check]
 */
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const https = require('https');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
const ENV_PATH = path.join(ROOT, '.env');
const env = {};
for (const line of fs.readFileSync(ENV_PATH, 'utf8').split('\n')) {
  const i = line.indexOf('='); if (i > 0 && !line.trim().startsWith('#')) env[line.slice(0, i).trim()] = line.slice(i + 1).trim();
}
const CHECK = process.argv.includes('--check');
const REF = 'nyqiwjwzbpnepamldqto';
const SB = `https://${REF}.supabase.co`;
const GATE_BASE = `${SB}/functions/v1/aidax-audio`;

function request(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const r = https.request({ hostname: u.hostname, path: u.pathname + u.search, method, headers }, x => {
      let d = ''; x.on('data', c => d += c); x.on('end', () => resolve({ status: x.statusCode, text: d }));
    });
    r.on('error', reject); r.setTimeout(60000, () => r.destroy(new Error('timeout')));
    if (body) r.write(body); r.end();
  });
}

function derivePrefixes(content) {
  const re = /"(audio\/[^"]+\.(?:m4a|mp3|wav|ogg))"/g; let m; const out = new Set();
  while ((m = re.exec(content))) {
    const p = m[1]; const parts = p.split('/');
    const dir2 = parts[0] + '/' + parts[1];
    if (dir2 === 'audio/p1split' || dir2 === 'audio/patch_join') {
      out.add(dir2 + '/' + parts[2].split('_')[0] + '_');
    } else if (dir2 === 'audio/teachers') {
      out.add(p);   // 老师开篇音频精确到文件
    } else {
      out.add(dir2 + '/');
    }
  }
  return [...out].sort();
}

const SQL_CONTENT = `
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.aidax_secrets (
  k text primary key,
  v text not null,
  updated_at timestamptz not null default now()
);
alter table public.aidax_secrets enable row level security;
revoke all on table public.aidax_secrets from public, anon, authenticated;
grant select, insert, update on table public.aidax_secrets to service_role;

create table if not exists public.course_audio_prefixes (
  slug text not null,
  prefix text not null,
  primary key (slug, prefix)
);
alter table public.course_audio_prefixes enable row level security;
revoke all on table public.course_audio_prefixes from public, anon, authenticated;
grant select on table public.course_audio_prefixes to service_role;

insert into public.aidax_secrets(k, v) values ('audio_hmac', $SECRET$__SECRET__$SECRET$)
on conflict (k) do update set v = excluded.v, updated_at = now();

delete from public.course_audio_prefixes;
insert into public.course_audio_prefixes(slug, prefix) values __PREFIX_VALUES__;

create or replace function public.aidax_course_content(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_role text := coalesce(aidax_claim('app_role'), '');
  v_owner text := coalesce(aidax_claim('owner'), '');
  v_ok boolean := false;
  v_row public.course_payloads%rowtype;
  v_secret text;
  v_exp bigint;
  v_sig text;
begin
  if v_role in ('admin', 'ent') then
    v_ok := true;
  elsif v_role = 'learner' and v_owner <> '' then
    if exists (
      select 1 from public.redeem_activations ra
      where ra.owner_key = v_owner
        and ra.tier in ('trial', 'standard')
        and ra.expires_at > now()
    ) then
      v_ok := true;
    end if;
  end if;
  if not v_ok then
    return jsonb_build_object('ok', false, 'reason', 'no-entitlement');
  end if;
  select * into v_row from public.course_payloads cp where cp.slug = lower(btrim(coalesce(p_slug, '')));
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  select v into v_secret from public.aidax_secrets where k = 'audio_hmac';
  v_exp := extract(epoch from now())::bigint + 21600;
  if v_secret is not null and length(v_secret) > 0 then
    v_sig := encode(extensions.hmac('audio:v1:' || v_row.slug || ':' || v_exp::text, v_secret, 'sha256'), 'hex');
  end if;
  return jsonb_build_object(
    'ok', true, 'slug', v_row.slug, 'version', v_row.version,
    'bytes', v_row.bytes, 'sha256', v_row.sha256,
    'updated_at', v_row.updated_at, 'content', v_row.content,
    'audio', jsonb_build_object(
      'base', '__GATE_BASE__',
      'ticket', case when v_sig is null then null else v_row.slug || '.' || v_exp::text || '.' || v_sig end,
      'exp', v_exp
    )
  );
end $$;

revoke all on function public.aidax_course_content(text) from public, anon, authenticated;
grant execute on function public.aidax_course_content(text) to authenticated;

notify pgrst, 'reload schema';
`;

function ensureEnvSecret() {
  let secret = env.AIDAX_AUDIO_HMAC || '';
  if (!/^[0-9a-f]{64}$/.test(secret)) {
    secret = crypto.randomBytes(32).toString('hex');
    let txt = fs.readFileSync(ENV_PATH, 'utf8');
    if (!/^AIDAX_AUDIO_HMAC=/m.test(txt)) {
      if (!txt.endsWith('\n')) txt += '\n';
      txt += 'AIDAX_AUDIO_HMAC=' + secret + '\n';
      fs.writeFileSync(ENV_PATH, txt);
    }
    env.AIDAX_AUDIO_HMAC = secret;
    console.log('已生成 AIDAX_AUDIO_HMAC 并写入本地 .env（不打印）');
  }
  return secret;
}

(async () => {
  const c = new Client({ connectionString: env.AIDAX_DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const secret = env.AIDAX_AUDIO_HMAC || ensureEnvSecret();
    const rows = (await c.query('select slug, content from public.course_payloads order by slug')).rows;
    let vals = []; const summary = {};
    for (const r of rows) {
      const pf = derivePrefixes(r.content); summary[r.slug] = pf;
      for (const p of pf) vals.push(`('${r.slug}', '${p}')`);
    }
    if (CHECK) {
      const fn = (await c.query("select pg_get_functiondef('public.aidax_course_content(text)'::regprocedure) d")).rows[0].d;
      const hasAudio = /'audio'/.test(fn) && /extensions\.hmac/.test(fn);
      const pfx = (await c.query('select slug, count(*)::int n from public.course_audio_prefixes group by slug order by slug')).rows;
      const sec = (await c.query("select length(v) len from public.aidax_secrets where k='audio_hmac'")).rows[0];
      console.log('CHECK function.audio=' + hasAudio + ' secretLen=' + (sec && sec.len) + ' prefixes=' + JSON.stringify(pfx));
      if (!hasAudio || !sec || sec.len !== 64 || pfx.length !== 9) process.exitCode = 2;
      return;
    }
    const sql = SQL_CONTENT.replace('__SECRET__', secret).replace('__PREFIX_VALUES__', vals.join(',')).replace('__GATE_BASE__', GATE_BASE);
    await c.query(sql);
    console.log('SQL OK: aidax_secrets + course_audio_prefixes(' + vals.length + ') + aidax_course_content(audio ticket)');
    console.log('prefixes', JSON.stringify(summary, null, 0));
  } finally { await c.end(); }

  // Supabase Secrets（函数环境变量）同步 AIDAX_AUDIO_HMAC
  if (!CHECK) {
    const r = await request(`https://api.supabase.com/v1/projects/${REF}/secrets`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + env.SUPABASE_ACCESS_TOKEN, 'Content-Type': 'application/json' },
      body: JSON.stringify([{ name: 'AIDAX_AUDIO_HMAC', value: env.AIDAX_AUDIO_HMAC }])
    });
    if (r.status >= 300) { console.error('Supabase secret 写入失败', r.status, r.text.slice(0, 200)); process.exitCode = 3; }
    else console.log('Supabase Secret AIDAX_AUDIO_HMAC OK');
  }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
