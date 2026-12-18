#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v274 课程鉴权加载器补丁：course_auth.v272.js -> course_auth.v274.js（幂等，支持 --check）

在 v272（服务端鉴权 + 试看 + 音频票据 + 试看埋点）基础上只新增登录态持久化：
  1) 主站写入的镜像 Cookie `aidax_m`：localStorage 被清时同步恢复会话与云端凭证；
  2) 凭证将过期（5 分钟内）/已过期：同步调 aidax_renew_token 滑动续期（过期 30 天内可续），
     避免隔天打开课程页被 401 拦成「登录状态已过期」；
  3) 游客会话缺凭证时同步无密码重签；
  4) 更新「登录状态已过期」遮罩文案（自动续期失败才显示）。
"""
import sys, os

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
SRC = os.path.join(ROOT, 'js', 'course_auth.v272.js')
DST = os.path.join(ROOT, 'js', 'course_auth.v274.js')
CHECK = '--check' in sys.argv

s = open(SRC, encoding='utf-8').read()

OLD1 = """  // 1) 登录态 & JWT
  var sess = jparse(ls('ai_training_session'));
  if (sess.timestamp && (Date.now() - sess.timestamp > 12 * 3600 * 1000)) sess = {};
  var logged = !!(sess && (sess.loginId || sess.phone || sess.user || sess.name));
  var jwt = ls('aidax_cloud_jwt');
"""

NEW1 = """  // 1) 登录态 & JWT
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
      var m = document.cookie.match(/(?:^|;\\s*)aidax_m=([^;]+)/);
      if (!m) return null;
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || !o.s || !o.t || (Date.now() - o.t > 30 * 86400 * 1000)) return null;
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

  // 1.5) v274：凭证将过期（5 分钟内）/已过期 → 同步滑动续期（服务端验签，过期 30 天内可续一次）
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
      if (_mv.length <= 3800) document.cookie = 'aidax_m=' + _mv + '; path=/; max-age=' + (30 * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    } catch (e) {}
  }
"""

OLD2 = """        '<p>为保护课程内容，观看前需要向学习中心重新确认一次登录状态。请回到学习中心（会自动刷新登录凭证）后重新打开本课程。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">回学习中心刷新</a>' +"""
NEW2 = """        '<p>登录凭证已失效（长时间未使用，或换了浏览器 / 清理过缓存）。打开学习中心会自动续上登录状态；如仍提示，请重新登录一次再回来。</p>' +
        '<div class="ax-btns">' +
        '<a class="ax-primary" href="app.html">打开学习中心</a>' +"""

for name, old in [('N1 登录态/续期', OLD1), ('N2 过期文案', OLD2)]:
    c = s.count(old)
    if c != 1:
        print('FAIL', name, 'expected 1 occurrence, got', c); sys.exit(1)

out = s.replace(OLD1, NEW1, 1).replace(OLD2, NEW2, 1)
out = out.replace("/* AIDAX 课程内容服务端鉴权加载器 v272（2026-12-17）",
                  "/* AIDAX 课程内容服务端鉴权加载器 v274（2026-12-18）\n * v274：新增登录态持久化 —— JWT 将过期/已过期时同步滑动续期（aidax_renew_token，过期 30 天内可续）；\n *        localStorage 被清时用主站镜像 Cookie 恢复会话与凭证；游客缺凭证时同步无密码重签。", 1)

if CHECK:
    if not os.path.exists(DST):
        print('CHECK FAIL: js/course_auth.v274.js 不存在'); sys.exit(1)
    cur = open(DST, encoding='utf-8').read()
    print('CHECK OK' if cur == out else 'CHECK FAIL: course_auth.v274.js 与补丁结果不一致')
    sys.exit(0 if cur == out else 1)

open(DST, 'w', encoding='utf-8').write(out)
print('PATCH OK -> js/course_auth.v274.js', len(out), 'chars')
