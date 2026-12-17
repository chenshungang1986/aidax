/* AIDAX 课程内容服务端鉴权加载器 v268（2026-12-16）
 * ---------------------------------------------------------------------------
 * 背景：v267 之前课程页把整门课内联在公开的 js/course_*.js 里，靠前端 course_gate.js
 *      遮罩拦截；游客直接打开课程页地址、或直接下载该 JS 即可拿到全部课程内容。
 *      本加载器改为「内容不下发到公开静态目录」：课程正文存于 Supabase 私有表
 *      course_payloads，仅通过权益校验函数 aidax_course_content(p_slug) 下发。
 *
 * 流程（同步，保持后续学习中心等内联脚本能立刻读到 COURSE 等全局）：
 *   1) 读 localStorage.aidax_cloud_jwt（主站登录后由 mint_token 签发的租户 JWT）；
 *   2) 同步 POST /rest/v1/rpc/aidax_course_content { p_slug }，携带该 JWT；
 *   3) 服务端验签 + 校验邀请码激活/管理员/企业身份后返回 { ok, content, sha256, version }；
 *   4) ok → 创建 <script> 注入 content 并同步执行；后续脚本照常运行；
 *      denied → 不加载任何课程内容，铺全屏引导遮罩（未登录 / 未开通 / 登录过期）。
 *
 * 安全：内容是否可见完全由服务端判定；前端 localStorage 里的 aidax_redeem 只作展示，
 *      伪造它拿不到内容（服务端只认 JWT 里的 owner 与 redeem_activations 表）。
 *
 * 本地开发/测试回退：仅在 localhost / 127.0.0.1 / file: 下直接加载同目录旧静态 JS
 *      （方便本地预览与离线走查）；线上域名永远走服务端 RPC。
 *      Playwright 测试可设 window.AX_COURSE_AUTH_FORCE_SERVER = true 强制走服务端分支。
 *
 * 用法：<script src="./js/course_auth.js?v=268" data-slug="dev_deep"
 *              data-src="./js/course_dev_deep.v9.js"></script>
 * ------------------------------------------------------------------------- */
(function () {
  var SB_URL = 'https://nyqiwjwzbpnepamldqto.supabase.co';
  var SB_ANON = 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI';
  var me = document.currentScript;
  var slug = (me && me.getAttribute('data-slug')) || '';
  var localSrc = (me && me.getAttribute('data-src')) || '';
  var forceServer = !!window.AX_COURSE_AUTH_FORCE_SERVER;
  var host = location.hostname || '';
  var isLocal = (host === 'localhost' || host === '127.0.0.1' || host === '::1' || location.protocol === 'file:') && !forceServer;

  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function jparse(s) { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } }

  // 本地开发/走查：直接加载同目录静态课程 JS（线上域名不会进入此分支）
  if (isLocal && localSrc) {
    window.AX_GATE = { ok: true, reason: 'local-dev' };
    window.AX_COURSE_AUTH = { ok: true, mode: 'local', slug: slug };
    document.write('<scr' + 'ipt src="' + localSrc + '"><\/scr' + 'ipt>');
    return;
  }

  function lockScroll() { try { document.documentElement.className += ' ax-locked'; } catch (e) {} }

  function mountGate(kind) {
    lockScroll();
    if (document.getElementById('ax-gate')) return;
    var css = document.createElement('style');
    css.textContent = [
      'html.ax-locked,html.ax-locked body{overflow:hidden!important}',
      '#ax-gate{position:fixed;inset:0;z-index:2147483647;background:#f6f8fd;',
      'display:flex;align-items:center;justify-content:center;padding:24px;',
      'font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;color:#16213f}',
      '#ax-gate .ax-card{max-width:440px;width:100%;background:#fff;border:1px solid #e3e9f5;',
      'border-radius:18px;padding:36px 32px;text-align:center;box-shadow:0 18px 48px rgba(26,92,255,.10)}',
      '#ax-gate .ax-ico{width:52px;height:52px;border-radius:14px;background:#eff4ff;color:#1a5cff;',
      'display:flex;align-items:center;justify-content:center;margin:0 auto 18px;font-size:24px}',
      '#ax-gate h2{font-size:20px;font-weight:700;margin:0 0 10px}',
      '#ax-gate p{font-size:14px;line-height:1.8;color:#6b7891;margin:0 0 22px}',
      '#ax-gate .ax-btns{display:flex;gap:10px;justify-content:center;flex-wrap:wrap}',
      '#ax-gate a{display:inline-flex;align-items:center;justify-content:center;height:42px;padding:0 22px;',
      'border-radius:10px;font-size:14px;font-weight:600;text-decoration:none;cursor:pointer}',
      '#ax-gate .ax-primary{background:#1a5cff;color:#fff;border:1px solid #1a5cff}',
      '#ax-gate .ax-ghost{background:#fff;color:#1a5cff;border:1px solid #c9d8ff}',
      '#ax-gate .ax-tip{margin-top:18px;font-size:12px;color:#93a0b8}',
      '#ax-gate .ax-ways{margin:0 0 22px;text-align:left;background:#f7f9ff;border:1px solid #e6ecfb;',
      'border-radius:12px;padding:14px 16px}',
      '#ax-gate .ax-ways div{display:flex;gap:8px;font-size:13px;line-height:1.7;color:#46536b}',
      '#ax-gate .ax-ways div+div{margin-top:6px}',
      '#ax-gate .ax-ways b{flex:0 0 auto;color:#1a5cff}',
      '#ax-gate .ax-price{font-size:12px;color:#8b98b0;margin-top:12px}'
    ].join('');
    (document.head || document.documentElement).appendChild(css);
    var d = document.createElement('div');
    d.id = 'ax-gate';
    if (kind === 'no-session') {
      d.innerHTML = '<div class="ax-card">' +
        '<div class="ax-ico">👤</div>' +
        '<h2>登录后即可开始学习</h2>' +
        '<p>课程需要登录后开通观看。已有账号请直接登录；还没有账号，登录页可以免费注册，8 维能力测评永久免费。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">去登录 / 注册</a>' +
        '<a class="ax-ghost" href="index.html">返回首页</a>' +
        '</div>' +
        '<div class="ax-tip">登录后可凭邀请码开通，或查看价格联系我们开通</div>' +
        '</div>';
    } else if (kind === 'auth-expired') {
      d.innerHTML = '<div class="ax-card">' +
        '<div class="ax-ico">🔐</div>' +
        '<h2>登录状态已过期</h2>' +
        '<p>为保护课程内容，观看前需要向学习中心重新确认一次登录状态。请回到学习中心（会自动刷新登录凭证）后重新打开本课程。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">回学习中心刷新</a>' +
        '<a class="ax-ghost" href="index.html#price">查看价格与开通</a>' +
        '</div>' +
        '<div class="ax-tip">如果已开通仍看到此页，请确认是同一浏览器、同一账号</div>' +
        '</div>';
    } else {
      d.innerHTML = '<div class="ax-card">' +
        '<div class="ax-ico">🔒</div>' +
        '<h2>这门课需要开通后观看</h2>' +
        '<p>你已登录，课程还未开通。两种方式任选其一：</p>' +
        '<div class="ax-ways">' +
        '<div><b>①</b><span>已有邀请码：输入邀请码，立即解锁全部课程</span></div>' +
        '<div><b>②</b><span>还没有邀请码：查看价格并联系我们开通（含试学）</span></div>' +
        '</div>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">输入邀请码</a>' +
        '<a class="ax-ghost" href="index.html#price">查看价格与开通</a>' +
        '</div>' +
        '<div class="ax-price">试学 ¥199 / 14 天 · 标准 ¥699 / 账号 / 年 · 企业定制按需报价</div>' +
        '<div class="ax-tip">8 维能力测评永久免费，可以先测一测再决定 · 已激活却看到此页请确认是同一浏览器、同一账号</div>' +
        '</div>';
    }
    function put() {
      if (document.getElementById('ax-gate')) return;
      (document.body || document.documentElement).appendChild(d);
    }
    if (document.body) put(); else document.addEventListener('DOMContentLoaded', put);
  }

  function deny(kind, reason) {
    window.AX_GATE = { ok: false, reason: reason || kind };
    window.AX_COURSE_AUTH = { ok: false, reason: reason || kind, slug: slug };
    mountGate(kind);
  }

  // 1) 登录态 & JWT
  var sess = jparse(ls('ai_training_session'));
  if (sess.timestamp && (Date.now() - sess.timestamp > 12 * 3600 * 1000)) sess = {};
  var logged = !!(sess && (sess.loginId || sess.phone || sess.user || sess.name));
  var jwt = ls('aidax_cloud_jwt');
  if (!logged) { deny('no-session', 'no-session'); return; }
  if (!jwt) { deny('auth-expired', 'no-jwt'); return; }

  // 2) 同步向服务端请求内容（服务端验签 + 权益校验；本地缓存不可信）
  var xhr;
  try {
    xhr = new XMLHttpRequest();
    xhr.open('POST', SB_URL + '/rest/v1/rpc/aidax_course_content', false);
    xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.setRequestHeader('apikey', SB_ANON);
    xhr.setRequestHeader('Authorization', 'Bearer ' + jwt);
    xhr.send(JSON.stringify({ p_slug: slug }));
  } catch (e) {
    deny('auth-expired', 'network');
    return;
  }

  if (xhr.status !== 200) {
    deny('auth-expired', 'http-' + xhr.status);
    return;
  }
  var res = null;
  try { res = JSON.parse(xhr.responseText || '{}'); } catch (e) { res = null; }
  if (!res || !res.ok || typeof res.content !== 'string' || !res.content) {
    var why = (res && res.reason) || 'no-entitlement';
    if (why === 'no-entitlement') deny('no-entitlement', why);
    else deny('auth-expired', why);
    return;
  }

  // 3) 注入课程内容脚本（同步执行，保证后续内联脚本能读到 COURSE 等全局）
  try {
    var s = document.createElement('script');
    s.setAttribute('data-course-auth', 'v268');
    s.setAttribute('data-slug', slug);
    s.textContent = res.content;
    (document.body || document.head || document.documentElement).appendChild(s);
    window.AX_GATE = { ok: true, reason: 'ok' };
    window.AX_COURSE_AUTH = { ok: true, mode: 'server', slug: slug, version: res.version || '', bytes: res.bytes || 0, sha256: res.sha256 || '' };
  } catch (e) {
    deny('auth-expired', 'inject-failed');
  }
})();
