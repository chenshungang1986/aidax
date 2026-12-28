/* AIDAX 课程内容服务端鉴权加载器 v278（2026-12-28，学习进度记忆修复）
 * v278：学习进度记忆 —— 首方 Cookie aidax_p 镜像精简恢复点，手机 localStorage 被清后
 *        恢复上次单元/屏位；?m=Mx 深链同模块不覆盖上次位置；屏级位置恢复；退出登录清镜像。
 * v277：手机体验与首屏优化 —— 去无效 /ping 探测、试看条精简+热区、课程页手机端热区与悬浮按钮收起。
 * v276：试看价格文案同步 11 门课（制造×PM / 互联网×PM 上线）。
 * v275：登录态保持按行业通用规则延长 —— 滑动续期窗口 90 天、首次登录起绝对上限 180 天、镜像 Cookie 90 天。
 * v274：新增登录态持久化 —— JWT 将过期/已过期时同步滑动续期（aidax_renew_token，过期 90 天内可续）；
 *        localStorage 被清时用主站镜像 Cookie 恢复会话与凭证；游客缺凭证时同步无密码重签。
 * v272：在 v270（服务端鉴权 + 试看 + 音频签名网关）基础上，只新增试看转化埋点：
 *   - 试看页渲染成功 → preview_view；试看横幅「输入邀请码开通」「查看价格」点击 → preview_redeem_click / preview_price_click；
 *   - 事件匿名直写 Supabase conv_events（只写不可读，失败静默，不影响试看与播放）。
 * ---------------------------------------------------------------------------
 * 在 v269 基础上新增「音频签名网关」：音频仓库与 Supabase Storage 桶均为私有，
 * 前端不再直连公开 CDN，而是由加载器在注入课程脚本前写入 window.audUrl：
 *   audUrl(p) = <audio.base>?p=audio/...&t=<slug>.<exp>.<hmac>
 * 票据由服务端 RPC 在验签 + 权益校验后随响应下发（audio.base/ticket/exp，6h 有效）：
 *   - 正常模式（无 ?preview=1）：带 JWT 调 aidax_course_content RPC，服务端下发整门课 + 票据（slug=<slug>）；
 *     本地 loopback 默认直接加载同目录静态 JS（开发/走查），不经过网关。
 *   - 试看模式（URL 带 ?preview=1）：
 *       1) 已登录且有权益 → 仍走正常 RPC，拿到完整课程（mode:'server'），不受试看限制；
 *       2) 未登录 / 无权益 → 调匿名可用的 aidax_course_preview RPC，只下发第 1 个模块第 1 个单元
 *          （服务端裁剪，其余模块/单元/测验/题库绝不出现在响应里），mode:'preview'；
 *          同时下发受限票据（slug=<slug>_pv），只对第 1 单元实际用到的音频文件有效；
 *       3) 页面顶部铺一条可关闭的蓝色试看横幅：#ax-preview-bar，含
 *          「输入邀请码开通 →」(app.html?redeem=1)、「查看价格 →」(index.html#price)。
 * 安全：试看内容由服务端裁剪后下发，前端拿不到其余单元；正常模式判定逻辑与 v268 相同。
 *
 * 用法：<script src="./js/course_auth.v270.js?v=270" data-slug="dev_deep"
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
  var previewReq = /[?&]preview=1(?:&|#|$)/.test(location.search || '') || window.AX_PREVIEW_FORCE === true;

  function ls(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function jparse(s) { try { return JSON.parse(s || '{}') || {}; } catch (e) { return {}; } }

  // v277：去掉每次开课必发的无效 /ping 探测（同源 GitHub Pages 404、chat.aidax.cn 已下线 DNS 失败）。
  // 只短路这两个确定无效的目标；Supabase 陪练通道（/functions/v1/aidax-chat/ping）保持原样探测。
  (function () {
    var _f = window.fetch;
    if (typeof _f !== 'function' || window.__AX_PING_STUB) return;
    window.__AX_PING_STUB = true;
    window.fetch = function (input, init) {
      var u = '';
      try { u = (typeof input === 'string') ? input : (input && input.url) || ''; } catch (e) {}
      if (u && /\/ping(?:\?|$)/.test(u)) {
        var abs = '', origin = '';
        try { abs = new URL(u, location.href).href; origin = new URL(abs).origin; } catch (e) {}
        var dead = origin === location.origin
          || /chat\.aidax\.cn/.test(abs)
          || (/127\.0\.0\.1:3000/.test(abs) && location.protocol === 'http:');
        if (dead && !/supabase\.co\/functions\/v1\/aidax-chat\/ping/.test(abs)) {
          return Promise.resolve(new Response('{}', { status: 404, headers: { 'Content-Type': 'application/json' } }));
        }
      }
      return _f.apply(this, arguments);
    };
  })();

  // v277：手机端触控热区（≥40px）+ 悬浮反馈按钮收起为 44px 圆标
  (function () {
    if (document.getElementById('ax-v277-mobile')) return;
    var css = document.createElement('style');
    css.id = 'ax-v277-mobile';
    css.textContent = [
      '@media (max-width:640px){',
      'header{padding:8px 10px!important;gap:7px!important}',
      '.lc-home,.sb-btn,.gear,.ask-btn,.lc-user{min-height:40px!important;min-width:40px!important;justify-content:center!important}',
      '.lc-home .lc-tx,.lc-user .lc-nm{display:none!important}',
      '.gear{width:40px!important;height:40px!important}',
      '#lf-fab{width:44px!important;height:44px!important;min-width:44px!important;min-height:44px!important;padding:0!important;right:12px!important;bottom:12px!important;justify-content:center!important;font-size:0!important;overflow:hidden!important}',
      '#lf-fab::before{content:"💬";font-size:18px!important;line-height:1}',
      '}'
    ].join('');
    (document.head || document.documentElement).appendChild(css);
  })();

  // v272：试看转化埋点（匿名直写 public.conv_events，仅写不可读；任何失败静默，不阻塞试看）
  function trackPv(ev, extra) {
    try {
      var doc = { id: 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), ts: Date.now(), ev: ev, slug: slug, src: 'preview', page: (location.pathname || '').replace(/^\//, '') };
      if (extra) for (var k in extra) if (extra[k] !== undefined && extra[k] !== null && extra[k] !== '') doc[k] = extra[k];
      try { if (ls('aidax_conv_test') === '1') doc.qa = 1; } catch (e) {}
      try { var lk = 'aidax_conv_local'; var la = JSON.parse(localStorage.getItem(lk) || '[]'); la.push(doc); if (la.length > 200) la = la.slice(-200); localStorage.setItem(lk, JSON.stringify(la)); } catch (e) {}
      try {
        fetch(SB_URL + '/rest/v1/conv_events', {
          method: 'POST', keepalive: true,
          headers: { 'Content-Type': 'application/json', 'apikey': SB_ANON, 'Authorization': 'Bearer ' + SB_ANON, 'Prefer': 'return=minimal' },
          body: JSON.stringify({ id: doc.id, doc: doc })
        }).catch(function () {});
      } catch (e) {}
    } catch (e) {}
  }

  /* ==================== v278：学习进度记忆（手机 localStorage 被清兜底） ====================
   * 背景：v274/v275 的 aidax_m 镜像只保登录态与 JWT；手机 WebView 清 localStorage 后
   *   课程进度 STORE 与 ai_training_progress 全丢，重进只能从 M0U1 手动选单元。
   * 修法（前端零改课程 JS、零数据库变更）：
   *   1) 会话先从 aidax_m 恢复（与本文件后面 1) 逻辑一致，提前到分支之前以便本地也可测）；
   *   2) 新增首方 Cookie aidax_p（90 天，仅精简恢复点：cur + 已结算单元 + 最近 20 个屏位，
   *      带 ownerKey 隔离，超 3600 字符自动降级，绝不覆盖本机已有进度）；
   *   3) 主站 ?m=Mx 深链若与上次所在模块一致，去掉 m 参数，避免拉回模块首单元；
   *   4) 注入课程脚本后，屏级位置 prog.pos[prog.cur] 通过圆点点击恢复，并周期/离页写镜像。
   * ==================================================================================== */
  function ownerKeyOf(s) {
    if (!s || (!s.user && !s.name)) return '';
    if (s.role === 'admin') return 'admin';
    if (s.role === 'ent') return s.loginId ? 'ent:acct:' + s.loginId : 'ent:' + (s.companyId || s.company || '');
    if (s.loginType === 'user' && s.loginId) return 'user:' + s.loginId;
    if (s.loginType === 'guest' && s.loginId) return 'guest:' + (s.company || '') + ':' + (s.phone || '') + ':' + s.loginId;
    if (s.phone) return 'guest:' + (s.company || '') + ':' + s.phone;
    if (s.loginId) return 'user:' + s.loginId;
    return '';
  }
  function progMirror() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)aidax_p=([^;]+)/);
      if (!m) return null;
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || !o.k || !o.v || !o.o || !o.t || (Date.now() - o.t > 90 * 86400 * 1000)) return null;
      return o;
    } catch (e) { return null; }
  }
  function writeProgMirror(o) {
    try {
      var v = encodeURIComponent(JSON.stringify(o));
      if (v.length > 3600) return false;
      document.cookie = 'aidax_p=' + v + '; path=/; max-age=' + (90 * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
      return true;
    } catch (e) { return false; }
  }
  function clearProgMirror() {
    try { document.cookie = 'aidax_p=; path=/; max-age=0' + (location.protocol === 'https:' ? '; Secure' : ''); } catch (e) {}
  }
  var _sess0 = jparse(ls('ai_training_session'));
  if (!(_sess0 && (_sess0.loginId || _sess0.phone || _sess0.user || _sess0.name))) {
    var _mir0 = cookieMirror();
    if (_mir0 && _mir0.s) {
      try { localStorage.setItem('ai_training_session', JSON.stringify(_mir0.s)); } catch (e) {}
      _sess0 = _mir0.s;
      if (_mir0.j && !ls('aidax_cloud_jwt')) {
        try { localStorage.setItem('aidax_cloud_jwt', _mir0.j); localStorage.setItem('aidax_cloud_jwt_at', _mir0.a || ''); } catch (e) {}
      }
    }
  }
  var _owner = ownerKeyOf(_sess0);
  var _restoredCur = '';
  if (!previewReq && !_owner && !cookieMirror()) clearProgMirror(); // 主动退出登录 → 清进度镜像
  if (!previewReq && _owner) {
    var _pm = progMirror();
    if (_pm && _pm.o === _owner && !ls(_pm.k)) {
      try {
        var rv = _pm.v || {};
        var exp = { cur: rv.cur || '', units: {}, pos: rv.pos || {}, posAt: rv.posAt || {}, quizzes: {} };
        Object.keys(rv.units || {}).forEach(function (uid) {
          var c = rv.units[uid] || {};
          exp.units[uid] = { done: !!c.d, watched: !!c.w, taskDone: !!c.t };
          if (typeof c.s === 'number') exp.units[uid].score = c.s;
        });
        (rv.done || []).forEach(function (uid) { if (!exp.units[uid]) exp.units[uid] = { done: true }; });
        localStorage.setItem(_pm.k, JSON.stringify(exp));
        _restoredCur = exp.cur;
      } catch (e) {}
    }
    // 本机已有进度时同样取上次单元（用于 ?m= 深链保护，不覆写本机账本）
    if (!_restoredCur) {
      var _own = findProgStore();
      if (_own && _own.v && _own.v.cur) _restoredCur = _own.v.cur;
      else if (_pm && _pm.o === _owner && _pm.v && _pm.v.cur) _restoredCur = _pm.v.cur;
    }
    // 深链保护：主站点模块卡 ?m=Mx 时，若上次就停在该模块，保留上次单元而不是回模块首单元
    if (_restoredCur && /^[Mm]\d+/.test(_restoredCur)) {
      var _mod = _restoredCur.slice(0, 2).toUpperCase();
      var _ms = (location.search || '').match(/[?&]m=(M\d+)/i);
      if (_ms && _ms[1].toUpperCase() === _mod) {
        try {
          var _u = new URL(location.href);
          _u.searchParams.delete('m');
          history.replaceState(null, '', _u.pathname + _u.search + _u.hash);
        } catch (e) {}
      }
    }
  }
  function findProgStore() {
    var best = null, bestAt = -1;
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (!k || k.indexOf('aidax_') !== 0) continue;
        var raw = localStorage.getItem(k);
        if (!raw || raw.length > 3000000) continue;
        var v; try { v = JSON.parse(raw); } catch (e) { continue; }
        if (!v || typeof v !== 'object' || typeof v.cur !== 'string' || !/^M\d+U\d+$/.test(v.cur) || !v.units || typeof v.units !== 'object') continue;
        var at = 0, pa = v.posAt || {};
        for (var u in pa) { if (pa[u] > at) at = pa[u]; }
        if (at > bestAt) { bestAt = at; best = { k: k, v: v }; }
      }
    } catch (e) {}
    return best;
  }
  function compactProg(v) {
    var o = { cur: v.cur, units: {}, pos: {}, posAt: {} }, done = [];
    Object.keys(v.units || {}).forEach(function (uid) {
      var u = v.units[uid] || {}, c = {};
      if (u.done) c.d = 1;
      if (u.watched) c.w = 1;
      if (u.taskDone) c.t = 1;
      if (typeof u.score === 'number') c.s = u.score;
      if (Object.keys(c).length) o.units[uid] = c;
    });
    var pk = Object.keys(v.pos || {}).map(function (uid) {
      return { uid: uid, p: v.pos[uid], at: (v.posAt || {})[uid] || 0 };
    }).filter(function (x) { return typeof x.p === 'number' && x.p >= 0; })
      .sort(function (a, b) { return b.at - a.at; });
    pk.slice(0, 20).forEach(function (x) { o.pos[x.uid] = x.p; o.posAt[x.uid] = x.at; });
    var full = { k: '', o: _owner, t: Date.now(), v: o };
    if (JSON.stringify(full).length <= 3300) return o;
    // 降级：只保上次位置 + 最近 8 个屏位 + 已结算 uid 列表
    o.units = {};
    o.pos = {}; o.posAt = {};
    pk.slice(0, 8).forEach(function (x) { o.pos[x.uid] = x.p; o.posAt[x.uid] = x.at; });
    Object.keys(v.units || {}).forEach(function (uid) { if (v.units[uid] && v.units[uid].done) done.push(uid); });
    o.done = done;
    return o;
  }
  var _lastMirror = '';
  function syncProgMirror(force) {
    if (!_owner || previewReq) return;
    var found = findProgStore();
    if (!found) return;
    var o = { k: found.k, o: _owner, t: Date.now(), v: compactProg(found.v) };
    var core = JSON.stringify({ k: o.k, o: o.o, v: o.v });
    if (!force && core === _lastMirror) return;
    if (writeProgMirror(o)) _lastMirror = core;
  }
  if (!previewReq) {
    setTimeout(function () { syncProgMirror(true); }, 400);
    setInterval(function () { syncProgMirror(false); }, 2000);
    ['pagehide', 'beforeunload'].forEach(function (ev) {
      window.addEventListener(ev, function () { syncProgMirror(true); });
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') syncProgMirror(true);
    });
    // 屏级位置恢复：引擎 makePlayer 固定从 0 屏起，点对应圆点跳到上次屏
    setTimeout(function () {
      try {
        var p = eval('(typeof prog!=="undefined")?prog:null');
        if (p && p.cur && p.pos && p.pos[p.cur] > 0) {
          var dots = document.querySelectorAll('#p-dots i');
          if (dots[p.pos[p.cur]]) dots[p.pos[p.cur]].click();
        }
      } catch (e) {}
    }, 800);
  }

  // 本地开发/走查（非试看）：直接加载同目录静态课程 JS（线上域名不会进入此分支）
  if (!previewReq && isLocal && localSrc) {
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
    } else if (kind === 'preview-error') {
      d.innerHTML = '<div class="ax-card">' +
        '<div class="ax-ico">🎬</div>' +
        '<h2>试看加载失败</h2>' +
        '<p>免费试看第 1 个单元暂时没有加载出来，可能是网络抖动。请重试一次；也可以直接查看价格或输入邀请码开通完整课程。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="javascript:location.reload()">重新加载试看</a>' +
        '<a class="ax-ghost" href="app.html?redeem=1">输入邀请码开通</a>' +
        '<a class="ax-ghost" href="index.html#price">查看价格</a>' +
        '</div>' +
        '<div class="ax-price">体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 11 门课）</div>' +
        '</div>';
    } else if (kind === 'auth-expired') {
      d.innerHTML = '<div class="ax-card">' +
        '<div class="ax-ico">🔐</div>' +
        '<h2>登录状态已过期</h2>' +
        '<p>登录凭证已失效（长时间未使用，或换了浏览器 / 清理过缓存）。打开学习中心会自动续上登录状态；如仍提示，请重新登录一次再回来。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">打开学习中心</a>' +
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

  // v270：音频走签名网关 —— 正常鉴权成功且响应带 audio.ticket 时，注入课程脚本后包装全局 audUrl/audAlt
  //       （试看模式与本地 loopback 不改写：试看不下发音频票据，本地走相对路径 audLocal）
  function wrapAudio(res) {
    var A = res && res.audio;
    if (!A || !A.base || !A.ticket) return false;
    window.audUrl = function (p) {
      if (!p) return '';
      if (/^https?:/i.test(p)) return p;
      return A.base + '?p=' + encodeURIComponent(String(p).replace(/^\.?\//, '')) + '&t=' + encodeURIComponent(A.ticket);
    };
    window.audAlt = function () { return ''; };   // 不再切 jsdelivr（音频仓库已私有）
    window.AX_AUDIO_GATE = { ok: true, base: A.base, exp: A.exp || 0 };
    return true;
  }

  // v270：课程脚本自带 `function audUrl(p)`（脚本实例化时 hoisted）；在脚本正文最前面先赋值
  //       window.audUrl = 网关包装函数 —— 之后正文里所有 audUrl(...) 调用（含脚本自初始化预加载）
  //       都走签名网关。仅正常鉴权（mode=server）且响应带 audio.ticket 时启用。
  function audioPrelude(res) {
    var A = res && res.audio;
    if (!A || !A.base || !A.ticket) return '';
    return '(function(){var A=' + JSON.stringify({ base: A.base, ticket: A.ticket, exp: A.exp || 0 }) + ';' +
      'window.__AX_AUDIO=A;window.AX_AUDIO_GATE={ok:true,base:A.base,exp:A.exp||0};' +
      'window.audUrl=function(p){if(!p)return "";if(/^https?:/i.test(p))return p;' +
      'return A.base+"?p="+encodeURIComponent(String(p).replace(/^[.\\/]+/,""))+"&t="+encodeURIComponent(A.ticket);};' +
      'window.audAlt=function(){return "";};' +
      '})();\n';
  }

  // 注入课程脚本（同步执行，保证后续内联脚本能读到 COURSE 等全局）
  function inject(res, mode) {
    var s = document.createElement('script');
    s.setAttribute('data-course-auth', mode === 'preview' ? 'v270-preview' : 'v270');
    s.setAttribute('data-slug', slug);
    var pre = audioPrelude(res);
    s.textContent = pre + res.content;
    (document.body || document.head || document.documentElement).appendChild(s);
    window.AX_GATE = { ok: true, reason: mode === 'preview' ? 'preview' : 'ok' };
    window.AX_COURSE_AUTH = {
      ok: true, mode: mode, slug: slug, version: res.version || '',
      bytes: res.bytes || 0, sha256: res.sha256 || ''
    };
    if (mode === 'preview') {
      window.AX_COURSE_AUTH.preview = true;
      mountPreviewBar();
    }
    window.AX_COURSE_AUTH.audioGated = !!(res && res.audio && res.audio.base && res.audio.ticket);
  }

  function mountPreviewBar() {
    if (document.getElementById('ax-preview-bar')) return;
    var css = document.createElement('style');
    css.id = 'ax-preview-bar-css';
    css.textContent = [
      '#ax-preview-bar{position:sticky;top:0;z-index:99990;flex:none;display:flex;align-items:center;gap:10px;flex-wrap:wrap;',
      'background:#1a5cff;color:#fff;padding:8px 16px;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;',
      'font-size:13px;line-height:1.5;box-shadow:0 2px 10px rgba(26,92,255,.25)}',
      '#ax-preview-bar .ax-pb-txt{flex:1;min-width:240px}',
      '#ax-preview-bar .ax-pb-txt b{display:inline-block;background:#fff;color:#1a5cff;border-radius:5px;padding:0 6px;margin-right:4px;font-size:12px}',
      '#ax-preview-bar .ax-pb-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
      '#ax-preview-bar .ax-pb-btn{display:inline-flex;align-items:center;height:28px;padding:0 12px;border-radius:8px;',
      'background:#fff;color:#1a5cff;font-size:12.5px;font-weight:700;text-decoration:none;white-space:nowrap}',
      '#ax-preview-bar .ax-pb-btn.ax-pb-ghost{background:rgba(255,255,255,.16);color:#fff;border:1px solid rgba(255,255,255,.55)}',
      '#ax-preview-bar .ax-pb-x{background:none;border:0;color:#fff;font-size:20px;line-height:1;cursor:pointer;padding:0 4px;opacity:.85}',
      '#ax-preview-bar .ax-pb-short{display:none}',
      '@media (max-width:640px){#ax-preview-bar{padding:7px 10px;font-size:12px;gap:7px}'
      + '#ax-preview-bar .ax-pb-txt{min-width:100%;line-height:1.45}'
      + '#ax-preview-bar .ax-pb-long{display:none}#ax-preview-bar .ax-pb-short{display:inline}'
      + '#ax-preview-bar .ax-pb-btn{height:36px;padding:0 14px;font-size:13px}'
      + '#ax-preview-bar .ax-pb-x{width:36px;height:36px;font-size:22px;display:inline-flex;align-items:center;justify-content:center;padding:0}}'
    ].join('');
    (document.head || document.documentElement).appendChild(css);
    var bar = document.createElement('div');
    bar.id = 'ax-preview-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', '试看版说明');
    bar.innerHTML = '<div class="ax-pb-txt"><b>试看版</b>' +
      '<span class="ax-pb-long">仅开放第 1 个单元「开篇」｜体验版 ¥199 / 14 天（第一章试听）→ 标准版 ¥699 / 账号 / 年（全量 11 门课）</span>' +
      '<span class="ax-pb-short">仅第 1 单元｜体验 ¥199/14天 → 标准 ¥699/年（11 门课）</span></div>' +
      '<div class="ax-pb-acts">' +
      '<a class="ax-pb-btn" id="ax-pv-redeem" href="app.html?redeem=1">输入邀请码开通 →</a>' +
      '<a class="ax-pb-btn ax-pb-ghost" id="ax-pv-price" href="index.html#price">查看价格 →</a>' +
      '<button type="button" class="ax-pb-x" aria-label="关闭试看提示" title="关闭">×</button>' +
      '</div>';
    var body = document.body || document.documentElement;
    body.insertBefore(bar, body.firstChild);
    bar.querySelector('.ax-pb-x').onclick = function () { if (bar.parentNode) bar.parentNode.removeChild(bar); };
    var pvRedeem = bar.querySelector('#ax-pv-redeem'); if (pvRedeem) pvRedeem.addEventListener('click', function () { trackPv('preview_redeem_click'); });
    var pvPrice = bar.querySelector('#ax-pv-price'); if (pvPrice) pvPrice.addEventListener('click', function () { trackPv('preview_price_click'); });
    trackPv('preview_view');
  }

  // 1) 登录态 & JWT
  function jwtExpMs(tok) {
    try {
      var p = String(tok || '').split('.'); if (p.length !== 3) return 0;
      var b = p[1].replace(/-/g, '+').replace(/_/g, '/'); b += '='.repeat((4 - b.length % 4) % 4);
      var j = JSON.parse(atob(b));
      return (j && j.exp) ? j.exp * 1000 : 0;
    } catch (e) { return 0; }
  }
  function syncRpc(name, body) {
    try {
      var x = new XMLHttpRequest();
      x.open('POST', SB_URL + '/rest/v1/rpc/' + name, false);
      x.setRequestHeader('Content-Type', 'application/json');
      x.setRequestHeader('apikey', SB_ANON);
      x.setRequestHeader('Authorization', 'Bearer ' + SB_ANON);
      x.send(JSON.stringify(body));
      if (x.status === 200) return JSON.parse(x.responseText || '{}');
    } catch (e) {}
    return null;
  }
  function cookieMirror() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)aidax_m=([^;]+)/);
      if (!m) return null;
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || !o.s || !o.t || (Date.now() - o.t > 90 * 86400 * 1000)) return null;
      return o;
    } catch (e) { return null; }
  }
  function guestOwner(s) {
    if (s.loginId) return 'guest:' + (s.company || '') + ':' + (s.phone || '') + ':' + s.loginId;
    if (s.phone) return 'guest:' + (s.company || '') + ':' + s.phone;
    return '';
  }
  var sess = jparse(ls('ai_training_session'));
  // v274：手机端 localStorage 被清时，用主站写入的镜像 Cookie 恢复会话与凭证
  if (!(sess && (sess.loginId || sess.phone || sess.user || sess.name))) {
    var _mir = cookieMirror();
    if (_mir && _mir.s) {
      try { localStorage.setItem('ai_training_session', JSON.stringify(_mir.s)); } catch (e) {}
      sess = _mir.s;
      if (_mir.j && !ls('aidax_cloud_jwt')) {
        try { localStorage.setItem('aidax_cloud_jwt', _mir.j); localStorage.setItem('aidax_cloud_jwt_at', _mir.a || ''); } catch (e) {}
      }
    }
  }
  if (sess.timestamp && (Date.now() - sess.timestamp > 12 * 3600 * 1000)) sess = {};
  var logged = !!(sess && (sess.loginId || sess.phone || sess.user || sess.name));
  var jwt = ls('aidax_cloud_jwt');

  // 1.5) v274：凭证将过期（5 分钟内）/已过期 → 同步滑动续期（服务端验签，过期 90 天内可续一次）
  var renewedNow = false;
  if (logged && jwt) {
    var _exp = jwtExpMs(jwt);
    if (!_exp || (_exp - Date.now() < 5 * 60 * 1000)) {
      var _rj = syncRpc('aidax_renew_token', { p_jwt: jwt });
      if (_rj && _rj.jwt) {
        try { localStorage.setItem('aidax_cloud_jwt', _rj.jwt); localStorage.setItem('aidax_cloud_jwt_at', String(Date.now())); } catch (e) {}
        jwt = _rj.jwt; renewedNow = true;
      }
    }
  }
  // 没有凭证的游客会话：同步无密码重签，避免直接判过期
  if (logged && !jwt && sess.loginType === 'guest' && sess.company && sess.phone) {
    var _mj = syncRpc('mint_token', { p_type: 'guest', p_company: sess.company, p_phone: sess.phone, p_loginId: sess.loginId || '', p_owner: guestOwner(sess) });
    if (_mj && _mj.jwt) {
      try { localStorage.setItem('aidax_cloud_jwt', _mj.jwt); localStorage.setItem('aidax_cloud_jwt_at', String(Date.now())); } catch (e) {}
      jwt = _mj.jwt; renewedNow = true;
    }
  }
  // 续期成功顺手刷新镜像 Cookie，主站下次打开拿到的是新凭证
  if (renewedNow) {
    try {
      var _mv = encodeURIComponent(JSON.stringify({ s: sess, j: jwt, a: String(Date.now()), t: Date.now() }));
      if (_mv.length <= 3800) document.cookie = 'aidax_m=' + _mv + '; path=/; max-age=' + (90 * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    } catch (e) {}
  }

  // 2) 已登录：先走正常鉴权 RPC（服务端验签 + 权益校验；本地缓存不可信）
  var serverErr = null;
  if (logged && jwt) {
    var xhr;
    try {
      xhr = new XMLHttpRequest();
      xhr.open('POST', SB_URL + '/rest/v1/rpc/aidax_course_content', false);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('apikey', SB_ANON);
      xhr.setRequestHeader('Authorization', 'Bearer ' + jwt);
      xhr.send(JSON.stringify({ p_slug: slug }));
    } catch (e) {
      xhr = null; serverErr = { kind: 'auth-expired', reason: 'network' };
    }
    if (xhr) {
      if (xhr.status !== 200) {
        serverErr = { kind: 'auth-expired', reason: 'http-' + xhr.status };
      } else {
        var res = null;
        try { res = JSON.parse(xhr.responseText || '{}'); } catch (e) { res = null; }
        if (res && res.ok && typeof res.content === 'string' && res.content) {
          try { inject(res, 'server'); } catch (e) { deny('auth-expired', 'inject-failed'); }
          return;
        }
        var why = (res && res.reason) || 'no-entitlement';
        serverErr = { kind: why === 'no-entitlement' ? 'no-entitlement' : 'auth-expired', reason: why };
      }
    }
    if (!previewReq) {
      deny(serverErr.kind, serverErr.reason);
      return;
    }
  }

  // 3) 试看分支（?preview=1）：未登录 / 无权益 / 登录已过期 → 匿名调试看 RPC（服务端裁剪，只含第 1 单元）
  if (previewReq) {
    var px;
    try {
      px = new XMLHttpRequest();
      px.open('POST', SB_URL + '/rest/v1/rpc/aidax_course_preview', false);
      px.setRequestHeader('Content-Type', 'application/json');
      px.setRequestHeader('apikey', SB_ANON);
      px.setRequestHeader('Authorization', 'Bearer ' + SB_ANON);
      px.send(JSON.stringify({ p_slug: slug }));
    } catch (e) {
      px = null;
    }
    if (px && px.status === 200) {
      var pres = null;
      try { pres = JSON.parse(px.responseText || '{}'); } catch (e) { pres = null; }
      if (pres && pres.ok && typeof pres.content === 'string' && pres.content) {
        try { inject(pres, 'preview'); } catch (e) { deny('preview-error', 'inject-failed'); }
        return;
      }
    }
    deny('preview-error', 'preview-failed');
    return;
  }

  // 4) 非试看：未登录 / 无 JWT（与 v268 行为一致）
  if (!logged) { deny('no-session', 'no-session'); return; }
  if (!jwt) { deny('auth-expired', 'no-jwt'); return; }
  if (serverErr) { deny(serverErr.kind, serverErr.reason); return; }
  deny('auth-expired', 'unknown');
})();
