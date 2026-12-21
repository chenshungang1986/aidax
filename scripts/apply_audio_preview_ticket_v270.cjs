#!/usr/bin/env node
/* v270 补充：试看模式的音频票据（slug_pv）
 * ---------------------------------------------------------------------------
 * 背景：v270 把音频仓与 Storage 桶设为私有后，试看页若沿用旧公开 CDN 地址将无法出声。
 *      为此给试看 RPC `aidax_course_preview` 追加 `audio` 字段：
 *        - 票据 slug 为 `<slug>_pv`，签名规则与正常票据完全相同（网关无需改动）；
 *        - course_audio_prefixes 增加 `<slug>_pv` 行，前缀 = 该课试看内容（preview_content）
 *          里实际引用的音频文件全路径（第 1 个单元用到的 7–13 个文件），逐文件精确匹配，
 *          其余单元音频一律 403 path-not-in-slug。
 * 幂等；支持 --check。
 * 运行：node scripts/apply_audio_preview_ticket_v270.cjs [--check]
 */
const fs = require('fs'); const path = require('path');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
function env(k) {
  for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = line.match(new RegExp('^\\s*' + k + '\\s*=\\s*(.+?)\\s*$'));
    if (m) return m[1].replace(/^["']|["']$/g, '');
  }
  return '';
}
const GW = 'https://nyqiwjwzbpnepamldqto.supabase.co/functions/v1/aidax-audio';
const AUDIO_RE = /"(audio\/[^"\\]+\.(?:m4a|mp3|wav|ogg))"/g;

const FN_SQL = `
CREATE OR REPLACE FUNCTION public.aidax_course_preview(p_slug text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $fn$
declare
  v_row public.course_payloads%rowtype;
  v_secret text;
  v_exp bigint;
  v_sig text;
begin
  select * into v_row from public.course_payloads cp where cp.slug = lower(btrim(coalesce(p_slug, '')));
  if not found or v_row.preview_content is null then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  select v into v_secret from public.aidax_secrets where k = 'audio_hmac';
  v_exp := extract(epoch from now())::bigint + 21600;
  if v_secret is not null and length(v_secret) > 0 then
    v_sig := encode(extensions.hmac('audio:v1:' || v_row.slug || '_pv:' || v_exp::text, v_secret, 'sha256'), 'hex');
  end if;
  return jsonb_build_object(
    'ok', true, 'preview', true, 'slug', v_row.slug, 'version', v_row.version,
    'bytes', v_row.preview_bytes, 'sha256', v_row.preview_sha256,
    'updated_at', v_row.updated_at, 'content', v_row.preview_content,
    'audio', jsonb_build_object(
      'base', '${GW}',
      'ticket', case when v_sig is null then null else v_row.slug || '_pv.' || v_exp::text || '.' || v_sig end,
      'exp', v_exp
    )
  );
end $fn$;
REVOKE ALL ON FUNCTION public.aidax_course_preview(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.aidax_course_preview(text) TO anon, authenticated;
`;

(async () => {
  const check = process.argv.includes('--check');
  const c = new Client({ connectionString: env('AIDAX_DB_URL'), ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    const rows = (await c.query('select slug, preview_content from public.course_payloads order by slug')).rows;
    const plan = [];
    const planAudio = [];
    for (const r of rows) {
      const set = new Set(); let m; AUDIO_RE.lastIndex = 0;
      while ((m = AUDIO_RE.exec(r.preview_content || ''))) set.add(m[1]);
      const p = { slug: r.slug, pv: r.slug + '_pv', files: [...set].sort() };
      plan.push(p);
      if (p.files.length) planAudio.push(p);
    }
    console.log('preview audio files per course:');
    for (const p of plan) console.log(' ', p.pv.padEnd(18), p.files.length, p.files.length ? p.files.slice(0, 2).join(', ') + (p.files.length > 2 ? ' …' : '') : '(无配音，跳过)');
    if (check) {
      const cnt = (await c.query("select slug, count(*)::int n from public.course_audio_prefixes where slug like '%\\_pv' group by slug order by slug")).rows;
      console.log('db _pv prefix rows:', cnt.length, 'slugs,', cnt.reduce((a, x) => a + x.n, 0), 'rows');
      const fn = (await c.query("select pg_get_functiondef(p.oid) d from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='aidax_course_preview'")).rows[0].d;
      console.log('rpc has audio ticket:', /_pv\./.test(fn) && /audio_hmac/.test(fn));
      process.exitCode = cnt.length === planAudio.length ? 0 : 1;
      return;
    }
    await c.query('begin');
    await c.query("delete from public.course_audio_prefixes where slug like '%\\_pv'");
    for (const p of planAudio) {
      for (const f of p.files) await c.query('insert into public.course_audio_prefixes(slug, prefix) values ($1,$2)', [p.pv, f]);
    }
    await c.query(FN_SQL);
    await c.query('commit');
    console.log('APPLIED _pv prefixes + aidax_course_preview audio ticket');
  } catch (e) {
    try { await c.query('rollback'); } catch (_) {}
    throw e;
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
