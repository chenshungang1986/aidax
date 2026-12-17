#!/usr/bin/env node
/* v269 课程试看：生成裁剪版预览内容 + 试看 RPC（幂等，支持 --check）
 *
 * 目标：测评结果页「免费试看第 1 个单元」——不登录、不输入邀请码也能看每门课的
 *      第 1 个模块第 1 个单元，其余模块/单元/测验/题库/音频清单/字幕时间轴一律不透出。
 *
 * 做法：
 *   1) 读 public.course_payloads 里 9 门课当前 content（课程 JS 全文，不依赖本地文件）；
 *   2) 用 trimCourseJs() 裁剪：
 *        - COURSE：modules 只保留第 1 个模块，units 只保留第 1 个单元；
 *        - AUDIO：只保留第 1 单元 key；
 *        - QUIZ（模块测验）：置空 {}（M0 测验覆盖整模块，会泄露后续单元）；
 *        - QUIZ_BANK（单元练习库）：只保留第 1 单元 key；
 *        - CAP_ALIGN（字幕对齐）：只保留第 1 单元 key 前缀；
 *        - 去掉纯注释行 / 空行（压缩体积，保证预览 < 整课 20%）。
 *   3) 写回 course_payloads.preview_content / preview_bytes / preview_sha256；
 *   4) 建 RPC public.aidax_course_preview(p_slug text)：
 *        SECURITY DEFINER，仅读 preview_content，授 anon + authenticated（试看无需登录）；
 *        返回 { ok:true, preview:true, slug, version, bytes, sha256, updated_at, content }
 *        或 { ok:false, reason:'not-found' }。
 *
 * ⚠️ 每次重跑 apply_course_auth_v268.cjs 灌入新课程内容后，必须再跑一次本脚本刷新预览。
 * 用法：node scripts/apply_course_preview_v269.cjs [--check]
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
const CHECK = process.argv.includes('--check');

/* 从 `const X = {...}; /* 注释 *\/` 这类单行里取出 JSON 对象（花括号配对，忽略字符串内） */
function jsonOfLine(line, name) {
  const re = new RegExp('^const\\s+' + name + '\\s*=\\s*');
  const m = line.match(re);
  if (!m) throw new Error('不是 ' + name + ' 数据行');
  const start = line.indexOf('{', m[0].length);
  if (start < 0) throw new Error(name + ' 缺少 {');
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < line.length; i++) {
    const c = line[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return JSON.parse(line.slice(start, i + 1)); }
  }
  throw new Error(name + ' 花括号未闭合');
}

/* 去掉纯注释行 / 块注释 / 空行（不动代码行，避免误伤模板字符串） */
function stripCommentsAndBlanks(src) {
  const out = [];
  let inBlk = false;
  for (const L of src.split('\n')) {
    const t = L.trim();
    if (inBlk) { if (t.includes('*/')) inBlk = false; continue; }
    if (t.startsWith('/*')) { if (!t.includes('*/')) inBlk = true; continue; }
    if (t.startsWith('//')) continue;
    if (t === '') continue;
    out.push(L);
  }
  return out.join('\n');
}

function trimCourseJs(src) {
  const lines = src.split('\n');
  let u0id = null, m0id = null, courseTitle = '';
  const out = [];
  for (const L of lines) {
    if (/^const\s+COURSE\s*=\s*\{/.test(L)) {
      const C = jsonOfLine(L, 'COURSE');
      const m0 = C.modules && C.modules[0];
      const u0 = m0 && m0.units && m0.units[0];
      if (!m0 || !u0) throw new Error('COURSE 缺少首个模块/单元');
      m0id = m0.id; u0id = u0.id;
      m0.units = [u0];
      C.modules = [m0];
      out.push('const COURSE = ' + JSON.stringify(C) + ';');
      continue;
    }
    if (/^const\s+AUDIO\s*=\s*\{/.test(L)) {
      const o = jsonOfLine(L, 'AUDIO'); const n = {};
      if (o[u0id]) n[u0id] = o[u0id];
      out.push('const AUDIO = ' + JSON.stringify(n) + ';');
      continue;
    }
    if (/^const\s+QUIZ\s*=\s*\{/.test(L)) { out.push('const QUIZ = {};'); continue; }
    if (/^const\s+QUIZ_BANK\s*=\s*\{/.test(L)) {
      const o = jsonOfLine(L, 'QUIZ_BANK'); const n = {};
      if (o[u0id]) n[u0id] = o[u0id];
      out.push('const QUIZ_BANK = ' + JSON.stringify(n) + ';');
      continue;
    }
    if (/^const\s+CAP_ALIGN\s*=\s*\{/.test(L)) {
      const o = jsonOfLine(L, 'CAP_ALIGN'); const n = {};
      Object.keys(o).forEach(k => { if (k === u0id || k.indexOf(u0id + '_') === 0) n[k] = o[k]; });
      out.push('const CAP_ALIGN = ' + JSON.stringify(n) + ';');
      continue;
    }
    out.push(L);
  }
  if (!u0id) throw new Error('未找到 COURSE 数据行');
  const js = stripCommentsAndBlanks(out.join('\n')) + '\n';
  return { js, u0id, m0id };
}

const DDL = `
alter table public.course_payloads add column if not exists preview_content text;
alter table public.course_payloads add column if not exists preview_bytes int;
alter table public.course_payloads add column if not exists preview_sha256 text;

create or replace function public.aidax_course_preview(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.course_payloads%rowtype;
begin
  select * into v_row from public.course_payloads cp where cp.slug = lower(btrim(coalesce(p_slug, '')));
  if not found or v_row.preview_content is null then
    return jsonb_build_object('ok', false, 'reason', 'not-found');
  end if;
  return jsonb_build_object(
    'ok', true, 'preview', true, 'slug', v_row.slug, 'version', v_row.version,
    'bytes', v_row.preview_bytes, 'sha256', v_row.preview_sha256,
    'updated_at', v_row.updated_at, 'content', v_row.preview_content
  );
end $$;

revoke all on function public.aidax_course_preview(text) from public;
grant execute on function public.aidax_course_preview(text) to anon, authenticated;

notify pgrst, 'reload schema';
`;

(async () => {
  const c = new Client({ connectionString: DB_URL, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    if (!CHECK) {
      await c.query('alter table public.course_payloads add column if not exists preview_content text');
      await c.query('alter table public.course_payloads add column if not exists preview_bytes int');
      await c.query('alter table public.course_payloads add column if not exists preview_sha256 text');
      const rows = (await c.query('select slug, version, content, bytes from public.course_payloads order by slug')).rows;
      if (!rows.length) throw new Error('course_payloads 为空，请先跑 apply_course_auth_v268.cjs');
      for (const r of rows) {
        const t = trimCourseJs(r.content);
        // 自检：裁剪后脚本语法可解析（new Function 不执行，只编译）
        try { new Function(t.js); } catch (e) { throw new Error(r.slug + ' 预览脚本语法错误: ' + e.message); }
        const sha = crypto.createHash('sha256').update(t.js).digest('hex');
        const bytes = Buffer.byteLength(t.js);
        await c.query('update public.course_payloads set preview_content=$2, preview_bytes=$3, preview_sha256=$4 where slug=$1', [r.slug, t.js, bytes, sha]);
        const pct = (bytes / r.bytes * 100).toFixed(1);
        console.log('PREVIEW', r.slug.padEnd(13), r.version.padEnd(36), (bytes / 1024).toFixed(0) + 'KB / ' + (r.bytes / 1024).toFixed(0) + 'KB = ' + pct + '%', 'unit=' + t.u0id, sha.slice(0, 12));
        if (bytes >= r.bytes * 0.2) console.warn('  WARN 预览体积 >= 20%：' + r.slug);
      }
      await c.query(DDL);
      console.log('DDL OK: aidax_course_preview (grant anon, authenticated)');
    } else {
      const fn = await c.query("select proname, pg_get_functiondef(p.oid) as def, proacl::text as acl from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and proname='aidax_course_preview'");
      if (!fn.rows.length) throw new Error('缺少函数 aidax_course_preview');
      console.log('RPC OK acl=' + fn.rows[0].acl);
      const rows = (await c.query('select slug, version, content, preview_content, preview_bytes, preview_sha256, bytes from public.course_payloads order by slug')).rows;
      for (const r of rows) {
        const t = trimCourseJs(r.content);
        const sha = crypto.createHash('sha256').update(t.js).digest('hex');
        const ok = r.preview_content === t.js && r.preview_sha256 === sha && Number(r.preview_bytes) === Buffer.byteLength(t.js);
        console.log((ok ? 'OK  ' : 'STALE ') + r.slug.padEnd(13) + (Buffer.byteLength(t.js) / 1024).toFixed(0) + 'KB ' + (Buffer.byteLength(t.js) / r.bytes * 100).toFixed(1) + '%');
        if (!ok) process.exitCode = 2;
      }
    }
  } finally { await c.end(); }
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
