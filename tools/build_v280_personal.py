#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v280 个性化学习 v0：app.v202.js -> app.v203.js（幂等，支持 --check）

纯前端 + 现有 localStorage 数据（测评 dimScores、课程进度 ai_training_progress、交付物/陪练 reviews），
不改数据库、不改课程引擎、不消耗积分：
  - AXP.profile()：四源聚合的 8 维掌握度画像 + 单元状态 + 补救列表；
  - AXP.dynamicOrder()：短板优先 / 已掌握后置 / 补救模块优先的路径重排；
  - AXP.today30()：1 单元 + 1 小任务 + 1 陪练的「今日 30 分钟」组合卡；
  - 结果页 renderNextStepCard 末尾追加 ⑤ 个性化学习 v0 区块；
  - 学习地图 renderLearningMap 顶部追加「今日 30 分钟 + 动态路径」卡。
"""
import os, sys

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
CHECK = '--check' in sys.argv
def rd(rel): return open(os.path.join(ROOT, rel), encoding='utf-8').read()
def rep(s, a, b, tag, errs):
    if a in s: return s.replace(a, b, 1)
    if b not in s: errs.append('片段未找到[' + tag + ']: ' + a[:70].replace('\n', '\\n'))
    return s

AXP = r'''
// ===== v280 个性化学习 v0：四源掌握度画像 / 动态路径 / 今日 30 分钟 / 补救推荐 =====
// 纯前端聚合现有数据，不写数据库、不改课程引擎；任何字段缺失均安全降级为空。
var AXP = (function () {
  function safeNum(x) { return (typeof x === 'number' && isFinite(x)) ? x : null; }
  function clamp(x) { return Math.max(0, Math.min(100, Math.round(x))); }
  function modNo(cid) { var m = String(cid || '').match(/_m(\d+)$/); return m ? Number(m[1]) : null; }
  function modTitle(c) { return (c && (c.displayTitle || c.title)) || ''; }
  function shortTitle(t) { return String(t || '').replace(/^[^\u00b7]*\u00b7\s*(?=M\d+\s*)/, '').replace(/^M\d+\s*/, ''); }

  function profile() {
    var res = S._quizResult || {};
    var assess = res.dimScores || S.quizScores || {};
    var cp = S.courseProgress || {};
    var courses = getRoleCourses();
    var dims = {}, unitStates = { done: 0, learning: 0, remedial: 0, todo: 0 };
    var remediation = [], remedialMods = {}, scoredUnits = 0, scoreSum = 0;
    Object.keys(AI_DIMS).forEach(function (k) {
      var base = safeNum(assess[k]);
      dims[k] = { base: base, courseSum: 0, courseN: 0, reviewSum: 0, reviewN: 0, score: base };
    });
    courses.forEach(function (c, idx) {
      var p = cp[c.id] || {};
      var dks = courseDimKeys(c) || [];
      var pct = typeof p.pct === 'number' ? p.pct : (p.done ? 100 : 0);
      var avg = safeNum(p.avgScore);
      dks.forEach(function (dk) {
        if (!dims[dk]) return;
        if (pct > 0 || avg !== null) { dims[dk].courseSum += (avg !== null && pct > 0) ? (pct * 0.7 + avg * 0.3) : pct; dims[dk].courseN++; }
      });
      var us = p.units || {};
      Object.keys(us).forEach(function (uid) {
        var u = us[uid] || {};
        var sc = safeNum(u.score); if (sc !== null) { scoredUnits++; scoreSum += sc; }
        var rv = p.reviews && p.reviews[uid];
        var bad = false;
        if (rv) {
          var rsc = safeNum(rv.score);
          var pass = rv.ok === true || /通过|合格|达标/.test(String(rv.verdict || ''));
          bad = !(pass && (rsc === null || rsc >= 60));
          if (rsc !== null) { dks.forEach(function (dk) { if (dims[dk]) { dims[dk].reviewSum += rsc; dims[dk].reviewN++; } }); }
          if (bad) remediation.push({ cid: c.id, idx: idx, uid: uid, score: rsc, verdict: rv.verdict || '待改进', mod: modNo(c.id) });
        }
        if (bad) { unitStates.remedial++; remedialMods[idx] = true; }
        else if (u.done) unitStates.done++;
        else if (u.seen || u.watched || (typeof u.pos === 'number' && u.pos >= 0)) unitStates.learning++;
        else unitStates.todo++;
      });
    });
    var order = Object.keys(dims).map(function (k) {
      var d = dims[k];
      var cAvg = d.courseN ? d.courseSum / d.courseN : null;
      var rAvg = d.reviewN ? d.reviewSum / d.reviewN : null;
      var score = d.base;
      if (score === null && cAvg !== null) score = cAvg;
      else if (score !== null && cAvg !== null) score = score * 0.55 + cAvg * 0.45;
      if (score !== null && rAvg !== null) score = score * 0.85 + rAvg * 0.15;
      d.score = score === null ? null : clamp(score);
      d.state = d.score === null ? '未测' : (d.score < 50 ? '急需补' : (d.score < 75 ? '待提升' : '已掌握'));
      return { key: k, score: d.score, name: AI_DIMS[k].name, icon: AI_DIMS[k].icon, state: d.state };
    });
    var ranked = order.filter(function (x) { return x.score !== null; }).sort(function (a, b) { return a.score - b.score; });
    var weakDims = ranked.slice(0, 2);
    var avgScore = scoredUnits ? Math.round(scoreSum / scoredUnits) : null;
    var masteryPct = ranked.length ? Math.round(ranked.reduce(function (a, x) { return a + x.score; }, 0) / ranked.length) : (avgScore || 0);
    return { dims: dims, dimOrder: order, weakDims: weakDims, unitStates: unitStates,
      remediation: remediation, remedialMods: remedialMods, avgScore: avgScore, masteryPct: masteryPct, courses: courses };
  }

  function dynamicOrder(courses, prof) {
    var p = prof || profile();
    var weak = {}; (p.weakDims || []).forEach(function (w) { weak[w.key] = true; });
    return (courses || []).map(function (c, idx) {
      var dks = courseDimKeys(c) || [];
      var hit = dks.reduce(function (a, k) { return a + (weak[k] ? 1 : 0); }, 0);
      var pct = coursePct(c);
      return { c: c, idx: idx, pct: pct, done: courseIsDone(c), hit: hit,
        remedial: !!(p.remedialMods && p.remedialMods[idx]), intro: isIntroCourse(c) };
    }).sort(function (a, b) {
      if (a.intro !== b.intro) return a.intro ? -1 : 1;
      if (a.done !== b.done) return a.done ? 1 : -1;
      if (a.remedial !== b.remedial) return a.remedial ? -1 : 1;
      if (b.hit !== a.hit) return b.hit - a.hit;
      return a.pct - b.pct || a.idx - b.idx;
    });
  }

  function today30(prof) {
    var p = prof || profile();
    var ordered = dynamicOrder(p.courses, p);
    var first = ordered.filter(function (x) { return !x.intro && !x.done; })[0] || ordered[0];
    if (!first) return null;
    var cp = S.courseProgress[first.c.id] || {};
    var us = cp.units || {};
    var uid = null;
    var rem = (p.remediation || []).find(function (r) { return r.idx === first.idx; });
    if (rem) uid = rem.uid;
    else Object.keys(us).forEach(function (k) { if (!uid && !us[k].done) uid = k; });
    if (!uid) uid = 'M' + (first.idx) + 'U1';
    var weakStr = (p.weakDims || []).map(function (w) { return w.key; }).join(',');
    var url = deepCourseUrlOf(S.role, S.industry) + '?m=M' + first.idx + (weakStr ? '&weak=' + encodeURIComponent(weakStr) : '');
    return { idx: first.idx, mod: first, uid: uid, remedial: !!rem, url: url,
      title: shortTitle(modTitle(first.c)), task: rem ? ('补救：重做「' + rem.uid + '」的交付物/陪练') : '看 1 个演示单元 → 在 WorkBuddy 照着跑一遍 → 交 1 份产出物',
      spar: '完成后进入 M' + first.idx + ' 的 AI 陪练（≥2 轮有据 + 划责任边界）' };
  }

  function renderTodayCard(compact) {
    var p = profile(); var t = today30(p); if (!t) return '';
    var st = p.unitStates;
    var tot = st.done + st.learning + st.remedial + st.todo;
    var bars = p.dimOrder.slice().sort(function (a, b) { return (a.score === null ? 999 : a.score) - (b.score === null ? 999 : b.score); }).slice(0, 4)
      .map(function (d) {
        var v = d.score === null ? 0 : d.score;
        var col = v < 50 ? '#e11d48' : (v < 75 ? '#d97706' : '#16a34a');
        return '<div style="display:flex;align-items:center;gap:6px;font-size:11.5px;">'
          + '<span style="width:74px;color:var(--text2);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + escHtml(d.icon + ' ' + d.name) + '</span>'
          + '<span style="flex:1;height:6px;background:#eef2f9;border-radius:99px;overflow:hidden;"><i style="display:block;height:100%;width:' + v + '%;background:' + col + ';"></i></span>'
          + '<b style="width:30px;text-align:right;">' + (d.score === null ? '—' : v + '%') + '</b></div>';
      }).join('');
    var h = '<div id="axp-today" style="margin-top:14px;border:1px solid #c7d9ff;border-radius:14px;overflow:hidden;background:#fff;text-align:left;">'
      + '<div style="background:linear-gradient(90deg,#eef4ff,#f6faff);padding:9px 14px;font-weight:700;font-size:13.5px;color:#0e3aa8;">⚡ 今日 30 分钟 · 个性化学习 v0</div>'
      + '<div style="padding:11px 14px;">'
      + '<div style="font-size:13px;line-height:1.7;"><b>① 先学 1 单元</b>：M' + t.idx + '《' + escHtml(t.title) + '》' + (t.uid ? ' · ' + escHtml(t.uid) : '') + (t.remedial ? ' <span style="color:#e11d48;font-weight:700;">（补救）</span>' : '') + '</div>'
      + '<div style="font-size:12.5px;color:var(--text2);line-height:1.7;margin-top:3px;"><b>② 做 1 小任务</b>：' + escHtml(t.task) + '</div>'
      + '<div style="font-size:12.5px;color:var(--text2);line-height:1.7;margin-top:3px;"><b>③ 过 1 次陪练</b>：' + escHtml(t.spar) + '</div>'
      + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:9px;">'
      + '<button class="btn btn-primary btn-sm" data-action="openCourse" data-idx="' + t.idx + '">开始今日 30 分钟 →</button>'
      + '<a class="btn btn-outline btn-sm" href="' + escHtml(t.url) + '" target="_blank" rel="noopener" style="text-decoration:none;">直达 M' + t.idx + ' 单元</a></div>';
    if (!compact) {
      h += '<div style="margin-top:11px;padding-top:9px;border-top:1px dashed var(--line);display:flex;gap:14px;flex-wrap:wrap;align-items:center;">'
        + '<div style="font-size:12px;color:var(--text2);">掌握度画像：<b>' + p.masteryPct + '%</b> · 已掌握 ' + st.done + ' / 学习中 ' + st.learning + ' / 待补救 ' + (st.remedial || 0) + ' / 未开始 ' + st.todo + '（共 ' + tot + ' 单元）</div>'
        + '<div style="flex:1;min-width:190px;display:flex;flex-direction:column;gap:4px;">' + bars + '</div></div>';
    }
    return h + '</div></div>';
  }

  function renderResultCard() {
    if (!S._quizResult || !S._quizResult.dimScores) return '';
    var p = profile(); var ordered = dynamicOrder(p.courses, p);
    var top = ordered.filter(function (x) { return !x.intro; }).slice(0, 3);
    var weakTxt = (p.weakDims || []).map(function (w) { return escHtml(w.icon + ' ' + w.name + ' ' + w.score + '%'); }).join('、') || '暂未测评';
    var h = '<div style="margin-top:16px;border:1px solid var(--line);border-radius:14px;overflow:hidden;text-align:left;">'
      + '<div style="background:#0f172a;color:#fff;padding:10px 14px;font-weight:700;font-size:14px;">🧠 个性化学习 v0 · 按你的真实掌握度重排</div>'
      + '<div style="padding:12px 14px;">'
      + '<div style="font-size:12px;color:var(--text2);margin-bottom:8px;">测评初始分 + 单元测验 + 交付物/陪练评审 + 学习进度四源聚合 · 当前最弱：<b>' + weakTxt + '</b></div>'
      + renderTodayCard(false)
      + '<div style="font-size:12px;color:var(--text3);font-weight:600;margin:12px 0 6px;">动态路径（短板优先 · 已掌握后置）</div>'
      + '<div style="display:flex;flex-direction:column;gap:5px;">';
    top.forEach(function (x, i) {
      var tag = x.remedial ? '<span style="color:#e11d48;font-weight:700;">⚠️ 待补救</span>' : (x.pct >= 80 ? '<span style="color:#16a34a;font-weight:700;">✅ 接近掌握</span>' : (x.done ? '✅ 已掌握' : '进行中'));
      h += '<div style="display:flex;gap:8px;align-items:center;font-size:12.5px;line-height:1.6;">'
        + '<span style="flex:0 0 20px;font-weight:700;color:var(--blue);">' + (i + 1) + '.</span>'
        + '<span style="flex:1;">M' + x.idx + ' ' + escHtml(shortTitle(modTitle(x.c))) + ' · ' + tag + ' · ' + x.pct + '%</span>'
        + '<button class="btn btn-outline btn-sm" data-action="openCourse" data-idx="' + x.idx + '">进入</button></div>';
    });
    h += '</div>';
    if (p.remediation && p.remediation.length) {
      h += '<div style="margin-top:10px;background:#fff5f5;border:1px solid #fecaca;border-radius:9px;padding:8px 10px;font-size:12px;line-height:1.7;">'
        + '🩹 补救推荐：' + p.remediation.slice(0, 2).map(function (r) {
          return '<b>' + escHtml(r.uid) + '</b>（' + escHtml(r.verdict) + (r.score !== null ? ' ' + r.score + '分' : '') + '）';
        }).join('、') + '，建议回到对应单元重做交付物/陪练。</div>';
    }
    return h + '</div></div>';
  }

  function renderMapCard() {
    return renderTodayCard(true);
  }
  return { profile: profile, dynamicOrder: dynamicOrder, today30: today30, renderResultCard: renderResultCard, renderMapCard: renderMapCard };
})();
'''

errs = []
s = rd('js/app.v202.js')

s = rep(s, "function renderNextStepCard(dimDisplay, comp) {", AXP + "\nfunction renderNextStepCard(dimDisplay, comp) {", 'axp_insert', errs)
s = rep(s, "  h += '</div></div>';\n  return h;\n}\n\nfunction renderResults() {",
        "  h += '</div></div>';\n  h += AXP.renderResultCard();\n  return h;\n}\n\nfunction renderResults() {", 'result_hook', errs)
s = rep(s, "  // v55: 能力自评画像卡（结合学习地图）\n  const selfMapCard = renderSelfMapCard();",
        "  // v280 个性化学习 v0：今日 30 分钟 + 动态路径\n  html += AXP.renderMapCard();\n\n  // v55: 能力自评画像卡（结合学习地图）\n  const selfMapCard = renderSelfMapCard();", 'map_hook', errs)

if errs:
    print('FAIL ' + '; '.join(errs)); sys.exit(1)

app_html = rd('app.html').replace('app.v202.js?v=279', 'app.v203.js?v=280')
TESTS = {}
for fn in ['verify_v259_assessment.cjs', 'verify_v260_quiz_source.cjs', 'verify_v261_deliverable_review.cjs',
           'verify_v262_learnboard.cjs', 'verify_v266_entry_scene.cjs', 'verify_v269_result_conversion.cjs',
           'verify_v272_conv_tracking.cjs']:
    TESTS['tests/' + fn] = rd('tests/' + fn).replace('|76|77|79)', '|76|77|79|80)')
t = rd('tests/verify_v277_mobile_perf.cjs').replace('app.v202.js?v=279', 'app.v203.js?v=280').replace(r'app\.v202\.js\?v=279', r'app\.v203\.js\?v=280')
TESTS['tests/verify_v277_mobile_perf.cjs'] = t
t = rd('tests/verify_v279_mega_integration.cjs').replace('app.v202.js?v=279', 'app.v203.js?v=280').replace(r'app\.v202\.js\?v=279', r'app\.v203\.js\?v=280').replace("'/js/app.v202.js?t='", "'/js/app.v203.js?t='")
TESTS['tests/verify_v279_mega_integration.cjs'] = t

TARGETS = dict({'js/app.v203.js': s, 'app.html': app_html}, **TESTS)

if CHECK:
    bad = []
    for rel, want in TARGETS.items():
        cur = rd(rel) if os.path.exists(os.path.join(ROOT, rel)) else ''
        if cur != want: bad.append(rel)
    print('CHECK OK' if not bad else 'CHECK FAIL ' + ','.join(bad))
    sys.exit(0 if not bad else 1)

for rel, content in TARGETS.items():
    open(os.path.join(ROOT, rel), 'w', encoding='utf-8').write(content)
    print('WROTE', rel, len(content), 'B')
print('PATCH OK -> js/app.v203.js?v=280（个性化学习 v0）')
