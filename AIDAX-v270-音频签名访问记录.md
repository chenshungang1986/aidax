# AIDAX v270 · 音频私有化 + 签名网关上线记录

- 日期：2026-12-16
- 目标：把 9 门课引用的 5040 个音频文件从公开 CDN（`chenshungang1986/aidax-audio`）与主仓库 `audio/` 移到 Supabase Storage 私有桶，前端只能凭服务端签发的短期 HMAC 票据经 Edge Function 换取签名 URL 播放；最后把公开音频仓置私有，旧链接失效。
- 结果：**已上线并完成置私有**（`js/course_auth.v270.js?v=270` + 9 个课程页 + Edge Function `aidax-audio` + RPC `aidax_course_content`/`aidax_course_preview` 追加 `audio` 票据）。
- 施工图：`AIDAX-夜间执行清单-结果页转化与安全收尾-20261216.md` 第 2 节。
- 与施工图的一处**增补**：试看 RPC 也下发受限票据（`<slug>_pv`，仅第 1 单元用到的 7–13 个音频文件），否则音频仓置私有后 v269 刚上线的「免费试看第 1 单元」会没声音。网关代码零改动，只加 DB 前缀行 + RPC 字段。

## 1. 音频迁移（Storage 私有桶）

脚本 `scripts/migrate_audio_storage_v270.cjs`（幂等可续跑，支持 `--check`）：

- 从 `public.course_payloads.content` 正则提取 9 门课引用的全部音频路径：**5040 个唯一文件 / 848.0MB**（本地 `audio/` 副本 3186 个直读上传；`audio/p1split/` 1854 个走 gcore 主源 / raw 备源）。
- 建私有桶 `aidax-audio`（`public=false`，`file_size_limit=50MB`，`allowed_mime_types` 限音频），`POST /storage/v1/object/aidax-audio/<path>`（service_role）上传，并发 24。
- `node scripts/migrate_audio_storage_v270.cjs --check` → `BUCKET_OK 5040/5040 848.0MB`（`missingInTree 0`，`bucketObjects 5040`）。

## 2. 数据库（脚本 `scripts/apply_audio_gate_v270.cjs`，幂等）

- `public.aidax_secrets(k text primary key, v text)`：RLS 开 + revoke all from anon/authenticated，仅存 `audio_hmac`（32 字节随机 hex；同一份写到 Supabase Secrets `AIDAX_AUDIO_HMAC` 与本地 `.env` 追加项，不进仓库）。
- `public.course_audio_prefixes(slug text, prefix text)`：从各课 AUDIO 列表去重推导，**28 行 / 9 门课**（如 `dev_deep→audio/dev_deep/`、`auto_ai_pm→audio/p1split/auto_` + `audio/patch_join/auto_` + `audio/teachers/intro_chenguan_v2.m4a` 等，按课可以区分的粒度）。
- `public.aidax_course_content(p_slug)`：授权校验逻辑不变，返回体**追加**
  `audio: { base:'https://nyqiwjwzbpnepamldqto.supabase.co/functions/v1/aidax-audio', ticket:'<slug>.<exp>.<sig>', exp }`，
  `exp = now()+6h`，`sig = hex(HMAC_SHA256(secret, 'audio:v1:<slug>:<exp>'))`（pgcrypto `extensions.hmac`）。
- 试看受限票据（脚本 `scripts/apply_audio_preview_ticket_v270.cjs`）：为每门课新增 `<slug>_pv` 前缀组（从 `preview_content` 里实际引用的音频路径提取，**9 组 / 95 行**），并 `CREATE OR REPLACE aidax_course_preview` 追加同样结构的 `audio`（ticket slug 为 `<slug>_pv`）。除第 1 单元那 7–13 个文件外一律 403。

## 3. Edge Function `aidax-audio`（`supabase/functions/aidax-audio/index.ts`）

部署：`npx --yes supabase@latest functions deploy aidax-audio --project-ref nyqiwjwzbpnepamldqto --use-api --no-verify-jwt --yes`；`supabase/config.toml` 追加 `[functions.aidax-audio] verify_jwt = false`。

`GET/HEAD /functions/v1/aidax-audio?p=audio/...&t=<slug>.<exp>.<sig>`：

1. `p` 必须匹配 `^audio\/[A-Za-z0-9_\-./]+\.(m4a|mp3|ogg|wav)$` 且不含 `..`、`//`，否则 `400 bad-path`；
2. `t` 三段式，否则 `403 bad-ticket`；HMAC 不符 `403 bad-signature`；过期 `403 ticket-expired`；
3. service_role 查 `course_audio_prefixes?slug=eq.<slug>`：无行 `403 unknown-slug`；`p` 不命中任何前缀 `403 path-not-in-slug`；
4. 通过 → `POST /storage/v1/object/sign/aidax-audio/<encoded>`（`expiresIn:3600`）→ `302 Location: <signedURL>`，`Cache-Control: private, no-store`，CORS 允许 `Range`；Range 由 Storage 直接答 `206`。

## 4. 前端加载器 `js/course_auth.v270.js?v=270`

- 以 v269 为底（试看分支、试看横幅、`AX_COURSE_AUTH` 全部保留）。
- 新增 `audioPrelude(res)`：把 `audio.base/ticket/exp` 拼成一段 IIFE **放在课程脚本正文最前面**（同步、先于课程脚本自身 hoisted 的 `function audUrl` 执行）：
  `window.audUrl(p) = base + '?p=' + encodeURIComponent(p) + '&t=' + encodeURIComponent(ticket)`；`window.audAlt = ()=>''`（不再切 jsdelivr）；`window.AX_AUDIO_GATE = {ok:true,base,exp}`。
  - 为什么用 prelude 而不是「注入后覆盖 `window.audUrl`」：课程脚本初始化阶段的预加载就会调用局部 hoisted `audUrl`，注入后覆盖已经晚了一步（本地实测被预加载抢先命中旧 CDN）。
  - 坑：prelude 是拼在字符串里的 JS 代码，`'...replace(/^\.?\//,"")...'` 里的 `\.`、`\/` 会被外层字符串吃掉转义，导致注入脚本 `Unexpected token ','`；改为 `replace(/^[.\\/]+/,"")`（运行时为 `/^[.\/]+/`）。
- 票据存在时 `AX_COURSE_AUTH.audioGated = true`；9 个课程页由 `tools/patch_course_auth_v270.py` 统一切 `./js/course_auth.v270.js?v=270`（v269 文件保留）。

## 5. 测试 `tests/verify_v270_audio_gate.cjs`（29 项）

- A（13 项 网关安全）：无票/坏签/篡改/过期 → 403；跨课票 → 403 path-not-in-slug；`../` 与非音频后缀 → 400 bad-path；未知 slug → 403 unknown-slug；未签名直连私有桶被拒；有效票 → 302 且 `Cache-Control: private`；跟随签名 URL `Range: bytes=0-1023` → 206 + `audio/mp4` + `bytes 0-1023/…` + MP4 `ftyp`；签名 URL 带 CORS。
- D（4 项 票据签发）：授权 RPC 返回 `audio{base,ticket,exp}`（exp≈6h）→ 网关 302；匿名试看 RPC 返回 `_pv` 票据 → 第 1 单元 302、第 2 单元（`M0U2_0.m4a`）403。
- B（10 项 浏览器实测）：Playwright + 临时邀请码身份 + `AX_COURSE_AUTH_FORCE_SERVER=true`，**9 门课逐一**点播放：`audioGated=true`、`window.audUrl` 指向网关、主 `<audio>` 元素（`window.__playerAudio`）`currentTime` 走到 4.4–5.5s、请求全部为 `/functions/v1/aidax-audio?p=…&t=…`（302 → 签名 URL → 206/200）、**0 个 jsdelivr/gcore 音频请求**、无 JS 报错。
- C（2 项）：试看 `?preview=1`（390px 视口）只 1 单元、横幅在、受限票据走网关播放（7 次请求 302×7/206×7，无公开 CDN 音频）；本地 loopback 默认加载静态课程、不经过网关。
- 兼容：`verify_v268_course_auth.cjs` 加载器正则放宽到任意 `.vNNN`；`verify_v269_result_conversion.cjs` A2/A3 改为匹配任意版本号加载器（仍校验当前加载器含试看 RPC/横幅/入口）。
- **本地结果**：v270 **29/29**（`review_v270_audio_gate/result.json`）；v268 **15/15**；v269 **25/25**；v261/v266/v262/v259/v260/v253 在 v269 线上回归（v270 推送前同一线上环境）全部通过。

## 6. 上线与置私有

- 推送：`node tools/push_v270.cjs` —— 25 个文件全部 OK（`js/course_auth.v270.js` → 9 个课程页 → Edge Function 源码/脚本/测试/截图/记录）。GitHub Pages 约 5 分钟后生效：`course_hr_deep.html` 等 9 页均为 `./js/course_auth.v270.js?v=270`，`/js/course_auth.v270.js?v=270` 200。
- 线上验证（2026-12-16/17，`AIDAX_BASE=https://aidax.cn`）：
  - `tests/verify_v270_audio_gate.cjs`：**29/29**（置私有前）→ 置私有后带 `AIDAX_AUDIO_PRIVATE=1` 复跑 **30/30**（含 E1 旧公开地址全部不可下载；`review_v270_audio_gate/result_online.json`）。
  - 9 门课线上逐一实测播放：`/functions/v1/aidax-audio?p=…&t=…` → 302 → Storage 签名 URL → 206，`currentTime` 3.9–5.5s，无 jsdelivr/gcore 音频请求，无 JS 报错。
  - 线上回归：v268 **15/15**｜v269 **24/24**（D5 仅本地）；v261/v266/v262/v259 见本夜最后汇总。
- 音频仓置私有：`PATCH /repos/chenshungang1986/aidax-audio {"private": true}` → 200，`private=true`。
  - 实测旧公开地址（均 404，不再可下载）：
    - `https://cdn.jsdelivr.net/gh/chenshungang1986/aidax-audio@main/audio/hr_deep/M0U1_0.m4a` → 404
    - `https://raw.githubusercontent.com/chenshungang1986/aidax-audio/main/audio/hr_deep/M0U1_0.m4a` → 404
    - `https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@main/audio/hr_deep/M0U1_0.m4a` → 404
    - `https://cdn.jsdelivr.net/gh/chenshungang1986/aidax@main/audio/p1split/auto_M1U1_0.m4a` → 404
    - `https://raw.githubusercontent.com/chenshungang1986/aidax/main/audio/hr_deep/M0U1_0.m4a` → 404
  - 置私有后课程与试看播放仍全部正常（上面 30/30 即置私有后复跑）。

## 7. 回滚

1. 9 个课程页推回 `./js/course_auth.v269.js?v=269`（`python3 tools/patch_course_auth_v270.py` 的逆操作：`v270.js?v=270` → `v269.js?v=269`）；
2. `PATCH /repos/chenshungang1986/aidax-audio {"private": false}` —— **必须做**，因为 v269 加载器走公开 CDN；同时把 `audio` 桶改 public 或放弃（RPC 多返回的 `audio` 字段对 v269 无害）；
3. Edge Function `aidax-audio`、表 `course_audio_prefixes`/`aidax_secrets`、`_pv` 前缀可留；无需回滚数据库。

## 8. 配额与注意

- Supabase Storage 免费额度：**1GB 存储 / 5GB 月流量（egress）**；当前桶内 **848.0MB / 5040 文件**，占存储约 85%。
- 流量测算：音频平均约 172KB/个；一个学员完整学完 1 门课（约 560 段、~96MB）就接近 5GB 月流量的 2%；10 人学完全课 ≈ 1GB。免费额度很紧，学员增长后需升级 Supabase 或换国内 OSS/CDN（本夜不改计费）。
- Edge Function 每次播放请求有 1 次 302 + 1 次签名 URL 请求（Storage），签名 URL 1 小时有效且带 token，浏览器媒体缓存仍可命中 Range。
- 票据 6 小时有效：学员开课页后挂 6 小时以上再点播放，音频会 403 ticket-expired，刷新页面即可（重新签发）；试看受限票据同理。
- 旧公开地址（jsdelivr/gcore `aidax-audio` 仓、主仓 `audio/`）在音频仓置私有后失效；主仓 HEAD 已不含 `audio/`（raw 404），但**主仓 Git 历史里的旧音频/旧课程 JS 仍可按 commit SHA 读**（v271 处理）。
- `tools/push_v270.cjs` 仍不会推任何课程内容 JS（红线）。
