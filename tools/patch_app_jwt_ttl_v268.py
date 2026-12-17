#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v268 主站 JWT 有效期对齐（app.v194.js -> app.v195.js）

mint_token 签发的 JWT 由 1h 调为 12h（与前端会话 12h 对齐），配合课程页服务端鉴权：
课程页用 localStorage.aidax_cloud_jwt 调 aidax_course_content；若仍按 50min 判定过期，
主站会把有效 token 清掉/重新签发失败，导致已登录学员刷新课程页被拦。
仅调整 4 处有效期阈值：
  1) ensureCloudJwt 缓存复用：50min → 11h
  2) sbClient 选用 JWT：60min → 12h
  3) 重签失败保留旧 token：50min → 12h（到 exp 为止）
  4) 定时续期阈值：50min → 11h
用法：python3 tools/patch_app_jwt_ttl_v268.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/app.v194.js'
DST = 'js/app.v195.js'
PATCHES = [
    ("if (S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 50 * 60 * 1000)) { cb(S._cloudJwt); return; }",
     "// v268：JWT 有效期已调为 12h（与前端会话一致），缓存复用阈值 50min → 11h\n  if (S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 11 * 3600 * 1000)) { cb(S._cloudJwt); return; }"),
    ("(Date.now() - (S._cloudJwtAt || 0) < 60*60*1000)) ? S._cloudJwt : null;",
     "(Date.now() - (S._cloudJwtAt || 0) < 12*3600*1000)) ? S._cloudJwt : null; // v268: JWT 12h"),
    ("var _keep = S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 50*60*1000);",
     "var _keep = S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 12*3600*1000); // v268: 重签失败保留到 exp"),
    ("if (Date.now() - (S._cloudJwtAt || 0) < 50*60*1000) return;",
     "if (Date.now() - (S._cloudJwtAt || 0) < 11*3600*1000) return; // v268: 11h 后尝试续签"),
]


def main():
    s = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    for old, new in PATCHES:
        n = s.count(old)
        if n == 1:
            s = s.replace(old, new)
        elif n == 0 and new.split('\n')[-1] in s:
            continue  # 幂等（已是目标写法）
        else:
            raise AssertionError(('pattern count', old[:60], n))
    assert s.count('50 * 60 * 1000') == 0 and s.count('50*60*1000') == 0, 'still has old 50min thresholds'
    if CHECK:
        print('CHECK OK', SRC, '->', DST, len(s))
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(s)
    p = os.path.join(ROOT, 'app.html')
    html = open(p, encoding='utf-8').read()
    oldref = './js/app.v194.js?v=266'
    assert html.count(oldref) == 2, html.count(oldref)
    open(p, 'w', encoding='utf-8').write(html.replace(oldref, './js/app.v195.js?v=268'))
    print('WROTE js/' + DST, len(s), '| app.html -> v268')


if __name__ == '__main__':
    main()
