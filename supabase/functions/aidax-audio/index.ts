// AIDAX · aidax-audio Edge Function（v270 音频签名网关）
//
// 职责：GET /functions/v1/aidax-audio?p=audio/...&t=<slug>.<exp>.<sig>
//       1) 校验路径 p 只允许 audio/ 下的 m4a|mp3|ogg|wav，禁止 .. 与 //
//       2) 校验票据 t：sig = hex(HMAC_SHA256(AIDAX_AUDIO_HMAC, 'audio:v1:<slug>:<exp>'))，exp 未过期
//       3) 校验 slug 存在且 p 命中该课在 course_audio_prefixes 里的某个前缀（按课隔离，跨课票 403）
//       4) 通过 → 用 service_role 向 Storage 私有桶 aidax-audio 申请 3600s 签名 URL，302 跳转
//          （Cache-Control: private, no-store；Range 请求由 Storage 直接 206 响应）
//
// 安全：桶为私有（public=false），无签名 URL 无法直接访问；票由 aidax_course_content RPC 在服务端
//       校验登录+邀请码权益后签发，有效期 6h；函数只认 HMAC，不信任何客户端声明。
//       verify_jwt=false（音频元素不带 Supabase JWT，凭票据鉴权）。

import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const SB = (Deno.env.get("SUPABASE_URL") || "https://nyqiwjwzbpnepamldqto.supabase.co").replace(/\/+$/, "");
const SR = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const SECRET = Deno.env.get("AIDAX_AUDIO_HMAC") || "";
const BUCKET = "aidax-audio";

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type, range",
  "access-control-allow-methods": "GET, HEAD, OPTIONS",
  "access-control-expose-headers": "content-range, content-length, accept-ranges",
};

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

function hex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function hmacHex(msg: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg)));
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "GET" && req.method !== "HEAD") return json({ ok: false, error: "method" }, 405);

  const u = new URL(req.url);
  const p = u.searchParams.get("p") || "";
  const t = u.searchParams.get("t") || "";

  // 1) 路径白名单
  if (!p || p.length > 300 || !/^audio\/[A-Za-z0-9_\-./]+\.(m4a|mp3|ogg|wav)$/.test(p) || p.includes("..") || p.includes("//")) {
    return json({ ok: false, error: "bad-path" }, 400);
  }

  // 2) 票据格式 + 签名 + 过期
  const parts = t.split(".");
  if (parts.length !== 3) return json({ ok: false, error: "bad-ticket" }, 403);
  const [slug, expStr, sig] = parts;
  const exp = Number(expStr);
  if (!/^[a-z0-9_]+$/.test(slug) || !Number.isFinite(exp) || !/^[0-9a-f]{64}$/.test(sig)) {
    return json({ ok: false, error: "bad-ticket" }, 403);
  }
  if (!SECRET) return json({ ok: false, error: "unconfigured" }, 500);
  const want = await hmacHex(`audio:v1:${slug}:${exp}`);
  if (!safeEqual(sig, want)) return json({ ok: false, error: "bad-signature" }, 403);
  if (exp * 1000 < Date.now()) return json({ ok: false, error: "ticket-expired" }, 403);

  // 3) 课前缀校验（service_role 读 course_audio_prefixes，表对 anon/authenticated 关闭）
  if (!SR) return json({ ok: false, error: "unconfigured" }, 500);
  let prefixes: string[] = [];
  try {
    const r = await fetch(
      `${SB}/rest/v1/course_audio_prefixes?slug=eq.${encodeURIComponent(slug)}&select=prefix`,
      { headers: { apikey: SR, Authorization: `Bearer ${SR}` } },
    );
    if (!r.ok) return json({ ok: false, error: "db" }, 502);
    const rows = await r.json();
    prefixes = Array.isArray(rows) ? rows.map((x: { prefix?: string }) => String(x.prefix || "")) : [];
  } catch (_e) {
    return json({ ok: false, error: "db" }, 502);
  }
  if (!prefixes.length) return json({ ok: false, error: "unknown-slug" }, 403);
  if (!prefixes.some((pf) => pf && p.startsWith(pf))) return json({ ok: false, error: "path-not-in-slug" }, 403);

  // 4) 签名 URL → 302
  try {
    const encoded = p.split("/").map(encodeURIComponent).join("/");
    const sr = await fetch(`${SB}/storage/v1/object/sign/${BUCKET}/${encoded}`, {
      method: "POST",
      headers: { apikey: SR, Authorization: `Bearer ${SR}`, "content-type": "application/json" },
      body: JSON.stringify({ expiresIn: 3600 }),
    });
    if (!sr.ok) return json({ ok: false, error: "sign-failed", status: sr.status }, 502);
    const sj = await sr.json();
    if (!sj || !sj.signedURL) return json({ ok: false, error: "sign-empty" }, 502);
    const loc = `${SB}/storage/v1${sj.signedURL}`;
    return new Response(null, {
      status: 302,
      headers: { ...CORS, Location: loc, "Cache-Control": "private, no-store" },
    });
  } catch (_e) {
    return json({ ok: false, error: "sign-error" }, 502);
  }
});
