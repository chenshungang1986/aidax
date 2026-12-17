#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v272 结果页转化埋点：app.v196.js -> app.v197.js

只做「埋点 + 管理员查看」，不改 v269 的试看/转化交互本身：
  1) 新增 trackConv(ev, extra)：匿名直写 Supabase conv_events（本机另留 200 条 aidax_conv_local），任何失败静默；
  2) 结果页「④ 现在就动手」曝光 result_view（每页只记一次）+ 四入口点击 preview_click / redeem_click / price_click / contact_click；
  3) 管理后台「分析」组新增「转化漏斗」页（仅平台管理员）：聚合 conv_events → 曝光/点击/到达/邀请码/价格/客服 + 按天明细 + 角色行业分布 + CSV。
用法：python3 tools/patch_app_v272.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = os.path.join(ROOT, 'js', 'app.v196.js')
DST = os.path.join(ROOT, 'js', 'app.v197.js')

TRACK_FN = r"""
// v272：结果页转化埋点（匿名直写 Supabase conv_events，只写不可读；本机另留 200 条；任何失败静默）
function trackConv(ev, extra){
  try{
    var doc = { id: 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), ts: Date.now(), ev: ev };
    if (extra) for (var k in extra) if (extra[k] !== undefined && extra[k] !== null && extra[k] !== '') doc[k] = extra[k];
    try{ if (localStorage.getItem('aidax_conv_test') === '1') doc.qa = 1; }catch(e){}
    try{
      var key = 'aidax_conv_local';
      var arr = JSON.parse(localStorage.getItem(key) || '[]');
      arr.push(doc); if (arr.length > 200) arr = arr.slice(-200);
      localStorage.setItem(key, JSON.stringify(arr));
    }catch(e){}
    var cfg = (typeof cloudConfig === 'function') ? cloudConfig() : null;
    if (!cfg || !cfg.supabaseUrl || !cfg.supabaseAnonKey) return;
    try{
      fetch(String(cfg.supabaseUrl).replace(/\/$/, '') + '/rest/v1/conv_events', {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'apikey': cfg.supabaseAnonKey, 'Authorization': 'Bearer ' + cfg.supabaseAnonKey, 'Prefer': 'return=minimal' },
        body: JSON.stringify({ id: doc.id, doc: doc })
      }).catch(function(){});
    }catch(e){}
  }catch(e){}
}

"""

CONV_ADMIN = r"""
/* ===================== v272：结果页转化漏斗（仅平台管理员） =====================
   数据源：Supabase public.conv_events（匿名只写、仅 admin 可读；doc={ev,ts,role,industry,page,slug,src}）
   事件：result_view 结果页④曝光 / preview_click 结果页试看点击 / preview_view 试看页到达
         redeem_click + preview_redeem_click 邀请码点击 / price_click + preview_price_click 价格点击 / contact_click 客服点击 */
var CONV_EVENTS = [
  ['result_view', '结果页曝光'],
  ['preview_click', '试看点击'],
  ['preview_view', '试看页到达'],
  ['redeem_click', '结果页邀请码'],
  ['preview_redeem_click', '试看页邀请码'],
  ['price_click', '结果页价格'],
  ['preview_price_click', '试看页价格'],
  ['contact_click', '客服点击']
];
function convDayOf(e){
  var t = Number(e.ts) || (e.created_at ? Date.parse(e.created_at) : 0) || 0;
  if (!t) return '';
  var d = new Date(t);
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
}
function convAgg(list){
  var by = {}, days = {}, byRole = {};
  (list || []).forEach(function(e){
    var ev = e.ev || '?';
    by[ev] = (by[ev] || 0) + 1;
    var ds = convDayOf(e);
    if (ds) { days[ds] = days[ds] || {}; days[ds][ev] = (days[ds][ev] || 0) + 1; }
    if (ev === 'result_view' || ev === 'preview_click') {
      var rk = (e.role || '未知') + ' / ' + (e.industry || '-');
      byRole[rk] = byRole[rk] || { v: 0, c: 0 };
      if (ev === 'result_view') byRole[rk].v++; else byRole[rk].c++;
    }
  });
  return { by: by, days: days, byRole: byRole };
}
S.convLoad = function(){
  var s = getSessionSafe() || {};
  if (s.role !== 'admin') { S._convData = { err: '仅平台管理员可查看' }; S._convLoading = false; render(); return; }
  S._convLoading = true; render();
  var cl = (typeof sbClient === 'function') ? sbClient() : null;
  if (!cl || !S._cloudJwt) { S._convData = { err: '需要管理员登录（云端 JWT）后读取线上事件' }; S._convLoading = false; render(); return; }
  cl.from('conv_events').select('doc,created_at').order('created_at', { ascending: false }).limit(5000).then(function(res){
    if (res && res.error) S._convData = { err: '读取失败：' + res.error.message };
    else S._convData = { list: ((res && res.data) || []).map(function(r){ var d = r.doc || {}; d.created_at = r.created_at; return d; }) };
    S._convLoading = false; render();
  }).catch(function(e){ S._convData = { err: '读取失败：' + ((e && e.message) || e) }; S._convLoading = false; render(); });
};
S.convCsv = function(){
  var list = (S._convData && S._convData.list) || [];
  var rows = [['时间', '日期', '事件', '事件说明', '角色', '行业', '页面', '来源']];
  list.forEach(function(e){
    var name = ''; CONV_EVENTS.forEach(function(x){ if (x[0] === e.ev) name = x[1]; });
    rows.push([e.ts ? new Date(Number(e.ts)).toLocaleString('zh-CN') : String(e.created_at || ''), convDayOf(e), e.ev || '', name, e.role || '', e.industry || '', e.page || e.slug || '', e.src || '']);
  });
  csvDownload('结果页转化漏斗_' + new Date().toISOString().slice(0, 10) + '.csv', rows);
};
function renderAdminConv(){
  var s = getSessionSafe() || {};
  if (s.role !== 'admin') return '<div class="card"><p style="padding:20px;color:var(--text3)">仅平台管理员可用。</p></div>';
  if (!S._convData && !S._convLoading && S.adminTab === 'conv') { setTimeout(function(){ if (S.adminTab === 'conv' && typeof S.convLoad === 'function') S.convLoad(); }, 0); }
  var html = '<div class="card slide-up"><div class="section-title"><span class="st-ico">🧭</span>结果页转化漏斗（v269 起）</div>'
    + '<div style="font-size:12.5px;color:var(--text3);margin-bottom:12px">口径：免费测评结果页「④ 现在就动手」曝光 → 试看点击 → 试看页到达 → 邀请码 / 价格 / 客服点击。事件匿名写入云端 conv_events（只写不可读），仅管理员在此汇总；最多取最近 5000 条。</div>';
  var d = S._convData;
  if (!d) { html += '<p style="color:var(--text2);padding:8px 0">' + (S._convLoading ? '正在读取云端转化事件…' : '准备加载…') + '</p></div>'; return html; }
  if (d.err) html += '<div style="background:#fff7e6;border:1px solid #ffe0a3;border-radius:8px;padding:8px 12px;color:#8a5a00;font-size:12.5px;margin-bottom:10px">' + escapeHtml(d.err) + '</div>';
  var list = d.list || [];
  var agg = convAgg(list);
  var pct = function(a, b){ return b ? Math.round(a / b * 100) + '%' : '—'; };
  var by = agg.by;
  var redeemN = (by.redeem_click || 0) + (by.preview_redeem_click || 0);
  var priceN = (by.price_click || 0) + (by.preview_price_click || 0);
  var cards = [
    ['结果页曝光', by.result_view || 0, ''],
    ['试看点击', by.preview_click || 0, '点击率 ' + pct(by.preview_click || 0, by.result_view || 0)],
    ['试看页到达', by.preview_view || 0, '到达率 ' + pct(by.preview_view || 0, by.preview_click || 0)],
    ['邀请码点击', redeemN, '结果页 ' + (by.redeem_click || 0) + ' / 试看页 ' + (by.preview_redeem_click || 0)],
    ['价格点击', priceN, '结果页 ' + (by.price_click || 0) + ' / 试看页 ' + (by.preview_price_click || 0)],
    ['客服点击', by.contact_click || 0, '']
  ];
  html += '<div class="stat-grid">' + cards.map(function(c){ return '<div class="stat-card"><div class="stat-value" style="color:var(--blue)">' + c[1] + '</div><div class="stat-label">' + c[0] + (c[2] ? ' · ' + c[2] : '') + '</div></div>'; }).join('') + '</div>';
  html += '<div style="display:flex;gap:8px;margin:12px 0"><button class="btn btn-sm btn-primary" data-action="convRefresh">刷新</button><button class="btn btn-sm btn-outline" data-action="convCsv">⬇️ 导出事件 CSV</button></div>';
  var dayKeys = Object.keys(agg.days).sort().reverse().slice(0, 10);
  html += '<div class="section-title" style="font-size:14px;margin-top:10px">按天明细</div>';
  if (!dayKeys.length) html += '<p style="color:var(--text3);font-size:12.5px">暂无事件</p>';
  else {
    html += '<div style="overflow:auto"><table class="adm-table"><thead><tr><th>日期</th>' + CONV_EVENTS.map(function(x){ return '<th>' + x[1] + '</th>'; }).join('') + '</tr></thead><tbody>';
    dayKeys.forEach(function(ds){ var r = agg.days[ds] || {}; html += '<tr><td>' + ds + '</td>' + CONV_EVENTS.map(function(x){ return '<td>' + (r[x[0]] || 0) + '</td>'; }).join('') + '</tr>'; });
    html += '</tbody></table></div>';
  }
  var rk = Object.keys(agg.byRole).sort(function(a, b){ return agg.byRole[b].v - agg.byRole[a].v; }).slice(0, 8);
  if (rk.length) {
    html += '<div class="section-title" style="font-size:14px;margin-top:14px">按角色 / 行业（结果页曝光 → 试看点击）</div>'
      + '<div style="overflow:auto"><table class="adm-table"><thead><tr><th>角色 / 行业</th><th>曝光</th><th>试看点击</th><th>点击率</th></tr></thead><tbody>'
      + rk.map(function(k){ var r = agg.byRole[k]; return '<tr><td>' + escapeHtml(k) + '</td><td>' + r.v + '</td><td>' + r.c + '</td><td>' + pct(r.c, r.v) + '</td></tr>'; }).join('')
      + '</tbody></table></div>';
  }
  html += '</div>';
  return html;
}
"""

PATCHES = [
    # 1) 插入 trackConv 函数（renderNextStepCard 之前）
    ("\nfunction renderNextStepCard(",
     TRACK_FN + "function renderNextStepCard(", 1),
    # 2) 结果页④曝光（每页一次）
    ("  // v269：④ 现在就动手 —— 免费试看第 1 个单元（无需登录/邀请码，服务端只下发第 1 单元）+ 升级路径 + 直达动作\n",
     "  // v272：结果页转化埋点 —— ④ 区块曝光（每页只记一次）\n"
     "  try { if (!S._convViewSent) { S._convViewSent = 1; trackConv('result_view', { role: S.role, industry: S.industry, src: 'result' }); } } catch (e) {}\n\n"
     "  // v269：④ 现在就动手 —— 免费试看第 1 个单元（无需登录/邀请码，服务端只下发第 1 单元）+ 升级路径 + 直达动作\n", 1),
    # 3) 试看按钮点击
    ("+ '<a class=\"btn btn-primary btn-sm\" id=\"rsp-preview-btn\" href=\"' + _pvUrl + '?preview=1\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">免费试看第 1 个单元 →</a>'",
     "+ '<a class=\"btn btn-primary btn-sm\" id=\"rsp-preview-btn\" href=\"' + _pvUrl + '?preview=1\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\" onclick=\"trackConv(\\'preview_click\\',{page:\\'' + _pvUrl + '\\',role:\\'' + S.role + '\\',industry:\\'' + S.industry + '\\'})\">免费试看第 1 个单元 →</a>'", 1),
    # 4) 邀请码按钮（去掉 data-action 改 inline onclick，避免与委托处理器的 onclick 跳过规则冲突）
    ("+ '<button class=\"btn btn-outline btn-sm\" id=\"rsp-redeem-btn\" data-action=\"openRedeem\">输入邀请码开通</button>'",
     "+ '<button class=\"btn btn-outline btn-sm\" id=\"rsp-redeem-btn\" onclick=\"trackConv(\\'redeem_click\\',{role:\\'' + S.role + '\\',industry:\\'' + S.industry + '\\'});S.openRedeemModal()\">输入邀请码开通</button>'", 1),
    # 5) 价格点击
    ("+ '<a class=\"btn btn-outline btn-sm\" id=\"rsp-price-link\" href=\"index.html#price\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">查看价格与升级说明</a>'",
     "+ '<a class=\"btn btn-outline btn-sm\" id=\"rsp-price-link\" href=\"index.html#price\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\" onclick=\"trackConv(\\'price_click\\',{role:\\'' + S.role + '\\',industry:\\'' + S.industry + '\\'})\">查看价格与升级说明</a>'", 1),
    # 6) 客服点击
    ("+ '<a class=\"btn btn-outline btn-sm\" id=\"rsp-contact-link\" href=\"index.html#contact\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\">联系客服开通</a>'",
     "+ '<a class=\"btn btn-outline btn-sm\" id=\"rsp-contact-link\" href=\"index.html#contact\" target=\"_blank\" rel=\"noopener\" style=\"text-decoration:none;\" onclick=\"trackConv(\\'contact_click\\',{role:\\'' + S.role + '\\',industry:\\'' + S.industry + '\\'})\">联系客服开通</a>'", 1),
    # 7) 后台分析组新增 tab
    ("tabs:[['industry','行业分析'],['company','企业分析'],['quiz','测评分析'],['learnboard','学习看板']]",
     "tabs:[['industry','行业分析'],['company','企业分析'],['quiz','测评分析'],['learnboard','学习看板'],['conv','转化漏斗']]", 1),
    # 8) 仅平台管理员可见
    ("var ADMIN_ONLY_TABS = { companies:1, quiz:1, leads:1, cases:1, invites:1 };",
     "var ADMIN_ONLY_TABS = { companies:1, quiz:1, leads:1, cases:1, invites:1, conv:1 };", 1),
    # 9) 渲染分发
    ("else if (S.adminTab === 'learnboard') html += renderAdminLearnBoard();",
     "else if (S.adminTab === 'learnboard') html += renderAdminLearnBoard(); else if (S.adminTab === 'conv') html += renderAdminConv();", 1),
    # 10) action 分支
    ("case 'learnBoardCsv': S.learnBoardCsv(); break;",
     "case 'learnBoardCsv': S.learnBoardCsv(); break;\n            case 'convRefresh': if (typeof S.convLoad === 'function') S.convLoad(); break;\n            case 'convCsv': if (typeof S.convCsv === 'function') S.convCsv(); break;", 1),
    # 11) 切到转化漏斗页时自动拉取
    ("if (action === 'admTab') { S.adminTab = val; adminPersistTab(val); keepRender(); return; }",
     "if (action === 'admTab') { S.adminTab = val; adminPersistTab(val); if (val === 'conv' && typeof S.convLoad === 'function') { S.convLoad(); return; } keepRender(); return; }", 1),
    # 12) 插入转化漏斗函数（stNameOf 之后）
    ("function stNameOf(k){ return {pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'}[k]||k; }",
     "function stNameOf(k){ return {pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'}[k]||k; }\n" + CONV_ADMIN, 1),
]
# 注意：第 10 条 action 分支在源码里的缩进与写法可能不同，实际以现场核对为准
PATCHES[9] = ("            case 'learnBoardCsv': S.learnBoardCsv(); break;",
              "            case 'learnBoardCsv': S.learnBoardCsv(); break;\n            case 'convRefresh': if (typeof S.convLoad === 'function') S.convLoad(); break;\n            case 'convCsv': if (typeof S.convCsv === 'function') S.convCsv(); break;", 1)


def main():
    s = open(SRC, encoding='utf-8').read()
    for i, (old, new, cnt) in enumerate(PATCHES):
        c = s.count(old)
        assert c == cnt, ('PATCH#' + str(i + 1), 'count', c, 'expected', cnt, old[:60])
        s = s.replace(old, new, cnt)
    # 自检
    for must in ['function trackConv(', "trackConv('result_view'", "trackConv(\\'preview_click\\'", "trackConv(\\'redeem_click\\'",
                 "trackConv(\\'price_click\\'", "trackConv(\\'contact_click\\'", "['conv','转化漏斗']", 'function renderAdminConv()',
                 "S.convLoad = function", 'convRefresh', 'convCsv']:
        assert must in s, ('missing', must)
    for bad in ['id="rsp-redeem-btn" data-action="openRedeem"']:
        assert bad not in s, ('still present', bad)
    # app.html：主 + 兜底两处指针切到 app.v197.js?v=272
    hp = os.path.join(ROOT, 'app.html')
    h = open(hp, encoding='utf-8').read()
    HOLD = './js/app.v196.js?v=269'
    HNEW = './js/app.v197.js?v=272'
    if CHECK:
        if os.path.exists(DST):
            cur = open(DST, encoding='utf-8').read()
            assert cur == s, 'app.v197.js 与当前 app.v196.js + v272 补丁不一致（需重跑）'
            assert h.count(HNEW) == 2 and HOLD not in h, 'app.html 未切到 app.v197.js?v=272（2 处）'
            print('CHECK OK: app.v197.js up to date', len(s), '| app.html -> app.v197.js?v=272 x2')
        else:
            print('CHECK: app.v197.js missing (run without --check)')
            sys.exit(2)
    else:
        open(DST, 'w', encoding='utf-8').write(s)
        assert h.count(HOLD) == 2, ('app.html old ref count', h.count(HOLD))
        h = h.replace(HOLD, HNEW)
        assert h.count(HNEW) == 2
        open(hp, 'w', encoding='utf-8').write(h)
        print('WROTE js/app.v197.js', len(s), '| app.html -> app.v197.js?v=272 (2 refs)')


if __name__ == '__main__':
    main()
