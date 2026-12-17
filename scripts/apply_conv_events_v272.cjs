#!/usr/bin/env node
/* v272 结果页转化埋点：公开只写/管理员只读的事件表（幂等，支持 --check）
 *
 * 目标：统计「免费测评结果页 → 试看 → 邀请码/价格/客服」漏斗，不改动任何既有表与业务逻辑。
 * 表 public.conv_events：
 *   id text primary key, doc jsonb not null, created_at timestamptz not null default now()
 *   - 写入：anon + authenticated 均只能 INSERT（前端 trackConv 带 anon key 直写，无需登录 / JWT）；
 *   - 读取：仅 authenticated 且 aidax_app_role()='admin'（管理员后台「转化漏斗」页）。
 * 用法：node scripts/apply_conv_events_v272.cjs [--check]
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

const DDL = `
create table if not exists public.conv_events (
  id text primary key,
  doc jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.conv_events enable row level security;
revoke all on public.conv_events from anon, authenticated;
grant insert (id, doc) on public.conv_events to anon, authenticated;
grant select on public.conv_events to authenticated;
drop policy if exists conv_events_insert on public.conv_events;
create policy conv_events_insert on public.conv_events for insert to anon, authenticated with check (true);
drop policy if exists conv_events_admin_select on public.conv_events;
create policy conv_events_admin_select on public.conv_events for select to authenticated using (public.aidax_app_role() = 'admin');
comment on table public.conv_events is 'v272 结果页转化埋点（匿名只写，管理员只读；doc={ev,ts,role,industry,slug,src,page}）';
`;

(async () => {
  const c = new Client({ connectionString: DB_URL });
  await c.connect();
  try {
    if (!CHECK) {
      await c.query(DDL);
      await c.query("notify pgrst, 'reload schema'");
      console.log('DDL OK: conv_events（anon/authenticated 只 INSERT；admin 可 SELECT）');
    } else {
      const t = await c.query("select to_regclass('public.conv_events') as t");
      if (!t.rows[0].t) throw new Error('缺少表 public.conv_events');
      const pol = await c.query("select policyname, roles::text, cmd from pg_policies where schemaname='public' and tablename='conv_events' order by 1");
      const names = pol.rows.map(x => x.policyname);
      const okPol = names.includes('conv_events_insert') && names.includes('conv_events_admin_select');
      const g = await c.query("select has_column_privilege('anon','public.conv_events','id','INSERT') and has_column_privilege('anon','public.conv_events','doc','INSERT') as anon_ins, has_table_privilege('authenticated','public.conv_events','SELECT') as auth_sel, has_table_privilege('anon','public.conv_events','SELECT') as anon_sel");
      const hasIns = g.rows[0].anon_ins === true;
      const hasSelAuth = g.rows[0].auth_sel === true;
      if (g.rows[0].anon_sel) throw new Error('anon 不应拥有 SELECT 权限');
      console.log((okPol && hasIns && hasSelAuth ? 'OK  ' : 'BAD ') + 'conv_events policies=' + names.join(',') + ' anonINSERT=' + hasIns + ' authSELECT=' + hasSelAuth);
      // 行为自检（事务内，不落数据）：anon 可插不可读；authenticated 非管理员不可读；管理员可读
      await c.query('begin');
      try {
        await c.query("insert into public.conv_events(id, doc) values ('__check_v272__', '{\"ev\":\"selftest\"}'::jsonb)");
        await c.query('set local role authenticated');
        await c.query("select set_config('request.jwt.claims', '{\"app_role\":\"learner\",\"sub\":\"u_check\"}', true)");
        const n1 = await c.query('select count(*)::int n from public.conv_events');
        if (n1.rows[0].n !== 0) throw new Error('learner 不应读到 conv_events，实得 ' + n1.rows[0].n);
        await c.query("select set_config('request.jwt.claims', '{\"app_role\":\"admin\",\"sub\":\"u_admin\"}', true)");
        const n2 = await c.query('select count(*)::int n from public.conv_events');
        if (n2.rows[0].n < 1) throw new Error('admin 应能读到 conv_events');
        await c.query('reset role');
        await c.query("delete from public.conv_events where id='__check_v272__'");
        await c.query('commit');
        console.log('RLS BEHAVIOR OK: learner=0 行 / admin>=' + n2.rows[0].n + ' 行（自检行已回滚删除）');
      } catch (e) {
        await c.query('rollback');
        throw e;
      }
      if (!(okPol && hasIns && hasSelAuth)) process.exitCode = 2;
    }
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
