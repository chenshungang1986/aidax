#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v274 登录态持久化补丁：app.v198.js -> app.v199.js（幂等，支持 --check）

修复「手机 web 登录后退出再进又要重新登录」：
  A. 登录凭证（aidax_cloud_jwt，12h）到期后主站启动时不续签，课程页服务端鉴权 401 → 登录状态已过期，
     "回学习中心刷新" 也刷不出新凭证 → 只能退出重登。新增滑动续期：
       启动时 / 定时器 / 切回前台 → S.ensureFreshToken() → RPC aidax_renew_token(旧 JWT) 换新 12h 令牌；
       同时 getQuizToken 对注册/企业/管理员也走续期。
  B. 手机 webview（微信/省电回收）偶发清 localStorage → 用首方 Cookie 镜像 aidax_m（30 天）兜底：
       渲染时写入镜像，启动时仅在 localStorage 没有会话时恢复；退出登录时同时清 Cookie 与令牌。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'app.v198.js')
DST = os.path.join(ROOT, 'js', 'app.v199.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

# ---------- A1. 顶部 SESSION HYGIENE：Cookie 镜像 + 启动恢复 ----------
OLD_A1 = """(function() {
  try {
    var s = localStorage.getItem('ai_training_session');
    if (!s) return;
    var d = JSON.parse(s);
    // 仅做 12 小时过期清理（清存储，不跳转）
    if (d && d.timestamp && (Date.now() - d.timestamp > 12 * 3600 * 1000)) {
      localStorage.removeItem('ai_training_session');
      localStorage.removeItem('ai_training_emp_role');
    }
  } catch(e) {
    localStorage.removeItem('ai_training_session');
  }
})();
"""
NEW_A1 = """// v274：手机端（微信内置浏览器 / 省电回收）偶发 localStorage 被清 → 登录态用首方 Cookie 兜底。
// 镜像 Cookie `aidax_m` = encodeURIComponent(JSON.stringify({s:会话, j:凭证, a:凭证签发时间, t:写入时间}))，30 天。
// 规则：只在 localStorage 没有会话时才恢复（绝不覆盖本机更新过的登录态）；退出登录必须同时清 Cookie。
window.__aidaxMirror = {
  get: function() {
    try {
      var m = document.cookie.match(/(?:^|;\\s*)aidax_m=([^;]+)/);
      if (!m) return null;
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || !o.s || !o.t || (Date.now() - o.t > 30 * 86400 * 1000)) return null;
      return o;
    } catch(e) { return null; }
  },
  write: function() {
    try {
      var raw = localStorage.getItem('ai_training_session'); if (!raw) return;
      var sess = JSON.parse(raw);
      var o = { s: sess, j: localStorage.getItem('aidax_cloud_jwt') || '', a: localStorage.getItem('aidax_cloud_jwt_at') || '', t: Date.now() };
      var v = encodeURIComponent(JSON.stringify(o));
      if (v.length > 3800) return; // 超 Cookie 上限就放弃镜像，不影响正常登录
      document.cookie = 'aidax_m=' + v + '; path=/; max-age=' + (30 * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    } catch(e) {}
  },
  clear: function() {
    try { document.cookie = 'aidax_m=; path=/; max-age=0' + (location.protocol === 'https:' ? '; Secure' : ''); } catch(e) {}
  }
};
(function() {
  try {
    var s = localStorage.getItem('ai_training_session');
    if (!s) {
      // v274：localStorage 被清空时尝试用 Cookie 镜像恢复登录态（含云端凭证，后续会自动续期）
      var mir = window.__aidaxMirror.get();
      if (mir && mir.s && (mir.s.role || mir.s.loginId || mir.s.phone || mir.s.user)) {
        s = JSON.stringify(mir.s);
        try { localStorage.setItem('ai_training_session', s); } catch(e) {}
        if (mir.j) { try { localStorage.setItem('aidax_cloud_jwt', mir.j); localStorage.setItem('aidax_cloud_jwt_at', mir.a || ''); } catch(e) {} }
      }
    }
    if (!s) return;
    var d = JSON.parse(s);
    // 仅做过期清理（带 timestamp 的老会话才校验，新会话不再写 timestamp → 长期有效）
    if (d && d.timestamp && (Date.now() - d.timestamp > 12 * 3600 * 1000)) {
      localStorage.removeItem('ai_training_session');
      localStorage.removeItem('ai_training_emp_role');
      window.__aidaxMirror.clear();
    }
  } catch(e) {
    localStorage.removeItem('ai_training_session');
  }
})();
"""

# ---------- A2. 续期函数：插在 S.mintCloudToken 之后 / 定时器之前 ----------
OLD_A2 = """// 定时续期（JWT 1h 有效，50min 时若仍有会话则重签）。
// 仅游客可无密码续期；企业/管理员/注册密码不落地，超期后由重新登录续签（期间云端降级为本地）。
setInterval(function(){
  try {
    if (!S._cloudJwt) return;
    if (Date.now() - (S._cloudJwtAt || 0) < 11*3600*1000) return; // v268: 11h 后尝试续签
    var s = getSessionSafe();
    if (!s || !s.role) { S._cloudJwt = null; localStorage.removeItem('aidax_cloud_jwt'); return; }
    if (s.loginType === 'guest') S.mintCloudToken({ type:'guest', company: s.company, phone: s.phone });
  } catch(e){}
}, 5*60*1000);
"""
NEW_A2 = """// v274：登录凭证滑动续期 —— 用旧 JWT 调 aidax_renew_token 换一枚新 12h 令牌（服务端验签 + 沿用身份 claims）。
// 修复：12h 到期后课程页服务端鉴权 401「登录状态已过期」，主站启动却不续签，回学习中心也刷不出新凭证 → 只能退出重登。
function _jwtExpMs(tok){
  try {
    var p = String(tok || '').split('.'); if (p.length !== 3) return 0;
    var b = p[1].replace(/-/g, '+').replace(/_/g, '/'); b += '='.repeat((4 - b.length % 4) % 4);
    var j = JSON.parse(atob(b));
    return (j && j.exp) ? j.exp * 1000 : 0;
  } catch(e) { return 0; }
}
function tokenNeedsRenew(){
  try {
    var tok = localStorage.getItem('aidax_cloud_jwt') || '';
    if (!tok) return true;
    var exp = _jwtExpMs(tok), at = parseInt(localStorage.getItem('aidax_cloud_jwt_at') || '0', 10) || 0;
    if (!exp) return true;
    if (exp - Date.now() < 2 * 3600 * 1000) return true;   // 2h 内到期 → 提前续
    if (at && (Date.now() - at > 6 * 3600 * 1000)) return true; // 距上次签发超 6h → 滑动续期，隔天再开也不过期
    return false;
  } catch(e) { return false; }
}
S._jwtExpMs = _jwtExpMs;
S.renewCloudToken = function(cb){
  cb = cb || function(){};
  try {
    var cfg = cloudConfig();
    var cur = S._cloudJwt || localStorage.getItem('aidax_cloud_jwt') || '';
    if (!cfg || !cfg.supabaseUrl || !cur) { cb(false); return; }
    var fnUrl = cfg.supabaseUrl.replace(/\\/$/, '') + '/rest/v1/rpc/aidax_renew_token';
    fetch(fnUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': cfg.supabaseAnonKey, 'Authorization': 'Bearer ' + cfg.supabaseAnonKey },
      body: JSON.stringify({ p_jwt: cur })
    }).then(function(r){ return r.json(); }).then(function(j){
      if (j && j.jwt) {
        S._cloudJwt = j.jwt; S._cloudJwtAt = Date.now();
        try {
          localStorage.setItem('aidax_cloud_jwt', j.jwt);
          localStorage.setItem('aidax_cloud_jwt_at', String(S._cloudJwtAt));
        } catch(e) {}
        _sbClient = undefined;
        try { window.__aidaxMirror && window.__aidaxMirror.write(); } catch(e) {}
        cb(true, j);
        setTimeout(function(){ try { if (sbClient()) bootCloud(); } catch(e){} }, 0);
        return;
      }
      // 续期被拒（超宽限期/凭证无效）不清旧令牌：仍在有效期内 sbClient 照常可用，过期请重新登录
      cb(false, j);
    }).catch(function(){ cb(false); });
  } catch(e) { cb(false); }
};
// 统一入口：启动 / 切回前台 / 定时器 / 测评取令牌 都走这里判断是否需要续期
S.ensureFreshToken = function(cb){
  cb = cb || function(){};
  try {
    var s = getSessionSafe();
    if (!s || !s.role) { cb(false); return; }
    if (S._renewing) { cb(false); return; }
    var tok = localStorage.getItem('aidax_cloud_jwt') || '';
    if (tok && !tokenNeedsRenew()) { cb(true); return; }
    if (!tok) {
      // 没有凭证：游客可无密码重签；注册/企业/管理员需重新登录（不静默失败）
      if (s.loginType === 'guest' && s.company && s.phone) {
        S._renewing = true;
        S.mintCloudToken({ type:'guest', company: s.company, phone: s.phone, loginId: s.loginId || '' }, function(){ S._renewing = false; cb(!!S._cloudJwt); });
      } else { cb(false); }
      return;
    }
    S._renewing = true;
    S.renewCloudToken(function(ok){ S._renewing = false; cb(ok); });
  } catch(e) { S._renewing = false; cb(false); }
};
// 定时续期（每 5 分钟看一次）：v274 起所有账号都能滑动续期，不再只给游客续；开启的页面长期不用重登
setInterval(function(){
  try {
    var s = getSessionSafe();
    if (!s || !s.role) return;
    if (typeof tokenNeedsRenew === 'function' && tokenNeedsRenew()) S.ensureFreshToken();
  } catch(e){}
}, 5*60*1000);
"""

# ---------- A3. getQuizToken：注册/企业/管理员也走续期 ----------
OLD_A3 = """    if (s && (s.loginType === 'admin' || s.loginType === 'ent' || s.loginType === 'user')) { cb(S._cloudJwt || ''); return; }
"""
NEW_A3 = """    if (s && (s.loginType === 'admin' || s.loginType === 'ent' || s.loginType === 'user')) {
      // v274：到期前先滑动续期，拿不到新凭证再用旧令牌
      if (typeof tokenNeedsRenew === 'function' && tokenNeedsRenew()) S.ensureFreshToken(function(){ cb(S._cloudJwt || ''); });
      else cb(S._cloudJwt || '');
      return;
    }
"""

# ---------- A4. 启动时静默续期 + 切回前台续期 ----------
OLD_A4 = """  } catch(e){}
  bootCloud();
  // v216: 登录后从云端复核邀请码激活态（跨设备一致、到期自动失效）
"""
NEW_A4 = """  } catch(e){}
  bootCloud();
  // v274：已有登录会话时静默续期登录凭证（课程页服务端鉴权依赖 aidax_cloud_jwt；过期后靠它自动换新）
  try { if (!_needsReLogin && (_sessRole === 'learner' || _sessRole === 'ent' || _sessRole === 'admin')) S.ensureFreshToken(); } catch(e){}
  // v274：手机从后台切回（页面没重载）也续一次，避免回来直接点课程撞上过期凭证
  try {
    document.addEventListener('visibilitychange', function(){
      if (document.hidden) return;
      try { var _ss = getSessionSafe(); if (_ss && _ss.role) S.ensureFreshToken(); } catch(e){}
    });
  } catch(e){}
  // v216: 登录后从云端复核邀请码激活态（跨设备一致、到期自动失效）
"""

# ---------- A5. render 末尾写镜像 Cookie ----------
OLD_A5 = """  if (S.view !== 'login') saveScene();   // v247：场景落盘，刷新/回站不用重选
"""
NEW_A5 = """  if (S.view !== 'login') saveScene();   // v247：场景落盘，刷新/回站不用重选
  if (S.view !== 'login') { try { window.__aidaxMirror && window.__aidaxMirror.write(); } catch(e){} } // v274：登录态写 Cookie 镜像
"""

# ---------- A6. S.logout 清凭证与镜像 ----------
OLD_A6 = """S.logout = function() {
  stopVoice();
  localStorage.removeItem('ai_training_session');
  localStorage.removeItem('ai_training_emp_role');
  window.location.replace('index.html');
};
"""
NEW_A6 = """S.logout = function() {
  stopVoice();
  localStorage.removeItem('ai_training_session');
  localStorage.removeItem('ai_training_emp_role');
  // v274：退出登录一并清云端凭证与镜像 Cookie（否则下次会被 Cookie 自动恢复）
  try { localStorage.removeItem('aidax_cloud_jwt'); localStorage.removeItem('aidax_cloud_jwt_at'); } catch(e){}
  S._cloudJwt = null; S._cloudJwtAt = 0;
  try { window.__aidaxMirror && window.__aidaxMirror.clear(); } catch(e){}
  window.location.replace('index.html');
};
"""

PAIRS = [('A1 会话卫生/镜像', OLD_A1, NEW_A1), ('A2 续期函数', OLD_A2, NEW_A2), ('A3 getQuizToken', OLD_A3, NEW_A3),
         ('A4 启动续期', OLD_A4, NEW_A4), ('A5 render 镜像', OLD_A5, NEW_A5), ('A6 logout', OLD_A6, NEW_A6)]

for name, old, new in PAIRS:
    c = s.count(old)
    if c != 1:
        print('FAIL', name, 'expected 1 occurrence, got', c); sys.exit(1)

out = s
for name, old, new in PAIRS:
    out = out.replace(old, new, 1)

if CHECK:
    if not os.path.exists(DST):
        print('CHECK FAIL: js/app.v199.js 不存在'); sys.exit(1)
    cur = open(DST, encoding='utf-8').read()
    print('CHECK OK' if cur == out else 'CHECK FAIL: app.v199.js 与补丁结果不一致')
    sys.exit(0 if cur == out else 1)

open(DST, 'w', encoding='utf-8').write(out)
print('PATCH OK -> js/app.v199.js', len(out), 'chars')
