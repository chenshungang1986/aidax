#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v259 测评改版（方案 B）：js/app.v189.js -> js/app.v190.js + app.html 引用切换
改动：
  1) 新人通道：不测 dev（权重 0）+ L0 起步 + 基础卷 6 题 + 自适应每维最多 2 题（总 ~20 题）
  2) 结果页顶部「接下来怎么学」卡：2 个短板模块 / 4 周路径 / 第一步 2 小时做什么
  3) 未测维度（新人 dev）不再渲染成 0% 假短板：结果页、雷达、常模、目标画像、导出报告、必修判定均跳过
  4) 新人学习计划从 14 天改为 30 天（W1 M0+M7 / W2 M1+M2 / W3 M3+M4 / W4 M5+M6+结业），短板命中周提前
用法：python3 tools/patch_app_v259.py [--check]
"""
import sys, re, io

ROOT = '/Users/Tony/WorkBuddy/Claw/ai-training-system'
SRC = ROOT + '/js/app.v189.js'
DST = ROOT + '/js/app.v190.js'
HTML = ROOT + '/app.html'

src = io.open(SRC, encoding='utf-8').read()
rep_cnt = []

def rep(name, old, new, expect=1):
    global src
    n = src.count(old)
    if n != expect:
        raise SystemExit('FAIL %s: expect %d occurrence(s), got %d' % (name, expect, n))
    src = src.replace(old, new)
    rep_cnt.append(name)

# ---------- R1 新人权重：dev 置 0 ----------
rep('weights.graduate',
"""  graduate: {prompt:20, tools:18, data:16, content:18, dev: 4, workflow:14, security: 6, strategy: 4},""",
"""  // v259：新人通道不测 dev（64 单元里没有 dev 课，测出短板也无处可补）——权重置 0，4 点分给 prompt/content/workflow
  graduate: {prompt:21, tools:19, data:16, content:19, dev: 0, workflow:15, security: 6, strategy: 4},""")

# ---------- R2 新人岗位画像 dimKeys 对齐 8 模块主维 ----------
rep('roles.graduate.dimKeys',
"""    dimKeys:['prompt','data','content','data','content','content','tools','workflow']""",
"""    dimKeys:['prompt','prompt','data','content','data','workflow','content','strategy']  // v259：与 8 模块主维对齐（原 data/content 重复、缺 workflow/strategy）""")

# ---------- R3 自适应起点：graduate 从 L0 开始 ----------
rep('pickStartLevel',
"""// 起点级别：优先 L1（中阶）；无 L1 则取该维最低有题级别（兜底：单证据定级）
function pickStartLevel(dim) {
  if (hasLevel(dim, 1)) return 1;""",
"""// 起点级别：优先 L1（中阶）；无 L1 则取该维最低有题级别（兜底：单证据定级）
// v259：新人通道（graduate）从 L0 起步——没真用过 AI 的新人直接考 L1 元认知题顺序反了；
// 通过 L0 后引擎照常升 L1 验证，不会低估已经会用的人。
function pickStartLevel(dim) {
  if (S.role === 'graduate' && hasLevel(dim, 0)) return 0;
  if (hasLevel(dim, 1)) return 1;""")

# ---------- R3b 自适应同维最多 2 题（仅 graduate） ----------
rep('ensureNextStep.ev2.cap',
"""    } else if (ev.length === 2) {
      const l1 = ev.filter(x => x.lv === 1), l0 = ev.filter(x => x.lv === 0);
      const l1pass = l1.filter(x => x.score >= 3).length;
      if (l1.length === 2) {
        if (l1pass === 2) {
          if (hasLevel(dim, 2)) { pushPlanQuestion(dim, 2); return; }   // 双对 → 升测高阶
        } else if (l1pass === 1) {
          if (hasLevel(dim, 0)) { pushPlanQuestion(dim, 0); return; }   // 一稳一不稳 → 回落初阶验证（防蒙对）
        }
      } else if (l1.length === 1 && l0.length === 1) {
        const l0Weak = l1[0].score < 2 && l0[0].score >= 3;             // L1 明显不会但初阶通过
        if (l0Weak && hasUnusedQuestion(dim, 0)) { pushPlanQuestion(dim, 0); return; }
      }
      finalizeDim(dim);
    } else {""",
"""    } else if (ev.length === 2) {
      const l1 = ev.filter(x => x.lv === 1), l0 = ev.filter(x => x.lv === 0);
      const l1pass = l1.filter(x => x.score >= 3).length;
      // v259：新人通道每维最多 2 题（L0 起步 + 1 题验证），把整卷从 26–34 题压到约 20 题；其余岗位保持 3 题信度
      if (S.role !== 'graduate') {
        if (l1.length === 2) {
          if (l1pass === 2) {
            if (hasLevel(dim, 2)) { pushPlanQuestion(dim, 2); return; }   // 双对 → 升测高阶
          } else if (l1pass === 1) {
            if (hasLevel(dim, 0)) { pushPlanQuestion(dim, 0); return; }   // 一稳一不稳 → 回落初阶验证（防蒙对）
          }
        } else if (l1.length === 1 && l0.length === 1) {
          const l0Weak = l1[0].score < 2 && l0[0].score >= 3;             // L1 明显不会但初阶通过
          if (l0Weak && hasUnusedQuestion(dim, 0)) { pushPlanQuestion(dim, 0); return; }
        }
      }
      finalizeDim(dim);
    } else {""")

# ---------- R4 基础卷：graduate 只抽 6 题 ----------
rep('buildBaseQuiz.extra',
"""  // ② 剩余 36 题洗牌，补抽 4 题
  const pool = [];
  themes.forEach(th => {
    (AI_BASE_QUIZ[th] || []).forEach((q, i) => { if (!used[th + ':' + i]) pool.push({ theme: th, q: q }); });
  });
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  pool.slice(0, 4).forEach(p => plan.push(p));""",
"""  // ② 剩余题洗牌补抽：通用补 4 题（共 10 题）；v259 新人通道不补（6 主题各 1 题 = 6 题），降低首测负担
  const extra = (S.role === 'graduate') ? 0 : 4;
  const pool = [];
  themes.forEach(th => {
    (AI_BASE_QUIZ[th] || []).forEach((q, i) => { if (!used[th + ':' + i]) pool.push({ theme: th, q: q }); });
  });
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  pool.slice(0, extra).forEach(p => plan.push(p));""")

# ---------- R5 基础卷文案随人数变化 ----------
rep('renderBaseIntro.header',
"""  let html = headerHtml('第一部分 · AI 基础素养测评', '先做 10 题基础认知自检（约 5 分钟）· 计入综合分（30%）', true);""",
"""  const baseN = (S.role === 'graduate') ? 6 : 10; // v259：新人基础卷 6 题
  let html = headerHtml('第一部分 · AI 基础素养测评', '先做 ' + baseN + ' 题基础认知自检（约 5 分钟）· 计入综合分（30%）', true);""")
rep('renderBaseIntro.headline',
"""六大主题（共 ${totalQ} 道题库，每卷随机抽 10 题）。""",
"""六大主题（共 ${totalQ} 道题库，每卷随机抽 ${baseN} 题）。""")
rep('renderBaseIntro.button',
"""开始基础测评（10 题 · 计入综合分）</button>""",
"""开始基础测评（${baseN} 题 · 计入综合分）</button>""")
rep('renderBaseIntro.footnote',
"""答完 10 题后展示基础素养结果，可「重新作答」或一键进入岗位自适应测评；岗位测评仍按 8 维 × 行业权重进行。""",
"""答完 ${baseN} 题后展示基础素养结果，可「重新作答」或一键进入岗位自适应测评；岗位测评仍按 8 维 × 行业权重进行。""")
rep('baseSkip.text',
"""S.baseSkip = function() { if (typeof alert !== 'undefined') alert('第一部分（AI 基础素养）为必答项，计入综合分（30%），不可跳过，请先完成 10 题。'); };""",
"""S.baseSkip = function() { if (typeof alert !== 'undefined') alert('第一部分（AI 基础素养）为必答项，计入综合分（30%），不可跳过，请先完成 ' + ((S.role === 'graduate') ? 6 : 10) + ' 题。'); };""")
rep('renderBaseSummary.fallback',
"""  const r = S._baseResult || { correct: 0, total: 10, pct: 0, perTheme: {} };""",
"""  const r = S._baseResult || { correct: 0, total: ((S._basePlan || []).length || ((S.role === 'graduate') ? 6 : 10)), pct: 0, perTheme: {} };""")

# ---------- R8 维度可测性 helper + 结果页「接下来怎么学」卡 ----------
HELPERS = r'''// ===== v259：维度可测性（新人通道不再测 dev）=====
// 权重 > 0 的维度才测；旧历史记录里已落库的维度（哪怕权重已改 0）仍按已测展示。
function quizWeightsOf(result) {
  var r = result || (typeof S !== 'undefined' ? (S._quizResult || null) : null);
  if (r && r.weights) return r.weights;
  try { return getWeights(S.industry, S.role); } catch (e) { return {}; }
}
function isDimTested(k, result) {
  var r = result || (S && S._quizResult);
  var ds = (r && r.dimScores) || (S && S.quizScores) || {};
  if (ds[k] !== undefined && ds[k] !== null) return true;
  var wt = quizWeightsOf(result);
  return !!(wt && (wt[k] || 0) > 0);
}
function dimValOf(k, result) {
  var r = result || (S && S._quizResult);
  if (r && r.dimScores && r.dimScores[k] !== undefined && r.dimScores[k] !== null) return r.dimScores[k];
  if (S && S.quizScores && S.quizScores[k] !== undefined && S.quizScores[k] !== null) return S.quizScores[k];
  return null;
}

// ===== v259 测评改版（方案 B）：结果页第一屏只回答三件事 =====
// ① 你的 2 个短板模块 ② 按短板排好的 4 周路径 ③ 现在这 2 小时先做什么
function nextStepPlan(dimDisplay) {
  const tested = (dimDisplay || []).filter(d => d.tested !== false && d.pct != null);
  const sorted = tested.slice().sort((a, b) => a.pct - b.pct);
  const weakDims = sorted.slice(0, 2);
  const courses = getRoleCourses();
  const n = courses.length;
  const isNewbie = (S.role === 'graduate');
  // 模块池：去掉导论(首个)与综合(末个)——它们覆盖全维，按命中数排会永远第一
  const pool = [];
  courses.forEach((c, i) => {
    if (i === 0 || i === n - 1) return;
    const ds = courseDimKeys(c) || [];
    const hit = ds.reduce((a, dk) => a + (weakDims.some(w => w.key === dk) ? 1 : 0), 0);
    pool.push({ idx: i, c, hit, pct: getCourseDimPct(c) });
  });
  pool.sort((a, b) => b.hit - a.hit || a.pct - b.pct || a.idx - b.idx);
  const weakMods = pool.slice(0, 2);
  let weeks = [];
  if (isNewbie && n >= 8) {
    // 新人：W1 固定「先建边界」（M0 + M7），W2–W4 按短板命中数提前
    const w1 = { mods: [0, n - 1], theme: '先建边界：什么能交给 AI、什么不能', fixed: true };
    const rest = [
      { wk: 2, mods: [1, 2], theme: '把问题问对 + 把信息找齐' },
      { wk: 3, mods: [3, 4], theme: '做文档 PPT + 处理数据表格' },
      { wk: 4, mods: [5, 6], theme: '会议任务 + 做图做视频 + 结业', capstone: true }
    ].map(w => ({ ...w, hitN: w.mods.reduce((a, mi) => a + (weakMods.some(wm => wm.idx === mi) ? 1 : 0), 0) }));
    rest.sort((a, b) => b.hitN - a.hitN || a.wk - b.wk);
    weeks = [w1].concat(rest);
  } else {
    const ordered = courses.map((c, idx) => ({ c, idx, p: getCoursePriority(c) }))
      .sort((a, b) => b.p - a.p || a.idx - b.idx).slice(0, 8);
    for (let i = 0; i < ordered.length; i += 2) {
      weeks.push({ mods: ordered.slice(i, i + 2).map(x => x.idx), theme: '' });
    }
  }
  return { weakDims, weakMods, weeks, isNewbie, courses };
}

function renderNextStepCard(dimDisplay, comp) {
  if (!S._quizResult || !S._quizResult.dimScores) return '';
  const plan = nextStepPlan(dimDisplay);
  if (!plan.courses.length || !plan.weakMods.length || !plan.weakDims.length) return '';
  const aim = plan.weakDims[0];
  const aimMod = plan.weakMods[0];
  const modTitle = c => (c && (c.displayTitle || c.title)) || '';
  const shortTitle = t => String(t || '').replace(/^[^\u00b7]*\u00b7\s*(?=M\d+\s*)/, '').replace(/^M\d+\s*/, '');
  const isWeak = mi => plan.weakMods.some(wm => wm.idx === mi);

  let h = '<div style="margin-top:16px;border:1px solid var(--line);border-radius:14px;overflow:hidden;text-align:left;">'
    + '<div style="background:linear-gradient(90deg,#0071e3,#42a5f5);color:#fff;padding:10px 14px;font-weight:700;font-size:14px;">🎯 接下来怎么学（按你的测评结果排好了）</div>'
    + '<div style="padding:12px 14px;">';

  h += '<div style="font-size:12px;color:var(--text3);font-weight:600;margin-bottom:6px;">① 你的 2 个短板模块</div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;">';
  plan.weakMods.forEach((m, i) => {
    const ds = (courseDimKeys(m.c) || []).map(dk => (AI_DIMS[dk] && (AI_DIMS[dk].shortCn || AI_DIMS[dk].short)) || dk).join('·');
    h += '<div style="flex:1;min-width:200px;background:#fff5f5;border:1px solid #fecaca;border-radius:10px;padding:8px 10px;">'
      + '<div style="font-size:13px;font-weight:700;">' + (i + 1) + '. M' + m.idx + ' ' + escHtml(shortTitle(modTitle(m.c))) + '</div>'
      + '<div style="font-size:11px;color:var(--text2);margin-top:2px;">覆盖维度：' + escHtml(ds) + ' · 掌握度 ' + m.pct + '%</div></div>';
  });
  h += '</div>';

  h += '<div style="font-size:12px;color:var(--text3);font-weight:600;margin-bottom:6px;">② 4 周学习路径（短板周已提前）</div>'
    + '<div style="display:flex;flex-direction:column;gap:6px;margin-bottom:12px;">';
  plan.weeks.forEach((w, i) => {
    const names = w.mods.map(mi => {
      const c = plan.courses[mi] || {};
      const weak = isWeak(mi);
      return '<span' + (weak ? ' style="color:#dc2626;font-weight:700;"' : '') + '>M' + mi + ' ' + escHtml(shortTitle(modTitle(c))) + (weak ? '（短板）' : '') + '</span>';
    }).join(' <span style="color:var(--text3);">+</span> ');
    h += '<div style="display:flex;gap:8px;align-items:flex-start;font-size:12.5px;line-height:1.6;">'
      + '<span style="flex:0 0 34px;font-weight:700;color:var(--blue);">W' + (i + 1) + '</span>'
      + '<span style="flex:1;">' + names
      + (w.theme ? '<span style="color:var(--text3);"> · ' + escHtml(w.theme) + '</span>' : '')
      + (w.capstone ? ' · 🏁 结业产出物评审' : '') + '</span></div>';
  });
  h += '</div>';

  h += '<div style="font-size:12px;color:var(--text3);font-weight:600;margin-bottom:6px;">③ 现在这 2 小时先做什么</div>'
    + '<div style="background:var(--bg2,#f7f9ff);border-radius:10px;padding:10px 12px;">'
    + '<div style="font-size:13px;line-height:1.7;">先补最短板（<b>' + escHtml(AI_DIMS[aim.key].name) + ' ' + aim.pct + '%</b>）：打开 <b>M' + aimMod.idx + '《' + escHtml(shortTitle(modTitle(aimMod.c))) + '》</b>，看 1 个演示单元 → 在 WorkBuddy 里照着跑一遍 → 交 1 份产出物。</div>'
    + '<div style="margin-top:8px;"><button class="btn btn-primary btn-sm" data-action="openCourse" data-idx="' + aimMod.idx + '">开始第一步 →</button></div>'
    + '</div>';
  h += '</div></div>';
  return h;
}

'''
rep('insert helpers+nextStep', 'function renderResults() {', HELPERS + 'function renderResults() {')

# ---------- R9 结果页维度显示数据：标记 tested ----------
rep('renderResults.dimDisplay',
"""  if (result && result.dims) {
    overall = result.overall;
    dimDisplay = Object.keys(AI_DIMS).map(key => ({
      key,
      name: AI_DIMS[key].name,
      short: AI_DIMS[key].short,
      icon: AI_DIMS[key].icon,
      score: result.dimScores[key] !== undefined ? result.dimScores[key] : 0,
      weight: (result.weights && result.weights[key]) || 12.5,
      pct: Math.round((result.dimScores[key] !== undefined ? result.dimScores[key] : 0) / 4 * 100)
    }));
  } else {""",
"""  if (result && result.dims) {
    const _wt = quizWeightsOf(result);
    overall = result.overall;
    dimDisplay = Object.keys(AI_DIMS).map(key => {
      const tested = isDimTested(key, result);
      const sc = result.dimScores[key] !== undefined ? result.dimScores[key] : 0;
      return {
        key,
        name: AI_DIMS[key].name,
        short: AI_DIMS[key].short,
        icon: AI_DIMS[key].icon,
        score: sc,
        tested,
        weight: (_wt && _wt[key]) || 12.5,
        pct: tested ? Math.round(sc / 4 * 100) : null
      };
    });
  } else {""")

# legacy fallback 也加 tested:true
rep('renderResults.legacyDim.tested',
"""        weight: 100/role.skills.length,
        pct: Math.round((scores[i]||0)/4*100)
      };""",
"""        weight: 100/role.skills.length,
        tested: true,
        pct: Math.round((scores[i]||0)/4*100)
      };""")

# ---------- R10 插入「接下来怎么学」卡 ----------
rep('renderResults.insertNextStep',
"""    <div class="alert ${overall>=80?'alert-success':overall>=60?'alert-warning':'alert-info'}">
      ${overall>=80 ? '🎯 你的AI能力较强，课程将聚焦高阶应用和体系化建设' : overall>=60 ? '📈 你的AI能力有较好基础，课程将帮助你将能力转化为生产力' : '🚀 你处于AI应用起步阶段，课程将从基础开始帮助你建立AI思维'}
    </div>
""",
"""    <div class="alert ${overall>=80?'alert-success':overall>=60?'alert-warning':'alert-info'}">
      ${overall>=80 ? '🎯 你的AI能力较强，课程将聚焦高阶应用和体系化建设' : overall>=60 ? '📈 你的AI能力有较好基础，课程将帮助你将能力转化为生产力' : '🚀 你处于AI应用起步阶段，课程将从基础开始帮助你建立AI思维'}
    </div>

    ${renderNextStepCard(dimDisplay, comp)}
""")

# ---------- R11 维度掌握度卡：未测维度不显示 0% ----------
rep('renderResults.skillCards',
"""  dimDisplay.forEach(d => {
    const cls = d.pct>=70?'strong':d.pct>=40?'ok':'weak';
    const statusIcon = d.pct>=70?'✅':d.pct>=40?'⚡':'⚠️';
    html += `<div class="skill-pct-card">
      <div class="skill-pct-name">${d.icon} ${statusIcon} ${d.name}</div>
      <div class="skill-pct-val ${cls}">${d.pct}%</div>
    </div>`;
  });""",
"""  dimDisplay.forEach(d => {
    if (d.tested === false) {
      html += `<div class="skill-pct-card" style="opacity:.55;">
      <div class="skill-pct-name">${d.icon} ➖ ${d.name}</div>
      <div class="skill-pct-val" style="font-size:15px;color:var(--text3);">不测 · 了解级</div>
    </div>`;
      return;
    }
    const cls = d.pct>=70?'strong':d.pct>=40?'ok':'weak';
    const statusIcon = d.pct>=70?'✅':d.pct>=40?'⚡':'⚠️';
    html += `<div class="skill-pct-card">
      <div class="skill-pct-name">${d.icon} ${statusIcon} ${d.name}</div>
      <div class="skill-pct-val ${cls}">${d.pct}%</div>
    </div>`;
  });""")

# ---------- R12 短板条形图：过滤未测维度 ----------
rep('renderResults.gapBars',
"""  const sortedDims = [...dimDisplay].sort((a,b) => a.pct - b.pct);""",
"""  const sortedDims = [...dimDisplay].filter(d => d.tested !== false).sort((a,b) => a.pct - b.pct);""")

# ---------- R13 常模卡：过滤未测维度 ----------
rep('renderNormsCard.rows',
"""  const rows = dimDisplay.map(function (d) {
    return { name: d.name, icon: d.icon, score: d.score, pct: pctRankFromBuckets(n.dims[d.key], d.score) };""",
"""  const rows = dimDisplay.filter(function (d) { return d.tested !== false; }).map(function (d) {
    return { name: d.name, icon: d.icon, score: d.score, pct: pctRankFromBuckets(n.dims[d.key], d.score) };""")

# ---------- R14 目标画像卡：跳过未测维度 ----------
rep('renderTargetProfileCard.rows',
"""  let rows = '', gapN = 0;
  Object.keys(AI_DIMS).forEach(dk => {
    if (!tp[dk]) return;
    const t = tp[dk].target;""",
"""  let rows = '', gapN = 0, skipped = [];
  Object.keys(AI_DIMS).forEach(dk => {
    if (!tp[dk]) return;
    // v259：本岗不测的维度（如新人 dev）不参与对标，避免显示成「差 1 级」的假短板
    if (!isDimTested(dk, result)) { skipped.push(AI_DIMS[dk].name); return; }
    const t = tp[dk].target;""")
rep('renderTargetProfileCard.footer',
"""    <p style="font-size:12px;color:var(--text2);margin-top:8px;">共 <b style="color:var(--red)">${gapN}</b> 个维度未达行业要求。</p>""",
"""    <p style="font-size:12px;color:var(--text2);margin-top:8px;">共 <b style="color:var(--red)">${gapN}</b> 个维度未达行业要求。${skipped.length ? '（' + skipped.join('、') + ' 为了解级、本岗不测，不计入。）' : ''}</p>""")

# ---------- R15 页面雷达图：只画已测维度 ----------
rep('initRadarChart.dimKeys',
"""function initRadarChart() {
  const result = S._quizResult;
  // Build dimension data for the radar (use all 8 AI_DIMS)
  const dimKeys = Object.keys(AI_DIMS);
  if (!result || !result.dimScores) { return; }""",
"""function initRadarChart() {
  const result = S._quizResult;
  // v259：只画本岗实测维度（新人通道不测 dev，不再画成 0% 的假短板）
  const dimKeys = Object.keys(AI_DIMS).filter(key => isDimTested(key, result));
  if (!result || !result.dimScores || !dimKeys.length) { return; }""")

# ---------- R16 导出报告雷达图 ----------
rep('buildReportRadarSVG.dimKeys',
"""function buildReportRadarSVG(result) {
  const dimKeys = Object.keys(AI_DIMS);
  const N = dimKeys.length;""",
"""function buildReportRadarSVG(result) {
  const dimKeys = Object.keys(AI_DIMS).filter(k => isDimTested(k, result));
  const N = dimKeys.length;
  if (!N) return '';""")

# ---------- R17 导出报告维度表 ----------
rep('exportReport.dimKeys',
"""  const overall = result.overall || 0;
  const dimKeys = Object.keys(AI_DIMS);
  const dimRows = dimKeys.map(k => {""",
"""  const overall = result.overall || 0;
  const dimKeys = Object.keys(AI_DIMS).filter(k => isDimTested(k, result));
  const dimRows = dimKeys.map(k => {""")

# ---------- R18 课程综合分：跳过未测维度 ----------
rep('getCourseCompositeScore.vals',
"""    let vals = [];
    dks.forEach(dk => {
      let v = 0;
      if (result && result.dimScores && result.dimScores[dk] !== undefined) v = result.dimScores[dk];
      else if (S.quizScores && S.quizScores[dk] !== undefined) v = S.quizScores[dk];
      vals.push(v);
    });
    if (!vals.length) return 0;""",
"""    let vals = [];
    dks.forEach(dk => {
      const v = dimValOf(dk, result);
      if (v != null) vals.push(v); // v259：未测维度（如新人 dev）不参与，避免被 0 分拖成必修
    });
    if (!vals.length) return 0;""")

# ---------- R19 课程维度掌握度：跳过未测维度 ----------
rep('getCourseDimPct.mn',
"""    let mn = 4;
    dks.forEach(dk => {
      const v = (result && result.dimScores && result.dimScores[dk] !== undefined) ? result.dimScores[dk]
              : (S.quizScores && S.quizScores[dk] !== undefined ? S.quizScores[dk] : 0);
      if (v < mn) mn = v;
    });
    return Math.round(mn/4*100);""",
"""    let mn = 4, hit = 0;
    dks.forEach(dk => {
      const v = dimValOf(dk, result);
      if (v == null) return; // v259：未测维度不参与短板判定
      hit++;
      if (v < mn) mn = v;
    });
    if (!hit) return 100;
    return Math.round(mn/4*100);""")

# ---------- R20 courseAllMet：跳过未测维度 ----------
rep('courseAllMet.every',
"""    return dks.every(function (dk) {
      const t = tp[dk] && tp[dk].target;
      if (t == null) return true;
      const v = scores[dk] != null ? scores[dk] : 0;
      return v >= t;
    });""",
"""    return dks.every(function (dk) {
      const t = tp[dk] && tp[dk].target;
      if (t == null) return true;
      const v = dimValOf(dk);
      if (v == null) return true; // v259：本岗不测的维度不拦「已达标」
      return v >= t;
    });""")

# ---------- R21 getCourseTier：未测维度不算未达标 ----------
rep('getCourseTier.gap',
"""      const gap = dks.some(dk => tp[dk] && (result.dimScores[dk] != null ? result.dimScores[dk] : 0) < tp[dk].target);
      if (gap) return 'must';""",
"""      const gap = dks.some(dk => {
        if (!tp[dk]) return false;
        const v = dimValOf(dk);
        return v != null && v < tp[dk].target; // v259：不测维度不算未达标
      });
      if (gap) return 'must';""")

# ---------- R22b 短板命中：综合模块（覆盖全维）不算短板命中 ----------
rep('newbiePlanWeakMods.skipComp',
"""  courses.forEach(function(c, i) {
    var dims = c.dims || [];
    if (dims.some(function(d){ return weak.indexOf(d) >= 0; })) must[i] = true;
  });""",
"""  courses.forEach(function(c, i) {
    if (i === courses.length - 1) return; // v259：综合模块覆盖全维，永远命中，不当作短板命中
    var dims = c.dims || [];
    if (dims.some(function(d){ return weak.indexOf(d) >= 0; })) must[i] = true;
  });""")

# ---------- R23 新人 30 天计划函数（新增，保留旧 14 天视图作回滚） ----------
NEWBIE30 = r'''/* ==== v259 NEWBIE_30D：新人 30 天（4 周）计划 ==== */
// 依据 2026-11-16 新人通道评审方案 B：W1 M0+M7（先建边界）/ W2 M1+M2 / W3 M3+M4 / W4 M5+M6+结业；
// 测评短板命中的周提前（W1 固定不动），全套 64 单元始终开放。
var NEWBIE_30D = [
  { wk: 1, mods: [0, 7], w1: true, title: '建立预期 + 红线合规', part: 'M0 + M7',
    theme: '先建边界：什么能交给 AI、什么不能', note: 'M0 入职第一周与 AI 边界；M7 红线、数据安全与合规底线（综合实战留到第 4 周）' },
  { wk: 2, mods: [1, 2], title: '提示词与信息收集', part: 'M1 + M2',
    theme: '把问题问对 + 把信息找齐', note: '四要素提示词模板；信息分级、带来源的情报简报' },
  { wk: 3, mods: [3, 4], title: '文档 PPT 与数据表格', part: 'M3 + M4',
    theme: '把产出做出来 + 把数据看懂', note: '可编辑大纲与汇报版 PPT；脏表清洗与能执行的建议' },
  { wk: 4, mods: [5, 6], title: '会议任务、做图做视频 + 结业', part: 'M5 + M6 + 结业', capstone: true,
    theme: '协作、内容与结业', note: '纪要行动项与任务跟进；配图与 30 秒短视频；回到 M7 完成综合实战与结业产出物' }
];
function renderNewbie30Day() {
  var must = newbiePlanWeakMods();
  var courses = (typeof COURSES !== 'undefined' && COURSES.newbie_graduate) || [];
  var doneMods = {};
  courses.forEach(function(c, i) { doneMods[i] = !!(S.courseProgress && S.courseProgress[c.id] && S.courseProgress[c.id].done); });
  var mustN = Object.keys(must).length;
  var doneN = Object.keys(doneMods).filter(function(k){ return doneMods[k]; }).length;

  var html = headerHtml('30 天学习计划', '🎓 职场新人通道 · 4 周主线', true);
  html += '<div class="card slide-up">'
    + '<div class="schedule-header"><p style="font-weight:700;font-size:15px;">📅 新人 30 天 · 4 周主线</p>'
    + '<span class="tag tag-green">全套 64 单元始终开放</span></div>'
    + '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--blue);">4</div><div class="stat-label">学习周数</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:#dc2626;">' + mustN + '</div><div class="stat-label">短板命中的模块</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--green);">' + doneN + '/8</div><div class="stat-label">已完成模块</div></div>'
    + '</div>'
    + '<div class="schedule-tip">💡 <strong>怎么用：</strong>第 1 周先学 M0 + M7（先知道什么不能交给 AI，再动手）；'
    + '第 2–4 周按测评短板把命中的周提前。<b>全套 64 单元都能学</b>，顺序只是建议。</div>'
    + '</div>';

  var weeks = NEWBIE_30D.slice();
  weeks.sort(function(a, b) {
    if (a.w1 !== b.w1) return a.w1 ? -1 : 1;
    var ah = a.mods.filter(function(mi){ return must[mi]; }).length;
    var bh = b.mods.filter(function(mi){ return must[mi]; }).length;
    if (ah !== bh) return bh - ah;
    return a.wk - b.wk;
  });
  html += '<div class="mt-3">';
  weeks.forEach(function(w, wi) {
    var mods = w.mods.map(function(mi) {
      var c = courses[mi] || {};
      var d = doneMods[mi] ? '<span class="tag tag-green" style="font-size:10px;">✓ 已学</span>'
            : (must[mi] ? '<span class="tag tag-red" style="font-size:10px;">📌 短板命中</span>'
                        : '<span class="tag" style="font-size:10px;">常规</span>');
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-top:1px dashed var(--border);">'
        + '<span style="font-size:13px;font-weight:600;">' + escHtml(c.title || ('M' + mi)) + '</span>' + d + '</div>';
    }).join('');
    var tag = w.w1 ? '<span class="tag tag-blue" style="font-size:10px;">第 1 周固定</span>'
            : (w.mods.some(function(mi){ return must[mi]; }) ? '<span class="tag tag-red" style="font-size:10px;">短板优先</span>' : '');
    html += '<div class="card" style="margin-bottom:10px;">'
      + '<div style="display:flex;align-items:center;gap:10px;">'
      + '<div style="flex:0 0 44px;height:44px;border-radius:10px;background:var(--blue-bg);color:var(--blue);font-weight:800;display:flex;align-items:center;justify-content:center;">W' + (wi + 1) + '</div>'
      + '<div style="flex:1;min-width:0;"><div style="font-size:14px;font-weight:700;">' + escHtml(w.title) + ' ' + tag + '</div>'
      + '<div style="font-size:11px;color:var(--text2);">' + escHtml(w.theme) + ' · ' + escHtml(w.note) + '</div></div>'
      + '</div>' + mods + '</div>';
  });
  html += '</div>';
  html += '<div style="display:flex;gap:10px;margin-top:16px;">'
    + '<button class="btn btn-primary" style="flex:1;" data-action="newbiePeek">进入课程 · 从第一节开始</button>'
    + '<button class="btn btn-outline" style="flex:1;" data-action="goBack">← 返回</button></div>';
  return html;
}
/* v259：14 天视图停用（函数保留可回滚），新人通道改走 30 天 4 周视图 */
'''
rep('insert Newbie30D', 'function renderNewbie14Day() {', NEWBIE30 + 'function renderNewbie14Day() {')

# ---------- R22 计划入口切到 30 天视图 ----------
rep('renderSchedule.newbie30d',
"""  // v157：新人通道走专属 14 天计划视图（弱维重排 + 必修/选修建议，全套始终开放）
  if (S.industry === 'newbie' && S.role === 'graduate') return renderNewbie14Day();""",
"""  // v259：新人通道改走 30 天（4 周）计划视图（短板命中的周提前，全套始终开放）
  if (S.industry === 'newbie' && S.role === 'graduate') return renderNewbie30Day();""")

# ---------- R24 新人入口按钮文案 ----------
rep('entry.newbie.planbtn',
"""📅 查看 14 天计划</button>""",
"""📅 查看 30 天计划</button>""")

if '--check' in sys.argv:
    print('CHECK OK: %d replacements' % len(rep_cnt))
    sys.exit(0)

io.open(DST, 'w', encoding='utf-8').write(src)
html = io.open(HTML, encoding='utf-8').read()
h0 = html
html = html.replace('./js/app.v189.js?v=253', './js/app.v190.js?v=259')
if html == h0 or html.count('app.v190.js?v=259') != 2:
    raise SystemExit('FAIL app.html: app.v190 refs=%d' % html.count('app.v190.js?v=259'))
io.open(HTML, 'w', encoding='utf-8').write(html)
print('OK wrote %s (%d bytes), app.html updated; %d replacements' % (DST, len(src.encode('utf-8')), len(rep_cnt)))
