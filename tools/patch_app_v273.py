#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v273 学员学习报告（可打印 / 另存为 PDF）：app.v197.js -> app.v198.js

在 v262 学习看板基础上：
  1) learnBoardRows() 每行补充 dims（最近一次云端测评 8 维）与 revs（交付物评审明细，倒序）；
  2) 看板学员表新增「学习报告」列，每行一个「📄 报告」按钮（data-action="learnReport"）；
  3) S.learnReport(owner) 打开打印版报告窗口（A4 蓝白版式：学员信息 + 4 KPI + 8 维得分条 + 模块进度表 +
     评审记录表 + 数据口径/出具日期/出具人），自动 window.print() 可直接另存 PDF；
  4) 仅 admin / ent 可用，ent 只能打开本企业学员（复用 learnBoardRows 的角色过滤）。
用法：python3 tools/patch_app_v273.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = os.path.join(ROOT, 'js', 'app.v197.js')
DST = os.path.join(ROOT, 'js', 'app.v198.js')

REPORT_JS = r"""
/* ===================== v273：学员学习报告（可打印 / 另存为 PDF） =====================
   数据：learnBoardRows() 同一口径（按账号分桶进度 + 云端测评 dims + v261 交付物评审）；
   权限：仅 admin / ent（ent 仅本企业学员，由 learnBoardRows 的 byOwner 过滤保证）。 */
function learnDimsHtml(dims){
  if (!dims || typeof dims !== 'object') return '<p class="lr-empty">暂无测评维度数据（完成测评后生成）</p>';
  var keys = Object.keys(AI_DIMS);
  var rows = keys.map(function(k){
    var sc = Number(dims[k]);
    if (isNaN(sc)) return '';
    var pct = Math.max(0, Math.min(100, Math.round(sc / 4 * 100)));
    var nm = (AI_DIMS[k] && (AI_DIMS[k].name || AI_DIMS[k].short)) || k;
    return '<div class="lr-dim"><span class="lr-dn">' + escapeHtml(nm) + '</span><span class="lr-db"><i style="width:' + pct + '%"></i></span><span class="lr-dv">' + pct + '%</span></div>';
  }).filter(Boolean);
  if (!rows.length) return '<p class="lr-empty">暂无测评维度数据</p>';
  return '<div class="lr-dims">' + rows.join('') + '</div>';
}
function learnReportHtml(r){
  var s = getSessionSafe() || {};
  var now = new Date();
  var dateStr = now.getFullYear() + '-' + ('0' + (now.getMonth() + 1)).slice(-2) + '-' + ('0' + now.getDate()).slice(-2);
  var stName = { pass: '评审通过', fail: '待改进', learning: '学习中', pending: '未开始' };
  var esc = function(x){ return escapeHtml(String(x == null ? '' : x)); };
  var modRows = (r.mods || []).slice().sort(function(a, b){ return (b.done || 0) - (a.done || 0); }).map(function(m){
    return '<tr><td>' + esc(m.cid) + '</td><td>' + (m.done || 0) + '/' + (m.total || 0) + '</td><td>' + (m.pct || 0) + '%</td><td>' + (m.pass || 0) + '</td><td>' + (m.fail || 0) + '</td></tr>';
  }).join('');
  if (!modRows) modRows = '<tr><td colspan="5" class="lr-empty">暂无课程进度记录</td></tr>';
  var revRows = (r.revs || []).slice(0, 30).map(function(v){
    return '<tr><td>' + esc(v.cid) + ' · ' + esc(v.unit) + '</td><td>' + (v.score != null ? v.score : '—') + '</td><td>' + (v.ok ? '通过' : '待改进') + '</td><td>' + (v.ts ? esc(new Date(v.ts).toLocaleDateString('zh-CN')) : '—') + '</td></tr>';
  }).join('');
  if (!revRows) revRows = '<tr><td colspan="4" class="lr-empty">暂无交付物评审记录</td></tr>';
  var css = [
    '*{box-sizing:border-box}body{margin:0;background:#f3f6fb;color:#1a2433;font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;font-size:13px;line-height:1.6}',
    '.lr-page{max-width:820px;margin:18px auto;background:#fff;padding:30px 34px;border-radius:12px;box-shadow:0 2px 14px rgba(20,50,100,.08)}',
    '.lr-hd{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #1a5cff;padding-bottom:12px;margin-bottom:16px}',
    '.lr-hd h1{font-size:20px;margin:0;color:#1a5cff}.lr-hd .lr-sub{font-size:12px;color:#6b7890;margin-top:4px}',
    '.lr-meta{display:flex;flex-wrap:wrap;gap:6px 22px;font-size:13px;margin-bottom:14px}.lr-meta b{color:#1a2433}',
    '.lr-kpi{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0 18px}.lr-kpi div{flex:1;min-width:120px;background:#f0f6ff;border:1px solid #d6e4ff;border-radius:10px;padding:10px 12px}',
    '.lr-kpi .v{font-size:22px;font-weight:800;color:#1a5cff}.lr-kpi .l{font-size:11.5px;color:#6b7890}',
    '.lr-h2{font-size:14px;font-weight:700;margin:18px 0 8px;padding-left:8px;border-left:4px solid #1a5cff}',
    '.lr-dims{display:grid;grid-template-columns:1fr 1fr;gap:6px 22px}',
    '.lr-dim{display:flex;align-items:center;gap:8px;font-size:12px}.lr-dn{flex:0 0 92px;color:#37465c}.lr-db{flex:1;height:8px;background:#e9eef7;border-radius:4px;overflow:hidden}.lr-db i{display:block;height:100%;background:linear-gradient(90deg,#1a5cff,#5b9bff);border-radius:4px}.lr-dv{flex:0 0 38px;text-align:right;font-variant-numeric:tabular-nums}',
    'table{width:100%;border-collapse:collapse;margin-top:4px}th,td{border:1px solid #e3e9f2;padding:6px 8px;text-align:left;font-size:12px}th{background:#f5f8fd;color:#37465c}',
    '.lr-empty{color:#98a3b5;font-size:12px;padding:6px 0}.lr-ft{margin-top:22px;padding-top:10px;border-top:1px solid #e3e9f2;font-size:11px;color:#98a3b5}',
    '.lr-tools{max-width:820px;margin:14px auto 0;display:flex;gap:8px;justify-content:flex-end}',
    '.lr-tools button{height:34px;padding:0 16px;border-radius:8px;border:1px solid #1a5cff;background:#1a5cff;color:#fff;font-size:13px;cursor:pointer}',
    '.lr-tools button.lr-ghost{background:#fff;color:#1a5cff}',
    '@media print{body{background:#fff}.lr-page{box-shadow:none;margin:0;max-width:none;padding:0 4mm;border-radius:0}.lr-tools,.no-print{display:none!important}@page{size:A4;margin:12mm}body{-webkit-print-color-adjust:exact;print-color-adjust:exact}}'
  ].join('');
  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><title>学员学习报告 · ' + esc(r.name) + '</title><style>' + css + '</style></head><body>'
    + '<div class="lr-tools no-print"><button onclick="window.print()" id="lr-print-btn">🖨️ 打印 / 另存为 PDF</button><button class="lr-ghost" onclick="window.close()">关闭</button></div>'
    + '<div class="lr-page">'
    + '<div class="lr-hd"><div><h1>学员学习报告</h1><div class="lr-sub">AIDAX · 企业 AI 落地实战培训</div></div><div style="text-align:right;font-size:12px;color:#6b7890">出具日期：' + dateStr + '</div></div>'
    + '<div class="lr-meta"><span>学员：<b>' + esc(r.name) + '</b></span><span>企业：<b>' + esc(r.company || '—') + '</b></span><span>岗位：<b>' + esc(r.role || '—') + '</b></span><span>出具人：<b>' + esc(s.name || s.user || '管理员') + '</b></span></div>'
    + '<div class="lr-kpi">'
    + '<div><div class="v">' + (r.composite != null ? r.composite + ' 分' : '—') + '</div><div class="l">测评综合分（满分 100）</div></div>'
    + '<div><div class="v">' + (r.pct || 0) + '%</div><div class="l">课程完成率（' + (r.done || 0) + '/' + (r.total || 0) + ' 单元）</div></div>'
    + '<div><div class="v">' + (r.pass || 0) + ' 通过</div><div class="l">交付物评审（待改进 ' + (r.fail || 0) + '）</div></div>'
    + '<div><div class="v">' + esc(stName[r.status] || r.status || '—') + '</div><div class="l">当前学习状态</div></div>'
    + '</div>'
    + '<div class="lr-h2">一、能力测评（8 维，0–4 分折算百分比）</div>' + learnDimsHtml(r.dims)
    + '<div class="lr-h2">二、课程模块进度</div><table><thead><tr><th>课程模块</th><th>完成 / 总单元</th><th>完成率</th><th>评审通过</th><th>待改进</th></tr></thead><tbody>' + modRows + '</tbody></table>'
    + '<div class="lr-h2">三、交付物评审记录（最近 30 条）</div><table><thead><tr><th>模块 · 单元</th><th>评审得分</th><th>结论</th><th>评审日期</th></tr></thead><tbody>' + revRows + '</tbody></table>'
    + '<div class="lr-ft">数据口径：本机按账号分桶的课程进度 + 交付物评审记录 + 云端测评记录；最近活跃：' + (r.last ? esc(new Date(r.last).toLocaleDateString('zh-CN')) : '—') + '。本报告由 AIDAX 学习看板于 ' + now.toLocaleString('zh-CN') + ' 生成，供企业培训验收与学习复盘使用。</div>'
    + '</div>'
    + '<scr' + 'ipt>setTimeout(function(){try{window.__lrPrintCalled=true;window.print()}catch(e){window.__lrPrintCalled=false}}, 600);</scr' + 'ipt>'
    + '</body></html>';
}
S.learnReport = function(owner){
  var s = getSessionSafe() || {};
  if (s.role !== 'admin' && s.role !== 'ent') { showToast('仅企业/平台管理员可查看学员报告'); return false; }
  var rows = learnBoardRows();
  var r = null;
  for (var i = 0; i < rows.length; i++) if (rows[i].owner === owner) { r = rows[i]; break; }
  if (!r) { showToast('未找到该学员（或不在你的企业范围内）'); return false; }
  var w = window.open('', '_blank');
  if (!w) { showToast('请允许弹窗后重试'); return false; }
  w.document.open(); w.document.write(learnReportHtml(r)); w.document.close();
  try { w.focus(); } catch (e) {}
  return true;
};
"""

PATCHES = [
    # 1) 统计循环里收集评审明细
    ("    var done=0,total=0,pass=0,fail=0,last=0,mods=[];",
     "    var done=0,total=0,pass=0,fail=0,last=0,mods=[],revs=[];", 1),
    ("      Object.keys(rv).forEach(function(k){ var r=rv[k]||{}; if(r.ok) p++; else f++; });",
     "      Object.keys(rv).forEach(function(k){ var r=rv[k]||{}; if(r.ok) p++; else f++; revs.push({cid:cid, unit:k, score:r.score!=null?Number(r.score):null, ok:!!r.ok, verdict:r.verdict||'', source:r.source||'', ts:Number(r.ts||0)||0}); });", 1),
    # 2) 行数据补 dims + revs
    ("      pass:pass,fail:fail,status:status,last:last,mods:mods\n    });",
     "      pass:pass,fail:fail,status:status,last:last,mods:mods,\n      dims:(q.dims && typeof q.dims==='object')?q.dims:null,\n      revs:revs.slice().sort(function(a,b){ return (b.ts||0)-(a.ts||0); })\n    });", 1),
    # 3) 表头加「学习报告」列 + 表格加宽
    ("table class=\"adm-table\" style=\"min-width:760px\"",
     "table class=\"adm-table\" style=\"min-width:860px\"", 1),
    ("    +'<th>学员</th><th>企业 / 岗位</th><th>测评</th><th>课程进度</th><th>交付物评审</th><th>最近活跃</th></tr></thead><tbody>';",
     "    +'<th>学员</th><th>企业 / 岗位</th><th>测评</th><th>课程进度</th><th>交付物评审</th><th>最近活跃</th><th>学习报告</th></tr></thead><tbody>';", 1),
    # 4) 行尾加报告按钮
    ("      +'<td>'+(r.last?escapeHtml(new Date(r.last).toLocaleDateString('zh-CN')):'—')+'</td></tr>';",
     "      +'<td>'+(r.last?escapeHtml(new Date(r.last).toLocaleDateString('zh-CN')):'—')+'</td>'\n      +'<td><button class=\"btn btn-sm btn-outline\" data-action=\"learnReport\" data-owner=\"'+escapeHtml(r.owner)+'\">📄 报告</button></td></tr>';", 1),
    # 5) action 分支
    ("            case 'convCsv': if (typeof S.convCsv === 'function') S.convCsv(); break;",
     "            case 'convCsv': if (typeof S.convCsv === 'function') S.convCsv(); break;\n            case 'learnReport': if (typeof S.learnReport === 'function') S.learnReport(el.getAttribute('data-owner') || ''); break;", 1),
    # 6) 追加报告函数
    ("function stNameOf(k){ return {pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'}[k]||k; }\n",
     "function stNameOf(k){ return {pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'}[k]||k; }\n" + REPORT_JS, 1),
]


def main():
    s = open(SRC, encoding='utf-8').read()
    for i, (old, new, cnt) in enumerate(PATCHES):
        c = s.count(old)
        assert c == cnt, ('PATCH#' + str(i + 1), 'count', c, 'expected', cnt, old[:70])
        s = s.replace(old, new, cnt)
    for must in ['function learnReportHtml(', 'function learnDimsHtml(', 'S.learnReport = function', 'data-action="learnReport"',
                 '<th>学习报告</th>', 'window.__lrPrintCalled=true', '@page{size:A4;margin:12mm}', 'dims:(q.dims']:
        assert must in s, ('missing', must)
    hp = os.path.join(ROOT, 'app.html')
    h = open(hp, encoding='utf-8').read()
    HOLD = './js/app.v197.js?v=272'
    HNEW = './js/app.v198.js?v=273'
    if CHECK:
        if os.path.exists(DST):
            cur = open(DST, encoding='utf-8').read()
            assert cur == s, 'app.v198.js 与 app.v197.js + v273 补丁不一致（需重跑）'
            assert h.count(HNEW) == 2 and HOLD not in h, 'app.html 未切到 app.v198.js?v=273（2 处）'
            print('CHECK OK: app.v198.js up to date', len(s), '| app.html -> app.v198.js?v=273 x2')
        else:
            print('CHECK: app.v198.js missing (run without --check)')
            sys.exit(2)
    else:
        open(DST, 'w', encoding='utf-8').write(s)
        assert h.count(HOLD) == 2, ('app.html old ref count', h.count(HOLD))
        h = h.replace(HOLD, HNEW)
        assert h.count(HNEW) == 2
        open(hp, 'w', encoding='utf-8').write(h)
        print('WROTE js/app.v198.js', len(s), '| app.html -> app.v198.js?v=273 (2 refs)')


if __name__ == '__main__':
    main()
