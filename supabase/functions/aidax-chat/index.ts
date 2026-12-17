// AIDAX · AI 陪练服务端代理（Supabase Edge Function / Deno.serve）
//
// 为什么走这里：aidax.cn 的 DNS 直指 GitHub Pages，不在 Cloudflare；自建同源 /chat Worker
// 需要迁 NS，动静大。项目已有 Supabase Edge Functions（draw-question 等）且国内连通性已实证，
// 因此用同一个项目再挂一个函数，前端只需把候选地址改成跨源 URL，无需改 DNS、无需新账号。
//
// 接口（前端 CHAT_CANDIDATES 指向 .../functions/v1/aidax-chat，再拼 /ping 与 /chat）：
//   GET  /ping → {ok:true, service:'aidax-llm-proxy', model:'deepseek-flash', configured:true}
//   POST /chat → OpenAI 兼容 body，转发 DeepSeek，原样回传响应
//   ⚠️ 以 HTTP method 区分 ping/chat，不依赖网关是否把 /ping 子路径透传给函数。
//
// 安全与成本闸门（与 worker/llm-proxy.js 保持一致）：
//   - Key 只存 Supabase Secret（DEEPSEEK_API_KEY），前端零密钥
//   - 服务端强制 deepseek-flash，忽略前端 model，防误用 Pro 把容量打到 1/4
//   - max_tokens ≤ 2400、对话 ≤ 12000 字、≤ 20 条、超时 45s
//   - v254：上游 deepseek-flash 默认带思考（reasoning），预算会被推理吃光导致正文为空。
//     代理默认注入 reasoning_effort:"none"（前端可用 body.reasoning_effort 覆盖为 low/high/max），
//     让演示「跑一遍」拿到可用正文。
//   - 首条非 system 时自动补安全 system，挡提示词注入入口
//   - CORS 白名单 aidax.cn / www.aidax.cn（+ 本地验收用 localhost）
//   - Postgres RPC 原子限流：每 IP 12 次/分、300 次/日，全站 8000 次/日熔断
//     （RPC 不可用时软跳过，不阻断学习；与 Worker 未绑 KV 时的行为一致）
//
// 部署：
//   npx supabase secrets set DEEPSEEK_API_KEY=sk-...
//   npx supabase functions deploy aidax-chat --use-api
//   config.toml 中 [functions.aidax-chat] verify_jwt = false

const UPSTREAM = "https://api.deepseek.com/chat/completions";
const FORCED_MODEL = "deepseek-flash";
const ORIGIN_WHITELIST = ["https://aidax.cn", "https://www.aidax.cn"];
const MAX_TOKENS = 2400;
const MAX_CHARS = 12000;
const MAX_MESSAGES = 20;
const TIMEOUT_MS = 45000;
const LIMIT_PER_MINUTE = 12;
const LIMIT_PER_DAY = 300;
const LIMIT_GLOBAL_DAY = 8000;
const SAFE_SYSTEM = "你是 AIDAX 企业 AI 实训课程的内嵌陪练教练。回答简洁具体、面向真实业务场景；需要真实数据的地方明确标出待填，绝不编造数字。";
const SERVICE = "aidax-llm-proxy";
const REASONING_LEVELS = ["none", "low", "medium", "high", "max"];
const DEFAULT_REASONING = "none";

const KEY = Deno.env.get("DEEPSEEK_API_KEY") || "";
const SUPABASE_URL = (Deno.env.get("SUPABASE_URL") || "https://nyqiwjwzbpnepamldqto.supabase.co").replace(/\/+$/, "");
const SERVICE_ROLE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";

function isLocal(origin: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
}

/** 返回允许回显的 Origin；'' 表示拒绝对外放行（403），'*' 表示无 Origin 的非浏览器调用 */
function allowOrigin(origin: string): string {
  if (!origin) return "*";
  return ORIGIN_WHITELIST.includes(origin) || isLocal(origin) ? origin : "";
}

function corsOf(allowed: string): Record<string, string> {
  return {
    "access-control-allow-origin": allowed || "null",
    "access-control-allow-headers": "content-type",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-max-age": "600",
    "vary": "Origin",
  };
}

function reply(obj: unknown, status: number, allowed: string): Response {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsOf(allowed) },
  });
}

function err(code: string, message: string, status: number, allowed: string): Response {
  return reply({ error: { code, message, service: SERVICE } }, status, allowed);
}

function clientIp(req: Request): string {
  const xf = req.headers.get("x-forwarded-for") || "";
  if (xf) return xf.split(",")[0].trim();
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "unknown";
}

type RateResult = { blocked: boolean; min: number; day: number; all: number };

/** 调 Postgres security-definer RPC 原子计数；失败返回 null = 软跳过限流 */
async function rateCheck(ip: string): Promise<RateResult | null> {
  if (!SUPABASE_URL || !SERVICE_ROLE) return null;
  try {
    const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/llm_rate_check`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: SERVICE_ROLE,
        authorization: `Bearer ${SERVICE_ROLE}`,
      },
      body: JSON.stringify({
        p_ip: ip,
        p_min: LIMIT_PER_MINUTE,
        p_day: LIMIT_PER_DAY,
        p_all: LIMIT_GLOBAL_DAY,
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    if (!j || typeof j !== "object") return null;
    return {
      blocked: j.blocked === true,
      min: Number(j.min) || 0,
      day: Number(j.day) || 0,
      all: Number(j.all) || 0,
    };
  } catch (_e) {
    return null;
  }
}

function cleanMessages(input: unknown): { role: string; content: string }[] | null {
  if (!Array.isArray(input) || !input.length) return null;
  const out: { role: string; content: string }[] = [];
  for (const m of input.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== "object") continue;
    const o = m as Record<string, unknown>;
    const role = o.role === "assistant" || o.role === "user" || o.role === "system" ? o.role : "user";
    const raw = typeof o.content === "string" ? o.content : String(o.content == null ? "" : o.content);
    if (raw.trim()) out.push({ role, content: raw });
  }
  if (!out.length) return null;
  if (out[0].role !== "system") out.unshift({ role: "system", content: SAFE_SYSTEM });
  let total = out.reduce((a, m) => a + m.content.length, 0);
  while (total > MAX_CHARS && out.length > 2) {
    const i = out.findIndex((m, k) => k > 0 && m.role !== "system");
    if (i < 0) break;
    total -= out[i].content.length;
    out.splice(i, 1);
  }
  if (total > MAX_CHARS) {
    out[0].content = out[0].content.slice(0, 2000);
    for (let i = 1; i < out.length; i++) out[i].content = out[i].content.slice(0, 3000);
  }
  return out;
}

Deno.serve(async (req: Request): Promise<Response> => {
  const origin = req.headers.get("Origin") || "";
  const allowed = allowOrigin(origin);
  if (!allowed) return err("origin_forbidden", "该来源未获授权", 403, "null");

  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsOf(allowed) });
  }

  // GET（含 /ping、根路径、无 Origin 的健康检查）一律当 ping，不消耗 token、不计限流
  if (req.method === "GET") {
    return reply({
      ok: !!KEY,
      service: SERVICE,
      model: FORCED_MODEL,
      reasoning_effort: DEFAULT_REASONING,
      configured: !!KEY,
      backend: "supabase-edge",
      note: KEY ? "" : "服务端未配置 DEEPSEEK_API_KEY",
      ts: new Date().toISOString(),
    }, 200, allowed);
  }

  if (req.method !== "POST") return err("method_not_allowed", "请用 GET /ping 或 POST /chat", 405, allowed);
  if (!KEY) return err("misconfigured", "服务端未配置模型密钥，请联系课程管理员", 503, allowed);

  // ---- 限流 / 熔断 ----
  const rate = await rateCheck(clientIp(req));
  if (rate && rate.blocked) {
    const global = rate.all > LIMIT_GLOBAL_DAY;
    return err(
      global ? "global_cap" : "rate_limited",
      global ? "今日课程 AI 服务用量已达上限，请联系管理员" : "调用过于频繁，请稍后再试",
      429,
      allowed,
    );
  }

  // ---- 请求清洗 ----
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch (_e) {
    return err("bad_request", "请求体不是合法 JSON", 400, allowed);
  }
  const messages = cleanMessages(body && body.messages);
  if (!messages) return err("bad_request", "缺少 messages", 400, allowed);

  let maxTokens = parseInt(String(body?.max_tokens ?? ""), 10);
  if (!Number.isFinite(maxTokens) || maxTokens < 1) maxTokens = 700;
  maxTokens = Math.min(maxTokens, MAX_TOKENS);
  let temperature = Number(body?.temperature);
  if (!Number.isFinite(temperature)) temperature = 0.6;
  temperature = Math.max(0, Math.min(temperature, 1.5));

  // 推理档位：默认 off（none），避免思考过程把 max_tokens 吃光只剩 finish_reason=length、content=""
  let reasoningEffort = typeof body?.reasoning_effort === "string" ? body.reasoning_effort.toLowerCase() : "";
  if (!REASONING_LEVELS.includes(reasoningEffort)) reasoningEffort = DEFAULT_REASONING;

  const payload = {
    model: FORCED_MODEL, // 服务端锁死，忽略前端 model
    messages,
    temperature,
    max_tokens: maxTokens,
    reasoning_effort: reasoningEffort,
    stream: false,
  };

  // ---- 转发上游 ----
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  let upstream: Response;
  try {
    upstream = await fetch(UPSTREAM, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${KEY}` },
      body: JSON.stringify(payload),
      signal: ctl.signal,
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "AbortError" || /abort/i.test(e.message));
    return err(
      timeout ? "timeout" : "upstream_error",
      timeout ? "模型响应超时，请重试" : "模型服务连接失败",
      timeout ? 504 : 502,
      allowed,
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await upstream.text();
  if (!upstream.ok) {
    let message = "模型服务返回 " + upstream.status;
    try {
      const j = JSON.parse(text);
      if (j?.error?.message) message = j.error.message;
      else if (typeof j?.message === "string") message = j.message;
    } catch (_e) { /* 非 JSON，用默认文案 */ }
    const quota = upstream.status === 402 || upstream.status === 429 ||
      /余额|insufficient|balance|quota|arrears/i.test(message);
    return err(quota ? "quota_exceeded" : "upstream_error", message, 502, allowed);
  }

  return new Response(text, {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...corsOf(allowed) },
  });
});
