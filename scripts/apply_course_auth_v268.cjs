#!/usr/bin/env node
/* v268 课程内容服务端鉴权：建私有内容表 + 鉴权 RPC + 灌入 9 门课当前内容
 * 安全模型：
 *   1) course_payloads 表不对 anon/authenticated 开放（RLS + revoke），仅 security definer 函数可读；
 *   2) aidax_course_content(p_slug) 只授给 authenticated；函数内读 JWT claims：
 *        app_role=admin/ent → 放行；
 *        app_role=learner → 查 redeem_activations(owner_key=jwt.owner, 未过期, trial/standard) → 放行；
 *        其余（无 JWT / 无有效邀请码 / 过期）→ {ok:false, reason:'no-entitlement'}；
 *   3) 前端课程页不再直接加载公开 js/course_*.js，而是带 JWT 调本 RPC，下发内容后注入执行。
 * 用法：node scripts/apply_course_auth_v268.cjs [--seed-only]
 */
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { Client } = require('pg');
const ROOT = path.join(__dirname, '..');
let DB_URL = '';
for (const line of fs.readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
  const m = line.match(/^\s*AIDAX_DB_URL\s*=\s*(.+?)\s*$/);
  if (m) DB_URL = m[1].replace(/^["']|["']$/g, '');
}
if (!DB_URL) { console.error('缺少 AIDAX_DB_URL'); process.exit(1); }

const PAGES = [
  'course_dev_deep.html', 'course_mkt_deep.html', 'course_hr_deep.html', 'course_fde_internal_deep.html',
  'course_finance_pm_deep.html', 'course_newbie_deep.html', 'course_retail_pm_deep.html',
  'course_auto_ai_pm_deep.html', 'course_fde_deep.html',
  // v276（B5）：制造×PM / 互联网×PM 两门深版课
  'course_mfg_pm_deep.html', 'course_internet_pm_deep.html',
  // v279（第 12 门课）：能源基建与公共 × PM
  'course_mega_pm_deep.html'
];
// v268：从课程页的 course_auth 加载器标签自动发现当前版本（后续课程升级只需重跑本脚本）
function discoverCourses() {
  const out = [];
  for (const page of PAGES) {
    const html = fs.readFileSync(path.join(ROOT, page), 'utf8');
    const m = html.match(/data-slug="([^"]+)"\s+data-src="\.\/js\/([^"]+)"/);
    if (!m) throw new Error('页面缺少 course_auth 加载器标签: ' + page);
    out.push([m[1], 'js/' + m[2]]);
  }
  return out;
}
const COURSES = discoverCourses();

const SQL = `
create table if not exists public.course_payloads (
  slug text primary key,
  version text not null,
  content text not null,
  bytes int not null,
  sha256 text not null,
  updated_at timestamptz not null default now()
);
alter table public.course_payloads enable row level security;
revoke all on table public.course_payloads from public, anon, authenticated;
grant select, insert, update, delete on table public.course_payloads to service_role;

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
  return jsonb_build_object(
    'ok', true, 'slug', v_row.slug, 'version', v_row.version,
    'bytes', v_row.bytes, 'sha256', v_row.sha256,
    'updated_at', v_row.updated_at, 'content', v_row.content
  );
end $$;

revoke all on function public.aidax_course_content(text) from public, anon, authenticated;
grant execute on function public.aidax_course_content(text) to authenticated;

notify pgrst, 'reload schema';
`;

(async () => {
  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!process.argv.includes('--seed-only')) {
      await c.query(SQL);
      console.log('DDL OK: course_payloads + aidax_course_content');
    }
    for (const [slug, rel] of COURSES) {
      const p = path.join(ROOT, rel);
      const content = fs.readFileSync(p, 'utf8');
      const sha = crypto.createHash('sha256').update(content).digest('hex');
      const version = path.basename(rel);
      await c.query(
        `insert into public.course_payloads(slug, version, content, bytes, sha256, updated_at)
         values ($1,$2,$3,$4,$5, now())
         on conflict (slug) do update set version=excluded.version, content=excluded.content,
           bytes=excluded.bytes, sha256=excluded.sha256, updated_at=now()`,
        [slug, version, content, Buffer.byteLength(content), sha]
      );
      console.log('SEED', slug.padEnd(13), version.padEnd(36), (Buffer.byteLength(content) / 1048576).toFixed(2) + 'MB', sha.slice(0, 12));
    }
    const r = await c.query('select count(*)::int n, sum(bytes)::bigint b from public.course_payloads');
    console.log('TOTAL', r.rows[0].n, 'rows', (Number(r.rows[0].b) / 1048576).toFixed(1) + 'MB');
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
