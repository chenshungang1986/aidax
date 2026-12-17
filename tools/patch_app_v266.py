#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""v266 入口场景一致性（app.v193.js -> app.v194.js）

P1 入口按课程实际分叉：仅产品经理线（scene=industry）进 pickScene，其余课程直接开课。
P2 非产品岗位用中性行业值 general（不限行业），不再默认 mfg 污染权重与后台口径。
P3 产品经理线只开放已上线深版课的 3 个行业（金融/汽车/零售），其余置灰筹备中；
   修复 courseListFor 行业课查找键方向；深版课判定收敛为 isDeepCourse。

用法：python3 tools/patch_app_v266.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/app.v193.js'
DST = 'js/app.v194.js'

PATCHES = []

# ---------- P2：INDUSTRIES 增加隐藏中性行业 general ----------
PATCHES.append((
    "desc:'前线部署工程师 · 交付与实施', color:'blue', hidden:true, channel:true}\n};",
    "desc:'前线部署工程师 · 交付与实施', color:'blue', hidden:true, channel:true},\n"
    "  // v266：通用岗位的中性行业值 —— 不是真实行业，只为「无行业分叉」的岗位留下干净口径，\n"
    "  // 不进行业网格/销售方案下拉；历史 mfg 默认值仍按原样读取，不做迁移。\n"
    "  general:  {id:'general', name:'不限行业', desc:'通用岗位 / 不按行业分叉', color:'gray', hidden:true}\n"
    "};"
))

# ---------- P2：INDUSTRY_MODIFIERS 增加 general 全 1.0 ----------
PATCHES.append((
    "  fde:     {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0}\n};",
    "  fde:     {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0},\n"
    "  // v266：非产品岗位统一用 general，不带任何行业加权（全 1.0，与 fde 同写法让中性口径可见）\n"
    "  general: {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0}\n};"
))

# ---------- P3：isDeepCourse + courseListFor 查找键修复 ----------
PATCHES.append((
    "// Industry-aware course getter — tries role_industry key first, falls back to role\n"
    "// 按 岗位×行业 取课程集合（学习地图 / 课程列表 / 学习计划 / 后台统计共用同一口径）\n"
    "function courseListFor(roleId, industryId) {",
    "// v266：深版课判定单一来源（入口 / 学习地图共用），避免两处口径分叉\n"
    "function isDeepCourse(roleId, industryId) {\n"
    "  roleId = resolveRole(roleId);\n"
    "  if (roleId === 'dev' || roleId === 'mkt' || roleId === 'hr') return true;\n"
    "  if (roleId === 'pm') return ['finance', 'auto', 'retail'].indexOf(industryId) >= 0;\n"
    "  if (roleId === 'graduate' && industryId === 'newbie') return true;\n"
    "  if (roleId === 'fde' && industryId === 'fde') return true;\n"
    "  return false;\n"
    "}\n\n"
    "// Industry-aware course getter — tries role_industry key first, falls back to role\n"
    "// 按 岗位×行业 取课程集合（学习地图 / 课程列表 / 学习计划 / 后台统计共用同一口径）\n"
    "function courseListFor(roleId, industryId) {"
))

PATCHES.append((
    "  const key = industryId ? roleId + '_' + industryId : roleId;\n"
    "  const base = COURSES[key] || COURSES[roleId] || [];",
    "  // v266：修复查找键方向 —— COURSES 里行业课以「行业_岗位」为键（mfg_pm / internet_pm 等），\n"
    "  // 原来只试「岗位_行业」永远 miss，导致行业轻课统一回退到泛岗位课。\n"
    "  var _cks = industryId ? [industryId + '_' + roleId, roleId + '_' + industryId] : [];\n"
    "  var base = null;\n"
    "  for (var _ci = 0; _ci < _cks.length; _ci++) {\n"
    "    if (COURSES[_cks[_ci]]) { base = COURSES[_cks[_ci]]; break; }\n"
    "  }\n"
    "  if (!base) base = COURSES[roleId] || [];"
))

# ---------- P1/P3：ENTRY_COURSES 增加 scene / role / pmIndustries + 辅助函数 ----------
OLD_ENTRY = """const ENTRY_COURSES = [
  {k:'dev',    n:'AI Coding 实战', s:'从需求到交付',     d:'研发',     c:'#3b82f6', ready:true},
  {k:'pm',     n:'AI 产品实战',    s:'从需求到产品实现', d:'产品',     c:'#8b5cf6', ready:true, note:'金融 / 汽车 / 零售 已上线'},
  {k:'mkt',    n:'AI 营销实战',    s:'从内容到转化增长', d:'市场运营', c:'#ec4899', ready:true, note:'8 模块 · 64 单元 · 已上线'},
  {k:'hr',     n:'AI 人资实战',    s:'从 JD 到人才发展', d:'人资',     c:'#14b8a6', ready:true, note:'8 模块 · 64 单元 · 已上线'},
  {k:'fc',     n:'AI 财务实战',    s:'从预算到经营分析', d:'财务采购', c:'#f59e0b', ready:false},
  {k:'legal',  n:'AI 法务实战',    s:'从审查到合规管理', d:'法务',     c:'#f97316', ready:false},
  {k:'newbie', n:'AI 通识实战',    s:'从工具到一周工作流', d:'职场新人', c:'#10b981', ready:true},
  {k:'fde',    n:'FDE 实战',       s:'从进场到交付验收', d:'FDE',      c:'#6366f1', ready:true},
  // v241：企业内部版（企业内训独立课：8 模块 64 单元 549 屏，独立页面 course_fde_internal_deep.html）
  {k:'fde_internal', n:'FDE 企业内部版', s:'从命题到上线验收', d:'企业内训', c:'#0ea5e9', ready:true, note:'内部场景 · 命题制 · 64 单元'}
];"""

NEW_ENTRY = """const ENTRY_COURSES = [
  // v266：scene 声明这门课在入口到底问什么 —— 只有 product 经理线（scene:'industry'）选行业；
  // 其余课程 role 固定、行业固定为 general（新人 / FDE 走各自通道），不再让学员做无效选择。
  {k:'dev',    n:'AI Coding 实战', s:'从需求到交付',     d:'研发',     c:'#3b82f6', ready:true, scene:'none', role:'dev'},
  {k:'pm',     n:'AI 产品实战',    s:'从需求到产品实现', d:'产品',     c:'#8b5cf6', ready:true, note:'金融 / 汽车 / 零售 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail']},
  {k:'mkt',    n:'AI 营销实战',    s:'从内容到转化增长', d:'市场运营', c:'#ec4899', ready:true, note:'8 模块 · 64 单元 · 已上线', scene:'none', role:'mkt'},
  {k:'hr',     n:'AI 人资实战',    s:'从 JD 到人才发展', d:'人资',     c:'#14b8a6', ready:true, note:'8 模块 · 64 单元 · 已上线', scene:'none', role:'hr'},
  {k:'fc',     n:'AI 财务实战',    s:'从预算到经营分析', d:'财务采购', c:'#f59e0b', ready:false, scene:'none', role:'fc'},
  {k:'legal',  n:'AI 法务实战',    s:'从审查到合规管理', d:'法务',     c:'#f97316', ready:false, scene:'none', role:'legal'},
  {k:'newbie', n:'AI 通识实战',    s:'从工具到一周工作流', d:'职场新人', c:'#10b981', ready:true, scene:'none', role:'graduate'},
  {k:'fde',    n:'FDE 实战',       s:'从进场到交付验收', d:'FDE',      c:'#6366f1', ready:true, scene:'none', role:'fde'},
  // v241：企业内部版（企业内训独立课：8 模块 64 单元 549 屏，独立页面 course_fde_internal_deep.html）
  {k:'fde_internal', n:'FDE 企业内部版', s:'从命题到上线验收', d:'企业内训', c:'#0ea5e9', ready:true, note:'内部场景 · 命题制 · 64 单元', scene:'none', role:null}
];
// v266：课程场景规格查询 + 非产品岗位的中性行业默认值
function entryCourseOf(k) {
  for (var i = 0; i < ENTRY_COURSES.length; i++) if (ENTRY_COURSES[i].k === k) return ENTRY_COURSES[i];
  return null;
}
function defaultIndustryForRole(role) {
  if (role === 'graduate') return 'newbie';
  if (role === 'fde') return 'fde';
  if (role === 'pm') return null; // 产品经理线必须由学员选择已上线行业
  return 'general';
}"""
PATCHES.append((OLD_ENTRY, NEW_ENTRY))

# ---------- CSS：筹备中 chip 样式 ----------
PATCHES.append((
    "  .af-chip.on{border-color:#6366f1;background:#eef2ff;color:#4338ca;font-weight:700;}\n"
    "  .af-chip svg{width:14px;height:14px;vertical-align:-2px;stroke:#6366f1;}",
    "  .af-chip.on{border-color:#6366f1;background:#eef2ff;color:#4338ca;font-weight:700;}\n"
    "  /* v266：行业筹备中置灰（不可选、保留点击提示筹备中） */\n"
    "  .af-chip.off{opacity:.45;filter:grayscale(1);cursor:not-allowed;border-style:dashed;}\n"
    "  .af-chip.off:hover{border-color:var(--border);}\n"
    "  .af-chip svg{width:14px;height:14px;vertical-align:-2px;stroke:#6366f1;}"
))

# ---------- pickScene 只给产品经理线选行业 ----------
OLD_SCENE = """  } else if (flow === 'pickScene') {
    var ck = S._entryCourse || 'pm';
    var chosen = ENTRY_COURSES.filter(function(c){return c.k===ck;})[0] || ENTRY_COURSES[1];
    var indTags = IND_VISIBLE.map(function(id){
      var x = INDUSTRIES[id];
      return '<span class="af-chip'+(S._entryIndustry===id?' on':'')+'" data-action="entryInd" data-id="'+id+'">'+x.icon+' '+industryLabel(id)+(x.comingSoon?' · 筹备中':'')+'</span>';
    }).join('');
    var posIds = Object.keys(ROLES).filter(function(id){return id!=='graduate'&&id!=='fde';}).concat(['graduate','fde']);
    var posTags = posIds.map(function(id){
      return '<span class="af-chip'+(S._entryPosition===id?' on':'')+'" data-action="entryPos" data-id="'+id+'">'+roleLabel(id)+'</span>';
    }).join('');
    var effRole = ENTRY_ROLE_OF[ck] || ck;
    var autoTxt = (S._entryIndustry && S._entryPosition)
      ? '已选择：'+industryLabel(S._entryIndustry)+' × '+roleLabel(S._entryPosition)+' → 将进入按该场景适配的课程。'
      : '行业和岗位都选好后进入课程；不选也能进，将使用通用版。';
    html += `<div class="af-panel">${afSteps(['选课程','选行业与岗位','进入适配课程'],1)}
      <button class="af-back" data-action="entryBack">← 返回课程</button>
      <h2>为 «${chosen.n}» 设置你的场景</h2>
      <p class="af-sub">行业决定课内案例包，岗位决定练习的交付物与最终课程。${S._entryPosition!==effRole ? '你选的岗位与先选课程不同，将按岗位切到对应课程。' : ''}</p>
      <div class="af-lbl">你所在的行业</div><div>${indTags}</div>
      <div class="af-lbl">你的岗位</div><div>${posTags}</div>
      <div class="af-auto">${autoTxt}</div>
      <div class="af-actions"><button class="btn" data-action="entryBack">换一门课</button><button class="btn btn-primary" data-action="entryEnter">进入我的课程 →</button></div>
    </div>`;
  }"""

NEW_SCENE = """  } else if (flow === 'pickScene') {
    // v266：只有产品经理线（scene=industry）进入本页；只选行业，岗位锁定为该课程岗位。
    var ck = S._entryCourse || 'pm';
    var chosen = entryCourseOf(ck) || ENTRY_COURSES[1];
    var allowInd = chosen.pmIndustries || [];
    var indTags = IND_VISIBLE.map(function(id){
      var x = INDUSTRIES[id];
      var off = allowInd.indexOf(id) < 0;
      return '<span class="af-chip'+(S._entryIndustry===id?' on':'')+(off?' off':'')+'" data-action="entryInd" data-id="'+id+'"'+(off?' aria-disabled="true"':'')+'>'+x.icon+' '+industryLabel(id)+(off?' · 筹备中':'')+'</span>';
    }).join('');
    var effRole = chosen.role || ENTRY_ROLE_OF[ck] || ck;
    var autoTxt = S._entryIndustry
      ? '已选择：'+industryLabel(S._entryIndustry)+' × '+roleLabel(effRole)+' → 将进入对应深版课'
      : '请选择你所在的行业；只有已上线深版课的行业可选，其余行业筹备中。';
    var canEnter = !!S._entryIndustry;
    html += `<div class="af-panel">${afSteps(['选课程','选行业','进入深版课'],1)}
      <button class="af-back" data-action="entryBack">← 返回课程</button>
      <h2>为 «${chosen.n}» 选择行业</h2>
      <p class="af-sub">本课按行业分为不同深版课：金融 / 汽车 / 零售 已上线，其余行业筹备中。</p>
      <div class="af-lbl">你所在的行业</div><div>${indTags}</div>
      <div class="af-lbl">你的岗位</div><div><span class="af-chip on">${roleLabel(effRole)}</span></div>
      <div class="af-auto">${autoTxt}</div>
      <div class="af-actions"><button class="btn" data-action="entryBack">换一门课</button><button class="btn btn-primary" data-action="entryEnter"${canEnter?'':' disabled style="opacity:.5;cursor:not-allowed;"'}>进入我的课程 →</button></div>
    </div>`;
  }"""
PATCHES.append((OLD_SCENE, NEW_SCENE))

# ---------- P2：测评路径 entryPickRole 默认中性行业 ----------
PATCHES.append((
    "  S.industry = r.ind || S.industry || 'mfg';",
    "  // v266：非产品岗位不再默认 mfg，改用中性行业 general；pm 的 r.ind 必填，newbie/fde 用通道值\n"
    "  S.industry = r.ind || defaultIndustryForRole(r.role);"
))

# ---------- P1：entryPickCourse 按 scene 分流 ----------
OLD_PICK = """S.entryPickCourse = function(k) {
  // v241：企业内训独立课 —— 不走「选行业/岗位 → 主站课程视图」这条路，
  // 它是一整门独立深版课（8 模块 64 单元），直接开门控过的独立页面。
  if (k === 'fde_internal') { S.fdeInternalPeek(); return; }
  // v244：AI 通识实战定向应届生/新人 —— 行业岗位固定为 newbie × graduate，
  // 不存在「选行业/岗位」的真实分叉，直接锁定这对组合进深版课，不再多一步空转。
  if (k === 'newbie') {
    S._entryCourse = k;
    S._entryPosition = 'graduate';
    S._entryIndustry = 'newbie';
    S.entryEnterCourse();
    return;
  }
  // v234：未交付课程置灰拦截——即使误触也不进选场景流程
  var picked = null;
  for (var i = 0; i < ENTRY_COURSES.length; i++) {
    if (ENTRY_COURSES[i].k === k) { picked = ENTRY_COURSES[i]; break; }
  }
  if (picked && picked.ready === false) {
    showToast('《' + picked.n + '》正在筹备中，敬请期待');
    return;
  }
  S._entryCourse = k;
  S._entryPosition = ENTRY_ROLE_OF[k] || k;
  S._entryIndustry = null;
  S._flow = 'pickScene'; render();
};
S.entrySetIndustry = function(id) { S._entryIndustry = id; render(); };"""

NEW_PICK = """S.entryPickCourse = function(k) {
  // v241：企业内训独立课 —— 不走「选行业/岗位 → 主站课程视图」这条路，
  // 它是一整门独立深版课（8 模块 64 单元），直接开门控过的独立页面。
  if (k === 'fde_internal') { S.fdeInternalPeek(); return; }
  // v234：未交付课程置灰拦截——即使误触也不进选场景流程
  var picked = entryCourseOf(k);
  if (!picked) { showToast('未找到该课程'); return; }
  if (picked.ready === false) {
    showToast('《' + picked.n + '》正在筹备中，敬请期待');
    return;
  }
  var courseRole = picked.role || ENTRY_ROLE_OF[k] || k;
  S._entryCourse = k;
  S._entryPosition = courseRole;
  // v266：按课程声明的场景规格分流 —— 只有 scene=industry 的课（产品经理线）才问行业；
  // 其余课程锁定岗位与中性行业后直接开课（newbie / fde 走各自通道值）。
  if (picked.scene !== 'industry') {
    S._entryIndustry = defaultIndustryForRole(courseRole);
    S._flow = 'entry';
    S.entryEnterCourse();
    return;
  }
  S._entryIndustry = null;
  S._flow = 'pickScene'; render();
};
S.entrySetIndustry = function(id) {
  // v266：产品经理线只接受已上线深版课的行业，其余给「筹备中」提示
  var chosen = entryCourseOf(S._entryCourse || 'pm');
  if (chosen && chosen.pmIndustries && chosen.pmIndustries.indexOf(id) < 0) {
    showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售');
    return;
  }
  S._entryIndustry = id; render();
};"""
PATCHES.append((OLD_PICK, NEW_PICK))

# ---------- entryEnterCourse：强制校验 PM 行业 + 中性默认 + isDeepCourse ----------
PATCHES.append((
    "  if (role === 'graduate') ind = 'newbie';\n"
    "  if (role === 'fde') ind = 'fde';\n"
    "  S.role = role; S.industry = ind || 'mfg';",
    "  if (role === 'graduate') ind = 'newbie';\n"
    "  if (role === 'fde') ind = 'fde';\n"
    "  if (!ind) ind = defaultIndustryForRole(role);\n"
    "  // v266：产品经理线必须选行业（无可用的通用深版课，不允许静默降级）\n"
    "  if (!ind) { showToast('请先选择行业'); return; }\n"
    "  S.role = role; S.industry = ind;"
))

PATCHES.append((
    "  var deep = (S.industry === 'finance' && S.role === 'pm') ||\n"
    "             (S.industry === 'auto' && S.role === 'pm') ||\n"
    "             (S.industry === 'retail' && S.role === 'pm') ||\n"
    "             (S.industry === 'newbie' && S.role === 'graduate') ||\n"
    "             (S.industry === 'fde' && S.role === 'fde') ||\n"
    "             (S.role === 'dev') ||   // v231 AI Coding 深版课\n"
    "             (S.role === 'mkt') ||   // v245 AI 营销实战深版课\n"
    "             (S.role === 'hr');      // v246 AI 人资实战深版课",
    "  var deep = isDeepCourse(S.role, S.industry); // v266：深版课判定收敛到单一函数"
))

# ---------- 后台销售方案默认行业不要把 general 带进下拉 ----------
PATCHES.append((
    "  var f = S._spForm || {industry: S.industry || 'mfg', role: S.role || 'pm', size: 20, weeks: 4};",
    "  // v266：销售方案必须落到真实行业；当前是中性的 general/newbie 时默认展示金融\n"
    "  var _spDefInd = (S.industry && INDUSTRIES[S.industry] && !INDUSTRIES[S.industry].hidden) ? S.industry : 'finance';\n"
    "  var f = S._spForm || {industry: _spDefInd, role: S.role || 'pm', size: 20, weeks: 4};"
))


def main():
    src = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    for old, new in PATCHES:
        n = src.count(old)
        assert n == 1, (old[:70], 'count=' + str(n))
        src = src.replace(old, new)
    for needle in ['general:  {id:\'general\'', 'function isDeepCourse', "scene:'industry'", 'picked.scene !== \'industry\'', 'defaultIndustryForRole']:
        assert needle in src, needle
    if CHECK:
        print('CHECK OK', SRC, '->', DST, len(src))
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(src)
    p = os.path.join(ROOT, 'app.html')
    html = open(p, encoding='utf-8').read()
    oldref = './js/app.v193.js?v=262'
    assert html.count(oldref) == 2, html.count(oldref)
    open(p, 'w', encoding='utf-8').write(html.replace(oldref, './js/app.v194.js?v=266'))
    print('WROTE js/' + DST, len(src), '| app.html -> v266')


if __name__ == '__main__':
    main()
