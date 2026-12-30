/* AIDAX v253 (2026-12-15)：学员端体验/测评链路修复（基于 v188；v188 保留可回滚）
   - 题库懒加载在基础卷/自评入口兜底，0 题不再开考
   - 自适应首题异步重绘，修复同步重入导致「正在抽取本题…」常驻
   - fetchCloud 10s 超时；本地兜底题不再携带 _scores/_best
   - 从 quiz_results 回填最近测评，仪表盘/学习地图/学习计划识别已测
   - 登录后恢复上次场景（岗位/行业/课程），学习中心不再被拦
   - 常模失败/未授权时显示不可用而非永久加载
   - 学习计划周数对齐、工具名对齐；账号页手机号/邀请码打码；历史测评阶段标注
   - 未测时学习地图不再重复渲染专属路径
*/

// ==================== ERROR LOGGER ====================
window._aidaxErrors = [];
window.onerror = function(msg, url, line, col, err) {
  window._aidaxErrors.push({msg, url, line, col, stack: err&&err.stack, time: new Date().toISOString()});
  var app = document.getElementById('app');
  if (app) {
    app.innerHTML = '<div class="card" style="margin:40px;padding:30px;text-align:center"><h3 style="color:var(--red)">⚠️ 页面加载错误</h3><p style="color:var(--text2);margin:12px 0;font-size:14px">' + msg + '</p><p style="font-size:12px;color:var(--text2)">位置: 行' + line + ', 列' + col + '</p><p style="font-size:11px;color:var(--text2);margin-top:8px"><code>' + (err&&err.stack||'').replace(/</g,'&lt;').substring(0,500) + '</code></p><button class="btn btn-primary" onclick="location.reload()" style="margin-top:12px">刷新重试</button></div>';
  }
  return true;
};

// ==================== SESSION HYGIENE ====================
// ⚠️ 此处绝不跳转：登录路由由页面底部 init IIFE（S.view）统一负责。
// 历史 bug（v68~v70）：这里的 location.replace('index.html') 会把未登录用户
// 从 app.html 直接踢回首页，导致 app.html 自带登录页永远无法显示
// （症状：首页点「登录」→ 进入 app.html 的瞬间又被弹回首页）。
// v274：手机端（微信内置浏览器 / 省电回收）偶发 localStorage 被清 → 登录态用首方 Cookie 兜底。
// v275：登录态保持按行业通用规则延长 —— 短期凭证 12h 自动滑动续期，镜像 Cookie `aidax_m` 90 天（与服务端滑动窗口一致）。
// 规则：只在 localStorage 没有会话时才恢复（绝不覆盖本机更新过的登录态）；退出登录必须同时清 Cookie。
// v275：镜像 90 天；服务端续期窗口 90 天、首次登录起绝对上限 180 天。
window.__aidaxMirror = {
  get: function() {
    try {
      var m = document.cookie.match(/(?:^|;\s*)aidax_m=([^;]+)/);
      if (!m) return null;
      var o = JSON.parse(decodeURIComponent(m[1]));
      if (!o || !o.s || !o.t || (Date.now() - o.t > 90 * 86400 * 1000)) return null;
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
      document.cookie = 'aidax_m=' + v + '; path=/; max-age=' + (90 * 86400) + '; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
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

// ==================== DATA ====================

// ==================== 行业场景（v154 重构：9 个入口 → 7 行业 + 1 人群通道）====================
// 起因：原 9 个入口里有 3 个是「制造」（汽车 / 先进制造 / 消费电子）、3 个是「消费」（日化快消 /
// 零售电商 / 互联网电商），重复门让学员在「选行业」这一步就卡住；同时「医疗与生命科学」是
// B 端培训最大市场之一，原来完全没有入口。
//
// 本次只调「入口展示层」，不动题库与课程实体（后续按实际客户逐条补）：
//   · elec（消费电子）→ 并入 mfg，hidden；ELEC_PM_QUIZ 池与 elec_* 课程数据原样保留
//   · cpg（日化快消） → 并入 retail，hidden；CPG_PM_QUIZ 池与 cpg_* 课程数据原样保留
//   · mega（大型项目）→ 重构为「能源基建与公共」，砍掉「什么都往里装」的混类语义
//   · healthcare 新增（医疗与生命科学）——课程 / 题库尚未生产，入口标「筹备中」
//   · newbie 从行业网格移出 → 独立「新人通道」：它不是行业，也不该和 8 个岗位并列双选
//
// ⚠️ hidden 项仍需保留定义，因为：① 历史 leads / quiz_results / 会话里存着 elec / cpg / newbie，
// 读出来要能显示名字；② newbie 仍是合法 industry 值（新人通道 = newbie × graduate）；
// ③ getWeights() / quizBankFor() 的行业权重表与抽池映射仍以这些 key 为准。
const INDUSTRIES = {
  finance:  {id:'finance', name:'金融', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"/><line x1="6" y1="8" x2="10" y2="8"/><line x1="6" y1="12" x2="14" y2="12"/><line x1="18" y1="12" x2="18.01" y2="12"/><line x1="6" y1="16" x2="10" y2="16"/></svg>', desc:'银行 · 保险 · 证券', color:'blue'},
  auto:     {id:'auto', name:'智能汽车', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="18" r="2"/><path d="M2 12h3l3-9 4 18 3-9h3"/></svg>', desc:'整车 · 智驾 · 供应链', color:'cyan'},
  mfg:      {id:'mfg', name:'智能制造', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>', desc:'半导体 · 精密制造 · 消费电子', color:'amber'},
  internet: {id:'internet', name:'互联网', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>', desc:'电商 · 游戏 · 社交', color:'cyan'},
  retail:   {id:'retail', name:'零售与消费', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>', desc:'平台电商 · 品牌零售 · 快消日化', color:'orange'},
  mega:     {id:'mega', name:'能源基建与公共', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21h18"/><path d="M5 21V7l7-4 7 4v14"/><path d="M9 21v-4h6v4"/><path d="M9 10h.01"/><path d="M15 10h.01"/></svg>', desc:'电力能源 · 基建地产 · 政务公共', color:'amber'},
  healthcare:{id:'healthcare', name:'医疗与生命科学', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8z"/><path d="M8 12h2l1.5-3 2 6 1.5-3h2"/></svg>', desc:'医药 · 器械 · 医疗服务', color:'red', comingSoon:true},

  // ——— 以下 3 项 hidden：不渲染成行业卡片，只作为合法数据 key 保留（见上方说明）———
  elec:     {id:'elec', name:'消费电子', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="10" x2="16" y2="10"/><line x1="8" y1="14" x2="12" y2="14"/></svg>', desc:'手机 · 家电 · 可穿戴', color:'green', hidden:true, aliasOf:'mfg'},
  cpg:      {id:'cpg', name:'日化快消', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/></svg>', desc:'个护 · 食品 · 零售', color:'purple', hidden:true, aliasOf:'retail'},
  newbie:   {id:'newbie', name:'新人通道', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22V11"/><path d="M12 11C12 8 9 6 5 6c0 4 3 6 7 5"/><path d="M12 13c0-3 3-5 7-5 0 4-3 6-7 5"/></svg>', desc:'应届生 · 转行新人 · 未定岗', color:'green', hidden:true, channel:true},
  // v199：FDE 通道 —— 与新人通道同构（hidden 不进行业网格、channel 表示它是「不选行业的一条路」）。
  // 它天然没有行业属性：FDE 面对的是客户现场，不是某个行业的标准流程。
  fde:      {id:'fde', name:'FDE 通道', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="18" rx="2"/><polyline points="6 9 9 12 6 15"/><line x1="12.5" y1="15" x2="17.5" y2="15"/></svg>', desc:'前线部署工程师 · 交付与实施', color:'blue', hidden:true, channel:true},
  // v266：通用岗位的中性行业值 —— 不是真实行业，只为「无行业分叉」的岗位留下干净口径，
  // 不进行业网格/销售方案下拉；历史 mfg 默认值仍按原样读取，不做迁移。
  general:  {id:'general', name:'不限行业', desc:'通用岗位 / 不按行业分叉', color:'gray', hidden:true}
};

// 行业卡片只渲染「非 hidden」的 7 个；顺序即数组顺序（金融 → 汽车 → 制造 → 互联网 → 零售 → 能源 → 医疗）
const IND_VISIBLE = Object.keys(INDUSTRIES).filter(function(k){ return !INDUSTRIES[k].hidden; });

// 行业历史 id 兼容：elec → mfg、cpg → retail（与 v154 岗位合并的 ROLE_ALIAS 同一套思路）。
// 只在「读」路径做归一，写入侧不产生旧 id；hidden 项的存在只为让历史数据还能读出名字。
const INDUSTRY_ALIAS = { elec: 'mfg', cpg: 'retail' };
const INDUSTRY_LEGACY_LABEL = {
  elec: '智能制造（原消费电子）',
  cpg:  '零售与消费（原日化快消）'
};
function resolveIndustry(id) {
  if (!id) return id;
  var k = INDUSTRY_ALIAS[id] || id;
  return INDUSTRIES[k] ? k : id;
}
function industryLabel(id) {
  if (!id) return '';
  if (INDUSTRY_LEGACY_LABEL[id]) return INDUSTRY_LEGACY_LABEL[id];
  var i = INDUSTRIES[id];
  return i ? i.name : String(id);
}

const ROLES = {
  dev: {
    id:'dev', name:'研发', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>', color:'blue', desc:'AI编程助手、代码审查、自动化测试',
    skills:['AI编程助手','代码审查与优化','自动化测试','提示词工程','技术文档生成','AI安全与合规'],
    dimKeys:['dev','dev','tools','prompt','content','security']
  },
  pm: {
    id:'pm', name:'产品', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5"/><path d="M2 12l10 5 10-5"/></svg>', color:'purple', desc:'需求分析、用户研究、数据分析',
    skills:['AI需求分析','用户研究','数据分析与决策','原型设计辅助','竞品分析','产品策略评估'],
    dimKeys:['prompt','data','data','content','strategy','strategy']
  },
  // v154 岗位合并：运营 + 销售 → 市场营销。
  // 两岗 8 维指纹高度重合（都是 内容 + 数据 打底），课程 10 门里 4 门主题重叠，
  // 合并后保留「内容运营 / 增长投放 / 销售转化」三条技能方向，对外 1 个岗位、对内 3 条线。
  // 题库不改数据：mkt 由 quizBankSources() 同时抽 OPS_QUIZ_V2 + SALES_QUIZ_V2 两池。
  mkt: {
    id:'mkt', name:'市场营销', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>', color:'amber', desc:'内容与增长、数据运营、客户转化',
    skills:['AI内容与增长','数据运营分析','客户画像与转化','销售话术与跟进','活动与投放','自动化工作流'],
    dimKeys:['content','data','data','content','strategy','workflow']
  },
  hr: {
    id:'hr', name:'人资与组织', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>', color:'red', desc:'招聘筛选、人才分析、组织效能',
    skills:['简历智能筛选','岗位JD撰写','人才数据分析','员工培训设计','绩效评估辅助','组织效能分析'],
    dimKeys:['tools','content','data','content','data','strategy']
  },
  // v154 岗位合并：财务 + 采购 → 财务与采购。
  // 两者同属「钱与物的量化管理」，共享 数据口径 + 合规 + 流程 三层，
  // 课程里「成本 / 比价 / 供应商评估」与「预算 / 核算」本就互相引用。
  // 题库同样不动数据：fc 同时抽 FIN_QUIZ_V2 + PO_QUIZ_V2 两池。
  // 注意：法务不并入此处 —— 法务重 security（其池内合规安全题占比 23%，为全部岗位池最高），
  // 并入会被 avg 掉，且法务课的「不替法务定性、不引法条编号」红线在泛职能课里最容易写丢。
  fc: {
    id:'fc', name:'财务与采购', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="5" width="20" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18M7 14.5l2.5 2.5L14 13"/></svg>', color:'purple', desc:'预算预测、成本与比价、供应商管理',
    skills:['AI预算与预测','核算与报税自动化','成本与比价分析','供应商评估与寻源','采购与税务合规','经营分析'],
    dimKeys:['data','tools','data','workflow','security','strategy']
  },
  legal: {
    id:'legal', name:'法务与合规', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2L3 6v6c0 5 3.8 8.6 9 10 5.2-1.4 9-5 9-10V6l-9-4z"/><path d="M9 12l2 2 4-4"/></svg>', color:'red', desc:'合同审查、合规管理、风险防控',
    skills:['AI合同审查','AI法律检索研究','AI合规管理','AI风险数据分析','AI知识产权管理','AI争议处理'],
    dimKeys:['content','prompt','security','data','content','strategy']
  },
  graduate: {
    id:'graduate', name:'应届生', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M22 10v6"/><path d="M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c0 1 2.5 2 6 2s6-1 6-2v-5"/></svg>', color:'green', desc:'AI 基础应用 · 职场新人赋能',
    skills:['AI基础与工具入门','AI信息收集','AI工作PPT','AI数据处理','AI会议纪要','AI文生图','AI生视频','AI综合提效'],
    dimKeys:['prompt','prompt','data','content','data','workflow','content','strategy']  // v259：与 8 模块主维对齐（原 data/content 重复、缺 workflow/strategy）
  },
  // v199：FDE（Forward Deployed Engineer，前线部署工程师）—— 第 7 个岗位，但只在「FDE 通道」里出现，
  // 不进岗位网格（见 renderRoleSelection 的 skip 判断）。它不是职能条线，是「负责让 AI 在客户现场跑起来」的人。
  // skills 顺序 = 课程 M0–M7 顺序，dimKeys 取每模块的主维（8 维各出现一次，避免权重被单维吃掉）。
  fde: {
    id:'fde', name:'FDE 前线部署工程师', icon:'<svg viewBox="0 0 24 24" fill="none" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 16.5c-1.5 1.26-2 5-2 5s3.74-.5 5-2c.71-.84.7-2.13-.09-2.91a2.18 2.18 0 0 0-2.91-.09z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.95A12.88 12.88 0 0 1 22 2c0 2.72-.78 7.5-6 11a22.35 22.35 0 0 1-4 2z"/><path d="M9 12H4s.55-3.03 2-4c1.62-1.08 5 0 5 0"/><path d="M12 15v5s3.03-.55 4-2c1.08-1.62 0-5 0-5"/></svg>', color:'blue', desc:'现场交付、方案搭建、客户场景落地',
    skills:['AI 落地边界与角色定位','WorkBuddy 与 AI 产品矩阵','AI 工程基本功（Prompt / Harness / MCP）','进场访谈与场景立项','方案搭建与 RAG 边界','PEV 交付与验收','经验沉淀与资产复用','安全治理与权限审计'],
    dimKeys:['strategy','tools','prompt','workflow','dev','data','content','security']
  }
};

// ==================== v154 岗位合并：历史 id 兼容层 ====================
// 8 岗位 → 6 岗位（运营+销售→市场营销，财务+采购→财务与采购）。
// 旧会话、历史 leads / quiz_results / 访问日志里仍存着 ops / sales / fin / po 四个 id，
// 所有「读历史」的路径都要能落到新岗位，否则会出现「名字显示 ops」「课程列表为空」。
// 写入侧不产生旧 id；这里只做单向归一，不做反向映射（避免新旧混用）。
const ROLE_ALIAS = { ops: 'mkt', sales: 'mkt', fin: 'fc', po: 'fc' };

// 把任意来源的 role id 归一成当前有效 id（未登记的一律返回原值，交由调用方兜底）
function resolveRole(id) {
  if (!id) return id;
  var r = ROLE_ALIAS[id] || id;
  return ROLES[r] ? r : id;
}

// 显示用名称：历史数据里存的是旧 id，展示时按新岗位名 + 原细分职能标注，
// 例如 ops → 「市场营销（原运营）」，让老客户的报告不至于看起来像换了岗位。
const ROLE_LEGACY_LABEL = { ops: '市场营销（原运营）', sales: '市场营销（原销售）', fin: '财务与采购（原财务）', po: '财务与采购（原采购）' };
function roleLabel(id) {
  if (!id) return '';
  if (ROLE_LEGACY_LABEL[id]) return ROLE_LEGACY_LABEL[id];
  var r = ROLES[id];
  return r ? r.name : String(id);
}

// ==================== v140 场景-岗位配对锁 ====================
// 「新人通道」只配套「应届生」岗位（反之亦然）：课程实体（course_newbie_deep.html）、
// 题库（NEWBIE_QUIZ）、目标画像全部只按这一对建。
// v155：两个入口已归并成一条 —— 行业网格里没有 newbie 卡、岗位网格里没有 graduate 卡，
// 唯一入口是「新人通道」通栏；PICK_LOCK 只作为 selectRole / selectIndustry / startQuiz
// 的兜底约束（防历史残留组合或直接调 S 的路径带进错位组合），不再驱动任何灰化。
const PICK_LOCK = {
  industry2role: { newbie: 'graduate', fde: 'fde' },   // 选了该行业 → 岗位只能是它
  role2industry: { graduate: 'newbie', fde: 'fde' }    // 选了该岗位 → 行业只能是它
};
// 把旧版本可能残留的非法组合收敛到唯一合法组合
function normalizeScenePair() {
  // v154：先把历史残留的旧行业 id 归一（elec → mfg、cpg → retail）。这一步不算配对冲突，
  // 所以不返回 true，避免 startQuiz 弹出「配对已校正」的误导提示。
  if (S.industry && INDUSTRY_ALIAS[S.industry]) S.industry = INDUSTRY_ALIAS[S.industry];
  // v199：由「写死 newbie × graduate」改成按 PICK_LOCK 泛化 —— 两条通道共用一套收敛逻辑，
  // 以后再加通道路径不用再改这里（原行为逐字等价：graduate ↔ newbie）。
  if (S.role && PICK_LOCK.role2industry[S.role] && S.industry !== PICK_LOCK.role2industry[S.role]) { S.industry = PICK_LOCK.role2industry[S.role]; return true; }
  if (S.industry && PICK_LOCK.industry2role[S.industry] && S.role && S.role !== PICK_LOCK.industry2role[S.industry]) { S.role = PICK_LOCK.industry2role[S.industry]; return true; }
  return false;
}

// ==================== AI CAPABILITY MODEL ====================
// 8 universal AI capability dimensions
const AI_DIMS = {
  prompt:   {id:'prompt',   name:'提示词工程',     icon:'💬', short:'Prompt',   shortCn:'提示词',  desc:'设计有效AI提示词的结构化能力'},
  tools:    {id:'tools',    name:'AI工具实战',     icon:'🛠️', short:'Tools',    shortCn:'工具',    desc:'熟练运用各类AI工具解决实际工作问题'},
  data:     {id:'data',     name:'AI数据分析与决策', icon:'📊', short:'Data',    shortCn:'数据',    desc:'用AI处理业务数据、生成洞察、辅助决策'},
  content:  {id:'content',  name:'AI内容创作',     icon:'✍️', short:'Content',  shortCn:'内容',    desc:'用AI创作文案、报告、方案等各类专业内容'},
  dev:      {id:'dev',      name:'AI辅助开发',     icon:'💻', short:'Dev',      shortCn:'开发',    desc:'用AI辅助编程、测试、技术方案设计'},
  workflow: {id:'workflow', name:'AI协同工作流',   icon:'⚡', short:'Workflow', shortCn:'工作流',  desc:'将AI嵌入日常工作流程，实现效率跃升'},
  security: {id:'security', name:'AI安全与合规',   icon:'🔒', short:'Security', shortCn:'安全',    desc:'AI使用中的安全风险识别与合规管理'},
  strategy: {id:'strategy', name:'AI战略思维',     icon:'🎯', short:'Strategy', shortCn:'战略',    desc:'从战略层面理解和规划AI在企业中的应用'}
};

// Level descriptions (0-4 scale)
const AI_LEVELS = [
  {lvl:0, label:'未接触',   desc:'不了解或不使用该AI能力'},
  {lvl:1, label:'入门',     desc:'初步了解，能在简单场景下使用'},
  {lvl:2, label:'应用',     desc:'能独立应用，有一定方法论'},
  {lvl:3, label:'精通',     desc:'能体系化应用，可指导他人'},
  {lvl:4, label:'专家',     desc:'能创新性应用，可制定组织级策略'}
];

// Base role weights: what AI capabilities each role naturally needs (sum=100)
const BASE_ROLE_WEIGHTS = {
  dev:   {prompt:18, tools:12, data:12, content: 5, dev:28, workflow:10, security:10, strategy: 5},
  pm:    {prompt:18, tools:12, data:20, content:12, dev: 5, workflow:13, security:10, strategy:10},
  // v154 合并岗：mkt = ops/sales 两岗权重取均值再归一到 100；
  // fc = fin/po 取均值。合并后 8 维分布仍保留原两岗的共同重心
  // （mkt 偏 content+data，fc 偏 data+security），不是简单拉平。
  mkt:   {prompt:17, tools:17, data:18, content:16, dev: 0, workflow:17, security: 7, strategy: 8},
  fc:    {prompt:15, tools:16, data:20, content:10, dev: 0, workflow:15, security:14, strategy:10},
  hr:    {prompt:15, tools:15, data:18, content:14, dev: 0, workflow:16, security:10, strategy:12},
  legal: {prompt:15, tools:12, data:10, content:15, dev: 0, workflow:12, security:23, strategy:13},
  // v259：新人通道不测 dev（64 单元里没有 dev 课，测出短板也无处可补）——权重置 0，4 点分给 prompt/content/workflow
  graduate: {prompt:21, tools:19, data:16, content:19, dev: 0, workflow:15, security: 6, strategy: 4},
  // v199 FDE：全栈型岗位，8 维接近均衡，权重直接取自《AIDAX-FDE课程大纲-v1》：
  // prompt14 / tools14 / workflow15 / security14 / strategy12 / content12 / data10 / dev9（合 100）
  fde:      {prompt:14, tools:14, data:10, content:12, dev: 9, workflow:15, security:14, strategy:12},
  // ↓ 旧岗位权重仅保留给「历史记录回看」；新会话不会命中，getWeights 会先做 resolveRole 归一
  ops:   {prompt:20, tools:15, data:18, content:18, dev: 0, workflow:17, security: 7, strategy: 5},
  sales: {prompt:15, tools:18, data:18, content:15, dev: 0, workflow:17, security: 7, strategy:10},
  fin:   {prompt:15, tools:15, data:22, content:10, dev: 0, workflow:13, security:15, strategy:10},
  po:    {prompt:15, tools:17, data:18, content:10, dev: 0, workflow:18, security:12, strategy:10}
};

// Industry modifiers: amplify certain dimensions per industry
const INDUSTRY_MODIFIERS = {
  finance: {prompt:1.0, tools:0.9, data:1.3, content:0.8, dev:1.0, workflow:0.9, security:1.4, strategy:1.1},
  auto:    {prompt:1.0, tools:1.0, data:1.1, content:0.9, dev:1.4, workflow:1.1, security:1.2, strategy:1.0},
  mfg:     {prompt:0.9, tools:1.0, data:1.1, content:0.8, dev:1.3, workflow:1.2, security:1.1, strategy:0.9},
  elec:    {prompt:1.0, tools:1.1, data:1.0, content:1.0, dev:1.2, workflow:1.0, security:0.9, strategy:1.0},
  cpg:     {prompt:1.0, tools:1.0, data:1.2, content:1.3, dev:0.7, workflow:1.0, security:0.8, strategy:1.0},
  internet: {prompt:1.1, tools:1.1, data:1.3, content:1.3, dev:1.2, workflow:1.1, security:1.1, strategy:1.0},
  mega:    {prompt:1.0, tools:1.0, data:1.2, content:0.8, dev:0.9, workflow:1.2, security:1.3, strategy:1.4},
  newbie:  {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0},
  // v199 FDE：显式写全 1.0 —— 它不是行业，不该带任何行业加成，
  // 写成显式项而不是靠「未登记则 1.0」的兜底，是为了让「不含行业属性」这件事在代码里看得见。
  fde:     {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0},
  // v266：非产品岗位统一用 general，不带任何行业加权（全 1.0，与 fde 同写法让中性口径可见）
  general: {prompt:1.0, tools:1.0, data:1.0, content:1.0, dev:1.0, workflow:1.0, security:1.0, strategy:1.0}
};

function getWeights(industryId, roleId) {
  // v154：先归一旧岗位 id；再兜底未登记 id（此前 BASE_ROLE_WEIGHTS 缺项会让
  // Object.entries(undefined) 直接抛异常，把整个测评打挂）。
  roleId = resolveRole(roleId);
  const base = BASE_ROLE_WEIGHTS[roleId] || BASE_ROLE_WEIGHTS.dev;
  const mod = INDUSTRY_MODIFIERS[industryId] || {};
  let dims = {};
  let total = 0;
  for (const [dimKey, baseW] of Object.entries(base)) {
    const m = (mod[dimKey] !== undefined) ? mod[dimKey] : 1.0;
    const w = Math.round(baseW * m);
    dims[dimKey] = w;
    total += w;
  }
  // normalize to 100
  for (const k of Object.keys(dims)) {
    dims[k] = Math.round(dims[k] / total * 100);
  }
  // ensure sum=100
  let sum = Object.values(dims).reduce((a,b)=>a+b,0);
  if (sum !== 100) { const keys=Object.keys(dims); dims[keys[0]]+=100-sum; }
  return dims;
}

// P4: 行业×岗位「目标能力画像」——金融×PM 等专属达标基准（0-4 量表，对标行业对该岗位 AI 的能力要求）
// 含义：行业对该岗位 AI 能力的「期望达标线」。学前测实测低于该线，即「未达行业要求、需重点补齐」。
const TARGET_PROFILES = {
  finance_pm: {
    prompt:   {target:3, why:'金融 PM 每天用 AI 写 PRD/需求/监管沟通，需体系化提示词'},
    tools:    {target:2, why:'需了解 fintech AI 工具生态、能选型，但不必深度工程化'},
    data:     {target:3, why:'金融数据是核心，需能独立用 AI 做风控/量化/经营分析并复核结论'},
    content:  {target:3, why:'监管报送、产品方案、对外材料均由 AI 辅助起草'},
    dev:      {target:2, why:'能与工程师对齐 AI 能力边界、读懂技术方案，不深度编码'},
    workflow: {target:3, why:'需把 AI 嵌入信贷/财富/保险的产品与运营工作流'},
    security: {target:3, why:'金融合规红线，AI 使用必须合规可控、不可逾越'},
    strategy: {target:3, why:'能规划金融产品 AI 路线图、评估投入产出'}
  },
  retail_pm: {
    prompt:   {target:3, why:'零售 PM 用 AI 写洞察/PRD/竞品分析，需体系化提示词'},
    tools:    {target:3, why:'需熟练 AI 工具生态（评论分析/看板/NL2SQL），能选型并落地'},
    data:     {target:3, why:'零售数据是核心，需能独立用 AI 做 GMV 拆解/漏斗/复购归因并复核结论'},
    content:  {target:3, why:'营销文案、PRD、活动方案均由 AI 辅助起草'},
    dev:      {target:2, why:'能与工程师对齐 AI 能力边界、读懂技术方案，不深度编码'},
    workflow: {target:3, why:'需把 AI 嵌入选品/营销/履约/用户运营工作流'},
    security: {target:3, why:'个保法红线，用户数据不出域、AI 使用必须合规可控'},
    strategy: {target:3, why:'能规划零售产品 AI 路线图、评估投入产出'}
  },
  auto_pm: {
    prompt:   {target:3, why:'汽车 PM 写需求/标定文档/供应商沟通高频用 AI，需体系化提示词'},
    tools:    {target:3, why:'需熟悉智驾与座舱 AI 工具链、能评估选型，但不深度做算法'},
    data:     {target:3, why:'车端与用户数据是核心，需能独立用 AI 做路测分析/故障归因/用户行为分析'},
    content:  {target:3, why:'产品方案、标定报告、对外材料均由 AI 辅助起草'},
    dev:      {target:3, why:'需读懂算法与嵌入式方案、能对齐 AI 能力边界与算力约束'},
    workflow: {target:3, why:'需把 AI 嵌入需求—标定—路测—OTA 的产品工作流'},
    security: {target:3, why:'车规与数据合规红线（功能安全、数据出境），AI 使用必须可控'},
    strategy: {target:3, why:'能规划车型 AI 功能路线图、评估投入产出与量产节奏'}
  },
  newbie_graduate: {
    prompt:   {target:3, why:'新人必须先用 AI 学会「问对问题」，提示词是基础生产力'},
    tools:    {target:3, why:'需熟练 3–5 个主流 AI 工具（对话/文生图/生视频/表格）'},
    data:     {target:2, why:'能用 AI 整理/清洗/可视化基础业务数据即可'},
    content:  {target:3, why:'PPT、纪要、文案是新人高频产出，AI 需达应用级'},
    dev:      {target:1, why:'不要求编码，但要知道 AI 能辅助哪些技术活'},
    workflow: {target:2, why:'能把 AI 嵌入日常信息收集/写作/汇报流程'},
    security: {target:2, why:'必须建立「不把公司数据乱喂 AI」的底线意识'},
    strategy: {target:1, why:'初步理解 AI 能/不能做什么，建立正确预期'}
  },
  // v199 FDE：达标线按课程 8 维权重收口 —— 权重最高的四维（workflow/prompt/tools/security，
  // 都在 14 以上）要求 3 = 能体系化应用；权重最低两维（data 10 / dev 9）要求 2 = 能独立应用即可。
  // 刻意不全部写 3：全写 3 会让每个 FDE 学员的 8 维全亮「未达标」，弱维清单失去指导意义。
  fde_fde: {
    prompt:   {target:3, why:'要把客户原话写成模型能执行的规格，提示词是 FDE 的日常工具而非选修'},
    tools:    {target:3, why:'需熟练 WorkBuddy 产品矩阵、Skill 与连接器，能按场景选型而不是报菜单'},
    data:     {target:2, why:'能建评测集、做切片与引用溯源，用样本证明方案有效即可'},
    content:  {target:3, why:'方案书 / 验收报告 / SOP 全靠写，文档质量即交付质量'},
    dev:      {target:2, why:'要搭最小可用智能体、接 MCP 与接口，读懂技术边界即可，不要求写生产代码'},
    workflow: {target:3, why:'进场访谈→方案→交付→沉淀的闭环必须自己跑通，这是 FDE 的主业'},
    security: {target:3, why:'数据分级、权限模型、日志审计是交付红线，出一次事项目就停'},
    strategy: {target:3, why:'要判断先做哪个场景、能不能复制，把单点做成组织资产'}
  },
  elec_pm: {
    prompt:   {target:3, why:'消费电子 PM 用 AI 写产品定义/竞品拆解/OTA 说明高频，需体系化提示词'},
    tools:    {target:3, why:'需熟练 AI 工具生态（设计/数据/评论挖掘/BI），能选型并落地'},
    data:     {target:3, why:'首销/动销/退货/客单价是核心，需能独立用 AI 做漏斗拆解与归因并复核结论'},
    content:  {target:3, why:'商详/种草/开箱/短视频脚本均由 AI 辅助起草，且要过合规与认证审核'},
    dev:      {target:2, why:'能与研发对齐端侧 AI/OTA/接口边界，读懂技术方案，不深度编码'},
    workflow: {target:3, why:'需把 AI 嵌入选品—备料—上架—推广—客服的新品上市工作流'},
    security: {target:3, why:'摄像头/麦克风/数据出境/认证宣称红线，AI 使用必须合规可控'},
    strategy: {target:3, why:'能规划消费电子 AI 功能路线图、评估自研采购与生态取舍'}
  }
};
function getTargetProfile(industryId, roleId) {
  const key = (industryId && roleId) ? industryId + '_' + roleId : (roleId || '');
  return TARGET_PROFILES[key] || null; // null = 走原 2.8 通用阈值，避免其他岗位行为回归
}

// Adaptive assessment questions per role
// Each role has 8 dimensions × 3 levels × 1 question = 24 questions
// Question format: {q, opts:[5], dim:key, level:0|1|2, industryScenario:true, ...}


function getIndustryContext(roleId, industryId) {
  // Provide role+industry context prefix for quiz scenarios
  const ctx = {
    fde: {
      fde: '你是一名前线部署工程师（FDE），正在客户现场推进 AI 落地项目。'
    },
    dev: {
      mfg: '🏭 你是一家智能制造工厂的研发工程师。',
      finance: '🏦 你是一家金融科技公司的后端开发工程师。',
      auto: '🚗 你是一家智能汽车公司的研发工程师。',
      cpg: '🧴 你是一家日化快消公司的数字化研发工程师。',
      internet: '🌐 你是一家互联网公司（电商/游戏/社交）的研发工程师。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的数字化研发工程师。'
    },
    ops: {
      mfg: '🏭 你是一家智能制造企业的运营负责人。',
      finance: '🏦 你是一家金融科技公司的运营经理。',
      auto: '🚗 你是一家新能源汽车品牌的运营经理。',
      cpg: '🧴 你是一家日化快消品牌的市场运营负责人。',
      internet: '🌐 你是一家互联网平台（电商/游戏/社交）的运营负责人。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的运营负责人。'
    },
    sales: {
      mfg: '🏭 你是一家工业软件公司的B2B大客户销售。',
      finance: '🏦 你是一家金融SaaS公司的解决方案销售。',
      auto: '🚗 你是一家汽车零部件供应商的销售经理。',
      cpg: '🧴 你是一家快消品牌的渠道销售负责人。',
      internet: '🌐 你是一家互联网平台商业化（广告/电商/增值）的销售负责人。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的大客户销售。'
    },
    hr: {
      mfg: '🏭 你是一家大型制造集团的人力资源经理。',
      finance: '🏦 你是一家金融控股集团的人力资源总监。',
      auto: '🚗 你是一家汽车集团的人力资源BP。',
      cpg: '🧴 你是一家快消集团的人力资源培训负责人。',
      internet: '🌐 你是一家互联网大厂的HRBP（支持研发/运营/产品团队）。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的人力资源负责人。'
    },
    fin: {
      mfg: '🏭 你是一家大型制造集团的总部财务经理。',
      finance: '🏦 你是一家金融机构（银行/证券/保险）的财务负责人。',
      auto: '🚗 你是一家汽车集团的财务经理。',
      cpg: '🧴 你是一家日化快消集团的财务负责人。',
      internet: '🌐 你是一家互联网公司（电商/游戏/社交）的财务负责人。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的财务负责人。'
    },
    po: {
      mfg: '🏭 你是一家智能制造企业的采购经理（原料/设备/MRO）。',
      finance: '🏦 你是一家金融机构的采购负责人（行政/IT/市场采购）。',
      auto: '🚗 你是一家汽车集团的采购工程师（零部件/供应链）。',
      cpg: '🧴 你是一家快消集团的采购负责人（包材/原料/营销采购）。',
      internet: '🌐 你是一家互联网公司的采购经理（IDC/云服务/设备/市场采购）。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的采购负责人。'
    },
    legal: {
      mfg: '🏭 你是一家大型制造集团的法务经理。',
      finance: '🏦 你是一家金融控股集团的法务合规负责人。',
      auto: '🚗 你是一家汽车集团的法务顾问。',
      cpg: '🧴 你是一家快消集团的法务负责人（合同/知产/广告合规）。',
      internet: '🌐 你是一家互联网大厂的法务BP（支持产品/数据/商业化团队）。',
      mega: '🏗️ 你是一家大型项目集团（能源/地产/政务）的法务合规负责人。'
    }
  };
  return (ctx[roleId] && ctx[roleId][industryId]) || '';
}

// 本地兜底答案密钥解码（与 scripts/obfuscate_bank.cjs / gen_quiz_data.cjs 共用 KEY）
// 题库内 scores→sc(XOR+base64)、best→b(+1)，运行时还原；源码不再暴露明文答案。
var AIDAX_OBF_KEY = [7, 19, 3, 23, 11];
function aidaxDeobfScores(b64) {
  try {
    var bin = atob(b64), s = '';
    for (var i = 0; i < bin.length; i++) s += String.fromCharCode(bin.charCodeAt(i) ^ AIDAX_OBF_KEY[i % AIDAX_OBF_KEY.length]);
    return JSON.parse(s);
  } catch (e) { return []; }
}
function aidaxDeobfBest(n) { return (typeof n === 'number') ? n - 1 : n; }
function aidaxDecodeQuestion(q) {
  if (!q) return q;
  if (typeof q.sc === 'string') {
    var c = Object.assign({}, q);
    c.scores = aidaxDeobfScores(q.sc);
    c.best = aidaxDeobfBest(q.b);
    return c;
  }
  return q; // 已是明文（理论上不会发生）
}

// v126：题库对象查表（延迟求值，规避常量声明顺序 / TDZ 问题）。
// 单一真源 = quizBankFor()（role+industry → 题库名），此处只负责「题库名 → 对象」。
function quizBankObjOf(name) {
  var Q = window.__AIDAX_QUIZ;
  return (Q && Q[name]) ? Q[name] : null;
}
// ===== v240：题库外置后的本地别名 + 异步加载器 =====
var ADAPTIVE_QUIZ, AI_BASE_QUIZ, SELF_ASSESS_QUIZ, FINAL_QUIZZES, ASSESSMENTS;
var MFG_PM_QUIZ; // getQuizQuestions 兜底引用
var _quizBanksReady = false;
function _bindQuizBanks() {
  var Q = window.__AIDAX_QUIZ;
  if (!Q) return false;
  ADAPTIVE_QUIZ = Q.ADAPTIVE_QUIZ; ASSESSMENTS = Q.ADAPTIVE_QUIZ;
  AI_BASE_QUIZ = Q.AI_BASE_QUIZ; SELF_ASSESS_QUIZ = Q.SELF_ASSESS_QUIZ;
  FINAL_QUIZZES = Q.FINAL_QUIZZES; MFG_PM_QUIZ = Q.MFG_PM_QUIZ;
  _quizBanksReady = true;
  return true;
}
function loadQuizBanks(cb) {
  cb = cb || function () {};
  if (_quizBanksReady || _bindQuizBanks()) { cb(true); return; }
  var url = (window.QUIZ_BANKS_URL || './js/quiz-banks.v1.js');
  var attempt = 0;
  function go() {
    attempt++;
    var s = document.createElement('script');
    s.src = url + (url.indexOf('?') >= 0 ? '&' : '?') + 'r=' + attempt;
    s.onload = function () {
      if (_bindQuizBanks()) cb(true);
      else { if (attempt < 3) go(); else { if (typeof showToast === 'function') showToast('题库加载失败，请刷新重试'); cb(false); } }
    };
    s.onerror = function () {
      if (attempt < 3) go();
      else { if (typeof showToast === 'function') showToast('题库加载失败，请检查网络'); cb(false); }
    };
    document.head.appendChild(s);
  }
  go();
}


// v126：全池视图 {dim: {0:[题],1:[题],2:[题]}}（已解码）。
// 用途：同维 3 题信度改造，需要「同维同级」下的另一道题做稳定性验证。
// 注意：getQuizQuestions 仍返回「每级一道」的旧结构，其它调用方零影响。
function getQuizPools(roleId, industryId) {
  var obj = quizObjMerged(quizBankSources(roleId, industryId));
  var pools = {};
  var dims = ['prompt','tools','data','content','dev','workflow','security','strategy'];
  dims.forEach(function (d) { pools[d] = { 0: [], 1: [], 2: [] }; });
  if (!obj) return pools;
  dims.forEach(function (d) {
    var arr = obj[d];
    if (!arr || !arr.length) return;
    arr.forEach(function (q) {
      if (!q) return;
      var lv = q.level || 0;
      if (lv < 0 || lv > 2) return;
      pools[d][lv].push(aidaxDecodeQuestion(q));
    });
  });
  return pools;
}

function getQuizQuestions(roleId, industryId) {
  // 题库映射统一走 quizBankSources → quizObjMerged（v154：合并岗位抽多池）
  var _srcs = quizBankSources(roleId, industryId);
  var _bankName = _srcs[0];
  var quizObj = quizObjMerged(_srcs);
  // v130 兜底：登记表漏项时不再静默返回空题目（此前 elec 抽不到题的根因）
  if (!quizObj) {
    if (typeof console !== 'undefined' && console.warn) console.warn('[quiz] 题库未登记，回退制造库:', _bankName);
    if (typeof S !== 'undefined') S._quizBankFallback = _bankName;
    quizObj = (typeof MFG_PM_QUIZ !== 'undefined') ? MFG_PM_QUIZ : null;
  }
  
  // Flatten dim-based quiz to byDim format, picking ONE random question per level
  var byDim = {};
  var dims = ['prompt','tools','data','content','dev','workflow','security','strategy'];
  dims.forEach(function(d) {
    byDim[d] = {0:null, 1:null, 2:null};
  });
  
  if (quizObj) {
    dims.forEach(function(d) {
      var arr = quizObj[d];
      if (arr && arr.length) {
        // Group by level first, then pick ONE random question per level
        var byLevel = {};
        arr.forEach(function(q) {
          var lv = q.level || 0;
          if (!byLevel[lv]) byLevel[lv] = [];
          byLevel[lv].push(q);
        });
        for (var lv = 0; lv <= 2; lv++) {
          if (byLevel[lv] && byLevel[lv].length > 0) {
            var pool = byLevel[lv];
            byDim[d][lv] = aidaxDecodeQuestion(pool[Math.floor(Math.random() * pool.length)]);
          }
        }
      }
    });
  }
  
  return byDim;
}

// ============================================================
// A2+B 云端抽题 / 评分层（服务端化 · 防抄）
// 主路径：draw-question（不返回 scores/best）/ score-answer（服务端算分）。
// 兜底：云端异常时回退到内嵌题库（getQuizQuestions）本地算分，保证网站永不崩。
// 简单请求：Content-Type:text/plain + token 入 body，规避 CORS 预检（与 verify_draw_fn 验证一致）。
// ============================================================
var CLOUD_QUIZ = (window.AIDAX_CLOUD_QUIZ !== false); // 默认走云端；?cloudquiz=0 或 window.AIDAX_CLOUD_QUIZ=false 可关

function quizFnBase() {
  var cfg = cloudConfig();
  if (!cfg || !cfg.supabaseUrl) return '';
  return cfg.supabaseUrl.replace(/\/$/, '').replace('.supabase.co', '.functions.supabase.co');
}

// 确保持有有效 mint_token 租户 JWT（复用已有 S.mintCloudToken）
function getQuizToken(cb) {
  cb = cb || function () {};
  // v268：JWT 有效期已调为 12h（与前端会话一致），缓存复用阈值 50min → 11h
  if (S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 11 * 3600 * 1000)) { cb(S._cloudJwt); return; }
  try {
    var s = (typeof getSessionSafe === 'function') ? getSessionSafe() : null;
    // v134：只有游客能在无密码下续签。管理员/企业/注册用户拿空密码去 mint 一定失败，
    // 失败回调会顺带清令牌（旧逻辑），等于把后台权限洗掉 → 这里直接用现有令牌，过期请重新登录。
    if (s && (s.loginType === 'admin' || s.loginType === 'ent' || s.loginType === 'user')) {
      // v274：到期前先滑动续期，拿不到新凭证再用旧令牌
      if (typeof tokenNeedsRenew === 'function' && tokenNeedsRenew()) S.ensureFreshToken(function(){ cb(S._cloudJwt || ''); });
      else cb(S._cloudJwt || '');
      return;
    }
    S.mintCloudToken({ type: (s && s.loginType) || 'guest', company: s ? s.company : '', phone: s ? s.phone : '', loginId: s ? s.loginId : '', companyId: (s ? s.companyId : '') || '', password: '' }, function () { cb(S._cloudJwt || ''); });
  } catch (e) { cb(''); }
}

function fetchCloud(fn, bodyObj, cb) {
  cb = cb || function () {};
  var url = quizFnBase() + '/' + fn;
  if (!url) { cb(0, null); return; }
  var payload = Object.assign({ token: S._cloudJwt || '' }, bodyObj);
  var ctl = (typeof AbortController === 'function') ? new AbortController() : null;
  var tm = ctl ? setTimeout(function () { try { ctl.abort(); } catch (e) {} }, 10000) : null;
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(payload), signal: ctl ? ctl.signal : undefined })
    .then(function (r) { return r.json().then(function (j) { if (tm) clearTimeout(tm); return { status: r.status, json: j }; }); })
    .then(function (res) { cb(res.status, res.json); })
    .catch(function () { if (tm) clearTimeout(tm); cb(0, null); }); // 网络错误/超时 → 走兜底
}

// P2-2：拉取全平台常模（Postgres RPC quiz_norms，SECURITY DEFINER 读 quiz_results 聚合；仅 authenticated 可调用）
function fetchNorms(cb) {
  cb = cb || function () {};
  try {
    var cfg = cloudConfig();
    if (!cfg || !cfg.supabaseUrl) { cb(0, null); return; }
    var url = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/quiz_norms';
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': cfg.supabaseAnonKey,
        'Authorization': 'Bearer ' + (S._cloudJwt || cfg.supabaseAnonKey)
      },
      body: '{}'
    })
      .then(function (r) { return r.json().then(function (j) { return { status: r.status, json: j }; }); })
      .then(function (res) { cb(res.status, res.json); })
      .catch(function () { cb(0, null); });
  } catch (e) { cb(0, null); }
}

function cloudDrawQuestion(bank, dim, level, exclude, cb) {
  cb = cb || function () {};
  getQuizToken(function (tok) {
    if (!tok) { cb(null); return; }
    fetchCloud('draw-question', { bank: bank, dim: dim, level: level, exclude: exclude || [] }, function (st, j) {
      if (st === 200 && j && j.question && j.drawToken) cb(j); else cb(null);
    });
  });
}

function cloudScoreAnswer(drawToken, choiceIdx, cb) {
  cb = cb || function () {};
  getQuizToken(function (tok) {
    if (!tok) { cb(null); return; }
    fetchCloud('score-answer', { drawToken: drawToken, choiceIdx: choiceIdx }, function (st, j) {
      if (st === 200 && j && typeof j.score === 'number') cb(j.score, j); else cb(null, null);
    });
  });
}

// v126：本地已问题标记（同维同级多题必须去重，否则「稳定性验证」会抽出同一道题）
function quizAskedKey(dim, lv, q) {
  var stem = (q && q.q) ? String(q.q) : '';
  return dim + '|' + lv + '|' + stem.slice(0, 40);
}
function markQuizAskedLocal(dim, lv, q) {
  if (!q) return;
  S._quizAskedLocal = S._quizAskedLocal || {};
  S._quizAskedLocal[quizAskedKey(dim, lv, q)] = 1;
}

// 兜底：从内嵌题库全池抽一道（含 scores/best），云端异常时用；优先抽未问过的题
function localDrawQuestion(bank, dim, level, cb) {
  cb = cb || function () {};
  var pool = (S._quizPools && S._quizPools[dim] && S._quizPools[dim][level]) || null;
  if (!pool || !pool.length) {
    // 兼容旧路径（无池信息时退回每级单题）
    if (!S._localByDim) S._localByDim = getQuizQuestions(S.role, S.industry);
    pool = (S._localByDim[dim] && S._localByDim[dim][level]) ? [S._localByDim[dim][level]] : [];
  }
  if (!pool.length) { cb(null); return; }
  var asked = S._quizAskedLocal || {};
  var fresh = pool.filter(function (q) { return !asked[quizAskedKey(dim, level, q)]; });
  var src = fresh.length ? fresh : pool;   // 全问过（题量不足）→ 允许重复，保证流程不中断
  var q = src[Math.floor(Math.random() * src.length)];
  if (!q || !q.opts) { cb(null); return; }
  markQuizAskedLocal(dim, level, q);
  /* v253：不把判分依据带进题对象；判分时由 localScore/quizCorrectIdx 按题面回查本地题库 */
  cb({ q: q.q, scenario: q.scenario, explain: q.explain, opts: q.opts });
}
// ===== v150：答案定位（云端题对象不含 best，需按选项文本回查同源本地题库）=====
function quizNormOpt(s) {
  return String(s == null ? '' : s).replace(/^\s*[A-Ea-e][.、．]\s*/, '').replace(/\s+/g, '');
}
function quizLocalSource(q) {
  try {
    const pools = (typeof S !== 'undefined' && S._quizPools) ? S._quizPools
                : (typeof getQuizPools === 'function' ? getQuizPools(S.role, S.industry) : null);
    if (!pools) return null;
    // v260：题干 q 可能在不同维度/级别重复（如都叫「分析方案？」），必须同时比对场景与选项文本，
    // 否则会回查到另一道题，正确项映射不到 4 分被判 0 分、correctIdx=-1
    const wantN = (q.opts || []).length;
    const wantSig = (q.opts || []).map(quizNormOpt).slice().sort().join('\u0001');
    let fallback = null;
    for (const d of Object.keys(pools)) {
      for (const lv of [0, 1, 2]) {
        const arr = (pools[d] && pools[d][lv]) || [];
        for (const x of arr) {
          if (!x || x.q !== q.q || !Array.isArray(x.opts) || x.opts.length !== wantN) continue;
          if (q.scenario && x.scenario && x.scenario !== q.scenario) { if (!fallback) fallback = x; continue; }
          const sig = x.opts.map(quizNormOpt).slice().sort().join('\u0001');
          if (sig === wantSig) return x;
          if (q.scenario && x.scenario === q.scenario) return x;
          if (!fallback) fallback = x;
        }
      }
    }
    return fallback;
  } catch (e) { /* 题库未就绪时返回 null，调用方降级 */ }
  return null;
}
// 按「显示顺序」还原各选项分值；服务端抽题会洗牌选项，故按文本映射而非下标
function quizMappedScores(q) {
  if (!q || !Array.isArray(q.opts)) return null;
  const src = quizLocalSource(q);
  if (!src || !Array.isArray(src.scores)) return null;
  const idx = new Map();
  src.opts.forEach((o, i) => { const k = quizNormOpt(o); if (!idx.has(k)) idx.set(k, i); });
  const out = q.opts.map(o => { const i = idx.get(quizNormOpt(o)); return i === undefined ? 0 : (src.scores[i] || 0); });
  return out.indexOf(4) >= 0 ? out : null;
}
// 正确项在当前显示顺序中的索引；取不到返回 -1（调用方必须降级，不许渲染 undefined）
function quizCorrectIdx(t) {
  const q = t && t.q; if (!q) return -1;
  if (typeof t.correctIdx === 'number' && t.correctIdx >= 0) return t.correctIdx;
  if (typeof q.best === 'number' && q.best >= 0) return q.best;
  if (typeof q._best === 'number' && q._best >= 0) return q._best;
  const m = quizMappedScores(q);
  return m ? m.indexOf(4) : -1;
}
function localScore(q, idx) {
  if (q && q._scores && q._scores[idx] !== undefined) return q._scores[idx];
  const m = quizMappedScores(q);
  if (m && m[idx] !== undefined) return m[idx];
  return 0; // v150：绝不把「选项索引」当分数（旧逻辑会凭空造出 0–4 分）
}

// 懒加载某 plan 步骤的题目（云端优先，失败兜底）
function loadQuizQuestion(step, done) {
  done = done || function () {};
  var t = S._quizPlan && S._quizPlan[step];
  if (!t || t.q) { done(); return; }
  S._quizAskedIds = S._quizAskedIds || [];
  // P3-1：企业开启「自建题参与测评」时优先命中企业题库（自带 scores/best，走本地算分）
  var _cq = (typeof cbPickForQuiz === 'function') ? cbPickForQuiz(t.d, t.lv) : null;
  if (_cq) { t.q = _cq; S._cbUsed = (S._cbUsed || 0) + 1; done(); return; }
  cloudDrawQuestion(t.bank, t.d, t.lv, S._quizAskedIds, function (cloud) {
    if (cloud) {
      t.q = {
        id: cloud.question.id, bank: cloud.question.bank, dim: cloud.question.dim, level: cloud.question.level,
        q: cloud.question.q, scenario: cloud.question.scenario, explain: cloud.question.explain,
        opts: cloud.question.opts, drawToken: cloud.drawToken
      };
      if (cloud.question.id) S._quizAskedIds.push(cloud.question.id);
      markQuizAskedLocal(t.d, t.lv, cloud.question); // v126：云端题也记入本地去重表（防云端/兜底混用时重题）
      done();
    } else {
      localDrawQuestion(t.bank, t.d, t.lv, function (fq) {
        if (fq) { t.q = fq; done(); }
        else {
          // 云端与本地都无此题 → 标记该 (dim,lv) 不可用，回退重开新维
          if (S._quizAvail[t.d]) S._quizAvail[t.d][t.lv] = false;
          S._quizPlan.pop();
          ensureNextStep();
          done();
        }
      });
    }
  });
}

// 解析 role/industry → 题库名（与 getQuizQuestions 内部映射一致）
// v154：ops/sales/fin/po 这四个旧 id 保留映射，仅用于「历史数据回看」；
// 新会话不会产生这四个岗位，新岗位走 mkt / fc 的合并抽池（见 quizBankSources）。
function quizBankFor(roleId, industryId) {
  if (roleId === 'pm') {
    var indMap = { mfg: 'MFG_PM_QUIZ', finance: 'FIN_PM_QUIZ', auto: 'AUTO_PM_QUIZ', cpg: 'CPG_PM_QUIZ', internet: 'INTERNET_PM_QUIZ', mega: 'MEGA_PM_QUIZ', retail: 'RETAIL_PM_QUIZ', elec: 'ELEC_PM_QUIZ' };
    return indMap[industryId] || 'MFG_PM_QUIZ';
  }
  var roleMap = {
    dev: 'DEV_QUIZ_V2',
    mkt: 'OPS_QUIZ_V2',          // 市场营销：主池 = 运营池（营销侧内容/数据题更多）
    fc:  'FIN_QUIZ_V2',          // 财务与采购：主池 = 财务池
    hr:  'HR_QUIZ_V2',
    legal: 'LEGAL_QUIZ_V2',
    graduate: 'NEWBIE_QUIZ',
    // v203 FDE：专属 8 维题库（72 题：8 维 × 初/中/高阶各 3 题），不再借用研发池。
    // 题面全部按「客户现场交付」写，与 FDE 通道的 8 维权重（workflow/tools/prompt/security 高）对齐。
    fde: 'FDE_QUIZ',
    // ↓ 旧 id 兼容（历史 quiz_results / 访问日志里仍可能出现）
    ops: 'OPS_QUIZ_V2', sales: 'SALES_QUIZ_V2', fin: 'FIN_QUIZ_V2', po: 'PO_QUIZ_V2'
  };
  return roleMap[roleId] || 'DEV_QUIZ_V2';
}

// v154：岗位合并后的「多池来源」。单岗位返回一个池，合并岗位返回多个池。
// 设计意图：不动题库数据、不重写任何题目，只改抽取范围 —— 旧题 100% 保留，
// 而合并岗位的实际可抽题量是两池之和（市场营销 109+112、财务与采购 80+77），
// 反而比合并前单岗更不容易重复抽到同题。
function quizBankSources(roleId, industryId) {
  if (roleId === 'mkt') return ['OPS_QUIZ_V2', 'SALES_QUIZ_V2'];
  if (roleId === 'fc')  return ['FIN_QUIZ_V2', 'PO_QUIZ_V2'];
  return [quizBankFor(roleId, industryId)];
}

// 把多个池按维度合并成一个视图（供 getQuizQuestions / getQuizPools 复用）
function quizObjMerged(sources) {
  var dims = ['prompt','tools','data','content','dev','workflow','security','strategy'];
  var out = {}, any = false;
  (sources || []).forEach(function (n) {
    var o = quizBankObjOf(n);
    if (!o) return;
    any = true;
    dims.forEach(function (d) {
      if (Array.isArray(o[d]) && o[d].length) out[d] = (out[d] || []).concat(o[d]);
    });
  });
  return any ? out : null;
}

function startAdaptiveQuiz() {
  const weights = getWeights(S.industry, S.role);
  S._quizBank = quizBankFor(S.role, S.industry);
  // 可用性：源自内嵌题库结构（与云端一致），用于分支判断 + 兜底来源
  const byDim = getQuizQuestions(S.role, S.industry);
  S._localByDim = byDim; // 兜底用（含 scores/best）
  S._quizPools = getQuizPools(S.role, S.industry); // v126：全池（同维同级多题，供稳定性验证）
  S._quizAskedLocal = {};                          // v126：本地已问题去重表
  S._quizAvail = {};
  const dims = ['prompt','tools','data','content','dev','workflow','security','strategy'];
  dims.forEach(function (d) {
    S._quizAvail[d] = { 0: !!(byDim[d] && byDim[d][0]), 1: !!(byDim[d] && byDim[d][1]), 2: !!(byDim[d] && byDim[d][2]) };
  });

  // v41 D4 修复：维度必须"至少有一个级别存在题目"才算可测
  const dimOrder = Object.entries(weights)
    .filter(([k, w]) => w > 0 && dimHasAnyQuestion(S._quizAvail, k))
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k);

  // ===== 自适应引擎状态：同维连答 ≤3 题（v126 起），按表现升降难度，证据链映射 0-4 =====
  S._quizDims = dimOrder;
  S._quizWeights = weights;
  S.quizIdx = 0;                    // 语义：_quizPlan 题序列索引
  S.quizAnswers = {};               // {dimKey: 0-4 定级分}（最终定级，非单题原始分）
  S._quizDone = {};                 // {dimKey: grade} 已定级维度
  S._quizLog = {};                  // {dimKey: [{lv, score, dur, ansIdx, step}]} 证据链
  S._quizPlan = [];                 // [{d, lv, bank, q:null}] 动态题序列（q 懒加载：云端抽题或本地兜底）
  S._quizSelectedStep = {};         // {step: ansIdx} 每题已选
  S._quizStartAt = {};              // {step: ts} 每题开始展示时间（防猜题按题独立）
  S._quizTiming = {};               // {step: durMs} 每题作答耗时
  S._quizAllDone = false;           // 全部维度定级完成
  S.quizScores = null;
  S._quizResult = null;
  S._quizSessionId = uid('q_');     // P2-2：本次测评会话 id（落 quiz_results 主键，幂等 upsert）
  S._cbUsed = 0;                    // P3-1：本次测评命中企业自建题的题数（0 = 全平台题库）
  S._quizPending = {};              // v82：逐题暂存（显式提交前可改）
  S._quizAskedIds = [];             // 已抽题 id（云端 exclude 去重）
  ensureNextStep();                 // 生成第 1 题 marker（q=null，render 时懒加载）
  startPartTimer('adaptive');       // v82：第二部分限时计时
}

// ===== v41 自适应引擎：同维连答状态机 =====

// 该维是否有任一难度级别存在题目（D4 修复）
function dimHasAnyQuestion(avail, k) {
  return !!(avail[k] && (avail[k][0] || avail[k][1] || avail[k][2]));
}

function hasLevel(dim, lv) {
  return !!(S._quizAvail && S._quizAvail[dim] && S._quizAvail[dim][lv]);
}

// 起点级别：优先 L1（中阶）；无 L1 则取该维最低有题级别（兜底：单证据定级）
// v259：新人通道（graduate）从 L0 起步——没真用过 AI 的新人直接考 L1 元认知题顺序反了；
// 通过 L0 后引擎照常升 L1 验证，不会低估已经会用的人。
function pickStartLevel(dim) {
  if (S.role === 'graduate' && hasLevel(dim, 0)) return 0;
  if (hasLevel(dim, 1)) return 1;
  if (hasLevel(dim, 0)) return 0;
  if (hasLevel(dim, 2)) return 2;
  return -1;
}

// 追加一道题到计划末尾（marker，q 之后懒加载）
function pushPlanQuestion(dim, lv) {
  if (!hasLevel(dim, lv)) return false;
  S._quizPlan.push({ d: dim, lv: lv, bank: S._quizBank, q: null });
  return true;
}

// v126：该维该级是否还有「未问过」的题（同维同级多题才能做稳定性验证）
// 无池信息时返回 true（假定云端还有题，退化到旧路径也没问题）
function hasUnusedQuestion(dim, lv) {
  if (!hasLevel(dim, lv)) return false;
  var pool = (S._quizPools && S._quizPools[dim] && S._quizPools[dim][lv]) || null;
  if (!pool || !pool.length) return true;
  var asked = S._quizAskedLocal || {};
  var used = pool.filter(function (q) { return asked[quizAskedKey(dim, lv, q)]; }).length;
  return used < pool.length;
}

// 定级决策表：证据链(≤3 条) → 0-4（v126 同维 3 题信度改造）
// 量表语义：0 初阶也不会 / 1 初阶部分 / 2 初阶稳（入门）/ 3 中阶稳 / 4 高阶稳（专家）
//   升测路径：L1 PASS → ① 另一道 L1 验证稳定性 → 双对才升 L2；② 无同级题则直接升 L2
//   降测路径：L1 未 PASS → L0；若 L1 明显不会而 L0 通过 → 再补一道 L0 验证（防蒙对）
function gradeDimFromEvidence(ev) {
  if (!ev || !ev.length) return 0;
  const R = s => (s >= 3 ? 'P' : s === 2 ? 'M' : 'F');
  const e = ev.map(x => ({ lv: x.lv, r: R(x.score) }));
  const at = lv => e.filter(x => x.lv === lv);
  const L0 = at(0), L1 = at(1), L2 = at(2);

  if (L1.length) {
    const a = L1[0];
    if (a.r === 'P') {
      if (L2.length) return L2[0].r === 'P' ? 4 : 3;          // 高阶对→满级；高阶不稳→中阶稳
      if (L1.length >= 2) {
        if (L1[1].r === 'P') return 3;                        // 双对→3（缺高阶题封顶）
        // 一稳一不稳（首题疑似蒙对）→ 用初阶证据区分「入门」与「未达」
        if (L0.length) return L0[0].r === 'P' ? 2 : 1;
        return 2;
      }
      return 3;                                                // 单证据（无同级第二题）
    }
    // L1 未 PASS → 走降测证据
    if (L0.length) {
      const z = L0[0];
      if (z.r === 'P') return (L0.length >= 2 && L0[1].r !== 'P') ? 1 : 2;  // 初阶双对=2；不稳=1
      if (z.r === 'M') return 1;
      return 0;
    }
    return a.r === 'M' ? 1 : 0;                                // 缺初阶题 → 保守下限
  }
  if (L0.length) {
    const z = L0[0];
    if (z.r === 'P') return (L0.length >= 2 && L0[1].r !== 'P') ? 1 : 2;
    if (z.r === 'M') return 1;
    return 0;
  }
  if (L2.length) return L2[0].r === 'P' ? 4 : 3;
  return 0;
}

function finalizeDim(dim) {
  const grade = gradeDimFromEvidence(S._quizLog[dim] || []);
  S.quizAnswers[dim] = grade;
  S._quizDone[dim] = grade;
}

// 计划推进状态机（commitAnswer 后调用）—— v126 同维最多 3 题：
//   L1 PASS   → 另一道 L1（稳定性验证）→ 双对升 L2；无同级题则直接升 L2
//   L1 未PASS → L0；若 L1 明显不会(FAIL)而 L0 通过 → 再补一道 L0 验证（防蒙对）
// 证据收口后定级；全部维度定级 → _quizAllDone
function ensureNextStep() {
  if (!S._quizPlan) S._quizPlan = [];
  const last = S._quizPlan.length ? S._quizPlan[S._quizPlan.length - 1] : null;
  let dim = last ? last.d : null;

  // 该维已定级（收口完成）→ 直接开新维
  if (dim && (dim in S._quizDone)) dim = null;

  if (dim) {
    const ev = S._quizLog[dim] || [];
    const e0 = ev[0];
    if (ev.length === 1) {
      if (e0.score >= 3) {
        // PASS → 优先补一道同维同级题验证稳定性，避免「蒙对一题就跳高阶」
        if (hasUnusedQuestion(dim, 1)) { pushPlanQuestion(dim, 1); return; }
        if (hasLevel(dim, 2)) { pushPlanQuestion(dim, 2); return; }   // 无同级第二题 → 旧路径直升高阶
      } else {
        if (hasLevel(dim, 0)) { pushPlanQuestion(dim, 0); return; }   // MID/FAIL → 降测初阶
      }
      finalizeDim(dim);
    } else if (ev.length === 2) {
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
    } else {
      finalizeDim(dim);                                                 // 三题证据齐 → 定级收口
    }
  }

  // 开新维：取权重降序中第一个未定级维
  for (const d of S._quizDims) {
    if (d in S._quizDone) continue;
    const lv = pickStartLevel(d);
    if (lv >= 0 && pushPlanQuestion(d, lv)) return;
    // 防御：该维无题（已被 filter 排除，理论不可达）
  }

  // 全部维度已定级
  S._quizAllDone = true;
}

function getCurrentQuestion() {
  if (!S._quizPlan || S.quizIdx >= S._quizPlan.length) return null;
  const t = S._quizPlan[S.quizIdx];
  return t ? t.q : null;
}

// ===== 测评可信度增强 (v34): 防猜题 + 作答质量报告 =====
const FAST_ANSWER_MS = 2500; // 快速作答判定阈值（毫秒）

// 轻量确认弹层（替代原生 confirm，支持自定义按钮/回调）
function showConfirm(opts) {
  const { title = '请确认', msg = '', okText = '确定', cancelText = '取消', danger = false, onOk, onCancel } = opts || {};
  const old = document.getElementById('confirmOverlay');
  if (old) old.remove();
  const overlay = document.createElement('div');
  overlay.id = 'confirmOverlay';
  overlay.className = 'confirm-overlay';
  overlay.innerHTML = `<div class="confirm-card" style="animation:modalSlideIn .2s ease">
    <div class="confirm-title">${title}</div>
    <div class="confirm-msg">${msg}</div>
    <div class="confirm-actions">
      <button class="btn btn-outline" id="confirmCancel">${cancelText}</button>
      <button class="btn" id="confirmOk" style="${danger ? 'background:var(--red);color:#fff;' : ''}">${okText}</button>
    </div>
  </div>`;
  document.body.appendChild(overlay);
  const close = () => overlay.remove();
  overlay.addEventListener('click', e => { if (e.target === overlay) close(); });
  overlay.querySelector('#confirmCancel').onclick = () => { close(); if (onCancel) onCancel(); };
  overlay.querySelector('#confirmOk').onclick = () => { close(); if (onOk) onOk(); };
  return overlay;
}

// 记录题目开始展示时间（v41：按 step 每题独立计时，已作答则不重置）
function ensureQuizTiming(step) {
  S._quizStartAt = S._quizStartAt || {};
  if (S._quizStartAt[step] === undefined && !(S._quizSelectedStep && S._quizSelectedStep[step] !== undefined)) {
    S._quizStartAt[step] = Date.now();
  }
}

// 真正提交答案（防猜题确认通过后走这里）。
// v41：写每题已选 + 追加该维证据链；证据收口后定级（quizAnswers[dim]=0-4），并推进计划生成下一题
// A2+B：score 改由云端 score-answer 算（q.drawToken），云端异常时回退本地 scores。
function commitAnswer(step, answerIdx) {
  S._quizSelectedStep = S._quizSelectedStep || {};
  S._quizSelectedStep[step] = answerIdx;
  if (S._quizPending) delete S._quizPending[step]; // v82：提交后清除该题暂存
  const t = S._quizPlan && S._quizPlan[step];
  if (!t) { render(); return; }
  // 改答本维第 1 题：作废已预生成、尚未作答的同维第 2 题（防重复出题）
  if (S._quizPlan.length > step + 1) {
    const tail = S._quizPlan[S._quizPlan.length - 1];
    if (tail.d === t.d) {
      const tailStep = S._quizPlan.length - 1;
      S._quizPlan.pop();
      if (S._quizSelectedStep) delete S._quizSelectedStep[tailStep];
      if (S._quizStartAt) delete S._quizStartAt[tailStep];
      if (S._quizTiming) delete S._quizTiming[tailStep];
    }
  }
  const q = t.q;
  // 算分：云端优先，失败回退本地
  function afterScore(score) {
    const start = (S._quizStartAt && S._quizStartAt[step]) || Date.now();
    const dur = Date.now() - start;
    S._quizTiming = S._quizTiming || {};
    S._quizTiming[step] = dur;
    // 证据：同 step 旧证据先剔除再追加（支持重答覆盖，保证每维 ≤3 条）
    S._quizLog = S._quizLog || {};
    if (!S._quizLog[t.d]) S._quizLog[t.d] = [];
    S._quizLog[t.d] = S._quizLog[t.d].filter(e => e.step !== step);
    S._quizLog[t.d].push({ lv: t.lv, score: score, dur: dur, ansIdx: answerIdx, step: step });
    // 防御：该维此前已定级（理论仅回退后可达）→ 撤销定级重走流程
    if (t.d in S._quizDone) { delete S._quizDone[t.d]; delete S.quizAnswers[t.d]; S._quizAllDone = false; }
    ensureNextStep();   // 出第 2 题 / 定级开新维 / 置 _quizAllDone
    // v147：只有下一题确实已加入 plan 才推进；否则停在当前题（由「查看结果」收口）。
    // 云端算分是异步的，若在此之前调用 nextQuestion，plan 未追加会被误判为本部分结束。
    if (S._quizPlan && S._quizPlan.length > step + 1) S.quizIdx = step + 1;
    render();
  }
  // v150：提交时把「正确项显示序号 / 得分 / 是否答对」固化到 plan，
  // 供结果页错题复盘使用。云端题对象不含 best，旧版复盘因此把全部题判错并显示 undefined。
  function recordScore(score, isBest) {
    t.score = score;
    t.isBest = isBest;
    t.correctIdx = quizCorrectIdx(t);
    afterScore(score);
  }
  if (q && q.drawToken && CLOUD_QUIZ) {
    cloudScoreAnswer(q.drawToken, answerIdx, function (s, j) {
      const score = (s !== null) ? s : localScore(q, answerIdx);
      recordScore(score, j ? !!j.isBest : (score >= 4));
    });
  } else if (q && q._scores) {
    const sc = localScore(q, answerIdx);
    recordScore(sc, answerIdx === quizCorrectIdx(t));
  } else {
    const sc = localScore(q, answerIdx);
    recordScore(sc, sc >= 4);
  }
}

function answerCurrentQuestion(answerIdx) {
  if (!S._quizPlan) return;
  const step = S.quizIdx;
  if (S._quizSelectedStep && S._quizSelectedStep[step] !== undefined) return; // 已作答锁定，防「选错改对」
  const t = S._quizPlan[step];
  if (!t) return;
  const isFirst = !(S._quizSelectedStep && S._quizSelectedStep[step] !== undefined);
  if (isFirst) {
    // 防猜题：本题首次作答计时，快速作答需二次确认
    const start = (S._quizStartAt && S._quizStartAt[step]) || Date.now();
    const dur = Date.now() - start;
    if (dur < FAST_ANSWER_MS) {
      showConfirm({
        title: '⏱️ 检测到快速作答',
        msg: `本题仅用 <b>${(dur / 1000).toFixed(1)} 秒</b>作答，可能未仔细审题。<br>请确认是否提交该答案？`,
        okText: '确认提交',
        cancelText: '返回重新审题',
        danger: true,
        onOk: () => commitAnswer(step, answerIdx)
      });
      return;
    }
  }
  commitAnswer(step, answerIdx);
}

// 汇总作答质量：平均用时 / 快速作答数 / 可信度评级
function calcQuizQuality() {
  const timing = S._quizTiming || {};
  const vals = Object.values(timing).filter(v => typeof v === 'number');
  if (!vals.length) return null;
  const totalMs = vals.reduce((a, b) => a + b, 0);
  const avgMs = Math.round(totalMs / vals.length);
  const fastCount = vals.filter(v => v < FAST_ANSWER_MS).length;
  const fastRatio = fastCount / vals.length;
  const fastestMs = Math.min.apply(null, vals);
  let level = 'good';
  if (fastRatio >= 0.3 || avgMs < 2000) level = 'low';
  else if (fastRatio >= 0.15 || avgMs < 3500) level = 'mid';
  return { totalMs, avgMs, fastCount, fastRatio, fastestMs, level, n: vals.length };
}

// v41: 难度自适应已并入 ensureNextStep()（同维连答升/降级），此函数删除

function finishAdaptiveQuiz() {
  const result = calculateAdaptiveScores();
  result.quality = calcQuizQuality(); // v34: 作答质量报告
  S.quizScores = result.dimScores;
  S._quizResult = result;
  // v82：保留岗位测评作答快照，供结果页错题复盘（进入自评后 _quizPlan 会被清空）
  S._quizSnap = {
    plan: (S._quizPlan || []).map(p => ({
      d: p.d, lv: p.lv, q: p.q,
      correctIdx: (typeof p.correctIdx === 'number' ? p.correctIdx : quizCorrectIdx(p)),
      score: p.score, isBest: p.isBest
    })),
    sel: Object.assign({}, S._quizSelectedStep || {})
  };
  S._composite = computeComposite(); // v55: 综合分（基础素养30% + 岗位70%）
  S.saveQuizResult();                // P2-2：落「逐学员测评结果」→ 供常模/前后测ROI 计算
  // 三段式：②业务场景完成后，若 ③能力自评尚未做/未跳过，则进入自评；否则直接出结果
  if (!S._selfResult && !S._selfSkipped) {
    S._quizPlan = []; // 清空，避免分发器误渲染自适应
    S._selfPhase = 'intro';
    S.view = 'quiz';
    render();
    return;
  }
  S.view = 'results';
  render();
  if (typeof initRadarChart === 'function') setTimeout(initRadarChart, 100);
}

// P2-3：当前学员应归属的期次（企业/平台激活中，且阶段未结束）。
// 由管理端在「ROI 报告」里设定：active + phase(pre/post)。学员测评落库时自动带上期次与阶段，
// 无需学员感知，也不需要额外打标动作（云端 hydrate 后本地镜像即可用；离线时读上次缓存）。
function currentCycleForMe() {
  try {
    var sess = getSessionSafe();
    var co = (sess && (sess.companyId || sess.company)) || '';
    var list = DB.all('quiz_cycles').filter(function (c) {
      return c && c.active && c.phase && c.phase !== 'closed';
    });
    if (!list.length) return null;
    var mine = list.filter(function (c) {
      if (!c.company && !c.companyId) return true;                 // 平台通用期次
      return !!co && (c.companyId === co || c.company === co);     // 企业期次须与本人企业匹配
    });
    if (!mine.length) return null;
    mine.sort(function (a, b) { return (b.ts || 0) - (a.ts || 0); });
    return mine[0];
  } catch (e) { return null; }
}

// P2-2：常模百分位——给定 0..maxLevel 的分桶计数，求某取值的相对百分位（高于多少比例的人）
function pctRankFromBuckets(buckets, value) {
  if (!buckets || !buckets.length) return null;
  var total = buckets.reduce(function (a, b) { return a + (b || 0); }, 0);
  if (!total) return null;
  var below = 0, at = 0;
  for (var i = 0; i < buckets.length; i++) {
    var c = buckets[i] || 0;
    if (i < value) below += c; else if (i === value) at = c;
  }
  return Math.round((below + at / 2) / total * 100);
}
// 连续分（0-100）→ 分桶（10 桶，每桶 10 分）→ 百分位
function pctRankFromHistogram(hist, score) {
  if (!hist || !hist.length) return null;
  var bin = Math.max(0, Math.min(hist.length - 1, Math.floor((score || 0) / (100 / hist.length))));
  return pctRankFromBuckets(hist, bin);
}

function calculateAdaptiveScores() {
  const weights = S._quizWeights || getWeights(S.industry, S.role);
  const answers = S.quizAnswers || {};
  const dims = AI_DIMS;
  let dimScores = {};
  let weightedTotal = 0;
  let totalWeight = 0;
  for (const [dimKey, weight] of Object.entries(weights)) {
    if (weight <= 0) continue;
    const rawScore = answers[dimKey];
    const score = (rawScore !== undefined) ? rawScore : 0;
    dimScores[dimKey] = score;
    weightedTotal += score / 4 * weight;
    totalWeight += weight;
  }
  const overall = totalWeight > 0 ? Math.round(weightedTotal / totalWeight * 100) : 0;
  return { dimScores, overall, weights, dims };
}

// v55: 综合分 = AI基础素养(30%) × 0.3 + 岗位8维自适应(70%) × 0.7；第一部分为必答项
function computeComposite() {
  const basePct = (S._baseResult && typeof S._baseResult.pct === 'number') ? S._baseResult.pct : 0;
  const adaptive = (S._quizResult && typeof S._quizResult.overall === 'number') ? S._quizResult.overall : 0;
  const baseW = 0.3, advW = 0.7;
  // 若基础卷缺失（理论上已强制必答），权重全部归岗位能力
  const overall = S._baseResult ? Math.round(basePct * baseW + adaptive * advW) : adaptive;
  return { base: basePct, adaptive: adaptive, overall: overall, baseW: baseW, advW: advW };
}

// ===== 行业×角色专属题库 (8维度×3级=24题/套) =====

// 智能制造×PM 测评数据



// 金融×PM 测评数据 (8维度×3级=24题)


// 智能汽车×PM 测评数据


// 日化快消×PM 测评数据


// ==================== 互联网×PM 测评数据 (v38) ====================


// ==================== 大型项目×PM 测评数据 (v38) ====================






// ===== FDE 8 维题库（v202 · 72 题）=====
// 8 维 × 初/中/高阶各 3 题，5 选项单选，唯一正解 4 分、其余 0 分（沿用 DEV_QUIZ_V2 口径）。
// 正确项位置按 0..4 轮转均摊（15/15/14/14/14），避免「最长/最后一项」的位置偏差。
// scores→sc（XOR+base64）、best→b（+1），运行时 aidaxDecodeQuestion 还原。


;

// 研发×AI能力测评数据 (8维度×3级=24题)
;;;;;

// 运营×AI能力测评数据 (8维度×3级×4-5题=104题)


// 销售×AI能力测评数据 (8维度×3级×4-5题=107题)
;;;;;;;;;;;;

// 人资×AI能力测评数据 (8维度×3级=106题)
;;;;;;;;;

// ===== AI 基础知识题库（v51 新增：岗位无关·通用认知卷 6主题×7题=42题）=====
// 结构：每主题一数组、每行 1 题 {level(0-2), q, opts(5项·无字母前缀·UI渲染时统一加), scores:[4,0,0,0,0], best:0, explain}
// 内容：boundary 能力边界 / principle 基础原理 / prompt 提示词基础 / agent Agent基础 / kb 知识库(RAG)基础 / compliance 安全合规
// 长度规范（源头即无「选最长」线索）：A=正确项(中等长)；B=编号式超长 rival plan(0分·严格长于A与C/D/E)；C/D/E=含致命缺陷干扰项(0分·短于A且≥20字)
;;

const AI_BASE_THEMES = {
  boundary:   { name: '能力与边界',   icon: '🧭', desc: 'AI 能做什么、不能做什么，何时该用、何时必须人来做' },
  principle:  { name: '基础原理',     icon: '🧠', desc: '大模型如何工作：训练、上下文、幻觉、随机性' },
  prompt:     { name: '提示词基础',   icon: '💬', desc: '把需求讲清楚：指令、角色、格式、拆解与迭代' },
  agent:      { name: 'Agent 基础',   icon: '🤖', desc: '能规划与调用工具执行多步任务的智能体' },
  kb:         { name: '知识库基础',   icon: '📚', desc: 'RAG 检索增强：让 AI 基于企业资料回答问题' },
  compliance: { name: '安全与合规',   icon: '🛡️', desc: '数据红线、内容审核、版权与责任归属' }
};

// ==================== #193 能力自评题库（员工 AI 工具使用自报；不计入综合分）====================
// 覆盖：用过哪些主流 AI 工具 / 使用频率 / 使用场景 / 遇到的问题 / 自评能力短板 / 想学什么 / 自评阶段
// 纯选择题；部分选项标记 other:true（「其他（请填写）」），选中后弹出可自填的输入框


;
// v240: ASSESSMENTS 由 _bindQuizBanks() 在题库加载后赋值
// Courses per role
const COURSES = {
  // v245：AI 营销实战深版课（course_mkt_deep.html，8 模块 64 单元 515 分镜 · 客服婉君配音）。
  // role=mkt 统一直达这一门；title 与深版课 COURSE.modules[i].title 逐字一致。
  mkt_deep: [
    {id:'mkt_m0', title:'M0 认知与账本：AI 到底改变了营销的哪一段', desc:'营销三段AI现状、工具栈搭建、素材成本测算、向CMO申请预算的陪练', type:'video', dur:'8 单元', dims:['strategy','tools'], requires:[]},
    {id:'mkt_m1', title:'M1 人群洞察与选题：把数据变成能拍的选题', desc:'数据源盘点、RFM/生命周期分层、画像聚类、人群×场景选题库', type:'video', dur:'8 单元', dims:['data','content'], requires:['mkt_m0']},
    {id:'mkt_m2', title:'M2 内容生产：多模态、一致性、合规', desc:'卖点转译、平台差异、图生视频成片、30秒素材与数字人合规', type:'video', dur:'8 单元', dims:['content','tools'], requires:['mkt_m1']},
    {id:'mkt_m3', title:'M3 投放与流量：AI 管出价，人管规则', desc:'智能投放全景、账户结构、冷启动与跑飞复盘、7天盯盘预算调拨', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['mkt_m2']},
    {id:'mkt_m4', title:'M4 GEO：在 AI 搜索里被看见', desc:'GEO与SEO之别、九平台同句测试、被引用机制、90天GEO内容计划', type:'video', dur:'8 单元', dims:['strategy','content'], requires:['mkt_m3']},
    {id:'mkt_m5', title:'M5 私域与转化：把流量接住', desc:'企微标签SOP、数字员工边界、话术库、沉默客户唤醒与投诉处理', type:'video', dur:'8 单元', dims:['content','workflow'], requires:['mkt_m2']},
    {id:'mkt_m6', title:'M6 线索与销售赋能：评分之后给动作', desc:'线索评分三要素、跟进作战卡、AI背调、方案标书与大客户异议', type:'video', dur:'8 单元', dims:['data','content'], requires:['mkt_m5']},
    {id:'mkt_m7', title:'M7 度量、复盘与落地：把结果讲清楚', desc:'MTA/MMM/增量实验、复盘看板、季度预算重分配、向CFO答辩', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['mkt_m3','mkt_m4']}
  ],
  // v246：AI 人资实战深版课（course_hr_deep.html，8 模块 64 单元 640 屏 · 婉君配音 552 分钟）。
  // role=hr 统一直达这一门；title 与深版课 COURSE.modules[i].title 逐字一致（改一个就要改两边）。
  hr_deep: [
    {id:'hr_m0', title:'M0 认知与账本：AI 到底改变了 HR 的哪一段', desc:'47.9% 停在部署、HR 三梯队差异、3000 份简历 10 分钟过完、AI 招聘真实成本', type:'video', dur:'8 单元', dims:['strategy','tools'], requires:[]},
    {id:'hr_m1', title:'M1 岗位与人才画像：把业务目标翻译成能筛人的尺子', desc:'业务目标转岗位标准、技能坐标与证据、JD 改写成能力证据清单、隐性经验萃取锚点', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['hr_m0']},
    {id:'hr_m2', title:'M2 招聘获取与初筛：快，但不能一票否决', desc:'简历解析边界、评分卡维度与阈值、3000→50 分层约面、分组通过率自检', type:'video', dur:'8 单元', dims:['data','prompt'], requires:['hr_m1']},
    {id:'hr_m3', title:'M3 面试与评估：结构化、留痕、可申诉', desc:'AI 面试能做与不能做、评分锚点、候选人告知与申诉通道、85 分与直觉冲突', type:'video', dur:'8 单元', dims:['workflow','security'], requires:['hr_m2']},
    {id:'hr_m4', title:'M4 培训与发展：从千人一面到千人千面', desc:'需求三来源、能力地图与学习路径、90 天新人上岗编排、AI 陪练提纲设计', type:'video', dur:'8 单元', dims:['content','workflow'], requires:['hr_m1']},
    {id:'hr_m5', title:'M5 绩效与目标：辅助写，不替人定', desc:'OKR/KPI 边界、评语从 2 小时到 40 分钟、证据链评语、校准会偏见提醒', type:'video', dur:'8 单元', dims:['content','security'], requires:['hr_m1']},
    {id:'hr_m6', title:'M6 员工服务与关系：能接问答，不能替你担责', desc:'自助该接哪段、知识库分层与拒答清单、7×24 问答三个月、离职风险合规审查', type:'video', dur:'8 单元', dims:['workflow','security'], requires:['hr_m1']},
    {id:'hr_m7', title:'M7 度量、合规与落地：把 HR AI 讲成一笔账', desc:'效率与结果指标、前后对比证据链、CHRO 看板 4 指标、管理办法与 90 天试点', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['hr_m3','hr_m5']}
  ],
  // v231：AI Coding 深版课（course_dev_deep.html，9 模块 65 单元 401 屏 · 陈观配音）。
  // 按新策略「研发按课程名直达」：role=dev 统一进这一门通用研发课，不再按行业分叉。
  // 8 张正课卡（开刊词 M00 不单列，学完自动进 M0U1）；title 与深版课 COURSE.modules[i].title 逐字一致。
  dev_deep: [
    {id:'dev_m0', title:'M0 边界与红线：什么能做、什么绝不能做', desc:'人机分工四条红线、数据不出域、幻觉依赖与质量欠账、AI 工具的选型边界', type:'video', dur:'8 单元', dims:['tools','security'], requires:[]},
    {id:'dev_m1', title:'M1 需求拆解：把模糊变成可执行', desc:'需求五问、把一句话拆成可验收规格、边界与失败路径、从模糊到可执行', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['dev_m0']},
    {id:'dev_m2', title:'M2 上下文工程：让 AI 读懂你的代码库', desc:'最小必要上下文、代码库分层、规则文件、会话污染与成本控制', type:'video', dur:'8 单元', dims:['prompt','tools'], requires:['dev_m0']},
    {id:'dev_m3', title:'M3 生成与补全：从片段到模块', desc:'生成粒度、函数级起步、验证后再组合、把 AI 草稿变成可靠代码', type:'video', dur:'8 单元', dims:['prompt','dev'], requires:['dev_m1','dev_m2']},
    {id:'dev_m4', title:'M4 代码审查：AI 初审 + 人把关', desc:'AI 初审能查什么、业务规则必须人判、安全模式扫描、审查留痕', type:'video', dur:'8 单元', dims:['security','content'], requires:['dev_m3']},
    {id:'dev_m5', title:'M5 测试与重构：把 AI 产出变可靠', desc:'规格明确的用例交 AI、业务边界人工补、重构的验证闭环', type:'video', dur:'8 单元', dims:['dev','tools'], requires:['dev_m3']},
    {id:'dev_m6', title:'M6 交付与协作：从代码到可交接', desc:'代码不等于交付物、测试/文档/变更说明齐全、同事可接手可复核', type:'video', dur:'8 单元', dims:['content','workflow'], requires:['dev_m4','dev_m5']},
    {id:'dev_m7', title:'M7 结业项目：端到端交付一个真实功能', desc:'从需求到上线的完整闭环：拆解、生成、审查、测试、交付与复盘', type:'video', dur:'8 单元', dims:['strategy','workflow','dev'], requires:['dev_m6']}
  ],
  dev: [
    {id:'dev1', title:'AI编程助手深度应用', desc:'掌握Copilot/Cursor等工具的核心用法，从代码补全到项目级架构设计', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成一个REST API接口',h:'尝试用AI编程助手从零生成一个完整的REST API接口（包含路由、控制器、数据模型）。完成后检查代码质量。'},{t:'优化生成的代码',h:'让AI分析你上一步生成的代码，找出性能瓶颈和安全问题，并给出优化方案。'},{t:'用AI编写单元测试',h:'让AI为你的API接口编写完整的单元测试，要求覆盖率>80%。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'AI代码审查最佳实践', desc:'用AI系统性地审查代码质量、安全性和性能', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查一段遗留代码',h:'给定一段遗留代码，用AI分析其中的代码坏味道、安全漏洞和性能问题。'},{t:'生成代码审查报告',h:'基于AI分析结果，生成一份结构化的代码审查报告，包含问题分级和修复建议。'},{t:'制定团队审查规范',h:'结合AI能力，草拟一份团队AI代码审查规范文档。'}] },
    {id:'dev3', title:'AI驱动的自动化测试', desc:'用AI生成、优化和维护测试用例，建立持续测试体系', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成测试用例',h:'选择一个项目模块，让AI分析代码并生成全面的测试用例（含正常、边界、异常场景）。'},{t:'分析测试覆盖率',h:'用AI分析当前测试覆盖率，识别未覆盖的代码路径。'},{t:'搭建自动化测试流水线',h:'用AI辅助搭建一个CI/CD中的自动化测试流水线配置。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'提示词工程进阶', desc:'从基础到高级，掌握角色设定、few-shot和链式推理技巧', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计角色提示词',h:'为"资深架构师"设计一套完整的角色提示词，用于代码评审场景。'},{t:'构建few-shot示例库',h:'收集或设计5个高质量的few-shot示例，用于常见编程场景。'},{t:'链式推理调试',h:'用chain-of-thought方式让AI逐步分析一个复杂bug，记录完整推理过程。'}] },
    {id:'dev5', title:'AI辅助技术文档生成', desc:'用AI高效生成和维护API文档、技术方案和知识库', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'从代码生成API文档',h:'选择项目中的一个模块，用AI从代码注释和函数签名生成完整的API文档。'},{t:'撰写技术方案文档',h:'用AI辅助撰写一份新功能的技术方案文档，包含架构图描述和实现路径。'}] },
    {id:'dev6', title:'AI安全与合规实践', desc:'识别AI代码安全风险，建立安全评估体系', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'审计AI生成的代码',h:'找一段AI生成的代码，从安全角度进行审计（注入、敏感信息泄露、权限等）。'},{t:'制定AI代码安全规范',h:'草拟一份团队AI代码安全审查清单和规范。'}], video:'ai_course_intro.mp4'}
  ],
  pm: [
    {id:'pm1', title:'AI辅助需求分析与洞察', desc:'用AI从用户反馈和数据中提取真实需求，写出高质量需求文档', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:2,w:0.1}], tasks:[{t:'AI分析用户反馈',h:'收集20条用户反馈，用AI分类聚类并提取核心需求。'},{t:'AI生成需求文档',h:'基于分析结果，用AI生成一份结构化的PRD文档。'},{t:'AI需求优先级排序',h:'用AI根据价值和可行性对需求进行优先级排序。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'pm2', title:'AI用户研究与数据分析', desc:'用AI高效完成用户调研和数据分析，发现隐藏的用户行为模式', type:'text', dur:'45分钟', skills:[{s:1,w:0.45},{s:2,w:0.3},{s:0,w:0.15},{s:4,w:0.1}],requires:['pm1'], tasks:[{t:'设计用户调研方案',h:'用AI辅助设计一份用户调研方案，包括问卷设计和访谈提纲。'},{t:'AI分析调研数据',h:'将调研数据输入AI，让AI分析用户行为模式和关键洞察。'},{t:'生成用户画像',h:'基于数据用AI生成3-5个典型用户画像。'}] },
    {id:'pm3', title:'AI数据驱动决策', desc:'从数据到洞察再到决策，AI全链路辅助', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:0,w:0.1}],requires:['pm2'], tasks:[{t:'搭建数据看板',h:'用AI辅助设计关键指标看板，定义核心产品指标。'},{t:'A/B测试分析',h:'用AI分析A/B测试结果，得出结论和行动建议。'},{t:'数据驱动的需求决策',h:'基于数据用AI生成产品迭代优先级决策建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'pm4', title:'AI原型与交互设计', desc:'用AI快速生成和迭代产品原型，提升设计效率', type:'text', dur:'30分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:1,w:0.1}],requires:['pm1'], tasks:[{t:'AI生成线框图',h:'描述一个功能需求，让AI生成详细的线框图描述。'},{t:'AI优化交互流程',h:'用AI分析一个交互流程，提出优化建议。'},{t:'AI生成设计规范',h:'用AI辅助生成一份产品设计规范和组件库说明。'}] },
    {id:'pm5', title:'AI竞品深度分析', desc:'用AI持续监控和分析竞品，及时调整产品策略', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:1,w:0.2},{s:2,w:0.15},{s:3,w:0.1}],requires:['pm1'], tasks:[{t:'AI构建竞品分析框架',h:'用AI设计一个竞品分析框架，包含维度、指标和数据源。'},{t:'AI深度竞品拆解',h:'选一个竞品，用AI做全面的功能、策略和用户体验拆解。'},{t:'AI生成策略建议',h:'基于竞品分析用AI生成产品差异化策略建议。'}] }
  ],
  // v154 岗位合并：市场营销 = 原「运营」5 门 + 原「销售」5 门 → 收敛为 6 门。
  // 合并原则：能同时服务「内容运营 / 增长投放 / 销售转化」三条线的留下并改写，
  // 只服务单条线的（社群运营、CRM 数据管理）并入相邻课，不再单独占位。
  // 课程类型一律 text —— 原 ops/sales 的 video 链接是 `bvid=BV1...` 占位，不给新岗位继承假链接。
  mkt: [
    {id:'mkt1', title:'AI 内容生产与多平台分发', desc:'从一个选题到多平台成稿，用 AI 搭出可复用、可归因的内容生产线', type:'text', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}], tasks:[
      {t:'建选题池',h:'把近 30 天目标人群讨论、竞品内容、站内搜索词一起给 AI，产出 10 个选题，每个标注目标人群、主卖点、预估点击理由，并说明为什么现在做。'},
      {t:'一稿多平台改写',h:'挑其中 1 个选题，让 AI 改写成小红书、公众号、短视频脚本三版。要求三版在结构、开头钩子、行动号召上明确不同，不能只换标题。'},
      {t:'内容效果归因',h:'三版上线后把曝光/点击/转化拉出来，让 AI 归因到「标题」「首图」「开头三句」三层，并给出下一轮具体改法。'}]},
    {id:'mkt2', title:'数据运营与增长分析', desc:'用 AI 拆漏斗、做归因，把运营数据变成可执行的调整动作', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:5,w:0.15}], tasks:[
      {t:'漏斗定位',h:'给定注册→激活→付费的漏斗数据，让 AI 找出流失最大的环节，并给出 3 个可验证假设，写明每个假设用什么数据能证伪。'},
      {t:'归因反证',h:'拿一份现有的渠道归因结论给 AI，让它做反证：哪些结论只是相关、不是因果，哪些数据缺失导致结论不可信。'},
      {t:'周报自动化',h:'把指标口径写进固定模板，让 AI 按同一口径产出周报。要求它主动标出异常项，人只复核异常，不重算全表。'}]},
    {id:'mkt3', title:'客户画像与用户洞察', desc:'从访谈与行为数据提炼真实需求，产出销售能直接用的画像', type:'text', dur:'40分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:0,w:0.1}], tasks:[
      {t:'访谈洞察提炼',h:'把 8 份真实访谈记录给 AI，产出「高频场景 / 真实动机 / 反对意见」三类结论，每条结论必须附受访者原话作为出处。'},
      {t:'画像成稿',h:'基于洞察产出 3 个客户画像，每个包含决策链角色、核心关注点、最常见的 3 条异议。'},
      {t:'画像校验',h:'拿画像去比对真实成单客户和流失客户，让 AI 指出画像哪里与事实不符，并说明该改哪一条假设。'}]},
    {id:'mkt4', title:'活动策划与投放', desc:'从创意到复盘，AI 覆盖全流程但关键判断留在人手上', type:'text', dur:'35分钟', skills:[{s:4,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:5,w:0.15}], tasks:[
      {t:'创意与可行性',h:'让 AI 出 5 个活动创意，逐条标注「预算 / 资源 / 合规」三项可行性，明确哪些创意在小预算下做不了。'},
      {t:'执行方案',h:'产出含时间线、资源清单、风险预案的执行方案。风险预案必须写明触发条件和止损动作。'},
      {t:'投放复盘',h:'把投放数据给 AI，让它区分问题出在「创意 / 渠道 / 人群」，并给出下一轮优先验证哪一项。'}]},
    {id:'mkt5', title:'销售话术与转化', desc:'把优秀销售的经验变成团队资产，让 AI 参与打磨但不代答', type:'text', dur:'45分钟', skills:[{s:3,w:0.55},{s:2,w:0.2},{s:0,w:0.15},{s:1,w:0.1}], tasks:[
      {t:'话术库建设',h:'把 Top 销售的 10 段真实对话给 AI，提炼「开场 / 挖需 / 报价 / 收口」四段式话术库，每段写明适用客户类型。'},
      {t:'异议处理',h:'收集最常见的 10 条异议，让 AI 产出「共情 → 澄清 → 证据 → 推进」四步应对，并标注哪一步最容易翻车。'},
      {t:'话术 A/B',h:'同一场景写两版话术，用真实通话结果对比转化率。要求说明差异是否显著，样本不够就明说不够。'}]},
    {id:'mkt6', title:'营销自动化工作流', desc:'把重复动作串成自动化流程，把人的时间留给判断和创意', type:'text', dur:'35分钟', skills:[{s:5,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}], requires:['mkt1','mkt2'], tasks:[
      {t:'流程诊断',h:'梳理现有营销动作，标出「高频 / 规则明确 / 可自动化」三段，说明哪一段不该自动化（涉及判断或客户情绪）。'},
      {t:'触发规则设计',h:'设计分层触发条件（行为 / 时间 / 标签三类），每条规则必须写明止损条件，避免打扰过度。'},
      {t:'上线监控',h:'自动化上线后盯触达量、转化率、退订率三个指标，让 AI 设定异常阈值并给出回滚判断。'}]}
  ],
  hr: [
    {id:'hr1', title:'AI简历智能筛选', desc:'用AI高效筛选和评估候选人，缩短招聘周期', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI简历匹配度评分',h:'用AI根据JD对10份简历进行打分和排序。'},{t:'AI候选人画像生成',h:'用AI从简历中提取候选人关键画像信息。'},{t:'AI筛选标准优化',h:'用AI分析历史招聘数据，优化简历筛选标准。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'AI岗位JD优化与发布', desc:'用AI写出精准吸引力的JD，提升招聘效果', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI JD分析优化',h:'拿一份现有JD让AI分析并给出优化建议。'},{t:'AI多版本JD生成',h:'为同一个岗位生成多个风格的JD版本。'},{t:'AI JD效果分析',h:'用AI分析JD投递数据，优化JD关键词和描述。'}] },
    {id:'hr3', title:'AI人才数据分析', desc:'用AI分析人才数据，支撑人才决策', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI人才结构分析',h:'用AI分析公司人才结构（年龄/职级/技能分布）。'},{t:'AI离职风险预测',h:'用AI分析员工数据预测离职风险。'},{t:'AI人才规划建议',h:'基于业务发展用AI生成人才需求规划。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'AI培训方案设计', desc:'用AI个性化设计员工培训方案，提升培训效果', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI培训需求分析',h:'用AI分析员工能力数据和业务需求，生成培训需求报告。'},{t:'AI个性化培训方案',h:'为不同岗位设计个性化AI技能培训方案。'},{t:'AI培训效果评估',h:'设计一套AI辅助的培训效果评估体系。'}] },
    {id:'hr5', title:'AI组织效能分析与优化', desc:'用AI诊断组织效能，推动持续优化', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI组织效能诊断',h:'用AI分析组织流程效率，找出瓶颈环节。'},{t:'AI组织优化建议',h:'基于诊断结果，让AI生成组织优化建议方案。'},{t:'AI人力效能看板',h:'设计一个人力效能数据看板的指标体系。'}] }
  ],
  // v154 岗位合并：财务与采购 = 原「财务」5 门 + 原「采购」5 门 → 收敛为 6 门。
  // 两者共享「数据口径 + 合规 + 流程」三层，「成本 / 比价 / 供应商评估」与「预算 / 核算」本就互相引用。
  fc: [
    {id:'fc1', title:'预算编制与滚动预测', desc:'用 AI 加速预算与预测，但口径和关键假设必须人来定', type:'text', dur:'40分钟', skills:[{s:0,w:0.5},{s:5,w:0.2},{s:1,w:0.2},{s:4,w:0.1}], tasks:[
      {t:'口径先行',h:'先写清收入、成本、费用的口径与关键假设，再让 AI 按该口径产出预算底稿。禁止跳过口径直接要数。'},
      {t:'多情景预测',h:'让 AI 产出乐观 / 中性 / 悲观三档预测，标注每一档的关键假设差异，说明哪一项假设最敏感。'},
      {t:'差异归因',h:'实际 vs 预算的差异，让 AI 归因到「量 / 价 / 结构」三类，人复核归因是否成立。'}]},
    {id:'fc2', title:'核算与报税自动化', desc:'把重复核算交给 AI，合规判断绝不外包', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:4,w:0.2},{s:2,w:0.1}], tasks:[
      {t:'凭证与科目归类',h:'让 AI 按既定科目表做凭证归类，人工抽查 10%。要求它把「拿不准」的单据单独列出，不要硬猜。'},
      {t:'报税资料准备',h:'整理进项/销项与差异说明，AI 起草说明稿，税务判断由人确认。AI 不得给出申报结论。'},
      {t:'异常检测',h:'让 AI 找出「金额跳变 / 科目错配 / 重复入账」三类异常，每条附上定位到的原始凭证号。'}]},
    {id:'fc3', title:'成本与比价分析', desc:'用 AI 做多维比价与成本拆解，把「便宜」变成「算得清」', type:'text', dur:'35分钟', skills:[{s:2,w:0.5},{s:3,w:0.2},{s:5,w:0.2},{s:0,w:0.1}], requires:['fc1'], tasks:[
      {t:'成本拆解',h:'把供应商报价拆到「材料 / 人工 / 制造费用 / 物流」四层，指出哪一层有谈判空间，并说明依据。'},
      {t:'多维比价',h:'同一物料 5 家供应商，按价格、账期、良率、交期四维打分。要求给出权重设置理由。'},
      {t:'总拥有成本',h:'让 AI 算 TCO，指出只看单价会导致什么误判，并举一个具体数字例子。'}]},
    {id:'fc4', title:'供应商评估与寻源', desc:'用 AI 建供应商画像与寻源清单，评估结论要能复核', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:5,w:0.1}], requires:['fc3'], tasks:[
      {t:'供应商画像',h:'基于公开信息和历史交付记录，产出「能力 / 风险 / 依赖度」三维画像，每条结论标注信息来源。'},
      {t:'寻源长名单',h:'按品类产出候选清单，标注每家的一票否决项（资质、产能、地域等）。'},
      {t:'风险评估',h:'让 AI 指出单一来源、产能集中、地缘风险三类隐患，并给出备选方案的方向。'}]},
    {id:'fc5', title:'采购与税务合规', desc:'让 AI 做合规初筛与疑点标注，不定性、不替代专业判断', type:'text', dur:'35分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:1,w:0.2},{s:0,w:0.1}], tasks:[
      {t:'合同条款初筛',h:'标出付款、交付、违约、知识产权四类条款的疑点。只标疑点，不给出「合法/违法」结论。'},
      {t:'三流一致核对',h:'让 AI 核对合同、发票、物流三流是否一致，列出所有不一致项及涉及的金额。'},
      {t:'疑点清单',h:'产出待专业确认的疑点清单，每条写明「为什么可疑」，不写「是否违规」。定性权在法务与税务。'}]},
    {id:'fc6', title:'经营分析与决策支持', desc:'从财务数据到经营建议，结论要能被业务听懂并执行', type:'text', dur:'40分钟', skills:[{s:5,w:0.5},{s:0,w:0.25},{s:2,w:0.15},{s:1,w:0.1}], requires:['fc1','fc2'], tasks:[
      {t:'指标口径统一',h:'定义 6 个核心经营指标的口径与计算方式，避免同名不同义（如「毛利率」是否含运费）。'},
      {t:'异常归因',h:'毛利下滑时，让 AI 拆成「售价 / 成本 / 产品结构」三项贡献度，用数字说明各占多少。'},
      {t:'决策建议',h:'把分析转成 3 条可执行建议，每条写明预期收益、需要谁配合、以及怎么验证是否奏效。'}]}
  ],
  legal: [
    {id:'legal1', title:'AI合同审查实战', desc:'用AI批量审查合同、定位风险条款、生成修改建议', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:1,w:0.3},{s:4,w:0.2}], tasks:[{t:'AI合同风险扫描',h:'给AI一份模拟合同，让它提取要素并按「对己方不利条款」清单逐项审查。'},{t:'AI批量合同检查',h:'设计AI批量扫描存量合同风险（知产归属/违约上限/自动续期）的方案。'},{t:'AI标准合同库构建',h:'用AI起草一份销售合同标准模板（含可配置条款）和使用说明。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'legal2', title:'AI法律检索与研究', desc:'用AI解析法规、映射业务、生成合规方案，快速吃透新规', type:'text', dur:'35分钟', skills:[{s:1,w:0.5},{s:0,w:0.3},{s:2,w:0.2}],requires:['legal1'], tasks:[{t:'AI法规解析',h:'上传一份法规原文，让AI梳理适用范围/核心义务/违规后果/生效时间。'},{t:'AI业务映射',h:'描述公司一项业务流程，让AI对照法规义务清单找合规差距。'},{t:'AI合规方案设计',h:'基于差距用AI生成整改方案（流程/合同/技术措施）并排优先级。'}] },
    {id:'legal3', title:'AI合规管理与风险防控', desc:'用AI量化合规风险、构建AI治理框架、主导公司AI合规', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.3},{s:3,w:0.2}],requires:['legal1'], tasks:[{t:'AI合规风险量化',h:'评估一个新市场（如东南亚）的合规风险，用AI输出风险矩阵。'},{t:'AI合规手册',h:'用AI从盘点/评估/治理/预案四步起草《公司AI合规手册》框架。'},{t:'AI监管检查材料',h:'用AI准备监管检查的合规自述报告初稿和追问预演。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'legal4', title:'AI知识产权管理', desc:'用AI管理专利/商标/版权，监控侵权与维权', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:4,w:0.3},{s:0,w:0.2}],requires:['legal2'], tasks:[{t:'AI知产台账构建',h:'设计AI批量登记专利/商标/版权并设置年费/续展提醒的方案。'},{t:'AI商标风险分析',h:'给AI一个拟注册商标，让它检索近似商标并评估注册风险。'},{t:'AI维权工作流',h:'用AI设计商标抢注应对工作流（检索→胜率评估→异议文书→时限管理）。'}] },
    {id:'legal5', title:'AI争议处理与法务数字化', desc:'用AI分析纠纷数据、设计法务数字化路线，从救火到预防', type:'text', dur:'35分钟', skills:[{s:5,w:0.5},{s:4,w:0.3},{s:0,w:0.2}],requires:['legal3'], tasks:[{t:'AI纠纷数据分析',h:'给AI一份历史纠纷数据，让它按合同类型/原因/结果统计并输出风险画像。'},{t:'AI法务周报自动化',h:'让AI生成脚本自动汇总合同审批/案件数据并生成法务周报。'},{t:'AI法务数字化规划',h:'用AI从线上化→自动化→智能化设计法务数字化三年路线图。'}] }
  ],
  // === AI 工具使用指南系列（v37，全岗位通用，追加至所有岗位课程列表） ===
  tools: [
    {id:'tool1', title:'AI工具指南：Cursor 从入门到精通', desc:'AI优先代码编辑器全指南：Chat对话、Composer多文件编辑与代码库上下文，编程效率倍增', type:'video', dur:'35分钟', skills:[{s:0,w:0.4},{s:2,w:0.3},{s:3,w:0.3}], tasks:[{t:'用Chat生成一个完整模块',h:'打开Cursor，用Chat模式描述一个小型工具模块的需求（如CSV解析器），生成代码并逐项审查质量。'},{t:'用Composer完成一次多文件重构',h:'选一个有2-3个文件的小项目，用Composer下达"把配置抽成独立模块"的指令，观察多文件同步修改的效果。'},{t:'建立你的Cursor规则文件',h:'为你的项目写一份 .cursorrules 规则文件，包含代码风格、目录结构和命名约定，测试规则对生成质量的影响。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'tool2', title:'AI工具指南：Claude 高效对话实战', desc:'掌握Claude长文档分析、Artifacts创作与提示词技巧，把对话式AI变成全能工作助手', type:'video', dur:'35分钟', skills:[{s:3,w:0.4},{s:0,w:0.3},{s:2,w:0.3}], tasks:[{t:'长文档结构化分析',h:'把一份3页以上的文档（产品方案/制度文件）发给Claude，让它输出：要点摘要、结构大纲、风险点和3条改进建议。'},{t:'生成一份可复用的提示词模板',h:'针对你岗位最高频的一项文书工作（周报/邮件/方案），设计一个结构化提示词模板，包含角色、任务、格式和约束。'},{t:'用Artifacts做一次小型创作',h:'让Claude用Artifacts生成一个交互HTML页面或结构化文档（如对比表/流程图），并迭代优化两轮。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'tool3', title:'AI工具指南：Notion AI 知识管理', desc:'用Notion AI自动整理会议纪要、提炼文档要点、生成知识库，打造团队第二大脑', type:'video', dur:'30分钟', skills:[{s:4,w:0.4},{s:3,w:0.3},{s:0,w:0.3}], tasks:[{t:'AI整理会议纪要',h:'将一份会议记录（或模拟记录）粘贴到Notion页面，用AI生成结构化纪要：决议、行动项、负责人和待确认问题。'},{t:'构建AI知识库页面',h:'在Notion里建一个团队知识库模板，用AI填充分类目录、常见问答和使用指南，形成可复用的页面结构。'},{t:'AI辅助写作一篇文档',h:'用Notion AI起草一篇工作文档（项目周报/制度说明）：先让AI生成大纲，再分节扩写，最后人工精修。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'tool4', title:'AI工具指南：Midjourney 视觉创作', desc:'从提示词结构到风格控制，掌握AI图像生成核心方法，为营销与设计产出专业视觉素材', type:'video', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.25},{s:2,w:0.25}], tasks:[{t:'生成你的第一组营销图',h:'为一个产品/活动写3条不同风格的Midjourney提示词（写实/插画/3D渲染），各生成4张图并对比效果。'},{t:'风格一致性控制',h:'用风格参考或固定种子做一组同风格的6张系列图（如同一IP的不同场景），检验风格一致性方法。'},{t:'建立提示词素材库',h:'整理一份岗位常用的提示词模板表：场景+主体+风格+参数，至少覆盖5类常用视觉需求。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'tool5', title:'AI工具指南：GitHub Copilot 编程助手', desc:'在VS Code/JetBrains中用好代码补全、Chat与上下文引用，安全合规地提升开发效率', type:'video', dur:'30分钟', skills:[{s:0,w:0.45},{s:3,w:0.3},{s:2,w:0.25}], tasks:[{t:'补全与对话两种模式对比',h:'在VS Code中分别用Tab补全和Copilot Chat完成同一个任务（如写一个校验函数），记录两种模式的效率差异。'},{t:'用Chat解释和重构遗留代码',h:'选一段你不熟悉的代码，让Copilot Chat解释其逻辑，再让它给出重构建议，人工验证建议的合理性。'},{t:'生成单元测试',h:'让Copilot为一个已有函数生成单元测试，覆盖正常/边界/异常场景，并补测它遗漏的用例。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'}
  ],
  // === PM 行业专属课程 ===
  mfg_pm: [
    {id:'mfg_pm1', title:'智能制造AI需求挖掘：从产线数据到产品决策', desc:'用AI分析MES/IoT/SCADA数据，从生产一线提取真实产品需求', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:2,w:0.1}], tasks:[{t:'AI分析产线停机的根因',h:'提供一段模拟的产线停机日志（含设备/工序/时长），用AI进行多维度根因分析并生成改进需求文档。'},{t:'从质检数据中发现产品优化点',h:'将质检缺陷数据输入AI，让它聚类缺陷类型，分析高频问题，输出产品改进建议。'},{t:'AI生成产线数字化需求PRD',h:'基于AI分析结果，撰写一份产线数字化转型的功能需求文档。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'mfg_pm2', title:'智能工厂用户研究与工业数据分析', desc:'用AI分析产线操作员/工艺工程师的行为数据，发现人机协作痛点', type:'text', dur:'40分钟', skills:[{s:1,w:0.45},{s:2,w:0.3},{s:0,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI操作员行为分析',h:'给出产线操作员的操作日志，用AI识别高频误操作和效率瓶颈。'},{t:'工艺参数优化建议',h:'将历史工艺参数和良率数据输入AI，分析参数组合与良率的关系。'},{t:'AI生成产线操作SOP建议',h:'基于分析结果，用AI生成优化后的标准操作流程文档。'}] },
    {id:'mfg_pm3', title:'工业AI数据驱动决策：良率·OEE·排产', desc:'用AI分析制造核心指标，从数据到决策全链路', type:'video', dur:'40分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:0,w:0.1}], tasks:[{t:'AI良率多维分析',h:'用AI分析良率数据（按产线/班次/物料批次），定位良率波动原因。'},{t:'OEE瓶颈识别',h:'将设备运行数据输入AI，计算OEE并识别可用率/性能/质量瓶颈。'},{t:'AI辅助排产优化',h:'描述产线约束条件（换线时间/产能/交期），让AI生成排产优化建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'mfg_pm4', title:'工业软件AI原型与数字孪生交互设计', desc:'用AI快速生成MES/SCADA/数字孪生界面的交互原型', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成产线看板原型',h:'描述产线管理需求（设备状态/产量/异常报警），让AI生成看板交互原型描述。'},{t:'数字孪生界面设计',h:'描述车间3D布局和设备信息，用AI生成数字孪生界面的交互方案。'},{t:'AI生成工业App交互规范',h:'用AI整理工业应用的交互设计规范和异常状态设计准则。'}] },
    {id:'mfg_pm5', title:'制造业AI竞品分析与技术路线规划', desc:'用AI监控工业4.0技术趋势，制定产品技术路线', type:'text', dur:'35分钟', skills:[{s:4,w:0.55},{s:1,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI工业4.0技术扫描',h:'用AI分析工业AI领域的最新技术动态和标杆案例。'},{t:'制造执行系统竞品分析',h:'选择3个主流MES产品，用AI做功能/技术/体验全维度对比。'},{t:'AI生成技术路线图',h:'基于竞品分析和技术趋势，用AI辅助生成产品12个月技术路线图。'}] }
  ],
  finance_pm: [
    {id:'fin_pm_m0', title:'导论：金融 PM 的 AI 机会与红线', desc:'6 类 AI 机会与 3 条红线——任何用法都不能越过的底线', type:'video', dur:'8 单元', dims:['strategy','security'], requires:[]},
    {id:'fin_pm_m1', title:'用 AI 做金融业务与监管洞察', desc:'监管信息源解读、竞品监控、市场扫描——把外部信号变成产品判断', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['fin_pm_m0']},
    {id:'fin_pm_m2', title:'AI 辅助需求与用户研究', desc:'访谈→洞察、千人画像聚类、用户分层与旅程地图', type:'video', dur:'8 单元', dims:['prompt','tools','data'], requires:['fin_pm_m0']},
    {id:'fin_pm_m3', title:'AI 辅助 PRD 与产品定义', desc:'一句话需求→结构化 PRD、多角色评审、含风控与埋点的完整 PRD', type:'video', dur:'8 单元', dims:['content','tools','dev'], requires:['fin_pm_m0']},
    {id:'fin_pm_m4', title:'AI 驱动数据分析与增长决策', desc:'指标口径、NL2SQL 边界、AB 实验设计与复盘', type:'video', dur:'8 单元', dims:['data','tools'], requires:['fin_pm_m0']},
    {id:'fin_pm_m5', title:'AI 嵌入研发协同与运营', desc:'模糊需求→验收用例、监控告警看板、线上事故复盘', type:'video', dur:'8 单元', dims:['workflow','dev'], requires:['fin_pm_m0']},
    {id:'fin_pm_m6', title:'金融合规与安全下的 AI 用法', desc:'数据分级、红线清单、监管报送与可解释', type:'video', dur:'8 单元', dims:['security'], requires:['fin_pm_m0']},
    {id:'fin_pm_m7', title:'综合实战：从 0 到 1 设计金融产品', desc:'立项→PRD→交付→评审→跨模块整合，带风控合规的完整全案', type:'video', dur:'8 单元', dims:['prompt','tools','data','content','dev','workflow','security','strategy'], requires:['fin_pm_m3','fin_pm_m5']}
  ],
  retail_pm: [
    {id:'retail_pm_m0', title:'导论：零售电商 PM 的 AI 机会与红线', desc:'6 类 AI 机会与 3 条红线——用户数据不出域、不替人决策、可解释可追溯', type:'video', dur:'8 单元', dims:['strategy','security'], requires:[]},
    {id:'retail_pm_m1', title:'AI 做市场与消费者洞察', desc:'评论聚类、信号趋势辨别、竞品监控——把外部信号变成产品判断', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['retail_pm_m0']},
    {id:'retail_pm_m2', title:'AI 需求与用户研究', desc:'购物路径流失、用户分群、复购归因、需求优先级', type:'video', dur:'8 单元', dims:['prompt','tools','data'], requires:['retail_pm_m0']},
    {id:'retail_pm_m3', title:'AI PRD 与产品定义', desc:'结构化 PRD、搜索改版、埋点设计、AB 实验', type:'video', dur:'8 单元', dims:['content','tools','dev'], requires:['retail_pm_m0']},
    {id:'retail_pm_m4', title:'AI 数据分析与增长决策', desc:'GMV 拆解、漏斗归因、NL2SQL 边界、增长看板', type:'video', dur:'8 单元', dims:['data','tools'], requires:['retail_pm_m0']},
    {id:'retail_pm_m5', title:'AI 研发协同与运营', desc:'验收用例、上线清单、营销自动化、流程编排', type:'video', dur:'8 单元', dims:['workflow','dev'], requires:['retail_pm_m0']},
    {id:'retail_pm_m6', title:'电商合规与安全下的 AI 用法', desc:'个保法分级、数据脱敏、反作弊、内容安全', type:'video', dur:'8 单元', dims:['security'], requires:['retail_pm_m0']},
    {id:'retail_pm_m7', title:'综合实战：从 0 到 1 设计电商产品', desc:'立项→PRD→交付→评审→跨模块整合，带合规的完整全案', type:'video', dur:'8 单元', dims:['prompt','tools','data','content','dev','workflow','security','strategy'], requires:['retail_pm_m3','retail_pm_m5']}
  ],
  // v276（B5）：制造 × 产品经理：课程实体 = 64 单元深版课（course_mfg_pm_deep.html）的 8 个模块。
  mfg_pm_deep: [
    {id:'mfg_pm_m0', title:'M0 导论：AI 产品经理在制造现场的位置', desc:'四本账、质检上线到停用、预测性维护变日报、工具数据栈与质检成本、向厂长要预算', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'mfg_pm_m1', title:'M1 行业洞察：智能制造到底在哪些环节赚钱', desc:'离散与流程两张地图、三条曲线、黑灯产线账单、预算拦截点、机会地图、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m2', title:'M2 需求与用户研究：车间里的人怎么想', desc:'三类用户、不打扰的访谈、4 小时跟班、质检员拒用五因、200 条抱怨聚类、工艺专家质疑', type:'video', dur:'8 单元', dims:['prompt','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能验收的需求', desc:'三张单、指标口径、视觉质检 PRD 评审、AI 排产、写质检 PRD、评审意见回填 v2、三方九问', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m4', title:'M4 数据与上市决策：工业数据怎么用才敢用', desc:'工业数据四坑、数据不出厂、良率归因、质检模型三个月、监控看板、人机对照、质量总监汇报', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m5', title:'M5 研发协同与交付：和 OT、IT、算法一起把东西搬上产线', desc:'工厂铁三角、PoC 到量产五段节奏、PoC 验收复盘、4 小时停机窗口、验收单、三档回滚', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m6', title:'M6 合规、安全与 AI 红线：工厂里什么不能碰', desc:'制造数据四道红线、功能安全与签字权限、配方外泄复盘、摄像头与员工三问、数据分级、责任链', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['mfg_pm_m0']},
    {id:'mfg_pm_m7', title:'M7 综合实战：从 0 到 1 交付一条 AI 产线', desc:'四阶段三道门、立项书五段、质检线 90 天全记录、没人用怎么救、投委会答辩、半年复盘', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['mfg_pm_m3','mfg_pm_m5']}
  ],
  // v276（B5）：互联网 × 产品经理：课程实体 = 64 单元深版课（course_internet_pm_deep.html）的 8 个模块。
  internet_pm_deep: [
    {id:'internet_pm_m0', title:'M0 导论：AI 产品经理在互联网的位置', desc:'平台里的三个位置、AI 四本账、推荐改版起落、增长实验变报表、工具数据栈、向 CEO 要实验平台', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'internet_pm_m1', title:'M1 行业洞察：平台的钱从哪来，AI 改哪一段', desc:'四种商业模式切入位、双边冷启动、AI 改版账单、AI 搜索改指标、机会地图、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['internet_pm_m0']},
    {id:'internet_pm_m2', title:'M2 需求与用户研究：从行为数据里读出真需求', desc:'三把尺、三种偏差、1 万评论到 5 条真需求、次留下滑归因链、RICE/KANO、增长负责人评审', type:'video', dur:'8 单元', dims:['data','content'], requires:['internet_pm_m0']},
    {id:'internet_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能评审、能回滚的需求', desc:'PRD 三件套、指标口径、推荐改版评审、AI 客服人机协同、写 AI 摘要 PRD、86 条反馈回填 v2', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['internet_pm_m0']},
    {id:'internet_pm_m4', title:'M4 数据分析与增长：让实验说话，让指标不打架', desc:'A/B 四件套、辛普森悖论与分群、显著提升复盘、次留/时长/多样性拉扯、六格看板、流失归因', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['internet_pm_m0']},
    {id:'internet_pm_m5', title:'M5 研发协同与运营：把功能送上线、送进用户手里', desc:'协作链五角色、灰度/A/B/四道门/三层回滚、大版本 24 小时、模型更新误杀复盘、上线检查单', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['internet_pm_m0']},
    {id:'internet_pm_m6', title:'M6 数据安全、合规与 AI 红线：平台不能碰什么', desc:'个人信息与内容合规四条高压线、算法推荐三可、生成内容越界复盘、训练数据三道关、审核四层', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['internet_pm_m0']},
    {id:'internet_pm_m7', title:'M7 综合实战：从 0 到 1 做一个 AI 功能', desc:'星澜 App「AI 摘要」贯穿：立项→PRD→灰度→上线→复盘，含指标口径、回滚与合规全案', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['internet_pm_m3','internet_pm_m5']}
  ],
  // v279（第 12 门课）：能源基建与公共 × 产品经理：课程实体 = 64 单元深版课（course_mega_pm_deep.html）的 8 个模块。
  mega_pm_deep: [
    {id:'mega_pm_m0', title:'M0 导论：AI 产品经理在能源基建与公共的位置', desc:'四本账、风电场巡检停用复盘、预测性维护变日报、工具数据栈与安全账、向投委会要预算', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'mega_pm_m1', title:'M1 行业洞察：能源基建与公共的钱和风险在哪些环节', desc:'电力/基建/政务公共四赛道、项目制多主体、机会地图、预算拦截点、成熟度自评', type:'video', dur:'8 单元', dims:['strategy','data'], requires:['mega_pm_m0']},
    {id:'mega_pm_m2', title:'M2 需求与用户研究：从班组、调度到窗口的真需求', desc:'三类用户+中间层、跟班五规矩、四小时变电站跟班、办件投诉五层归因、180 条抱怨聚类', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['mega_pm_m0']},
    {id:'mega_pm_m3', title:'M3 PRD 与产品定义：把「加个 AI」写成能验收、能担责的需求', desc:'三张单、漏报/误报口径、六页过会 PRD、政务人机协同三红线、评审意见回填 v2', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['mega_pm_m0']},
    {id:'mega_pm_m4', title:'M4 数据与决策：让孤岛、敏感、极端天气下的数据敢用、能用', desc:'四坑体检、分区分域与边缘、功率预测五环归因、巡检漂移与回滚、监控看板、人机对照', type:'video', dur:'8 单元', dims:['data','strategy'], requires:['mega_pm_m0']},
    {id:'mega_pm_m5', title:'M5 研发协同与交付：把多方协同和现场窗口管成可验收的里程碑', desc:'五方协同链、三级交付节奏、95% 验收之争、六小时窗口部署、里程碑与回滚预案', type:'video', dur:'8 单元', dims:['dev','workflow'], requires:['mega_pm_m0']},
    {id:'mega_pm_m6', title:'M6 合规、安全与红线：电力监控分区、测绘地理信息与安全生产签字权', desc:'三层分区、四道红线、AI 建议/人签字四段留痕、站内原图外传复盘、测绘与保密检查', type:'video', dur:'8 单元', dims:['security','workflow'], requires:['mega_pm_m0']},
    {id:'mega_pm_m7', title:'M7 综合实战：从 0 到 1 交付一个能源基建 AI 项目', desc:'四阶段三道门、一页立项书、90 天立项到试点、使用率 4% 救回、投委会答辩、半年复盘', type:'video', dur:'8 单元', dims:['workflow','strategy','data'], requires:['mega_pm_m3','mega_pm_m5']}
  ],
  newbie_graduate: [
    {id:'newbie_grad_m0', title:'M0 入职第一周：AI 能做什么、不能做什么', desc:'建立正确预期：AI 的能力边界、第一套工具箱与三条底线', type:'video', dur:'8 单元', dims:['prompt','tools','security'], requires:[]},
    {id:'newbie_grad_m1', title:'M1 写出第一句好用的提示词', desc:'四要素模板：你是谁、给谁看、做什么、要什么格式', type:'video', dur:'8 单元', dims:['prompt','content'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m2', title:'M2 用 AI 收集与整理信息', desc:'把"搜一圈"变成一份能直接用的情报简报', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m3', title:'M3 用 AI 写文档与做 PPT', desc:'从空白页到一套能汇报的 PPT 与可复用文档模板', type:'video', dur:'8 单元', dims:['content','tools'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m4', title:'M4 用 AI 处理数据与表格', desc:'乱表变干净、脏数变图表，口径说得清', type:'video', dur:'8 单元', dims:['data','tools'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m5', title:'M5 用 AI 开会、记纪要、跟任务', desc:'录音/聊天记录→结构化纪要+行动项，任务跟得动', type:'video', dur:'8 单元', dims:['content','workflow'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m6', title:'M6 用 AI 做图与做视频', desc:'不用会画画也能出岗位配图；30 秒口播视频零拍摄', type:'video', dur:'8 单元', dims:['content','tools'], requires:['newbie_grad_m0']},
    {id:'newbie_grad_m7', title:'M7 红线、合规与综合实战', desc:'数据安全红线、可追溯原则，拼出你的一周 AI 工作流', type:'video', dur:'8 单元', dims:['prompt','tools','data','content','dev','workflow','security','strategy'], requires:['newbie_grad_m1','newbie_grad_m2','newbie_grad_m3','newbie_grad_m4']}
  ],
  // v201 FDE 通道：课程实体 = course_fde_deep.html（js/course_fde_deep.v2.js）的 8 个模块 × 8 单元 = 64 单元。
  // ⚠️ title 必须与 js/course_fde_deep.v1.js 里 COURSE.modules[i].title 逐字一致，
  // 否则会出现「学习地图写 M3 进场、点进去却是另一章」的错位（历史踩过，见金融 PM 注释）。
  // 同样不追加通用「AI 工具指南」5 门 —— 它们在深版课里无法完成，会卡死成果测验解锁。
  fde: [
    {id:'fde_m0', title:'M0 认识 FDE：谁在真正推动 AI 落地', desc:'三方交付边界、真假 FDE 试金石、30 分钟首访深度演示、两种身份定位（含 2 场陪练）', type:'video', dur:'8 单元', dims:['strategy','workflow','security'], requires:[]},
    {id:'fde_m1', title:'M1 看懂工具箱：WorkBuddy 与 AI 产品矩阵', desc:'五个产品各管什么、Skill 与连接器、合同比对从 0 到可用、四层门槛（含 2 场陪练）', type:'video', dur:'8 单元', dims:['tools','workflow','strategy'], requires:['fde_m0']},
    {id:'fde_m2', title:'M2 AI 工程基本功：把要求写成能执行的东西', desc:'Prompt 规格五段、上下文分层、Harness 与 Loop、20 条评测集深度演示（含 2 场陪练）', type:'video', dur:'8 单元', dims:['prompt','dev','security'], requires:['fde_m0']},
    {id:'fde_m3', title:'M3 进场：挖真需求，破一线抵触', desc:'三层访谈逐句推演、隐性流程七格图、Demo 三句话、场景优先级（含 2 场陪练）', type:'video', dur:'8 单元', dims:['workflow','strategy','content'], requires:['fde_m0']},
    {id:'fde_m4', title:'M4 方案与搭建：把场景做成能跑的东西', desc:'三图选型、4 小时最小可用深度演示、RAG 切片溯源、人机分工三色（含 2 场陪练）', type:'video', dur:'8 单元', dims:['dev','data','workflow'], requires:['fde_m0']},
    {id:'fde_m5', title:'M5 交付：做成，且验得动', desc:'PEV 闭环、验收会全过程、成熟度 L0–L4、范围控制四纪律（含 2 场陪练）', type:'video', dur:'8 单元', dims:['workflow','strategy','content'], requires:['fde_m4']},
    {id:'fde_m6', title:'M6 沉淀：把经验变成组织资产', desc:'双向蒸馏、项目收尾蒸出 3 个 Skill、三态溯源与红线、成本曲线（含 2 场陪练）', type:'video', dur:'8 单元', dims:['content','strategy','workflow'], requires:['fde_m0']},
    {id:'fde_m7', title:'M7 安全治理与 12 周养成', desc:'三层约束与数据边界、三类护栏、结算审核端到端复盘、12 周四道 Gate（含 2 场陪练）', type:'video', dur:'8 单元', dims:['prompt','tools','data','content','dev','workflow','security','strategy'], requires:['fde_m2','fde_m4']}
  ],
  auto_pm: [
    {id:'auto_pm_m0', title:'M0 导论：AI 产品经理在车企的位置', desc:'三重身份（场景翻译官/需求守门人/签字人）、战略图拆需求清单、机会—红线对照表与 90 天路线', type:'video', dur:'8 单元', dims:['security','workflow'], requires:[]},
    {id:'auto_pm_m1', title:'M1 整车产品规划与市场洞察', desc:'竞品配置扫描、政策与供应链信号、细分市场机会判断——把外部信号变成车型决策', type:'video', dur:'8 单元', dims:['prompt','data'], requires:['auto_pm_m0']},
    {id:'auto_pm_m2', title:'M2 用户与场景研究（智能座舱深挖）', desc:'车主访谈→洞察、用车场景聚类、座舱功能优先级与旅程地图', type:'video', dur:'8 单元', dims:['prompt','tools','data'], requires:['auto_pm_m0']},
    {id:'auto_pm_m3', title:'M3 车端 PRD 与端云约束', desc:'车端 PRD 与互联网 PRD 的五处不同、端云分工与接口约定，含座舱 PRD 深度演示', type:'video', dur:'8 单元', dims:['content','dev','data'], requires:['auto_pm_m0']},
    {id:'auto_pm_m4', title:'M4 订单数据分析与上市决策', desc:'订单结构口径、NL2SQL 边界、上市节奏与产能-需求匹配', type:'video', dur:'8 单元', dims:['data','tools'], requires:['auto_pm_m0']},
    {id:'auto_pm_m5', title:'M5 供应链协同与研发交付', desc:'零部件需求→验收用例、变更影响评估、交付风险与监控看板', type:'video', dur:'8 单元', dims:['workflow','dev'], requires:['auto_pm_m0']},
    {id:'auto_pm_m6', title:'M6 车辆数据安全与合规下的 AI 用法', desc:'车联网数据分级、红线清单、可解释与审计追溯', type:'video', dur:'8 单元', dims:['security'], requires:['auto_pm_m0']},
    {id:'auto_pm_m7', title:'M7 综合实战：从 0 到 1 定义一款智能车型', desc:'立项→配置与定价→交付→评审全案，含数据合规', type:'video', dur:'8 单元', dims:['prompt','tools','data','content','dev','workflow','security','strategy'], requires:['auto_pm_m3','auto_pm_m5']}
  ],
  cpg_pm: [
    {id:'cpg_pm1', title:'快消品AI消费者洞察：社媒·评价·口碑', desc:'用AI从海量消费者反馈中提取产品创新信号', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:2,w:0.1}], tasks:[{t:'AI电商评论情感分析',h:'收集某品类100条电商评论，用AI做情感分析和需求聚类。'},{t:'社媒种草内容分析',h:'用AI分析小红书/抖音上的品类种草内容，提取消费者关注点排序。'},{t:'AI生成产品概念Brief',h:'基于消费者洞察，用AI生成3个新产品概念的详细Brief。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'cpg_pm2', title:'消费者行为研究与购买决策分析', desc:'用AI深入分析消费者购买路径，优化全链路体验', type:'text', dur:'40分钟', skills:[{s:1,w:0.45},{s:2,w:0.3},{s:0,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI购物路径分析',h:'用AI分析消费者从触达到购买的完整路径，识别流失节点。'},{t:'复购驱动因素挖掘',h:'分析复购用户的行为特征，用AI识别核心复购驱动因素。'},{t:'AI消费者分群与画像',h:'基于购买数据用AI生成消费者分群画像和差异化运营策略。'}] },
    {id:'cpg_pm3', title:'AI数据驱动的快消产品创新：成分·配方·趋势', desc:'用AI分析市场趋势和研发数据，驱动产品创新决策', type:'video', dur:'40分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:0,w:0.1}], tasks:[{t:'AI成分趋势分析',h:'用AI分析美妆/食品行业的成分趋势，识别上升和下降的成分关键词。'},{t:'竞品配方对标',h:'用AI对比竞品的产品配方表，分析差异化和机会点。'},{t:'AI生成产品创新方向建议',h:'综合趋势/竞品/消费者数据，用AI生成季度产品创新方向报告。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'cpg_pm4', title:'快消品AI内容创意与营销设计', desc:'用AI高效生成包装文案、广告素材和种草内容', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI包装文案生成',h:'描述产品卖点和品牌调性，让AI生成3套不同风格的包装文案。'},{t:'多渠道广告素材生产',h:'用AI将一个产品Brief生成适配抖音/小红书/电商详情页的多版本素材。'},{t:'AI种草内容策略',h:'用AI设计KOL/KOC内容矩阵，含选题方向+内容框架+效果预估。'}] },
    {id:'cpg_pm5', title:'快消竞品分析与市场份额监控', desc:'用AI自动化监控竞品动态和市场份额变化', type:'text', dur:'35分钟', skills:[{s:4,w:0.55},{s:1,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI竞品价格监控',h:'用AI分析主要竞品的定价策略和促销节奏，识别价格战信号。'},{t:'渠道表现分析',h:'用AI分析各渠道（电商/商超/便利店）的品类表现和增长机会。'},{t:'AI生成竞品月度报告',h:'建立AI自动化的竞品月度监控模板，包含新品/价格/营销/份额。'}] }
  ],
  // === 研发 × 行业 ===
  mfg_dev: [
    {id:'dev1', title:'智能工厂AI编程：MES/WMS/SCADA系统开发实战', desc:'用AI编程助手开发工业软件，从设备数据采集到产线控制', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成SCADA数据采集接口',h:'描述设备通信协议和数据格式，用AI生成完整的数据采集代码（含连接/解析/存储）。'},{t:'AI优化产线MES模块',h:'将现有MES代码输入AI，让它分析性能瓶颈并给出优化方案。'},{t:'用AI编写工业协议测试',h:'为Modbus/OPC UA接口生成完整的单元测试和异常场景覆盖。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'工业软件AI代码审查：安全·可靠·合规', desc:'用AI审查工业控制软件的代码质量，防止产线安全事故', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查PLC通信代码',h:'用AI审查设备通信层的代码，检查超时处理、重连机制、异常恢复。'},{t:'生成工业安全审查报告',h:'针对工业协议的安全性（中间人攻击/重放攻击防护），用AI生成审查报告。'}] },
    {id:'dev3', title:'工业AI自动化测试：HIL/SIL仿真验证', desc:'用AI生成工业软件测试用例，覆盖硬件在环和软件在环场景', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成HIL测试用例',h:'描述设备接口规范，让AI生成硬件在环测试用例。'},{t:'仿真环境搭建',h:'用AI辅助搭建SIL仿真环境配置和测试脚本。'},{t:'AI分析测试覆盖率',h:'用AI分析工业软件的测试覆盖率，补充边界条件测试。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'工业提示词工程：从设备协议到控制逻辑', desc:'掌握工业场景的提示词技巧，精准描述产线控制需求', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计工业控制提示词',h:'为"AGV调度算法"设计完整的角色和任务提示词。'},{t:'构建工业few-shot示例库',h:'收集5个工业场景的优质提示词示例（数据采集/控制/报警/报表/诊断）。'}] },
    {id:'dev5', title:'工业软件AI文档生成：从代码到运维手册', desc:'用AI为工业软件生成API文档、部署手册和故障排查指南', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'从协议代码生成API文档',h:'用AI从Modbus/OPC UA代码生成接口文档。'},{t:'AI生成故障排查手册',h:'让AI基于异常处理代码生成运维团队的故障排查指南。'}] },
    {id:'dev6', title:'工业AI安全与合规：等保·功能安全·数据保护', desc:'确保工业AI应用满足等保2.0和功能安全要求', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'审计工业AI代码',h:'从等保2.0角度审查工业AI代码的安全性。'},{t:'制定工业安全规范',h:'草拟工业AI代码安全审查清单和团队规范。'}], video:'ai_course_intro.mp4'}
  ],
  finance_dev: [
    {id:'dev1', title:'金融系统AI编程：交易·风控·账务核心开发', desc:'用AI辅助开发金融核心系统，从交易引擎到风控决策', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成交易接口',h:'描述金融交易接口需求（原子性/幂等性/一致性），用AI生成核心代码。'},{t:'AI优化账务系统',h:'用AI分析账务系统的并发瓶颈并提出无锁优化方案。'},{t:'用AI编写金融测试',h:'生成覆盖并发交易、金额精度、幂等性的完整测试用例。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'金融代码AI审查：资金安全零容忍', desc:'用AI审查金融代码的资金安全、并发安全和数据一致性', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查支付接口代码',h:'用AI逐项审查支付代码的资金安全、金额精度、幂等处理。'},{t:'生成金融安全审查报告',h:'按照金融行业安全标准生成代码审查报告。'}] },
    {id:'dev3', title:'金融AI自动化测试：压力·精度·一致性', desc:'用AI生成金融系统的压力测试和精度验证用例', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成压力测试',h:'用AI生成高并发交易场景的压力测试用例。'},{t:'精度测试设计',h:'针对金额计算精度，让AI设计边界条件测试。'},{t:'AI分析并发缺陷',h:'用AI分析代码中的并发竞争条件并生成修复方案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'金融提示词工程：交易·风控·合规代码生成', desc:'掌握金融场景的提示词技巧，精准生成合规代码', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计风控系统提示词',h:'为"实时风控决策引擎"设计提示词，含监管约束。'},{t:'金融few-shot示例',h:'构建金融代码生成的few-shot示例库。'}] },
    {id:'dev5', title:'金融系统AI文档：API·交割·合规', desc:'用AI为金融系统生成符合监管要求的完整文档', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'生成金融API文档',h:'用AI生成符合金融行业规范的API文档。'},{t:'合规文档生成',h:'让AI生成系统合规性说明和审计追踪文档。'}] },
    {id:'dev6', title:'金融AI安全合规：PCI-DSS·等保·数据保护', desc:'确保金融AI应用满足PCI-DSS和行业安全标准', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'金融安全审计',h:'从PCI-DSS角度审查AI代码的安全性。'},{t:'制定金融安全规范',h:'草拟团队金融代码安全审查清单。'}], video:'ai_course_intro.mp4'}
  ],
  auto_dev: [
    {id:'dev1', title:'车载AI编程：座舱·智驾·车联网系统开发', desc:'用AI开发车载软件，从HMI到自动驾驶感知算法', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成CAN总线通信代码',h:'描述CAN报文格式和通信需求，用AI生成数据采集和解析代码。'},{t:'AI优化感知算法',h:'用AI分析和优化计算机视觉算法的性能瓶颈。'},{t:'用AI编写车载测试',h:'生成覆盖传感器故障场景的完整测试用例。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'汽车软件AI审查：功能安全ISO26262', desc:'用AI审查车载软件的功能安全、实时性和可靠性', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查ADAS控制代码',h:'用AI按照ISO26262 ASIL要求审查控制代码安全。'},{t:'生成功能安全报告',h:'用AI生成符合ISO26262格式的代码审查报告。'}] },
    {id:'dev3', title:'车载AI测试：MIL/SIL/HIL全链路', desc:'用AI生成车载软件的多层次测试用例', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成MIL测试',h:'用AI为感知/规划/控制模块生成模型在环测试。'},{t:'HIL测试场景设计',h:'针对传感器故障和极端场景，让AI设计HIL测试。'},{t:'AI分析测试覆盖度',h:'用AI评估功能安全要求的测试覆盖率。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'车载场景提示词：感知·决策·控制', desc:'掌握自动驾驶场景的提示词技巧，精准描述算法需求', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计规划算法提示词',h:'为"城市NOA路径规划"设计完整的提示词。'},{t:'车载few-shot示例',h:'构建自动驾驶开发场景的提示词示例库。'}] },
    {id:'dev5', title:'车载软件AI文档：架构·接口·诊断', desc:'用AI为车载软件生成符合ASPICE的完整文档体系', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'生成软件架构文档',h:'用AI从代码生成符合ASPICE的架构文档。'},{t:'诊断文档生成',h:'让AI生成车载诊断协议和故障码说明文档。'}] },
    {id:'dev6', title:'车载AI安全合规：ISO21434·GDPR·数据保护', desc:'确保车载AI应用满足网络安全和数据保护法规', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'车载安全审计',h:'从ISO21434角度审查AI代码的网络安全。'},{t:'制定车载安全规范',h:'草拟团队车载AI安全审查清单。'}], video:'ai_course_intro.mp4'}
  ],
  cpg_dev: [
    {id:'dev1', title:'快消数字化AI编程：电商·供应链·会员系统', desc:'用AI开发快消数字化系统，从前端商城到后端供应链', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成电商API',h:'描述快消电商接口需求（商品/库存/订单/促销），用AI生成核心代码。'},{t:'AI优化供应链算法',h:'用AI分析库存预测和补货算法的优化空间。'},{t:'用AI编写电商测试',h:'生成覆盖秒杀/优惠叠加/库存扣减的完整测试。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'电商代码AI审查：高并发·数据一致性', desc:'用AI审查电商代码的并发安全、数据一致性和性能', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查秒杀系统代码',h:'用AI审查秒杀场景的并发控制、库存扣减、防超卖逻辑。'},{t:'生成电商安全报告',h:'用AI按电商安全标准生成代码审查报告。'}] },
    {id:'dev3', title:'电商AI测试：压测·数据对账·灰度验证', desc:'用AI生成电商系统的全链路测试用例', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成全链路压测',h:'用AI设计电商大促场景的压力测试方案。'},{t:'数据一致性测试',h:'针对订单/支付/库存三方对账，让AI设计测试。'},{t:'AI分析性能瓶颈',h:'用AI分析压测结果定位系统瓶颈。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'电商场景提示词：促销·推荐·物流', desc:'掌握电商系统的提示词技巧，精准描述业务需求', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计促销引擎提示词',h:'为"多级优惠叠加引擎"设计提示词。'},{t:'电商few-shot示例',h:'构建电商开发场景的提示词示例库。'}] },
    {id:'dev5', title:'电商系统AI文档：接口·运维·灾备', desc:'用AI为电商系统生成接口文档和运维手册', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'生成电商API文档',h:'用AI从代码生成完整的电商接口文档。'},{t:'生成灾备文档',h:'让AI基于系统架构生成灾备和故障恢复文档。'}] },
    {id:'dev6', title:'电商AI安全合规：支付安全·隐私保护·合规', desc:'确保电商AI应用满足支付安全和用户隐私保护要求', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'电商安全审计',h:'从PCI-DSS和个保法角度审查电商代码安全性。'},{t:'制定电商安全规范',h:'草拟团队电商AI安全审查清单。'}], video:'ai_course_intro.mp4'}
  ],
  // === 运营 × 行业 ===
  mfg_ops: [
    {id:'ops1', title:'工业品牌AI内容：白皮书·案例·展会物料', desc:'用AI为工业品牌生产B2B专业内容', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成技术白皮书',h:'将技术方案输入AI，生成结构化的行业白皮书。'},{t:'客户案例AI撰写',h:'用AI将客户项目数据转化为有说服力的案例故事。'},{t:'展会物料批量生产',h:'用AI一次性生成展会海报/折页/演讲PPT内容。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'工业数据运营：设备利用率·产能·交付', desc:'用AI分析工业运营数据，提升交付能力和客户满意度', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI设备利用率分析',h:'用AI分析设备运行数据，优化产能利用。'},{t:'交付周期优化',h:'用AI分析历史交付数据，预测并缩短交付周期。'}] },
    {id:'ops3', title:'工业展会AI策划：从展台到线索', desc:'用AI策划行业展会和线上线下活动', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI展会议题策划',h:'用AI分析行业热点，策划展会议题和演讲内容。'},{t:'AI活动执行方案',h:'用AI撰写展会和客户活动的执行方案。'},{t:'AI线索跟进策略',h:'用AI设计展会线索的分级跟进策略。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'工业客户分层运营：大客户·渠道·长尾', desc:'用AI实现工业客户的精细化分层和差异化运营', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI客户价值分层',h:'用AI按采购额/利润/潜力对客户分层。'},{t:'大客户专属运营',h:'为TOP客户设计个性化运营策略。'},{t:'AI渠道赋能',h:'用AI为经销商/代理商生成销售支持内容。'}] },
    {id:'ops5', title:'工业运营自动化：从询盘到交付', desc:'用AI搭建工业企业的端到端运营自动化流程', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI流程诊断',h:'分析从询盘到交付的全流程，识别自动化机会。'},{t:'自动化方案设计',h:'设计询盘自动回复和初步方案生成的AI流程。'}] }
  ],
  finance_ops: [
    {id:'ops1', title:'金融内容AI：产品介绍·投教·合规文案', desc:'用AI为金融产品生成合规又吸引力的内容', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成理财产品介绍',h:'在合规框架下用AI生成理财产品介绍页文案。'},{t:'投资者教育内容',h:'用AI生成通俗易懂的金融知识科普内容。'},{t:'合规营销话术',h:'用AI生成符合金融营销规范的推广话术。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'金融数据运营：用户活跃·转化·留存', desc:'用AI分析金融用户行为数据，提升转化和AUM', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI用户转化分析',h:'用AI分析从注册到首笔交易的转化漏斗。'},{t:'AUM增长策略',h:'用AI识别高AUM用户的成长路径并设计增长策略。'}] },
    {id:'ops3', title:'金融活动AI策划：营销·拉新·促活', desc:'用AI策划金融产品的拉新促活活动', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI理财节策划',h:'用AI策划理财节的活动主题和权益方案。'},{t:'活动效果预估',h:'用AI预估活动的参与率和转化率。'},{t:'活动复盘分析',h:'用AI分析活动数据并生成优化建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'金融用户分层运营：理财·信贷·支付', desc:'用AI实现不同金融产品的用户精细化运营', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI用户金融画像',h:'用AI综合交易/持仓/行为数据构建金融用户画像。'},{t:'差异化触达策略',h:'为不同金融需求用户设计差异化触达方案。'},{t:'AI智能推荐',h:'用AI设计"下一步最佳产品"的推荐策略。'}] },
    {id:'ops5', title:'金融运营自动化：营销·触达·服务', desc:'用AI搭建金融运营的自动化营销和服务流程', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI自动化营销',h:'设计基于用户行为的自动营销触发流程。'},{t:'智能客服流程',h:'设计AI智能客服的问题分级和转人工策略。'}] }
  ],
  auto_ops: [
    {id:'ops1', title:'汽车品牌AI内容：车评·试驾·口碑', desc:'用AI为汽车品牌生产多渠道的优质内容', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成车型介绍',h:'用AI基于车型参数生成专业又感性的车型介绍。'},{t:'试驾体验AI撰写',h:'用AI将试驾数据转化为有感染力的试驾报告。'},{t:'用户口碑内容策划',h:'用AI策划车主故事和UGC内容征集方案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'汽车数据运营：线索·试驾·转化', desc:'用AI分析汽车销售漏斗数据，提升线索转化率', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI线索质量分析',h:'用AI分析线索来源的质量和转化率。'},{t:'试驾转化优化',h:'用AI分析从预约试驾到下单的转化瓶颈。'}] },
    {id:'ops3', title:'汽车活动AI策划：车展·试驾会·发布会', desc:'用AI策划汽车行业线上线下活动', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI车展策划',h:'用AI策划车展的展台方案和互动体验设计。'},{t:'试驾会活动方案',h:'用AI设计新车型的试驾会活动流程。'},{t:'AI活动复盘',h:'用AI分析活动的线索获取和转化效果。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'汽车用户全生命周期运营', desc:'用AI实现从潜客到车主再到换购的全周期运营', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI用户阶段识别',h:'用AI识别用户所处的购车阶段（认知/考虑/决策）。'},{t:'全周期触达策略',h:'为不同阶段用户设计差异化的内容和触达策略。'},{t:'AI换购预警',h:'用AI基于车辆使用数据预测换购时机。'}] },
    {id:'ops5', title:'汽车营销自动化：DCC·CRM·呼叫中心', desc:'用AI搭建汽车行业的自动化营销体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI线索自动分配',h:'设计基于线索质量和销售能力的自动分配规则。'},{t:'自动化跟进流程',h:'设计从留资到试驾的自动化跟进SOP。'}] }
  ],
  cpg_ops: [
    {id:'ops1', title:'快消AI内容工厂：种草·直播·短视频', desc:'用AI打造快消品的高效内容生产线', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI种草内容批量生成',h:'用AI基于产品Brief生成小红书/抖音的批量种草内容。'},{t:'直播脚本AI撰写',h:'用AI生成快消品直播的全程脚本和卖点话术。'},{t:'短视频创意策划',h:'用AI策划月度短视频内容日历和创意方向。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'快消数据运营：GMV·ROI·复购', desc:'用AI分析快消电商数据，提升花钱效率', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI ROI分析',h:'用AI分析各渠道的投放ROI并优化预算分配。'},{t:'复购运营策略',h:'用AI分析复购数据设计会员和订阅策略。'}] },
    {id:'ops3', title:'快消活动AI策划：大促·联名·快闪', desc:'用AI策划快消品的营销活动和IP联名', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI大促活动策划',h:'用AI策划618/双11的全链路活动方案。'},{t:'联名IP筛选',h:'用AI分析IP与品牌匹配度和潜在ROI。'},{t:'AI活动效果分析',h:'用AI复盘活动数据并生成优化建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'快消用户精细化运营：会员·私域·DTC', desc:'用AI实现快消品用户的精细化分层和私域运营', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI会员体系设计',h:'用AI设计快消品牌的会员等级和权益体系。'},{t:'私域运营策略',h:'为企业微信/社群的私域用户设计个性化运营方案。'},{t:'AI DTC策略',h:'用AI设计DTC渠道的用户获取和留存策略。'}] },
    {id:'ops5', title:'快消运营自动化：投放·客服·履约', desc:'用AI搭建快消电商的自动化运营体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI智能投放',h:'设计基于ROI的自动投放调整规则。'},{t:'智能客服流程',h:'设计AI客服的自动问答和升级策略。'}] }
  ],
  // === 销售 × 行业 ===
  mfg_sales: [
    {id:'sales1', title:'工业大客户AI洞察：决策链·需求·预算', desc:'用AI深度分析制造业大客户的采购决策模型', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI客户决策链分析',h:'用AI分析大客户的组织架构和决策链，识别关键决策人。'},{t:'需求预判模型',h:'用AI基于客户行业和阶段预判潜在需求。'},{t:'AI预算分析',h:'用AI从公开信息推断客户的预算规模和采购周期。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'工业销售话术AI：技术型·方案型·价值型', desc:'用AI打磨工业品销售的三种话术体系', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI技术型话术',h:'针对技术决策人，生成技术参数和性能对比类话术。'},{t:'方案型话术优化',h:'用AI将产品功能转化为客户业务价值的故事线。'},{t:'AI价格谈判策略',h:'用AI分析典型价格异议并生成应对策略。'}] },
    {id:'sales3', title:'工业商机AI管理：项目·投标·赢单', desc:'用AI管理工业品销售的长周期复杂项目', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI项目阶段评估',h:'用AI分析项目所处阶段和推进概率。'},{t:'投标策略分析',h:'用AI分析招标文件和竞争对手可能的报价策略。'},{t:'AI赢单预测',h:'用AI基于历史数据预测项目成交概率。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'工业CRM数据AI挖掘：客户·项目·预测', desc:'用AI挖掘工业CRM数据，发现商机和风险', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:5,w:0.15}],requires:['sales1'], tasks:[{t:'AI客户健康度评分',h:'用AI从CRM数据中计算客户健康度和流失风险。'},{t:'交叉销售机会',h:'用AI分析已购产品和服务，发现交叉销售机会。'},{t:'AI销售预测',h:'用AI基于Pipeline数据做季度滚动预测。'}] },
    {id:'sales5', title:'工业客户会议AI：技术交流·高层拜访', desc:'用AI辅助工业销售的不同类型客户会议', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:5,w:0.2},{s:0,w:0.15},{s:1,w:0.15}],requires:['sales2'], tasks:[{t:'AI技术交流准备',h:'用AI生成技术交流的会议议程和演示大纲。'},{t:'AI会议纪要',h:'用AI将技术交流内容转化为结构化会议纪要。'},{t:'AI跟进方案',h:'用AI基于会议内容生成个性化的跟进计划。'}] }
  ],
  finance_sales: [
    {id:'sales1', title:'金融客户AI洞察：机构·高净值·企业', desc:'用AI深度分析金融行业不同客户群的需求', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI机构客户画像',h:'用AI分析银行/保险/券商等机构客户的业务需求。'},{t:'高净值客户洞察',h:'用AI分析高净值客户的资产配置偏好。'},{t:'AI企业客户需求',h:'用AI分析企业客户的融资/理财/风控需求。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'金融销售话术AI：合规·专业·信任', desc:'在合规框架下用AI打磨金融销售话术', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI合规话术生成',h:'在合规约束下用AI生成金融产品销售话术。'},{t:'风险揭示话术',h:'用AI生成既满足监管又让客户理解的风险揭示话术。'},{t:'AI异议处理',h:'针对"收益太低""风险太大"等常见异议生成应对。'}] },
    {id:'sales3', title:'金融商机AI管理：线索·转化·资产', desc:'用AI管理金融销售的商机漏斗和资产规模', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI商机评级',h:'用AI对金融销售线索进行多维度评级。'},{t:'AUM增长预测',h:'用AI预测客户资产规模增长潜力。'},{t:'AI商机优先级',h:'用AI按"金额×概率×时效"对商机排序。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'金融CRM数据AI：合规·隐私·价值', desc:'在合规前提下用AI挖掘金融CRM数据价值', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:5,w:0.15}],requires:['sales1'], tasks:[{t:'AI合规数据清洗',h:'在确保合规的前提下用AI清理和组织CRM数据。'},{t:'客户价值分析',h:'用AI按AUM/产品持有/活跃度评估客户价值。'},{t:'AI销售KPI分析',h:'用AI分析销售团队的转化效率和瓶颈。'}] },
    {id:'sales5', title:'金融客户会议AI：路演·尽调·签约', desc:'用AI辅助金融销售的专业会议和签约流程', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:5,w:0.2},{s:0,w:0.15},{s:1,w:0.15}],requires:['sales2'], tasks:[{t:'AI路演材料准备',h:'用AI生成针对特定客户的路演PPT和Q&A准备。'},{t:'尽调辅助',h:'用AI整理客户尽调所需的资料清单和回答要点。'},{t:'AI签约跟进',h:'用AI设计签约后的客户onboarding和持续跟进方案。'}] }
  ],
  auto_sales: [
    {id:'sales1', title:'汽车销售AI洞察：潜客·置换·增购', desc:'用AI深度分析汽车消费者的购车需求和行为', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI潜客画像',h:'用AI分析进店/留资客户的需求和购买力。'},{t:'置换需求识别',h:'用AI基于现有车辆数据分析客户的置换需求。'},{t:'AI增购预测',h:'用AI分析家庭结构和用车场景预测增购需求。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'汽车销售话术AI：体验·对比·成交', desc:'用AI打磨汽车销售的体验式话术和成交技巧', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI试驾话术',h:'用AI生成引导客户体验核心卖点的试驾话术。'},{t:'竞品对比话术',h:'用AI生成客观又有说服力的竞品对比话术。'},{t:'AI成交逼单',h:'用AI设计不同购买阶段的成交推进策略。'}] },
    {id:'sales3', title:'汽车商机AI管理：DCC·展厅·大客户', desc:'用AI管理多渠道的汽车销售商机', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI DCC线索管理',h:'用AI对线上线索进行分级和自动分配。'},{t:'展厅转化优化',h:'用AI分析展厅接待数据优化转化流程。'},{t:'AI大客户开发',h:'用AI识别有批量采购潜力的企业客户。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'汽车DMS数据AI：库存·周转·利润', desc:'用AI挖掘经销商管理系统的数据价值', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:5,w:0.15}],requires:['sales1'], tasks:[{t:'AI库存优化',h:'用AI分析库存结构和周转，优化进销存。'},{t:'利润分析',h:'用AI分析各车型和金融方案的利润贡献。'},{t:'AI客户维系',h:'用AI分析售后数据发现客户维系机会。'}] },
    {id:'sales5', title:'汽车客户跟进AI：试驾·交车·回访', desc:'用AI优化汽车销售的全周期客户跟进', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:5,w:0.2},{s:0,w:0.15},{s:1,w:0.15}],requires:['sales2'], tasks:[{t:'AI试驾跟进',h:'用AI生成试驾后的个性化跟进内容。'},{t:'交车体验设计',h:'用AI设计有仪式感的交车流程和后续关怀。'},{t:'AI回访策略',h:'用AI设计售后回访的时机/内容/话术。'}] }
  ],
  cpg_sales: [
    {id:'sales1', title:'快消渠道销售AI：商超·电商·经销商', desc:'用AI深度分析快消品的多渠道销售策略', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI渠道客户画像',h:'用AI分析不同渠道客户的采购偏好和谈判风格。'},{t:'经销商评估',h:'用AI分析经销商的覆盖能力和合作价值。'},{t:'AI采购需求预测',h:'用AI基于历史数据和市场趋势预测渠道采购需求。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'快消销售话术AI：卖点·促销·陈列', desc:'用AI打磨快消品B2B销售的谈判话术', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI卖点话术',h:'针对不同渠道采购，用AI生成差异化卖点话术。'},{t:'促销谈判策略',h:'用AI生成促销政策的话术和让步方案。'},{t:'AI陈列说服',h:'用AI生成关于货架/端架/堆头陈列价值的说服话术。'}] },
    {id:'sales3', title:'快消商机AI管理：新店·新品·新渠道', desc:'用AI发现和管理快消品渠道销售商机', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI新店发现',h:'用AI分析新开门店信息发现铺货机会。'},{t:'新品进场策略',h:'用AI规划新品在不同渠道的进场策略。'},{t:'AI渠道拓展',h:'用AI分析空白市场和新渠道的拓展优先级。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'快消渠道数据AI：铺货·动销·份额', desc:'用AI挖掘渠道销售数据的洞察', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:5,w:0.15}],requires:['sales1'], tasks:[{t:'AI铺货率分析',h:'用AI分析各区域/渠道的铺货率和缺货情况。'},{t:'动销监控',h:'用AI监控各SKU的动销表现和滞销预警。'},{t:'AI份额估算',h:'用AI基于POS数据估算市场份额变化。'}] },
    {id:'sales5', title:'快消客户会议AI：年度谈判·新品推荐', desc:'用AI辅助快消销售的关键客户会议', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:5,w:0.2},{s:0,w:0.15},{s:1,w:0.15}],requires:['sales2'], tasks:[{t:'AI年度谈判准备',h:'用AI整理年度合作数据并生成谈判策略。'},{t:'新品推荐方案',h:'用AI生成针对特定渠道的新品推荐方案。'},{t:'AI跟进管理',h:'用AI管理多个客户的跟进节奏和内容。'}] }
  ],
  // === 人资 × 行业 ===
  mfg_hr: [
    {id:'hr1', title:'制造业AI招聘：技工·工程师·管理者', desc:'用AI高效筛选制造业不同层级的人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI技工简历筛选',h:'用AI根据技能证书和实操经验筛选蓝领简历。'},{t:'工程师评估',h:'用AI根据项目经验和技术栈评估工程师匹配度。'},{t:'AI筛选标准优化',h:'用AI分析制造业高绩效员工的简历共性。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'制造业JD AI优化：吸引工程师和技工', desc:'用AI写出吸引制造业人才的精准JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI工程师JD优化',h:'用AI优化JD突出技术挑战和成长空间。'},{t:'技工JD撰写',h:'用AI撰写突出稳定性和技能认可的蓝领JD。'},{t:'AI JD效果分析',h:'用AI分析不同JD的投递转化率。'}] },
    {id:'hr3', title:'制造业人才AI分析：技能·流失·继任', desc:'用AI分析制造业人才结构和离职风险', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI技能矩阵分析',h:'用AI分析工厂各岗位的技能分布和缺口。'},{t:'离职风险预测',h:'用AI分析制造业高离职率的岗位和原因。'},{t:'AI继任规划',h:'用AI基于人才数据生成关键岗位继任方案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'制造业AI培训：技能·安全·班组长', desc:'用AI设计制造业的分层培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI技能培训方案',h:'用AI设计产线操作员的技能提升培训。'},{t:'安全培训设计',h:'用AI生成基于行业事故案例的安全培训内容。'},{t:'AI班组长培养',h:'用AI设计一线管理者的领导力培训方案。'}] },
    {id:'hr5', title:'制造业组织AI效能：排班·人效·文化', desc:'用AI诊断制造业组织效能并推动优化', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI排班优化',h:'用AI分析产线排班的人效和加班合理性。'},{t:'人效分析',h:'用AI建立人均产值/人均产出等效能指标。'},{t:'AI组织诊断',h:'用AI分析制造业组织的沟通效率和决策瓶颈。'}] }
  ],
  finance_hr: [
    {id:'hr1', title:'金融业AI招聘：风控·技术·合规人才', desc:'用AI精准筛选金融行业的专业人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI风控人才筛选',h:'用AI根据风控经验和量化能力评估候选人。'},{t:'金融科技人才评估',h:'用AI评估候选人的FinTech项目经验。'},{t:'AI合规人才匹配',h:'用AI根据监管知识和合规经验筛选合规人才。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'金融JD AI优化：专业·合规·吸引力', desc:'在合规框架下用AI撰写金融行业的JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI合规JD撰写',h:'用AI撰写既合规又有吸引力的金融岗位JD。'},{t:'岗位资质要求',h:'用AI梳理各金融岗位的法定资质和加分项。'},{t:'AI JD数据分析',h:'用AI分析JD的关键词与投递质量的关系。'}] },
    {id:'hr3', title:'金融人才AI分析：持牌·认证·流动性', desc:'用AI分析金融行业的人才结构和流动趋势', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI持牌人才分析',h:'用AI分析持牌人才的分布和流动性。'},{t:'人才成本分析',h:'用AI分析各岗位的薪酬竞争力和人才获取成本。'},{t:'AI离职风险评估',h:'用AI基于行业流动数据评估关键人才流失风险。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'金融AI培训：合规·风控·财富管理', desc:'用AI设计金融行业的分条线培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI合规培训方案',h:'用AI设计基于最新监管要求的合规培训。'},{t:'风控培训设计',h:'用AI设计覆盖信用/市场/操作风险的培训。'},{t:'AI财富顾问培训',h:'用AI设计理财经理的产品和客户服务培训。'}] },
    {id:'hr5', title:'金融组织AI效能：考核·激励·文化', desc:'用AI诊断金融组织效能并设计激励机制', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI绩效考核优化',h:'用AI分析现有考核体系的有效性和公平性。'},{t:'激励机制设计',h:'用AI设计绩效与风险平衡的激励方案。'},{t:'AI组织健康诊断',h:'用AI评估金融组织的决策效率和风险文化。'}] }
  ],
  auto_hr: [
    {id:'hr1', title:'汽车业AI招聘：智驾·座舱·三电人才', desc:'用AI精准筛选汽车行业紧缺技术人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI智驾人才筛选',h:'用AI根据感知/规划/控制经验筛选智驾人才。'},{t:'三电人才评估',h:'用AI评估电池/电机/电控领域候选人的项目经验。'},{t:'AI跨界人才识别',h:'用AI从互联网/消费电子行业识别可跨界到汽车的人才。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'汽车JD AI优化：技术·创新·愿景', desc:'用AI撰写吸引顶尖汽车科技人才的JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI技术JD撰写',h:'用AI撰写突出技术挑战和创新机会的JD。'},{t:'雇主品牌JD',h:'用AI融入公司愿景和技术实力来增强JD吸引力。'},{t:'AI JD A/B测试',h:'用AI分析不同JD版本的人才投递数据。'}] },
    {id:'hr3', title:'汽车人才AI分析：稀缺·竞争·薪酬', desc:'用AI分析汽车行业的人才竞争态势', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI稀缺人才分析',h:'用AI分析智驾/座舱等稀缺岗位的人才池。'},{t:'薪酬竞争力',h:'用AI对标竞品的薪酬结构和挖角风险。'},{t:'AI人才规划',h:'用AI基于产品路线图生成人才需求规划。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'汽车AI培训：智驾·电动化·软件', desc:'用AI设计汽车新技术方向的人才培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI智驾培训',h:'用AI设计从L2到L4的智驾技术培训路径。'},{t:'软件转型培训',h:'用AI设计传统工程师向软件定义汽车转型的培训。'},{t:'AI新员工融入',h:'用AI设计新员工的技术和文化融入方案。'}] },
    {id:'hr5', title:'汽车组织AI效能：敏捷·创新·协同', desc:'用AI诊断汽车组织效能并推动敏捷转型', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI研发效能分析',h:'用AI分析软件和硬件团队的协作效率。'},{t:'敏捷转型诊断',h:'用AI评估组织向软件驱动转型的成熟度。'},{t:'AI组织优化',h:'用AI基于诊断结果设计组织优化方案。'}] }
  ],
  cpg_hr: [
    {id:'hr1', title:'快消业AI招聘：品牌·电商·供应链', desc:'用AI精准筛选快消行业的多元人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI品牌人才筛选',h:'用AI根据品牌操盘经验筛选品牌人才。'},{t:'电商人才评估',h:'用AI评估候选人的电商运营和投放能力。'},{t:'AI管培生筛选',h:'用AI设计管培生的潜力和文化匹配度评估。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'快消JD AI优化：创意·数据·执行', desc:'用AI撰写吸引快消新锐人才的JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI品牌JD撰写',h:'用AI撰写突出创意和消费者洞察的品牌JD。'},{t:'电商JD优化',h:'用AI撰写突出数据驱动和结果的电商岗位JD。'},{t:'AI校招JD',h:'用AI撰写吸引年轻人才的管培生JD。'}] },
    {id:'hr3', title:'快消人才AI分析：流动·梯队·成本', desc:'用AI分析快消行业的人才结构和流向', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI人才流动分析',h:'用AI分析快消行业的人才流动趋势和原因。'},{t:'人才梯队评估',h:'用AI评估各关键岗位的人才储备和准备度。'},{t:'AI人力成本分析',h:'用AI分析人力成本的行业对标和优化空间。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'快消AI培训：品牌力·数据力·渠道力', desc:'用AI设计快消行业的核心能力培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI品牌力培训',h:'用AI设计品牌定位/传播/创新的培训方案。'},{t:'数据力培训',h:'用AI设计电商数据分析和消费者洞察培训。'},{t:'AI新零售培训',h:'用AI设计O2O/社区团购/即时零售等新渠道培训。'}] },
    {id:'hr5', title:'快消组织AI效能：敏捷·协同·创新', desc:'用AI诊断快消组织效能并推动敏捷化', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI跨部门协同分析',h:'用AI分析品牌/电商/供应链的协作效率。'},{t:'创新效率评估',h:'用AI评估新品从概念到上市的平均周期。'},{t:'AI组织优化',h:'用AI设计适应快速市场变化的组织方案。'}] }
  ],
  // === 互联网 × 产品经理 ===
  internet_pm: [
    {id:'internet_pm1', title:'互联网AI用户洞察：电商·游戏·社交', desc:'用AI从评论/社区/行为数据中挖掘真实用户需求', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:2,w:0.1}], tasks:[{t:'AI电商评论需求挖掘',h:'收集某品类100条电商评论，用AI做情感分析和需求聚类，输出产品改进建议。'},{t:'游戏玩家痛点诊断',h:'用AI分析应用商店差评和社区反馈，识别玩家的核心痛点并按优先级排序。'},{t:'AI生成产品需求PRD',h:'基于用户洞察，用AI生成一份结构化的互联网产品需求文档。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'internet_pm2', title:'互联网用户研究与增长分析', desc:'用AI分析用户画像与增长漏斗，定位流失与增长机会', type:'text', dur:'40分钟', skills:[{s:1,w:0.45},{s:2,w:0.3},{s:0,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI用户分群画像',h:'基于注册/活跃/付费数据，用AI生成用户分群画像和差异化策略。'},{t:'增长漏斗诊断',h:'用AI分析AARRR漏斗各环节转化率，识别最大流失节点并归因。'},{t:'AI留存分析',h:'用AI分析留存曲线（按渠道/版本/行为分群），输出留存优化建议。'}] },
    {id:'internet_pm3', title:'AI数据驱动的互联网产品决策：DAU·转化·收入', desc:'用AI量化分析核心指标，让产品决策有数据支撑', type:'video', dur:'40分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:0,w:0.1}], tasks:[{t:'AI电商转化率诊断',h:'用AI分析商品详情→加购→支付的转化漏斗，定位转化瓶颈。'},{t:'游戏付费分析',h:'用AI分析玩家付费行为（首充/复充/月卡），设计付费点优化建议。'},{t:'AI功能上线效果评估',h:'用AI分析新功能上线前后的核心指标变化，给出放量/回滚建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'internet_pm4', title:'互联网产品AI原型与交互设计', desc:'用AI快速生成高保真原型描述与A/B实验方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成电商详情页原型',h:'描述商品信息和转化目标，让AI生成详情页的信息架构与交互原型描述。'},{t:'游戏新手引导设计',h:'用AI设计游戏新手引导的流程节点、奖励节奏和跳过策略。'},{t:'AI社交功能交互方案',h:'用AI设计社交新功能的交互流程，含防滥用和隐私保护设计。'}] },
    {id:'internet_pm5', title:'互联网竞品分析与AI战略洞察', desc:'用AI持续追踪竞品动态，制定AI时代的差异化产品战略', type:'text', dur:'35分钟', skills:[{s:4,w:0.55},{s:1,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI电商竞品定价监控',h:'用AI分析主要竞品的定价、促销和补贴节奏，识别竞争信号。'},{t:'游戏品类趋势分析',h:'用AI分析游戏榜单和品类趋势，识别上升品类和机会窗口。'},{t:'AI生成产品战略报告',h:'综合竞品/数据/行业趋势，用AI生成季度产品战略与AI应用路线图。'}] }
  ],
  // === 大型项目 × 产品经理 ===
  mega_pm: [
    {id:'mega_pm1', title:'大型项目AI需求洞察：能源·地产·政务', desc:'用AI分析招标文件/政策/现场数据，精准定义项目需求', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:1,w:0.2},{s:3,w:0.2},{s:2,w:0.1}], tasks:[{t:'AI招标文件需求分析',h:'上传一份招标文件，用AI提取核心需求、评分标准和技术壁垒。'},{t:'政策与行业趋势解读',h:'用AI解读最新能源/地产/政务政策，输出对项目立项的影响分析。'},{t:'AI生成项目需求文档',h:'基于分析结果，用AI生成一份大型项目的需求规格说明书框架。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'mega_pm2', title:'大型项目用户研究与场景分析', desc:'用AI分析一线人员/终端用户行为，发现项目真实痛点', type:'text', dur:'40分钟', skills:[{s:1,w:0.45},{s:2,w:0.3},{s:0,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI运维人员访谈分析',h:'将能源/基建运维人员的访谈记录输入AI，聚类痛点并量化优先级。'},{t:'购房/办事用户旅程分析',h:'用AI分析购房决策或政务办事的完整旅程，识别体验断点。'},{t:'AI生成场景需求清单',h:'基于用户研究，用AI生成场景化的功能需求清单和验收标准。'}] },
    {id:'mega_pm3', title:'AI数据驱动的项目决策：成本·进度·风险', desc:'用AI分析工程与运营数据，支撑项目全生命周期决策', type:'video', dur:'40分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:0,w:0.1}], tasks:[{t:'AI设备效率分析',h:'用AI分析风电/光伏/楼宇设备的运行数据，识别效率衰减和故障预警。'},{t:'地产去化与定价分析',h:'用AI分析项目去化率/竞品价格/客群数据，给出定价和推盘建议。'},{t:'AI项目风险预测',h:'用AI基于历史项目数据预测进度/成本/质量风险，输出预警报告。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'mega_pm4', title:'大型项目AI原型与方案设计', desc:'用AI快速生成监控平台/智慧社区/政务系统的方案与原型', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI生成能源监控平台原型',h:'描述电站监控需求（SCADA/报表/告警），让AI生成看板与交互原型描述。'},{t:'智慧社区方案设计',h:'用AI设计智慧社区的整体方案，含安防/物业/能耗子系统的集成架构。'},{t:'AI一网通办流程设计',h:'描述政务办事场景，用AI设计线上申办、审批、反馈的完整流程。'}] },
    {id:'mega_pm5', title:'大型项目竞品对标与战略规划', desc:'用AI对标行业标杆，制定差异化项目战略与双碳路线', type:'text', dur:'35分钟', skills:[{s:4,w:0.55},{s:1,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI行业技术路线对标',h:'用AI对比主流厂商在智慧能源/智慧城市的技术路线和案例。'},{t:'地产产品系对标',h:'用AI分析头部房企产品系/科技住宅配置，输出差异化定位建议。'},{t:'AI双碳战略报告',h:'用AI生成企业双碳战略与绿色化转型的路线图和实施建议。'}] }
  ],
  // === 研发 × 互联网 ===
  internet_dev: [
    {id:'dev1', title:'互联网高并发AI编程：电商·游戏·社交后端', desc:'用AI开发高并发互联网系统，从秒杀到推荐', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成秒杀接口',h:'描述秒杀场景的并发约束（库存/限购/防超卖），用AI生成核心代码。'},{t:'AI优化推荐服务',h:'用AI分析推荐系统的延迟和缓存策略，输出性能优化方案。'},{t:'用AI编写并发测试',h:'生成覆盖并发扣减、幂等、降级的完整测试用例。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'互联网代码AI审查：高并发·一致性·安全', desc:'用AI审查互联网代码的并发安全与数据一致性', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查支付/下单代码',h:'用AI审查下单链路的幂等、超时、分布式事务处理。'},{t:'生成安全审查报告',h:'用AI按互联网安全标准（OWASP）生成代码审查报告。'}] },
    {id:'dev3', title:'互联网AI测试：压测·全链路·灰度', desc:'用AI生成互联网系统的压测与全链路测试方案', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成大促压测方案',h:'用AI设计双11/大促场景的全链路压测方案。'},{t:'灰度发布策略设计',h:'用AI设计灰度发布的分流比例、监控指标和回滚方案。'},{t:'AI分析压测瓶颈',h:'用AI分析压测报告，定位数据库/缓存/消息队列瓶颈。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'互联网提示词工程：业务代码生成', desc:'掌握互联网业务场景的提示词技巧，精准生成高质量代码', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计交易系统提示词',h:'为"订单状态机"设计完整提示词，含并发和一致性约束。'},{t:'互联网few-shot示例库',h:'构建电商/游戏/社交场景的提示词示例库（接口/任务/算法/文档）。'}] },
    {id:'dev5', title:'互联网系统AI文档：API·运维·SLA', desc:'用AI为互联网系统生成接口文档、运维手册和故障预案', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'生成业务API文档',h:'用AI从代码生成完整的REST API文档（含示例和错误码）。'},{t:'AI生成故障预案',h:'让AI基于架构生成限流/降级/容灾的运维预案。'}] },
    {id:'dev6', title:'互联网AI安全合规：数据合规·反作弊·内容安全', desc:'确保互联网AI应用满足个保法与内容安全要求', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'数据合规审查',h:'从个保法/数据出境角度审查AI应用的数据处理流程。'},{t:'反作弊与内容安全方案',h:'用AI设计风控、反作弊和内容审核的技术方案。'}], video:'ai_course_intro.mp4'}
  ],
  // === 运营 × 互联网 ===
  internet_ops: [
    {id:'ops1', title:'互联网AI内容运营：种草·社区·短视频', desc:'用AI打造互联网产品的高效内容生产线', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI种草内容批量生成',h:'用AI基于产品卖点生成小红书/抖音的批量种草内容。'},{t:'社区话题策划',h:'用AI分析社区热帖，策划月度话题和互动活动。'},{t:'短视频脚本撰写',h:'用AI生成产品短视频的脚本、分镜和口播文案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'互联网数据运营：DAU·留存·GMV', desc:'用AI分析互联网核心指标，定位增长机会', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI DAU波动归因',h:'用AI分析DAU波动的渠道/版本/事件归因。'},{t:'留存优化策略',h:'用AI分析次日/7日/30日留存，定位流失关键动作。'},{t:'AI GMV增长分析',h:'用AI拆解GMV=流量×转化×客单，输出增长抓手。'}] },
    {id:'ops3', title:'互联网活动AI策划：大促·拉新·促活', desc:'用AI策划互联网增长活动的全链路方案', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI大促活动策划',h:'用AI策划618/双11的全链路活动方案（蓄水/爆发/返场）。'},{t:'拉新活动设计',h:'用AI设计裂变/拼团/邀请奖励的拉新活动机制。'},{t:'AI活动效果预估',h:'用AI预估活动参与率和ROI，输出风险预案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'互联网用户分层运营：RFM·生命周期', desc:'用AI实现互联网用户的精细化分层和个性化触达', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI RFM分层',h:'用AI基于最近消费/频次/金额对用户做RFM分层。'},{t:'生命周期策略设计',h:'为引入/成长/成熟/衰退期用户设计差异化触达策略。'},{t:'AI流失预警',h:'用AI识别高流失风险用户并生成挽回方案。'}] },
    {id:'ops5', title:'互联网运营自动化：投放·触达·客服', desc:'用AI搭建互联网运营的自动化体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI智能投放',h:'设计基于ROI的自动投放调价和素材轮换规则。'},{t:'自动化触达流程',h:'设计基于用户行为事件的自动触达（Push/短信/站内信）。'},{t:'智能客服流程',h:'设计AI客服的意图识别、自动应答和转人工策略。'}] }
  ],
  // === 销售 × 互联网 ===
  internet_sales: [
    {id:'sales1', title:'互联网商业化AI客户洞察：广告·电商·SaaS', desc:'用AI深度分析互联网商业化客户的决策模型', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI广告客户分析',h:'用AI分析广告主所在行业的投放趋势和预算结构。'},{t:'电商客户画像',h:'用AI基于公开数据构建电商客户画像和增长痛点。'},{t:'AI决策链梳理',h:'用AI识别大客户的组织架构和关键决策人。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'互联网销售话术AI：价值·数据·案例', desc:'用AI打磨互联网商业化销售的价值型话术', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI价值型话术',h:'用AI将产品能力转化为客户业务增长的价值故事线。'},{t:'数据案例包装',h:'用AI将成功案例数据转化为有说服力的销售素材。'},{t:'AI异议处理',h:'用AI生成价格/效果/竞品对比类异议的应对话术。'}] },
    {id:'sales3', title:'互联网商机AI管理：线索·打单·续费', desc:'用AI管理互联网商业化销售的全流程商机', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI线索评分',h:'用AI基于线索来源和行为数据评估商机质量。'},{t:'打单策略分析',h:'用AI分析客户阶段和竞对动态，输出赢单策略。'},{t:'AI续费预警',h:'用AI识别客户健康度下降信号，提前介入保续费。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'互联网客户成功AI运营', desc:'用AI驱动客户成功，提升使用深度和增购', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['sales2'], tasks:[{t:'AI健康度评估',h:'用AI基于使用数据评估客户健康度并输出干预建议。'},{t:'增购机会识别',h:'用AI分析客户使用缺口，识别增购/升级机会。'},{t:'AI客户旅程管理',h:'用AI设计客户从接入到标杆的全旅程运营SOP。'}] },
    {id:'sales5', title:'互联网销售自动化：CRM·跟进·预测', desc:'用AI搭建互联网销售团队的自动化体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['sales1','sales2'], tasks:[{t:'AI销售周报自动化',h:'用AI从CRM数据自动生成销售周报和复盘。'},{t:'跟进任务智能分配',h:'设计基于客户行为的跟进任务自动生成和分配规则。'},{t:'AI业绩预测',h:'用AI基于漏斗数据预测月度/季度业绩达成。'}] }
  ],
  // === 人资 × 互联网 ===
  internet_hr: [
    {id:'hr1', title:'互联网AI招聘：技术·产品·运营人才', desc:'用AI精准筛选互联网行业的高质量人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI技术人才筛选',h:'用AI根据技术栈/项目经历/开源贡献筛选研发候选人。'},{t:'AI产品运营评估',h:'用AI评估产品/运营候选人的数据思维和项目成果。'},{t:'AI大厂文化匹配',h:'用AI评估候选人与公司价值观和团队文化的匹配度。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'互联网JD AI优化：雇主品牌·成长·激励', desc:'用AI撰写吸引互联网优秀人才的JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI技术JD撰写',h:'用AI撰写突出技术挑战和成长空间的研发JD。'},{t:'雇主品牌包装',h:'用AI融入公司愿景、团队氛围和期权激励增强吸引力。'},{t:'AI JD效果分析',h:'用AI分析不同JD版本的投递量和质量差异。'}] },
    {id:'hr3', title:'互联网人才AI分析：流动·梯队·薪酬', desc:'用AI分析互联网行业的人才竞争态势', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI人才流动分析',h:'用AI分析互联网人才流向和跳槽驱动因素。'},{t:'技术梯队评估',h:'用AI评估各技术序列的人才梯队和继任准备度。'},{t:'AI薪酬对标',h:'用AI对标竞品的薪酬带宽和期权激励方案。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'互联网AI培训：技术·产品·领导力', desc:'用AI设计互联网行业的核心能力培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI技术培训设计',h:'用AI设计从初级到专家级的工程师成长培训路径。'},{t:'AI产品训练营',h:'用AI设计产品经理的数据/AI能力训练营方案。'},{t:'AI领导力发展',h:'用AI设计技术管理者的领导力发展项目。'}] },
    {id:'hr5', title:'互联网组织AI效能：OKR·协同·文化', desc:'用AI诊断互联网组织效能并驱动敏捷迭代', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI OKR质量评估',h:'用AI评估各团队OKR的对齐度和挑战性。'},{t:'跨团队协同分析',h:'用AI分析跨团队协作的数据流和阻塞点。'},{t:'AI组织效能报告',h:'用AI生成组织健康度和效能改进建议报告。'}] }
  ],
  // === 研发 × 大型项目 ===
  mega_dev: [
    {id:'dev1', title:'大型项目AI编程：能源监控·智慧工地·政务系统', desc:'用AI开发大型项目数字化系统，从数据采集到可视化', type:'video', dur:'45分钟', skills:[{s:0,w:0.45},{s:1,w:0.35},{s:2,w:0.2}],requires:['dev4'], tasks:[{t:'用AI生成SCADA采集接口',h:'描述电站/工地设备的通信协议和数据格式，用AI生成采集代码。'},{t:'AI优化可视化大屏',h:'用AI生成政务/能源大屏的数据接入和图表组件代码。'},{t:'用AI编写数据校验测试',h:'生成覆盖数据缺失/异常值/时区处理的测试用例。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev2', title:'大型项目代码AI审查：可靠·安全·可追溯', desc:'用AI审查项目系统的代码质量，保障交付可靠性', type:'text', dur:'30分钟', skills:[{s:1,w:0.45},{s:3,w:0.25},{s:0,w:0.2},{s:4,w:0.1}],requires:['dev1'], tasks:[{t:'审查数据链路代码',h:'用AI审查数据采集到存储链路的可靠性（断点续传/去重）。'},{t:'生成项目安全报告',h:'用AI按等保/信创要求生成代码审查报告。'}] },
    {id:'dev3', title:'大型项目AI测试：仿真·验收·灾备演练', desc:'用AI生成项目系统的测试用例和验收文档', type:'video', dur:'40分钟', skills:[{s:2,w:0.45},{s:0,w:0.3},{s:4,w:0.15},{s:3,w:0.1}],requires:['dev1'], tasks:[{t:'AI生成验收测试',h:'用AI根据需求文档生成覆盖功能/性能/安全项的验收测试。'},{t:'容灾演练方案',h:'用AI设计机房故障/断网/数据恢复的灾备演练脚本。'},{t:'AI分析测试覆盖',h:'用AI分析测试用例与需求追踪矩阵的覆盖率。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'dev4', title:'大型项目提示词工程：协议·数据·报表', desc:'掌握大型项目场景的提示词技巧，精准描述系统需求', type:'text', dur:'35分钟', skills:[{s:3,w:0.55},{s:0,w:0.2},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'设计设备接入提示词',h:'为"多协议设备接入网关"设计完整提示词。'},{t:'项目few-shot示例库',h:'构建能源/政务场景的提示词示例库（采集/报表/告警/审批）。'}] },
    {id:'dev5', title:'大型项目系统AI文档：可研·设计·验收', desc:'用AI为项目系统生成全生命周期文档', type:'text', dur:'25分钟', skills:[{s:4,w:0.5},{s:3,w:0.2},{s:0,w:0.2},{s:2,w:0.1}],requires:['dev1'], tasks:[{t:'生成系统设计文档',h:'用AI从代码生成系统架构设计和接口文档。'},{t:'AI生成验收手册',h:'让AI基于需求生成项目验收手册和用户操作指南。'}] },
    {id:'dev6', title:'大型项目AI安全合规：等保·信创·数据安全', desc:'确保项目系统满足等保2.0与信创要求', type:'video', dur:'30分钟', skills:[{s:5,w:0.55},{s:1,w:0.2},{s:0,w:0.15},{s:3,w:0.1}],requires:['dev2'], tasks:[{t:'等保测评自查',h:'从等保2.0角度审查项目系统的安全防护能力。'},{t:'信创适配评估',h:'用AI评估系统的国产化软硬件适配清单和改造方案。'}], video:'ai_course_intro.mp4'}
  ],
  // === 运营 × 大型项目 ===
  mega_ops: [
    {id:'ops1', title:'大型项目AI内容：投标·汇报·品牌', desc:'用AI生产投标文件、汇报材料和品牌内容', type:'video', dur:'45分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:1,w:0.1}], tasks:[{t:'AI投标文件辅助',h:'用AI基于技术方案生成投标文件的技术应答初稿。'},{t:'汇报材料生成',h:'用AI将项目数据转化为领导汇报PPT的内容大纲。'},{t:'AI品牌内容生产',h:'用AI生成企业宣传册/案例集/公众号文章。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops2', title:'大型项目数据运营：成本·进度·绩效', desc:'用AI分析项目运营数据，提升交付绩效', type:'text', dur:'40分钟', skills:[{s:1,w:0.5},{s:0,w:0.2},{s:2,w:0.15},{s:4,w:0.15}], tasks:[{t:'AI成本分析',h:'用AI分析项目成本结构，识别超支项和优化空间。'},{t:'进度偏差诊断',h:'用AI对比计划与实际进度，定位滞后环节。'},{t:'AI绩效看板',h:'用AI生成项目核心指标的自动分析看板。'}] },
    {id:'ops3', title:'大型项目活动AI策划：峰会·路演·发布', desc:'用AI策划行业峰会、技术路演和产品发布会', type:'video', dur:'35分钟', skills:[{s:2,w:0.45},{s:0,w:0.25},{s:1,w:0.15},{s:4,w:0.15}],requires:['ops1'], tasks:[{t:'AI峰会策划',h:'用AI策划行业峰会的议题、嘉宾和展区方案。'},{t:'产品发布会方案',h:'用AI设计产品发布会的流程、亮点和传播节奏。'},{t:'AI活动复盘',h:'用AI分析活动效果并生成改进建议。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'ops4', title:'大型项目客户分层运营：政府·大客户·生态', desc:'用AI实现项目客户的分层精细化运营', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:1,w:0.25},{s:0,w:0.15},{s:2,w:0.1}],requires:['ops2'], tasks:[{t:'AI客户价值分层',h:'用AI按项目规模/复购潜力/战略价值对客户分层。'},{t:'政企客户运营',h:'为政府/大客户设计专属的汇报和关系运营策略。'},{t:'AI生态伙伴赋能',h:'用AI为生态伙伴生成培训和支持内容。'}] },
    {id:'ops5', title:'大型项目运营自动化：流程·公文·协同', desc:'用AI搭建大型项目组织的自动化运营体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['ops1','ops2'], tasks:[{t:'AI公文初稿生成',h:'用AI生成通知/请示/会议纪要等公文初稿。'},{t:'流程自动化设计',h:'设计项目周报/审批/数据汇总的自动化流程。'},{t:'AI会议智能记录',h:'设计会议转写、待办提取和督办闭环流程。'}] }
  ],
  // === 销售 × 大型项目 ===
  mega_sales: [
    {id:'sales1', title:'大型项目大客户AI洞察：决策链·招标·预算', desc:'用AI深度分析政企大客户的采购决策模型', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:3,w:0.25},{s:1,w:0.15},{s:2,w:0.1}], tasks:[{t:'AI决策链分析',h:'用AI分析客户组织架构、决策链和关键决策人偏好。'},{t:'招标文件解读',h:'用AI提取招标文件的评分点、资质门槛和商务要求。'},{t:'AI预算与周期推断',h:'用AI从公开信息推断项目预算规模和采购时间表。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales2', title:'大型项目销售话术AI：方案·价值·风险', desc:'用AI打磨大型项目销售的三类核心话术', type:'text', dur:'45分钟', skills:[{s:1,w:0.55},{s:4,w:0.2},{s:0,w:0.15},{s:2,w:0.1}],requires:['sales1'], tasks:[{t:'AI方案型话术',h:'用AI将技术方案转化为客户业务价值的故事线。'},{t:'风险应对话术',h:'用AI预演客户在工期/成本/安全上的质疑并生成应对。'},{t:'AI投标答辩准备',h:'用AI模拟评标专家提问，生成答辩要点。'}] },
    {id:'sales3', title:'大型项目商机AI管理：投标·中标·交付', desc:'用AI管理大型项目的长周期销售流程', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:0,w:0.2},{s:3,w:0.2},{s:5,w:0.1}],requires:['sales1'], tasks:[{t:'AI项目阶段评估',h:'用AI分析项目所处阶段和推进概率。'},{t:'投标策略分析',h:'用AI分析竞争对手可能的报价和方案策略。'},{t:'AI交付风险预警',h:'用AI识别中标后交付环节的合同和履约风险。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'sales4', title:'大型项目生态AI协同运营', desc:'用AI管理设计院/集成商/供应商的生态协同', type:'text', dur:'30分钟', skills:[{s:3,w:0.5},{s:0,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['sales2'], tasks:[{t:'AI生态伙伴画像',h:'用AI梳理伙伴的资源能力和合作项目记录。'},{t:'联合打单策略',h:'用AI设计伙伴联合投标的分工和利益分配方案。'},{t:'AI生态活跃度分析',h:'用AI分析生态伙伴的合作活跃度和流失风险。'}] },
    {id:'sales5', title:'大型项目销售自动化：CRM·汇报·预测', desc:'用AI搭建大型项目销售团队的自动化体系', type:'text', dur:'30分钟', skills:[{s:4,w:0.55},{s:0,w:0.2},{s:1,w:0.15},{s:2,w:0.1}],requires:['sales1','sales2'], tasks:[{t:'AI项目周报自动生成',h:'用AI从CRM数据自动生成项目周报和进展分析。'},{t:'里程碑自动提醒',h:'设计投标/签约/回款关键节点的自动提醒流程。'},{t:'AI业绩预测',h:'用AI基于项目漏斗预测季度业绩和回款。'}] }
  ],
  // === 人资 × 大型项目 ===
  mega_hr: [
    {id:'hr1', title:'大型项目AI招聘：工程师·项目经理·技术工人', desc:'用AI精准筛选大型项目所需的多元人才', type:'video', dur:'40分钟', skills:[{s:0,w:0.5},{s:2,w:0.25},{s:3,w:0.15},{s:4,w:0.1}], tasks:[{t:'AI工程师筛选',h:'用AI根据项目经验（能源/地产/政务）筛选研发候选人。'},{t:'项目经理评估',h:'用AI评估项目经理的交付案例和团队管理能力。'},{t:'AI技能工人招聘',h:'用AI设计技术工人招聘的实操考核和评价标准。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr2', title:'大型项目JD AI优化：项目·平台·发展', desc:'用AI撰写吸引大型项目人才的JD', type:'text', dur:'30分钟', skills:[{s:1,w:0.55},{s:0,w:0.2},{s:2,w:0.15},{s:3,w:0.1}], tasks:[{t:'AI项目JD撰写',h:'用AI撰写突出项目规模和技术含量的JD。'},{t:'雇主品牌包装',h:'用AI融入央企/国企平台优势和职业稳定性。'},{t:'AI JD优化',h:'用AI分析JD关键词与简历匹配的优化空间。'}] },
    {id:'hr3', title:'大型项目人才AI分析：结构·流动·梯队', desc:'用AI分析大型项目组织的人才结构', type:'video', dur:'35分钟', skills:[{s:2,w:0.5},{s:1,w:0.2},{s:4,w:0.2},{s:5,w:0.1}],requires:['hr1'], tasks:[{t:'AI人才结构分析',h:'用AI分析项目组织的人才年龄/专业/资质结构。'},{t:'流失风险预警',h:'用AI识别核心岗位的流失风险并给出保留建议。'},{t:'AI梯队建设规划',h:'用AI基于项目需求规划关键岗位的继任梯队。'}], video:'https://player.bilibili.com/player.html?bvid=BV1...'},
    {id:'hr4', title:'大型项目AI培训：安全·技能·合规', desc:'用AI设计大型项目的安全与技能培训方案', type:'text', dur:'35分钟', skills:[{s:3,w:0.5},{s:2,w:0.2},{s:4,w:0.2},{s:1,w:0.1}],requires:['hr3'], tasks:[{t:'AI安全培训设计',h:'用AI设计覆盖施工现场/机房/数据的安全培训体系。'},{t:'技能提升计划',h:'用AI基于岗位能力模型设计个性化技能提升计划。'},{t:'AI合规培训',h:'用AI设计招投标/廉洁/数据合规的培训课程。'}] },
    {id:'hr5', title:'大型项目组织AI效能：协同·绩效·文化', desc:'用AI诊断大型项目组织的协同效能', type:'text', dur:'30分钟', skills:[{s:5,w:0.5},{s:2,w:0.25},{s:4,w:0.15},{s:0,w:0.1}],requires:['hr3'], tasks:[{t:'AI跨项目协同分析',h:'用AI分析多个项目团队间的资源调配和协作效率。'},{t:'绩效评估辅助',h:'用AI辅助设计项目制绩效评估的量化指标。'},{t:'AI组织效能报告',h:'用AI生成组织健康度和改进建议报告。'}] }
  ]
};

// v228 新策略：课程对外按能力命名（AI XX 实战 · …）。
// ⚠️ 不改 c.title —— 深版课 title 必须与 course_*.js 内 COURSE.modules[i].title 逐字一致，
// 否则学习地图深链 ?m=Mx 会错位。对齐方式：保留 title，仅新增 displayTitle 供列表展示。
(function(){
  var COURSE_BRAND = {
    mfg_pm:'AI 产品实战 · 制造进阶', finance_pm:'AI 产品实战 · 金融进阶',
    retail_pm:'AI 产品实战 · 零售进阶', auto_pm:'AI 产品实战 · 汽车进阶',
    cpg_pm:'AI 产品实战 · 快消进阶', newbie_graduate:'AI 通识实战', fde:'FDE 实战',
    mfg_pm_deep:'AI 产品实战 · 制造进阶', internet_pm_deep:'AI 产品实战 · 互联网进阶',
    mega_pm_deep:'AI 产品实战 · 能源基建与公共进阶'
  };
  Object.keys(COURSE_BRAND).forEach(function(g){
    (COURSES[g] || []).forEach(function(c){
      if (!c.displayTitle) {
        var mm = String(c.id || '').match(/_m(\d+)$/);
        c.displayTitle = COURSE_BRAND[g] + ' · ' + (mm ? 'M' + mm[1] + ' ' : '') + String(c.title || '').replace(/^M\d+\s*/, '');
      }
    });
  });
})();
function courseTitle(c) { return (c && c.displayTitle) || (c && c.title) || ''; }

// v266：深版课判定单一来源（入口 / 学习地图共用），避免两处口径分叉
function isDeepCourse(roleId, industryId) {
  roleId = resolveRole(roleId);
  if (roleId === 'dev' || roleId === 'mkt' || roleId === 'hr') return true;
  if (roleId === 'pm') return ['finance', 'auto', 'retail', 'mfg', 'internet', 'mega'].indexOf(industryId) >= 0;
  if (roleId === 'graduate' && industryId === 'newbie') return true;
  if (roleId === 'fde' && industryId === 'fde') return true;
  return false;
}

// Industry-aware course getter — tries role_industry key first, falls back to role
// 按 岗位×行业 取课程集合（学习地图 / 课程列表 / 学习计划 / 后台统计共用同一口径）
function courseListFor(roleId, industryId) {
  // v154：旧岗位 id 归一（ops→mkt / sales→mkt / fin→fc / po→fc），否则历史深链会拿到空课表
  roleId = resolveRole(roleId);
  // v231：研发统一按课程名直达 AI Coding 深版课（course_dev_deep.html），不再按行业分叉。
  // 无论从测评路径（industry=mfg 等）还是直接上课进入，role=dev 都拿到同一组 8 张模块卡。
  if (roleId === 'dev') return (COURSES.dev_deep || []).slice();
  // v245：市场运营统一按课程名直达 AI 营销实战深版课（course_mkt_deep.html），不按行业分叉。
  if (roleId === 'mkt') return (COURSES.mkt_deep || []).slice();
  // v246：人资统一按课程名直达 AI 人资实战深版课（course_hr_deep.html），不按行业分叉。
  // 注意：这里刻意不追加通用「AI 工具指南」5 门——它们在深版课内无法完成，会卡死「成果测验」解锁。
  if (roleId === 'hr') return (COURSES.hr_deep || []).slice();
  // 金融 × 产品经理：课程实体 = 64 单元深版课（course_finance_pm_deep.html）的 8 个模块。
  // 学习地图 / 课程列表 / 学习计划必须与该丰富课一一对应（点击带 ?m=Mx 深链定位模块），
  // 否则会出现「地图列通用产品课、点进去却是金融 PM 课」的错位。
  // 注意：这里也刻意不追加通用「AI 工具指南」5 门——它们在丰富课内无法完成，会卡死「成果测验」解锁。
  if (industryId === 'finance' && roleId === 'pm') return (COURSES.finance_pm || []).slice();
  // 智能汽车 × 产品经理：课程实体 = 深版 64 单元课（course_auto_ai_pm_deep.html）的 8 个模块。
  // 学习地图 / 课程列表 / 学习计划 / 后台统计须与该丰富课一一对应（点击带 ?m=Mx 深链定位模块），
  // 否则会出现「地图列通用产品课、点进去却是车企 PM 课」的错位；同样不追加通用 AI 工具指南。
  if (industryId === 'auto' && roleId === 'pm') return (COURSES.auto_pm || []).slice();
  // 零售电商 × 产品经理：课程实体 = 64 单元丰富课（course_retail_pm_deep.html）的 8 个模块。
  // 学习地图 / 课程列表 / 学习计划须与该丰富课一一对应（点击带 ?m=Mx 深链定位模块），
  // 否则会出现「地图列通用产品课、点进去却是零售 PM 课」的错位；同样不追加通用 AI 工具指南。
  if (industryId === 'retail' && roleId === 'pm') return (COURSES.retail_pm || []).slice();
  // v276（B5）制造 × 产品经理：课程实体 = 64 单元深版课（course_mfg_pm_deep.html）的 8 个模块。
  if (industryId === 'mfg' && roleId === 'pm') return (COURSES.mfg_pm_deep || []).slice();
  // v276（B5）互联网 × 产品经理：课程实体 = 64 单元深版课（course_internet_pm_deep.html）的 8 个模块。
  if (industryId === 'internet' && roleId === 'pm') return (COURSES.internet_pm_deep || []).slice();
  // v279（第 12 门课）：能源基建与公共 × 产品经理 = 64 单元深版课（course_mega_pm_deep.html）的 8 个模块。
  if (industryId === 'mega' && roleId === 'pm') return (COURSES.mega_pm_deep || []).slice();
  // 新人小白 × 应届生：课程实体 = 深版课（course_newbie_deep.html）的 8 个模块，
  // 学习地图/课程列表/学习计划须与该课一一对应（点击带 ?m=Mx 深链定位模块）。
  if (industryId === 'newbie' && roleId === 'graduate') return (COURSES.newbie_graduate || []).slice();
  // v201 FDE 通道：课程实体 = 深版课（course_fde_deep.html）的 8 个模块，64 单元（每模块两轮理解→演示→我要做→陪练）。
  // 学习地图 / 课程列表 / 学习计划须与该课一一对应（点击带 ?m=Mx 深链定位模块）。
  if (industryId === 'fde' && roleId === 'fde') return (COURSES.fde || []).slice();
  // v266：修复查找键方向 —— COURSES 里行业课以「行业_岗位」为键（mfg_pm / internet_pm 等），
  // 原来只试「岗位_行业」永远 miss，导致行业轻课统一回退到泛岗位课。
  var _cks = industryId ? [industryId + '_' + roleId, roleId + '_' + industryId] : [];
  var base = null;
  for (var _ci = 0; _ci < _cks.length; _ci++) {
    if (COURSES[_cks[_ci]]) { base = COURSES[_cks[_ci]]; break; }
  }
  if (!base) base = COURSES[roleId] || [];
  // v37: AI工具指南系列为全岗位通用课，追加到每个岗位的课程列表末尾
  return (COURSES.tools && COURSES.tools.length) ? base.concat(COURSES.tools) : base;
}

// Industry-aware course getter — tries role_industry key first, falls back to role
function getRoleCourses() {
  return courseListFor(S.role, S.industry);
}

// Normalize course skills to [{s:index, w:weight}] format (backward compatible)
function normalizeSkills(skills) {
  if (!skills || !skills.length) return [{s:0,w:1}];
  if (typeof skills[0] === 'object' && 's' in skills[0]) return skills;
  return skills.map(s => ({s, w:1.0}));
}

// Get primary skill index (highest weight)
function getPrimarySkillIdx(course) {
  const skills = normalizeSkills(course.skills);
  let best = skills[0];
  for (let i = 1; i < skills.length; i++) {
    if (skills[i].w > best.w) best = skills[i];
  }
  return best.s;
}

// 课程维度解析：优先用课程自带 dims（数组，多维度）/dim（单维度），否则回退到 role.dimKeys[skill] 的 legacy 路径
function courseDimKeys(course) {
  if (course.dims && course.dims.length) return course.dims;
  if (course.dim) return [course.dim];
  return null; // legacy：交由 dimKeys 映射
}

// Compute weighted composite score from the 8-dim result
function getCourseCompositeScore(course) {
  const result = S._quizResult;
  const dks = courseDimKeys(course);
  if (dks) {
    // v228：原取 min 会让「覆盖维度越多越容易拿低分」→ 8 维综合课永久排第一，
    // 与「先专项后综合」的学习顺序相反。改为短板为主 + 均值校正：弱维仍能触发必修，
    // 但不会因覆盖面广被误判为最紧急。
    let vals = [];
    dks.forEach(dk => {
      const v = dimValOf(dk, result);
      if (v != null) vals.push(v); // v259：未测维度（如新人 dev）不参与，避免被 0 分拖成必修
    });
    if (!vals.length) return 0;
    const lo = Math.min.apply(null, vals);
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    return Math.round((0.55 * lo + 0.45 * avg) * 100) / 100;
  }
  // legacy path（不破坏既有 PM/研发/运营等课程行为）
  const role = ROLES[S.role];
  const skills = normalizeSkills(course.skills);
  let totalW = 0, totalWS = 0;
  skills.forEach(sk => {
    const dimKey = (role && role.dimKeys && role.dimKeys[sk.s]) || null;
    let score = 0;
    if (dimKey && result && result.dimScores && result.dimScores[dimKey] !== undefined) {
      score = result.dimScores[dimKey];
    } else if (S.quizScores && S.quizScores[sk.s] !== undefined) {
      score = S.quizScores[sk.s];
    }
    totalW += sk.w;
    totalWS += score * sk.w;
  });
  return totalW > 0 ? totalWS / totalW : 0;
}

// Compute course priority factoring in: skill gap, industry weight, prerequisites
function getCoursePriority(course) {
  const compScore = getCourseCompositeScore(course);
  const basePriority = Math.max(0, 4 - compScore); // 0~4, higher = more urgent

  // Industry dimension multiplier: higher weight dims get more urgency when weak
  const weights = S._quizResult ? (S._quizResult.weights || getWeights(S.industry, S.role)) : getWeights(S.industry, S.role);
  // v228：多 dims 课程原先只按首维加权，行业权重错配。改为全维平均。
  const allDks = courseDimKeys(course) || [];
  let indBoost = 1.0, _wHit = 0, _wSum = 0;
  if (weights) {
    allDks.forEach(function(dk){
      if (weights[dk] !== undefined) { _wSum += 0.7 + (weights[dk] / 100) * 0.6; _wHit++; }
    });
    if (_wHit) indBoost = _wSum / _wHit;
  }

  // Prerequisite urgency: if prereq not done, boost this course
  let prereqBoost = 1.0;
  if (course.requires && course.requires.length) {
    const unmet = course.requires.filter(rid => !S.courseProgress[rid]?.done);
    if (unmet.length > 0) prereqBoost = 1.0 + unmet.length * 0.3;
  }

  // v55: 自评加权重（想学 / 短板对应的维度优先推荐）
  let selfBoost = 1.0;
  const sd = selfDimKeys();
  if (sd.size && allDks.some(function(dk){ return sd.has(dk); })) selfBoost = 1.3;
  // v228：compScore 已改为「短板+均值」，不再天然偏袒多维课，
  // 故移除 covCount 反向惩罚（它把 M7 结业实战课压到末位，惩罚强度随覆盖数指数上升）。
  // Combine: base priority × industry urgency × prereq factor × self factor
  return Math.round(basePriority * indBoost * prereqBoost * selfBoost * 100) / 100;
}

// Check if all prerequisites for a course are met
function prereqsMet(course) {
  if (!course.requires || !course.requires.length) return true;
  return course.requires.every(rid => S.courseProgress[rid]?.done);
}

// v55: 能力自评 → 学习地图结合。将自评「想学 / 短板」映射到 8 维，feed 进课程优先级与地图标记
const SELF_DIM_MAP = {
  '提示词': 'prompt', '提示': 'prompt',
  '数据': 'data', '分析': 'data',
  '内容创作': 'content', '文案': 'content', '设计': 'content', '视频': 'content',
  '编程': 'dev', '开发': 'dev',
  '工作流': 'workflow', 'Agent': 'workflow', 'RPA': 'workflow',
  '知识库': 'strategy', 'RAG': 'strategy', '结果判断': 'strategy',
  '安全合规': 'security', '安全': 'security', '合规': 'security'
};
function selfSelectedLabels() {
  const a = S._selfAnswers || [];
  let labels = [];
  [4, 5].forEach(i => { const x = a[i]; if (x && x.labels) labels = labels.concat(x.labels); }); // Q5 短板 + Q6 想学
  return labels;
}
function selfDimKeys() {
  const labels = selfSelectedLabels();
  const keys = new Set();
  labels.forEach(l => {
    Object.keys(SELF_DIM_MAP).forEach(k => { if (l && l.indexOf(k) >= 0) keys.add(SELF_DIM_MAP[k]); });
  });
  return keys;
}
function courseDimKey(course) {
  const dks = courseDimKeys(course);
  if (dks && dks.length) return dks[0];
  const role = ROLES[S.role];
  if (!role) return null;
  const skillIdx = getPrimarySkillIdx(course);
  return (role.dimKeys && role.dimKeys[skillIdx]) || null;
}

// v228：课程维度标签统一入口——深版课用 8 维中文名，浅课走 role.skills 兜底。
// 原两处直接用 role.skills[getPrimarySkillIdx(c)]，深版课无 skills 会恒取岗位第一个技能名。
function courseDimLabel(c) {
  const dks = courseDimKeys(c);
  if (dks && dks.length) {
    return dks.map(function(dk){ return (AI_DIMS[dk] && (AI_DIMS[dk].shortCn || AI_DIMS[dk].short)) || dk; }).join('·');
  }
  const role = ROLES[S.role];
  return (role && role.skills && role.skills[getPrimarySkillIdx(c)]) || '';
}

// 课程真实投入分钟数：64 单元课的 dur 形如「8 单元」，不能直接 parseInt
// 折算口径：每单元 8min 视频 + 4min 练习/陪练（与课程包 video.dur 一致）
function courseMinutes(course) {
  const d = String((course && course.dur) || '');
  const mUnit = d.match(/(\d+)\s*单元/);
  if (mUnit) return parseInt(mUnit[1], 10) * 12;
  const n = parseInt(d, 10);
  return isNaN(n) ? 30 : n + 10;
}
function isSelfRelated(course) {
  const sd = selfDimKeys();
  if (!sd.size) return false;
  const dk = courseDimKey(course);
  return !!(dk && sd.has(dk));
}

// ==================== COURSE CONTENT GENERATOR ====================
function getCourseContent(courseId) {
  // Industry-specific override check

  const CONTENTS = {
    // 研发
    dev1: { objectives:['掌握AI编程助手的核心能力，从简单补全到项目级架构','学会用AI生成完整的REST API接口和业务模块','理解如何通过渐进式提示优化AI代码质量'],
      concepts:[{t:'AI编程助手的工作原理',c:'AI编程助手基于大语言模型，通过分析代码上下文、注释和自然语言指令来生成代码。它理解代码结构、API调用模式和最佳实践，能够提供上下文感知的代码建议。核心机制包括：上下文窗口（分析前后代码）、提示工程（通过注释和命名引导生成）、多轮对话优化（逐步完善代码）。'},{t:'从补全到架构的思维跃迁',c:'多数开发者停留在"让AI补全一行代码"的阶段。真正的高效用法是：将AI视为结对编程伙伴。先描述需求→让AI生成方案→审查并细化→迭代优化。这要求你从"写代码的人"转变为"定义问题的人"，用清晰的规格描述代替手工编写。关键是学会分解问题：大需求拆成小模块，每个模块独立与AI交互。'}],
      steps:[{t:'第一步：建立清晰的上下文',d:'在开始编码前，用注释明确描述需求、输入输出格式、边界条件、性能要求。例如："// 需要实现一个用户注册接口，POST /api/register，接收username（3-20位字母数字）、password（8位以上，含大小写和数字）、email。返回JSON包含userId和token。需校验参数，密码需BCrypt加密存储。"'},{t:'第二步：分模块迭代生成',d:'不要试图让AI一次生成整个项目。采用"自顶向下"策略：先生成类型定义和接口→再生成核心业务逻辑→然后生成错误处理→最后生成测试。每步都在前一步基础上迭代。'},{t:'第三步：人工审查与定向优化',d:'AI生成的代码不是终点。检查：逻辑是否正确（特别是边界条件）、安全是否到位（输入验证、权限控制）、性能是否合理（N+1查询、内存泄漏）。发现问题后，用精准的提示词让AI针对性修复，而不是手动改代码——这样下次AI能生成更好的代码。'},{t:'第四步：沉淀团队提示词库',d:'将高频场景的优质提示词整理成团队知识库：API生成模板、数据库迁移模板、测试生成模板。统一团队的AI使用规范，提升整体效率。」'}],
      cases:[{s:'场景：新人接到一个"实现文件上传功能"的任务，第一次用AI',sol:'好的做法：先整理需求（支持哪些文件类型、最大大小、存储位置、是否需要缩略图、安全性要求），将这些信息写成详细的注释块，再让AI生成代码。结果：一次生成的代码就达到了80%完成度，剩下20%是业务特有的安全策略调整。'},{s:'场景：重构一个历史遗留的订单处理模块',sol:'策略：先让AI分析现有代码，生成重构方案（不直接改代码），人工确认方案后，再逐步让AI执行重构。每步review后继续。这样避免了AI不理解业务逻辑就乱改的风险。'}],
      tools:[{n:'GitHub Copilot',d:'IDE内置，代码补全和对话最强，支持VS Code/JetBrains'},{n:'Cursor',d:'AI-first编辑器，内置Chat和Composer，适合项目级开发'},{n:'Claude Code/Aider',d:'命令行AI编程，适合重构和批量修改'},{n:'Windsurf',d:'AI原生IDE，Context-aware代码生成'}],
      tips:['始终添加清晰的需求注释，AI产出的质量与输入质量正相关','分而治之：大需求拆小模块，逐个攻破','养成"先看方案再改代码"的习惯，不要盲目信任AI输出','团队应统一AI工具和提示词规范，形成协作标准','定期回顾AI生成的代码，总结经验优化提示词策略'],
      quizzes:[
        {triggerSlide:2, q:'AI编程助手实现"从补全到架构思维跃迁"的关键是？',opts:['让AI一次性生成整个项目','将AI视为结对编程伙伴，先描述需求再迭代优化','只让AI补全单行代码','完全信任AI输出不做审查'],ans:1, explain:'正确做法是将AI视作结对编程伙伴——先描述需求→让AI生成方案→审查并细化→迭代优化。关键是定义问题而非手工写代码。'},
        {triggerSlide:4, q:'使用AI生成代码后，以下哪项是必要的审查步骤？',opts:['直接部署，相信AI的代码','只检查语法是否正确','检查逻辑正确性、安全性、性能和边界条件','只看代码风格是否统一'],ans:2, explain:'AI生成的代码必须审查：逻辑是否正确（边界条件）、安全是否到位（输入验证、权限控制）、性能是否合理（N+1查询、内存泄漏）。'}
      ] },
    dev2: { objectives:['建立AI代码审查的系统方法论','学会用AI发现代码坏味道、安全漏洞和性能瓶颈','能生成结构化的代码审查报告并指导改进'],
      concepts:[{t:'AI代码审查的价值',c:'传统代码审查依赖审查者的经验和精力，容易遗漏隐蔽问题。AI代码审查可以系统性地扫描：命名规范、代码复杂度、安全漏洞、性能模式、API误用等。它不是替代人工审查，而是作为"第一道防线"，让人工审查聚焦在架构和业务逻辑层面。'},{t:'审查维度与标准',c:'AI代码审查应覆盖六个维度：安全性（注入、鉴权、敏感信息）、性能（N+1查询、内存泄漏、循环优化）、可维护性（圈复杂度、重复代码、注释质量）、正确性（边界条件、异常处理）、规范性（代码风格、API设计）、可测试性（依赖注入、职责分离）。'}],
      steps:[{t:'第一步：建立审查上下文',d:'提交代码审查时，给AI提供完整背景：这个PR解决了什么问题、涉及哪些模块、有什么特别需要注意的地方。提供PR的描述链接或文字。'},{t:'第二步：分维度系统审查',d:'不要一次性让AI审查所有维度。分轮进行：第一轮关注安全→第二轮关注性能→第三轮关注可维护性。每轮生成独立的问题清单，按严重程度分级。'},{t:'第三步：生成可执行的修复建议',d:'对于每个发现的问题，要求AI不仅指出问题，还生成具体的修复代码。包含"问题描述→影响范围→修复方案→修改后代码"。这样开发者可以直接应用。'},{t:'第四步：沉淀审查规范',d:'基于AI发现的问题模式，总结团队的代码规范文档。将高频问题加入lint规则，形成自动化检测。逐步减少同类问题重复出现。'}],
      cases:[{s:'场景：一个电商系统PR，涉及支付接口改造',sol:'审查指令示例："这是一个支付接口改造的PR，涉及资金安全，请重点审查：1)金额计算是否安全（防止浮点精度问题）；2)支付回调的幂等性处理；3)敏感数据是否脱敏；4)SQL是否有注入风险。对每个问题给出严重级别和修复代码。"'}],
      tools:[{n:'CodeRabbit',d:'AI代码审查机器人，自动审查PR并生成评论'},{n:'SonarQube+AI',d:'静态代码分析+AI智能化建议'},{n:'GitHub Copilot Chat',d:'在IDE中直接对PR进行对话式审查'}],
      tips:['审查不是找茬，是帮助团队写出更好的代码','永远不能让AI审查替代人工审查，尤其涉及业务逻辑','建立团队的审查维度checklist，AI和人工共用','审查报告要简明扼要，优先列出高严重性问题','定期复盘审查发现，优化开发规范'],
      quizzes:[
        {triggerSlide:2, q:'AI代码审查应覆盖哪些核心维度？',opts:['只需检查代码风格','安全性+性能+可维护性+正确性+规范性+可测试性','只关注安全漏洞','检查编译是否通过即可'],ans:1, explain:'AI代码审查应系统覆盖六维度：安全性（注入/鉴权）、性能（N+1/内存）、可维护性（复杂度/重复代码）、正确性（边界/异常）、规范性（风格/API设计）、可测试性。'}
      ] },
    dev3: { objectives:['掌握AI生成测试用例的系统方法','学会用AI分析测试覆盖率并补充用例','建立AI驱动的持续测试流程'],
      concepts:[{t:'AI在测试中的角色',c:'测试是AI最能产生价值的领域之一。AI可以：1)从代码逻辑自动推导测试场景（正常、边界、异常、并发）；2)根据覆盖率报告生成缺失的测试用例；3)维护测试代码（重构导致的测试更新）。这大大减少了编写测试的枯燥感，让开发者更愿意写测试。'},{t:'测试用例的完整性',c:'一个好的测试策略应覆盖：正向用例（happy path）、边界用例（极值、空值、零值）、异常用例（错误输入、网络超时、资源不足）、并发用例（多线程安全问题）。AI可以帮助系统性地生成这些用例，确保不遗漏任何维度。'}],
      steps:[{t:'第一步：让AI分析目标代码',d:'将要测试的代码输入AI，让它分析：函数签名和参数类型、业务逻辑分支、依赖的外部服务、可能的异常情况。AI会生成一个测试方案概述。'},{t:'第二步：生成测试用例矩阵',d:'基于分析结果，让AI生成测试用例矩阵。包含：用例ID、测试场景描述、输入参数、预期输出、覆盖的代码路径。人工review这个矩阵，补充AI未想到的业务场景。'},{t:'第三步：逐个生成测试代码',d:'按用例矩阵，逐个让AI生成测试代码。每个测试用例独立管理，方便后续维护。特别注意mock/stub外部依赖。'},{t:'第四步：CI集成与持续维护',d:'将测试集成到CI流水线。当代码变更导致测试失败时，让AI分析失败原因并建议修复方案。定期让AI扫描新增代码并生成对应测试。'}],
      cases:[{s:'场景：一个支付服务有几十个分支条件，手动写测试太耗时',sol:'将支付服务的核心代码和业务文档一起提供给AI，要求它生成完整的测试用例矩阵。AI识别出7个主流程分支和23个边界条件，生成了30个测试用例。人工review后发现还需要增加退款和重复支付的并发测试，补充后覆盖率达到92%。'}],
      tools:[{n:'Jest + Copilot',d:'JavaScript/TypeScript测试，AI辅助生成'},{n:'pytest + Claude/Cursor',d:'Python测试框架，AI生成pytest用例'},{n:'Playwright + AI',d:'E2E测试，AI生成浏览器操作脚本'}],
      tips:['先让AI生成测试方案，人工确认后再生成代码','测试数据和业务逻辑分离，提高可维护性','利用AI分析覆盖率报告，针对性地补充缺失用例','复杂业务场景必须人工review AI生成的测试','将测试生成整合到日常开发流程中，不是一次性任务'],
      quizzes:[
        {triggerSlide:2, q:'一个好的AI驱动测试策略应覆盖哪些用例类型？',opts:['只需覆盖正常路径(happy path)','正向+边界+异常+并发用例全覆盖','只测试最常用的功能','让AI随机生成测试'],ans:1, explain:'完整测试策略需覆盖：正向用例（正常场景）、边界用例（极值/空值/零值）、异常用例（错误输入/超时/资源不足）、并发用例（线程安全），AI可系统性生成这些用例。'}
      ] },
    dev4: { objectives:['掌握提示词工程的核心方法论','学会角色设定、few-shot和链式推理等高级技巧','建立个人和团队的提示词模板库'],
      concepts:[{t:'提示词工程的本质',c:'提示词工程（Prompt Engineering）不是"跟AI好好说话"，而是结构化地表达需求。核心要素：角色设定（告诉AI它是谁）、任务描述（要做什么）、输出格式（怎么呈现）、约束条件（不能做什么）、示例（few-shot，给出范例）。好的提示词能提升AI产出质量30-50%。'},{t:'链式思维推理',c:'Chain-of-Thought（CoT）是让AI"逐步思考"的技巧。不要直接问结果，而是要求AI"先分析问题→拆解步骤→逐步推理→得出结论"。例如调试复杂bug时："分析错误日志→列出可能原因→逐个排查→给出结论和修复方案"。这种分步推理大幅提升复杂问题的准确率。'},{t:'Few-shot学习',c:'给AI提供2-5个"输入→期望输出"的范例，AI会模仿范例的风格和结构。例如，给出3个代码审查的范例（问题→严重级别→修复方案），之后AI会按照相同格式输出。Few-shot的关键是范例要覆盖不同类型的场景。'}],
      steps:[{t:'第一步：定义AI角色',d:'清晰的角色设定至关重要。不只说"你是程序员"，而是"你是一位有15年经验的资深后端架构师，精通Java和分布式系统，重视代码质量和安全性"。越具体，AI的行为越符合预期。'},{t:'第二步：结构化任务描述',d:'用分点、标题、代码块等方式组织你的请求。例如："【任务】审查以下代码【关注点】1)SQL注入 2)并发安全 3)异常处理【输出格式】问题描述+严重级别+修复代码【代码】{...}"。结构化的请求减少歧义。'},{t:'第三步：设计Few-shot示例',d:'对于团队的重复性任务，设计标准化的few-shot示例。每个示例包含：输入场景→AI的正确输出。维护3-5个高质量示例覆盖不同情况。'},{t:'第四步：链式推理调试',d:'当问题复杂时，拆成多轮对话：第一轮让AI分析问题、第二轮制定方案、第三轮执行方案、第四轮验证结果。每轮基于前一轮的产出继续深入。'}],
      cases:[{s:'场景：一段复杂代码出现难以定位的内存泄漏',sol:'使用链式推理：第1轮"分析这段代码的内存分配模式"→AI识别出3个可疑点；第2轮"对可疑点1深入分析对象生命周期"→AI发现闭包未释放；第3轮"给出修复方案"→AI提供代码修复。这种分步方式比一次提问效果好几倍。'}],
      tools:[{n:'PromptPerfect',d:'提示词自动优化工具'},{n:'Anthropic Prompt Library',d:'官方提示词模板库'},{n:'Cursor Rules/Notion',d:'个人提示词知识库管理'}],
      tips:['角色设定是提示词最被低估的部分，花30秒写好角色','复杂问题一定用链式推理，拆成多步让AI思考','few-shot示例要精选，覆盖不同的失败和成功情况','建立团队提示词库，新人可以继承最佳实践','定期回顾哪些提示词效果好，哪些需要优化'],
      quizzes:[
        {triggerSlide:2, q:'Chain-of-Thought (CoT) 链式推理的核心技巧是？',opts:['一次问所有问题让AI回答','要求AI逐步分析→拆解→推理→得出结论','只用简短的问题','让AI自由发挥不设约束'],ans:1, explain:'CoT关键是让AI"逐步思考"——先分析问题→拆解步骤→逐步推理→得出结论。例如调试bug："分析错误日志→列出可能原因→逐个排查→给出结论和修复方案"。分步推理大幅提升复杂问题准确率。'}
      ] },
    dev5: { objectives:['学会用AI从代码自动生成API文档','掌握用AI撰写高质量技术方案的方法','建立团队AI文档生成规范和知识库管理'],
      concepts:[{t:'AI文档生成的价值',c:'文档是开发中被忽视最多的环节。AI改变了文档编写的成本结构：从"写文档要1小时"变成"审文档要10分钟"。关键转变：从代码生成文档→从需求生成方案→从变更生成更新记录。AI让文档可以像代码一样被持续维护。'},{t:'从代码到文档的自动化',c:'AI可以分析代码的注释、函数签名、类型定义，自动生成结构化的API文档。关键是：代码中的注释要规范、类型定义要完整、要有清晰的模块分层。投入写好注释，AI就能产出好的文档。'}],
      steps:[{t:'第一步：建立代码注释规范',d:'制定团队的注释标准：每个公共函数必须有JSDoc/docstring，包含参数说明、返回值、异常说明、使用示例。AI生成的文档质量完全取决于注释质量。'},{t:'第二步：AI生成API文档',d:'将代码模块和注释提供给AI，要求它按照OpenAPI/Swagger格式生成接口文档。包含：接口路径、请求方法、参数定义、响应格式、错误码、使用示例。'}],
      cases:[{s:'场景：新项目需要完整的技术方案文档',sol:'在需求分析后，将需求要点提供给AI，让它生成技术方案初稿。包含：架构设计、模块划分、技术选型理由、数据流设计、部署方案。人工review后补充业务特有部分。比从零写节省70%时间。'}],
      tools:[{n:'Swagger/OpenAPI + AI',d:'API文档标准+AI自动生成'},{n:'Storybook + AI',d:'组件文档+AI生成用例'},{n:'Notion AI/飞书智能文档',d:'技术方案协同编辑+AI辅助'}],
      tips:['注释是AI生成文档的原材料，垃圾进垃圾出','文档模板要统一，AI生成的文档才能保持一致风格','技术方案文档要包含选型理由，不只是架构图','定期让AI更新文档（代码变更后）','建立团队的文档review流程，AI生成+人工审核'],
      quizzes:[
        {triggerSlide:2, q:'AI生成API文档的质量取决于什么？',opts:['AI模型的能力', '代码中注释的规范性和完整性', '文档生成工具的版本', '项目的大小'],ans:1, explain:'AI生成文档的质量完全取决于代码注释的质量——规范的JSDoc/docstring、完整的类型定义、清晰的模块分层。垃圾进垃圾出。'},
        {triggerSlide:4, q:'用AI撰写技术方案文档时，最需要注意的是？',opts:['让AI全部写完直接提交', '包含技术选型理由，不只画架构图', '文档越长越好', '只写架构图不做文字说明'],ans:1, explain:'技术方案的关键是“为什么这么选”，不是“我们用了什么”。AI可以生成架构描述，但选型理由需要工程师的理解和判断。'}
      ],
       },
    dev6: { objectives:['识别AI生成代码中的安全风险类型','建立AI代码安全审查的标准流程','制定团队AI代码安全规范'],
      concepts:[{t:'AI代码的独特安全风险',c:'AI生成的代码可能引入传统开发中不常见的风险：1)训练数据中的不安全模式被复制；2)AI不了解你的安全策略（如特定的加密算法、权限模型）；3)AI可能生成看似正常但有细微漏洞的代码。这些风险要求我们建立专门的安全审查流程。'},{t:'安全审查清单',c:'AI代码安全审查需要覆盖：输入验证（注入攻击）、认证授权（权限绕过）、敏感数据处理（明文存储、日志泄露）、加密安全（弱算法、硬编码密钥）、依赖安全（过时库、已知漏洞）、配置安全（默认密码、调试模式）。每项都需要有明确的检查标准。'}],
      steps:[{t:'第一步：建立安全性审查基线',d:'制定AI代码安全检查清单，包含：SQL/NoSQL注入检查、XSS/CSRF防护、认证token管理、敏感信息（密码、密钥、个人信息）处理、加密算法选择、依赖版本检查。'},{t:'第二步：AI安全审查工作流',d:'将安全检查清单作为提示词输入AI，让它逐项审查代码。要求AI输出：风险点、风险等级、影响范围、修复建议、修复后的代码。人工对高风险项做二次review。'},{t:'第三步：代码安全规范落地',d:'基于AI发现的安全问题模式，制定团队安全编码规范。将高频安全问题加入CI检测流水线。对新生成的AI代码，自动运行安全扫描。'}],
      cases:[{s:'场景：AI生成了一个用户登录接口，审查发现密码用MD5加固定salt',sol:'正确做法：让AI改用bcrypt/argon2进行密码哈希，加随机salt。同时检查token生成是否使用加密安全的随机数，检查session管理是否存在会话固定攻击。这些安全细节AI在生成代码时可能忽略。'}],
      tools:[{n:'Snyk',d:'代码依赖安全扫描'},{n:'OWASP ZAP',d:'Web应用安全测试'},{n:'Semgrep',d:'自定义安全规则扫描'},{n:'Burp Suite',d:'专业Web安全测试工具'}],
      tips:['永远不要信任AI生成的代码的安全性','建立团队的安全审查checklist，含AI特有风险','敏感配置（密钥、密码）绝对不能硬编码','安全审查要成为代码合并的必要条件','定期更新安全规范，跟踪最新的AI安全风险'],
      quizzes:[
        {triggerSlide:2, q:'AI生成代码的安全审查应覆盖哪些维度？',opts:['只检查SQL注入', '输入验证+认证授权+敏感数据+加密安全+依赖安全+配置安全', '只检查编译是否通过', 'AI代码天然安全不需要审查'],ans:1, explain:'AI代码安全审查需要六维度覆盖：输入验证（注入攻击）、认证授权（权限绕过）、敏感数据（明文存储/日志泄露）、加密安全（弱算法）、依赖安全（过时库）、配置安全（默认密码）。'},
        {triggerSlide:4, q:'以下关于AI代码安全的最佳实践，哪个是正确的？',opts:['信任AI生成的代码安全性', '敏感配置可以硬编码在AI生成的代码中', '建立团队AI代码安全检查清单并纳入CI流水线', '安全审查只在上线前做一次'],ans:2, explain:'正确做法：建立AI代码安全检查清单→CI自动扫描→高风险项人工review→持续更新安全规范。敏感配置绝对不能硬编码，安全审查是持续过程。'}
      ],
       },

    // 产品
    pm1: { objectives:['学会用AI从海量用户反馈中提取真实需求','掌握用AI生成结构化PRD文档的方法','能基于数据和AI分析进行需求优先级排序'],
      concepts:[{t:'AI辅助需求挖掘的方法论',c:'产品经理的核心工作之一是"发现真正的需求"。传统方式依赖用户访谈和手动分析，效率低且容易受主观偏差影响。AI可以：批量分析用户反馈（评论、工单、NPS）→聚类相似问题→识别高频痛点→发现隐性需求→生成洞察报告。关键不是让AI替你决策，而是用AI减少信息处理的时间，让你有更多精力做判断。'},{t:'从反馈到PRD的转化',c:'AI可以将"用户说"转化为"需求描述"再转化为"功能规格"。流程：用户原话→AI提取核心诉求→AI判断是大需求/小优化/bug→AI生成需求背景和目标→AI撰写详细功能描述→人工review和补充业务上下文。'},{t:'需求优先级的系统化评估',c:'用AI做优先级排序不是让它"凭感觉"打分。要给AI一个评估框架（如RICE：Reach覆盖人数、Impact影响程度、Confidence信心指数、Effort投入成本），让AI基于数据和信息给每个需求打分，生成优先级矩阵。'}],
      steps:[{t:'第一步：收集并清洗用户反馈',d:'从多个渠道（客服系统、App评论、NPS反馈、用户访谈录音）收集原始反馈。用AI去除无效信息（纯情绪宣泄、重复内容），保留有实质性内容的反馈。'},{t:'第二步：AI聚类分析',d:'将清洗后的反馈提供给AI，要求它按主题聚类。例如：将所有关于"登录体验"的反馈归为一类，"支付流程"的归为另一类。AI会生成聚类结果和每类的典型用户语录。'},{t:'第三步：提取核心需求',d:'对每个聚类，让AI提取"用户真正的需求是什么"。区分表面需求（"我要更快"）和底层需求（"订单确认页加载超过3秒"）。AI会生成用户故事和需求背景。'},{t:'第四步：生成PRD',d:'基于确认的需求，让AI生成结构化PRD。包含：需求背景、用户故事、功能描述、交互逻辑、验收标准、影响评估。人工review后补充业务策略和排期信息。'}],
      cases:[{s:'场景：App收到了200条关于"搜索不好用"的反馈',sol:'将200条反馈输入AI，要求聚类分析。AI识别出4个子问题：搜索速度慢（35%）、结果不相关（30%）、无法按类别筛选（20%）、历史搜索无法清除（15%）。每个子问题都给出了3-5条典型用户语录。PM据此制定分阶段优化计划。'}],
      tools:[{n:'ChatGPT/Claude',d:'需求分析和PRD生成'},{n:'Notion AI',d:'需求文档协同和AI写作'},{n:'飞书智能文档',d:'PRD模板+AI辅助'}],
      tips:['反馈分析要区分"高频问题"和"高价值问题"，两者不总一致','AI生成的需求背景需要人工核实——用户的表述和真实需求可能有差距','PRD要有验收标准，AI可以帮助生成但需要PM确认','需求优先级评估要结合业务战略，AI提供数据参考而非最终决策','定期让AI分析需求趋势，发现产品演进方向'],
      quizzes:[
        {triggerSlide:2, q:'用AI做需求挖掘时，从"用户说"到"功能规格"的正确转化流程是？',opts:['直接让AI写PRD','用户原话→AI提取核心诉求→判断需求类型→AI生成功能描述→人工review','跳过用户反馈直接设计','只做关键词统计'],ans:1, explain:'完整流程：用户原话→AI提取核心诉求→AI判断是大需求/小优化/bug→AI生成需求背景和目标→AI撰写详细功能描述→人工review补充业务上下文。每个环节都需要AI辅助+人工判断。'},
        {triggerSlide:4, q:'用RICE框架做需求优先级排序时，AI最适合辅助哪个环节？',opts:['替PM做最终决策','基于数据和信息为每个需求打分，生成优先级矩阵','忽略投入成本只看影响力','只做排序不做解释'],ans:1, explain:'AI按RICE框架（Reach覆盖/Impact影响/Confidence信心/Effort成本）为每个需求打分，生成优先级矩阵。但最终决策要结合业务战略和团队判断——AI提供数据参考而非替你做决定。'}
      ] },
    pm2: { objectives:['用AI设计高效的用研方案','学会用AI分析调研数据并提取洞察','能基于AI分析生成精准的用户画像'],
      concepts:[{t:'AI如何赋能用户研究',c:'传统用户研究面临三大难题：样本量有限（每次调研只能覆盖部分用户）、分析耗时长（从数据到洞察需要数天）、洞察碎片化（不同研究之间的关联难以发现）。AI的优势在于：快速处理大量非结构化数据（文本、语音）、发现数据中的隐性模式、跨越不同研究形成全局洞察。'},{t:'用户画像的AI构建方法',c:'AI构建用户画像不是凭空想象，而是基于真实数据：行为日志→用户分群→特征提取→画像生成→验证迭代。AI可以分析用户的行为数据（点击、购买、留存），识别出不同的行为模式，再结合调研数据丰富画像的社会属性（动机、偏好、痛点）。'}],
      steps:[{t:'第一步：设计调研方案',d:'告诉AI你的调研目标（了解某功能的使用障碍），让它生成方案：调研方法建议（问卷/访谈/可用性测试）、问卷问题设计、访谈提纲、用户招募标准、样本量建议。'},{t:'第二步：执行调研并收集数据',d:'按照AI设计的方案执行调研。将收集到的数据（问卷结果、访谈录音转文字）整理后提供给AI分析。'},{t:'第三步：AI深度分析',d:'让AI从数据中提取关键发现：按主题分类洞察、标记频率（多少人提到）、发现矛盾点（用户说的和做的不同）、识别隐性需求（用户没说出来但行为表明的）。'},{t:'第四步：生成用户画像',d:'综合行为数据+调研洞察，让AI生成用户画像。每个画像包含：人口属性、行为特征、核心需求、典型场景、使用障碍、决策因素。给出代表性用户语录。'}],
      cases:[{s:'场景：B2B产品用户流失率上升，需要快速了解原因',sol:'用AI分析最近流失用户的反馈和数据：AI发现流失用户集中在中型客户（50-200人），他们普遍提到"迁移成本高"和"培训不足"。基于此设计针对性调研方案：访谈5位最近流失的客户，确认AI发现的模式。'}],
      tools:[{n:'腾讯问卷+AI',d:'问卷设计和数据收集'},{n:'ChatGPT/Claude',d:'调研数据分析'},{n:'Dovetail/Condens',d:'用户研究管理+AI分析'},{n:'飞书妙记',d:'访谈录音转文字+AI总结'}],
      tips:['调研不是为了证明假设，是为了发现你不知道的东西','AI分析的输出要人工验证，防止过度解读数据','用户画像要定期更新，用户需求是动态变化的','定量数据告诉你"是什么"，定性调研告诉你"为什么"','将研究洞察结构化存储，形成团队的用户知识库'],
      quizzes:[
        {triggerSlide:2, q:'AI在用户研究中最大的价值是什么？',opts:['替代用户访谈', '快速处理大量非结构化数据并发现隐性模式', '自动生成完美方案', '减少用户研究预算'],ans:1, explain:'AI优势在于快速处理文本/语音等非结构化数据，发现孤立数据难以察觉的隐性模式，跨越不同研究形成全局洞察。但不能替代用户访谈和PM的判断。'},
        {triggerSlide:4, q:'用AI构建用户画像的正确方法是？',opts:['让AI凭空想象用户画像', '基于行为日志+调研数据的综合分析', '只分析人口属性', '只看定量数据不用定性调研'],ans:1, explain:'AI用户画像 = 行为数据（浏览/购买/留存→分群） + 调研数据（动机/偏好/痛点→丰富画像） + 验证迭代。定性和定量缺一不可。'}
      ],
       },
    pm3: { objectives:['建立AI辅助的数据驱动决策框架','学会用AI分析A/B测试并得出可靠结论','能基于数据用AI生成产品迭代决策建议'],
      concepts:[{t:'数据驱动决策的AI框架',c:'数据→信息→洞察→决策，这是数据驱动决策的完整链路。AI在每个环节都能提供助力：数据清洗和可视化→模式发现和相关性分析→假设检验和因果推断→决策建议和风险评估。关键是建立"数据说话"的团队文化，并用AI降低数据分析的门槛。'},{t:'A/B测试的AI分析',c:'传统A/B测试分析的陷阱：只关注p值忽略效应量、多组测试的假阳性问题、统计显著但业务不显著。AI可以帮助：计算所需样本量、分析多维度指标（不仅看主指标）、检查分组均衡性、发现细分人群的差异化效果、生成通俗易懂的分析报告。'}],
      steps:[{t:'第一步：定义分析目标和关键指标',d:'用AI辅助定义核心指标（北极星指标）和辅助指标（护栏指标）。AI会根据你描述的业务场景，建议合适的指标体系框架（如AARRR、HEART等）。'},{t:'第二步：搭建数据看板',d:'将定义的指标告诉AI，让它生成看板设计方案：布局建议、图表类型选择、异常阈值定义、数据刷新频率。关键是让看板"可行动"——看到数据就能判断下一步做什么。'},{t:'第三步：A/B测试全流程',d:'用AI辅助A/B测试的每个环节：样本量计算→实验设计→数据收集→结果分析→决策建议。特别是分析环节，让AI同时检查主指标和细分指标，避免过度关注单一指标。'},{t:'第四步：生成决策报告',d:'定期让AI分析产品数据趋势，生成决策建议。格式：本期关键数据变化→变化背后的原因分析→建议的行动方案→预测行动后的效果。'}],
      cases:[{s:'场景：新功能上线后核心指标有波动，不确定是正面还是负面影响',sol:'让AI做多维度分析：1)核心指标趋势（上升还是下降）；2)不同用户群的表现差异（新老用户、活跃度分层）；3)关联指标的连锁反应；4)同期其他因素的影响。AI帮助发现是新功能降低了老用户的使用效率，建议对老用户做使用引导优化。'}],
      tools:[{n:'Metabase/Superset',d:'开源数据分析看板'},{n:'ChatGPT Code Interpreter',d:'AI数据分析'},{n:'Amplitude/Mixpanel',d:'产品分析+AI洞察'},{n:'Eppo/Optimizely',d:'实验平台的AB测试分析'}],
      tips:['数据驱动不是"唯数据是从"，要结合定性洞察','A/B测试要设置足够长的实验时长，避免早期波动误导','关注细分人群的差异化效果，总量指标可能掩盖问题','决策报告要简洁，一页纸说清楚"发生了什么→为什么→怎么办"','建立"假设→实验→验证→迭代"的闭环流程'],
      quizzes:[
        {triggerSlide:2, q:'用AI分析A/B测试时最常见的陷阱是？',opts:['AI无法分析数据', '只关注p值忽略效应量和业务显著度', 'AI分析太慢', '测试样本太多'],ans:1, explain:'传统A/B分析陷阱：p值显著≠业务显著（如转化率提升0.01%虽然p<0.05但对业务没意义）。AI可以帮助你同时检查统计显著性和业务显著性。'},
        {triggerSlide:4, q:'数据驱动决策的正确姿势是？',opts:['唯数据是从，不看定性洞察', '数据→信息→洞察→决策，结合定性验证', '凭感觉做决策', '只看总量指标不看细分'],ans:1, explain:'数据驱动决策的全链路：数据→信息→洞察→决策。AI在每个环节提供助力，但最终决策要结合业务理解和定性反馈。关注细分人群差异——总量指标可能掩盖问题。'}
      ],
       },
    pm4: { objectives:['学会用AI快速生成和迭代产品原型','掌握用AI分析交互流程并提出优化建议','建立AI辅助的设计规范和组件管理体系'],
      concepts:[{t:'AI辅助原型设计的范式转变',c:'传统产品设计流程：需求→手绘草图→低保真原型→高保真原型→开发实现。AI改变了这个流程：需求→AI生成多个方案→人工选择方向→AI细化细节→开发实现。核心变化是"方案探索"的成本急剧降低——以前做一个方案需要一天，现在AI可以生成10个方案让你选。'},{t:'从描述到原型的转化',c:'高效的AI原型设计需要你清晰描述：页面目的（用户来这做什么）、核心元素（必须有按钮、输入框、列表）、交互逻辑（点击后发生什么）、信息层级（什么最重要、什么次要）、约束条件（已有的组件库、品牌色）。描述越精确，AI生成的越接近你想要的。'}],
      steps:[{t:'第一步：需求的结构化描述',d:'用结构化格式描述你要的页面。包含：页面类型（列表/详情/表单/仪表盘）、用户任务、核心元素清单、重点信息、交互预期。示例格式："【页面类型】订单列表页【用户任务】快速找到待处理的订单【核心元素】搜索栏、状态筛选、订单卡片（含订单号、客户名、金额、时间、状态）【交互】点击卡片进入详情"）'},{t:'第二步：AI生成多个方案',d:'基于需求描述，让AI生成3个不同方向的方案。例如：方案A侧重效率（信息密度高）、方案B侧重清晰（留白多、信息聚焦）、方案C侧重新功能引导。比较不同方向的优劣。'},{t:'第三步：UI细节优化',d:'选定方向后，让AI逐项优化：信息架构是否合理、视觉层级是否清晰、操作路径是否最短、异常状态是否覆盖（空状态、加载中、错误状态）。AI会给出修改建议和修改后的原型描述。'},{t:'第四步：构建设计规范',d:'让AI整理项目中用到的设计模式，生成设计规范文档。包含：组件清单、使用规则、设计原则、响应式断点。便于团队统一设计语言。'}],
      cases:[{s:'场景：需要一个B2B产品的仪表盘页面',sol:'需求描述示例："CRM数据看板，用户是销售主管。核心信息：本月业绩（目标vs实际）、团队排名、近期商机Pipeline、流失预警。信息层级：业绩>商机>排名>预警。风格：专业、清晰、可操作。"AI基于此生成了低信息密度和高信息密度两个方案，团队选择了高密度方案。'}],
      tools:[{n:'Figma + AI插件',d:'AI辅助原型设计和组件库'},{n:'v0.dev / bolt.new',d:'AI生成UI代码'},{n:'Galileo AI',d:'文字描述生成UI设计稿'},{n:'Uizard',d:'AI驱动的快速原型设计工具'}],
      tips:['AI生成原型后一定要做可用性测试，不要直接开发','原型是沟通工具，不是美术作品——功能正确比视觉好看重要','设计规范要由人定义，AI辅助执行和检查','异常状态和边界情况要特别关注，AI容易忽略','每个页面要有明确的用户任务，避免"什么都能做"的设计'],
      quizzes:[
        {triggerSlide:2, q:'AI辅助原型设计改变了什么？',opts:['AI替代了设计师', '方案探索的成本急剧降低——AI可快速生成多方案供选择', '不需要用户测试了', '原型不再需要迭代'],ans:1, explain:'AI的核心变化是“方案探索”成本降低：以前做1个方案要1天，现在AI生成10个方案让你选。但选择方向、验证可用性仍需要人工判断。'},
        {triggerSlide:4, q:'AI生成原型后最关键的下一步是？',opts:['直接进入开发', '做可用性测试验证方案是否合理', '立即发布上线', '让AI继续美化界面'],ans:1, explain:'原型是沟通工具不是最终产品。AI生成后必须做可用性测试：信息架构是否合理、操作路径是否最短、异常状态是否覆盖。验证后再进入开发。'}
      ],
       },
    pm5: { objectives:['建立系统化的AI竞品分析框架','学会用AI深度拆解竞品并发现策略机会','能基于竞品分析生成产品差异化策略'],
      concepts:[{t:'AI如何提升竞品分析的质量',c:'传统竞品分析的痛点：信息收集耗时（每天刷竞品）→分析深度不够（停留在功能列表对比）→洞察不可操作（看了也不知道怎么做）。AI可以：自动化信息收集和整理→深度分析竞品的产品策略→发现市场空白机会→持续监控竞品动态。将分析时间从"每周半天"降到"每天10分钟"。'},{t:'从功能对比到策略分析',c:'好的竞品分析不是列功能表，而是理解竞品"为什么这样做"。分析框架：竞品的目标用户是谁（看似一样可能不同）→竞品的价值主张是什么（他们卖什么）→竞品的核心壁垒在哪（用户为什么离不开）→竞品的增长策略是什么（怎么获取用户）。AI可以帮助推断这些策略层面的信息。'}],
      steps:[{t:'第一步：建立竞品分析框架',d:'让AI生成竞品分析模板：分析维度（产品功能、用户体验、商业模式、市场策略、技术架构）、每个维度的评估指标、数据收集方法、分析频率。'},{t:'第二步：收集和整理信息',d:'用AI辅助收集竞品信息：让AI搜索竞品的最新动态、整理App Store评论的核心反馈、分析竞品官网和帮助文档的产品定位、汇总公开的定价和商业模式信息。'},{t:'第三步：深度策略分析',d:'基于收集的信息，让AI做深度策略分析：竞品的核心优势和劣势、他们的产品演进路径、可能的下一步动作、我们和他们的关键差异点。不要只问"他们有什么功能"，要问"他们为什么做这个功能"。'},{t:'第四步：生成差异化建议',d:'根据分析结果，让AI生成产品策略建议：哪些领域我们应该追平、哪些可以差异化、哪些市场机会竞品还没覆盖。结合自身优势制定行动方案。'}],
      cases:[{s:'场景：新竞品发布了一个看起来很厉害的功能，团队焦虑',sol:'不要让团队焦虑。用AI快速做一个小型竞品分析：这个功能解决什么问题、竞品的实现方式、用户的实际反馈（看评论而不是宣传）、我们的用户是否有这个需求、替代方案是什么。10分钟得出结论：这个功能用户反馈一般，当前不是优先级。'}],
      tools:[{n:'SimilarWeb/SEMrush',d:'竞品流量和营销分析'},{n:'App Annie/data.ai',d:'应用商店数据分析'},{n:'ChatGPT/Claude',d:'竞品深度分析'},{n:'Crayon/Klue',d:'竞品监控和情报管理'}],
      tips:['竞品分析是为了启发，不是为了复制','关注竞品"为什么赢"和"在什么场景下弱"','定期做但不频繁做——每周快速扫描，每季度深度分析','竞品分析要产出可行动的建议，不只是信息汇总','最好的差异化往往来自竞品忽视的领域'],
      quizzes:[
        {triggerSlide:2, q:'好的AI竞品分析不是列功能表，而是？',opts:['尽可能多地收集竞品信息', '理解竞品为什么这样做——目标用户/价值主张/核心壁垒/增长策略', '复制竞品的所有功能', '只看竞品的价格'],ans:1, explain:'深度竞品分析要超越功能对比：竞品的目标用户是谁（可能跟你不一样）、价值主张是什么（他们卖什么）、核心壁垒在哪（用户为什么离不开）、增长策略是什么。'},
        {triggerSlide:4, q:'竞品分析最应该避免的心态是？',opts:['定期做竞品分析', '竞品发布新功能就立即焦虑跟风', '分析竞品的差异化机会', '关注竞品忽视的领域'],ans:1, explain:'竞品分析是为了启发不是复制。竞品发布新功能要用AI快速评估：用户真实反馈如何、我们的用户是否有这个需求、替代方案是什么。不要因为竞品做什么就焦虑。'}
      ],
       },

    // === PM 行业专属课程内容 ===
    // 智能制造×PM
    mfg_pm1: { objectives:['学会用AI从MES/IoT/SCADA数据中提取产品需求','掌握工业数据分析的需求挖掘方法','能生成面向产线数字化的PRD文档'],
      concepts:[{t:'从产线数据到产品需求的转化',c:'制造企业的数据金矿在产线上：设备运行数据（OEE/MTBF/MTTR）、质量数据（首件检验/过程抽检/不良品分析）、物料数据（库存周转/齐套率/损耗率）、人员数据（工时/技能/排班）。PM的工作是从这些数据中识别"哪里需要AI和数字化改造"——不是技术实现，而是定义问题和评估ROI。AI可以帮你快速分析这些数据，发现人工难以发现的模式。'},{t:'工业场景的需求定义',c:'制造业的产品需求有独特特征：高可靠性（产线停1小时的损失可能上百万）、强约束（不能随意停机改造）、长期价值（系统要服务5-10年）、多角色（操作员/班组长/工程师/厂长需求各不相同）。定义需求时要区分：效率提升需求（减少等待和搬运）、质量改善需求（降低不良率）、成本优化需求（减少物料浪费）、合规需求（满足行业标准和法规）。'}],
      steps:[{t:'第一步：产线数据探索',d:'获取产线的核心数据指标：产量、良率、设备综合效率OEE、换线时间。将这些数据描述给AI，让它做初步的趋势分析和异常检测。'},{t:'第二步：AI根因分析',d:'对发现的异常（良率突然下降、某设备频繁故障），用AI做根因分析。提供相关数据维度（班次、物料批次、操作员、环境参数），AI会给出可能的根因和验证方法。'},{t:'第三步：需求优先级排序',d:'基于分析结果，将需求按"价值×可行性"排序。高价值高可行（先做）、高价值低可行（技术预研）、低价值高可行（快速迭代）、低价值低可行（暂缓）。'},{t:'第四步：PRD撰写',d:'用AI生成结构化的产线数字化需求PRD。包含：业务背景（当前问题）、需求描述（功能和技术要求）、预期效果（量化目标如良率提升X%）、实施约束（不能影响正常生产）。'}],
      cases:[{s:'场景：SMT贴片产线良率从98.5%降到96.2%，需要快速定位原因',sol:'将3个月的产线数据输入AI（按设备/班次/物料供应商/时间段分维度）→AI发现周二晚班一批PCB板材的锡膏印刷厚度偏差超标→定位到供应商批次问题→需求：SPI检测设备的AI异常预警功能。从发现到定位用了2小时（传统方式需要1周）。'}],
      tools:[{n:'Claude/GPT-4o',d:'工业数据分析与PRD生成'},{n:'Power BI + AI',d:'产线数据可视化看板'},{n:'飞书多维表格',d:'需求管理和优先级排序'},{n:'Figma + AI',d:'工业看板原型设计'}],
      tips:['产线数据要脱敏后再传给AI——遵守公司数据安全规定','AI分析的结果需要工艺工程师验证——AI不懂物理约束','数字化需求的ROI要量化：节省多少时间/提升多少良率/减少多少浪费','产线改造要考虑"不停机部署"——制造业容错率极低','跟产线操作员多聊——他们知道机器在什么情况下"脾气不好"'],
      quizzes:[
        {triggerSlide:2, q:'制造业PM从产线数据中挖掘需求时，以下哪个是正确的思路？',opts:['直接问厂长需要什么系统','从OEE/良率/MTBF/MTTR等指标中识别"哪里需要数字化改造"','把所有设备都接入IoT','让AI替代工艺工程师做决策'],ans:1, explain:'PM的工作是从产线核心指标（OEE/良率/MTBF/MTTR/换线时间）中识别数字化机会——不是技术实现，而是定义问题和评估ROI。如"良率从98%降到96%"→定位原因→数字化改造需求→量化预期收益。'},
        {triggerSlide:4, q:'制造业需求定义与C端产品的最大区别是？',opts:['制造业不需要PRD','高可靠性+强约束+长期价值+多角色需求','制造需求更简单','不需要考虑ROI'],ans:1, explain:'制造业需求有独特特征：高可靠性（停机1小时损失百万）、强约束（不能随意停机改造）、长期价值（系统服务5-10年）、多角色（操作员/班组长/工程师/厂长需求各不相同）、ROI必须量化。'}
      ] },
    mfg_pm2: { objectives:['学会用AI分析产线操作员和工艺工程师的行为数据','掌握工业用户研究方法','能生成数据驱动的用户画像和改进建议'],
      concepts:[{t:'工业用户研究的独特挑战',c:'制造业的用户研究跟C端产品完全不同：用户（操作员/工程师）没有时间接受访谈、工作场景高度专业化（外行很难理解）、数据散落在各种系统里、用户习惯"忍着不说"（工厂文化）。AI的价值在于：不需要漫长访谈，从操作日志、故障记录、排班数据中就能发现行为模式。'},{t:'人机协作的优化方向',c:'工业场景的人机协作要考虑：认知负荷（操作员一次要关注多少信息）、操作便利性（戴手套时能否点击、环境噪音下能否听清）、安全隐患（任何交互不能分散安全注意力）、学习成本（新操作员的上手时间）。AI可以分析：哪些操作步骤最常出错、哪些界面信息操作员根本不看、什么情况下操作员绕过系统。'}],
      steps:[{t:'第一步：操作日志分析',d:'收集操作员的操作日志（点击路径、页面停留时间、操作时间分布），用AI分析操作模式和效率瓶颈。'},{t:'第二步：识别痛点场景',d:'让AI识别：重复操作最多的步骤、出错频率最高的环节、操作员主动绕过的功能（说明设计有问题）、新手vs老手操作差异大的地方。'},{t:'第三步：用户画像构建',d:'基于行为数据构建工业用户画像：新手操作员（需要引导和防错）、熟练操作员（需要效率工具和快捷键）、工程师（需要深度数据和诊断工具）、班组长（需要全局视图和异常告警）。'},{t:'第四步：改进方案设计',d:'针对每个画像的痛点，用AI生成界面优化和功能改进方案。包含：改进前vs改进后的操作对比、预期效率提升、实施难度评估。'}],
      cases:[{s:'场景：新上线的MES系统被操作员抵制，说"不如以前的Excel好用"',sol:'用AI分析操作日志：发现新系统完成一次"报工"操作需要8步点击，旧Excel只要3步。50%的操作员在做完第5步后就放弃了。需求很明确：将高频操作从8步简化到3步以内。还发现80%的操作员从不使用系统的高级功能——不是不需要，是找不到入口。'}],
      tools:[{n:'FullStory/Hotjar',d:'用户行为录屏和热力图'},{n:'Claude/GPT',d:'操作日志分析'},{n:'Microsoft Clarity',d:'免费的用户行为分析'},{n:'Miro/Figma',d:'用户旅程图绘制'}],
      tips:['到产线上去看操作员怎么用系统——亲眼看到的比数据更真实','操作员说"好用"的标准很简单：少点几下，快点完成','新手上手时间是最容易被忽视的隐性成本','工业系统的"容错设计"比"功能丰富"更重要','每次改版后要观察操作员的实际行为变化'],
      quizzes:[
        {triggerSlide:2, q:'制造业用户研究与C端产品最大的不同是？',opts:['没有不同', '用户没时间访谈+工作场景高度专业化+数据散落各系统+用户忍着不说', '制造业不需要用户研究', '只能做问卷'],ans:1, explain:'制造业用户研究特殊挑战：操作员/工程师没时间接受访谈、场景外行难理解、数据分散在MES/SCADA等系统、工厂文化倾向“忍着不说”。AI可从操作日志、故障记录中直接发现行为模式。'},
        {triggerSlide:4, q:'新MES系统被操作员抵制时，最应该用什么方法定位问题？',opts:['强制推行', 'AI分析操作日志——高频操作步数、放弃率、功能使用频率，量化不好用的根因', '换一套新系统', '做更多培训'],ans:1, explain:'操作员说“不好用”时，数据告诉你为什么：高频操作步数是否过多、放弃率在哪个环节最高、哪些功能实际没人用。用AI量化分析替代主观抱怨。'}
      ],
       },
    mfg_pm3: { objectives:['学会用AI分析良率/OEE/排产数据','掌握工业核心指标的数据驱动决策方法','能生成数据驱动的产线优化方案'],
      concepts:[{t:'制造业核心指标体系',c:'OEE（设备综合效率）= 可用率×性能率×质量率。每个下降背后都有不同的根因：可用率低→设备故障多或换线慢；性能率低→设备运行速度未达理论值；质量率低→不良品多。另外还有：MTBF（平均故障间隔）、MTTR（平均修复时间）、直通率（一次合格率）、换线时间（SMED）。PM不需要成为精益专家，但要能用数据讲清楚"问题在哪里"和"改善后值多少钱"。'},{t:'AI在工业决策中的角色',c:'AI不是替代工艺工程师的经验，而是让经验数据化、可量化、可复盘。比如老师傅说"这批料不好"，AI可以说"这批料的XX参数比历史均值偏移了1.2个标准差，与良率相关性0.78"。AI还能发现人工难以发现的交叉影响：比如"周二晚班+A供应商+B设备"的组合良率显著偏低。'}],
      steps:[{t:'第一步：建立指标基线',d:'收集最近6-12个月的核心指标数据，建立baseline：正常范围是多少、波动多大算异常、季节性规律是什么。让AI帮你统计和可视化。'},{t:'第二步：异常检测与根因分析',d:'当指标偏离baseline时，用AI做多维交叉分析：按时间（班次/星期/月度）、按设备（机台/模具/夹具）、按物料（供应商/批次/存储时间）、按人员（班组/技能等级）、按环境（温湿度/季节）。'},{t:'第三步：改善方案生成',d:'让AI针对根因生成改善建议：工艺参数优化、设备维护策略调整、来料检验标准强化、操作SOP更新。每条建议附带预期效果和风险评估。'},{t:'第四步：效果追踪',d:'实施改善后，用AI持续监控指标变化。设计A/B对比（改善前后）或对照组（未改善的同类产线），量化改善效果。'}],
      cases:[{s:'场景：某汽车零部件产线OEE从85%持续下降到78%',sol:'AI多维分析发现：性能率下降是主因（设备实际速度降到理论值的85%）。进一步分析发现：近1个月新增了3个产品型号，换线次数显著增加，但SMED流程没有优化。改善方案：建立快速换线SOP，优先排产同类型号减少换线。预计OEE可恢复至83%。'}],
      tools:[{n:'Power BI/Tableau',d:'工业数据看板'},{n:'Python + Pandas + AI',d:'OEE深度分析'},{n:'MinTab/JMP',d:'统计过程控制SPC'},{n:'Claude/GPT',d:'分析报告生成'}],
      tips:['OEE的三个因子要分别分析——混在一起看不出根因','改善方案要有量化的ROI——工厂厂长关心的是"省了多少钱"','AI的统计结论要用工程逻辑验证——相关性≠因果性','改善要小步快跑——一次只改一个变量，才知道效果来自哪里','数据质量是工业分析最大的敌人——传感器漂移、人为录入错误'],
      quizzes:[
        {triggerSlide:2, q:'OEE（设备综合效率）下降时，AI最适合做什么分析？',opts:['只看总体OEE趋势', '多维交叉分析：按班次/设备/物料/人员/环境分解OEE的三个因子（可用率/性能率/质量率）', '直接换设备', '只看其中一个因子'],ans:1, explain:'OEE=可用率×性能率×质量率。每个因子下降的根因不同：可用率低→设备故障/换线慢；性能率低→实际速度低于理论值；质量率低→不良品多。AI可做多维度交叉分析精准定位。'},
        {triggerSlide:4, q:'制造数据改善方案最关键的一步是？',opts:['改完就结束了', '改善后持续监控指标变化+A/B对比改善前后+量化ROI', '只关注技术不关注人', '一次改多个变量'],ans:1, explain:'改善闭环：实施改善→持续监控指标变化→A/B对比（改善前vs改善后）或对照组→量化效果→ROI报告。一次只改一个变量才知道效果来自哪里。'}
      ],
       },
    mfg_pm4: { objectives:['学会用AI设计工业软件（MES/SCADA/WMS）交互原型','掌握工业界面的设计原则','能生成数字孪生相关的产品交互方案'],
      concepts:[{t:'工业界面的设计原则',c:'工业界面跟消费App完全不同：信息密度要高（一屏要能看到全局）、操作要容错（不能无确认就执行危险操作）、状态要一目了然（正常/警告/异常用明确颜色）、操作路径要短（戴手套/在噪音环境/快速移动中操作）、支持键盘和扫码枪（不只是触摸）。AI可以帮你检查这些原则是否被满足。'},{t:'数字孪生的产品化思维',c:'数字孪生不是"做个3D模型"，而是创造价值：实时监控（设备状态一目了然）、预测性维护（提前知道哪个设备要坏）、仿真优化（在虚拟环境中测试新工艺）、远程协作（专家远程指导现场）。PM要做的是：定义数字孪生要解决什么业务问题、需要哪些数据源、价值如何衡量。'}],
      steps:[{t:'第一步：定义工业界面的信息架构',d:'用AI分析操作员/工程师/管理者的信息需求差异，设计分层信息架构：一线操作员（设备状态+生产任务+异常告警）、工程师（参数详情+趋势图+诊断工具）、管理者（KPI仪表盘+异常汇总+效率对比）。'},{t:'第二步：AI生成界面原型',d:'描述工业场景和操作流程，让AI生成界面原型描述。包含：主界面布局、关键信息展示、操作按钮布局、异常状态的视觉处理。'},{t:'第三步：安全与容错设计',d:'用AI审查设计中的安全隐患：危险操作是否有二次确认、异常状态是否足够醒目、操作反馈是否及时、误操作是否有撤销机制。'},{t:'第四步：数字孪生方案设计',d:'用AI辅助定义数字孪生的功能范围：哪些设备需要3D可视化、哪些数据需要实时同步、需要哪些交互功能（缩放/旋转/点击查看详情）、与MES/SCADA的数据集成方案。'}],
      cases:[{s:'场景：工厂需要一套数字孪生系统来监控注塑车间',sol:'先用AI分析需求：操作员最关注的是"哪台机有问题"（3D全局视图+颜色标记）和"问题是什么"（点击设备查看异常详情）。不需要高精度3D模型，只需设备级方块+颜色标记+标签。MVP版先做10台关键设备，3周上线。'}],
      tools:[{n:'Figma/即时设计',d:'工业界面原型'},{n:'Unity/Three.js',d:'数字孪生3D可视化'},{n:'Claude/GPT',d:'界面方案设计'},{n:'ThingJS/UE',d:'工业数字孪生平台'}],
      tips:['工业界面的"好看"不重要，"好用+安全"才重要','用颜色编码要统一——红色=异常/停机，黄色=警告，绿色=正常运行','异常信息要比正常信息大——操作员需要一眼看到问题','数字孪生的精度要匹配业务需求——不是越高越好，越贵','做原型前先到车间看操作员的工作环境——光照/噪音/手套/站位'],
      quizzes:[
        {triggerSlide:2, q:'工业界面设计最重要的原则是？',opts:['界面越炫酷越好', '信息密度高+操作容错+状态一目了然+操作路径短+支持手套操作', '模仿手机App设计', '颜色越多越好'],ans:1, explain:'工业界面核心原则：信息密度高（一屏看全局）、操作容错（危险操作需二次确认）、状态醒目（红/黄/绿编码）、操作路径短（戴手套/噪音环境）、支持键盘和扫码枪。'},
        {triggerSlide:4, q:'做数字孪生项目时，PM最容易犯的错误是？',opts:['追求高精度3D模型而不定义业务价值', '先做MVP验证', '从核心设备开始', '先明确要解决什么业务问题'],ans:0, explain:'数字孪生不是“做个3D模型”，而是创造价值。PM要先定义：解决什么业务问题、需要哪些数据源、价值如何衡量。MVP从核心设备开始，精度匹配业务需求即可。'}
      ],
       },
    mfg_pm5: { objectives:['学会用AI系统化追踪工业4.0技术趋势','掌握制造业竞品分析方法','能基于技术趋势生成产品路线图'],
      concepts:[{t:'工业4.0技术趋势框架',c:'制造业的技术趋势可以从几个维度追踪：自动化（机器人/AGV/协作机器人）、信息化（MES/WMS/QMS新一代架构）、智能化（AI质检/预测维护/智能排产）、互联化（5G+工业互联网/边缘计算/云边协同）。PM不需要精通每项技术，但要理解每项技术"能解决什么问题"和"成熟度如何"。AI可以帮助定期扫描和总结技术动态。'},{t:'制造业竞品分析的策略视角',c:'制造业竞品分析不同于互联网——竞争对手的信息不公开（工厂不对外开放）。分析方法：产品功能对比（公开的规格参数和功能列表）、客户案例研究（竞品在官网披露的标杆客户）、专利分析（技术布局方向）、招聘信息分析（招什么人说明在做什么方向）、展会和技术论坛信息。AI可以帮你从公开渠道聚合和解读这些信息。'}],
      steps:[{t:'第一步：建立技术雷达',d:'让AI建立技术雷达模板：技术名称、成熟度（实验室/早期采用/主流/淘汰）、相关性（高/中/低）、影响时机（短期/中期/长期）。定期（每月）更新。'},{t:'第二步：竞品信息收集',d:'制定竞品信息收集清单：官网更新、公开案例、招聘JD、专利申请、行业报告。用AI做定期收集和摘要。'},{t:'第三步：差异化机会识别',d:'用AI分析竞品盲区：哪些客户需求竞品没有覆盖、哪些技术方向竞品没有布局、哪些细分市场竞品不重视。结合自身优势找到差异化赛道。'},{t:'第四步：技术路线图制定',d:'基于技术雷达+竞品分析+客户需求，用AI辅助生成12-18个月产品技术路线图。包含：时间线、里程碑、关键假设、风险点、备选方案。'}],
      cases:[{s:'场景：公司要做下一代MES产品规划，但不太清楚行业趋势',sol:'用AI做三轮分析：1)技术雷达：扫描最近2年工业软件领域的技术动态（低代码/云原生/AI质检/数字孪生）；2)竞品情报：分析西门子/达索/本土MES厂商的产品演进方向；3)客户需求：汇总最近一年客户反馈中的Top 10诉求。三轮分析交叉得出产品规划方向。'}],
      tools:[{n:'Claude/GPT',d:'技术趋势研究'},{n:'Google Patents',d:'专利搜索和分析'},{n:'Gartner/IDC',d:'行业分析报告'},{n:'Perplexity',d:'实时技术信息检索'}],
      tips:['技术趋势不是追热点——判断什么会在你的领域落地','竞品分析要看"他们在投什么"而不是"他们在说什么"','每季度做一次技术雷达更新——制造业技术发展速度在加快','路线图要留弹性——预留20-30%的buffer应对变化','最好的竞品情报来源是你们的销售和售前——他们天天跟客户聊'],
      quizzes:[
        {triggerSlide:2, q:'追踪工业4.0技术趋势的正确方法是？',opts:['追每一个热点', '建立技术雷达：技术名称+成熟度+相关性+影响时机，定期更新', '只看大厂做了什么', '技术越新越好'],ans:1, explain:'技术雷达=技术名称+成熟度（实验室/早期/主流/淘汰）+相关性（高/中/低）+影响时机（短期/中期/长期）。不是追热点，是判断什么会在你的领域真正落地。'},
        {triggerSlide:4, q:'制造业竞品分析最难之处在于？',opts:['技术门槛太高', '竞品工厂不对外开放，需要多渠道信息交叉验证：公开规格+客户案例+专利+招聘+展会', '没有竞品', '数据太容易获取'],ans:1, explain:'制造业竞品信息不公开（工厂不开放）。需要多渠道交叉验证：产品功能对比+标杆客户案例+专利分析（技术方向）+招聘JD分析（说明在做什么方向）+展会论坛信息。'}
      ],
       },

    // 金融数字化×PM
    fin_pm1: { objectives:['学会用AI从金融业务数据中挖掘产品需求','掌握信贷/风控/理财场景的需求分析方法','能生成合规优先的金融产品PRD'],
      concepts:[{t:'金融数据的独特价值',c:'金融行业的数据质量在所有行业中是最高的——因为每一笔交易、每一次审批都必须精确记录。这些数据是AI分析的绝佳素材。但金融数据的挑战也很独特：高度敏感（必须脱敏）、强监管约束（某些数据不允许用于特定目的）、长周期（用户的生命周期可能跨越数年）、非线性（经济周期和政策变化的影响巨大）。'},{t:'金融场景需求挖掘的三层次',c:'第一层：用户说出来的需求——"审批太慢了""额度不够用""找不到好产品"；第二层：数据透露的需求——审批拒绝率分析、用户流失前的行为模式、不同风险等级用户的真实需求差异；第三层：监管驱动的需求——新的监管要求催生的产品改造需求。AI擅长从第一层加速到第二层，把"用户抱怨"转化为"数据洞察"。'}],
      steps:[{t:'第一步：金融数据分类和脱敏',d:'对要分析的数据进行分类：客户身份信息（绝对不碰）、交易行为数据（脱敏后可用）、审批决策数据（脱敏后可用）、风险表现数据（脱敏后可用）。明确哪些数据能用于AI分析，哪些绝对不能。'},{t:'第二步：AI业务数据分析',d:'选择安全合规的AI工具（企业版或私有部署），将脱敏数据输入，按业务场景分析：信贷审批的拒绝原因分布、用户流失的关键触发点、不同客群的额度使用率差异。'},{t:'第三步：需求转化和PRD撰写',d:'将AI分析洞察转化为产品需求：每个洞察对应一个需求假设、每个需求假设需要验证和PRD描述。PRD必须包含合规审查段落——说明该需求如何满足或不受监管限制。'},{t:'第四步：合规对齐',d:'生成PRD后，用AI对照最新的监管要求做合规检查：资金安全、数据隐私、适当性管理、信息披露等方面是否满足要求。'}],
      cases:[{s:'场景：消费贷产品近3个月审批通过率持续下降',sol:'将脱敏审批数据输入AI，按拒绝原因码、用户分层、申请时段、渠道来源多维分析。AI发现：不是因为风控变严了，而是某个获客渠道吸引的用户质量下降（多头借贷比例从15%升到35%）。需求方向：优化该渠道的准入规则，而不是调整整体风控策略。'}],
      tools:[{n:'企业版AI',d:'金融数据安全分析（必选）'},{n:'Claude Enterprise',d:'合规场景的AI分析'},{n:'飞书多维表格',d:'需求管理和追踪'},{n:'JIRA/Confluence',d:'PRD管理和评审'}],
      tips:['金融数据脱敏是铁律——任何含客户信息的数据绝对不能上传公共AI','AI分析结果需要风控和合规团队review——不是替代而是增强','金融PRD的第一段应该写"合规前置"——产品是否合规','需求优先级公式：合规需求 > 风险需求 > 体验需求 > 增长需求','AI让你看得更多，但决策权永远在风控委员会'],
      quizzes:[
        {triggerSlide:2, q:'金融场景需求挖掘最独特的约束是什么？',opts:['没有特殊约束', '数据高度敏感必须脱敏+强监管约束+长周期+非线性（政策影响）', '金融数据可以随意使用', '和普通产品一样'],ans:1, explain:'金融数据独特挑战：高度敏感（必须脱敏）、强监管（某些数据禁用）、长周期（用户生命周期跨数年）、非线性（经济周期和政策影响）。用AI前必须确保合规。'},
        {triggerSlide:4, q:'金融产品PRD与普通产品PRD最大的区别是？',opts:['没有区别', 'PRD必须包含合规审查段落——说明该需求如何满足监管要求', '金融PRD更简单', '不需要写验收标准'],ans:1, explain:'金融PRD的第一段应该写“合规前置”——产品是否合规、涉及哪些监管要求、如何满足。需求优先级公式：合规需求 > 风险需求 > 体验需求 > 增长需求。'}
      ],
       },
    fin_pm2: { objectives:['学会用AI构建金融用户画像','掌握交易行为数据的分析方法','能生成基于用户分层的产品策略'],
      concepts:[{t:'金融用户画像的多维度构建',c:'金融用户画像比电商用户画像更复杂：不只是"买什么"，还有财富水平（AUM/资产规模）、风险偏好（保守/平衡/进取）、金融素养（对产品的理解程度）、生命周期（学生/职场/家庭/退休）。AI可以综合交易行为、产品持有、浏览日志等多源数据，构建360度用户视图。'},{t:'从行为到洞察的转化',c:'用户行为背后有隐含信息：频繁查看余额→可能有支付焦虑；突然大幅增加定投→可能是年终奖入账；长时间不登录后突然活跃→可能换了工作有新的理财需求。AI可以发现这些行为模式并提醒PM："这类用户可能需要XX产品"。关键是建立"行为→需求"的映射知识库。'}],
      steps:[{t:'第一步：数据源整合',d:'明确可用的数据源：交易流水、产品持仓、App行为日志、客服记录、KYC信息。评估每个数据源的覆盖度和质量。'},{t:'第二步：AI用户分群',d:'用AI基于行为数据进行用户分群。不用预设分群标准，让AI从数据中发现自然群体。输出每个群体的特征描述、规模、价值贡献、成长性。'},{t:'第三步：需求发现',d:'分析每个分群的金融需求特征：资金流动性需求、收益期望、风险承受、触达偏好（App/客户经理/微信）。发现未被满足的需求。'},{t:'第四步：产品策略生成',d:'基于用户分群和需求洞察，用AI生成差异化的产品策略：每个分群匹配什么产品、用什么渠道触达、什么时机推送、预期转化率和AUM增长。'}],
      cases:[{s:'场景：理财产品的用户留存率持续下降，但不知道为什么',sol:'AI分析流失用户的行为模式：发现流失用户主要集中在"30-35岁/月定投<1000元"群体。他们的共同行为是：每周打开App看收益→收益没达到预期就停止定投→2个月后卸载App。洞察：这个群体需要的是"收益稳定"而非"收益最高"，当前推送的都是高收益高波动产品。'}],
      tools:[{n:'企业版AI',d:'用户行为安全分析'},{n:'神策/GrowingIO',d:'用户行为分析平台'},{n:'Tableau',d:'用户画像可视化'},{n:'飞书/企业微信',d:'策略协同和执行'}],
      tips:['用户画像不是一次性工作——行为在变，画像要定期更新','分群不是为了"贴标签"，是为了"差异化服务"','最危险的偏见是"我们以为用户需要什么"——让数据说话','金融产品的触达时机非常重要——工资日/还款日/市场波动日','好的洞察要可执行——"用户需要低风险产品"是可执行的，"用户需要更好的体验"不是'],
      quizzes:[
        {triggerSlide:2, q:'金融用户画像和电商用户画像最大的区别是？',opts:['没有区别', '需综合财富水平+风险偏好+金融素养+生命周期多维度，是360度而非仅消费偏好', '金融画像更简单', '只用交易数据就够了'],ans:1, explain:'金融用户画像不只是“买什么”，还包括：财富水平（AUM/资产规模）、风险偏好（保守/平衡/进取）、金融素养、生命周期（学生/职场/家庭/退休）。多维综合才能准确匹配产品。'},
        {triggerSlide:4, q:'用户理财留存率下降时，AI应该优先分析什么？',opts:['只看整体留存率', '分层分析流失用户的行为模式：什么人群在流失+共同行为特征+流失前的信号', '立即推优惠活动', '只看收益率'],ans:1, explain:'流失不是均匀的。AI可以分层分析：哪个年龄段/收入段/风险偏好的用户在流失？他们共同的行为特征是什么？流失前有什么信号（如停止定投/频繁查看收益但不操作）？'}
      ],
       },
    fin_pm3: { objectives:['学会用AI做金融风险定价和决策分析','掌握反欺诈规则的AI优化方法','能基于数据模拟制定额度策略'],
      concepts:[{t:'金融决策的数据科学方法',c:'风险定价 = 坏账率 × 坏账损失 + 资金成本 + 运营成本 + 目标利润率。每个参数的微小变化都会影响最终定价和竞争力。AI的优势在于：能够精细地分层定价（不是所有人一个价格）、发现新的风险因子（传统评分卡可能遗漏的）、量化竞争约束（定价太高客户跑，太低不赚钱）。'},{t:'反欺诈的进化博弈',c:'反欺诈是一场永不停止的军备竞赛——欺诈者不断寻找规则漏洞，风控团队不断修补。AI可以：实时分析欺诈模式的变化趋势、发现欺诈团伙的关联网络、识别新型欺诈（如合成身份欺诈）的早期信号。但AI也有局限性：历史数据训练出来的模型可能无法识别全新的欺诈模式。因此需要"规则+模型+人工"三层防御。'}],
      steps:[{t:'第一步：风险分层分析',d:'将历史借贷数据按风险等级分层，用AI分析每层的损失率分布、额度利用率、提前还款率。发现各层的差异化和定价空间。'},{t:'第二步：定价敏感度分析',d:'用AI模拟不同定价策略对客户转化率和整体利润率的影响。找到"客户能接受"和"公司能赚钱"的最优区间。'},{t:'第三步：反欺诈规则优化',d:'收集近期欺诈案例和正常案例的特征数据，用AI分析当前规则的有效性。识别过严（误杀率高）和过松（漏过率高）的规则，提出优化建议。'},{t:'第四步：额度策略模拟',d:'用AI模拟不同额度策略对通过率、GMV、坏账率的影响。特别关注"提额"策略：给谁提额、提多少、什么时候提、如何控制风险敞口。'}],
      cases:[{s:'场景：反欺诈规则升级后，正常用户的拒绝率从8%升到15%',sol:'AI交叉分析被拒绝用户的特征：发现有一类"25-30岁/自由职业/线上申请"的正常用户被误判。原因是反欺诈规则中"自由职业"的权重过高。优化方案：对"自由职业+有稳定银行流水+无多头借贷"的用户降权处理。误杀率回到8%，同时欺诈率没有上升。'}],
      tools:[{n:'企业版AI',d:'风险数据安全分析'},{n:'Python/R',d:'统计建模和假设检验'},{n:'决策引擎（自研/商用）',d:'规则配置和A/B测试'},{n:'Tableau/Superset',d:'风险看板可视化'}],
      tips:['风险定价是科学也是艺术——数据告诉你"合理的价格"，市场告诉你"能卖的价格"','反欺诈不要追求100%拦截——误杀一个正常用户的损失远超放过一个欺诈','任何模型上线前必须做回溯测试——拿历史数据验证模型的准确性','风险策略变更要有"冷静期"——不能看到一个异常就立即调规则','金融决策中，AI是参谋不是司令——最终决策需要人工确认'],
      quizzes:[
        {triggerSlide:2, q:'金融风险定价的核心公式是？',opts:['市场定价+利润率', '坏账率×坏账损失+资金成本+运营成本+目标利润率', '竞品价格-10%', '只看资金成本'],ans:1, explain:'风险定价 = 坏账率 × 坏账损失 + 资金成本 + 运营成本 + 目标利润率。AI的优势在于精细分层定价（不同风险等级不同价格）和量化竞争约束。'},
        {triggerSlide:4, q:'反欺诈规则优化的核心原则是？',opts:['追求100%拦截率', '不要追求100%——误杀一个正常用户的损失远超放过一个欺诈', '规则越严越好', '不要人工参与'],ans:1, explain:'反欺诈的平衡艺术：拦截率太高→误杀正常用户（投诉+流失）；拦截率太低→欺诈损失增加。最优解是“规则+模型+人工”三层防御，不断校准阈值。'}
      ],
       },
    fin_pm4: { objectives:['学会在合规框架下用AI设计金融产品原型','掌握金融产品交互的合规设计原则','能设计嵌入AI合规审查的产品流程'],
      concepts:[{t:'金融产品设计的合规第一原则',c:'金融产品设计跟其他产品最大的区别：合规不是"加分项"，是"一票否决项"。任何一个设计决策都要先问"合规吗？"然后问"好用吗？"。关键合规要求：适当性管理（把合适的产品卖给合适的人）、风险揭示（让客户充分了解风险）、信息披露（费用、条款清晰透明）、客户确认（关键操作必须有明确同意）、数据安全（客户信息保护）。'},{t:'AI合规审查的嵌入设计',c:'传统的合规审查是"事后检查"——产品设计完了，合规团队审一遍。更好的方式是将AI合规审查嵌入到产品设计流程中：设计阶段→AI预审合规风险；开发阶段→AI检查功能是否符合合规要求；上线前→AI全面合规扫描；运营中→AI持续监控合规变化。'},{t:'金融产品交互的信任设计',c:'金融产品的交互设计核心是建立信任：金额要大字显示（让人看清楚）、费用要明确标注（不要藏在小字里）、风险要主动告知（不要等客户踩坑）、确认操作要有"无法后悔"的仪式感（输入密码/短信验证）。AI可以帮你检查交互流程中是否有"信任缺陷"——比如客户可能在不知情的情况下签约。'}],
      steps:[{t:'第一步：合规需求梳理',d:'梳理该产品涉及的所有监管要求：销售适当性、信息披露、反洗钱、数据保护。用AI从监管文件中提取关键条款和对应功能要求。'},{t:'第二步：合规前置原型设计',d:'在原型设计阶段就嵌入合规要求：风险揭示页面的内容和位置、适当性评估的交互流程、客户确认的节点和方式。用AI检查原型是否满足所有合规点。'},{t:'第三步：AI合规审查节点设计',d:'在产品流程中嵌入AI合规审查节点：申购前→AI检查客户是否满足适当性要求；签约前→AI检查条款是否包含所有必要披露；交易后→AI检查是否有异常交易模式。'},{t:'第四步：合规测试用例生成',d:'让AI生成合规相关的测试用例：边界条件（刚好满足/刚好不满足的客户）、异常场景（客户中途退出流程）、攻击场景（试图绕过适当性评估）。'}],
      cases:[{s:'场景：设计一个理财产品申购流程，合规审核反复打回',sol:'根本原因是合规要求没有前置。改进方案：设计前就把《理财公司理财产品销售管理暂行办法》的合规要点整理成checklist→每个交互步骤标注对应的合规要求→用AI预审设计稿是否满足所有checklist→提交合规团队复审。合规审核周期从2周缩短到3天。'}],
      tools:[{n:'Figma/即时设计',d:'金融产品原型'},{n:'Claude/GPT',d:'合规分析'},{n:'Axure',d:'复杂交互流程设计'},{n:'合规管理系统',d:'合规checklist管理'}],
      tips:['合规设计不是限制创新——是在规则内找到最优体验','风险揭示不是免责声明——要让客户真正理解风险','金融产品的"取消"和"确认"按钮要一样大——不能诱导操作','每次监管政策更新，第一时间用AI评估产品影响','产品设计评审会的第一项议程永远是"合规检查"'],
      quizzes:[
        {triggerSlide:2, q:'金融产品设计的第一原则是什么？',opts:['界面好看', '合规是一票否决项——任何设计决策先问合规吗再问好用吗', '功能越多越好', '模仿竞品'],ans:1, explain:'金融产品的合规是硬约束不是加分项：适当性管理、风险揭示、信息披露、客户确认、数据安全——每个设计决策都必须先过合规这关。'},
        {triggerSlide:4, q:'金融产品交互设计中建立信任的关键是？',opts:['多用红色突出重要信息', '金额大字显示+费用明确标注+风险主动告知+确认操作有仪式感', '操作越简单越好', '隐藏费用信息'],ans:1, explain:'金融产品信任设计四要素：金额大字显示（看错就是大问题）、费用明确标注（不藏在小字里）、风险主动告知（不要等客户踩坑）、确认操作有仪式感（如输入密码/短信验证）。'}
      ],
       },
    fin_pm5: { objectives:['学会用AI系统化分析FinTech竞品','掌握监管政策变化的AI影响评估方法','能生成竞品驱动的产品策略报告'],
      concepts:[{t:'FinTech竞争格局的分析框架',c:'金融科技领域的竞争需要从多个维度分析：牌照和资质（能做什么不能做什么，这是最大差异）、用户和场景（谁的生态更大、场景更多）、技术和数据（AI能力/数据积累/风控模型成熟度）、资金成本（大行有存款优势，互金靠ABS）。AI可以帮助系统化地收集和分析这些维度的信息。'},{t:'监管驱动vs市场驱动的产品演进',c:'金融产品的演进有两条主线：监管驱动（新规要求→产品改造→全行业统一变化）和市场驱动（用户需求→产品创新→竞品跟进）。PM需要同时关注两条线：监管变化是"必须做"的（没有选择）、市场变化是"想要做"的（有选择空间）。AI可以帮助分析监管文件的影响范围和市场动态的趋势。'}],
      steps:[{t:'第一步：竞品信息雷达',d:'建立竞品监控清单：蚂蚁集团、微众银行、招商银行、京东科技、度小满等。设定监控维度：新产品/新功能、牌照和资质变化、用户规模和增长、技术动态和AI应用。'},{t:'第二步：AI竞品深度分析',d:'每季度做一次深度竞品分析。用AI对比：产品矩阵（各自覆盖哪些金融产品线）、技术差异（AI/大数据/区块链应用程度）、用户策略（获客/留存/转化的打法）、合规策略（如何应对监管变化）。'},{t:'第三步：监管影响评估',d:'当新监管政策发布时，用AI快速评估影响：涉及的部门/产品/流程、整改的紧急程度和工作量、对业务指标的影响、竞品可能的应对策略。'},{t:'第四步：策略建议生成',d:'综合竞品+监管+市场信息，用AI生成季度策略建议：本季度必须做（合规+追平竞品）、应该做（差异化+新机会）、可以做（锦上添花）。'}],
      cases:[{s:'场景：蚂蚁集团发布了新的AI理财助手，团队焦虑',sol:'用AI快速分析它跟我们的差异：1)蚂蚁的优势是数据和流量，AI理财助手的核心是"帮你选产品"→这是我们的痛处；2)但它的AI推荐依赖支付宝生态数据，跨行客户覆盖不全→这是我们的机会；3)我们的突破口可以是"跨行资产全景分析+AI建议"——帮客户管理所有行的资产。'}],
      tools:[{n:'Claude/GPT',d:'竞品分析和策略生成'},{n:'36氪/华尔街见闻',d:'FinTech资讯'},{n:'企查查/天眼查',d:'竞品工商信息'},{n:'监管机构官网',d:'政策文件原文'}],
      tips:['竞品分析要看趋势不是看点——某个功能上线不说明什么','监管是金融行业的"游戏规则"——理解规则比优化产品更重要','不要让竞品分析引发焦虑——重点是"我们的优势在哪"','FinTech竞品分析要分层次：直接竞品（同类产品）、间接竞品（替代方案）','定期输出竞品洞察给管理层——让决策层有信息优势'],
      quizzes:[
        {triggerSlide:2, q:'FinTech竞品分析最核心的维度是？',opts:['只看产品功能', '牌照和资质（能做什么不能做什么）+用户和场景+技术和数据+资金成本', '只看价格', '只看用户量'],ans:1, explain:'FinTech竞争四维度：牌照资质（最大差异——没有牌照什么都不能做）、用户和场景（谁的生态更大）、技术和数据（AI/数据积累/风控模型）、资金成本（大行存款优势vs互金ABS）。'},
        {triggerSlide:4, q:'新监管政策发布时，PM最应该做什么？',opts:['等待法务部门给结论', '用AI快速评估影响：涉及哪些产品/流程+整改紧急度和工作量+对业务指标的影响', '忽略它', '直接停掉所有相关产品'],ans:1, explain:'监管变化=必须做的。AI快速评估：涉及部门/产品/流程→整改紧急度和工作量→业务指标影响→竞品可能应对。金融产品演进有两条主线：监管驱动（必须做）和市场驱动（可选择做）。'}
      ],
       },

    // 智能汽车×PM
    auto_pm1: { objectives:['学会用AI分析车载场景的用户数据','掌握智能座舱产品的需求挖掘方法','能生成面向座舱AI功能的需求文档'],
      concepts:[{t:'智能座舱的AI场景地图',c:'智能座舱的AI应用正在从"锦上添花"变成"核心体验"：语音助手不再是简单的指令执行，而是上下文感知的智能对话；导航不再是路径规划，而是综合路况/充电/日程的智能出行助手；个性化不再是记住座椅位置，而是基于驾驶行为和环境预测用户需求。PM需要从"功能思维"转向"场景思维"——不是问"AI能做什么功能"，而是问"在这个驾驶场景下用户需要什么"。'},{t:'车载场景的特殊约束',c:'设计车载AI产品有很多独特约束：安全性第一（任何交互不能分散驾驶注意力）、环境复杂（噪音/震动/光线变化）、用户状态受限（驾驶中不能看屏幕太久）、使用场景碎片化（平均每次驾驶30-60分钟）。这些约束不是限制，而是定义了好的车载产品应该是什么样的。'}],
      steps:[{t:'第一步：车载场景数据收集',d:'明确可用数据：语音助手使用日志、导航行为数据、座舱功能使用频率、用户反馈和评价。数据要脱敏并确保合规。'},{t:'第二步：AI场景分析',d:'用AI分析不同驾驶场景下的用户行为模式：通勤场景（高频短途，最关心路况和时效）、长途场景（关心充电/加油和休息）、接送场景（关心等待时间和乘客体验）。发现每个场景的未满足需求。'},{t:'第三步：需求定义和优先级',d:'用AI辅助定义需求：用户场景描述→当前痛点→期望体验→AI方案的可行性→预期价值。按"安全价值>便利价值>娱乐价值"排序。'},{t:'第四步：座舱AI功能PRD',d:'用AI生成座舱AI功能的PRD。包含：功能描述、适用场景、交互方式（语音/触控/手势）、安全性考量、技术可行性、验收标准。'}],
      cases:[{s:'场景：语音助手的"无法理解"率高达25%，用户抱怨"太笨"',sol:'AI分析无法理解的语音指令类型：Top3是目的地名称（生僻字/口音）、模糊指令（"找个安静的地方"）、复合指令（"导航回家顺便看看路上哪有加油站"）。需求方向：不是让AI更聪明，而是优化引导——在用户发出模糊指令时主动追问澄清，而不是直接说"无法理解"。'}],
      tools:[{n:'Claude/GPT',d:'场景分析和PRD生成'},{n:'Figma',d:'座舱HMI原型'},{n:'语音分析工具',d:'语音日志分析'},{n:'JIRA/飞书',d:'需求管理'}],
      tips:['车载场景的需求要从"驾驶安全"出发——不是所有AI功能都适合在车里用','语音交互要有"容错"设计——一次听不清就要换方式提示，不能卡住','导航是座舱最高频的需求——把这个做到极致比做一堆花哨功能更重要','每次开车都是一次"用户访谈"——真实使用场景比实验室测试更准','座舱AI的终极目标不是"替代手机"，而是让驾驶者"不想看手机"'],
      quizzes:[
        {triggerSlide:2, q:'设计车载AI产品的核心思维转换是什么？',opts:['从功能思维到场景思维——问在这个驾驶场景下用户需要什么而非AI能做什么功能', '功能越多越好', '模仿手机App', '只关注娱乐功能'],ans:0, explain:'车载AI要从“功能思维”转向“场景思维”：通勤场景（关心路况和时效）→AI做什么；长途场景（关心充电和休息）→AI做什么；接送场景（等待+乘客体验）→AI做什么。场景决定功能。'},
        {triggerSlide:4, q:'语音助手无法理解率高时，根因通常不是AI不够聪明，而是？',opts:['语音识别技术太差', '缺乏引导设计——模糊指令时没有主动追问澄清，而是直接说无法理解', '用户说话不标准', '硬件太差'],ans:1, explain:'用户发出模糊指令或复合指令时，AI需要主动追问澄清，而非直接拒绝。好的引导设计比更强的AI更有效。'}
      ],
       },
    auto_pm2: { objectives:['学会用AI分析车联网用户行为数据','掌握驾驶行为和能源补充模式的分析方法','能生成基于用户数据的产品优化建议'],
      concepts:[{t:'车联网数据的分析价值',c:'现代汽车每天产生大量数据：驾驶数据（速度/加速度/刹车/转弯）、位置数据（常去地点/路线偏好）、车辆数据（电池/油耗/胎压/故障码）、座舱数据（功能使用/设置偏好/语音指令）。这些数据组合在一起，能描绘出完整的用户画像和行为模式。AI的价值在于从海量低价值密度的数据中提取高价值的洞察。'},{t:'驾驶行为与产品设计的关系',c:'驾驶行为数据能告诉PM很多用户没说的事情：激进型驾驶者可能对"运动模式"和"加速性能"更敏感；经济型驾驶者可能最关注"能耗排名"和"节能建议"；新手驾驶者可能需要更多的"安全提醒"和"驾驶辅助"。这些洞察可以直接转化为产品功能的设计方向。'}],
      steps:[{t:'第一步：数据类型梳理',d:'梳理可用的车联网数据维度：驾驶行为（加速度分布/制动频率/巡航比例）、出行模式（通勤/周末/长途/短途）、能源行为（充电时段/快充vs慢充/充电前的剩余里程）、座舱习惯（常用功能/设置偏好/语音使用频率）。'},{t:'第二步：AI用户分群',d:'用AI基于多维数据做用户聚类。常见分群：通勤族（工作日固定路线）、周末出游族（周末高频出行）、科技发烧友（高频使用座舱功能）、佛系驾驶者（平均车速低、极少急加速刹车）。'},{t:'第三步：痛点发现和需求洞察',d:'分析每个用户群的行为特征，发现痛点：通勤族可能最关心路况预测和充电规划、科技发烧友可能希望更多个性化设置、佛系驾驶者可能更适合"自动模式"而非复杂设置。'},{t:'第四步：产品优化建议',d:'针对每个用户群的痛点，用AI生成产品优化建议。建议要有"预期改善指标"——比如"为通勤族优化充电规划功能，预计提升满意度X%、降低续航焦虑投诉Y%"。'}],
      cases:[{s:'场景：电动车的"续航焦虑"投诉居高不下',sol:'AI分析发现：不是续航不够，是续航预测不准。80%的投诉发生在"表显续航突然大幅下降"时——比如上高速或开空调后。用户不是真的跑不到，是不知道能不能跑到。改进方向：不是堆更大电池，而是做更准的"动态续航预测"——基于驾驶风格/路况/天气/空调使用实时调整续航估算。'}],
      tools:[{n:'企业版AI',d:'车联网数据安全分析'},{n:'Python/Pandas',d:'驾驶数据处理'},{n:'Tableau',d:'用户画像可视化'},{n:'Claude/GPT',d:'洞察报告生成'}],
      tips:['车联网数据是座舱产品PM最重要的决策依据','驾驶行为没有好坏——激进的不是坏用户，是不同需求','用户抱怨"续航不准"的根因通常是"估算模型不考虑实际场景"','车联网数据的时效性很重要——昨天的充电习惯可能跟今天不同','做用户画像时要考虑"偶尔模式"——周末的驾驶风格和平时完全不同'],
      quizzes:[
        {triggerSlide:2, q:'车联网数据对PM最核心的价值是？',opts:['存储大量数据', '驾驶行为数据直接反映用户偏好和需求——激进型需要运动模式，经济型关注能耗排名', '卖数据赚钱', '只做统计报表'],ans:1, explain:'驾驶行为告诉你用户没说的事：激进驾驶者→对运动模式和加速性能敏感；经济驾驶者→最关注能耗排名和节能建议；新手→需要安全提醒和驾驶辅助。数据=产品方向。'},
        {triggerSlide:4, q:'电动车续航焦虑投诉居高不下的根因通常是？',opts:['电池不够大', '续航预测不准——表显续航不考虑驾驶风格/路况/空调等实际用电', '用户太焦虑', '充电桩太少'],ans:1, explain:'80%的续航焦虑投诉发生在“表显续航突然大幅下降”时。用户不是真的跑不到，是不知道能不能跑到。改进方向不是堆电池，而是做更准的动态续航预测。'}
      ],
       },
    auto_pm3: { objectives:['学会用AI管理自动驾驶数据闭环','掌握Corner Case的分析和优先级排序方法','能基于测试数据驱动智驾产品迭代决策'],
      concepts:[{t:'自动驾驶数据闭环的概念',c:'自动驾驶的核心是"数据驱动迭代"：路测收集数据→标注和清洗→模型训练→仿真验证→OTA更新→再收集数据。每一环的数据质量和效率都影响最终产品的体验。PM要管理的不是模型本身，而是这个闭环的"效率"和"质量"——数据收集是否覆盖了足够多的场景、标注质量是否达标、模型更新的节奏是否合理。'},{t:'Corner Case管理策略',c:'Corner Case（长尾场景）是自动驾驶最大的挑战——99%的场景很好处理，但剩下1%决定了安全性和用户体验。例如：临时施工的非常规路障、被遮挡的交通标志、极端天气+夜间+拥堵的组合场景。AI可以帮助分类和优先级排序Corner Case：发生频率（多罕见）× 危险程度（出了事多大影响）× 用户感知（用户是否注意到来判断）。'}],
      steps:[{t:'第一步：路测数据管理',d:'建立路测数据的管理体系：场景分类（高速/城市/泊车/夜间/雨天）、事件标签（接管/急刹/碰撞预警/规划异常）、数据质量检查（传感器数据完整性/标注准确性）。用AI辅助做数据质量评估。'},{t:'第二步：Corner Case发现和分类',d:'用AI从路测日志中自动识别Corner Case。分析维度：场景类型、发生频率、系统表现（正确/错误/不确定）、严重程度、与竞品对比。建立Corner Case优先级矩阵。'},{t:'第三步：模型迭代决策',d:'基于Corner Case分析结果，用AI辅助制定模型迭代计划：本期重点解决哪些场景、预计改善效果、所需数据和计算资源、上线时间预估。'},{t:'第四步：版本效果评估',d:'建立模型版本间的对比评估体系：A/B对比新老模型在相同场景下的表现、回归测试确保新版本不会"修好A搞坏B"、用户体感指标（接管率/舒适度评分）。'}],
      cases:[{s:'场景：某个路口一直被报告为"系统表现不稳定"',sol:'AI分析该路口的所有路测数据：发现问题是该路口有"潮汐车道"——早高峰和晚高峰车道方向不同。模型在早高峰数据上训练，但下午经过时车道方向变了就不知道怎么走了。方案：(1)短期：加入潮汐车道的时间规则；(2)长期：让模型根据交通标志和车流动态识别车道方向。'}],
      tools:[{n:'数据标注平台',d:'标注质量管理和评估'},{n:'仿真平台',d:'虚拟场景生成和测试'},{n:'Python/MLOps',d:'模型评估和对比'},{n:'JIRA/Linear',d:'迭代管理和追踪'}],
      tips:['Corner Case是自动驾驶产品的"硬骨头"——啃不完但一直在啃','数据闭环的效率比数据量更重要——能快速从数据到改进才是关键','模型迭代不是越勤越好——每次OTA更新用户都要适应','仿真永远不能替代真实路测——仿真通过的场景真实世界可能还是有问题','智驾PM最重要的能力是"判断哪些Corner Case该优先解决"'],
      quizzes:[
        {triggerSlide:2, q:'自动驾驶数据闭环中最关键的环节是？',opts:['数据收集越多越好', '数据→标注→训练→仿真→OTA→再收集，每个环节的效率和质量', '只关注模型训练', '只做仿真不做路测'],ans:1, explain:'数据闭环的效率比数据量更重要：路测数据收集→标注质量→模型训练→仿真验证→OTA更新→新一轮路测。PM要管理的是这个闭环的效率和每个环节的质量。'},
        {triggerSlide:4, q:'Corner Case管理的策略重点是？',opts:['解决所有Corner Case', '优先级排序：发生频率×危险程度×用户感知——先解决高频+高危的', '忽略Corner Case', '随机处理'],ans:1, explain:'Corner Case永远解决不完（长尾效应）。正确策略：按频率×危险度×用户感知排序——先解决频繁发生+高危险+用户明显感知的Case，低频无害的可以后处理。'}
      ],
       },
    auto_pm4: { objectives:['学会用AI设计多模态车载交互体验','掌握语音/触控/手势/视觉的协同设计原则','能评估HMI设计的驾驶安全风险'],
      concepts:[{t:'多模态交互的设计哲学',c:'车载场景天然适合多模态交互——驾驶时不能用眼看（视觉受限）、停车时可以用手操作（触控最佳）、任何场景下都能说话（语音普适）、新手可能需要更多视觉引导。设计原则：每个模态有最适合的场景；模态之间无缝切换（"导航到XX"→语音输入，确认→触控点击）；冗余设计保障安全（一个模态失效时有备选）。'},{t:'驾驶安全与HMI设计',c:'车载HMI设计的核心约束是"分心管理"：ISO标准和NHTSA指南规定了驾驶中可接受的视觉分心时间（通常<2秒/次，累计<12秒/任务）。AI可以帮助评估HMI设计方案的分心风险：操作步数、每步需要的视觉注视时间、任务复杂度。好的设计让驾驶者在"几乎不看你"的情况下完成操作。'},{t:'车载AI交互的新范式',c:'传统的车载交互是"用户主动操作"——点屏幕、按按钮、说指令。AI带来的新范式是"系统主动服务"——系统预测用户需求并主动建议，"您常在这个时间去公司，路上有点堵，建议15分钟后出发"。"主动服务"的设计难点是：什么该主动什么不该、什么时机出现不打扰、用户如何优雅地拒绝。'}],
      steps:[{t:'第一步：场景分析和模态选择',d:'分析每个功能的使用场景，选择最合适的交互模态：驾驶中→语音为主+极简视觉确认；停车/等待→触控为主+视觉详情；副驾/停车→手势+触控+大屏。'},{t:'第二步：AI生成交互流程',d:'描述使用场景和约束条件，让AI生成多模态交互流程图。标注每个步骤的交互方式、异常处理、模态切换逻辑。'},{t:'第三步：安全评估',d:'用AI评估交互流程的安全性：驾驶场景下的视觉分心时间、操作步数、单步操作复杂度。标注可能存在安全风险的步骤并提出优化建议。'},{t:'第四步：用户测试方案',d:'用AI生成用户测试方案：测试场景设计（正常/压力/疲劳场景）、测试指标（任务完成率/完成时间/错误率/主观评分）、不同用户群的测试要点。'}],
      cases:[{s:'场景：用户在高速行驶中想切换音乐播放列表',sol:'不安全的做法：让用户在屏幕上滑滑滑找歌（分心>10秒）。安全的做法：语音说"换点high的歌"→系统自动切换到快节奏播放列表→仪表盘/HUD显示"已切换：运动歌单"（1秒确认）。全程驾驶者视线不离开路面。这就是多模态协同的价值。'}],
      tools:[{n:'Figma/Sketch',d:'HMI原型设计'},{n:'Unity/Unreal',d:'3D车载交互原型'},{n:'眼动仪/Tobii',d:'分心评估'},{n:'Claude/GPT',d:'交互设计分析'}],
      tips:['任何需要在驾驶时操作的交互，3步以上就要重新设计','语音不是万能——在噪音环境或乘客交谈时语音效果很差','HUD是驾驶中最安全的信息展示方式——关键信息放HUD','"一把回到主页"要有物理按钮——触摸屏不能完全替代实体键','设计完一定要在真实驾驶场景中测试——桌面上的完美≠车里的好用'],
      quizzes:[
        {triggerSlide:2, q:'车载多模态交互的核心设计原则是？',opts:['所有功能都用语音', '每个模态有最适合的场景，模态间无缝切换，冗余设计保障安全', '只用触摸屏', '语音和触控不能混用'],ans:1, explain:'多模态原则：驾驶时语音为主+极简视觉确认；停车时触控+视觉详情；任何场景都能说话；模态间无缝切换。冗余设计：一个模态失效时有备选。'},
        {triggerSlide:4, q:'车载HMI设计中关于分心的硬约束是？',opts:['没有约束', '单次视线离开路面<2秒，单任务累计<12秒（ISO/NHTSA标准）', '可以看5秒', '只看设计规范'],ans:1, explain:'驾驶分心的硬约束：单次视觉分心<2秒，单任务累计<12秒。任何需要在驾驶时操作超过3步的交互都需要重新设计。这是安全红线而非设计建议。'}
      ],
       },
    auto_pm5: { objectives:['学会用AI系统化分析智能汽车竞品','掌握智驾技术路线的研究方法','能基于行业趋势制定产品规划'],
      concepts:[{t:'智能汽车竞争格局',c:'智能汽车的竞争是"软件定义汽车"时代的全面竞争。竞争维度包括：智驾能力（L2/L2+/L3落地进度和体验）、座舱智能化（语音/导航/生态/个性化）、OTA能力（更新频率和内容质量）、数据闭环效率（从路测到模型更新的速度）。AI可以帮助系统化地追踪这些维度的竞品动态。'},{t:'技术路线的战略选择',c:'智驾领域的技术路线之争（纯视觉 vs 多传感器融合、高精地图 vs 轻地图 vs 无图、规则驱动 vs 数据驱动）本质上是"成本/体验/安全"的三角平衡。PM不需要选择技术路线，但需要理解每条路线的优劣势和适用场景，以及竞品的选择逻辑。AI可以帮助分析各技术路线的落地效果和演进趋势。'}],
      steps:[{t:'第一步：竞品技术雷达',d:'建立主要竞品的技术追踪矩阵：特斯拉/蔚来/小鹏/理想/华为/比亚迪。追踪维度：智驾功能落地时间表、核心传感器配置、算法架构演进、用户口碑和体验评分。'},{t:'第二步：AI竞品体验对比',d:'用AI汇总竞品评测、用户反馈、媒体评测中的关键信息，生成对比分析：各自的优势场景和弱势场景、用户最满意和最不满意的功能、OTA更新的内容和用户反响。'},{t:'第三步：技术趋势研究',d:'追踪自动驾驶的前沿技术动态：BEV+Transformer/占用网络/端到端/大模型上车。用AI分析每项技术的成熟度和落地可行性。'},{t:'第四步：产品规划建议',d:'综合竞品分析+技术趋势+用户需求+公司资源，用AI生成12-18个月产品功能规划。标注：必做功能（追平行业基线）、差异化功能（建立竞争壁垒）、探索功能（技术预研）。'}],
      cases:[{s:'场景：竞品纷纷宣布"城市NOA"，公司要决定是否跟进',sol:'用AI做三件事：1)分析竞品"城市NOA"的实际体验（不是看发布会，是看真实用户评测）→发现多数竞品的城市NOA只能在特定城市特定路段使用，用户口碑一般；2)分析自身优势→高速NOA体验已经是行业顶尖，用户对高速场景更满意；3)结论→先把高速NOA做到100分，城市NOA作为差异化长期投入。'}],
      tools:[{n:'Claude/GPT',d:'竞品分析'},{n:'汽车之家/懂车帝',d:'用户口碑和评测'},{n:'专利检索',d:'技术方向追踪'},{n:'行业报告',d:'IHS/麦肯锡汽车报告'}],
      tips:['不要被竞品的PPT功能迷惑——要看真实用户的实际体验','智驾的发展不是线性的——"最后一公里"（Corner Case）往往最难','产品规划要区分"做给投资人看的"和"做给用户用的"','OTA能力是智能汽车的核心竞争力——迭代速度=产品生命力','关注传统车企的转型速度——他们不会是永远的"慢鱼"'],
      quizzes:[
        {triggerSlide:2, q:'智能汽车竞品分析最应该关注什么？',opts:['只看发布会PPT', '用户真实体验和口碑——不是看发布了什么功能，是看实际好不好用', '只看销量', '只看技术参数'],ans:1, explain:'不要被竞品的PPT功能迷惑。要看：真实用户评测和口碑、功能实际覆盖场景（不是“支持”而是在哪些城市哪些路能真正用）、用户最满意和最不满意的功能。'},
        {triggerSlide:4, q:'制定智驾产品规划时，正确的优先级是？',opts:['追平所有竞品功能', '先把核心场景（高速NOA）做到100分，差异化场景（城市NOA）长期投入', '所有功能同步开发', '只做差异不做基础'],ans:1, explain:'产品规划策略：必做功能（追平行业基线）→先把高频场景做到极致；差异化功能（建立竞争壁垒）→长期投入但不急于追平竞品的PPT功能；探索功能（技术预研）。'}
      ],
       },

    // 日化快消×PM
    cpg_pm1: { objectives:['学会用AI从海量消费者反馈中提取产品创新信号','掌握社媒/电商数据的消费者洞察方法','能基于洞察生成新产品概念Brief'],
      concepts:[{t:'快消品消费者洞察的数据来源',c:'快消品的消费者数据极其丰富但碎片化：电商评论（京东/天猫/拼多多）、社媒内容（小红书/抖音/微博）、搜索数据（百度/淘宝搜索趋势）、私域数据（企业微信/会员系统）。AI的价值在于把这些碎片拼成完整的"消费者声音全景"——不是听一个人说什么，而是听100万人在说什么。'},{t:'从数据到产品创新',c:'消费者反馈中最有价值的不是"我想要XX"，而是隐藏在产品评价中的"如果...就好了"。例如："这个面霜保湿很好，就是太油了"→机会：保湿但不油腻的面霜；"包装很好看，但用到最后挤不出来很浪费"→机会：真空泵包装。AI可以批量扫描评价，自动识别这些"可行动的产品洞察"。'}],
      steps:[{t:'第一步：多渠道数据收集',d:'从电商平台、社媒、客服系统收集消费者反馈数据。清洗数据：去重、去除刷单/营销内容、提取有实质性评价的内容。'},{t:'第二步：AI情感和需求分析',d:'用AI对反馈做情感分析（正/负/中性）和需求分类：功效相关、体验相关、包装相关、价格相关、服务相关。找出高频负面和高频期望。'},{t:'第三步：产品创新机会识别',d:'让AI从分析结果中提取产品创新机会。每个机会包含：消费者原话、需求量级、当前竞品表现、技术可行性评估。'},{t:'第四步：产品概念Brief生成',d:'基于创新机会，用AI生成新产品概念Brief：产品定位、目标人群、核心卖点、与竞品的差异点、初步配方/成分方向。'}],
      cases:[{s:'场景：某面霜产品的差评集中在"过敏"和"搓泥"',sol:'AI深入分析差评：过敏的消费者中70%提到"脸颊泛红"——典型的敏感肌反应。进一步分析发现，同品牌的敏感肌系列却很少收到过敏投诉。洞察：不是产品不好，是消费者选错了系列。改进方向：在购买页增加"肤质适配测试"，引导敏感肌用户选择敏感肌系列。'}],
      tools:[{n:'Claude/GPT',d:'消费者反馈分析'},{n:'小红书/抖音数据分析',d:'社媒趋势追踪'},{n:'电商评论分析工具',d:'评价批量处理'},{n:'飞书多维表格',d:'需求管理和追踪'}],
      tips:['10条好评不如1条差评有价值——差评告诉你要改进什么','消费者说的不一定是他们真正在乎的——看行为比看语言更准','产品创新机会要在"消费者想要"和"技术可实现"之间找交集','关注"竞品好评中提到的"——说明这是消费者在乎的价值点','趋势发现要有时效性——社媒上的热点1个月后就过时了'],
      quizzes:[
        {triggerSlide:2, q:'快消品消费者洞察最有价值的数据来源是？',opts:['只看问卷调研', '碎片化数据的全景整合——电商评论+社媒内容+搜索趋势+私域数据', '只看销量数据', '只看竞品动态'],ans:1, explain:'快消消费者数据极度碎片化：电商评论（京东/天猫）、社媒（小红书/抖音）、搜索趋势、私域数据。AI的价值就是把这些碎片拼成全景图。'},
        {triggerSlide:4, q:'差评中隐藏的最有价值的信息是什么？',opts:['差评就是用户不喜欢', '如果...就好了——隐藏在产品评价中的创新机会信号', '差评没用', '差评都是恶意差评'],ans:1, explain:'消费者评价中最有价值的是“如果...就好了”——“保湿很好，就是太油了”→机会：保湿不油腻的面霜。这些可行动的产品洞察是创新的金矿。'}
      ],
       },
    cpg_pm2: { objectives:['学会用AI分析消费者购买决策路径','掌握复购驱动因素的AI分析方法','能构建消费者分群和差异化运营策略'],
      concepts:[{t:'快消品消费者决策模型',c:'快消品的购买决策跟耐用品不同：决策速度快（几秒到几分钟）、受情绪和习惯影响大（"看到了就想买"）、品牌忠诚度相对低（容易被促销和尝新吸引）。AI可以分析完整购买路径：触达（在哪里看到）→兴趣（为什么点击）→决策（为什么选A不选B）→购买（是否顺利）→复购（是否还会买）。每个环节的转化率优化就是产品和运营的工作。'},{t:'复购的秘密',c:'快消品的复购 = 产品效果满意度 × 品牌情感连接 × 购买便利性 × 价格接受度。任何一个因子为零，复购就是零。AI可以帮助分析：复购用户和流失用户在行为上有什么不同、什么触发因素能提高复购率（如用完了提醒/会员专属优惠/新品试用）、不同品类的复购周期规律（面霜3个月、洗发水2个月）。'}],
      steps:[{t:'第一步：购买路径分析',d:'用AI分析用户从首次接触到购买的完整路径：曝光渠道分布、浏览行为、加购/收藏行为、购买决策时间、转化漏斗各环节的流失率。'},{t:'第二步：复购行为分析',d:'分析复购用户和一次购买用户的差异：产品偏好（什么产品更容易产生复购）、购买时机（什么时候买第二次）、行为特征（复购前有什么信号）。'},{t:'第三步：流失预警和干预',d:'建立AI流失预警模型：识别"有流失风险"的用户（如使用周期已到但未复购）。设计干预策略：个性化优惠券/使用提醒/新品推荐。'},{t:'第四步：分群运营策略',d:'基于购买行为做用户分群：忠诚用户、价格敏感用户、尝新用户、沉睡用户。为每类设计差异化的产品和运营策略。'}],
      cases:[{s:'场景：某洗发水品牌复购率只有18%，远低于行业平均的30%',sol:'AI分析发现：不是产品不好（好评率92%），是"买一瓶用半年"——复购周期太长。而且用户用完时通常已经忘了上次买的什么品牌。改进：推出"小瓶装试用装+正装"组合（缩短复购周期）、在使用后第5周（快用完时）推送复购提醒、会员订阅制（自动定期配送）。'}],
      tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'企业微信/个推',d:'用户触达和推送'},{n:'Claude/GPT',d:'分群策略生成'},{n:'CRM/CDP',d:'用户数据平台'}],
      tips:['快消品的复购是生命线——获取一个新客户的成本是留住老客户的5倍','推送时机比推送内容更重要——用户快用完时的提醒效果最好','分群不要太细——3-5个群体即可，太细无法执行','复购率低的根因往往是"产品不够好"或"用户忘了你"','试用装是小钱买大复购——降低首次决策成本是快消品的通用法则'],
      quizzes:[
        {triggerSlide:2, q:'快消品复购的核心公式是什么？',opts:['复购=产品质量', '复购=产品效果满意度×品牌情感连接×购买便利性×价格接受度', '复购=促销力度', '复购=广告投放'],ans:1, explain:'复购的四个因子是乘积关系——任何一个为零，复购为零。产品不好（0分）→复购=0；买不到（0分）→复购=0；太贵（0分）→复购=0。AI可以帮你量化每个因子的得分和改善空间。'},
        {triggerSlide:4, q:'复购率从18%提升到30%，AI推荐的最有效的策略通常是？',opts:['加大广告投放', '缩短复购周期（如小包装+订阅制）+使用后用AI识别流失信号精准触达', '大幅降价', '增加产品线'],ans:1, explain:'复购率低通常不是产品不好，是用户忘了你。策略：缩短复购周期（试用装→小包装→订阅制）+AI识别流失信号（使用周期已到但未复购→个性化提醒+优惠）。'}
      ],
       },
    cpg_pm3: { objectives:['学会用AI分析市场趋势和研发数据','掌握成分/配方层面的竞品分析方法','能生成数据驱动的产品创新方向报告'],
      concepts:[{t:'快消品的产品创新方法',c:'快消品的产品创新有三个来源：市场拉动（消费者想要什么）、技术推动（新的原料/配方/工艺能做什么）、竞品跟随（竞品做了什么我们怎么做更好）。AI可以同时分析这三股力量：消费者数据告诉你"需求是什么"、原料/技术数据告诉你"能做什么"、竞品数据告诉你"别人在做什么"。三股力量交叉的地方就是最好的创新机会。'},{t:'成分和配方的分析框架',c:'美妆/食品行业的成分分析是PM的基本功：宣称成分（主打卖点）、配方架构（基础体系+活性物+防腐+香精）、浓度梯度（活性物的有效浓度）、协同效应（A+B>C）。AI可以帮助批量对比竞品的成分表和功效宣称，快速发现差异化和机会点。'}],
      steps:[{t:'第一步：市场趋势扫描',d:'用AI分析行业报告和社媒数据，提取上升趋势的关键词：新兴成分、消费理念、使用场景、包装创新。建立趋势热度排名。'},{t:'第二步：竞品成分对标',d:'收集主要竞品的产品成分表（备案信息/产品详情页），用AI做对比分析：成分差异点、宣称的匹配度、成本结构推估。'},{t:'第三步：消费者需求匹配',d:'将趋势和竞品分析结果与消费者洞察（Phase 1的成果）交叉匹配。找到"消费者想要+趋势上升+竞品未充分满足"的机会窗口。'},{t:'第四步：创新方向报告',d:'用AI生成季度产品创新方向报告：3-5个创新方向、每个方向的消费者验证、竞品差异化分析、技术和成本可行性、预期市场效果。'}],
      cases:[{s:'场景：精华品类增长很快但公司没有爆款，不知道该做什么方向',sol:'AI三步分析：1)趋势→"早C晚A"概念持续火爆，但A醇有刺激性问题→"温和A醇替代成分"是机会；2)竞品→头部品牌的A醇精华主打"高浓度"，副作用是泛红脱皮→差异化方向：温和但有效的A醇替代；3)找研发确认→补骨脂酚（Bakuchiol）是植物源A醇替代，温和不刺激。产品方向确定：温和抗老精华。'}],
      tools:[{n:'Claude/GPT',d:'趋势分析和成分研究'},{n:'美丽修行/成分APP',d:'成分数据库'},{n:'Nint任拓/魔镜',d:'电商数据'},{n:'行业展会/期刊',d:'新原料和新技术'}],
      tips:['趋势不是追热点——是判断什么会从"小众"变成"主流"','成分分析要懂"有效浓度"——很多产品加了成分但浓度不够是噱头','最好的创新来自"消费者需求×技术可实现"的交集','每季度做一次趋势更新——消费品市场变化太快','不要只盯着竞品——跨品类借鉴往往能带来真正的突破'],
      quizzes:[
        {triggerSlide:2, q:'快消品产品创新的三个来源是什么？',opts:['只靠消费者反馈', '市场拉动（消费者想要）+技术推动（新原料/工艺能做）+竞品跟随（别人做了什么）三股力量交叉', '只靠研发部门', '只靠竞品分析'],ans:1, explain:'最好的创新机会在三股力量交叉处：消费者告诉你需求是什么+技术告诉你能做什么+竞品告诉你别人在做什么。AI可以同时分析这三股力量，找到最佳创新窗口。'},
        {triggerSlide:4, q:'分析竞品成分表时，最应该关注什么？',opts:['成分列表越长越好', '宣称成分（主打卖点）+配方架构+活性物有效浓度+协同效应+差异化空间', '只看主打成分', '只看价格不看成分'],ans:1, explain:'竞品成分分析五维度：宣称成分（卖点是什么）、配方架构（基础体系+活性物）、浓度梯度（是否达到有效浓度）、协同效应（A+B>C）、差异化空间（我们能做到什么不同）。'}
      ],
       },
    cpg_pm4: { objectives:['学会用AI高效生产多渠道营销内容','掌握品牌调性的AI控制方法','能构建AI驱动的内容生产流水线'],
      concepts:[{t:'AI内容的品牌一致性',c:'快消品的内容营销极度依赖品牌调性：同一个产品，奢侈品牌说的是"永恒优雅"，大众品牌说的是"性价比之王"。AI最大的风险不是写不好，是"写成了别人"。解决方案：给AI输入品牌语言指南（品牌人设、核心话术、禁用词、经典句式）、提供品牌过往优质内容作为few-shot参考、建立内容审核checklist。'},{t:'多渠道内容的生产策略',c:'快消品在不同渠道需要不同的内容：电商详情页→功能+卖点+信任背书（专业长文案）、小红书→真实体验+情绪共鸣（口语化+emoji）、抖音→前3秒抓眼球+快节奏+行动呼吁、公众号→品牌故事+深度内容。AI可以将核心产品信息转化为适配各渠道的"素材包"。'}],
      steps:[{t:'第一步：建立品牌语言指南',d:'用AI辅助生成品牌语言指南：品牌人设描述、核心话术库、禁用词清单、经典文案案例、不同渠道的风格指引。'},{t:'第二步：AI内容批量生产',d:'输入产品核心信息，让AI生成多渠道内容包：电商详情页文案、社交平台种草文、短视频脚本、广告素材文案、PR稿。'},{t:'第三步：内容质量审核',d:'建立AI+人工的内容审核流程：AI初审（品牌调性检查+事实准确性+合规性）→人工复审（创意质量+消费者感知）。'},{t:'第四步：内容效果追踪',d:'追踪每条AI生成内容的真实效果（点击率/转化率/互动量），让AI分析"什么类型的内容效果好"，持续优化品牌语言指南和AI指令。'}],
      cases:[{s:'场景：新品上市需要同时产出20条不同渠道的内容，时间只有3天',sol:'用AI：第1天→输入产品核心信息和品牌指南，AI生成30条内容初稿（电商5条+小红书10条+抖音5条+公众号2条+PR稿3条+朋友圈5条）；第2天→AI初审+人工精选15条+修改；第3天→定稿+排期发布。效率提升5倍，而且内容风格统一。'}],
      tools:[{n:'ChatGPT/Claude',d:'多渠道内容生成'},{n:'Jasper/Copy.ai',d:'营销文案AI'},{n:'Midjourney/SD',d:'内容配图'},{n:'飞书/Notion',d:'内容日历管理'}],
      tips:['品牌语言指南是AI内容质量的"宪法"——花时间做好','AI生成内容≠不用审核——品牌调性和事实准确性必须人工把关','好的AI指令要包含"品牌人设+渠道风格+目标人群+字数范围+禁忌"','AI内容模板化——高频内容类型建立模板，效率更高','追踪AI内容的真实数据，让AI自己学习"什么内容更好"'],
      quizzes:[
        {triggerSlide:2, q:'AI内容营销最大的风险是什么？',opts:['写得太快', '写成了别的品牌——不同品牌人设下同一产品的表达完全不同，AI容易丢失品牌调性', '内容太短', '没有图片'],ans:1, explain:'AI最大风险不是写不好，是写成了别人。同一个产品：奢侈品牌说永恒优雅，大众品牌说性价比之王。解决方案：建立品牌语言指南（品牌人设+核心话术+禁用词+经典句式）作为AI输入。'},
        {triggerSlide:4, q:'多渠道内容生产的最佳策略是？',opts:['所有渠道发一样的内容', '核心产品信息→AI转化为各渠道适配版本（电商专业/小红书口语/抖音快节奏）→人工审核发布', '每个渠道独立创作', '只做一个渠道'],ans:1, explain:'高效策略=一个核心素材→AI多渠道适配：电商详情页（专业+信任背书）、小红书（口语化+体验感）、抖音（前3秒抓眼球+快节奏）、公众号（深度+品牌故事）。AI生成+人工审核。'}
      ],
       },
    cpg_pm5: { objectives:['学会用AI自动监控竞品动态','掌握市场份额变化的分析方法','能生成竞品驱动的策略调整建议'],
      concepts:[{t:'快消品竞品监控体系',c:'快消品的竞争态势变化速度极快——新品上市、价格调整、促销活动、渠道变化每天都在发生。AI可以实现：新品自动发现和成分/卖点分析、价格变动实时监控、促销活动识别和对比、渠道覆盖和货架份额追踪。从"每周看报告"变成"实时监控+日报摘要"。'},{t:'份额变化的归因分析',c:'市场份额的变化需要归因：是新品上市抢走了份额（需要产品创新应对）、是价格促销拉走了消费者（需要考虑价格策略）、是渠道覆盖不足（需要加强铺货）、是品牌心智下降（需要加强品牌营销）。每种原因对应不同的对策。AI可以帮你从数据中判断"为什么变了"。'}],
      steps:[{t:'第一步：竞品监控清单',d:'确定监控的竞品清单和监控维度：产品（新品/成分/功效/包装/价格）、渠道（铺货率/货架位置/促销力度）、营销（投放量/内容方向/KOL合作）、消费者（口碑变化/好评率趋势/差评主题）。'},{t:'第二步：AI自动数据收集',d:'设定AI定期扫描规则：电商平台→新品上架+价格变化+评价趋势；社媒→品牌讨论量和情感倾向；渠道→促销活动识别。'},{t:'第三步：月度竞品报告',d:'用AI生成月度竞品报告：本月关键动态、市场份额估算、价格带变化、新品分析、消费者口碑对比、策略建议。'},{t:'第四步：策略响应',d:'基于竞品动态制定应对策略：竞品大打价格战→是否跟进/如何差异化应对；竞品推出创新产品→评估是否需要快速跟进；竞品开拓新渠道→评估该渠道的机会和风险。'}],
      cases:[{s:'场景：主要竞品突然全线降价20%，市场份额被快速侵蚀',sol:'AI快速分析：竞品的降价不是清仓——所有渠道同步降，是战略性的。检查竞品成本结构（包装简化/成分替代）→发现他们换了更便宜的包材。评估：我们降价跟进会伤利润且无法持续。策略：不跟进价格战，而是强化"品质不妥协"的品牌定位+推出高性价比副线产品。'}],
      tools:[{n:'电商数据分析工具',d:'价格/销量监控'},{n:'小红书/抖音分析',d:'社媒口碑追踪'},{n:'Claude/GPT',d:'竞品报告生成'},{n:'Nielsen/Kantar',d:'市场份额数据'}],
      tips:['竞品监控要自动化——手动收集赶不上市场变化速度','关注竞品的"结构性变化"（换原料/换包材/换渠道）而非表面变化','价格战不要轻易跟进——先分析竞品的成本结构是否有变化','月报要简洁——一页纸说清楚"变什么+为什么变+怎么办"','最好的防御是进攻——不要只盯着竞品做了什么，要自己创造新需求'],
      quizzes:[
        {triggerSlide:2, q:'快消品竞品监控的关键变化是什么？',opts:['监控越频繁越好', '从每周看报告变成实时监控+AI日报摘要——快速响应市场变化', '手动收集最准确', '只监控价格'],ans:1, explain:'快消品市场变化极快（每天都有新品/调价/促销）。AI可以实现：新品自动发现+成分/卖点分析+价格变动实时监控+促销活动识别+渠道覆盖追踪。从周报变日报。'},
        {triggerSlide:4, q:'竞品全线降价抢市场时，最不应该做的反应是？',opts:['分析竞品降价是否可持续（成本结构变化？）', '盲目跟进价格战——先分析对手是战略性降价还是清仓甩卖', '强化自身差异化定位', '评估是否推高性价比副线'],ans:1, explain:'面对竞品降价：1) AI分析竞品成本结构（包材替换？成分替代？）→判断是否可持续；2) 不盲目跟进价格战（伤利润且不可持续）；3) 强化品质定位+推高性价比副线差异化应对。'}
      ],
       },

    // 互联网×PM
    internet_pm1: { objectives:['学会用AI从用户反馈中挖掘互联网产品需求','掌握评论/社区/行为数据的洞察方法','能基于洞察生成结构化PRD'],
      concepts:[{t:'互联网用户声音的三大来源',c:'互联网产品的用户需求藏在三类数据里：评论与评分（应用商店、电商评价、社媒吐槽——用户"说出来"的需求）、社区与反馈（论坛、客服工单、问卷——用户"讨论"的需求）、行为与数据（点击、停留、转化、流失——用户"做出来"的需求）。AI的核心价值是把这三类非结构化数据变成结构化的需求清单。'},{t:'从洞察到PRD的转化',c:'用户洞察不等于需求——"用户说加载慢"是现象，需求是"首屏加载时间<2秒，弱网下有降级方案"。AI可以帮你完成这个转化：现象（用户原声）→归因（技术/设计/内容哪个环节）→量化（影响多少用户/多少流失）→方案（产品改进+验收标准）。每一条洞察都应该能追溯回用户原声，否则就是编造的需求。'}],
      steps:[{t:'第一步：数据收集与清洗',d:'确定洞察目标（电商转化/游戏留存/社交活跃），收集对应数据：应用商店评论、客服工单、社区帖子、埋点行为数据。用AI做数据清洗：去重、过滤广告和无关评论、按情感倾向分类。'},{t:'第二步：AI主题聚类',d:'用AI对用户反馈做主题聚类：高频问题自动归类（性能/价格/功能/体验/客服），输出每个主题的占比、情感倾向和典型用户原声。用词云或聚类图呈现。'},{t:'第三步：需求优先级排序',d:'用AI综合评估每个需求主题的优先级：影响用户规模×影响严重程度×频次趋势×解决成本。输出"高优先级/中优先级/低优先级"清单，标注推荐处理节奏。'},{t:'第四步：生成PRD框架',d:'对高优先级需求，用AI生成PRD初稿：用户故事、功能描述、交互要点、验收标准、数据埋点要求。人工审核后再进入开发排期。'}],
      cases:[{s:'场景：电商App的退款相关客服工单激增',sol:'AI聚类工单发现：60%的退款投诉不是"不给退"，而是"流程太繁琐"——需要找客服、发凭证、等审核，用户嫌麻烦。进一步分析退款漏斗：发起退款→上传凭证环节流失率最高（40%）。改进方向：简化凭证上传（拍照自动识别）+退款进度主动推送。工单量下降45%。'}],
      tools:[{n:'Claude/GPT',d:'反馈聚类和需求分析'},{n:'神策/GrowingIO',d:'行为数据分析'},{n:'蓝湖/Figma',d:'原型设计'},{n:'JIRA/飞书',d:'需求管理'}],
      tips:['用户原声是需求的"证据"——PRD里每条需求都要能追溯','评论情感分析要看趋势不是看绝对值','差评是最便宜的用研——每一条差评背后都有一个未被满足的场景','AI聚类后一定要人工抽检——防止模型把不同问题混为一类','洞察驱动的PRD要让AI帮你写"为什么做"而不是只写"做什么"'],
      quizzes:[
        {triggerSlide:2, q:'互联网产品用户需求的三大来源是？',opts:['只有用户访谈', '评论评分+社区反馈+行为数据——用户说出来的、讨论的、做出来的需求', '只看竞品', '只靠老板拍板'],ans:1, explain:'三类用户声音：评论与评分（用户说出来的需求）、社区与反馈（用户讨论的需求）、行为与数据（用户做出来的需求）。AI的价值是把这三类非结构化数据变成结构化需求清单。'},
        {triggerSlide:4, q:'"用户说加载慢"这个现象，正确的需求转化方式是？',opts:['直接告诉开发"用户说卡"', '现象→归因→量化→方案——首屏<2秒、弱网降级、影响X%用户流失', '不处理', '只优化网络'],ans:1, explain:'用户洞察≠需求：现象（用户原声）→归因（技术/设计/内容哪个环节）→量化（影响多少用户/流失）→方案（产品改进+验收标准）。每条需求都能追溯回用户原声。'}
      ],
       },
    internet_pm2: { objectives:['学会用AI构建用户分群与画像','掌握增长漏斗的诊断方法','能基于留存分析制定增长策略'],
      concepts:[{t:'用户分群的AI方法',c:'互联网产品的用户分群有多个维度：行为分群（高频/低频/沉睡/流失）、价值分群（高价值/低价值/潜在价值）、生命周期分群（引入/成长/成熟/衰退）。AI可以自动发现数据中自然形成的用户群组（聚类），也可以根据业务规则做人工分群。好的分群要满足：组内相似、组间差异大、可行动（每组都能对应运营动作）。'},{t:'增长漏斗与留存的关系',c:'增长不是单点优化：拉新解决"来不来"、激活解决"用不用"、留存解决"留不留"、变现解决"花不花"、推荐解决"传不传"。漏斗诊断要找"最宽的漏水口"——各环节转化率中最低的那个环节，就是最大的增长机会。留存分析要关注"关键行为"——完成某个核心动作的用户留存显著高于未完成的，这个动作就是"aha时刻"。'}],
      steps:[{t:'第一步：数据准备',d:'梳理用户数据：注册信息、行为事件（浏览/点击/购买/分享）、渠道来源、版本信息。确定分群目标和指标口径（新用户定义、活跃定义、留存定义）。'},{t:'第二步：AI分群与画像',d:'用AI做用户聚类分析，生成分群结果。对每个分群输出画像：人口特征、行为特征、价值特征、典型使用路径。检查分群的可解释性和可行动性。'},{t:'第三步：漏斗与留存诊断',d:'用AI分析转化漏斗各环节的转化率，找出最大流失点。分析不同分群用户的留存曲线，找出"aha时刻"关键行为。'},{t:'第四步：增长策略输出',d:'基于诊断结果，用AI生成增长策略：针对最大漏斗漏洞的优化方案、针对关键行为的激活引导设计、针对高价值人群的精细化运营方案。'}],
      cases:[{s:'场景：游戏App新用户7日留存仅8%，远低于行业水平',sol:'AI分析新用户前7天的行为序列：发现完成"新手引导+首局对战"的用户7日留存达35%，而只完成新手引导就退出的用户留存仅3%。进一步分析：新手引导中"跳过按钮"位置太显眼，40%的用户跳过引导直接进入对战→被高手碾压→流失。改进：引导不可跳过+匹配新手专属房间。7日留存从8%提升到22%。'}],
      tools:[{n:'Python/Pandas',d:'用户数据处理'},{n:'神策/GrowingIO',d:'行为漏斗分析'},{n:'Claude/GPT',d:'洞察和策略生成'},{n:'Tableau',d:'用户画像可视化'}],
      tips:['分群的目的是"可行动"——无法对应运营动作的分群没有价值','漏斗诊断永远找最宽的漏水口——补最大的漏洞收益最高','留存分析的灵魂是找到"aha时刻"关键行为','不要被平均值迷惑——分群看数据才有洞察','增长策略要落到具体动作+预期指标，不能停留在概念'],
      quizzes:[
        {triggerSlide:2, q:'好的用户分群必须满足的条件是？',opts:['组数越多越好', '组内相似+组间差异大+可行动（每组能对应运营动作）', '按年龄段分就行', '越简单越好'],ans:1, explain:'好的分群三条件：组内相似（同组用户行为接近）、组间差异大（不同组有明显区别）、可行动（每组都能对应具体的运营策略）。无法对应运营动作的分群没有价值。'},
        {triggerSlide:4, q:'留存分析中"aha时刻"指的是？',opts:['用户打开App的时刻', '完成某个核心行为的用户留存显著更高——这个行为就是aha时刻', '用户付费的时刻', '用户卸载的时刻'],ans:1, explain:'aha时刻=关键行为：完成某核心动作的用户留存显著高于未完成的。找到aha时刻→设计激活引导让新用户尽快体验→留存率大幅提升。'}
      ],
       },
    internet_pm3: { objectives:['学会用AI分析互联网核心产品指标','掌握转化/付费/活跃的归因方法','能基于数据做出产品迭代决策'],
      concepts:[{t:'互联网产品指标的三层结构',c:'互联网产品指标通常分三层：北极星指标（如电商GMV、游戏LTV、社交DAU）、核心驱动指标（转化率/客单价/留存率/时长）、过程指标（漏斗各环节/功能使用率/内容消费量）。PM要做的不是盯所有指标，而是建立"指标树"——北极星指标的变动能顺着树追到具体的过程环节。AI可以帮你自动做这个归因追踪。'},{t:'数据驱动的迭代决策',c:'产品迭代的决策有两种来源：用户反馈驱动（用户说想要X）和数据驱动（数据显示做X能提升Y%）。数据驱动的正确姿势：假设→小步实验（A/B测试）→数据分析→决策（放量/调整/回滚）。AI能加速这个闭环：自动设计实验、实时监控显著性、自动分析结果并给出下一步建议。注意：没有显著性的数据不能支撑决策，样本量不够的结论都是猜测。'}],
      steps:[{t:'第一步：指标体系校准',d:'确认当前产品的北极星指标和核心驱动指标，用AI检查指标口径是否统一（活跃怎么定义、转化怎么算、收入怎么归因），避免"同指标不同数"。'},{t:'第二步：数据异常归因',d:'设置AI监控规则：核心指标波动超过阈值自动告警。AI自动做维度拆解（渠道/版本/地区/设备/用户群），定位异常来自哪个细分，并推测可能原因。'},{t:'第三步：迭代方案与实验设计',d:'基于归因结果，用AI生成迭代方案：功能改动描述、预期效果、影响范围。设计A/B实验：实验组/对照组划分、样本量估算、实验时长、监控指标、停止规则。'},{t:'第四步：实验分析与决策',d:'实验结束后，用AI分析实验结果：核心指标是否显著提升、是否有副作用（其他指标下降）、哪个细分用户受益最大。输出放量/调整/回滚的决策建议。'}],
      cases:[{s:'场景：电商首页改版后GMV下降了12%',sol:'AI按维度拆解：按渠道看→搜索渠道转化率下降25%（推荐渠道持平）；按页面看→改版后首屏露出位置从"搜索框"变成"活动横幅"，搜索入口下沉到第二屏。用户找搜索框的成本变高，搜索型用户流失。决策：恢复搜索框首屏位置，活动横幅改为第二屏。改回后GMV恢复。'}],
      tools:[{n:'SQL/Python',d:'数据提取和分析'},{n:'神策/AB测试平台',d:'实验设计和监控'},{n:'Claude/GPT',d:'归因和策略分析'},{n:'Power BI/Tableau',d:'指标看板'}],
      tips:['没有显著性支撑的数据结论都是猜测——先问样本量够不够','指标波动先查口径再查原因——很多"异常"是统计口径变了','A/B测试要设停止规则——别等结果出来才想怎么判','改版影响要按维度拆解——总盘下降但某个维度上升，说明有结构性变化','数据决策要给"为什么"留证据——半年后复盘还能看懂当初为什么这么做'],
      quizzes:[
        {triggerSlide:2, q:'互联网产品指标体系的正确定义方式是？',opts:['只盯DAU一个数', '北极星指标→核心驱动指标→过程指标，建立指标树', '指标越多越全面', '每个部门各定各的'],ans:1, explain:'三层指标结构：北极星指标（GMV/LTV/DAU）→核心驱动指标（转化率/客单价/留存/时长）→过程指标（漏斗环节/功能使用率）。指标树让北极星变动能顺着树追到具体环节。'},
        {triggerSlide:4, q:'A/B实验结论能支撑决策的前提是？',opts:['实验组数据看起来高就行', '结果达到统计显著性，且没有副作用（其他指标下降）', '老板说可以就可以', '跑一天就够了'],ans:1, explain:'数据驱动的正确姿势：假设→小步实验→数据分析→决策。关键前提：结果显著（样本量足够）+无副作用（其他核心指标未受损）。没有显著性的结论都是猜测。'}
      ],
       },
    internet_pm4: { objectives:['学会用AI快速生成产品原型描述','掌握A/B实验方案的AI设计方法','能构建AI辅助的交互设计工作流'],
      concepts:[{t:'AI辅助原型设计的模式',c:'AI在原型设计中有三种角色：第一，灵感加速器——描述场景让AI生成信息架构和页面布局的多种方案；第二，细节完善器——AI检查原型的完整性（空状态/加载态/错误态/边界场景）；第三，规格翻译器——将设计稿转化为开发可读的交互说明。核心是"人在回路"：AI出方案、PM做判断。'},{t:'交互设计的完整性清单',c:'一个成熟的原型不能只有主流程，还要覆盖：空状态（没有数据时显示什么）、加载状态（数据加载中）、错误状态（请求失败/输入错误）、边界场景（超长文本/极端数据）、权限场景（未登录/无权限）。AI特别擅长补全这些"容易被遗忘"的状态设计——把主流程描述给它，让它生成所有异常状态的交互方案。'}],
      steps:[{t:'第一步：场景与目标定义',d:'明确要设计的功能：用户场景、业务目标、核心指标。用结构化描述（谁、在什么场景、想完成什么、现在卡在哪）。'},{t:'第二步：AI生成原型方案',d:'把场景描述给AI，让它生成2-3套信息架构和页面布局方案。每套方案包含：页面结构、核心元素、交互逻辑、适用场景。人工评估后选定方向。'},{t:'第三步：状态补全与细化',d:'让AI补全所有异常状态：空状态、加载态、错误态、边界场景、权限场景。然后细化交互细节：按钮文案、动效方向、反馈方式。'},{t:'第四步：实验设计与验收标准',d:'为功能设计A/B实验方案：实验变量、分组、样本量、时长、监控指标。同时用AI生成功能的验收标准和埋点需求清单。'}],
      cases:[{s:'场景：社交App要做"拍一拍"类轻互动功能',sol:'AI生成3套方案：1)消息列表直接双击头像（路径短但误触率高）；2)聊天页双击（自然但发现难）；3)长按弹菜单选择（功能丰富但操作重）。选定方案1后，AI补全状态设计：对方离线时显示"等你回来拍"、连续拍10次触发彩蛋、免打扰用户不提示。上线后日活互动率提升8%。'}],
      tools:[{n:'Figma/即时设计',d:'原型设计'},{n:'Claude/GPT',d:'方案生成和状态补全'},{n:'AB测试平台',d:'实验设计'},{n:'飞书文档',d:'PRD和交互说明'}],
      tips:['AI给3套方案你只选1套——选择题比填空题简单','原型评审时把AI生成的异常状态清单打印出来逐条过','按钮文案也是产品设计——AI可以批量生成A/B文案','"空状态"是产品体验的分水岭——新手产品空状态一片空白','把好的AI提示词沉淀成团队模板，新人也能输出高质量原型'],
      quizzes:[
        {triggerSlide:2, q:'AI在原型设计中最容易被忽视的价值是？',opts:['生成炫酷的视觉稿', '补全异常状态：空态/加载态/错误态/边界场景/权限场景', '替代设计师', '自动写代码'],ans:1, explain:'AI特别擅长补全"容易被遗忘"的状态设计：空状态、加载状态、错误状态、边界场景、权限场景。主流程人人会画，异常状态才是专业度的分水岭。'},
        {triggerSlide:4, q:'选择AI生成的原型方案时，PM的正确做法是？',opts:['全都要', 'AI出方案→PM做判断，选1套方向再细化', '让AI自己决定', '选最复杂的'],ans:1, explain:'核心是"人在回路"：AI出方案、PM做判断。让AI生成2-3套方向方案→人工选定→AI补全异常状态和细节→形成最终原型。'}
      ],
       },
    internet_pm5: { objectives:['学会用AI系统化追踪互联网竞品','掌握AI应用趋势的分析方法','能制定AI时代的产品战略路线图'],
      concepts:[{t:'互联网竞品分析的多层框架',c:'互联网竞品分析要分三个层次：产品层（功能对比、体验对比、定价对比——最表层）、商业层（商业模式、增长策略、用户结构——中层）、战略层（技术路线、AI应用、生态布局——深层）。大多数竞品分析停留在产品层，而真正的竞争差异在商业层和战略层。AI可以帮你穿透三层：自动抓取产品功能更新、分析商业模式的财务逻辑、研究竞品的AI投入和技术专利。'},{t:'AI时代的产品战略',c:'AI正在重新定义互联网产品的竞争要素：效率（AI把内容生产成本降到原来的1/10）、个性化（AI让千人千面从推荐扩展到全链路）、新交互（自然语言成为新UI）、新商业模式（AI订阅/按效果付费）。产品战略的核心问题是：我们的数据资产是什么、AI能用它做什么别人做不到的事、如何形成数据+AI的飞轮。'}],
      steps:[{t:'第一步：竞品雷达建立',d:'确定竞品清单（直接竞品+间接竞品+跨界潜在对手）和追踪维度：产品更新、用户增长、商业化动态、AI应用进展。设置AI定期抓取和汇总。'},{t:'第二步：AI深度对比分析',d:'用AI做三层对比：产品层（功能/体验/定价矩阵）、商业层（商业模式和增长策略拆解）、战略层（技术路线和AI布局）。输出差异化机会清单。'},{t:'第三步：AI趋势研究',d:'追踪AI技术对所在赛道的影响：大模型能力边界、AI应用落地案例、用户对AI产品的接受度变化。用AI生成趋势判断和机会窗口分析。'},{t:'第四步：产品战略路线图',d:'综合竞品+趋势+自身数据资产，用AI生成12个月产品战略：AI优先级（哪些环节先上AI）、数据飞轮设计（如何积累数据资产）、差异化定位（不跟竞品正面竞争的方向）。'}],
      cases:[{s:'场景：电商平台担心被AI购物助手颠覆',sol:'AI分析：大厂AI购物助手的优势是通用推荐（基于全网数据），但短板是不了解本平台用户的真实购买行为。我们的数据资产：本平台用户的行为轨迹、交易记录、评价体系——这些是任何通用AI拿不到的。战略：不跟通用AI比"什么都能推荐"，而是做"最懂你在这个平台买什么"的垂直AI导购，把数据飞轮转起来。'}],
      tools:[{n:'Claude/GPT',d:'竞品和趋势分析'},{n:'SimilarWeb/七麦数据',d:'流量和榜单监控'},{n:'天眼查/IT桔子',d:'竞品融资和布局'},{n:'行业报告',d:'AI应用趋势研究'}],
      tips:['竞品分析穿透三层——产品层只是冰山一角，战略层才是胜负手','AI时代的竞争是"数据×AI"的飞轮竞争——先想清楚数据从哪来','不要All-in跟风大厂AI功能——差异化定位才能活下来','竞品报告给管理层要一页纸——决策层要的是方向不是细节','每季度做一次AI应用趋势研究——这个领域半年就是一代'],
      quizzes:[
        {triggerSlide:2, q:'互联网竞品分析的正确层次是？',opts:['只比功能', '产品层+商业层+战略层——大多数竞争差异在商业和战略层', '只比价格', '只看融资额'],ans:1, explain:'三层竞品框架：产品层（功能/体验/定价——最表层）、商业层（商业模式/增长策略/用户结构）、战略层（技术路线/AI布局/生态）。真正的竞争差异在商业层和战略层。'},
        {triggerSlide:4, q:'AI时代互联网产品构建竞争壁垒的关键是？',opts:['买最好的AI模型', '数据资产+AI飞轮——用别人拿不到的独家数据训练差异化能力', '先抄竞品AI功能', '多投广告'],ans:1, explain:'AI时代竞争核心：你的数据资产是什么→AI能用它做别人做不到的事→形成数据+AI飞轮。通用AI能力大家都能买到，独家数据才是壁垒。'}
      ],
       },

    // 大型项目×PM
    mega_pm1: { objectives:['学会用AI分析招标文件与政策需求','掌握大型项目需求的系统化梳理方法','能生成规范的项目需求文档'],
      concepts:[{t:'大型项目需求的来源与特征',c:'大型项目（能源/地产/政务）的需求与互联网产品完全不同：需求来自招标文件、政策法规、上级规划、现场调研、专家评审——多源且互相约束。特征：周期长（项目3-5年）、干系人多（业主/监理/总包/分包/监管）、合规要求高（招投标法/资质/验收标准）。AI可以帮助PM把分散在多份文件中的需求统一结构化，并检查需求之间的冲突。'},{t:'招标文件的需求提取',c:'招标文件是大型项目的"需求圣经"：技术规格书（功能需求）、评分标准（权重需求——分数高的部分必须重点投入）、资质要求（门槛需求——不满足直接废标）、商务条款（合同需求——付款/工期/质保）。AI提取需求时要注意：提取+标注出处（每一条需求要能定位到原文）+检查矛盾（技术书和图纸不一致、评分项和功能要求冲突）。'}],
      steps:[{t:'第一步：文件输入与预处理',d:'收集项目相关文件：招标文件、可研报告、政策文件、现场调研记录。用AI做OCR和结构化提取，统一术语（不同文件可能用不同说法指同一件事）。'},{t:'第二步：AI需求提取与分类',d:'用AI从文件中提取需求条目，按类型分类：功能需求/性能需求/合规需求/交付需求。每条需求标注：来源文件、优先级（根据评分标准）、验收要点。'},{t:'第三步：冲突与风险检查',d:'用AI交叉检查需求冲突：技术方案与预算矛盾、工期与工作量不匹配、资质要求与团队现状差距。输出风险清单和需要澄清的问题列表（澄清函）。'},{t:'第四步：需求文档生成',d:'用AI生成规范的需求规格说明书：需求编号体系、功能需求清单、性能指标、合规要求对照表、验收标准。确保每条需求可追溯、可测试。'}],
      cases:[{s:'场景：光伏电站EPC项目招标文件需求整理',sol:'AI从200页招标文件中提取出137条需求，按评分权重排序发现：占比最高的不是光伏组件效率（10%），而是"同类项目业绩"（20%）和"智慧运维方案"（15%）。团队据此调整策略：补强智慧运维方案的技术细节+重点准备同类业绩证明材料，最终在竞标中胜出。'}],
      tools:[{n:'Claude/GPT',d:'需求提取和冲突检查'},{n:'飞书文档/语雀',d:'需求协同管理'},{n:'企业知识库',d:'历史项目经验复用'},{n:'思维导图工具',d:'需求结构梳理'}],
      tips:['大型项目需求必须"条条有出处"——无法追溯的需求等于没写','评分标准就是需求优先级——分数高的地方投入要匹配','AI提取需求后人工抽检20%——防止幻觉编造条目','需求冲突尽早发现——澄清函比变更单便宜十倍','建立项目术语表——让AI和团队用同一种语言'],
      quizzes:[
        {triggerSlide:2, q:'大型项目需求与互联网产品需求最大的区别是？',opts:['没有区别', '需求来自招标/政策/规划等多源文件且互相约束，周期长、干系人多、合规要求高', '需求更简单', '不需要用户研究'],ans:1, explain:'大型项目需求特征：多源（招标/政策/规划/调研）且互相约束、周期长（3-5年）、干系人多（业主/监理/总包/监管）、合规要求高（招投标法/资质/验收）。AI的价值是把分散需求结构化并检查冲突。'},
        {triggerSlide:4, q:'从招标文件提取需求时，最容易遗漏的是？',opts:['技术规格书内容', '评分标准对应的权重需求——分数高的部分必须重点投入', '公司名称', '项目地址'],ans:1, explain:'招标文件四类需求：技术规格书（功能）、评分标准（权重——决定投标策略）、资质要求（门槛——不满足直接废标）、商务条款（付款/工期/质保）。评分权重需求最容易被忽略但最影响中标。'}
      ],
       },
    mega_pm2: { objectives:['学会用AI分析大型项目的用户与场景','掌握B端/政企场景的研究方法','能生成场景化的需求清单'],
      concepts:[{t:'大型项目"用户"的复杂性',c:'大型项目的用户不是单一个体：业主方（投资决策者，关心ROI和风险）、运营方（日常使用者，关心好用和稳定）、监管方（合规监督者，关心安全和合规）、终端用户（能源消费者/购房者/办事群众，关心体验和服务）。PM必须分清"谁付钱、谁使用、谁监督"——三者的需求经常冲突，AI可以帮你把不同干系人的需求分别建模并找平衡点。'},{t:'现场调研与数据洞察的结合',c:'大型项目决策不能只看会议室汇报，还要看现场：能源项目要看运维人员的实际操作、地产项目要看购房者的真实决策路径、政务项目要看窗口办事的排队和材料。AI可以把现场调研的访谈记录、照片、录音转成结构化的洞察，再与系统数据（运行日志/办事数据/成交数据）交叉验证——"用户说的"和"数据说的"互相印证才可靠。'}],
      steps:[{t:'第一步：干系人识别与访谈',d:'识别项目的关键干系人：决策者/使用者/监督者/受益者。制定访谈提纲（当前做法/痛点/期望/约束）。用AI辅助整理访谈记录，提取关键诉求。'},{t:'第二步：现场调研与数据采集',d:'安排现场调研（运维现场/项目工地/服务窗口），收集一手观察。同时拉取系统数据（设备运行日志/办事记录/案场数据）作为定量佐证。'},{t:'第三步：AI交叉分析与场景梳理',d:'用AI把访谈诉求与数据证据交叉验证：哪些诉求有数据支撑（高置信）、哪些只是个别意见（低置信）、哪些数据揭示了用户没说的痛点（新发现）。整理出核心使用场景清单。'},{t:'第四步：场景化需求输出',d:'对每个核心场景，用AI生成需求条目：场景描述、用户角色、当前痛点、期望方案、验收标准、优先级。输出场景化需求文档供评审。'}],
      cases:[{s:'场景：智慧政务平台"一网通办"上线后使用率低',sol:'AI交叉分析：窗口访谈发现群众抱怨"线上提交材料反而更麻烦"（要拍照上传+现场还要再核原件）；系统数据显示线上申请完成率仅30%，但线下窗口办理量没降。结论：线上没有真正"减材料"，只是把窗口排队变成了上传等待。改进：对接电子证照库实现"免提交"——群众只需勾选已有证照。线上完成率提升到75%。'}],
      tools:[{n:'Claude/GPT',d:'访谈整理和交叉分析'},{n:'腾讯问卷/问卷星',d:'定量调研'},{n:'飞书多维表格',d:'诉求和场景管理'},{n:'录音转写工具',d:'访谈记录结构化'}],
      tips:['大型项目的"用户"是多方——先分清谁付钱、谁使用、谁监督','访谈诉求必须和数据交叉验证——"用户说的"和"数据说的"互相印证才可靠','现场调研不可替代——会议室里看不到真实的痛点','场景清单要聚焦——10个深度场景好过50个表面场景','需求文档要写"为什么"——政企项目评审专家会追问需求来源'],
      quizzes:[
        {triggerSlide:2, q:'大型项目分析"用户"时，必须分清的三方是？',opts:['老板/员工/客户', '谁付钱、谁使用、谁监督——业主方/运营方/监管方的需求经常冲突', '老人/青年/儿童', '甲方/乙方/监理'],ans:1, explain:'大型项目用户复杂：业主方（投资决策，关心ROI）、运营方（日常使用，关心好用）、监管方（合规监督，关心安全合规）、终端用户（关心体验）。分清谁付钱/谁使用/谁监督，分别建模再找平衡。'},
        {triggerSlide:4, q:'智慧政务平台线上使用率低的常见根因是？',opts:['群众不会用电脑', '线上没有真正减材料——只是把窗口排队变成了上传等待', '系统太先进', '宣传不够'],ans:1, explain:'线上办理"半吊子"是常见问题：仍要拍照上传+现场核原件→群众没省事。真正的改进是数据打通：对接电子证照库实现"免提交"，让线上真正比线下省事。'}
      ],
       },
    mega_pm3: { objectives:['学会用AI分析项目成本/进度/风险数据','掌握大型项目量化决策的方法','能构建项目数据看板与预警体系'],
      concepts:[{t:'大型项目三大量化主题',c:'大型项目的数据决策围绕三件事：成本（预算执行、造价偏差、结算风险）、进度（计划vs实际、关键路径、滞后环节）、风险（安全、质量、合规、资金）。这三者互相耦合：进度滞后→赶工→成本上升+质量风险。AI的价值是建立"项目数据驾驶舱"——把三者的数据拉通，自动识别耦合风险并预警。'},{t:'从数据到决策的分析框架',c:'项目数据不能只看报表，要看"偏差和趋势"：成本偏差率（预算vs实际，超支多少）、进度偏差率（计划vs实际，滞后多少）、趋势方向（是改善还是恶化）、根因分析（为什么偏）。AI可以做"偏差归因"——按分包/材料/人工/设计变更拆解成本超支的来源，按标段/工序/资源拆解进度滞后的原因。'},{t:'风险预警的信号设计',c:'好的项目预警不是"出事才报"，而是"信号出现就报"：成本方面——某材料价格连续上涨超阈值；进度方面——某关键工序连续3天低于计划产能；安全方面——某工地连续出现违规操作记录。AI可以设计这些预警信号并自动监控。'}],
      steps:[{t:'第一步：数据接入与口径统一',d:'接入项目数据源：成本台账、进度计划、质量检查、安全巡检。统一口径：成本科目、进度节点定义、风险等级标准。用AI做数据清洗和对账。'},{t:'第二步：AI偏差与趋势分析',d:'用AI定期分析：成本偏差（超支项TOP、趋势、归因）、进度偏差（滞后项TOP、关键路径影响）、质量安全（隐患趋势、重复性问题）。'},{t:'第三步：预警规则设计',d:'用AI辅助设计预警规则：阈值设定（参考行业标准+历史数据）、预警等级（黄/橙/红）、触发后的处置流程（通知谁、要求做什么、何时关闭）。'},{t:'第四步：决策建议与报告',d:'用AI生成月度项目决策报告：核心指标摘要、偏差与风险TOP5、根因分析、应对建议（赶工方案/成本控制/风险处置）。报告要能直接用于项目管理例会。'}],
      cases:[{s:'场景：大型地产项目进度连续2个月滞后，成本同步超支',sol:'AI归因发现：进度滞后主要集中在地下室结构工程（滞后21天），原因是混凝土供应不及时+冬季施工效率低；成本超支的60%来自赶工措施费（夜间施工人工费+临时租用设备）。方案：1)调整施工顺序（把不受混凝土影响的工序提前）；2)与商砼站签保障协议锁定供应；3)优化冬季施工方案减少窝工。实施后进度追回15天，赶工费用下降40%。'}],
      tools:[{n:'Claude/GPT',d:'偏差分析和报告生成'},{n:'Project/Primavera P6',d:'进度管理'},{n:'Power BI/Tableau',d:'项目看板'},{n:'广联达',d:'成本管理'}],
      tips:['项目数据决策的核心是"偏差+趋势+归因"——不是看报表是看为什么','进度和成本要拉通分析——滞后必然带来成本压力','预警要"信号出现就报"——等出大事再报就晚了','月度报告聚焦TOP5——管理层的注意力是稀缺资源','把行业经验沉淀为预警规则库——新项目直接复用'],
      quizzes:[
        {triggerSlide:2, q:'大型项目数据决策的三大量化主题是？',opts:['人/财/物', '成本（预算执行）/进度（计划vs实际）/风险（安全质量合规资金）', '设计/施工/验收', '招标/投标/中标'],ans:1, explain:'三大主题互相耦合：进度滞后→赶工→成本上升+质量风险。AI的价值是拉通三者数据，自动识别耦合风险并预警——建"项目数据驾驶舱"。'},
        {triggerSlide:4, q:'好的项目风险预警应该是？',opts:['出事后才通报', '信号出现就报——如材料连续涨价超阈值、关键工序连续低于产能', '每月月底汇总一次', '等领导问起才说'],ans:1, explain:'预警不是"出事才报"而是"信号出现就报"：材料价格连续上涨、关键工序连续低于计划、违规操作频发——这些先行信号出现时就要触发预警和处置流程。'}
      ],
       },
    mega_pm4: { objectives:['学会用AI生成项目方案与原型描述','掌握大型项目交付物的结构化方法','能设计可验收的实施方案'],
      concepts:[{t:'大型项目方案类交付物的类型',c:'大型项目的方案类交付物覆盖全生命周期：立项阶段（可研报告、项目建议书）、投标阶段（技术方案、实施方案）、建设阶段（设计方案、施工方案、集成方案）、验收阶段（测试方案、验收报告）。每一类都有固定的评审标准——投标方案评标专家看技术响应和评分点覆盖，可研报告评审专家看技术可行性和经济合理性。AI可以帮助生成初稿+对照评审标准自检。'},{t:'方案评审视角的设计',c:'写方案时先想"谁来评、怎么评"：投标方案→对照评分标准逐项响应（未响应=0分）；可研方案→论证技术可行+经济合理+风险可控；验收方案→可测试、可验证、可追溯。AI可以帮你做"评审预演"——把方案输入AI，模拟评审专家提问和挑刺，提前补强薄弱环节。'}],
      steps:[{t:'第一步：交付物框架定义',d:'明确方案类型和评审标准：投标方案→评分标准；可研报告→评审要点；实施方案→验收要求。用AI生成方案框架（章节结构+每章要点+评分点映射）。'},{t:'第二步：AI初稿生成',d:'把项目资料（需求、技术、约束）输入AI，按框架生成方案初稿。每章标注信息来源和待补充项，避免AI编造数据。'},{t:'第三步：评审预演与自检',d:'用AI模拟评审：对照评分标准逐项检查覆盖度（是否有未响应的评分点）、检查技术可行性和数据一致性、检查合规项（资质/业绩/工期）。输出整改清单。'},{t:'第四步：验收标准设计',d:'用AI将方案中的功能需求转化为可验收的测试项：测试方法、通过标准、证据要求。确保"方案写到的都能验到，验到的都写到了"。'}],
      cases:[{s:'场景：智慧能源监控平台技术方案投标',sol:'AI先对照评分标准做预演：发现"数据安全"评分点（10分）在方案里只有半页，而"平台功能"（25分）写了20页。评委视角：功能部分篇幅冗余但重点不突出，安全部分明显薄弱。整改：压缩功能篇幅聚焦差异化亮点（AI预警算法），扩充数据安全章节（等保三级+数据加密+灾备方案）。最终技术分排名第一。'}],
      tools:[{n:'Claude/GPT',d:'方案生成和评审预演'},{n:'Visio/ProcessOn',d:'架构图设计'},{n:'企业模板库',d:'交付物规范'},{n:'飞书文档',d:'方案协同'}],
      tips:['写方案先想"谁来评怎么评"——评分标准就是方案的写作大纲','AI初稿必须标注数据来源——不能让AI编造项目参数','评审预演是最便宜的试错——AI先帮你挨一轮骂','方案与验收标准必须一一对应——写到哪验到哪','优秀方案是"改"出来的——AI出初稿，人工改三遍'],
      quizzes:[
        {triggerSlide:2, q:'大型项目方案类交付物的核心写作原则是？',opts:['越长越好', '先想谁来评怎么评——评分标准就是方案写作大纲', '技术越深越好', '越漂亮越好'],ans:1, explain:'写方案先想评审视角：投标方案→对照评分标准逐项响应（未响应=0分）；可研→论证可行+经济+风险可控；验收→可测试可追溯。AI帮你做"评审预演"提前补强。'},
        {triggerSlide:4, q:'AI生成方案初稿后，PM最重要的自检动作是？',opts:['直接提交', '对照评分标准检查覆盖度+核实数据来源+检查合规项，输出整改清单', '只检查错别字', '让领导看'],ans:1, explain:'三查：评分标准覆盖度（未响应的评分点）、数据一致性（AI编造的数据要揪出来）、合规项（资质/业绩/工期声明）。输出整改清单逐项修改后再提交。'}
      ],
       },
    mega_pm5: { objectives:['学会用AI对标行业标杆企业','掌握双碳与数字化转型趋势的分析方法','能制定大型项目的战略规划'],
      concepts:[{t:'大型项目行业的战略对标框架',c:'能源/地产/政务领域的战略对标要看四个维度：技术路线（智慧能源的技术选择、绿色建筑的技术体系、数字政府的架构路线）、商业模式（能源服务化、地产运营化、政务平台化）、标杆案例（同行成功项目的做法和经验）、政策导向（双碳目标、房住不炒、数字政府规划）。AI可以系统化收集和分析这些维度的信息，输出对标差距清单。'},{t:'双碳与数字化转型的双主线',c:'当前大型项目行业有两条主线：双碳战略（能源行业是主战场、地产要绿色低碳、政务要绿色发展）和数字化转型（智慧能源/智慧工地/数字政府）。两条主线叠加产生大量项目机会：能源的虚拟电厂和碳资产管理、地产的绿色建筑和智慧社区、政务的一网统管和城市大脑。PM的战略工作是把公司能力与这两条主线的需求对接。'}],
      steps:[{t:'第一步：行业信息雷达',d:'建立行业追踪清单：政策文件（能源局/住建部/网信办）、标杆企业动态（国家电网/华能/保利/城投）、技术趋势（储能/氢能/BIM/CIM）、典型案例。用AI定期汇总。'},{t:'第二步：AI对标分析',d:'用AI做四维对标：技术路线对比、商业模式拆解、标杆案例研究、政策影响评估。输出"我们vs标杆"的差距清单和机会清单。'},{t:'第三步：战略主题研究',d:'用AI深入研究与公司相关的战略主题：双碳目标下的业务机会、数字化平台化转型路径、区域布局与政策红利。生成趋势判断。'},{t:'第四步：战略路线图输出',d:'用AI生成3年战略路线图：战略主题→阶段性目标→重点项目→资源需求→风险预案。确保战略可落地：每个重点项目有明确的客户、场景和商业模式。'}],
      cases:[{s:'场景：能源集团面对双碳转型压力，想找新业务方向',sol:'AI分析政策与市场：1)政策端——碳市场扩容、绿电交易试点、储能新政密集出台；2)市场端——工商业储能IRR已具经济性、虚拟电厂试点启动；3)能力端——集团有发电资产和电网资源，可切入"工商业储能投资运营+虚拟电厂聚合"。结论：以"源网荷储一体化"为核心布局新能源运营业务，先做2个试点项目跑通模式。'}],
      tools:[{n:'Claude/GPT',d:'战略分析和报告生成'},{n:'政府官网/行业协会',d:'政策动态'},{n:'行业报告',d:'趋势研究'},{n:'企业知识库',d:'内部能力盘点'}],
      tips:['战略对标看四维：技术路线/商业模式/标杆案例/政策导向','双碳+数字化是两条确定的主线——项目机会都从这里长出来','战略报告要"讲人话"——董事长和项目总都要能看懂','每个战略方向都要落到"客户+场景+商业模式"——空谈战略没有意义','半年review一次战略——行业变化太快，路线图要动态调整'],
      quizzes:[
        {triggerSlide:2, q:'能源/地产/政务行业战略对标的四个维度是？',opts:['价格/渠道/促销/服务', '技术路线/商业模式/标杆案例/政策导向', '规模/利润/增长/市值', '南方/北方/东部/西部'],ans:1, explain:'四维对标：技术路线（智慧能源/绿色建筑/数字政府的架构选择）、商业模式（服务化/运营化/平台化）、标杆案例（同行成功项目做法）、政策导向（双碳/房住不炒/数字政府）。'},
        {triggerSlide:4, q:'当前大型项目行业的两条战略主线是？',opts:['涨价与降价', '双碳战略（绿色低碳）+数字化转型（智慧化）——叠加产生大量项目机会', '国内与国外', '制造与服务'],ans:1, explain:'双主线：双碳（能源主战场/地产绿色低碳/政务绿色发展）+数字化（智慧能源/智慧工地/数字政府）。叠加机会：虚拟电厂、绿色建筑、城市大脑等。'}
      ],
       },

    // 运营
    ops1: { objectives:['建立AI驱动的内容生产流水线','学会用AI一个选题生成多平台适配内容','掌握AI标题优化和内容质量评估方法'],
      concepts:[{t:'AI内容生产的思维转变',c:'传统内容生产的瓶颈是人：一个人一天最多写3-4篇高质量内容。AI将瓶颈从"创作"转移到"策略"：你的核心工作变成"决定做什么内容"和"判断什么是好内容"，AI负责执行。这要求运营人员从"内容生产者"进化为"内容策略师"——决定选题方向、定义质量标准、把控品牌调性。'},{t:'多平台内容适配',c:'同一个主题在不同平台需要不同的表达方式：小红书要情绪化、口语化、带emoji；公众号要结构化、有深度、可收藏；抖音要抓眼球、前3秒定生死、口语化。AI可以理解这些风格差异，将一篇文章的材料转化为不同平台的适配内容。关键是给AI清晰的目标平台风格指南。'}],
      steps:[{t:'第一步：AI选题策划',d:'让AI分析近期热点趋势、你的目标用户兴趣、竞品的内容策略，生成10-20个选题建议。每个选题标注：目标用户群、预期阅读量、内容形式、与品牌调性的匹配度。'},{t:'第二步：内容大纲和初稿生成',d:'选定选题后，让AI生成内容大纲（文章结构、核心观点、支撑论据）。审核大纲后，让AI按大纲生成完整初稿。控制AI的输出长度和质量方向（专业深度/普适易懂）。'},{t:'第三步：多平台适配',d:'将核心内容交给AI，让它生成不同平台的版本。提供清晰的指令："将以下内容改写为小红书版本，风格：口语化、分点、带emoji、加入个人体验感、适合年轻女性用户。字数300以内。"'},{t:'第四步：标题A/B优化',d:'为同一篇文章，让AI生成10个不同风格的标题（悬念式、数字式、冲突式、情感式）。根据平台特性选择合适的标题，发布后根据数据反馈优化。'}],
      cases:[{s:'场景：一篇关于AI工具评测的文章，需要覆盖公众号和小红书',sol:'公众号版：深度评测、数据对比、购买建议，2000字，严肃专业风。小红书版：我的使用体验、3个最好用的功能、1个让我惊艳的细节，300字，emoji风，配表情包。AI一键转换，人工微调后双平台发布。'}],
      tools:[{n:'ChatGPT/Claude',d:'内容生成和多平台改写'},{n:'Jasper/Copy.ai',d:'营销文案AI'},{n:'Midjourney/DALL-E',d:'内容配图生成'},{n:'Notion AI',d:'内容管理和协作'}],
      tips:['AI生成的内容必须人工审核——事实准确性和品牌调性','建立平台的风格指南文档给AI参考，生成质量更高','选题比写作更重要——好的选题=成功的一半','标题要敢于A/B测试，数据说话而不是凭感觉','建立内容资产库，好的AI指令和模板要复用'],
      quizzes:[
        {triggerSlide:2, q:'AI内容生产的核心转变是什么？',opts:['AI完全替代人类写手', '运营从内容生产者进化为内容策略师', '不需要做选题了', '内容越长效果越好'],ans:1, explain:'AI将瓶颈从“创作”转移到“策略”。运营的核心工作变成决定做什么内容、判断什么是好内容——AI负责执行。这要求运营从生产者进化为策略师。'},
        {triggerSlide:4, q:'一个选题适配多平台时，给AI的关键指令应该包含？',opts:['只给核心内容让AI自由发挥', '品牌调性+平台风格+目标人群+字数范围+内容禁忌', '复制粘贴同一内容到所有平台', '只关注标题不关注内容'],ans:1, explain:'给AI的指令越具体越好：品牌人设+渠道风格（小红书口语化/公众号结构化/抖音抓眼球）+目标人群+字数范围+禁忌。这样才能生成真正适配各平台的内容。'}
      ],
       },
    ops2: { objectives:['建立运营数据分析的AI工作流','学会用AI识别增长瓶颈和机会','能自动生成高质量的运营分析报告'],
      concepts:[{t:'AI数据运营的闭环',c:'传统数据运营：月初定目标→手动拉数据→月末做总结。AI驱动的数据运营：实时数据监控→异常自动预警→AI分析根因→生成行动建议→追踪行动效果。这个闭环让运营决策从"月级别"缩短到"天级别"。'},{t:'指标体系的建立',c:'没有清晰指标体系的数据分析是盲目的。用AI辅助建立运营指标体系：北极星指标（核心目标）→一级指标（关键驱动因素）→二级指标（可执行细节）。例如：GMV（北极星）→流量/转化率/客单价（一级）→各渠道流量/各环节转化率/各品类客单价（二级）。'}],
      steps:[{t:'第一步：定义运营指标体系',d:'告诉AI你的业务模型和运营目标，让它生成指标体系方案。包含：核心指标定义、计算公式、数据来源、目标值建议、监控频率。'},{t:'第二步：搭建AI数据看板',d:'基于指标体系，让AI设计看板布局。包含：总览仪表盘（核心KPI）、流量漏斗（各渠道流量和转化）、用户分析（新老用户行为对比）、内容分析（各内容类型效果）、异常检测规则。'},{t:'第三步：AI自动分析和预警',d:'将定期数据交给AI分析：本周/本月数据变化→同比环比分析→发现异常指标→推测可能原因→给出行动建议。AI的输出越具体越好，不是"转化率下降了"而是"某渠道的注册转化率下降15%，可能是新版本表单增加了字段"。'},{t:'第四步：自动生成运营报告',d:'让AI根据数据自动生成日报/周报/月报。模板化输入，确保每次报告覆盖相同的维度，便于对比。报告要简短有力，一页纸说清关键。'}],
      cases:[{s:'场景：本周新增用户突然下降30%',sol:'将本周和上周的数据对比输入AI分析。AI自动分维度排查：各渠道新增变化→发现是信息流广告渠道下降（-50%）→进一步分析发现广告素材点击率下降（从3%降到1%）→推测素材疲劳→建议立即更换广告素材。从发现问题到定位原因到行动建议，10分钟完成。'}],
      tools:[{n:'百度统计/Google Analytics',d:'网站和App数据分析'},{n:'GrowingIO/神策',d:'用户行为分析'},{n:'ChatGPT Code Interpreter',d:'数据分析和报告生成'},{n:'飞书多维表格+AI',d:'运营数据协同管理'}],
      tips:['指标不是越多越好，10个核心指标比100个次要指标有用','差异分析时，先排查渠道和数据口径问题','AI分析需要你提供足够的数据上下文','日报看波动、周报看趋势、月报看战略','建立数据的版本管理，事后可以追踪分析变化'],
      quizzes:[
        {triggerSlide:2, q:'建立运营指标体系时，正确的层次结构是？',opts:['只看GMV一个指标', '北极星指标→一级指标（关键驱动）→二级指标（可执行细节）', '指标越多越好', '每个渠道独立设置不关联的指标'],ans:1, explain:'正确的指标体系：北极星指标（核心目标，如GMV）→一级指标（关键驱动，如流量/转化率/客单价）→二级指标（可执行细节，如各渠道流量/各环节转化率）。层次清晰才能追根溯源。'},
        {triggerSlide:4, q:'AI驱动的数据运营相比传统方式的优势是？',opts:['AI可以替代运营做所有决策', '决策周期从月级别缩短到天级别——实时监控+异常预警+AI分析根因', '不需要人工看数据了', '报告更长更详细'],ans:1, explain:'AI驱动的闭环：实时数据监控→异常自动预警→AI分析根因→生成行动建议→追踪行动效果。运营决策从月级别缩短到天级别。'}
      ],
       },
    ops3: { objectives:['学会用AI做活动创意发散和多方案生成','掌握AI辅助活动方案撰写的能力','能基于AI分析做活动效果预估和复盘'],
      concepts:[{t:'AI辅助活动策划的方法论',c:'活动策划的三个核心挑战：创意枯竭（想不到新玩法）、方案粗糙（细节考虑不周）、效果难测（投入产出看不清）。AI在三个环节都能补强：发散环节→AI能生成大量创意组合（节日+用户类型+玩法+奖品）；细化环节→AI能检查方案完备性（时间线、资源、风险）；评估环节→AI能基于历史数据预估效果。'},{t:'从创意到执行方案的转化',c:'AI不能替代你对用户和品牌的理解，但可以帮助你将创意转化为可执行的方案。输入：活动目标+目标用户+预算范围+时间节点→AI输出：活动玩法设计+用户旅程地图+资源需求清单+时间进度表+风险预案+效果预估模型。'}],
      steps:[{t:'第一步：创意发散',d:'给AI设定约束条件（预算、时间、目标用户、活动类型），让它生成10-20个创意方向。不急于筛选，先看组合可能性。第二步从10个中选出3-5个最可行的。'},{t:'第二步：方案细化',d:'对选中的创意，让AI生成详细方案。包含：活动规则、用户交互流程、奖品设计、推广计划、技术需求、法务审核点、应急预案。AI会提出你可能遗漏的细节。'},{t:'第三步：效果预估',d:'基于历史活动数据（转化率、参与率、ROI），让AI预估本次活动效果。给出乐观/中性/悲观三种预估，评估投入产出。'},{t:'第四步：活动复盘',d:'活动结束后，将数据输入AI做复盘。分析：目标达成率、各渠道效果对比、用户行为分析、意外发现、改进建议。形成标准复盘模板。'}],
      cases:[{s:'场景：618大促需要策划一场拉新活动，预算5万',sol:'先用AI创意发散：生成15个创意（抽奖、邀请裂变、新用户专享、签到打卡等）。筛选出3个：新用户首单礼+邀请有礼+大转盘抽奖。然后AI分别细化3个方案，团队讨论后选择"新用户首单礼+邀请有礼"组合方案。最后AI生成完整执行方案和效果预估。'}],
      tools:[{n:'ChatGPT/Claude',d:'创意发散和方案生成'},{n:'飞书/钉钉AI',d:'活动协同管理'},{n:'活动盒子等SaaS',d:'活动模板和数据分析'},{n:'Canva AI',d:'活动素材快速生成'}],
      tips:['活动要有明确的目标（拉新/促活/营收），避免"什么都想做"','创意阶段不要自我设限，AI帮你看到更多可能性','活动规则要简单——用户30秒内能理解','每次活动都要做数据复盘，积累经验和基线','关注ROI而不仅仅是参与人数'],
      quizzes:[
        {triggerSlide:2, q:'用AI做活动创意时，最有效的方法是什么？',opts:['让AI一次给一个方案', '让AI生成多方案+多角度创意供团队选择', '完全信任AI的方案不做讨论', '只做线上活动不做线下'],ans:1, explain:'AI擅长“发散思维”——从一个活动目标生成5-10个不同角度、不同形式的创意方案。团队从中选择最合适的，AI再深化细节。效率远高于从零脑暴。'},
        {triggerSlide:4, q:'活动复盘时AI最适合做什么？',opts:['替你做总结报告', '多维度对比分析：目标vs实际、不同渠道表现、用户分层效果、投入产出比', '只看最终GMV', '只关注失败忽略成功'],ans:1, explain:'AI可以快速做多维度对比：活动目标vs实际达成、各渠道转化效率、不同用户群的参与度差异、ROI分析。关键是用AI发现“哪里做对了可以复制”和“哪里需要改进”。'}
      ],
       },
    ops4: { objectives:['建立AI辅助的用户标签和分群体系','学会用AI设计用户分群运营策略','掌握AI个性化内容推送的方法'],
      concepts:[{t:'用户运营的精细化演进',c:'粗放运营时代：给所有人发一样的消息→千人一面。精细化运营时代：给不同群发不同的消息→千人千群。AI时代：给每个人发个性化的消息→千人千面。AI让个性化的成本降到几乎为零，关键是你能否定义好分群的逻辑和触发规则。'},{t:'标签体系的设计',c:'好的标签体系是精细化运营的基础。三类标签：属性标签（年龄、城市、职业）→不变；行为标签（访问频率、购买品类、活跃时段）→有时间窗口；预测标签（流失概率、LTV、偏好分类）→AI计算。AI可以帮助你从行为数据中提炼出有价值的标签组合。'},{t:'分群策略的AI优化',c:'传统分群靠经验（"高价值用户"怎么定义？）。AI可以基于数据聚类（K-Means等）发现自然的分群，找到人工可能忽略的用户模式。然后针对每个群设计差异化的运营策略。'}],
      steps:[{t:'第一步：设计标签体系',d:'与AI协作设计标签体系。告诉AI你的业务场景和用户类型，让它建议标签维度。覆盖：人口属性、行为特征、消费偏好、活跃度、风险指标。每个标签定义计算逻辑。'},{t:'第二步：AI发现用户分群',d:'将用户数据提供给AI（匿名化），让它用聚类算法发现自然分群。AI会输出：每群的人数、核心特征、行为差异。人工review后给每群命名和定性。'},{t:'第三步：分群运营策略设计',d:'为每个用户群设计运营策略：运营目标（拉新/激活/留存/变现）、内容策略（什么内容对这个群有吸引力）、触达方式（push/短信/邮件）、触达频率、禁扰规则。用AI辅助生成策略草案。'},{t:'第四步：AI个性化推送',d:'建立触发规则和模板库。例如："用户7天未活跃→推送个性化召回内容（AI根据用户历史兴趣生成）"。AI根据用户画像动态生成推送内容，而不是套固定模板。'}],
      cases:[{s:'场景：一个电商App有100万用户但活跃率持续下降',sol:'用AI做用户分群分析，发现4个群体：活跃买家（15%）→需维护；偶尔浏览（30%）→需激活；沉默用户（40%）→需召回；一次性用户（15%）→放弃。为"偶尔浏览"群体设计"猜你喜欢"个性化推荐push；为"沉默用户"设计大促召回优惠。'}],
      tools:[{n:'神策/GrowingIO',d:'用户行为分析和分群'},{n:'个推/极光',d:'个性化推送引擎'},{n:'火山引擎/阿里云',d:'推荐算法和个性化引擎'},{n:'ChatGPT',d:'分群策略和内容生成'}],
      tips:['分群是手段不是目的，分群是为了更好地服务用户','不要过度分群——群太少没意义，群太多难运营','标签要定期更新，用户行为是动态变化的','个性化不是"骚扰用户"，要控制触达频率','数据隐私是底线，确保用户数据合规使用'],
      quizzes:[
        {triggerSlide:2, q:'AI用户分群和传统RFM模型的主要区别是？',opts:['没有区别', 'AI可以从更多维度自动发现自然群体，而非预设分群标准', 'AI分群不需要数据', 'AI分群更慢'],ans:1, explain:'传统RFM基于三个预设维度（Recency/Frequency/Monetary）。AI可以综合行为、偏好、内容消费等多维数据，自动发现人工难以察觉的自然用户群体。'},
        {triggerSlide:4, q:'用户分群后最关键的步骤是？',opts:['给每个群体起个好听的名字', '制定差异化的运营策略——不同群体不同内容/不同渠道/不同时机', '给所有群体推同样的内容', '只要分好群就行'],ans:1, explain:'分群是为了差异化服务，不是为了贴标签。每个群体需要不同的：触达内容、触达渠道（push/短信/企微）、触达时机。好的策略=对的人+对的内容+对的时间。'}
      ],
       },
    ops5: { objectives:['识别运营流程中可自动化的环节','学会用AI设计自动化运营流程方案','掌握AI智能触发规则和条件分支的配置'],
      concepts:[{t:'运营自动化的本质',c:'运营自动化不是"让机器做所有事"，而是"把标准化的重复劳动交给机器，让人聚焦在创意和策略上"。适合自动化的场景：有明确触发条件（用户注册→发欢迎邮件）、处理量大（每天处理上千条）、规则清晰（if-else逻辑）。不适合自动化的：需要创意判断（活动策划）、需要情感交互（客诉处理）、策略制定（年度规划）。'},{t:'AI增强的自动化',c:'传统自动化：if-else规则引擎。AI增强的自动化：基于数据和用户行为的智能决策。例如：不只是"用户注册→发欢迎邮件"，而是"用户注册→AI判断用户来源和注册行为→选择最合适的欢迎内容→个性化发送→追踪效果→自动优化"。AI让自动化从"规则执行"进化为"智能运营"。'},{t:'自动化流程的设计原则',c:'设计自动化流程时遵循3C原则：Condition（触发条件要明确且可衡量）、Content（内容要个性化和有温度）、Control（要有监控和干预机制）。最常见的失败是：触发了但内容太通用（"尊敬的用户您好..."），或者误触发导致用户反感。'}],
      steps:[{t:'第一步：运营流程梳理',d:'用AI辅助梳理你当前所有的运营流程。列出：流程名称、触发条件、执行动作、当前耗时、是否可自动化、自动化优先级。AI会分析哪些流程最适合自动化。'},{t:'第二步：自动化方案设计',d:'对优先级最高的流程，让AI设计自动化方案。包含：触发条件定义（用户行为/时间/数据变化）、执行逻辑（if-else分支/多条件组合）、内容策略（模板+AI个性化）、渠道选择（push/短信/邮件/企微）、A/B测试方案。'},{t:'第三步：搭建自动化旅程',d:'选择一个自动化营销工具（如Convertlab/GrowingIO），按照AI设计的方案搭建自动化旅程。设置触发→等待→判断→执行→追踪的完整链路。'},{t:'第四步：持续优化',d:'自动化上线后，定期让AI分析效果数据。找出：哪些触发条件效果好、哪些内容点击率高、哪些环节流失严重。基于数据持续优化自动化规则和内容。'}],
      cases:[{s:'场景：新用户注册后的7天激活流程需要自动化',sol:'AI设计了一个7天自动化旅程：Day1-注册后立即发送个性化欢迎（根据注册来源选择内容）；Day3-如果未完成核心动作，推送功能引导教程；Day5-根据行为数据判断兴趣方向，推送相关内容；Day7-如果仍未活跃，触发人工跟进提醒。每个步骤都有A/B测试和效果追踪。」'}],
      tools:[{n:'Convertlab/神策',d:'营销自动化平台'},{n:'HubSpot/Marketo',d:'CRM+营销自动化'},{n:'飞书机器人/AI',d:'企业IM自动化'},{n:'Zapier/Make.com',d:'跨平台自动化连接'}],
      tips:['自动化不是"设置后就不管了"，需要持续监控和优化','触发条件要精确，避免误触发导致用户反感','内容要有温度——收到自动化消息时不能让用户觉得是机器人','建立自动化的效果追踪体系，用数据驱动优化','异常处理要完善——自动化出错时有fallback机制'],
      quizzes:[
        {triggerSlide:2, q:'运营流程自动化的第一步应该做什么？',opts:['直接购买自动化工具', '梳理现有流程，识别标准化、高频、规则清晰的环节', '把所有流程都自动化', '让AI自行决定自动化什么'],ans:1, explain:'自动化的第一步是流程梳理：哪些环节是标准化的、高频重复的、规则清晰的——这些最适合自动化。不是所有环节都需要自动化，有些需要人工判断和灵活性。'},
        {triggerSlide:4, q:'AI自动触发的用户运营策略，最重要的是什么？',opts:['触发越频繁越好', '精准的触发条件+个性化的推送内容+合理的触发频次上限', '对所有用户一视同仁', '只关注新用户不管老用户'],ans:1, explain:'好的自动化触发策略=精准触发（明确的用户行为→触发）+个性化内容（根据用户画像定制）+频次控制（避免骚扰用户）。三者缺一不可。'}
      ],
       },

    // 销售
    sales1: { objectives:['学会用AI从多维度构建客户画像','掌握AI客户意向评分的建模方法','能基于AI分析预判客户需求和购买时机'],
      concepts:[{t:'AI如何在B2B销售中重建客户理解',c:'B2B销售的挑战在于客户信息分散——CRM里的联系记录、微信里的对话、邮件里的往来、会议里的讨论，分散在不同的地方。AI可以将这些碎片化的信息整合起来，构建360度客户视图：基本信息→组织架构→决策链→历史互动→兴趣信号→风险信号。有了AI，销售可以花80%时间在"销售"上，而不是"查找信息"上。'},{t:'客户意向度的量化评估',c:'传统销售凭经验给客户贴标签："A类客户、B类客户"，标准主观且不一。AI可以从客观数据建立评分模型：活跃度（最近一次互动时间）、参与度（互动频率和深度）、需求匹配度（产品和客户痛点的匹配）、决策进度（进行到哪个阶段）、竞争态势（有几个竞品在争）。综合打分，给出量化的意向度评估。'},{t:'需求预判的时间窗口',c:'客户不会一直处于"要买"的状态。AI通过分析客户的公开信息（融资新闻、招聘动态、业务扩张信号）和私有互动数据（询问频率变化、关注话题的变化），可以预判客户的购买时间窗口。在窗口期主动联系，成功率远高于盲打。'}],
      steps:[{t:'第一步：整合客户数据',d:'将客户的所有接触点数据整合起来：CRM记录、邮件往来、会议纪要、微信沟通（脱敏后）。用AI做数据清洗和标准化，消除重复和不一致。'},{t:'第二步：AI生成客户画像',d:'让AI为每个重要客户生成画像报告：公司概况（规模、行业、发展阶段）、决策链分析（关键人物、影响者、决策者）、历史互动汇总（接触频率、关注问题、异议点）、需求匹配度、风险信号。'},{t:'第三步：意向评分和分层',d:'基于AI生成的画像，建立客户分层体系。结合量化的意向度评分和销售经验的判断，将客户分为：高热（本月可能成交）、温热（本季度可能成交）、低温（需要培育）、冷（暂时放弃）。'},{t:'第四步：动态监控和预警',d:'建立动态监控机制。当客户出现购买信号（如突然增加咨询频率、查询价格、比较竞品），AI自动提醒销售跟进。当客户沉默超过一定时间，AI提醒销售激活。'}],
      cases:[{s:'场景：手上有100个潜在客户，不知道优先跟谁',sol:'将100个客户的互动数据输入AI分析。AI从3个维度打分：1)需求匹配度（客户业务和我们的产品契合度）2)购买意向度（近期咨询频率和深度）3)成交阻碍（预算/决策链/竞品）。自动排序后，前20个客户贡献了80%的机会。销售聚焦在这20个客户后，成交率提升40%。'}],
      tools:[{n:'Salesforce Einstein',d:'CRM AI预测和评分'},{n:'HubSpot AI',d:'客户洞察和意向评分'},{n:'ChatGPT/Claude',d:'客户分析报告生成'},{n:'飞书AI+CRM',d:'客户协作和洞察'}],
      tips:['客户画像要动态更新，不要建完就不管了','意向评分模型需要定期校准——用成交数据反向验证','关注"隐性信号"：客户的高管变动、融资新闻、业务扩张','不要只看自己收集的数据，也要关注客户的公开信息','画像分析的最终目的是辅助销售决策，不是替代人的判断'],
      quizzes:[
        {triggerSlide:2, q:'AI构建客户画像的核心价值是？',opts:['替代销售跟客户沟通', '整合碎片化数据形成360度客户视图，精准把握需求', '自动成交', '减少客户接触'],ans:1, explain:'AI整合CRM/邮件/会议/行为日志等碎片化数据，构建包含决策链/痛点/沟通偏好/预算/成交概率的360度客户视图。销售基于此做精准判断而非猜测。'},
        {triggerSlide:4, q:'销售建立客户意向评分模型时，以下哪个是正确的做法？',opts:['只看客户的预算', '多维度评分（沟通频率/需求明确度/预算确认度/决策参与度）+用已知成交结果回测验证', '凭感觉打分', '分数低的直接放弃'],ans:1, explain:'科学的评分=多维度（沟通频率20%+需求明确度25%+预算确认度25%+决策参与度15%+竞品对比度15%）+历史数据回测验证模型准确率+持续优化权重。'}
      ],
       },
    sales2: { objectives:['学会用AI分析销售话术的优缺点','掌握AI生成个性化话术的方法','建立面向不同客户类型的标准化话术库'],
      concepts:[{t:'AI销售话术优化的科学方法',c:'传统话术优化靠资深销售的"感觉"。AI让话术优化变得可测量：录制/记录真实销售对话→AI分析话术的有效性→识别高转化率的话术模式→总结失败话术的共性→生成针对性优化建议。关键是建立一个"话术→效果"的反馈闭环。'},{t:'话术个性化vs标准化',c:'销售话术需要平衡标准化和个性化：标准化确保品牌一致性、降低新人上手难度；个性化提升客户体验、提高成交率。AI的解决方案是：以标准化话术框架为基础，根据客户类型（决策者/影响者/使用者）、行业、阶段动态调整内容和语气。'},{t:'异议处理的AI策略',c:'异议处理是销售最考验功力的环节。AI可以将常见客户异议分类（价格异议、需求异议、时机异议、信任异议、竞品异议），并为每类设计多个应对策略。关键是：先认同再转化（"您的担心我很理解"），用数据和案例论证（不是空口说"我们更好"），给客户选择权（不是强行说服）。'}],
      steps:[{t:'第一步：收集并分析话术数据',d:'将真实的销售对话记录（脱敏后）输入AI。让AI分析：哪些话术后客户有积极反应、哪些话术导致对话中断、不同客户类型的反应差异、异议处理的有效性排名。'},{t:'第二步：AI话术优化',d:'基于分析结果，让AI优化高频使用但效果不佳的话术。例如："价格贵"的应对，从"我们性价比高"改为"我理解您对成本的关注。我们帮XX公司通过提效降低了30%运营成本，要不我给您算一下您这边可能节省多少？"'},{t:'第三步：多版本话术生成',d:'为同一个销售场景，让AI生成3-5个不同风格的话术版本：数据导向版、关系导向版、价值导向版、FOMO（害怕错过）版。不同客户类型匹配合适的版本。'},{t:'第四步：建立话术知识库',d:'将优化后的话术整理成知识库，按场景和客户类型分类。新销售入职时可以快速上手。定期用最新数据更新话术库，保持时效性。'}],
      cases:[{s:'场景：客户说"你们的价格比XX贵30%"，销售不知道如何回应',sol:'AI分析后给出3种回应策略：1)价值锚定——"是的，因为我们的方案包括了XX功能，这块单独购买就要20%。2)ROI论证——"我帮您算一下，用我们的方案三个月可以节省的人力和时间成本，其实更划算。3)差异化对比——"我整理了一份我们和XX的详细对比，您看下这些差异对您重要吗？"'}],
      tools:[{n:'Gong/Chorus',d:'销售通话分析和AI话术洞察'},{n:'ChatGPT/Claude',d:'话术生成和优化'},{n:'飞书文档+AI',d:'话术库管理和团队共享'}],
      tips:['话术优化要用真实数据检验，不是凭感觉','最好的话术是"帮助客户看到价值"，不是"说服客户"','不同客户类型用不同话术——决策者关心ROI，使用者关心体验','异议处理的核心是先认同再转化，不要硬怼','话术库要保持更新，市场环境在变，客户需求也在变'],
      quizzes:[
        {triggerSlide:2, q:'AI生成销售话术时，最重要的输入是什么？',opts:['只给产品信息', '客户类型（角色/行业/痛点）+沟通阶段+品牌调性', '话术越长越好', '复制竞品的话术'],ans:1, explain:'好的AI话术=明确客户类型（理性决策者/技术评估者/最终用户？）+当前沟通阶段（破冰/方案/异议处理/催单？）+品牌调性。AI才能在正确场景生成正确话术。'},
        {triggerSlide:4, q:'处理客户异议时，最有效的策略是？',opts:['强硬说服客户', '先认同客户顾虑→再提供数据和案例→最后给出选择而非强迫', '直接降价', '忽略客户异议继续推销'],ans:1, explain:'异议处理三步：1) 先认同（“您的担心很合理”）→让客户感到被理解；2) 数据+案例（AI辅助收集和呈现）→建立可信度；3) 给选择空间→尊重客户决策权。'}
      ],
       },
    sales3: { objectives:['学会用AI从线索中识别高价值商机','掌握商机成交概率的AI预测方法','建立科学的商机分级管理和跟进策略'],
      concepts:[{t:'商机管理的本质',c:'商机管理不是简单的"把线索分成ABC三类"。真正的商机管理是：在正确的时间、用正确的方式、跟进正确的客户。AI帮助解决三个核心问题：哪些线索值得投入精力（商机识别）？每个商机有多大概率成交（成交预测）？每个商机下一步应该做什么（行动建议）？'},{t:'BANT商机评估框架的AI增强',c:'传统BANT框架：Budget（预算）、Authority（决策权）、Need（需求）、Timeline（时间）。AI可以帮你从对话中自动识别BANT信息：客户提到"下个月要做预算"→时间窗口信号；客户问"有没有XX功能"→需求匹配信号；客户说"要跟领导汇报"→决策链信号。AI捕捉这些信号比人工更全面。'},{t:'商机成交预测模型',c:'预测商机成交概率需要多维度数据：客户特征（行业、规模、阶段）、互动特征（接触时长、参与角色、讨论深度）、竞争特征（有几个竞品、竞品信息）、历史模式（类似客户的成交率）。AI综合这些维度给出概率预测和置信度。'}],
      steps:[{t:'第一步：商机识别和初步评分',d:'将所有的线索和初步接触信息输入AI。AI根据BANT框架和行业经验，给每个商机打分。重点关注Top20%的商机。'},{t:'第二步：深度商机分析',d:'对Top商机做深度分析：客户决策链画出、客户痛点详细描述、我们的解决方案匹配度、竞品态势评估、下一步行动计划。每个商机不超过一页纸的深度分析报告。'},{t:'第三步：成交预测和排序',d:'基于深度分析，AI给出成交概率预测（高/中/低）和对应的置信度。销售管理者基于预测结果分配团队精力和资源。'},{t:'第四步：商机动态管理',d:'建立商机的动态追踪机制。每周更新商机状态，AI自动分析变化趋势（哪些商机在推进、哪些在停滞、哪些有风险）。及时发现并处理停滞的商机。'}],
      cases:[{s:'场景：四个客户同时推进，但销售团队只有2个人，怎么分配？',sol:'用AI做商机评分排序：客户A（成交概率80%，金额50万）→优先；客户B（成交概率60%，金额100万）→需要重点攻克；客户C（成交概率50%，金额20万）→保持跟进；客户D（成交概率30%，金额200万）→需要找突破口后再说。基于评分，两人主攻A和B，C设置自动化跟进，D每周评估一次状态。'}],
      tools:[{n:'Salesforce Einstein',d:'商机评分和预测'},{n:'HubSpot Deal Pipeline',d:'商机Pipeline管理+AI'},{n:'Clari/People.ai',d:'AI商机和收入预测'}],
      tips:['商机评分模型要持续校准——用实际成交数据反向修正','重点商机要建立"作战地图"，清晰画出决策链','商机有生命周期，长期不推动的商机会"过期"','不要所有商机都平等对待——20%的商机贡献80%的收入','AI提供数据参考，最终判断还是要结合销售经验'],
      quizzes:[
        {triggerSlide:2, q:'AI商机评分的核心目的是？',opts:['拒绝所有低分商机', '合理分配精力，聚焦高价值高可行性商机', '完全依赖AI决策', '追求100%准确率'],ans:1, explain:'商机评分是为了让销售团队把有限精力投在最可能成交的商机上。低分商机仍需培育但不能占主力时间。评分永远不是100%准确，需要持续优化模型。'},
        {triggerSlide:4, q:'商机分级管理的最佳实践是？',opts:['所有商机一视同仁', 'ABCD分级：A级（本周重点跟进）、B级（下周跟进）、C级（持续培育）、D级（定期回顾）', '只跟进A级忽略其他', '只看金额不看其他'],ans:1, explain:'分级管理：A级（高意向+高价值→本周重点）、B级（中等→下周跟进）、C级（低意向→持续培育建关系）、D级（暂时无需求→每季度触达一次保持存在感）。'}
      ],
       },
    sales4: { objectives:['学会用AI清洗和标准化CRM数据','掌握用AI从CRM数据中生成客户分析报告','能基于CRM数据做销售预测和策略调整'],
      concepts:[{t:'CRM数据的三大价值层级',c:'CRM数据有三个使用层级：第一层-记录（存客户信息、联系记录）；第二层-分析（发现销售模式、客户特征）；第三层-预测（预测成交、识别风险、优化策略）。大多数团队停留在第一层。AI大幅降低了进入第二层和第三层的门槛，不需要数据分析师也能做。'},{t:'数据清洗——AI最务实的价值',c:'CRM最大的问题是数据质量：重复联系人、过时信息、不规范记录、缺失字段。AI可以在几分钟内完成人工需要几天才能完成的数据清洗工作：识别重复记录→建议合并规则→标准化字段格式→补全缺失信息→标注数据质量问题。数据干净了，后续分析才有意义。'}],
      steps:[{t:'第一步：AI数据质量诊断',d:'将CRM数据导出，让AI进行质量评估。输出：数据完整度报告（各字段的填充率）、重复率、格式规范度、时效性评估。了解当前CRM数据的"健康状态"。'},{t:'第二步：AI数据清洗',d:'根据诊断结果，让AI执行数据清洗：合并重复联系人、统一公司名称格式、标准化日期和金额字段、补全可推测的缺失信息、标记无法自动处理的问题。'},{t:'第三步：AI客户分析报告',d:'用清洗后数据让AI生成分析报告：客户行业分布、客户规模分布、区域分布、成交周期分析、赢单/输单原因分析、销售效率分析（从接触到成交的时间）。'},{t:'第四步：AI销售预测',d:'基于历史数据，让AI预测未来周期的销售情况。分析Pipeline的健康发展度，识别可能无法达成的目标。给出策略调整建议。'}],
      cases:[{s:'场景：CRM里有3000条联系人记录，但很多重复和过时了',sol:'将CRM数据导出CSV交给AI分析。AI识别出：800条重复记录（同一公司同一人，不同名片版本）、500条超过2年未更新的记录、200条公司名称格式不统一。AI给出清洗建议和操作步骤，预计3小时完成清洗（人工需要3天）。'}],
      tools:[{n:'Salesforce/HubSpot',d:'CRM平台+AI功能'},{n:'飞书多维表格',d:'轻量级CRM和数据管理'},{n:'ChatGPT Code Interpreter',d:'数据分析和报告生成'},{n:'Zapier/Make',d:'CRM数据自动化处理'}],
      tips:['CRM数据的价值=数据质量×分析深度，数据质量是基础','定期做数据健康检查（至少每季度一次）','销售预测要结合外部因素（市场变化、季节因素）','数据清洗是持续工作，不是一次性任务','好的CRM习惯从数据录入开始——制定团队录入规范'],
      quizzes:[
        {triggerSlide:2, q:'AI在CRM数据管理中最核心的价值是？',opts:['替代CRM系统', '从数据中提取洞察指导销售策略——客户行为模式/成交信号/流失风险', '只是数据录入工具', '删除不需要的数据'],ans:1, explain:'AI让CRM从“数据坟墓”变成“洞察引擎”——发现购买信号、预测流失风险、推荐最佳触达时机。关键不只是存数据，而是从数据中挖掘可行动的策略。'},
        {triggerSlide:4, q:'AI做销售预测时，哪个做法最不可取？',opts:['结合历史数据和当前Pipeline预测', '只看销售自己报的数字不做验证', '区分不同阶段的成交概率', '考虑季节性因素'],ans:1, explain:'AI销售预测 = 历史数据趋势 + 当前Pipeline各阶段转化率 + 季节性因素 + 团队产能。不能只看销售主观报的数字——乐观偏差是常见问题。'}
      ],
       },
    sales5: { objectives:['学会用AI生成结构化客户会议纪要','掌握AI自动提取行动项并生成跟进计划的方法','能用AI分析和优化跟进策略'],
      concepts:[{t:'会议纪要的认知升维',c:'传统会议纪要的问题是：每个人记得不一样、会后很难找到关键信息、行动项容易遗漏。AI可以：实时转录+识别说话人+提取关键决策+生成结构化纪要+自动分配行动项+追踪完成情况。会议纪要从"事后补的记录"变成"实时产生的资产"。'},{t:'客户跟进的科学方法',c:'跟进不只是"别忘了一周后给客户发消息"。科学的跟进包含：跟进内容（上次会议核心要点和待确认信息）、跟进时机（客户说了"下周"就是下周一，不是下周五）、跟进方式（邮件/电话/微信，根据客户偏好）、跟进目标（明确这次跟进要达成什么）。AI可以帮你记住这些细节并生成跟进内容。'},{t:'跟进节奏的最优策略',c:'跟进频率的艺术：太频繁→骚扰；太稀疏→被遗忘。AI可以基于客户阶段和互动历史推荐最优频率：初期联系（接近决策）→2-3天一次；中期推进→1周一次；长期培育→2周-1月一次。每次跟进要有新的价值（新信息、新案例、新方案），不是简单地问"您考虑得怎么样"。'}],
      steps:[{t:'第一步：AI实时会议转录和纪要生成',d:'使用AI会议工具（飞书妙记/讯飞听见/腾讯会议AI），实时录制和转录会议。AI自动生成纪要：会议时间/参与人/讨论主题/关键决策/行动项（含负责人和截止日期）/待确认事项。'},{t:'第二步：AI提取行动项',d:'让AI从会议纪要中提取结构化的行动项清单。每条行动项包含：任务描述、负责人、截止日期、优先级、依赖项。导出到CRM或项目管理工具中。'},{t:'第三步：AI生成跟进计划',d:'基于会议内容和行动项，让AI生成下次跟进的内容大纲：上次会议回顾、关键进展更新、待讨论问题、下一步建议。在实际跟进前快速过一遍，确保不遗漏。'},{t:'第四步：跟进策略优化',d:'定期回顾跟进数据：哪些客户的跟进节奏有效、哪些跟进内容效果好、跟进到成交的平均次数和时长。让AI分析优化建议。'}],
      cases:[{s:'场景：一周有8个客户会议，会议纪要总是拖到周末才补',sol:'使用AI会议工具实时转录。会后5分钟内AI自动生成纪要初稿，包含：会议时间、参会人、讨论摘要、3条关键决策、5条行动项（标注负责人和截止日期）。销售只需review修改2-3处，10分钟搞定8场会议的纪要。'}],
      tools:[{n:'飞书妙记',d:'实时转录+AI纪要'},{n:'腾讯会议AI',d:'会议录制和智能纪要'},{n:'Fireflies.ai',d:'AI会议助手'},{n:'Notion AI',d:'纪要和跟进计划管理'}],
      tips:['会议结束24小时内必须发出纪要——时效就是专业度','纪要要简洁：一页纸，重点标粗，行动项清晰','跟进前要看上次纪要和行动项——客户会看你是否用心','建立跟进模板库，不要让每次跟进都从零开始','关键会议后可以AI总结一份"客户沟通档案"给团队'],
      quizzes:[
        {triggerSlide:2, q:'AI生成客户会议纪要的最大优势是？',opts:['完全替代销售写纪要', '自动结构化提取：关键决策人表态+行动项+Deadline+异议点', '纪要越长越好', '只需记录会议时间'],ans:1, explain:'AI可以自动从会议中提取结构化信息：谁说了什么→行动项是什么→谁负责→什么时候完成→有什么异议→下一步是什么。销售只需审核而非从头写。'},
        {triggerSlide:4, q:'跟进策略优化的关键原则是？',opts:['频繁联系总能成交', '基于客户行为信号的精准跟进——识别购买意向升温的时机+个性化跟进内容', '每次跟进都一样', '只跟进新客户不管老客户'],ans:1, explain:'好的跟进=识别信号（客户打开方案/问了竞品/提到预算→购买意向升温）+个性化内容（根据客户当前阶段和兴趣点定制）+合理节奏（不骚扰也不冷落）。'}
      ],
       },

    // 人资
    hr1: { objectives:['学会用AI高效初筛和评估简历','掌握AI简历匹配度评分的实操方法','能基于AI分析优化招聘筛选标准'],
      concepts:[{t:'AI简历筛选的正确打开方式',c:'AI不是替代HR做招聘决策，而是帮HR从"看简历"这个体力活中解放出来。一个HR一天最多认真看100份简历，但AI可以在几秒钟内看完1000份并给出初步打分。HR的时间和判断力应该用在面试和候选人沟通上，而不是筛简历。核心原则：AI初筛（效率）+HR复核（质量）+AI辅助分析（深度）。'},{t:'AI简历评估的多维度方法',c:'AI评估简历不是简单的关键词匹配。好的评估应该包含：硬性条件（学历、经验年资、技能列表）、软性匹配（行业经验、项目类型、工具使用）、潜力信号（学习能力、成长速度、项目复杂度）、风险信号（频繁跳槽、职业空窗、技能陈旧）。综合打分而非单一维度筛选。'},{t:'避免AI筛选中的偏见',c:'AI筛选最大的风险是放大既有偏见。如果训练数据中"某学校毕业生"的通过率更高，AI可能会不公平地偏好该学校。解决方案：去掉敏感字段（姓名、性别、照片、年龄）后再让AI评估；用人reviewAI的决策模式；定期检查不同群体的通过率是否公平。'}],
      steps:[{t:'第一步：建立岗位评估标准',d:'与用人经理确认核心要求：必备条件（技能、经验、学历）、加分条件（行业背景、特定工具）、淘汰条件（不符合公司价值观、职业稳定性差）。将这些标准清晰描述。'},{t:'第二步：AI简历批处理',d:'将简历批量提供给AI，按照评估标准逐份打分。每份简历输出：综合评分、匹配度分析、亮点总结、风险提示、推荐理由。'},{t:'第三步：HR复核',d:'HR复核AI的评分结果，特别关注AI评分高但可能有隐藏问题的简历，以及AI评分低但可能有潜力的简历。写复核意见。'},{t:'第四步：筛选标准优化',d:'招聘一段时间后，回顾已入职员工的表现数据。让AI分析：入职后绩效好的人简历有什么共性？哪些筛选标准实际上与绩效无关？优化筛选标准。'}],
      cases:[{s:'场景：一个技术岗位收到了300份简历',sol:'不用AI的话，HR需要花3天来筛简历。用AI辅助：上午将简历导入→AI在10分钟内完成初筛评分→下午HRreviewTop50份简历→从中选出15位进入面试。从3天缩短到半天，而且筛选质量更高（AI不会疲劳导致后面看的简历标准变松）。'}],
      tools:[{n:'Moka/北森',d:'招聘系统+AI筛选'},{n:'Boss直聘AI',d:'智能匹配和推荐'},{n:'ChatGPT/Claude',d:'简历分析评估'},{n:'飞书招聘',d:'招聘流程管理和AI辅助'}],
      tips:['AI筛选是初筛工具，最终面试决策一定要有人做','去掉简历中的敏感字段再给AI评估，避免算法偏见','筛选标准要定期校准——看入职后表现反推筛选有效性','关注AI看不懂的"软信号"：创业经历、开源贡献、side project','招聘是双向选择——AI也应该帮你评估"候选人会接受offer吗"'],
      quizzes:[
        {triggerSlide:2, q:'AI简历筛选的正确应用方式是？',opts:['完全替代HR做最终决定', '高效初筛减少重复劳动，面试决策仍由HR把关', '自动发出Offer', '只看关键词匹配不看整体素质'],ans:1, explain:'AI擅长高效处理大量简历的初筛工作（关键词匹配/经验年限/技能覆盖），但面试决策和候选人关系建立仍需HR的专业判断。人机协作才是最佳实践。'},
        {triggerSlide:4, q:'建立AI简历筛选标准时最容易犯的错误是？',opts:['标准太宽泛', '以现有员工画像为唯一标准——容易固化偏见，排除多样化人才', '标准太具体', '参考行业标准'],ans:1, explain:'以现有团队为唯一筛选标准会固化偏见——“跟现有团队像”不等于“好”。应结合岗位能力模型+行业基准+多样化视角制定筛选标准，并定期审查标准的公平性。'}
      ],
       },
    hr2: { objectives:['学会用AI分析和优化现有JD','掌握用AI生成多风格多版本JD的方法','能基于投递数据用AI持续优化JD效果'],
      concepts:[{t:'AI时代的JD写作革命',c:'写好JD是招聘的第一步，也是最被低估的转化率优化。一个好的JD=精准触达目标人群+让候选人觉得"这就是我想要的"+筛掉不合适的。AI可以帮助：从"招聘需求"转化为"候选人的语言"（HR写的是"岗位职责"，候选人想看的是"我能做什么"）、生成多版本测试效果、优化JD的结构和关键词。'},{t:'JD的转化率思维',c:'JD不是内部文档，是"招聘广告"。用营销思维写JD：标题决定打开率、第一段决定继续阅读率、岗位亮点决定投递意愿。AI可以帮助设计"卖点"——不只是列条件，而是告诉候选人"加入我们你会获得什么"。'},{t:'AI定制化JD',c:'同一个岗位在不同平台需要不同长度的JD，面向不同层级的候选人需要不同的话术。AI可以根据发布渠道（猎聘/Boss/脉脉/官网）和候选人群（应届生/资深/高管），一键生成适配版本。不必从头重写。'}],
      steps:[{t:'第一步：AI诊断现有JD',d:'将现有JD输入AI，让它从候选人视角分析：标题是否吸引人、职责描述是否清晰、要求是否合理（还是要求太杂）、有没有体现公司文化和团队氛围。AI会标注问题和优化建议。'},{t:'第二步：AI优化JD',d:'基于诊断结果，让AI逐项优化：标题→突出核心卖点，职责→用"你会做什么"代替"你需要做什么"，要求→区分必备/加分，公司介绍→体现文化和价值观。'},{t:'第三步：多版本生成和测试',d:'让AI生成2-3个不同风格的版本：专业严谨版（适合猎聘/Boss）、活泼文化版（适合脉脉/官网）、极简版（适合朋友圈转发）。发布后追踪各版本投递量。'},{t:'第四步：JD效果持续优化',d:'追踪JD发布效果数据（曝光量→点击率→投递率→面试率），用AI分析哪些JD版本和措辞效果好。持续A/B测试和迭代。'}],
      cases:[{s:'场景：某个职位发布了2周，投递量远低于预期',sol:'将JD发给AI分析。AI发现问题：1)标题太通用（"Java开发工程师"改成"Java开发（负责核心交易系统）"）；2)要求太长像购物清单（12条要求→缩减到5条核心+3条加分）；3)没有体现亮点（加上"技术栈：Spring Cloud+ K8s+自研中间件"）。优化后三天内投递量翻倍。」'}],
      tools:[{n:'ChatGPT/Claude',d:'JD分析和生成'},{n:'Textio',d:'JD语言优化和偏见检测'},{n:'各大招聘平台',d:'JD效果数据分析'}],
      tips:['JD的第一读者是候选人，要用候选人的视角写','标题是JD的"广告位"，决定80%的点击率','要求要精简——每多一条要求，投递率下降5-10%','公司介绍要真诚，不要套话——"行业领先"不如"我们做了什么"','JD是活的文档，根据投递数据持续优化','拆成多条短语，每条15-30字；每周review一次JD数据'],
      quizzes:[
        {triggerSlide:2, q:'AI优化JD的关键思路是什么？',opts:['把JD写得更长', '数据驱动——分析投递数据+行业热门JD+候选人搜索行为，优化关键词和吸引力', '复制竞品JD', '只改排版不调内容'],ans:1, explain:'JD优化=投递数据分析（什么JD效果好）+行业对标（热门JD的关键词和结构）+候选人视角（搜索什么词、被什么吸引）。AI帮你批量分析，人做策略判断。'},
        {triggerSlide:4, q:'JD优化的效果需要通过什么来验证？',opts:['看谁写的JD更长', '投递量+候选人质量+面试转化率的综合数据', '只看投递量', '凭感觉判断'],ans:1, explain:'JD效果 = 投递量（看到的人多不多）× 候选人质量（来的人对不对）× 面试转化率（对的人愿不愿意面）。三个指标缺一不可。'}
      ],
       },
    hr3: { objectives:['学会用AI分析人才结构数据','掌握AI离职风险预测的方法','能基于业务发展用AI做人才需求规划'],
      concepts:[{t:'从HR到人才数据分析师',c:'传统HR做人才决策依赖经验和直觉。AI时代，HR需要具备数据思维：用数据描述人才现状（我们的人才结构是什么样的），用数据预测未来（谁会离职/我们需要什么样的人），用数据驱动决策（招聘/培训/晋升的资源怎么分配）。AI让数据分析的门槛从"需要数据分析师"降到"会用AI的HR都能做"。'},{t:'人才健康度仪表盘',c:'人才管理的核心指标：结构健康度（年龄/职级/技能/性别分布是否合理）、流动健康度（主动离职率vs被动离职率、关键人才留存率）、成长健康度（晋升率、技能提升速度、内部流动率）、文化健康度（敬业度、满意度、价值观匹配度）。AI可以帮你定期生成这个健康度报告。'}],
      steps:[{t:'第一步：AI人才结构分析',d:'将员工数据（脱敏后）输入AI分析：年龄和司龄分布、职级结构、技能分布热力图、部门人才密度、关键岗位后备率。AI会标注不健康的结构特征（如某层级断层）。'},{t:'第二步：AI离职风险预测',d:'让AI分析离职风险信号：近期绩效变化、请假频率、外网活跃度、薪酬竞争力、职业发展速度。综合给出离职风险评分。重点跟进高风险员工。'},{t:'第三步：AI人才需求规划',d:'基于公司业务规划，让AI预测未来6-12个月的人才需求。包含：需要新增的岗位、关键能力缺口、内部培养vs外部招聘建议、预算估算。'},{t:'第四步：人才策略制定',d:'基于前三步的分析结果，制定人才策略：招聘优先级、培训重点、薪酬调整方向、组织优化建议。AI生成策略草案，管理团队讨论确认。'}],
      cases:[{s:'场景：公司最近连续有骨干员工离职，管理层需要了解原因',sol:'将离职员工的访谈记录和在职员工的敬业度数据交给AI分析。AI识别出3个共性原因：1)晋升通道不清晰（70%的离职者提到）；2)薪酬低于市场水平（集中在工作3-5年的员工）；3)部分团队管理风格问题。HR基于此提出：建立职级体系、调整薪酬对标、对管理问题团队做管理辅导。'}],
      tools:[{n:'北森/盖雅',d:'HR数据分析系统'},{n:'飞书人事',d:'员工数据管理'},{n:'ChatGPT/Claude',d:'数据分析报告生成'},{n:'Tableau/帆软',d:'HR数据可视化'}],
      tips:['人才分析要以"可行动的建议"为输出，不只是数据呈现','离职预测不是制造恐慌，是帮助提前干预保留关键人才','数据分析要保护员工隐私——脱敏后再给AI','人才需求规划要跟业务部门确认，不是HR闭门造车','定期（每季度）做人才健康度检查，而不是等出了问题才分析'],
      quizzes:[
        {triggerSlide:2, q:'AI人才数据分析最核心的步骤是？',opts:['只看离职率一个指标', '定义清晰的评估维度（离职风险/绩效趋势/能力缺口/人才密度）并持续跟踪', '分析完就结束', '只看历史数据不看趋势'],ans:1, explain:'没有清晰的分析维度，数据分析就无的放矢。应从离职风险、绩效趋势、能力缺口、人才密度等维度定义指标体系并持续跟踪。'},
        {triggerSlide:4, q:'离职预测模型最需要避免的陷阱是？',opts:['模型准确率不够高', '只看内部数据忽略外部因素（行业薪资变化/竞品挖角/市场机会）', '预测太频繁', '样本数据太多'],ans:1, explain:'离职预测不能只看内因（满意度/绩效/司龄），也要看外因（行业薪资涨幅/竞品招聘动向/人才市场需求）。内部数据告诉你谁不爽，外部数据告诉你有没有更好的去处。'}
      ],
       },
    hr4: { objectives:['学会用AI诊断员工的培训需求','掌握用AI设计个性化培训方案的方法','建立AI辅助的培训效果评估体系'],
      concepts:[{t:'AI时代的培训范式转换',c:'传统培训：一刀切——所有人都上同样的课，不管你需要不需要。AI培训：千人千面——先评估每个人的能力短板，再推送针对性的学习内容，学完后评估效果，根据效果调整下一步学习计划。这就是这套培训系统在做的事情。培训从"一次性的活动"变成"持续的学习旅程"。'},{t:'培训需求的多源诊断',c:'培训需求不是HR拍脑袋定的。好的需求诊断来源于多个渠道：能力测评（可以是AI测评）、绩效数据（哪些能力不足导致绩效差距）、业务需求（公司未来需要什么能力）、员工意愿（员工自己想学什么）。AI可以综合分析这些数据源，生成培训需求优先级排序。'}],
      steps:[{t:'第一步：多源需求收集',d:'收集三个维度的数据：组织层（公司战略和业务重点需要的能力）、岗位层（各岗位的能力模型和要求）、个人层（员工的测评结果和绩效数据）。AI综合分析。'},{t:'第二步：AI诊断和优先级排序',d:'让AI交叉分析三个维度的需求，生成培训需求矩阵。标注：哪些能力是"急需+影响大"（优先培训）、哪些是"重要但可缓"（纳入计划）、哪些是"个人兴趣"（可选学习）。'},{t:'第三步：AI个性化方案设计',d:'为每个员工或每个岗位群体设计个性化培训方案。包含：学习目标、推荐课程、学习方式（线上/线下/混合）、时间安排、实践任务、效果评估方式。'},{t:'第四步：培训效果追踪和优化',d:'培训后追踪效果：知识掌握度（测验）、行为改变度（上级反馈）、业务影响力（绩效变化）。AI分析效果数据，优化后续培训方案。'}],
      cases:[{s:'场景：公司要全员提升AI技能，但不同岗位需要不同的培训内容',sol:'用AI分析各岗位的AI应用场景→设计5套差异化培训方案。研发学AI编程、产品学AI需求分析、运营学AI内容创作、销售学AI客户洞察、HR学AI简历筛选。每套方案包含：岗位专属课程+通用AI素养课+实践任务。这套系统本身就是这个思路的实现。'}],
      tools:[{n:'企业微信/飞书学习平台',d:'培训管理和学习追踪'},{n:'ChatGPT/Claude',d:'培训方案设计'},{n:'LMS系统',d:'学习管理平台'},{n:'AI培训系统（本系统）',d:'能力测评+课程推荐+效果评估'}],
      tips:['培训需求诊断要基于数据而非感觉——测评比问卷靠谱','个性化培训不是给每个人完全不同——是给每类人群有针对性的内容','培训效果的评估要看到"行为改变"，不只是"考了多少分"','最好的培训是有即时实践机会的培训——学了马上用','让业务部门参与培训方案设计，确保贴近真实工作场景'],
      quizzes:[
        {triggerSlide:2, q:'AI培训需求诊断和传统方式的区别是？',opts:['没有区别', 'AI可以综合绩效数据+能力评估+业务需求多维度诊断，而非凭感觉或问卷', 'AI不需要数据', '传统方式更好'],ans:1, explain:'传统培训需求诊断依赖问卷和主管判断。AI可以综合绩效数据（哪里出问题）、能力评估（缺什么技能）、业务方向（未来需要什么），形成客观、多维度的诊断。'},
        {triggerSlide:4, q:'培训效果评估应该关注什么？',opts:['只看满意度评分', '柯氏四级：反应（满意度）+学习（知识掌握）+行为（实际应用）+结果（业务改善）', '只关注出勤率', '培训结束就不用评估了'],ans:1, explain:'完整的培训评估=四级：反应层（学员满不满意）、学习层（学到了没有）、行为层（工作中用了吗）、结果层（业务指标改善了吗）。多数企业只做到前两层。'}
      ],
       },
    hr5: { objectives:['学会用AI诊断组织的效率瓶颈','掌握AI组织优化建议的生成和应用方法','建立数据驱动的人力效能管理体系'],
      concepts:[{t:'组织效能的AI诊断框架',c:'组织效能=战略清晰度×流程效率×人才匹配度×文化协同度。AI可以帮助诊断每个维度：战略清晰度（员工是否知道公司方向和自己的贡献）、流程效率（跨部门协作的时间成本、决策速度）、人才匹配度（人岗匹配率、关键岗位胜任度）、文化协同度（员工敬业度、价值观一致性）。'},{t:'从诊断到行动的转化',c:'诊断不是目的，改进才是。AI的组织诊断报告最有价值的部分不是"发现了什么"，而是"针对每个发现，建议的改进措施是什么"。每条改进建议要有：责任人、时间表、预期效果、衡量标准。让诊断结果可执行。'},{t:'人力效能的衡量体系',c:'传统HR的衡量指标是人头数、费用率——输入指标。现代人力效能要衡量的是输出指标：人均产值、关键人才保留率、招聘质量（入职后绩效）、培训ROI。AI可以帮助建立这些指标的计算和追踪体系。'}],
      steps:[{t:'第一步：组织效能数据收集',d:'收集组织效能相关数据：组织架构和汇报关系、流程文档和审批时效、人岗匹配数据、敬业度调研结果、关键流程的效率数据。'},{t:'第二步：AI多维度诊断',d:'将数据输入AI，从多个维度诊断：组织架构是否合理（管理层级、汇报链、控制跨度）、流程效率（跨部门协作的摩擦点、决策瓶颈）、人才匹配（关键岗位人才充足率、人岗匹配度）、文化健康度。'},{t:'第三步：AI生成优化建议',d:'让AI基于诊断结果生成优化建议。每条建议按ROI排序：哪些优化投入小见效快、哪些需要长期投入。形成优化路线图。'},{t:'第四步：建立效能看板',d:'设计人力效能数据看板。核心指标：人均产出、招聘质量指数、关键人才留存率、培训效果转化率、组织健康度评分。定期更新和review。'}],
      cases:[{s:'场景：公司从50人增长到200人，组织效率明显下降了',sol:'用AI做组织诊断：1)组织架构——管理层级从3层变成5层，决策变慢。建议：扁平化，合并职能重叠的团队。2)流程——原来适合50人的审批流程没有更新，现在需要5个审批。建议：建立分级授权机制。3)文化——新老员工融合不好。建议：建立导师制和跨团队项目。'}],
      tools:[{n:'飞书/钉钉',d:'组织协作数据分析'},{n:'北森/PeopleSoft',d:'HR系统和组织数据'},{n:'ChatGPT/Claude',d:'组织诊断报告'},{n:'SurveyMonkey/问卷星',d:'敬业度和文化调研'}],
      tips:['组织诊断要匿名收集真实反馈，员工才敢说实话','优化建议要聚焦——一次解决1-2个核心问题，不要全面铺开','组织效能的改善需要时间——做好3-6个月的时间预期','每次组织变动后要追踪效果，形成闭环','组织效能不是HR一个人的事——需要CEO和管理团队深度参与'],
      quizzes:[
        {triggerSlide:2, q:'AI组织诊断应从哪里入手？',opts:['直接做组织架构调整', '从数据中发现效率瓶颈：跨部门协作周期/决策层级/信息流通速度/人才配置效率', '只看员工满意度', '模仿标杆企业'],ans:1, explain:'AI可以从多个维度做组织诊断：跨部门项目周期（协作效率）、审批节点数（决策效率）、会议时间占比（沟通成本）、人才-业务匹配度（配置效率）。数据比感觉更客观。'},
        {triggerSlide:4, q:'组织优化推进的正确节奏是？',opts:['一步到位全面改革', '先诊断→试点1-2个部门→验证效果→逐步推广→持续优化', '只做数据不动组织', '照搬标杆企业的组织架构'],ans:1, explain:'组织变革应该循序渐进：诊断（AI找问题）→试点（选1-2个部门小范围验证）→效果评估（数据说话）→推广（成功经验复制）→持续优化（建立定期诊断机制）。'}
      ],
       },

    fin1: { objectives:["掌握AI驱动的财务归因分析方法", "学会用AI编制年度预算", "能构建情景化现金流预测模型"],
      concepts:[
        {t:"AI财务归因分析的正确姿势",c:"财务归因分析最忌讳\"一次性要结论\"——数据维度一多，AI直接给结论容易瞎猜。正确姿势是分步走：先让AI做多维拆解（按产品线/渠道/月份），定位差异最大的维度；再缩小范围让AI深入这一维度的明细；最后才让AI结合业务背景输出归因结论。每步的输入输出都清晰，结论才可信。"},
        {t:"预算编制的Prompt链",c:"预算不是拍一个总数，而是\"收入预测→成本测算→三表汇总\"的链条。用Prompt链：先让「预算分析师」按销量×价格×渠道结构做收入预测；再让「成本工程师」按产量做料工费测算；最后让「财务BP」汇总三表并标注假设。每一步的产出作为下一步输入，预算假设全程可追溯。"},
        {t:"情景化预测：比单一数字有用100倍",c:"财务预测最怕\"给一个精确但肯定错的数字\"。好的做法是构建乐观/基准/悲观三档情景（如大客户流失、原料涨价、政策变化），每档给出关键假设和结果区间。AI擅长生成情景矩阵并标注敏感性变量——让管理层看到\"如果X发生会怎样\"，而不是\"我觉得是X\"。"},
      ],
      steps:[
        {t:"第一步：数据准备与口径统一",d:"整理收入/成本/费用明细，统一口径（期间、币种、组织范围）。给AI说明每个字段的含义。数据要脱敏：客户名、合同价等敏感字段打码。"},
        {t:"第二步：AI多维归因分析",d:"让AI按产品线/渠道/月份拆解核心指标（如毛利），定位波动最大的维度，再深入明细找根因。输出：拆解表+Top差异清单+归因结论。"},
        {t:"第三步：AI预算编制",d:"用Prompt链生成年度预算：收入预测（销量×价格×渠道）→成本测算（料工费）→三表汇总（利润表/现金流/资产负债）。标注所有预算假设。"},
        {t:"第四步：情景预测与敏感性分析",d:"构建乐观/基准/悲观三档情景，让AI测算各档下的现金流和利润区间，标注关键敏感性变量（如回款周期、原料价）。输出资金缺口预警和应对建议。"},
      ],
      cases:[
        {s:"场景：CFO发现本季度毛利率下滑2.3%，要求你归因",sol:"你把三类数据交给AI：先让AI按产品线拆解，发现A产品线毛利下滑4.5%；再深入A产品线按月份拆解，发现6月下滑最严重；结合成本明细，AI定位到6月铝材采购价上涨12%（成本端），且A产品线7月刚做过一轮促销折价（售价端）。结论：成本上涨+主动促销双重影响，非结构性问题。CFO据此决定：对A产品线提价3%+锁价采购6个月。"},
      ],
      tools:[
        {n:"ChatGPT/Claude",d:"财务分析与报告生成"},
        {n:"Excel Copilot/WPS AI",d:"数据清洗与公式生成"},
        {n:"Python+Pandas",d:"批量数据处理与建模"},
        {n:"Power BI/帆软",d:"财务可视化看板"},
      ],
      tips:["归因分析要分步走，不要一次要结论", "每个结论必须能追溯到数据明细", "预算假设要显式标注，方便后续校准", "情景预测给区间比给单一数字有用", "敏感数据先脱敏再给AI"],
      quizzes:[
        {'triggerSlide':2, q:"AI财务归因分析的正确方法是？",'opts':["一次性让AI给结论", "分步拆解：多维定位→深入明细→结合背景归因", "只看总收入变化", "让AI直接写分析报告"],'ans':1, 'explain':"归因分析要分步：先按产品线/渠道/月份做多维拆解定位差异，再深入明细找根因。一步到位的结论容易基于猜测。"},
        {'triggerSlide':4, q:"财务预测更实用的输出形式是？",'opts':["一个精确的数字", "乐观/基准/悲观三档情景+敏感性变量标注", "去年数字加个百分比", "只预测收入不预测现金流"],'ans':1, 'explain':"单一数字几乎必然不准。三档情景+关键假设让管理层看到不同情况下的结果和应对空间。"},
      ],
       },

    fin2: { objectives:["掌握AI自动对账的方法", "学会用AI生成报表自动化脚本", "理解RPA+AI财务自动化架构"],
      concepts:[
        {t:"AI对账：从\"人工匹配\"到\"差异分类\"",c:"对账的本质不是匹配（机器天生擅长），而是\"差异分类和处理\"。AI对账的正确用法：自动按金额+日期+摘要做匹配，然后对未匹配项分类——时间差（在途）、金额差异（手续费/汇率）、漏记错记（真异常）。让AI把5000行流水整理成\"匹配成功/待确认/异常\"三类，人工只处理真正异常的几十条。"},
        {t:"RPA+AI：财务自动化的黄金组合",c:"RPA负责\"取数和填表\"（抓取各系统数据、填模板），AI负责\"理解和判断\"（识别表结构差异、字段映射、勾稽校验）。RPA解决\"手\"，AI解决\"脑\"。组合起来：RPA定时抓子公司报表→AI识别格式差异并统一字段→RPA填集团模板→AI校验勾稽关系→异常标记通知财务复核。"},
        {t:"报税自动化的边界",c:"报税数据采集和申报表填写可以自动化（AI+税务平台接口），但\"申报动作\"和\"涉税判断\"必须有财务复核。政策变化、优惠适用、税务争议等判断类工作，AI只能做辅助建议。自动化的边界是：机器做重复、判断留给人。"},
      ],
      steps:[
        {t:"第一步：AI银行对账",d:"导出银行流水和账面流水，让AI按金额+日期+摘要自动匹配，输出三类结果：匹配成功、待确认（金额/时间差）、异常（漏记/错记）。人工确认待确认和异常项。"},
        {t:"第二步：报表自动化脚本生成",d:"描述报表模板和数据结构，让AI生成Python/Excel VBA脚本：读取导出文件→清洗→计算→按模板格式输出。加入数据校验逻辑（合计一致性/空值/异常值）。"},
        {t:"第三步：搭建RPA+AI流水线",d:"设计自动化流程：RPA定时抓取各系统报表→AI字段映射与格式统一→RPA填模板→AI勾稽校验→异常通知。先在1-2个高频场景试点。"},
        {t:"第四步：试运行与持续优化",d:"试运行2-4周，统计自动化成功率、人工干预点、错误类型。针对失败场景补充规则和异常处理，持续降低人工介入比例。"},
      ],
      cases:[
        {s:"场景：月末结账要5个工作日，各子公司报表格式五花八门",sol:"搭建RPA+AI流水线：RPA定时从各子公司系统抓取报表→AI识别每家的表结构差异并统一字段映射→RPA按集团模板自动填入→AI校验借贷平衡和勾稽关系，异常自动标记。3个月后结账周期从5天降到2天，财务人员从\"填表\"转向\"复核与分析\"。"},
      ],
      tools:[
        {n:"RPA工具（影刀/UiBot）",d:"自动化取数与填表"},
        {n:"Excel Copilot/WPS AI",d:"对账与公式生成"},
        {n:"Python+Pandas",d:"批量数据匹配处理"},
        {n:"税务平台API",d:"申报数据自动采集"},
      ],
      tips:["对账让AI做匹配和分类，人只处理异常", "自动化先试点高频场景，成功再推广", "RPA管\"手\"、AI管\"脑\"，各司其职", "报税申报动作必须人工复核", "定期统计自动化成功率，持续优化"],
      quizzes:[
        {'triggerSlide':2, q:"AI银行对账的正确分工是？",'opts':["AI全权处理所有流水", "AI自动匹配+差异分类，人工处理异常项", "全部人工核对", "AI只标记金额不同的"],'ans':1, 'explain':"AI擅长匹配和分类，人工聚焦真正异常。对账效率提升的关键是\"人机分工\"而非\"AI全包\"。"},
        {'triggerSlide':4, q:"报税自动化的正确边界是？",'opts':["AI自动完成申报", "数据采集和填表自动化，申报和涉税判断人工复核", "全部手工报税", "让RPA独立完成报税"],'ans':1, 'explain':"数据采集和申报表填写可自动化，但申报动作和涉税判断（政策适用/优惠资格）必须有财务复核把关。"},
      ],
       },

    fin3: { objectives:["掌握AI财报摘要的\"结论先行\"方法", "学会用AI撰写经营分析报告", "能构建路演财务问答库"],
      concepts:[
        {t:"财报摘要：先问对问题，再写答案",c:"管理层要的不是60页数据的浓缩，而是\"我该关注什么\"。正确做法：先让AI站在管理层视角列出\"这季度最该关注的5个问题\"（增长质量？现金流？毛利率？回款？），再针对每个问题给出数据和结论。结构上\"结论先行\"：亮眼表现→风险点→行动建议。"},
        {t:"经营分析报告的\"框架化写作\"",c:"好报告的骨架是固定的：概览→分业务线表现→成本与效率→现金流→风险→明年规划。用AI逐节填充，每个结论附数据支撑（\"收入增长15%，主要由B2C渠道贡献\"），再让AI检查数据一致性和逻辑自洽。报告的价值是\"每个结论都能被追问到底\"。"},
        {t:"路演问答库：AI模拟最苛刻的投资者",c:"准备路演不是把财报读一遍，而是预演投资者会怎么刁难你。用AI生成可能的问题库（利润下滑/现金流/应收/商誉/关联交易），对每个问题生成应答要点（事实+口径+引导），最后让AI扮演\"苛刻投资者\"反向挑战你的回答——比请朋友帮忙演练高效得多。"},
      ],
      steps:[
        {t:"第一步：数据提炼",d:"整理关键财务数据：收入/毛利/净利/现金流/关键比率/分业务线数据。明确期间口径。"},
        {t:"第二步：AI生成管理层视角问题",d:"让AI站在管理层角度列出本季度最该关注的5个问题，并给出每个问题对应的数据切片。人工调整问题优先级。"},
        {t:"第三步：AI撰写报告初稿",d:"按框架逐节生成：概览→分业务线→成本与效率→现金流→风险→规划。每节用\"结论+数据+图表建议\"结构。"},
        {t:"第四步：一致性校验与问答库",d:"让AI检查全文数据一致性和逻辑自洽，生成图表建议。再用AI构建路演问答库并模拟投资者反问，人工复核敏感口径。"},
      ],
      cases:[
        {s:"场景：董事会要求1小时内出季度经营摘要",sol:"你用AI在20分钟内完成：先让AI列\"董事会最关心的5个问题\"（收入增长质量/毛利率/现金流/应收风险/新品表现），再逐题生成\"结论+数据+建议\"：收入+15%主要由B2C渠道贡献但增速放缓、毛利率-2.3%受原料涨价影响、经营现金流为负需关注回款。董事会追问的3个问题，你都能从AI生成的明细表里给出数据支撑。"},
      ],
      tools:[
        {n:"ChatGPT/Claude",d:"报告框架与内容生成"},
        {n:"Notion AI",d:"报告组织与协作"},
        {n:"Power BI/帆软",d:"图表与数据可视化"},
        {n:"WPS AI",d:"文档排版优化"},
      ],
      tips:["先让AI列\"该关注的问题\"再写答案", "每个结论都要能追溯到数据", "报告结构要稳定，方便跨期对比", "问答库要用AI模拟投资者反向挑战", "敏感口径（如预测数据）必须人工复核"],
      quizzes:[
        {'triggerSlide':2, q:"给管理层的财报摘要应该怎么组织？",'opts':["按会计科目顺序罗列", "结论先行：亮点→风险→行动建议，每个结论带数据", "只放利润表", "尽量多放图表"],'ans':1, 'explain':"管理层要的是\"该关注什么\"而非数据罗列。结论先行+数据支撑才能支持快速决策。"},
        {'triggerSlide':4, q:"构建路演问答库的关键步骤是？",'opts':["背熟财报", "AI预测问题→生成应答→AI模拟投资者反向挑战→人工复核", "只准备利润相关问题", "让IR团队临场发挥"],'ans':1, 'explain':"问答库=问题预测+应答要点+AI反向挑战+合规复核。模拟最苛刻的提问才能临场不乱。"},
      ],
       },

    fin4: { objectives:["掌握AI税务风险扫描方法", "学会用AI解读新税收政策", "理解AI税务筹划的合规边界"],
      concepts:[
        {t:"税务风险扫描：发票→申报→优惠三维排查",c:"税务风险集中在三个环节：发票端（虚开/失控/进项异常）、申报端（数据不一致/漏报/错用税率）、优惠端（资格不符仍适用/资料不全）。AI可以按这三个维度做结构化扫描：发票异常检测（供应商集中/金额整百/开票频率异常）、申报表勾稽校验、优惠政策适用资格核对。"},
        {t:"新政策解读三步法",c:"政策解读最怕\"看了等于没看\"。三步法：1)让AI梳理政策的适用范围、生效时间、核心义务、违规后果（结构化摘要）；2)让AI对照公司业务逐条检查\"这条对我们适用吗？影响什么？\"；3)让AI输出待办清单（要改什么流程/要补什么资料/要关注什么时间点）。"},
        {t:"AI税务筹划的边界",c:"AI可以做：税收优惠适用分析（哪条政策我们符合）、业务模式税务影响测算（不同定价/架构的税负对比）、申报数据准确性检查。AI不能做：替你做\"激进避税\"方案——那不是筹划是风险。任何筹划建议必须标注法律依据和不确定性，重大事项咨询税务师。"},
      ],
      steps:[
        {t:"第一步：AI税务风险扫描",d:"让AI按发票/申报/优惠三个维度扫描公司税务风险：发票异常模式、申报表勾稽、优惠政策适用资格。输出风险清单+等级。"},
        {t:"第二步：新政策解读",d:"上传最新税收政策文件，用三步法：结构化摘要（适用范围/义务/后果）→业务对照（适用点/影响）→待办清单（流程/资料/时间点）。"},
        {t:"第三步：合规筹划建议",d:"描述业务模式（销售/采购/跨境/用工结构），让AI在合规前提下给出税务优化方向（优惠适用/结构测算），每条标注法律依据和风险。"},
        {t:"第四步：人工复核与落地",d:"财务+税务师复核AI建议的条款引用和适用性，确认后落地。建立税务风险定期扫描机制（每季度）。"},
      ],
      cases:[
        {s:"场景：税务局通知企业自查进项发票，财务担心有风险",sol:"你用AI做进项发票风险扫描：让AI分析进项发票的供应商集中度、金额分布、开票时间模式，标记异常样本（如某供应商开票金额突然放大3倍、与业务规模不匹配）。AI输出异常清单后，你逐一核对业务凭证，提前准备好解释材料。自查从容完成，发现2笔应作进项转出的发票及时处理，避免滞纳金。"},
      ],
      tools:[
        {n:"税务法规库（法规库/总局网站）",d:"政策原文检索"},
        {n:"ChatGPT/Claude",d:"政策解读与风险扫描"},
        {n:"税务申报系统",d:"申报数据与勾稽检查"},
        {n:"企业版AI",d:"涉税数据私有化分析"},
      ],
      tips:["风险扫描按发票/申报/优惠三维进行", "政策解读三步法：摘要→对照→待办", "筹划建议必须标注法律依据", "重大税务事项咨询专业税务师", "建立季度税务风险扫描机制"],
      quizzes:[
        {'triggerSlide':2, q:"税务风险扫描应从哪些维度展开？",'opts':["只看申报表", "发票端（异常/失控）+申报端（勾稽/漏报）+优惠端（资格不符）", "只看发票金额", "等税务局通知再说"],'ans':1, 'explain':"税务风险集中在发票、申报、优惠三个环节，AI结构化扫描三个维度才能全面发现风险。"},
        {'triggerSlide':4, q:"AI税务筹划的合规边界是？",'opts':["AI可设计激进避税方案", "AI做优惠适用分析和税负测算，重大事项人工+税务师复核", "AI全权决定筹划方案", "不搞筹划最安全"],'ans':1, 'explain':"AI适合做优惠适用分析、业务模式税负测算等合规性分析，激进方案不是筹划而是风险。"},
      ],
       },

    fin5: { objectives:["掌握AI费用异常多维分析方法", "学会AI辅助审计抽样", "理解AI内控流程诊断"],
      concepts:[
        {t:"费用异常分析：拆解→定位→归因",c:"费用异常不能只看总额。正确路径：先按部门/城市/职级/费用类型做多维拆解，定位上涨集中点；再对比历史同期和环比，识别异常样本（单笔超标/频率激增/整百金额）；最后结合业务背景归因（出差集中/价格上调/舞弊风险）。AI擅长\"多维度拆解+异常样本识别\"，财务负责业务判断。"},
        {t:"风险导向审计抽样",c:"传统抽样是\"随机抽\"——可能抽不到问题。风险导向抽样是\"让数据指路\"：先用AI分析全部数据的风险特征（金额异常/供应商集中/频率异常/与业务不匹配），再对高风险样本100%检查，中风险样本按比例抽，低风险样本少量抽。覆盖率低但风险覆盖率极高。"},
        {t:"内控流程诊断框架",c:"财务内控的核心环节：付款（授权-验证-记录分离）、报销（发票-审批-支付）、对账（独立核对）、印章与网银（使用留痕）。AI诊断方式：梳理流程节点→分析每个节点的控制点和风险→识别薄弱环节（如\"付款前无独立验证\"\"报销无预算校验\"）。"},
      ],
      steps:[
        {t:"第一步：AI费用异常分析",d:"给AI报销/费用明细，让它按部门/城市/职级/类型拆解，对比历史定位异常，标记可疑样本。输出：拆解表+异常清单+归因假设。"},
        {t:"第二步：AI审计抽样",d:"基于风险特征（金额/频率/供应商/时间模式）让AI设计抽样方案：高风险全查+中风险按比例+低风险少量。生成抽样底稿。"},
        {t:"第三步：AI内控诊断",d:"描述财务关键流程（付款/报销/对账/资金），让AI识别每个节点的控制缺陷和风险，输出整改建议和优先级。"},
        {t:"第四步：审计报告与整改跟踪",d:"AI汇总审计发现（问题/证据/影响/建议），生成审计报告初稿。建立整改跟踪清单，定期检查整改进度。"},
      ],
      cases:[
        {s:"场景：年度内审发现差旅费异常上涨40%",sol:"你用AI拆解差旅费：按部门拆解发现某销售大区贡献了80%的上涨；按职级拆解发现集中在区域经理层；按城市拆解发现集中在该大区新覆盖的3个城市。结合报销明细，AI标记出\"同一天多人同城住宿\"\"单笔超标2倍\"等异常样本。核查后发现：新市场开拓集中出差是主因（正常业务），但发现3笔超标准报销（内控问题）。结论：主因正常，完善超标审批流程。"},
      ],
      tools:[
        {n:"数据分析AI（ChatGPT/Claude）",d:"费用拆解与异常识别"},
        {n:"审计软件（审计作业系统）",d:"抽样与底稿管理"},
        {n:"Python+Pandas",d:"批量异常检测"},
        {n:"BI工具",d:"内控指标看板"},
      ],
      tips:["费用异常先拆解再归因，不凭感觉", "审计抽样用风险导向，风险覆盖优先", "内控诊断聚焦付款/报销/对账/资金四大环节", "审计发现要证据链完整", "建立整改跟踪闭环"],
      quizzes:[
        {'triggerSlide':2, q:"费用异常分析的正确路径是？",'opts':["看总额变化就下结论", "多维拆解定位→识别异常样本→结合业务归因", "只查金额最大的几笔", "让部门自查"],'ans':1, 'explain':"先按部门/城市/职级/类型拆解定位上涨集中点，再识别异常样本，最后结合业务背景归因，才能区分正常业务与真问题。"},
        {'triggerSlide':4, q:"风险导向审计抽样与随机抽样的区别是？",'opts':["没有区别", "先AI分析风险特征，高风险全查+中风险按比例+低风险少量", "随机抽的更多", "只查大额交易"],'ans':1, 'explain':"风险导向让数据指路：高风险样本100%覆盖，中风险按比例，低风险少量。覆盖率不高但风险覆盖率极高。"},
      ],
       },

    po1: { objectives:["掌握AI五维供应商评估方法", "学会供应商绩效加权评分", "能设计供应商风险监控规则"],
      concepts:[
        {t:"供应商五维评估框架",c:"评估供应商不能只看价格。五维框架：质量（体系/良率/客诉）、交付（产能/交期/弹性）、成本（价格竞争力/TCO）、技术（研发/工艺/协同开发）、风险（经营/合规/供应链安全）。AI的价值：把五维信息结构化评估，标出每维的疑点和\"需现场验证项\"，生成尽调问题清单——让评估从\"感觉\"变成\"可验证\"。"},
        {t:"绩效评分的加权模型",c:"供应商绩效打分=各维度得分×权重。典型权重：质量40%+交付30%+价格30%（可根据物料重要性调整）。AI做三件事：整合多源数据（质量/交付/价格）、算加权分并分级（A/B/C）、输出每个供应商的短板和改善建议。分级结果用于订单配额和年度评审。"},
        {t:"供应商风险监控规则",c:"风险监控不是\"定期查一次\"，而是持续预警。用AI监控：经营风险（诉讼/股权变更/被执行）、质量风险（客诉上升/审核不通过）、供应风险（产能利用率/备货异常/交期恶化）、舆情风险（负面新闻/安全事故）。设定触发阈值（如\"新增3条以上诉讼\"）自动预警，重大风险升级处理。"},
      ],
      steps:[
        {t:"第一步：供应商信息收集",d:"收集新供应商资料：资质证照、产能设备、质量体系、客户名单、财务简况。结构化为评估输入。"},
        {t:"第二步：AI五维评估",d:"让AI按质量/交付/成本/技术/风险五维评估，输出每维得分+疑点+需现场验证项，生成尽调问题清单。"},
        {t:"第三步：绩效加权评分",d:"整合历史绩效数据（来料合格率/准时率/价格指数），AI按权重算分并分级（A/B/C），输出短板和改善建议。"},
        {t:"第四步：风险监控设计",d:"设计AI监控规则：经营/质量/供应/舆情四类风险信号+触发阈值+预警升级机制。建立监控看板。"},
      ],
      cases:[
        {s:"场景：某结构件新供应商报价低15%，要不要用？",sol:"你用AI五维评估：质量（ISO9001认证，但同类产品量产经验少）、交付（产能充足，但无旺季弹性）、成本（报价低15%，但需承担模具费且账期短）、技术（有样品但未通过我司验证）、风险（成立2年，诉讼1起）。AI标出疑点：低价可能源于未摊模具成本。结论：不直接切换，先走小批量验证+样品测试，验证通过后作为第二供应商引入，保持竞争。"},
      ],
      tools:[
        {n:"SRM系统",d:"供应商主数据与绩效"},
        {n:"企业信息查询工具（企查查/天眼查）",d:"经营风险数据源"},
        {n:"ChatGPT/Claude",d:"评估与报告生成"},
        {n:"BI工具",d:"供应商绩效看板"},
      ],
      tips:["五维评估缺一不可，价格只是其一", "疑点要转化为现场验证项", "绩效分级用于配额和评审，要公平透明", "风险监控要设触发阈值，避免天天告警", "数据驱动的评估结果要经采购委员会确认"],
      quizzes:[
        {'triggerSlide':2, q:"供应商评估的正确框架是？",'opts':["只比价格", "质量/交付/成本/技术/风险五维评估", "只看规模和名气", "问同行口碑"],'ans':1, 'explain':"五维框架覆盖供应商的完整能力，价格只是成本一维。AI结构化评估+疑点标注，让人聚焦现场验证。"},
        {'triggerSlide':4, q:"供应商绩效分级应该基于？",'opts':["采购员的印象", "质量/交付/价格等多维数据的加权评分", "供应商自评", "报价高低"],'ans':1, 'explain':"绩效分级=各维度得分×权重（如质量40%+交付30%+价格30%）。数据驱动分级才公平，也才有人信服。"},
      ],
       },

    po2: { objectives:["掌握AI报价整理与口径统一", "学会TCO多维比价方法", "能设计大宗原料行情监控"],
      concepts:[
        {t:"比价的头号陷阱：口径不一致",c:"三份报价单可能口径完全不同：含税vs不含税、含运费vs不含、账期30天vs60天、质保1年vs2年。直接比单价是\"苹果比橘子\"。AI的用法：自动提取每份报价的要素（单价/税率/运费/账期/质保），统一换算成可比口径，再算\"总拥有成本TCO\"（价格+运费+资金成本+质量成本+风险成本）。"},
        {t:"TCO：采购的真实成本",c:"TCO（总拥有成本）=采购价+物流+库存占用+质量损失（不良率×返工成本）+资金成本（账期越短成本越高）+风险成本（断供风险）。AI帮你算TCO，避免\"单价低10%但账期短30天+质量差\"的伪便宜。决策矩阵：综合TCO×供应风险×技术匹配，而非单一价格。"},
        {t:"行情监控：从\"盯行情\"到\"择时采购\"",c:"大宗原料（铜/铝/钢材/化工品）价格波动直接影响成本。AI监控：自动采集期货/现货/行业报价→生成趋势和涨跌幅→设置预警（涨跌超阈值/接近历史高位）→结合采购计划建议时机（如\"铜价处于6个月低位，建议锁价\"）。择时采购的收益远大于工具成本。"},
      ],
      steps:[
        {t:"第一步：AI报价要素提取",d:"上传各供应商报价单（PDF/Excel），AI提取品名/规格/单价/税率/运费/交期/账期/质保，统一单位口径。"},
        {t:"第二步：TCO计算与对比",d:"让AI把报价换算成TCO（含物流/资金/质量/风险成本），生成对比表。标注异常（缺项/明显偏离）。"},
        {t:"第三步：决策矩阵输出",d:"AI输出决策矩阵：TCO×供应风险×技术匹配，给出推荐+备选+谈判要点。人工评审确认。"},
        {t:"第四步：行情监控搭建",d:"设计AI行情监控：数据源（期货/现货/行业报价）→趋势与涨跌幅→预警阈值→采购时机建议。定期复盘择时效果。"},
      ],
      cases:[
        {s:"场景：三家供应商报价A低15%、B持平、C高8%",sol:"你用AI统一口径后发现：A含税价虽低15%，但账期30天（B给90天）、不含运费、质保只有1年；C虽单价高8%，但含运费+90天账期+3年质保。换算TCO后：A仅比B低4%，且供应风险更高（产能紧张）。AI输出决策矩阵：建议以B为主供应商+A作为竞争性第二供应商压价，谈判要点是让B再让3%。最终综合成本降6%而非表面15%。"},
      ],
      tools:[
        {n:"AI文档解析",d:"报价单要素提取"},
        {n:"Excel Copilot/WPS AI",d:"TCO计算模型"},
        {n:"行情数据源（期货/行业网站）",d:"原料价格监控"},
        {n:"SRM系统",d:"比价记录与审批"},
      ],
      tips:["比价前先统一口径，否则全是错比", "TCO才是真实成本，单价只是起点", "决策矩阵要有推荐和备选，不孤注一掷", "行情监控要设阈值，别被噪音干扰", "比价过程和结果留痕，审计可追溯"],
      quizzes:[
        {'triggerSlide':2, q:"多维比价的第一步是什么？",'opts':["直接选单价最低的", "统一报价口径（含税/运费/账期/质保）后算TCO", "让供应商互相压价", "只比总金额"],'ans':1, 'explain':"口径不一致时比单价等于苹果比橘子。先统一口径再算TCO（含物流/资金/质量/风险成本），才是真实对比。"},
        {'triggerSlide':4, q:"TCO（总拥有成本）包含哪些？",'opts':["只有采购单价", "单价+物流+库存+质量损失+资金成本+风险成本", "采购价+运费", "合同金额"],'ans':1, 'explain':"TCO=采购价+物流+库存占用+质量损失（不良返工）+资金成本（账期）+风险成本。单价低但账期短、质量差往往是伪便宜。"},
      ],
       },

    po3: { objectives:["掌握AI谈判策略设计方法", "学会成本归因分析方法", "能设计系统性降本方案"],
      concepts:[
        {t:"谈判剧本：比话术更重要的是底牌",c:"谈判准备的核心是\"知道自己的底牌和对方的处境\"。AI帮你做：分析对方报价的构成（成本+利润空间在哪里）、找到压价空间（数量集中/长期合同/替代方案）、设计让步节奏（先让什么/后让什么/底线在哪）、预演对方可能的反驳和应对。谈判不是说服对方，是让双方都看到\"这是当前最优解\"。"},
        {t:"成本归因：区分周期性与趋势性",c:"供应商涨价时，先别急着压价或换人。用AI拆解成本构成（原料/加工/物流/汇率/关税），分析每项近12个月走势和相关事件。关键判断：涨价的\"周期性\"（如海运运价波动，会回落）还是\"趋势性\"（如环保政策推高成本，不会回落）。周期性问题用锁价/备货应对，趋势性问题用换料/换供应商/技术降本应对。"},
        {t:"五维降本：压价只是最低级的降本",c:"系统性降本=商务降本（比价/谈判/账期）+技术降本（规格优化/替代料/标准化VE-VA）+流程降本（减少紧急采购/重复采购/过度定制）+供应链降本（物流/库存/交期优化）+需求降本（需求合理性审核）。AI帮你从五个维度找机会并量化每个维度的目标，避免\"全员压价8%\"这种最容易被看穿的方式。"},
      ],
      steps:[
        {t:"第一步：AI比价与成本拆解",d:"对目标物料做TCO比价+成本构成拆解（原料/加工/物流/税费），识别对方利润空间和压价空间。"},
        {t:"第二步：AI谈判策略设计",d:"让AI基于比价结果设计谈判剧本：开场定位→压价依据→让步节奏→底线→替代方案（备选供应商/锁价/数量）。预演对方反驳和应对。"},
        {t:"第三步：AI成本归因",d:"分析涨价/降本诉求的成本动因，区分周期性（锁价/备货应对）与趋势性（换料/换源应对）。"},
        {t:"第四步：五维降本方案",d:"AI从商务/技术/流程/供应链/需求五维生成降本机会清单，每项量化目标（金额/时间/负责人），输出降本路线图。"},
      ],
      cases:[
        {s:"场景：关键原料供应商要求涨价12%，理由是全球原料涨",sol:"你用AI拆解该原料成本构成：原料占55%、加工占25%、物流占12%、其他8%。AI分析近12个月数据：原料期货价涨了9%（趋势性，短期难回落），海运运价涨了30%（周期性，预计2个季度回落）。结论：不能简单拒绝，但也不该全盘接受。谈判策略：接受原料联动部分（按指数公式调价），要求取消运价加成（改用FOB+自提），同时承诺年度采购量+5%换取总价降2%。最终实际涨幅控制在4%，且建立了价格联动机制。"},
      ],
      tools:[
        {n:"ChatGPT/Claude",d:"谈判策略与成本分析"},
        {n:"行情数据源",d:"原料价格趋势"},
        {n:"TCO模型工具",d:"成本构成测算"},
        {n:"行业对标数据",d:"市场价格区间参考"},
      ],
      tips:["谈判前先算清对方的成本空间", "区分周期性涨价（锁价/备货）和趋势性涨价（换料/换源）", "让步要有节奏，底线不松口", "五维降本比单纯压价高级得多", "谈判记录和依据要留痕"],
      quizzes:[
        {'triggerSlide':2, q:"供应商涨价时首先应该？",'opts':["直接拒绝", "拆解成本构成，区分周期性（锁价/备货）vs趋势性（换料/换源）", "马上换供应商", "接受涨价保供应"],'ans':1, 'explain':"先搞清楚涨价动因：周期性（运价等会回落）用锁价/备货应对，趋势性（环保/原料）用换料/换源/技术降本应对。不同病因不同药。"},
        {'triggerSlide':4, q:"系统性降本的最高级手段是？",'opts':["全员压价", "技术降本（规格优化/替代料/标准化）+流程降本+供应链降本", "减少采购量", "换最便宜的供应商"],'ans':1, 'explain':"压价是最容易被看穿和伤害关系的降本。技术/流程/供应链维度的降本才是可持续的，AI帮你多维度找机会。"},
      ],
       },

    po4: { objectives:["掌握采购数据安全与脱敏方法", "学会AI嵌入采购审批流程", "能识别采购舞弊异常模式"],
      concepts:[
        {t:"采购数据安全：底价就是谈判筹码",c:"采购数据中历史底价、供应商折扣、成本构成是最敏感的信息——泄露直接损害谈判地位。安全基线：敏感数据分级（底价/折扣=最高级）、工具政策核查（数据是否用于训练/是否出境）、脱敏处理（底价打码/供应商匿名化）、权限最小化（仅相关采购员可见）。供应商提供的\"分析工具\"链接，一律拒绝——可能是数据采集陷阱。"},
        {t:"AI嵌入采购审批：人审异常，机审常规",c:"审批流程优化的方向不是\"取消审批\"，而是\"让AI处理80%常规件，人聚焦20%异常件\"。AI预审做三件事：完整性检查（规格/预算/比价依据是否齐全）、合理性检查（预算是否充足、是否重复采购、与历史价格比是否合理）、风险标记（新供应商/超预算/紧急采购）。预审通过自动流转，异常件转人工。"},
        {t:"采购舞弊的异常信号",c:"采购舞弊（回扣/关联交易/虚报）通常在数据上留痕：供应商集中度异常（某供应商占比骤升）、价格偏离（明显高于市场）、供应商与员工关联（同地址/同联系人/新注册）、审批绕过（频繁紧急采购规避比价）、质量容忍（不良率高的供应商仍在用）。AI用这些信号做组合检测，比单看一个指标有效得多。"},
      ],
      steps:[
        {t:"第一步：数据安全基线",d:"盘点采购敏感数据（底价/折扣/成本/供应商信息），建立分级和脱敏规则。核查所用AI工具的数据政策。"},
        {t:"第二步：AI审批流程设计",d:"设计AI预审规则：完整性（规格/预算/比价）、合理性（预算/重复采购/价格参照）、风险标记（新供应商/超预算/紧急）。常规件自动过，异常件转人工。"},
        {t:"第三步：舞弊异常检测",d:"让AI分析采购数据中的组合信号：供应商集中度/价格偏离/关联关系/紧急采购频率/质量容忍。输出异常案例清单供审计。"},
        {t:"第四步：制度与留痕",d:"完善采购制度（供应商准入/价格审批/关联交易申报），所有AI检测和审批过程留痕，定期审计。"},
      ],
      cases:[
        {s:"场景：供应商给采购员发来一个\"智能比价工具\"链接",sol:"采购员准备试试，你立即阻止：这个工具可能通过\"帮你比价\"采集你输入的底价和供应商数据回传，也可能植入恶意程序。正确做法：礼貌拒绝（\"我们使用公司批准的采购系统\"），用公司SRM+AI完成比价。同时把这个案例加入采购安全培训，提醒全员：供应商提供的工具/链接一律不用。"},
      ],
      tools:[
        {n:"企业版AI",d:"私有化数据安全分析"},
        {n:"审批系统（OA/SRM）",d:"AI预审嵌入"},
        {n:"数据分析工具",d:"舞弊信号检测"},
        {n:"企查查/天眼查",d:"供应商关联关系核查"},
      ],
      tips:["底价和折扣是最高级敏感数据", "供应商给的\"工具\"一律拒绝", "审批让AI审常规、人审异常", "舞弊检测要用组合信号而非单一指标", "所有流程留痕，审计可追溯"],
      quizzes:[
        {'triggerSlide':2, q:"收到供应商发来的\"比价工具\"链接，正确做法是？",'opts':["试试看挺好用", "礼貌拒绝，用公司批准的采购工具", "只输入非敏感报价", "用后删除记录"],'ans':1, 'explain':"供应商提供的工具可能采集你的底价数据回传或植入恶意程序。采购数据是谈判筹码，不能冒这个险。"},
        {'triggerSlide':4, q:"采购舞弊检测更有效的方式是？",'opts':["单看供应商数量", "组合信号：供应商集中度+价格偏离+员工关联+紧急采购频率+质量容忍", "只查大额采购", "等审计发现"],'ans':1, 'explain':"单一指标容易被绕过，组合信号（集中度+价格偏离+关联关系+紧急采购+质量容忍）才能识别舞弊模式。"},
      ],
       },

    po5: { objectives:["掌握AI需求预测建模方法", "学会供应商协同平台设计", "理解供应链韧性体系构建"],
      concepts:[
        {t:"需求预测：从\"拍脑袋\"到\"区间预测\"",c:"需求预测的目的不是算准一个数，而是给出\"合理区间+关键假设\"。方法：整合历史用量（趋势/季节）+BOM反向推算（销售预测×单耗）+安全库存与交期调整（净需求）+情景模拟（销售±10%/供应中断）。AI输出分物料预测区间，与业务对表校准。区间预测让备货决策有依据，也防\"过度备货\"。"},
        {t:"供应商协同平台：线上化→自动化→智能化",c:"协同平台的落地路径：1)线上化——供应商在线注册/接单/报交期/对账（替代邮件）；2)自动化——订单自动推送、交期异常自动预警；3)智能化——AI分析交期达成率、库存水位建议、产能预警。关键：先让核心供应商用起来，数据质量是智能化的前提。"},
        {t:"供应链韧性：四层防护体系",c:"韧性不是\"多备点货\"。四层体系：可视化（AI整合供应商-产能-库存-物流数据，实时掌握风险敞口）、预警（地缘/天气/供应商经营风险自动监控）、替代（多源替代方案：备选供应商/替代料/安全库存策略）、演练（AI模拟断供30/60/90天，评估影响并制定预案）。韧性的本质是\"知道风险在哪+有备用方案\"。"},
      ],
      steps:[
        {t:"第一步：数据整合",d:"整合历史采购数据（按物料/月份/产线）+销售预测+BOM单耗+安全库存/交期参数。"},
        {t:"第二步：AI需求预测",d:"AI建模：趋势+季节→BOM推算→净需求（含安全库存）→情景模拟。输出分物料预测区间+关键假设。与业务对表校准。"},
        {t:"第三步：协同平台设计",d:"设计供应商在线协同流程：接单→报交期→对账线上化，订单自动推送+交期异常预警。先推核心供应商。"},
        {t:"第四步：韧性体系构建",d:"建立四层韧性：可视化（风险敞口）→预警（经营/地缘/天气）→替代（多源方案）→演练（断供情景模拟）。输出应急预案。"},
      ],
      cases:[
        {s:"场景：地缘冲突导致某关键芯片交期从8周拉到30周",sol:"你有韧性体系：可视化层——AI盘点该芯片的供应商、库存、在途和下游消耗速度，算出\"现有库存还能撑10周\"；替代层——备选方案有两个：同规格替代料（需3周验证）和方案设计变更（需6周）；决策：立即启动替代料验证，同时向原供应商加急锁定未来6个月产能。AI模拟断供30周情景：验证期内不会停产。实际在11周时切换完成，无缝衔接。"},
      ],
      tools:[
        {n:"SRM/ERP",d:"采购与库存数据"},
        {n:"AI预测工具",d:"需求预测建模"},
        {n:"供应商协同平台",d:"在线协同与预警"},
        {n:"风险数据源（地缘/天气）",d:"供应风险监控"},
      ],
      tips:["预测给区间不给单点数字", "协同平台先让核心供应商用起来", "韧性=可视化+预警+替代+演练", "安全库存要按物料重要性和交期差异化设置", "断供演练每年至少一次"],
      quizzes:[
        {'triggerSlide':2, q:"AI需求预测更实用的输出是？",'opts':["一个精确数字", "分物料预测区间+关键假设+情景模拟", "上个月用量加5%", "只预测总金额"],'ans':1, 'explain':"需求预测=用量规律+BOM推算+安全库存+情景模拟。区间+假设让备货有依据，也防止过度备货。"},
        {'triggerSlide':4, q:"供应链韧性的核心是？",'opts':["多备库存", "可视化+预警+多源替代+断供演练四层体系", "多找几个供应商", "买供应链保险"],'ans':1, 'explain':"韧性=知道风险在哪（可视化预警）+有备用方案（多源替代）+验证过（断供演练）。多备货只是最粗放的应对。"},
      ],
       },

    legal1: { objectives:["掌握AI合同风险扫描方法", "学会批量存量合同检查", "能构建标准合同库"],
      concepts:[
        {t:"合同审查：先定\"风险清单\"，再让AI扫",c:"AI审查合同的前提是你有一份\"对己方不利条款清单\"：违约责任（违约金过高/无限责任）、付款条款（付款前置/无验收）、知识产权（归属不明/许可过宽）、终止条款（单方终止权/自动续期）、争议解决（管辖不利/适用法律）、保密条款（范围过宽/期限过长）。让AI逐项扫描，输出：条款位置+风险等级+修改建议（提供备选条款文本）。AI定位风险，律师决策。"},
        {t:"存量合同批量扫描",c:"存量合同（几百上千份）是风险洼地：历史模板不统一、条款随版本漂移。AI批量处理：OCR解析（扫描件）→结构化提取（要素/条款）→规则库扫描（风险模式）→输出风险清单（合同编号+条款位置+等级+建议）。人工抽检校准，按优先级处理高风险合同。"},
        {t:"标准合同库：法务提效的核心资产",c:"标准合同库=场景盘点（销售/采购/合作/保密/用工）→模板起草（含可配置条款：付款/交付/违约分级）→使用说明（什么场景用哪个模板/哪些可谈/底线条款）→律师审核定稿。业务自助调用，法务聚焦非标合同。模板库每年根据纠纷数据和法规变化更新。"},
      ],
      steps:[
        {t:"第一步：建立风险清单",d:"按合同类型（销售/采购/合作）整理\"对己方不利条款清单\"：违约/付款/知产/终止/争议/保密。明确每类的风险等级。"},
        {t:"第二步：AI单份合同审查",d:"上传合同，AI提取要素（当事人/标的/金额/付款/违约/争议）并按风险清单逐项扫描，输出：位置+等级+修改建议（含备选条款）。人工复核。"},
        {t:"第三步：存量批量扫描",d:"AI批量解析存量合同（OCR+结构化），按规则库扫描风险模式（知产归属/违约上限/自动续期/管辖），输出风险清单+优先级。人工抽检。"},
        {t:"第四步：标准合同库建设",d:"盘点高频交易场景，AI起草标准模板（含可配置条款+使用说明），律师审核定稿发布。业务自助调用，定期更新。"},
      ],
      cases:[
        {s:"场景：尽调发现公司有5000份存量合同，担心条款风险",sol:"你用AI批量扫描：OCR解析5000份合同→提取要素→按风险规则库扫描（知产归属、违约上限、自动续期、争议管辖）。一周内输出风险清单：238份合同有知产归属模糊条款、45份自动续期未设提醒、12份违约金比例异常。人工抽检100份确认准确率后，按风险等级处理：先修订Top50高风险合同，其余纳入到期续签时一并整改。"},
      ],
      tools:[
        {n:"合同AI平台",d:"合同审查与风险扫描"},
        {n:"OCR工具",d:"扫描件文本化"},
        {n:"ChatGPT/Claude",d:"条款分析与修改建议"},
        {n:"合同管理系统",d:"模板库与归档"},
      ],
      tips:["先定风险清单再让AI扫，否则AI不知道该看什么", "AI输出必须有条款位置，可回溯", "批量扫描后人工抽检校准", "标准合同库要配使用说明，否则业务不会用", "模板库每年根据纠纷数据更新"],
      quizzes:[
        {'triggerSlide':2, q:"AI合同审查的前提是？",'opts':["直接让AI判断合同能不能签", "先建立\"对己方不利条款清单\"再逐项扫描", "只看金额和付款条款", "让AI直接改合同"],'ans':1, 'explain':"AI审查=风险清单逐项扫描（违约/付款/知产/终止/争议/保密），输出位置+等级+修改建议。没有清单AI不知道该看什么。"},
        {'triggerSlide':4, q:"存量合同批量扫描的正确流程是？",'opts':["人工一份份翻", "AI批量解析→规则库扫描→风险清单+优先级→人工抽检", "只扫新合同", "抽几份看看"],'ans':1, 'explain':"批量扫描=OCR解析→结构化提取→风险规则扫描→输出清单（编号+位置+等级+建议），人工抽检校准后按优先级处理。"},
      ],
       },

    legal2: { objectives:["掌握AI法规解析三步法", "学会业务合规映射", "能生成整改方案与优先级"],
      concepts:[
        {t:"法规解析三步法：摘要→对照→待办",c:"读法规最怕\"看了等于没看\"。三步法：1)让AI结构化摘要——适用范围、生效时间、核心义务、违规后果、监管机构；2)让AI对照公司业务——\"这条对我们适用吗？我们哪些业务会受影响？\"；3)让AI输出待办清单——要改什么流程、补什么资料、关注什么时间点。每步人工核对法条原文引用，防AI幻觉。"},
        {t:"业务合规映射：把义务翻译成动作",c:"法规说的是义务，公司要做的是动作。映射示例：数据出境新规→\"个人信息出境前需安全评估\"→翻译成动作：梳理出境数据清单→评估是否触发安全评估→补签标准合同→向网信办备案。AI帮你把\"法规义务\"逐条翻译成\"业务动作+责任人+时限\"，形成合规差距清单。"},
        {t:"整改方案：按风险和成本排优先级",c:"合规差距不可能一次整改完，要排序：风险高+整改成本低的先做（如补签合同）；风险高+成本高的做计划（如系统改造）；风险低的按年度计划。AI生成整改方案时给出每项的\"风险等级×整改成本\"矩阵，法务据此排优先级和资源。"},
      ],
      steps:[
        {t:"第一步：AI法规摘要",d:"上传法规原文，AI梳理：适用范围/生效时间/核心义务/违规后果/监管机构。核对法条引用。"},
        {t:"第二步：业务对照",d:"描述公司相关业务流程（数据收集/存储/跨境/第三方共享），AI对照义务清单逐条检查\"是否适用/是否合规\"。"},
        {t:"第三步：差距清单",d:"AI输出合规差距清单：每条=法规义务+现状+差距+整改动作+责任人+时限。"},
        {t:"第四步：整改优先级",d:"AI按\"风险等级×整改成本\"矩阵排序，输出分阶段整改计划。法务确认后推动执行并跟踪。"},
      ],
      cases:[
        {s:"场景：《数据出境安全评估办法》生效，公司海外业务需评估",sol:"你用AI三步法：摘要——办法适用于向境外提供重要数据和个人信息的企业，需安全评估或标准合同备案；对照——公司有跨境员工数据（薪酬系统在境外服务器）和海外客户数据；差距清单——2项需评估、1项需补标准合同、1项需修改隐私政策。AI按风险×成本排序：先补标准合同（2周内），再启动安全评估（3个月计划）。执行后顺利过审。"},
      ],
      tools:[
        {n:"法规数据库（北大法宝/法规库）",d:"法条原文检索"},
        {n:"ChatGPT/Claude",d:"法规解析与业务对照"},
        {n:"企业版AI",d:"内部制度数据安全分析"},
        {n:"合规管理工具",d:"整改跟踪"},
      ],
      tips:["AI结论必须核对法条原文，防幻觉", "三步法：摘要→业务对照→待办清单", "整改按风险×成本排优先级", "把义务翻译成动作+责任人+时限", "合规差距清单要定期刷新"],
      quizzes:[
        {'triggerSlide':2, q:"法规解析三步法是什么？",'opts':["读一遍然后凭感觉", "结构化摘要（范围/义务/后果）→业务对照→待办清单", "让AI直接给结论", "只看新闻解读"],'ans':1, 'explain':"三步法：AI梳理适用范围/生效时间/核心义务/违规后果→对照公司业务找差距→输出待办清单（动作+责任人+时限）。"},
        {'triggerSlide':4, q:"合规整改的优先级应该按？",'opts':["领导关注度", "风险等级×整改成本矩阵", "先做容易的", "按法规章节顺序"],'ans':1, 'explain':"高风险的先做、成本低的先做。风险×成本矩阵让有限的合规资源用在刀刃上。"},
      ],
       },

    legal3: { objectives:["掌握合规风险量化评估方法", "学会AI治理框架设计", "能准备监管检查材料"],
      concepts:[
        {t:"合规风险量化：概率×影响",c:"合规风险不能只说\"有风险\"，要量化成\"发生概率×影响程度\"的风险矩阵。评估维度：法律义务（有哪些适用法规）、业务触点（公司业务哪里触发）、违规后果（罚款上限/业务禁令/声誉损失/负责人责任）、合规成本（系统改造/流程/本地顾问）。输出风险矩阵：红区（高概率高影响）优先治理，黄区计划治理，绿区持续监控。"},
        {t:"AI治理框架：让AI用得好也不出事",c:"公司用AI越多，越需要治理框架。五层：1)使用边界——哪些场景AI可参与（辅助建议）vs禁止（最终决策/对外承诺）；2)模型治理——AI建议可解释、可回测；3)数据治理——训练和使用数据合规；4)人工复核——高风险场景必须人确认；5)责任机制——AI建议出错的责任归属。落地为《公司AI使用规范》+敏感场景清单+培训。"},
        {t:"监管检查材料：口径一致是生命线",c:"监管检查最怕各部门口径不一致（\"你们数据存在哪\"\"谁负责安全评估\"答案五花八门）。准备方法：AI梳理检查要点（数据收集/存储/出境/用户权利/安全措施）→生成合规自述初稿（制度/执行/技术/整改）→AI预演检查官追问并生成应答要点→核对所有材料和证据一致性。统一口径+证据完整=从容应对。"},
      ],
      steps:[
        {t:"第一步：AI法律与业务盘点",d:"梳理适用法规（数据/劳动/税务/行业准入）和公司业务触点，AI逐项对照找适用点。"},
        {t:"第二步：风险量化矩阵",d:"AI评估每项风险的\"发生概率×影响\"（罚款/禁令/声誉/责任），输出红黄绿风险矩阵。"},
        {t:"第三步：AI治理框架",d:"设计五层AI治理：边界/模型/数据/复核/责任，落地为《公司AI使用规范》+敏感场景清单。"},
        {t:"第四步：监管检查准备",d:"AI生成合规自述初稿+追问预演+证据一致性核对，形成检查材料包。定期更新。"},
      ],
      cases:[
        {s:"场景：公司计划进入东南亚市场，需评估合规风险",sol:"你用AI评估：当地数据保护法（PDPA类）适用——公司要收集当地用户数据；劳动法——当地用工成本高；行业准入——需本地合作伙伴。AI量化：数据违规罚款上限为营业额2%（高影响）、本地用工合规成本中等、准入风险可通过合资解决。输出风险矩阵：数据合规为红区（先治理），用工为黄区（计划），准入为绿区（合资解决）。管理层据此决定：先完成数据合规改造再进入。"},
      ],
      tools:[
        {n:"合规管理平台",d:"风险矩阵与整改跟踪"},
        {n:"ChatGPT/Claude",d:"合规分析与材料生成"},
        {n:"监管数据库",d:"法规与处罚案例"},
        {n:"企业版AI",d:"内部数据安全分析"},
      ],
      tips:["风险要量化成概率×影响", "AI治理五层：边界/模型/数据/复核/责任", "检查材料口径必须统一", "AI预演追问比准备答案更重要", "合规是持续过程，不是一次性项目"],
      quizzes:[
        {'triggerSlide':2, q:"合规风险评估的正确输出是？",'opts':["\"有风险/没风险\"的定性结论", "发生概率×影响程度的量化风险矩阵", "罚款金额估算", "合规成本"],'ans':1, 'explain':"风险矩阵（概率×影响）把定性风险变成可排序、可决策的量化结果：红区先治、黄区计划、绿区监控。"},
        {'triggerSlide':4, q:"AI治理框架的核心层是？",'opts':["只有数据安全", "使用边界+模型治理+数据治理+人工复核+责任机制五层", "限制大家用AI", "买安全产品"],'ans':1, 'explain':"五层：边界（AI可参与vs禁止）、模型（可解释可回测）、数据（合规）、复核（高风险人工确认）、责任（出错归属）。"},
      ],
       },

    legal4: { objectives:["掌握AI知产台账构建方法", "学会商标风险分析", "能设计知识产权维权工作流"],
      concepts:[
        {t:"知产台账：从Excel到自动化",c:"传统知产台账靠手工登记，年费/续展/缴费容易遗漏——一个专利忘缴年费就失效。AI台账：批量解析登记（专利/商标/版权）→自动生成关键节点提醒（年费/续展/异议期限/诉讼时效）→风险标记（即将到期/被异议/被无效）。核心价值不是\"记下来\"，是\"不遗忘+预警\"。"},
        {t:"商标风险分析：注册前的必要功课",c:"商标注册前不做检索，可能\"注册即侵权\"或被驳回。AI分析：近似商标检索（相同/近似类别+近似名称）→在先权利评估（已注册/申请中/驰名商标）→注册成功率预判→规避建议（改名/换类别/共存协议）。注意：商标检索的近似判断有专业门槛，AI结论供参考，最终以商标局审查为准。"},
        {t:"维权工作流：时效是生命线",c:"知识产权维权（商标抢注/专利侵权/版权盗用）最怕错过期限：异议期3个月、无效宣告期5年、诉讼时效3年。AI工作流：监控（商标抢注/侵权线索自动监测）→评估（胜诉可能性：近似度/证据/在先权利）→文书生成（异议理由书/侵权警告函初稿）→时限管理（每个案件的关键期限自动提醒）。"},
      ],
      steps:[
        {t:"第一步：AI知产台账构建",d:"批量解析现有专利/商标/版权信息（申请号/权利日/缴费节点），AI生成结构化台账+到期提醒规则。"},
        {t:"第二步：商标风险分析",d:"拟注册商标提交AI：近似检索（类别+名称）→在先权利评估→注册成功率预判→规避建议。人工复核。"},
        {t:"第三步：侵权监控设计",d:"设计AI监控规则：商标抢注（新申请监测）、侵权线索（电商/市场监测）、版权盗用。触发阈值自动预警。"},
        {t:"第四步：维权工作流",d:"对每个维权案件：AI评估胜率→起草文书初稿→设置关键期限提醒（异议/无效/诉讼）→律师审核提交。"},
      ],
      cases:[
        {s:"场景：发现核心品牌商标在关联类别被抢注",sol:"你用AI快速响应：检索抢注商标的类别/状态/申请人→分析近似度和恶意证据（对方无实际使用、与我司商标高度近似、同一申请人多类抢注）→评估异议成功率（高）→AI起草异议理由书初稿（引证商标+在先使用证据+恶意抢注证据）→设置异议期限提醒（3个月内提交）。律师审核后按期提交，异议成功，商标局驳回抢注申请。"},
      ],
      tools:[
        {n:"商标检索系统",d:"近似检索与监控"},
        {n:"专利数据库",d:"专利法律状态查询"},
        {n:"ChatGPT/Claude",d:"文书起草与胜率评估"},
        {n:"知产管理系统",d:"台账与期限管理"},
      ],
      tips:["台账的价值是\"不遗忘+预警\"", "注册前必做商标检索，AI结论供参考", "维权时限是生命线，AI自动提醒", "异议文书先AI初稿再律师定稿", "监控规则要设阈值，避免信息过载"],
      quizzes:[
        {'triggerSlide':2, q:"AI知产台账的核心价值是？",'opts':["把信息记下来", "自动生成缴费/续展/异议/诉讼期限提醒，避免权利失效", "代替律师", "统计知产数量"],'ans':1, 'explain':"台账不只是登记，关键是\"不遗忘+预警\"——年费/续展/异议期限自动提醒，避免权利因逾期失效。"},
        {'triggerSlide':4, q:"商标被抢注后应立即？",'opts':["等对方联系", "评估异议成功率→AI起草异议文书→设置异议期限提醒（3个月）", "放弃该商标", "直接起诉"],'ans':1, 'explain':"维权时效是生命线：异议期仅3个月。先评估胜率（近似度/恶意证据）再快速响应，AI加速文书起草和时限管理。"},
      ],
       },

    legal5: { objectives:["掌握AI纠纷数据分析方法", "学会法务数据自动化", "能规划法务数字化路线"],
      concepts:[
        {t:"纠纷数据分析：从\"灭火\"到\"预防\"",c:"纠纷数据是法务的\"金矿\"：纠纷集中在哪些合同类型/条款/业务线？原因是什么？损失多少？AI分析路径：整合历史纠纷数据（类型/金额/原因/结果/损失）→多维度统计（按合同类型/条款/业务线/金额区间）→输出风险画像（\"销售合同付款条款引发60%纠纷\"）→推动整改（修订模板/强化审批/业务培训）。法务从\"事后灭火\"转向\"事前预防\"。"},
        {t:"法务数据自动化",c:"法务也有大量重复数据工作：周报统计（审批量/平均耗时/待办）、案件状态汇总、合规检查项跟踪。用AI：脚本自动汇总（从OA/Excel/案件系统）→生成法务周报（审批量/耗时/待办/风险件）→定时自动运行。从半天到10分钟。数据自动化的前提是数据在线（先用系统登记）。"},
        {t:"法务数字化三阶段",c:"法务数字化路线：1)线上化——合同/案件/知产台账线上管理（数据统一）；2)自动化——AI合同审查/风险扫描/到期提醒（事务自动化）；3)智能化——AI风险预警（舆情/诉讼/监管变化）+数据化决策支持。终极目标：法务BP嵌入业务（营销/采购/数据场景前置合规审查），从\"救火队\"变\"预防中心\"。"},
      ],
      steps:[
        {t:"第一步：纠纷数据整合",d:"整合历史纠纷数据（合同类型/金额/原因/结果/损失），统一字段口径，AI清洗分类。"},
        {t:"第二步：AI风险画像",d:"AI多维度统计（类型/条款/业务线/金额），输出风险画像（Top纠纷类型+共性原因+损失分布）+整改建议。"},
        {t:"第三步：法务数据自动化",d:"让AI生成脚本自动汇总合同审批/案件数据，生成法务周报模板，定时运行。"},
        {t:"第四步：数字化路线规划",d:"AI从线上化→自动化→智能化三阶段设计法务数字化路线图：现状盘点→优先级→投入估算→里程碑。"},
      ],
      cases:[
        {s:"场景：公司一年纠纷案件翻倍，管理层要求法务\"做点什么\"",sol:"你用AI做纠纷数据分析：按合同类型统计——销售合同占60%纠纷；按条款拆解——付款条款（逾期付款/付款条件模糊）占其中70%；按业务线——大客户事业部最集中。风险画像：销售合同的付款条款是纠纷最大来源。整改：1)修订销售合同付款条款模板（明确付款节点/验收标准/逾期利息）；2)对超信用额度的订单增加法务审批；3)业务培训。次年纠纷下降45%。"},
      ],
      tools:[
        {n:"案件管理系统",d:"纠纷数据登记"},
        {n:"ChatGPT/Claude",d:"数据分析与报告"},
        {n:"Python",d:"数据自动化脚本"},
        {n:"法务数字化平台",d:"合同/案件/知产一体化"},
      ],
      tips:["纠纷数据是金矿，先登记才能分析", "风险画像要落到整改动作", "周报自动化的前提是数据在线", "数字化分三阶段，别想一步到位", "终极目标是法务前置到业务决策前"],
      quizzes:[
        {'triggerSlide':2, q:"纠纷数据分析的最终目的是？",'opts':["统计纠纷数量", "识别风险画像（类型/条款/业务线）并推动整改预防", "让老板看报告", "追责业务部门"],'ans':1, 'explain':"纠纷分析=识别纠纷集中在哪些合同类型/条款/业务线→输出风险画像→推动模板修订/审批强化/培训。从灭火转向预防。"},
        {'triggerSlide':4, q:"法务数字化三阶段是？",'opts':["买系统→培训→上线", "线上化（数据统一）→自动化（AI事务处理）→智能化（风险预警+决策支持）", "先智能化再线上化", "外包给律所"],'ans':1, 'explain':"线上化让数据在线，自动化让AI处理重复事务，智能化让AI做风险预警和决策支持。循序渐进，数据是地基。"},
      ],
       },

    // === AI 工具使用指南系列（v37） ===
    tool1: { objectives:['掌握Cursor三大交互模式：Tab补全、Chat对话、Composer多文件编辑','学会用代码库上下文与规则文件让AI理解你的项目规范','建立"AI优先"的开发工作流，把重复编码时间降低一半以上'],
      concepts:[{t:'AI优先编辑器与普通IDE的区别',c:'传统方式是"IDE+AI插件"——AI只是外挂，对项目一无所知。Cursor是AI优先（AI-first）的编辑器：代码库整个被索引进上下文，AI"看过"你的全部代码。这带来质变：它生成的代码会用你项目里已有的工具函数、遵循你的目录结构、引用你已有的类型定义，而不是"凭空想象"一个通用版本。选择Cursor的本质，是把AI从"问答工具"升级为"了解项目背景的结对程序员"。'},{t:'代码库上下文：Cursor效率的关键',c:'Cursor提供三种给AI喂上下文的方式：@文件/@目录（精确引用）、@Codebase（全库语义检索）、Chat自动关联当前打开的文件。上下文给得越准，生成质量越高。经验法则：小任务让AI自动关联即可；跨模块任务手动@相关文件；"找不到某功能在哪实现"的任务用@Codebase。很多抱怨"AI生成不准"的用户，问题都出在没给对上下文，而不是模型不行。'},{t:'Composer：从单文件到多文件',c:'普通Chat只改一个文件，Composer（Agent模式）可以一次跨多个文件工作：新建模块、同步修改调用方、更新相关测试。这是"从补全到架构"的跃迁——你可以用一句"把配置硬编码抽成独立模块并更新所有引用"完成过去半小时的手工重构。使用原则：任务边界要清晰、涉及文件要@明确、生成后逐文件review再接受。'}],
      steps:[{t:'第一步：安装与基础配置',d:'从cursor.com下载安装（支持导入VS Code的插件、主题和快捷键）。登录后选择模型。先做两件事：1)打开设置确认Tab补全已启用；2)在设置里关联常用项目目录，让代码库索引生效。前几次使用建议先用小项目练手，熟悉节奏后再用于正式工程。'},{t:'第二步：用Chat做对话式开发',d:'打开Chat（Ctrl+L），用自然语言描述需求："给这个模块加一个重试装饰器，最多3次，指数退避"。先让AI给方案再让它写代码；对生成的代码用"解释这段逻辑"验证理解；不满意时用"参考@utils/retry.ts的写法重写"定向修正。记住：Chat是讨论区，不是许愿池——一次只提一个明确任务。'},{t:'第三步：用Composer做多文件任务',d:'面对跨文件任务时切换到Composer（Ctrl+I）：@相关的2-3个文件，描述变更目标和边界（"只改数据层，不动接口签名"）。生成后Cursor会展示每个文件的diff，逐个review、可编辑再接受。养成习惯：大重构拆成多轮Composer，每轮一个关注点，出问题容易回滚。'},{t:'第四步：沉淀规则文件',d:'在项目根目录创建 .cursorrules 文件（或新版rules目录），写清：技术栈与版本、目录结构约定、命名规范、禁止事项（如"不要引入新依赖"）。规则文件对每次生成自动生效，相当于给AI一份"团队新人手册"。规则随项目演进持续维护，这是团队级提效的关键。'}],
      cases:[{s:'场景：团队新人接手一个10万行的遗留项目，不知道从哪里下手',sol:'用Cursor的@Codebase提问："用户登录鉴权流程涉及哪些文件？入口在哪？"AI检索出完整调用链并给出解释。新人再用Chat逐个模块请AI"解释这段代码的职责和潜在坑"，一天内建立了对项目的整体认知——过去这个熟悉过程通常需要一到两周。'},{s:'场景：要把项目里的硬编码文案全部抽成多语言资源文件',sol:'用Composer下达任务："扫描所有组件中的中文字符串，抽取到src/locales/zh.ts，用key引用替换，保持功能不变"。Composer分批完成40多个文件的替换，人工只需review其中5个有动态拼接的边界情况。手工完成同样的工作估计需要2天。'}],
      tools:[{n:'Cursor（本体）',d:'AI优先编辑器：Tab补全/Chat/Composer三模式'},{n:'.cursorrules',d:'项目规则文件，团队规范自动生效'},{n:'Cursor Tab',d:'行级/块级预测补全，写代码的主要提速来源'},{n:'@Codebase检索',d:'全库语义搜索，快速定位陌生代码'}],
      tips:['先给上下文再提要求：@文件/@目录比长篇文字描述更有效','Chat一次一个任务，Composer一次一个边界清晰的重构','生成代码必须review：重点看边界条件、错误处理和安全隐患','把团队规范写进.cursorrules，新人第一天就按规范生成代码','不要让AI直接改生产分支，diff确认后再合并','每月回顾一次自己的高频任务，把它们固化成提示词模板或规则'],
      quizzes:[
        {triggerSlide:2, q:'Cursor等AI优先编辑器相对"IDE+AI插件"的核心优势是？',opts:['界面更漂亮', '整个代码库被索引进上下文，AI了解项目背景后生成贴合项目的代码', '完全不需要人工审查', '价格更便宜'],ans:1, explain:'AI优先编辑器把代码库索引进上下文：生成的代码会用项目已有的工具函数、遵循目录结构、引用已有类型定义。AI从"通用问答工具"升级为"了解项目背景的结对程序员"。'},
        {triggerSlide:4, q:'用Composer完成多文件重构后，正确的做法是？',opts:['直接全部接受，AI很可靠', '逐文件review每个diff，确认无误再接受', '只看第一个文件', '先部署到生产环境测试'],ans:1, explain:'Composer会展示每个文件的diff，应逐个review、必要时修改后再接受。尤其关注接口签名变化、调用方遗漏和测试是否同步更新。大重构拆成多轮，出问题容易回滚。'}
      ],
       },
    tool2: { objectives:['掌握Claude长文档分析与结构化输出的核心方法','学会用Artifacts把对话产出变成可用的交付物','建立岗位专属的提示词模板库，让高频文书工作提效一半'],
      concepts:[{t:'长上下文：把"喂文档"变成生产力',c:'Claude的长上下文窗口可以一次处理数十页文档——这是多数人没用好的能力。正确姿势不是"帮我看看这个文档"，而是结构化任务："这是产品方案，请输出：1)一句话摘要 2)按章节的要点大纲 3)逻辑矛盾或缺失项 4)对目标读者的3条改进建议"。结构化的指令让AI输出直接可用，而不是让人再加工一遍。适用场景：标书分析、制度解读、竞品资料、会议记录、行业报告。'},{t:'Artifacts：从对话到交付物',c:'普通AI对话的产出是"聊天记录里的一段文字"，复制出来还要排版。Artifacts把产出变成独立的工作面板：代码可以直接预览运行、HTML页面可以交互演示、长文档可以独立编辑和迭代。工作方式从"聊天"变成"共同编辑一份文档"。对职场用户的价值：给老板演示一个交互原型，不需要写一行代码，让Claude生成一个可点击的HTML页面即可。'},{t:'提示词模板：把偶然变必然',c:'同样让AI写周报，有人得到模板化套话，有人得到结构清晰的干货——差别在提示词。结构化提示词五要素：角色（你是一位向CTO汇报的项目经理）、任务（写本周项目周报）、背景（本周完成了X、延期了Y）、格式（分进展/风险/下周计划三段）、约束（每段不超过3条、用数据说话）。把这五要素固化成岗位模板，每次只替换背景信息——这就是从"会用AI"到"用好AI"的分水岭。'}],
      steps:[{t:'第一步：账号准备与基础设置',d:'注册并登录Claude（claude.ai）。了解版本差异：免费版适合日常问答，Pro版解锁更强的模型与Artifacts高频使用。职场用户建议先用免费版跑通工作流，确认价值后再升级。'},{t:'第二步：长文档结构化分析',d:'把目标文档（PDF/Word文本）粘贴或上传到对话框，用结构化指令驱动："请分析这份文档，输出：1)核心结论（100字内）2)分章节要点 3)数据与论据的薄弱点 4)3条可执行的改进建议"。对比"帮我总结一下"的效果差异，体会指令结构的价值。'},{t:'第三步：用Artifacts产出交付物',d:'尝试让Claude创建一个Artifact："把刚才的分析做成一页HTML对比表"或"生成一个带筛选功能的周报模板页面"。在右侧面板直接查看、继续对话迭代（"把风险列标红""加一个汇总行"）。满意后导出或分享链接。'},{t:'第四步：沉淀岗位提示词模板库',d:'盘点你岗位上最高频的5项文书工作（周报/邮件/方案/纪要/通知），为每项写一个五要素模板（角色+任务+背景+格式+约束），存到笔记工具里。每次使用只更新"背景"段。一个月后你会拥有一个越用越顺手的个人AI资产库。'}],
      cases:[{s:'场景：产品经理要在2小时内消化一份60页的竞品白皮书并给管理层提结论',sol:'上传白皮书后用结构化指令让Claude输出：核心战略摘要、分章节要点、对标我方产品的差异点、3条应对建议。20分钟拿到初稿，人工用行业判断修正两处后成稿。过去同样的工作需要一个下午，且容易遗漏细节。'},{s:'场景：HR要为一次跨部门协调会写会议通知与议程',sol:'用提示词模板（角色：资深HRBP；任务：写会议通知+议程；背景：议题与参会方；格式：邮件正文+附件议程；约束：正文200字内、议程含时间分配），一次生成可用版本。之后每次只替换背景信息，2分钟完成同类工作。'}],
      tools:[{n:'Claude（claude.ai）',d:'对话式AI助手，长文档分析与结构化输出'},{n:'Artifacts',d:'交互式产出面板：代码预览/HTML演示/文档编辑'},{n:'Projects',d:'项目空间：上传资料库，对话自动关联背景'},{n:'个人提示词库',d:'Notion/备忘录存放岗位模板，随用随取'}],
      tips:['给AI的指令要结构化：摘要+大纲+问题+建议，比"帮我看看"有效十倍','长文档分析先跑通工作流，再考虑是否需要付费版','Artifacts适合做原型演示：不写代码也能给老板看交互效果','五要素提示词模板（角色/任务/背景/格式/约束）是文书提效的核心','敏感信息脱敏后再上传：删去客户名、金额、个人数据','让AI批判你的文档（找矛盾/缺数据）往往比让它夸你更有价值'],
      quizzes:[
        {triggerSlide:2, q:'让Claude分析长文档时，最有效的指令方式是？',opts:['"帮我看看这个文档"', '结构化任务：摘要+分章要点+薄弱点+改进建议', '一次问一百个问题', '只发文档不给任何指令'],ans:1, explain:'结构化指令（1.一句话摘要 2.分章节要点 3.逻辑矛盾或缺失项 4.改进建议）让AI输出直接可用。模糊的"帮我看看"只会得到泛泛而谈的总结，人还要再加工一遍。'},
        {triggerSlide:4, q:'结构化提示词的五个核心要素是？',opts:['表情符号、语气词、长度、emoji、感叹号', '角色+任务+背景+格式+约束', '只要把话说长', '角色+金额+日期+颜色+字体'],ans:1, explain:'五要素：角色（你是谁）、任务（要做什么）、背景（相关上下文）、格式（输出长什么样）、约束（不能超什么边界）。把这五要素固化成岗位模板，每次只替换背景——高频文书工作即可批量提效。'}
      ],
       },
    tool3: { objectives:['掌握Notion AI的三大高频场景：纪要整理、要点提炼、知识库生成','学会"大纲先行"的AI写作法，避免一次性生成的平庸产出','搭建团队知识库模板，让信息沉淀从个人习惯变成组织资产'],
      concepts:[{t:'知识库+AI：从"存起来"到"问出来"',c:'多数团队的知识管理死于检索：文档存了很多，但没人翻。Notion AI改变了使用方式——你不需要记住文档在哪，直接问："我们的报销流程是怎么规定的？"AI从知识库中检索并汇总答案。这让知识库的价值从"存档"变成"提问入口"。落地要点：知识库结构要清晰（分类+标题规范），AI检索才准；重要结论要写进页面而不是留在聊天记录里。'},{t:'大纲先行：AI写作的正确姿势',c:'让AI"直接写一篇周报"会得到四平八稳的套话。正确姿势是两步走：第一步让AI只生成大纲（"为项目复盘文档列一个大纲，含背景/进展/问题/下一步"）；人工调整大纲结构后，第二步让AI按定稿大纲逐节扩写。大纲是"结构决策"——必须人来把控；扩写是"体力活"——交给AI。先骨架后血肉，产出质量立刻上一个台阶。'},{t:'会议纪要自动化：会后10分钟出稿',c:'会议纪要是AI性价比最高的场景之一。三个关键动作：1)会上用录音转文字（或让成员速记要点）；2)会后将原始记录贴进Notion，用AI按"决议/行动项/负责人/截止时间/待确认"五栏结构化；3)人工核对行动项与负责人——AI偶尔会把"建议"误判为"决议"。10分钟完成过去40分钟的工作，而且格式统一、便于追踪。'}],
      steps:[{t:'第一步：环境准备',d:'注册Notion并创建工作空间。AI功能在付费计划中，团队建议先用1-2个账号试点跑通场景（纪要/周报/知识库），算清节省的时间后再决定团队采购。创建一个"AI工作台"页面，集中放置高频模板。'},{t:'第二步：AI整理会议纪要',d:'会后将原始记录（转写文本或速记）粘贴到页面，选中后点"Ask AI"，输入指令："将以上会议记录整理为结构化纪要，分五栏：决议、行动项（含负责人和截止时间）、分歧点、待确认问题、下次会议议程"。核对行动项后@相关成员，纪要自动触达责任人。'},{t:'第三步：要点提炼与续写',d:'对长文档使用"总结要点、提取行动项"；对半成品文档使用"续写这一段，保持前文语气"；对外发文档先让AI"以挑刺者视角找出逻辑漏洞"。把这三招组合成"提炼-续写-挑刺"流程，覆盖80%的文书场景。'},{t:'第四步：搭建团队知识库',d:'用数据库建立知识库骨架：分类（流程/规范/FAQ/案例）、标题规范（动词+对象，如"申请报销的操作流程"）、状态字段。把存量文档分批入库，让AI为每篇生成摘要填入摘要字段。日常使用入口：先问AI，答案附来源链接，新人也能自主获得答案。'}],
      cases:[{s:'场景：运营团队每周例会后的纪要整理占用了专员大量时间，且格式因人而异',sol:'上线"转写+AI结构化"流程后，会后10分钟出稿：决议、行动项、负责人、截止时间五栏齐全，格式统一。追踪效率提升的关键改变是行动项有了明确责任人与截止时间，例会决议的落地率从不到一半提升到九成以上。'},{s:'场景：公司制度散落在几十个Word文档里，员工遇到问题只会问HR',sol:'将制度文档批量迁入Notion知识库，AI生成每篇摘要并建立分类索引。之后员工直接在知识库提问："试用期考核标准是什么？"AI给出答案并附原文链接。HR同类咨询量下降六成，知识库成为真正的"第一入口"。'}],
      tools:[{n:'Notion + Notion AI',d:'知识库载体与AI整理/写作能力'},{n:'会议转写工具',d:'录音转文字，作为AI纪要的原料'},{n:'Notion数据库',d:'知识库骨架：分类/状态/摘要字段'},{n:'AI工作台页面',d:'集中存放高频模板，随用随取'}],
      tips:['让AI写长文前先让它出大纲：结构决策留给人，扩写交给AI','纪要的"行动项"必须人工核对负责人与截止时间','知识库标题用"动词+对象"命名，AI检索命中率更高','重要结论写进知识库页面，别留在聊天记录里蒸发','文档先让AI"挑刺"再外发：找逻辑漏洞比找错别字更有价值','团队试点1-2个账号跑通场景，用节省的时间说服预算'],
      quizzes:[
        {triggerSlide:2, q:'用AI写一篇高质量工作文档的正确流程是？',opts:['一句话让AI直接写完整篇', '先让AI出大纲→人工调整结构→再按大纲逐节扩写', '先写完全文再让AI压缩', '把任务拆给多个AI各写一段'],ans:1, explain:'大纲是"结构决策"必须人来把控，扩写是"体力活"交给AI。先骨架后血肉：一次性直接生成只会得到四平八稳的套话，两步走才能得到结构合理又有干货的产出。'},
        {triggerSlide:4, q:'AI整理会议纪要后，最需要人工核对的部分是？',opts:['文档格式和字体', '行动项与负责人——AI可能把"建议"误判为"决议"', '纪要的标题', '会议时间'],ans:1, explain:'AI偶尔会把讨论中的"建议"误判成"决议"、把参与讨论者误判为负责人。行动项直接驱动执行，必须人工核对后再@责任人发布。'}
      ],
       },
    tool4: { objectives:['掌握Midjourney提示词四要素结构，告别"抽卡式"生成','学会用风格参考和种子控制系列图的一致性','建立岗位提示词素材库，让视觉素材产出从外包变成自助'],
      concepts:[{t:'提示词四要素：主体+场景+风格+参数',c:'新手提示词只有主体（"一个女孩"），所以生成结果像抽奖。专业提示词是四要素组合：主体（穿卫衣的女孩，插兜，侧面）+场景（黄昏的城市天台，暖色逆光）+风格（日系胶片摄影，35mm，浅景深）+参数（--ar 3:4 --stylize 250）。每个要素都在收窄结果空间。经验法则：先从模仿成熟风格开始（把喜欢的图的提示词抄下来改），积累"要素词汇表"后再自由组合。'},{t:'风格一致性：系列图的量产方法',c:'营销场景经常需要"同一风格的6张图"（同一IP不同场景/系列产品图）。Midjourney的一致性工具：1)风格参考——把参考图喂给AI，后续生成自动继承画风；2)种子——固定随机种子后，微调提示词可以得到构图接近的变体；3)局部重绘——保住满意的部分只改局部。三者组合，把"碰运气"变成"可控制的生产流程"。'},{t:'迭代工作流：生成-评估-精修',c:'专业用户不是一次生成完美的，而是快速迭代出来的。标准循环：1)用简短提示词出4张探路，看方向对不对；2)方向对了用变体按钮深挖，偏了就改关键词重出；3)选出最佳的一张后精修——放大、局部重绘、加参数微调。每轮迭代只解决一个问题（构图/配色/细节），多轮收敛到满意结果。试图一次到位的提示词，往往又长又僵硬。'}],
      steps:[{t:'第一步：注册与出图',d:'登录Discord，加入Midjourney服务器（或在官网用网页版）。在绘图频道输入 /imagine 命令加提示词（建议先用中文想清楚，翻译成英文关键词——英文出图质量目前更好）。生成4张图：U键放大某张，V键生成它的变体。免费额度足够完成本课全部练习。'},{t:'第二步：写四要素提示词',d:'按"主体+场景+风格+参数"结构改写你的提示词。示例对比：弱——"产品海报"；强——"玻璃瓶精华液特写，实验室白色大理石台面，柔和顶光，极简商业摄影风格，--ar 3:4"。用你岗位的一个真实需求（海报/头图/插图）写3条不同风格的提示词，各生成一轮，对比四要素的收窄效果。'},{t:'第三步：控制风格一致性',d:'选定一张满意的图，用风格参考功能让后续6张图继承它的画风；再用种子参数固定构图基础，只改场景词，得到"同风格不同场景"的系列图。检验标准：把6张图放在一起，看起来像同一套物料。'},{t:'第四步：建立提示词素材库',d:'用表格工具建一个素材库：列包含"用途场景、提示词全文、风格关键词、参数、效果评分、配图"。每次产出好图就沉淀一行，失效风格标注淘汰。一个月后你会拥有岗位专属的"视觉配方手册"——新需求来时改两三个词就能出图，不再从零开始。'}],
      cases:[{s:'场景：市场部要为一期活动做6张不同场景的主视觉，外包报价8000元、周期一周',sol:'先用四要素提示词跑出满意的主视觉方向，再用风格参考+种子生成同风格的另外5张场景图，最后人工微调文字排版。两天内完成全套物料，成本只有订阅费。视觉一致性问题通过风格参考解决——这是纯外包模式最贵、AI自助模式最省的部分。'},{s:'场景：运营要做小红书封面图，每次风格都不同，账号视觉调性混乱',sol:'从历史数据里找出互动率最高的3张封面，分析其风格关键词（明亮/特写/大字标题），固化成提示词模板。之后所有封面用模板微调生成，账号视觉调性统一，粉丝认知度明显提升。'}],
      tools:[{n:'Midjourney',d:'AI图像生成，风格质感与美学表现突出'},{n:'Discord',d:'Midjourney的命令入口（或使用网页版）'},{n:'风格参考/种子',d:'控制系列图一致性的两大参数'},{n:'提示词素材库',d:'表格工具沉淀"视觉配方"，越用越准'}],
      tips:['提示词用英文写效果更好：先中文构思再翻译成关键词','四要素齐备再生成：主体+场景+风格+参数，缺一不可','迭代比完美重要：每轮只解决一个问题，多轮收敛','系列图用风格参考+种子控制一致性，别靠运气','好提示词要沉淀进素材库，失效的及时标注淘汰','商用图注意版权规则与人物肖像风险，敏感场景人工把关'],
      quizzes:[
        {triggerSlide:2, q:'专业Midjourney提示词的四要素结构是？',opts:['字数+语法+标点+大小写', '主体+场景+风格+参数', '只用形容词堆砌', '一句完整的中文长句'],ans:1, explain:'四要素：主体（谁/什么）、场景（哪里/什么光线）、风格（什么流派/镜头/质感）、参数（比例/风格化强度）。每个要素都在收窄生成结果的随机空间——这就是"抽卡"和"可控生产"的区别。'},
        {triggerSlide:4, q:'需要生成"同一风格、不同场景"的系列图时，应该用？',opts:['每次都重写完全不同的提示词', '风格参考固定画风+微调场景词（必要时配合种子）', '把所有场景写进一条提示词', '生成一张图反复使用'],ans:1, explain:'风格参考让AI继承参考图的画风，配合固定种子可保持构图基础稳定，只改场景词即可产出"同一套物料"感觉的系列图。这是把"碰运气"变成"可控制生产流程"的关键方法。'}
      ],
       },
    tool5: { objectives:['掌握Copilot两种核心模式：Tab补全与Chat对话的适用场景','学会用上下文引用让Copilot理解你的代码库','建立团队级Copilot使用规范：效率与安全合规并重'],
      concepts:[{t:'两种模式：补全与对话各司其职',c:'Tab补全是"心有灵犀"模式——你写注释或开头，它预测接下来的整块代码，适合模式化代码（样板/测试/CRUD/配置）。Copilot Chat是"顾问"模式——适合理解、解释、重构、排查等需要推理的任务。效率公式：写模式化代码时Tab不停手；遇到"看不懂/要改动"的代码切Chat。两个模式混着用的开发者，比只用一种的效率高一截。'},{t:'上下文引用：让建议从"通用"变"贴身"',c:'Copilot默认只看当前文件和相邻标签页，所以它的建议有时"不像你的项目"。解决方法：在Chat里用上下文引用——引用文件、引用选区、引用工作区，把相关代码显式喂给它。引用越准建议越准：让它"参考@OrderService的写法给PaymentService加日志"，比"给这个类加日志"的质量高一个档次。这与所有AI工具的通用规律一致：上下文质量决定输出质量。'},{t:'合规红线：企业使用Copilot的三条规矩',c:'Copilot由公开代码训练，生成代码可能与开源代码相似。企业使用三条规矩：1)机密代码不上传到聊天区讨论（用选区最小化暴露）；2)对生成代码保持审查习惯，尤其许可证敏感场景；3)团队明确"AI辅助"的署名与责任规则——代码作者对提交的代码负全责，AI是工具不是责任人。把规矩写进团队规范，效率工具才不会变成合规风险。'}],
      steps:[{t:'第一步：安装与启用',d:'在VS Code扩展市场安装GitHub Copilot（含Copilot Chat），用GitHub账号登录订阅（企业可用组织统一开通）。首次使用先确认状态栏图标亮起。JetBrains用户在插件市场安装对应插件。建议同步开启"补全建议"和"内联Chat"（选中代码Ctrl+I就地对话）。'},{t:'第二步：用好Tab补全',d:'练习三件事：1)写完注释后停顿一秒看预测；2)写函数签名后让Tab补全函数体；3)连续Tab接受多行建议。感受它的边界：样板代码又快又准，业务逻辑需要你来把控。培养新习惯：想清楚再写注释——注释就是给Copilot的提示词。'},{t:'第三步：用好Chat与上下文引用',d:'选一段你不熟的代码，用Chat问"解释这段代码的逻辑和边界情况"；再选中一个函数，用内联Chat让它"按项目现有风格重构这个函数"。对比带上下文引用（引用相关文件）与不带引用的回答质量差异——你会立刻理解为什么上下文是AI编程的分水岭。'},{t:'第四步：建立团队使用规范',d:'把三条合规规矩（最小化暴露、保持审查、责任归属）写进团队AI使用规范，附上推荐工作流：注释先行→Tab生成→Chat解释与重构→人工review→提交。统计一个月的效率数据（如PR平均耗时变化），用数据验证工具价值并持续优化规范。'}],
      cases:[{s:'场景：开发者接手维护一个没有文档的老服务，改一个字段要摸半天调用链',sol:'用Copilot Chat配上下文引用："这个字段的变更会影响哪些地方？@相关文件"。AI梳理出调用链并列出每处的处理逻辑，再让它"为这个服务生成一页README"。半天完成过去两天的摸底工作，且产出了文档——老服务的维护成本从此下降。'},{s:'场景：团队引入Copilot一个月，有人担心"生成代码有安全隐患"',sol:'团队落地使用规范：机密模块不贴聊天区、生成代码必过人工review、AI辅助的代码同样走安全扫描。一个月后统计：PR平均耗时下降30%，安全事件为零。结论：工具本身可控，风险取决于使用规范——管好流程就能兼得效率与合规。'}],
      tools:[{n:'GitHub Copilot',d:'代码补全+Chat，VS Code/JetBrains原生集成'},{n:'Copilot Chat',d:'对话式解释/重构/排错顾问'},{n:'上下文引用',d:'文件/选区/工作区引用，建议质量的关键'},{n:'团队AI使用规范',d:'最小化暴露+保持审查+责任归属三条红线'}],
      tips:['注释先行：注释就是给Copilot的提示词，写好注释再按Tab','样板代码交给Tab，理解与重构交给Chat，两种模式别用反','Chat里主动引用相关文件，建议质量立刻上一个档次','机密代码不进聊天区：用选区最小化暴露','生成代码必过人工review，AI是工具，作者对代码负全责','每月统计PR耗时变化，用数据说服团队持续投入'],
      quizzes:[
        {triggerSlide:2, q:'Copilot的Tab补全和Chat模式，各自的适用场景是？',opts:['Tab用于重构，Chat用于写注释', 'Tab补全适合模式化代码（样板/测试/CRUD），Chat适合解释/重构/排查等推理任务', '只能用Chat，Tab已淘汰', '两种模式完全一样，随便用'],ans:1, explain:'Tab是"心有灵犀"模式，写样板/测试/CRUD代码时效率极高；Chat是"顾问"模式，适合理解、解释、重构、排查。写模式化代码时Tab不停手，遇到"看不懂/要改动"的代码切Chat——混用两种模式效率最高。'},
        {triggerSlide:4, q:'让Copilot Chat生成"贴合项目风格"代码的关键做法是？',opts:['提示词写得越长越好', '用上下文引用显式喂给相关文件/选区，让它参考项目已有写法', '把问题重复问三遍', '关掉补全功能只用Chat'],ans:1, explain:'Copilot默认只看当前文件，建议容易"不像你的项目"。用上下文引用（文件/选区/工作区）把相关代码显式喂给它——上下文质量决定输出质量，这是所有AI编程工具的通用规律。'}
      ],
       }
  };

  // Industry-specific override check
  const indKey = (S.industry && S.role && ROLES[S.role]) ? S.industry + '_' + courseId : null;
  const override = indKey ? IND_OVERRIDES[indKey] : null;

  // Merge industry overrides with generic content
  if (override && CONTENTS[courseId]) {
    const generic = CONTENTS[courseId];
    return {
      objectives: generic.objectives,
      concepts: generic.concepts,
      steps: generic.steps,
      cases: override.cases || generic.cases,
      tools: override.tools || generic.tools,
      tips: override.tips || generic.tips,
      // P2.1: Preserve in-course quizzes from generic content
      quizzes: generic.quizzes || override.quizzes,
      // P1.1: Preserve summary
      summary: generic.summary
    };
  }
  return CONTENTS[courseId] || null;
}

// ── P2.3 Adaptive Content Engine ──
// Maps each course to its primary 8-dimension skill for adaptation
const COURSE_SKILL_MAP = {
  dev1:'dev', dev2:'dev', dev3:'dev', dev4:'prompt', dev5:'dev', dev6:'security',
  pm1:'prompt', pm2:'data', pm3:'data', pm4:'content', pm5:'strategy',
  ops1:'content', ops2:'data', ops3:'workflow', ops4:'data', ops5:'workflow',
  sales1:'data', sales2:'prompt', sales3:'data', sales4:'data', sales5:'workflow',
  hr1:'tools', hr2:'content', hr3:'data', hr4:'strategy', hr5:'strategy',
  // v39: 新岗位课程（财务/采购/法务）
  fin1:'data', fin2:'tools', fin3:'data', fin4:'security', fin5:'workflow',
  po1:'data', po2:'data', po3:'content', po4:'security', po5:'workflow',
  legal1:'content', legal2:'prompt', legal3:'security', legal4:'data', legal5:'strategy',
  // v228: 补齐营销/财务岗位（原 32 key 漏掉 mkt/fc，自适应难度恒为 general）
  mkt1:'content', mkt2:'data', mkt3:'data', mkt4:'content', mkt5:'prompt', mkt6:'workflow',
  fc1:'data', fc2:'tools', fc3:'data', fc4:'data', fc5:'security', fc6:'strategy',
  // v37: AI工具指南系列
  tool1:'tools', tool2:'prompt', tool3:'workflow', tool4:'content', tool5:'dev'
};

function getAdaptationLevel(courseId) {
  if (!S.quizScores) return {level:'intermediate', score:60, skill:'general'};
  // v228：深版课（*_m0~m7）原先 split('_').pop() 得到无意义的 'm0'，自适应恒为 general。
  // 改为优先按 COURSES 中该模块的 dims 首维取；行业浅课保留 baseId 回退。
  let skill = COURSE_SKILL_MAP[courseId] || 'general';
  if (!COURSE_SKILL_MAP[courseId]) {
    let _hit = null;
    for (const _g in COURSES) {
      _hit = (COURSES[_g] || []).find(function(cc){ return cc.id === courseId; });
      if (_hit) break;
    }
    const _dks = _hit && courseDimKeys(_hit);
    if (_dks && _dks.length) skill = _dks[0];
    else {
      const baseId = courseId.includes('_') ? courseId.split('_').pop() : courseId;
      skill = COURSE_SKILL_MAP[baseId] || 'general';
    }
  }
  const score = S.quizScores[skill] || S._quizResult?.overall || 60;
  let level = 'intermediate';
  if (score < 45) level = 'beginner';
  else if (score >= 75) level = 'advanced';
  return {level, score: Math.round(score), skill};
}

function adaptContent(content, courseId) {
  if (!content) return null;
  const al = getAdaptationLevel(courseId);
  if (al.level === 'intermediate') { content._adaptLevel = al; return content; }
  const adapted = JSON.parse(JSON.stringify(content)); // deep clone
  adapted._adaptLevel = al;

  if (al.level === 'beginner') {
    // Expand concepts: add "前置知识" note to first concept
    if (adapted.concepts && adapted.concepts.length > 0) {
      const pre = '本维度是你的学习重点，建议放慢节奏，重点理解每个概念后再进入实操。';
      adapted.concepts[0].t = '【重点学习】' + adapted.concepts[0].t;
      adapted._beginnerHint = pre;
    }
    // Keep all steps (default is already detailed)
    adapted._adaptMode = 'beginner';
  } else if (al.level === 'advanced') {
    // Condense concepts: keep only ~half, add 进阶洞察
    if (adapted.concepts && adapted.concepts.length >= 2) {
      const kept = adapted.concepts.slice(Math.ceil(adapted.concepts.length/2));
      kept.unshift({t:'进阶洞察',c:'你的基础已扎实。以下内容聚焦高级应用场景和战略思维，可直接跳到感兴趣的章节。'});
      adapted.concepts = kept;
    }
    // Merge steps into summary
    if (adapted.steps && adapted.steps.length > 2) {
      const summary = adapted.steps.map((s,i) => (i+1)+'. '+s.t).join(' | ');
      adapted.steps = [{t:'快速回顾（点击展开全部）',d:summary + '。你已掌握基础，可直接进行关卡挑战。'}];
    }
    // Keep only multi-faceted cases
    if (adapted.cases && adapted.cases.length > 1) {
      adapted.cases = adapted.cases.slice(-1); // keep last (usually most complex)
    }
    adapted._adaptMode = 'advanced';
  }
  return adapted;
}

// Wrapper: get course content with adaptation
function getAdaptedContent(courseId) {
  const raw = getCourseContent(courseId);
  return adaptContent(raw, courseId);
}

// ── Industry-specific course content overrides (P1) ──
const IND_OVERRIDES = {
  mfg_dev1: {cases:[{s:'场景：智能制造设备数据采集模块需要重构',sol:'将设备通信协议文档和代码提供给AI，明确兼容接口和性能指标。AI分三步协助：1)分析架构问题 2)生成重构方案 3)生成新代码。重点关注产线效率和设备稳定性。'},{s:'场景：新项目需对接MES系统',sol:'用AI分析MES系统规范→生成数据模型→生成核心逻辑→生成测试。关注产线效率/设备稳定性。'}],tools:[{n:'Siemens MindSphere',d:'工业IoT数据平台'},{n:'PTC ThingWorx',d:'物联网和数字孪生平台'},{n:'Grafana+AI',d:'产线数据可视化监控'},{n:'GitHub Copilot',d:'智能制造代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含工业制造协议和约束','工业代码的产线效率/设备稳定性是第一优先级','复杂模块拆为小单元逐个AI生成','将等保2.0要求转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  mfg_dev2: {cases:[{s:'场景：智能制造设备控制代码PR审查',sol:'审查指令："这是智能制造设备控制模块PR，重点审查：1)工业协议安全性 2)异常处理覆盖度 3)产线效率保障 4)等保2.0合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+智能制造规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['工业制造审查关注协议安全而非代码风格','永不替代人工对业务逻辑的判断','建立智能制造安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  mfg_dev3: {cases:[{s:'场景：智能制造控制系统关键模块需补充测试',sol:'将代码和接口文档交AI生成测试矩阵。AI识别正常流程、边界条件、MES系统特有异常。人工补充安全场景后AI逐个生成测试代码。重点关注产线效率/设备稳定性覆盖。'}],tools:[{n:'pytest+Copilot',d:'Python测试+AI生成'},{n:'Jest+AI',d:'JS/TS测试'},{n:'Playwright+AI',d:'E2E测试'},{n:'PTC ThingWorx',d:'物联网和数字孪生平台'}],tips:['工业制造测试关注实时性和异常恢复','先方案后代码','AI分析覆盖率补充硬件测试','等保2.0合规要求转可执行测试','建立行业测试模板库']},
  mfg_dev4: {cases:[{s:'场景：为MES系统开发数据采集模块',sol:'链式推理：第1轮"你是智能制造架构师，分析MES系统采集需求"→第2轮"设计数据模型和接口"→第3轮"生成核心代码，关注产线效率"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['工业角色设定最关键：明确AI是什么领域专家','等保2.0要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立工业制造团队提示词库','定期回顾提示词效果']},
  mfg_dev5: {cases:[{s:'场景：智能制造新系统需完整运维文档',sol:'将架构图/关键代码/监控配置交AI，按"日常运维→故障排查→应急预案"结构生成手册。AI自动提取日志和异常处理生成排查步骤。人工补充工业制造特有安全规范。'}],tools:[{n:'Swagger+AI',d:'API文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['工业制造文档要含协议说明和部署拓扑','先规范注释再生成文档','技术方案包含工业约束和合规说明','区分通用和行业特有运维问题','定期同步代码和文档']},
  mfg_dev6: {cases:[{s:'场景：AI生成了智能制造设备控制接口',sol:'安全审查发现：1)设备指令未校验操作权限（高危）2)工业通信未加密（高危）3)操作日志不完整（中危）。修复：增加权限校验、启用TLS、完善审计日志。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义工业规则'},{n:'Burp Suite',d:'专业安全测试'}],tips:['工业制造安全审查含协议安全和操作安全','永不信任AI代码的安全性','对照等保2.0逐项检查','操作安全是工业独特需求','建立并持续更新行业安全checklist']},
  finance_dev1: {cases:[{s:'场景：金融数字化设备数据采集模块需要重构',sol:'将设备通信协议文档和代码提供给AI，明确兼容接口和性能指标。AI分三步协助：1)分析架构问题 2)生成重构方案 3)生成新代码。重点关注资金安全和交易一致性。'},{s:'场景：新项目需对接交易引擎',sol:'用AI分析交易引擎规范→生成数据模型→生成核心逻辑→生成测试。关注资金安全/交易一致性。'}],tools:[{n:'企业版AI',d:'金融数据安全分析（必选）'},{n:'Claude Enterprise',d:'合规场景AI分析'},{n:'Splunk+AI',d:'金融系统日志审计分析'},{n:'GitHub Copilot',d:'金融数字化代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含金融服务协议和约束','工业代码的资金安全/交易一致性是第一优先级','复杂模块拆为小单元逐个AI生成','将PCI-DSS要求转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  finance_dev2: {cases:[{s:'场景：金融数字化设备控制代码PR审查',sol:'审查指令："这是金融数字化设备控制模块PR，重点审查：1)工业协议安全性 2)异常处理覆盖度 3)资金安全保障 4)PCI-DSS合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+金融数字化规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['金融服务审查关注协议安全而非代码风格','永不替代人工对业务逻辑的判断','建立金融数字化安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  finance_dev3: {cases:[{s:'场景：金融数字化控制系统关键模块需补充测试',sol:'将代码和接口文档交AI生成测试矩阵。AI识别正常流程、边界条件、交易引擎特有异常。人工补充安全场景后AI逐个生成测试代码。重点关注资金安全/交易一致性覆盖。'}],tools:[{n:'pytest+Copilot',d:'Python测试+AI生成'},{n:'Jest+AI',d:'JS/TS测试'},{n:'Playwright+AI',d:'E2E测试'},{n:'Claude Enterprise',d:'合规场景AI分析'}],tips:['金融服务测试关注实时性和异常恢复','先方案后代码','AI分析覆盖率补充硬件测试','PCI-DSS合规要求转可执行测试','建立行业测试模板库']},
  finance_dev4: {cases:[{s:'场景：为交易引擎开发数据采集模块',sol:'链式推理：第1轮"你是金融数字化架构师，分析交易引擎采集需求"→第2轮"设计数据模型和接口"→第3轮"生成核心代码，关注资金安全"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['工业角色设定最关键：明确AI是什么领域专家','PCI-DSS要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立金融服务团队提示词库','定期回顾提示词效果']},
  finance_dev5: {cases:[{s:'场景：金融数字化新系统需完整运维文档',sol:'将架构图/关键代码/监控配置交AI，按"日常运维→故障排查→应急预案"结构生成手册。AI自动提取日志和异常处理生成排查步骤。人工补充金融服务特有安全规范。'}],tools:[{n:'Swagger+AI',d:'API文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['金融服务文档要含协议说明和部署拓扑','先规范注释再生成文档','技术方案包含工业约束和合规说明','区分通用和行业特有运维问题','定期同步代码和文档']},
  finance_dev6: {cases:[{s:'场景：AI生成了金融数字化设备控制接口',sol:'安全审查发现：1)设备指令未校验操作权限（高危）2)工业通信未加密（高危）3)操作日志不完整（中危）。修复：增加权限校验、启用TLS、完善审计日志。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义工业规则'},{n:'Burp Suite',d:'专业安全测试'}],tips:['金融服务安全审查含协议安全和操作安全','永不信任AI代码的安全性','对照PCI-DSS逐项检查','操作安全是工业独特需求','建立并持续更新行业安全checklist']},
  auto_dev1: {cases:[{s:'场景：智能汽车设备数据采集模块需要重构',sol:'将设备通信协议文档和代码提供给AI，明确兼容接口和性能指标。AI分三步协助：1)分析架构问题 2)生成重构方案 3)生成新代码。重点关注功能安全和实时性。'},{s:'场景：新项目需对接自动驾驶',sol:'用AI分析自动驾驶规范→生成数据模型→生成核心逻辑→生成测试。关注功能安全/实时性。'}],tools:[{n:'Vector CANoe',d:'车载网络仿真和测试'},{n:'dSPACE',d:'HIL硬件在环仿真'},{n:'MathWorks Simulink',d:'ADAS算法开发验证'},{n:'GitHub Copilot',d:'智能汽车代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含汽车行业协议和约束','工业代码的功能安全/实时性是第一优先级','复杂模块拆为小单元逐个AI生成','将ISO26262要求转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  auto_dev2: {cases:[{s:'场景：智能汽车设备控制代码PR审查',sol:'审查指令："这是智能汽车设备控制模块PR，重点审查：1)工业协议安全性 2)异常处理覆盖度 3)功能安全保障 4)ISO26262合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+智能汽车规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['汽车行业审查关注协议安全而非代码风格','永不替代人工对业务逻辑的判断','建立智能汽车安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  auto_dev3: {cases:[{s:'场景：智能汽车控制系统关键模块需补充测试',sol:'将代码和接口文档交AI生成测试矩阵。AI识别正常流程、边界条件、自动驾驶特有异常。人工补充安全场景后AI逐个生成测试代码。重点关注功能安全/实时性覆盖。'}],tools:[{n:'pytest+Copilot',d:'Python测试+AI生成'},{n:'Jest+AI',d:'JS/TS测试'},{n:'Playwright+AI',d:'E2E测试'},{n:'dSPACE',d:'HIL硬件在环仿真'}],tips:['汽车行业测试关注实时性和异常恢复','先方案后代码','AI分析覆盖率补充硬件测试','ISO26262合规要求转可执行测试','建立行业测试模板库']},
  auto_dev4: {cases:[{s:'场景：为自动驾驶开发数据采集模块',sol:'链式推理：第1轮"你是智能汽车架构师，分析自动驾驶采集需求"→第2轮"设计数据模型和接口"→第3轮"生成核心代码，关注功能安全"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['工业角色设定最关键：明确AI是什么领域专家','ISO26262要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立汽车行业团队提示词库','定期回顾提示词效果']},
  auto_dev5: {cases:[{s:'场景：智能汽车新系统需完整运维文档',sol:'将架构图/关键代码/监控配置交AI，按"日常运维→故障排查→应急预案"结构生成手册。AI自动提取日志和异常处理生成排查步骤。人工补充汽车行业特有安全规范。'}],tools:[{n:'Swagger+AI',d:'API文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['汽车行业文档要含协议说明和部署拓扑','先规范注释再生成文档','技术方案包含工业约束和合规说明','区分通用和行业特有运维问题','定期同步代码和文档']},
  auto_dev6: {cases:[{s:'场景：AI生成了智能汽车设备控制接口',sol:'安全审查发现：1)设备指令未校验操作权限（高危）2)工业通信未加密（高危）3)操作日志不完整（中危）。修复：增加权限校验、启用TLS、完善审计日志。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义工业规则'},{n:'Burp Suite',d:'专业安全测试'}],tips:['汽车行业安全审查含协议安全和操作安全','永不信任AI代码的安全性','对照ISO26262逐项检查','操作安全是工业独特需求','建立并持续更新行业安全checklist']},
  cpg_dev1: {cases:[{s:'场景：日化快消设备数据采集模块需要重构',sol:'将设备通信协议文档和代码提供给AI，明确兼容接口和性能指标。AI分三步协助：1)分析架构问题 2)生成重构方案 3)生成新代码。重点关注GMV增长和ROI优化。'},{s:'场景：新项目需对接电商平台',sol:'用AI分析电商平台规范→生成数据模型→生成核心逻辑→生成测试。关注GMV增长/ROI优化。'}],tools:[{n:'生意参谋/数据银行',d:'电商数据分析和洞察'},{n:'小红书/抖音分析',d:'社媒趋势追踪'},{n:'巨量引擎',d:'快消品投放归因分析'},{n:'GitHub Copilot',d:'日化快消代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含快消零售协议和约束','工业代码的GMV增长/ROI优化是第一优先级','复杂模块拆为小单元逐个AI生成','将个保法要求转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  cpg_dev2: {cases:[{s:'场景：日化快消设备控制代码PR审查',sol:'审查指令："这是日化快消设备控制模块PR，重点审查：1)工业协议安全性 2)异常处理覆盖度 3)GMV增长保障 4)个保法合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+日化快消规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['快消零售审查关注协议安全而非代码风格','永不替代人工对业务逻辑的判断','建立日化快消安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  cpg_dev3: {cases:[{s:'场景：日化快消控制系统关键模块需补充测试',sol:'将代码和接口文档交AI生成测试矩阵。AI识别正常流程、边界条件、电商平台特有异常。人工补充安全场景后AI逐个生成测试代码。重点关注GMV增长/ROI优化覆盖。'}],tools:[{n:'pytest+Copilot',d:'Python测试+AI生成'},{n:'Jest+AI',d:'JS/TS测试'},{n:'Playwright+AI',d:'E2E测试'},{n:'小红书/抖音分析',d:'社媒趋势追踪'}],tips:['快消零售测试关注实时性和异常恢复','先方案后代码','AI分析覆盖率补充硬件测试','个保法合规要求转可执行测试','建立行业测试模板库']},
  cpg_dev4: {cases:[{s:'场景：为电商平台开发数据采集模块',sol:'链式推理：第1轮"你是日化快消架构师，分析电商平台采集需求"→第2轮"设计数据模型和接口"→第3轮"生成核心代码，关注GMV增长"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['工业角色设定最关键：明确AI是什么领域专家','个保法要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立快消零售团队提示词库','定期回顾提示词效果']},
  cpg_dev5: {cases:[{s:'场景：日化快消新系统需完整运维文档',sol:'将架构图/关键代码/监控配置交AI，按"日常运维→故障排查→应急预案"结构生成手册。AI自动提取日志和异常处理生成排查步骤。人工补充快消零售特有安全规范。'}],tools:[{n:'Swagger+AI',d:'API文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['快消零售文档要含协议说明和部署拓扑','先规范注释再生成文档','技术方案包含工业约束和合规说明','区分通用和行业特有运维问题','定期同步代码和文档']},
  cpg_dev6: {cases:[{s:'场景：AI生成了日化快消设备控制接口',sol:'安全审查发现：1)设备指令未校验操作权限（高危）2)工业通信未加密（高危）3)操作日志不完整（中危）。修复：增加权限校验、启用TLS、完善审计日志。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义工业规则'},{n:'Burp Suite',d:'专业安全测试'}],tips:['快消零售安全审查含协议安全和操作安全','永不信任AI代码的安全性','对照个保法逐项检查','操作安全是工业独特需求','建立并持续更新行业安全checklist']},
  mfg_ops1: {cases:[{s:'场景：智能制造新产品发布需内容矩阵',sol:'将产品资料和市场定位交AI生成内容矩阵：1)技术白皮书（面向技术决策者）2)解决方案（面向业务决策者）3)客户案例（面向使用者）4)社媒图文（面向行业受众）。AI确保技术一致、卖点贯穿、风格适配。'}],tools:[{n:'ChatGPT/Claude',d:'智能制造内容创作'},{n:'Notion AI',d:'内容管理协同'},{n:'Canva+AI',d:'视觉内容设计'},{n:'Siemens MindSphere',d:'工业IoT数据平台'}],tips:['给AI充足工业制造背景知识','不同渠道不同深度AI批量适配','智能制造内容关注技术和业务双重受众','建立行业内容模板库','分析效果数据优化内容策略']},
  mfg_ops2: {cases:[{s:'场景：智能制造业务产线效率下滑',sol:'将3个月数据交AI按渠道/产品/客户多维分析。AI发现非整体下滑而是某渠道转化降30%，因竞品加大投放。建议调整投放策略和内容差异化。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'百度统计/GA',d:'数据分析'},{n:'Siemens MindSphere',d:'工业IoT数据平台'},{n:'飞书多维表格',d:'数据协同'}],tips:['智能制造分析要有行业对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注产线效率/设备稳定性/质量追溯','定期生成行业趋势报告','数据看板结合AI洞察']},
  mfg_ops3: {cases:[{s:'场景：策划智能制造年度主题活动',sol:'将行业趋势/竞品活动/用户画像交AI生成5个创意方向。筛选3个后让AI撰写详细方案。用AI预估效果，结合团队资源做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['智能制造活动紧扣行业痛点趋势','AI批量变体，人工选最优','方案含风险预案和合规检查','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  mfg_ops4: {cases:[{s:'场景：智能制造企业大量未激活注册用户',sol:'将注册/浏览/互动数据交AI分群。AI识别三类：1)竞品调研型（20%）2)潜在需求型（45%）3)注册尝鲜型（35%）。每类设计差异化激活策略。'}],tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['工业制造分群结合行业决策角色','AI持续分析行为自动调群','个性化≠骚扰','建立行业用户生命周期模型','定期review分群效果']},
  mfg_ops5: {cases:[{s:'场景：智能制造企业从询盘到成交流程冗长',sol:'AI分析全流程：询盘→自动回复+方案（自动）→技术交流（协同）→方案深化（AI初稿+人工）→报价（AI生成+确认）→跟进（自动提醒）。响应时间从3天缩至4小时。'}],tools:[{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'AI驱动决策'},{n:'飞书机器人',d:'流程通知'},{n:'MA工具',d:'营销自动化'}],tips:['先梳理工业制造全流程痛点再自动化','清晰的人机边界和干预机制','从小流程验证逐步扩展','智能制造自动化关注合规和体验','定期AI分析效果持续优化']},
  finance_ops1: {cases:[{s:'场景：金融数字化新产品发布需内容矩阵',sol:'将产品资料和市场定位交AI生成内容矩阵：1)技术白皮书（面向技术决策者）2)解决方案（面向业务决策者）3)客户案例（面向使用者）4)社媒图文（面向行业受众）。AI确保技术一致、卖点贯穿、风格适配。'}],tools:[{n:'ChatGPT/Claude',d:'金融数字化内容创作'},{n:'Notion AI',d:'内容管理协同'},{n:'Canva+AI',d:'视觉内容设计'},{n:'企业版AI',d:'金融数据安全分析（必选）'}],tips:['给AI充足金融服务背景知识','不同渠道不同深度AI批量适配','金融数字化内容关注技术和业务双重受众','建立行业内容模板库','分析效果数据优化内容策略']},
  finance_ops2: {cases:[{s:'场景：金融数字化业务资金安全下滑',sol:'将3个月数据交AI按渠道/产品/客户多维分析。AI发现非整体下滑而是某渠道转化降30%，因竞品加大投放。建议调整投放策略和内容差异化。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'百度统计/GA',d:'数据分析'},{n:'企业版AI',d:'金融数据安全分析（必选）'},{n:'飞书多维表格',d:'数据协同'}],tips:['金融数字化分析要有行业对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注资金安全/交易一致性/监管合规','定期生成行业趋势报告','数据看板结合AI洞察']},
  finance_ops3: {cases:[{s:'场景：策划金融数字化年度主题活动',sol:'将行业趋势/竞品活动/用户画像交AI生成5个创意方向。筛选3个后让AI撰写详细方案。用AI预估效果，结合团队资源做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['金融数字化活动紧扣行业痛点趋势','AI批量变体，人工选最优','方案含风险预案和合规检查','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  finance_ops4: {cases:[{s:'场景：金融数字化企业大量未激活注册用户',sol:'将注册/浏览/互动数据交AI分群。AI识别三类：1)竞品调研型（20%）2)潜在需求型（45%）3)注册尝鲜型（35%）。每类设计差异化激活策略。'}],tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['金融服务分群结合行业决策角色','AI持续分析行为自动调群','个性化≠骚扰','建立行业用户生命周期模型','定期review分群效果']},
  finance_ops5: {cases:[{s:'场景：金融数字化企业从询盘到成交流程冗长',sol:'AI分析全流程：询盘→自动回复+方案（自动）→技术交流（协同）→方案深化（AI初稿+人工）→报价（AI生成+确认）→跟进（自动提醒）。响应时间从3天缩至4小时。'}],tools:[{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'AI驱动决策'},{n:'飞书机器人',d:'流程通知'},{n:'MA工具',d:'营销自动化'}],tips:['先梳理金融服务全流程痛点再自动化','清晰的人机边界和干预机制','从小流程验证逐步扩展','金融数字化自动化关注合规和体验','定期AI分析效果持续优化']},
  auto_ops1: {cases:[{s:'场景：智能汽车新产品发布需内容矩阵',sol:'将产品资料和市场定位交AI生成内容矩阵：1)技术白皮书（面向技术决策者）2)解决方案（面向业务决策者）3)客户案例（面向使用者）4)社媒图文（面向行业受众）。AI确保技术一致、卖点贯穿、风格适配。'}],tools:[{n:'ChatGPT/Claude',d:'智能汽车内容创作'},{n:'Notion AI',d:'内容管理协同'},{n:'Canva+AI',d:'视觉内容设计'},{n:'Vector CANoe',d:'车载网络仿真和测试'}],tips:['给AI充足汽车行业背景知识','不同渠道不同深度AI批量适配','智能汽车内容关注技术和业务双重受众','建立行业内容模板库','分析效果数据优化内容策略']},
  auto_ops2: {cases:[{s:'场景：智能汽车业务功能安全下滑',sol:'将3个月数据交AI按渠道/产品/客户多维分析。AI发现非整体下滑而是某渠道转化降30%，因竞品加大投放。建议调整投放策略和内容差异化。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'百度统计/GA',d:'数据分析'},{n:'Vector CANoe',d:'车载网络仿真和测试'},{n:'飞书多维表格',d:'数据协同'}],tips:['智能汽车分析要有行业对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注功能安全/实时性/网络安全','定期生成行业趋势报告','数据看板结合AI洞察']},
  auto_ops3: {cases:[{s:'场景：策划智能汽车年度主题活动',sol:'将行业趋势/竞品活动/用户画像交AI生成5个创意方向。筛选3个后让AI撰写详细方案。用AI预估效果，结合团队资源做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['智能汽车活动紧扣行业痛点趋势','AI批量变体，人工选最优','方案含风险预案和合规检查','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  auto_ops4: {cases:[{s:'场景：智能汽车企业大量未激活注册用户',sol:'将注册/浏览/互动数据交AI分群。AI识别三类：1)竞品调研型（20%）2)潜在需求型（45%）3)注册尝鲜型（35%）。每类设计差异化激活策略。'}],tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['汽车行业分群结合行业决策角色','AI持续分析行为自动调群','个性化≠骚扰','建立行业用户生命周期模型','定期review分群效果']},
  auto_ops5: {cases:[{s:'场景：智能汽车企业从询盘到成交流程冗长',sol:'AI分析全流程：询盘→自动回复+方案（自动）→技术交流（协同）→方案深化（AI初稿+人工）→报价（AI生成+确认）→跟进（自动提醒）。响应时间从3天缩至4小时。'}],tools:[{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'AI驱动决策'},{n:'飞书机器人',d:'流程通知'},{n:'MA工具',d:'营销自动化'}],tips:['先梳理汽车行业全流程痛点再自动化','清晰的人机边界和干预机制','从小流程验证逐步扩展','智能汽车自动化关注合规和体验','定期AI分析效果持续优化']},
  cpg_ops1: {cases:[{s:'场景：日化快消新产品发布需内容矩阵',sol:'将产品资料和市场定位交AI生成内容矩阵：1)技术白皮书（面向技术决策者）2)解决方案（面向业务决策者）3)客户案例（面向使用者）4)社媒图文（面向行业受众）。AI确保技术一致、卖点贯穿、风格适配。'}],tools:[{n:'ChatGPT/Claude',d:'日化快消内容创作'},{n:'Notion AI',d:'内容管理协同'},{n:'Canva+AI',d:'视觉内容设计'},{n:'生意参谋/数据银行',d:'电商数据分析和洞察'}],tips:['给AI充足快消零售背景知识','不同渠道不同深度AI批量适配','日化快消内容关注技术和业务双重受众','建立行业内容模板库','分析效果数据优化内容策略']},
  cpg_ops2: {cases:[{s:'场景：日化快消业务GMV增长下滑',sol:'将3个月数据交AI按渠道/产品/客户多维分析。AI发现非整体下滑而是某渠道转化降30%，因竞品加大投放。建议调整投放策略和内容差异化。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'百度统计/GA',d:'数据分析'},{n:'生意参谋/数据银行',d:'电商数据分析和洞察'},{n:'飞书多维表格',d:'数据协同'}],tips:['日化快消分析要有行业对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注GMV增长/ROI优化/复购率','定期生成行业趋势报告','数据看板结合AI洞察']},
  cpg_ops3: {cases:[{s:'场景：策划日化快消年度主题活动',sol:'将行业趋势/竞品活动/用户画像交AI生成5个创意方向。筛选3个后让AI撰写详细方案。用AI预估效果，结合团队资源做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['日化快消活动紧扣行业痛点趋势','AI批量变体，人工选最优','方案含风险预案和合规检查','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  cpg_ops4: {cases:[{s:'场景：日化快消企业大量未激活注册用户',sol:'将注册/浏览/互动数据交AI分群。AI识别三类：1)竞品调研型（20%）2)潜在需求型（45%）3)注册尝鲜型（35%）。每类设计差异化激活策略。'}],tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['快消零售分群结合行业决策角色','AI持续分析行为自动调群','个性化≠骚扰','建立行业用户生命周期模型','定期review分群效果']},
  cpg_ops5: {cases:[{s:'场景：日化快消企业从询盘到成交流程冗长',sol:'AI分析全流程：询盘→自动回复+方案（自动）→技术交流（协同）→方案深化（AI初稿+人工）→报价（AI生成+确认）→跟进（自动提醒）。响应时间从3天缩至4小时。'}],tools:[{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'AI驱动决策'},{n:'飞书机器人',d:'流程通知'},{n:'MA工具',d:'营销自动化'}],tips:['先梳理快消零售全流程痛点再自动化','清晰的人机边界和干预机制','从小流程验证逐步扩展','日化快消自动化关注合规和体验','定期AI分析效果持续优化']},
  mfg_sales1: {cases:[{s:'场景：智能制造销售需快速了解新客户',sol:'将客户公司名输入AI，从公开信息生成画像：规模/业务/需求点/决策链/预算/接触时机。AI从财报/新闻/招聘提取扩张和IT预算信息，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'Siemens MindSphere',d:'工业IoT数据平台'}],tips:['工业制造画像关注决策链和预算周期','AI持续更新画像','显性+隐性+外部信号综合评分','不同角色不同画像维度','定期分析赢单/输单特征']},
  mfg_sales2: {cases:[{s:'场景：智能制造销售遇到典型客户异议',sol:'将异议和背景交AI生成3套应对话术：1)技术导向型（数据和案例）2)价值导向型（ROI和商业价值）3)关系导向型（行业经验和承诺）。AI推荐最优方案，销售做个性化调整。'}],tools:[{n:'ChatGPT/Claude',d:'话术生成优化'},{n:'Gong/Chorus',d:'通话分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['工业制造话术必须准确','话术是框架+个性化','不同角色不同角度话术','建立标准话术库','定期AI分析通话优化话术']},
  mfg_sales3: {cases:[{s:'场景：智能制造销售手上20个商机需排优先级',sol:'将CRM数据交AI按"意向度×需求匹配度×预算确认度×决策进度"评分。AI识别3个高优先级（明确预算和时间表）、5个中期培育、12个持续跟踪。80%时间分配前8个。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['工业制造关注预算和决策链','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  mfg_sales4: {cases:[{s:'场景：智能制造企业CRM数据混乱无法分析',sol:'将导出数据交AI清洗（去重/补全/标准化），再生成分析报告：客户分布/成交周期/赢单输单模式。团队据此重新设计客户筛选标准。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析和可视化'},{n:'Tableau/Power BI',d:'数据看板'},{n:'飞书多维表格',d:'数据协同'},{n:'Make/Zapier',d:'数据自动同步'}],tips:['先清洗工业制造CRM数据','让AI发现模式非人为预设','滚动更新预测','分析要驱动行动','定期AI扫描异常机会']},
  mfg_sales5: {cases:[{s:'场景：智能制造销售开了重要技术交流会',sol:'录音转文字后交AI生成：1)结构化纪要（主题→观点→共识→分歧）2)行动项清单（负责人+内容+截止）3)客户兴趣度评估 4)下一步跟进计划。从2小时缩至15分钟。'}],tools:[{n:'飞书妙记/讯飞',d:'录音转文字'},{n:'ChatGPT/Claude',d:'纪要生成'},{n:'Notion',d:'客户管理'},{n:'飞书日历',d:'跟进提醒'}],tips:['工业制造纪要区分技术和商务条款','行动项有责任人和截止时间','AI分析兴趣点和顾虑点','建立标准化纪要模板','跟进要有节奏和策略']},
  finance_sales1: {cases:[{s:'场景：金融数字化销售需快速了解新客户',sol:'将客户公司名输入AI，从公开信息生成画像：规模/业务/需求点/决策链/预算/接触时机。AI从财报/新闻/招聘提取扩张和IT预算信息，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'企业版AI',d:'金融数据安全分析（必选）'}],tips:['金融服务画像关注决策链和预算周期','AI持续更新画像','显性+隐性+外部信号综合评分','不同角色不同画像维度','定期分析赢单/输单特征']},
  finance_sales2: {cases:[{s:'场景：金融数字化销售遇到典型客户异议',sol:'将异议和背景交AI生成3套应对话术：1)技术导向型（数据和案例）2)价值导向型（ROI和商业价值）3)关系导向型（行业经验和承诺）。AI推荐最优方案，销售做个性化调整。'}],tools:[{n:'ChatGPT/Claude',d:'话术生成优化'},{n:'Gong/Chorus',d:'通话分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['金融服务话术必须准确','话术是框架+个性化','不同角色不同角度话术','建立标准话术库','定期AI分析通话优化话术']},
  finance_sales3: {cases:[{s:'场景：金融数字化销售手上20个商机需排优先级',sol:'将CRM数据交AI按"意向度×需求匹配度×预算确认度×决策进度"评分。AI识别3个高优先级（明确预算和时间表）、5个中期培育、12个持续跟踪。80%时间分配前8个。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['金融服务关注预算和决策链','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  finance_sales4: {cases:[{s:'场景：金融数字化企业CRM数据混乱无法分析',sol:'将导出数据交AI清洗（去重/补全/标准化），再生成分析报告：客户分布/成交周期/赢单输单模式。团队据此重新设计客户筛选标准。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析和可视化'},{n:'Tableau/Power BI',d:'数据看板'},{n:'飞书多维表格',d:'数据协同'},{n:'Make/Zapier',d:'数据自动同步'}],tips:['先清洗金融服务CRM数据','让AI发现模式非人为预设','滚动更新预测','分析要驱动行动','定期AI扫描异常机会']},
  finance_sales5: {cases:[{s:'场景：金融数字化销售开了重要技术交流会',sol:'录音转文字后交AI生成：1)结构化纪要（主题→观点→共识→分歧）2)行动项清单（负责人+内容+截止）3)客户兴趣度评估 4)下一步跟进计划。从2小时缩至15分钟。'}],tools:[{n:'飞书妙记/讯飞',d:'录音转文字'},{n:'ChatGPT/Claude',d:'纪要生成'},{n:'Notion',d:'客户管理'},{n:'飞书日历',d:'跟进提醒'}],tips:['金融服务纪要区分技术和商务条款','行动项有责任人和截止时间','AI分析兴趣点和顾虑点','建立标准化纪要模板','跟进要有节奏和策略']},
  auto_sales1: {cases:[{s:'场景：智能汽车销售需快速了解新客户',sol:'将客户公司名输入AI，从公开信息生成画像：规模/业务/需求点/决策链/预算/接触时机。AI从财报/新闻/招聘提取扩张和IT预算信息，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'Vector CANoe',d:'车载网络仿真和测试'}],tips:['汽车行业画像关注决策链和预算周期','AI持续更新画像','显性+隐性+外部信号综合评分','不同角色不同画像维度','定期分析赢单/输单特征']},
  auto_sales2: {cases:[{s:'场景：智能汽车销售遇到典型客户异议',sol:'将异议和背景交AI生成3套应对话术：1)技术导向型（数据和案例）2)价值导向型（ROI和商业价值）3)关系导向型（行业经验和承诺）。AI推荐最优方案，销售做个性化调整。'}],tools:[{n:'ChatGPT/Claude',d:'话术生成优化'},{n:'Gong/Chorus',d:'通话分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['汽车行业话术必须准确','话术是框架+个性化','不同角色不同角度话术','建立标准话术库','定期AI分析通话优化话术']},
  auto_sales3: {cases:[{s:'场景：智能汽车销售手上20个商机需排优先级',sol:'将CRM数据交AI按"意向度×需求匹配度×预算确认度×决策进度"评分。AI识别3个高优先级（明确预算和时间表）、5个中期培育、12个持续跟踪。80%时间分配前8个。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['汽车行业关注预算和决策链','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  auto_sales4: {cases:[{s:'场景：智能汽车企业CRM数据混乱无法分析',sol:'将导出数据交AI清洗（去重/补全/标准化），再生成分析报告：客户分布/成交周期/赢单输单模式。团队据此重新设计客户筛选标准。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析和可视化'},{n:'Tableau/Power BI',d:'数据看板'},{n:'飞书多维表格',d:'数据协同'},{n:'Make/Zapier',d:'数据自动同步'}],tips:['先清洗汽车行业CRM数据','让AI发现模式非人为预设','滚动更新预测','分析要驱动行动','定期AI扫描异常机会']},
  auto_sales5: {cases:[{s:'场景：智能汽车销售开了重要技术交流会',sol:'录音转文字后交AI生成：1)结构化纪要（主题→观点→共识→分歧）2)行动项清单（负责人+内容+截止）3)客户兴趣度评估 4)下一步跟进计划。从2小时缩至15分钟。'}],tools:[{n:'飞书妙记/讯飞',d:'录音转文字'},{n:'ChatGPT/Claude',d:'纪要生成'},{n:'Notion',d:'客户管理'},{n:'飞书日历',d:'跟进提醒'}],tips:['汽车行业纪要区分技术和商务条款','行动项有责任人和截止时间','AI分析兴趣点和顾虑点','建立标准化纪要模板','跟进要有节奏和策略']},
  cpg_sales1: {cases:[{s:'场景：日化快消销售需快速了解新客户',sol:'将客户公司名输入AI，从公开信息生成画像：规模/业务/需求点/决策链/预算/接触时机。AI从财报/新闻/招聘提取扩张和IT预算信息，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'生意参谋/数据银行',d:'电商数据分析和洞察'}],tips:['快消零售画像关注决策链和预算周期','AI持续更新画像','显性+隐性+外部信号综合评分','不同角色不同画像维度','定期分析赢单/输单特征']},
  cpg_sales2: {cases:[{s:'场景：日化快消销售遇到典型客户异议',sol:'将异议和背景交AI生成3套应对话术：1)技术导向型（数据和案例）2)价值导向型（ROI和商业价值）3)关系导向型（行业经验和承诺）。AI推荐最优方案，销售做个性化调整。'}],tools:[{n:'ChatGPT/Claude',d:'话术生成优化'},{n:'Gong/Chorus',d:'通话分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['快消零售话术必须准确','话术是框架+个性化','不同角色不同角度话术','建立标准话术库','定期AI分析通话优化话术']},
  cpg_sales3: {cases:[{s:'场景：日化快消销售手上20个商机需排优先级',sol:'将CRM数据交AI按"意向度×需求匹配度×预算确认度×决策进度"评分。AI识别3个高优先级（明确预算和时间表）、5个中期培育、12个持续跟踪。80%时间分配前8个。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['快消零售关注预算和决策链','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  cpg_sales4: {cases:[{s:'场景：日化快消企业CRM数据混乱无法分析',sol:'将导出数据交AI清洗（去重/补全/标准化），再生成分析报告：客户分布/成交周期/赢单输单模式。团队据此重新设计客户筛选标准。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析和可视化'},{n:'Tableau/Power BI',d:'数据看板'},{n:'飞书多维表格',d:'数据协同'},{n:'Make/Zapier',d:'数据自动同步'}],tips:['先清洗快消零售CRM数据','让AI发现模式非人为预设','滚动更新预测','分析要驱动行动','定期AI扫描异常机会']},
  cpg_sales5: {cases:[{s:'场景：日化快消销售开了重要技术交流会',sol:'录音转文字后交AI生成：1)结构化纪要（主题→观点→共识→分歧）2)行动项清单（负责人+内容+截止）3)客户兴趣度评估 4)下一步跟进计划。从2小时缩至15分钟。'}],tools:[{n:'飞书妙记/讯飞',d:'录音转文字'},{n:'ChatGPT/Claude',d:'纪要生成'},{n:'Notion',d:'客户管理'},{n:'飞书日历',d:'跟进提醒'}],tips:['快消零售纪要区分技术和商务条款','行动项有责任人和截止时间','AI分析兴趣点和顾虑点','建立标准化纪要模板','跟进要有节奏和策略']},
  mfg_hr1: {cases:[{s:'场景：智能制造企业500份简历需快速筛选',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)行业经验匹配 2)核心技能覆盖（MES系统/WMS等）3)项目相关性 4)稳定性。AI给出Top30推荐附理由，HR从中筛选15人面试。效率提升5倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['工业制造筛选关注行业经验和技术栈','AI推荐非决策','建立行业人才画像','定期review筛选准确率','关注跨界人才防AI关键词偏差']},
  mfg_hr2: {cases:[{s:'场景：智能制造岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD过于技术化缺吸引力 2)缺少工业制造行业优势 3)福利描述通用。AI优化版：增加技术挑战、突出行业前景、个性化福利。投递量提升60%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['工业制造JD既要专业也要吸引力','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  mfg_hr3: {cases:[{s:'场景：智能制造企业核心技术人才离职率上升',sol:'将离职和在职数据交AI分析。AI识别高风险特征：入职1-2年技术骨干、最近3月无晋升/调薪、主要被工业制造竞争企业挖走。建议：建立关键人才留任计划，高风险人群主动关怀。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['工业制造关注行业特有技能和稀缺性','离职预测结合内外因素','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  mfg_hr4: {cases:[{s:'场景：智能制造企业需为新产线培训操作人员',sol:'将技能矩阵和技术要求交AI生成培训方案。AI发现缺MES系统操作经验，设计：1)理论培训（3天）2)仿真训练（2天）3)跟岗实训（5天）4)考核。自动生成培训材料和考核标准。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['智能制造培训覆盖技能+安全+认知','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与晋升绩效挂钩']},
  mfg_hr5: {cases:[{s:'场景：智能制造企业感觉效率低下',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)跨部门项目周期是部门内3倍 2)MES系统和WMS团队零沟通 3)决策权集中导致审批瓶颈。建议：跨部门敏捷团队、定期技术分享、下放决策权。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['工业制造诊断关注技术和业务协同','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
  finance_hr1: {cases:[{s:'场景：金融数字化企业500份简历需快速筛选',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)行业经验匹配 2)核心技能覆盖（交易引擎/风控系统等）3)项目相关性 4)稳定性。AI给出Top30推荐附理由，HR从中筛选15人面试。效率提升5倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['金融服务筛选关注行业经验和技术栈','AI推荐非决策','建立行业人才画像','定期review筛选准确率','关注跨界人才防AI关键词偏差']},
  finance_hr2: {cases:[{s:'场景：金融数字化岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD过于技术化缺吸引力 2)缺少金融服务行业优势 3)福利描述通用。AI优化版：增加技术挑战、突出行业前景、个性化福利。投递量提升60%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['金融服务JD既要专业也要吸引力','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  finance_hr3: {cases:[{s:'场景：金融数字化企业核心技术人才离职率上升',sol:'将离职和在职数据交AI分析。AI识别高风险特征：入职1-2年技术骨干、最近3月无晋升/调薪、主要被金融服务竞争企业挖走。建议：建立关键人才留任计划，高风险人群主动关怀。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['金融服务关注行业特有技能和稀缺性','离职预测结合内外因素','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  finance_hr4: {cases:[{s:'场景：金融数字化企业需为新产线培训操作人员',sol:'将技能矩阵和技术要求交AI生成培训方案。AI发现缺交易引擎操作经验，设计：1)理论培训（3天）2)仿真训练（2天）3)跟岗实训（5天）4)考核。自动生成培训材料和考核标准。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['金融数字化培训覆盖技能+安全+认知','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与晋升绩效挂钩']},
  finance_hr5: {cases:[{s:'场景：金融数字化企业感觉效率低下',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)跨部门项目周期是部门内3倍 2)交易引擎和风控系统团队零沟通 3)决策权集中导致审批瓶颈。建议：跨部门敏捷团队、定期技术分享、下放决策权。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['金融服务诊断关注技术和业务协同','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
  auto_hr1: {cases:[{s:'场景：智能汽车企业500份简历需快速筛选',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)行业经验匹配 2)核心技能覆盖（自动驾驶/智能座舱等）3)项目相关性 4)稳定性。AI给出Top30推荐附理由，HR从中筛选15人面试。效率提升5倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['汽车行业筛选关注行业经验和技术栈','AI推荐非决策','建立行业人才画像','定期review筛选准确率','关注跨界人才防AI关键词偏差']},
  auto_hr2: {cases:[{s:'场景：智能汽车岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD过于技术化缺吸引力 2)缺少汽车行业行业优势 3)福利描述通用。AI优化版：增加技术挑战、突出行业前景、个性化福利。投递量提升60%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['汽车行业JD既要专业也要吸引力','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  auto_hr3: {cases:[{s:'场景：智能汽车企业核心技术人才离职率上升',sol:'将离职和在职数据交AI分析。AI识别高风险特征：入职1-2年技术骨干、最近3月无晋升/调薪、主要被汽车行业竞争企业挖走。建议：建立关键人才留任计划，高风险人群主动关怀。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['汽车行业关注行业特有技能和稀缺性','离职预测结合内外因素','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  auto_hr4: {cases:[{s:'场景：智能汽车企业需为新产线培训操作人员',sol:'将技能矩阵和技术要求交AI生成培训方案。AI发现缺自动驾驶操作经验，设计：1)理论培训（3天）2)仿真训练（2天）3)跟岗实训（5天）4)考核。自动生成培训材料和考核标准。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['智能汽车培训覆盖技能+安全+认知','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与晋升绩效挂钩']},
  auto_hr5: {cases:[{s:'场景：智能汽车企业感觉效率低下',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)跨部门项目周期是部门内3倍 2)自动驾驶和智能座舱团队零沟通 3)决策权集中导致审批瓶颈。建议：跨部门敏捷团队、定期技术分享、下放决策权。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['汽车行业诊断关注技术和业务协同','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
  cpg_hr1: {cases:[{s:'场景：日化快消企业500份简历需快速筛选',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)行业经验匹配 2)核心技能覆盖（电商平台/供应链等）3)项目相关性 4)稳定性。AI给出Top30推荐附理由，HR从中筛选15人面试。效率提升5倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['快消零售筛选关注行业经验和技术栈','AI推荐非决策','建立行业人才画像','定期review筛选准确率','关注跨界人才防AI关键词偏差']},
  cpg_hr2: {cases:[{s:'场景：日化快消岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD过于技术化缺吸引力 2)缺少快消零售行业优势 3)福利描述通用。AI优化版：增加技术挑战、突出行业前景、个性化福利。投递量提升60%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['快消零售JD既要专业也要吸引力','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  cpg_hr3: {cases:[{s:'场景：日化快消企业核心技术人才离职率上升',sol:'将离职和在职数据交AI分析。AI识别高风险特征：入职1-2年技术骨干、最近3月无晋升/调薪、主要被快消零售竞争企业挖走。建议：建立关键人才留任计划，高风险人群主动关怀。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['快消零售关注行业特有技能和稀缺性','离职预测结合内外因素','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  cpg_hr4: {cases:[{s:'场景：日化快消企业需为新产线培训操作人员',sol:'将技能矩阵和技术要求交AI生成培训方案。AI发现缺电商平台操作经验，设计：1)理论培训（3天）2)仿真训练（2天）3)跟岗实训（5天）4)考核。自动生成培训材料和考核标准。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['日化快消培训覆盖技能+安全+认知','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与晋升绩效挂钩']},
  cpg_hr5: {cases:[{s:'场景：日化快消企业感觉效率低下',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)跨部门项目周期是部门内3倍 2)电商平台和供应链团队零沟通 3)决策权集中导致审批瓶颈。建议：跨部门敏捷团队、定期技术分享、下放决策权。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['快消零售诊断关注技术和业务协同','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
  internet_dev1: {cases:[{s:'场景：电商大促秒杀接口需要重构',sol:'将秒杀逻辑和代码提供给AI，明确并发约束（库存/限购/防超卖）。AI分三步：1)分析超卖风险 2)生成Redis预扣+MQ异步扣减方案 3)生成新代码。重点关注高并发下的数据一致性。'},{s:'场景：新项目需对接推荐系统',sol:'用AI分析推荐服务规范→生成数据模型→生成核心逻辑→生成测试。关注延迟/缓存/降级。'}],tools:[{n:'阿里云PolarDB/Redis',d:'高并发数据层'},{n:'Kafka/RocketMQ',d:'异步消息队列'},{n:'SkyWalking',d:'链路追踪'},{n:'GitHub Copilot',d:'互联网代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含并发量和一致性约束','互联网代码的高并发/数据一致性是第一优先级','复杂模块拆为小单元逐个AI生成','将秒杀/大促场景转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  internet_dev2: {cases:[{s:'场景：电商下单链路代码PR审查',sol:'审查指令："这是电商下单模块PR，重点审查：1)并发控制（防超卖/幂等）2)分布式事务一致性 3)异常处理和降级 4)个保法合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+互联网规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['互联网审查关注并发安全而非代码风格','永不替代人工对业务逻辑的判断','建立电商/游戏/社交安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  internet_dev3: {cases:[{s:'场景：电商大促前核心链路需补充压测',sol:'将代码和接口文档交AI生成压测矩阵。AI识别正常流程、边界条件、秒杀特有高并发场景。人工补充容灾场景后AI逐个生成压测脚本。重点关注TPS/RT/错误率覆盖。'}],tools:[{n:'JMeter+Copilot',d:'压测脚本+AI生成'},{n:'Jest+AI',d:'JS/TS单测'},{n:'Playwright+AI',d:'E2E测试'},{n:'Arthas',d:'线上诊断'}],tips:['互联网测试关注高并发和降级恢复','先方案后代码','AI分析覆盖率补充容灾测试','大促前做全链路压测','建立行业测试模板库']},
  internet_dev4: {cases:[{s:'场景：为订单状态机开发完整实现',sol:'链式推理：第1轮"你是电商架构师，分析订单状态流转"→第2轮"设计状态机模型和并发约束"→第3轮"生成核心代码，关注幂等和防超卖"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['互联网角色设定最关键：明确AI是什么领域专家','高并发要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立互联网团队提示词库','定期回顾提示词效果']},
  internet_dev5: {cases:[{s:'场景：互联网新服务需完整API文档和运维手册',sol:'将架构图/关键代码/监控配置交AI，按"接口文档→日常运维→故障排查→应急预案"结构生成。AI自动提取接口定义和异常处理生成文档。人工补充大促/灰度等互联网特有运维规范。'}],tools:[{n:'Swagger+AI',d:'API文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['互联网文档要含接口规范和灰度策略','先规范注释再生成文档','技术方案包含高可用和容灾说明','区分通用和行业特有运维问题','定期同步代码和文档']},
  internet_dev6: {cases:[{s:'场景：AI生成了电商用户数据接口',sol:'安全审查发现：1)用户手机号未脱敏存储（高危）2)接口无访问频率限制（中危）3)日志记录敏感字段（中危）。修复：手机号加密存储、接口限流、日志脱敏。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义互联网规则'},{n:'Burp Suite',d:'专业安全测试'}],tips:['互联网安全审查含数据合规和反作弊','永不信任AI代码的安全性','对照个保法逐项检查','反作弊是互联网独特需求','建立并持续更新行业安全checklist']},
  mega_dev1: {cases:[{s:'场景：能源电站SCADA数据采集模块需要重构',sol:'将设备通信协议文档和代码提供给AI，明确兼容接口和性能指标。AI分三步：1)分析架构问题 2)生成重构方案 3)生成新代码。重点关注数据完整性和断点续传。'},{s:'场景：新项目需对接政务数据平台',sol:'用AI分析政务平台规范→生成数据模型→生成核心逻辑→生成测试。关注数据安全/审计追溯。'}],tools:[{n:'Kepware/OPC UA',d:'工业协议采集网关'},{n:'InfluxDB/TDengine',d:'时序数据存储'},{n:'Grafana',d:'可视化监控'},{n:'GitHub Copilot',d:'项目代码补全和生成'},{n:'Cursor',d:'AI-first编辑器'}],tips:['向AI描述需求时务必包含能源/政务协议和约束','项目代码的数据完整性/审计追溯是第一优先级','复杂模块拆为小单元逐个AI生成','将等保2.0要求转化为AI检查清单','沉淀领域提示词模板供团队复用']},
  mega_dev2: {cases:[{s:'场景：智慧工地数据采集代码PR审查',sol:'审查指令："这是智慧工地数据采集模块PR，重点审查：1)设备协议安全性 2)数据完整性和断点续传 3)异常处理覆盖度 4)等保2.0合规。对每个问题给出严重级别和修复代码。"'}],tools:[{n:'CodeRabbit',d:'AI代码审查机器人'},{n:'SonarQube+项目规则',d:'静态分析+行业规则'},{n:'GitHub Copilot Chat',d:'IDE对话式审查'}],tips:['大型项目审查关注数据可靠性而非代码风格','永不替代人工对业务逻辑的判断','建立能源/政务安全审查checklist','区分通用问题和行业特有问题','定期复盘审查发现优化规范']},
  mega_dev3: {cases:[{s:'场景：智慧能源平台关键模块需补充测试',sol:'将代码和接口文档交AI生成测试矩阵。AI识别正常流程、边界条件、设备离线特有异常。人工补充容灾场景后AI逐个生成测试代码。重点关注数据完整性和故障恢复覆盖。'}],tools:[{n:'pytest+Copilot',d:'Python测试+AI生成'},{n:'Jest+AI',d:'JS/TS测试'},{n:'Playwright+AI',d:'E2E测试'},{n:'JMeter',d:'性能压测'}],tips:['大型项目测试关注可靠性和异常恢复','先方案后代码','AI分析覆盖率补充容灾测试','等保2.0合规要求转可执行测试','建立行业测试模板库']},
  mega_dev4: {cases:[{s:'场景：为多协议设备接入网关开发采集模块',sol:'链式推理：第1轮"你是能源数字化架构师，分析设备接入需求"→第2轮"设计协议解析和数据模型"→第3轮"生成核心代码，关注断点续传"。分步效果远超一次提问。'}],tools:[{n:'PromptPerfect',d:'提示词优化'},{n:'Cursor Rules',d:'个人提示词库'},{n:'Notion',d:'团队模板库'}],tips:['项目角色设定最关键：明确AI是什么领域专家','等保2.0要求作为约束加入提示词','Few-shot覆盖正常和异常场景','建立能源/政务团队提示词库','定期回顾提示词效果']},
  mega_dev5: {cases:[{s:'场景：大型项目新系统需完整可研/设计/验收文档',sol:'将架构图/关键代码/监控配置交AI，按"系统设计→接口文档→部署手册→验收材料"结构生成。AI自动提取代码生成文档。人工补充可研/立项等大型项目特有文档规范。'}],tools:[{n:'Swagger+AI',d:'接口文档生成'},{n:'Notion AI',d:'技术文档协同'},{n:'飞书智能文档',d:'方案协同'}],tips:['大型项目文档要含等保和信创说明','先规范注释再生成文档','技术方案包含可研和验收要求','区分通用和行业特有文档问题','定期同步代码和文档']},
  mega_dev6: {cases:[{s:'场景：AI生成了政务系统数据接口',sol:'安全审查发现：1)接口无国密加密（高危）2)未做等保三级要求的安全防护（高危）3)操作日志不完整（中危）。修复：启用国密算法、增加WAF和访问控制、完善审计日志。AI生成代码时未考虑这些。'}],tools:[{n:'Snyk',d:'依赖安全扫描'},{n:'OWASP ZAP',d:'Web安全测试'},{n:'Semgrep',d:'自定义安全规则'},{n:'奇安信/深信服',d:'等保安全产品'}],tips:['大型项目安全审查含国密和等保要求','永不信任AI代码的安全性','对照等保2.0/信创逐项检查','国产化适配是项目独特需求','建立并持续更新行业安全checklist']},
  internet_ops1: {cases:[{s:'场景：新产品发布需内容矩阵覆盖种草/社区/短视频',sol:'将产品资料和市场定位交AI生成内容矩阵：1)小红书种草笔记（KOC视角）2)社区话题帖（互动导向）3)短视频脚本（前3秒抓眼球）4)公众号深度文（口碑沉淀）。AI确保卖点贯穿、风格适配各平台。'}],tools:[{n:'ChatGPT/Claude',d:'互联网内容创作'},{n:'Notion AI',d:'内容管理协同'},{n:'剪映/Canva+AI',d:'短视频和视觉内容'},{n:'新榜/灰豚数据',d:'社媒数据追踪'}],tips:['给AI充足平台风格指南','不同渠道不同深度AI批量适配','互联网内容关注互动率和转化','建立行业内容模板库','分析效果数据优化内容策略']},
  internet_ops2: {cases:[{s:'场景：App DAU连续下滑',sol:'将3个月数据交AI按渠道/版本/用户群多维分析。AI发现非整体下滑而是老用户7日留存下降，因新版引导流程改复杂了。建议恢复简化引导并做A/B验证。'}],tools:[{n:'神策/GrowingIO',d:'行为数据分析'},{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'百度统计/GA',d:'流量分析'},{n:'飞书多维表格',d:'数据协同'}],tips:['互联网分析要有版本和渠道对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注DAU/留存/GMV','定期生成行业趋势报告','数据看板结合AI洞察']},
  internet_ops3: {cases:[{s:'场景：策划电商大促全链路活动',sol:'将行业趋势/竞品活动/用户画像交AI生成5个创意方向（蓄水/爆发/返场三段式）。筛选3个后让AI撰写详细方案，含预算分配和ROI预估。用AI预估效果，结合团队资源做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['互联网活动紧扣大促节点和用户心智','AI批量变体，人工选最优','方案含风险预案和流量预估','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  internet_ops4: {cases:[{s:'场景：电商平台大量注册未激活用户',sol:'将注册/浏览/互动数据交AI分群。AI识别三类：1)比价型（25%）2)潜在需求型（45%）3)注册尝鲜型（30%）。每类设计差异化激活策略：比价型推价格提醒、潜在型推个性化推荐、尝鲜型推新手任务。'}],tools:[{n:'神策/GrowingIO',d:'用户行为分析'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['互联网分群结合RFM和行为特征','AI持续分析行为自动调群','个性化≠骚扰','建立用户生命周期模型','定期review分群效果']},
  internet_ops5: {cases:[{s:'场景：新用户7天激活流程靠人工跟进效率低',sol:'AI设计自动化旅程：注册当天→个性化欢迎（按来源选内容）；Day3→未完成核心动作则推功能引导；Day5→按行为兴趣推相关内容；Day7→仍未活跃触发人工跟进提醒。全程自动化+效果追踪，激活率提升60%。'}],tools:[{n:'Convertlab/神策',d:'营销自动化平台'},{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'AI驱动决策'},{n:'飞书机器人',d:'流程通知'}],tips:['先梳理互联网全流程痛点再自动化','清晰的人机边界和干预机制','从小流程验证逐步扩展','互联网自动化关注频控和体验','定期AI分析效果持续优化']},
  mega_ops1: {cases:[{s:'场景：大型项目投标需快速生成技术应答初稿',sol:'将招标文件技术规范和公司方案交AI生成投标技术应答：1)逐条响应评分点 2)技术方案章节 3)项目管理和交付计划 4)企业实力展示。AI确保应答覆盖全部评分项、数据不编造。'}],tools:[{n:'ChatGPT/Claude',d:'投标文件辅助生成'},{n:'Notion AI',d:'内容管理协同'},{n:'Visio/ProcessOn',d:'架构图设计'},{n:'飞书文档',d:'方案协同'}],tips:['给AI充足招标评分标准和公司资质信息','投标应答逐条对应评分点','大型项目内容关注合规和可验证性','建立投标内容模板库','法务/技术双审后再提交']},
  mega_ops2: {cases:[{s:'场景：大型项目成本超支需要诊断',sol:'将3个月成本数据交AI按科目/分包/标段多维分析。AI发现非整体超支而是某分包商材料费异常上涨30%，因供应商变更。建议重新谈判或更换供应商，并建立材料价格预警。'}],tools:[{n:'ChatGPT Code Interpreter',d:'数据分析可视化'},{n:'Power BI/Tableau',d:'项目看板'},{n:'广联达',d:'成本管理'},{n:'飞书多维表格',d:'数据协同'}],tips:['大型项目分析要有行业基准对标','从"发生了什么"到"为什么"再到"怎么做"','重点关注成本/进度/风险','定期生成项目趋势报告','数据看板结合AI洞察']},
  mega_ops3: {cases:[{s:'场景：策划能源行业年度峰会',sol:'将行业趋势/政策热点/目标客户交AI生成5个议题方向。筛选3个后让AI撰写详细方案：议题设置、嘉宾邀请名单、展区规划、传播节奏。用AI预估参会效果，结合预算做最终选择。'}],tools:[{n:'ChatGPT/Claude',d:'活动创意生成'},{n:'Canva+AI',d:'视觉物料设计'},{n:'MA工具',d:'活动自动化'},{n:'飞书多维表格',d:'项目管理'}],tips:['大型项目活动紧扣政策和行业热点','AI批量变体，人工选最优','方案含风险预案和合规检查','活动后AI生成复盘报告','沉淀成功模板快速复用']},
  mega_ops4: {cases:[{s:'场景：大型项目企业客户多但缺乏分层运营',sol:'将客户/项目/合作数据交AI分群。AI识别三类：1)战略大客户（15%）2)重点项目客户（35%）3)长尾客户（50%）。每类设计差异化运营：战略客户专属团队、重点客户定期汇报、长尾客户标准化服务。'}],tools:[{n:'CRM系统',d:'客户管理'},{n:'MA自动化',d:'个性化触达'},{n:'ChatGPT',d:'分群策略生成'},{n:'飞书多维表格',d:'标签管理'}],tips:['大型项目分群结合项目规模和战略价值','AI持续分析合作数据自动调群','政企客户重视汇报和关系维护','建立项目客户生命周期模型','定期review分群效果']},
  mega_ops5: {cases:[{s:'场景：项目周报/公文/会议纪要占用大量人工',sol:'AI搭建自动化体系：周报→从项目系统自动拉数据生成初稿；公文→按模板生成通知/请示初稿；会议→录音转写+待办提取。人工只需审核确认。周报整理时间从半天缩至30分钟。'}],tools:[{n:'飞书妙记/讯飞',d:'会议转写'},{n:'Zapier/Make',d:'跨系统自动化'},{n:'ChatGPT+API',d:'公文初稿生成'},{n:'飞书机器人',d:'流程通知'}],tips:['先梳理大型项目流程痛点再自动化','公文/汇报必须人工审核把关','从小流程验证逐步扩展','大型项目自动化关注合规和留痕','定期AI分析效果持续优化']},
  internet_sales1: {cases:[{s:'场景：广告销售需快速了解新客户',sol:'将客户公司名输入AI，从公开信息生成画像：行业投放趋势/预算结构/增长痛点/决策链。AI从财报/新闻/招聘提取扩张信号，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'SimilarWeb',d:'流量和广告监测'}],tips:['互联网商业化画像关注投放预算和决策链','AI持续更新画像','显性+隐性+外部信号综合评分','不同角色不同画像维度','定期分析赢单/输单特征']},
  internet_sales2: {cases:[{s:'场景：SaaS销售遇到典型客户异议',sol:'将异议和背景交AI生成3套应对话术：1)数据导向型（ROI测算和客户案例）2)价值导向型（效率提升和增长故事）3)对比导向型（vs竞品差异化）。AI推荐最优方案，销售做个性化调整。'}],tools:[{n:'ChatGPT/Claude',d:'话术生成优化'},{n:'Gong/Chorus',d:'通话分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['互联网商业化话术必须有数据支撑','话术是框架+个性化','不同角色不同角度话术','建立标准话术库','定期AI分析通话优化话术']},
  internet_sales3: {cases:[{s:'场景：SaaS销售手上30个商机需排优先级',sol:'将CRM数据交AI按"意向度×需求匹配度×预算确认度×决策进度"评分。AI识别5个高优先级（明确预算和时间表）、10个中期培育、15个持续跟踪。80%时间分配前15个。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['互联网商业化关注预算和试用信号','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  internet_sales4: {cases:[{s:'场景：SaaS客户续费率下滑',sol:'将客户使用数据交AI分析。AI发现：连续2周活跃度下降的客户续费概率骤降50%；从未使用核心功能模块的客户流失率最高。设计客户健康度模型：使用频次/功能覆盖/活跃趋势/工单反馈。对高危客户提前介入做专项激活。'}],tools:[{n:'神策/GrowingIO',d:'使用数据分析'},{n:'ChatGPT',d:'健康度模型设计'},{n:'CRM系统',d:'客户管理'},{n:'飞书多维表格',d:'客户健康看板'}],tips:['互联网客户成功关注使用深度而非登录次数','健康度模型要持续校准','增购机会藏在功能使用缺口里','建立标准化介入SOP','定期AI分析续费/流失特征']},
  internet_sales5: {cases:[{s:'场景：销售团队周报靠手动整理耗时耗力',sol:'AI搭建自动化体系：周报→从CRM自动拉取漏斗数据生成初稿（含进展/风险/下周计划）；跟进任务→按客户行为自动生成提醒；业绩预测→基于漏斗数据自动测算。销售每周节省2小时，数据口径统一。'}],tools:[{n:'飞书多维表格+AI',d:'数据汇总和报告'},{n:'Zapier/Make',d:'自动化流程'},{n:'ChatGPT',d:'周报生成'},{n:'CRM系统',d:'数据源'}],tips:['先梳理销售流程痛点再自动化','周报要突出风险和进展而非流水账','从小流程验证逐步扩展','互联网销售自动化关注数据准确','定期AI分析效果持续优化']},
  mega_sales1: {cases:[{s:'场景：政企大客户销售需快速了解新客户',sol:'将客户单位名输入AI，从公开信息生成画像：组织架构/决策链/近期项目/预算信号。AI从招标平台/新闻/政府工作报告提取项目机会，帮销售制定首次接触策略。'}],tools:[{n:'Salesforce/HubSpot',d:'CRM+AI'},{n:'飞书多维表格',d:'轻量CRM'},{n:'ChatGPT',d:'客户画像生成'},{n:'中国政府采购网',d:'招标信息监控'}],tips:['大型项目画像关注决策链和项目预算','AI持续更新画像','显性+隐性+外部信号综合评分','政企客户重视合规和资质','定期分析赢单/输单特征']},
  mega_sales2: {cases:[{s:'场景：投标答辩前需准备专家提问应对',sol:'将技术方案和招标文件交AI，模拟评标专家提问：1)技术可行性质疑 2)工期/成本合理性 3)安全与合规风险 4)同类业绩证明。AI生成50个可能的提问和应答要点，团队演练后上场。'}],tools:[{n:'ChatGPT/Claude',d:'答辩模拟和话术生成'},{n:'Gong/Chorus',d:'会议分析'},{n:'飞书文档',d:'话术库管理'},{n:'Notion',d:'模板案例库'}],tips:['大型项目话术必须准确可验证','话术是框架+个性化','投标答辩预演比临场发挥重要','建立标准话术库','定期AI分析输赢单优化话术']},
  mega_sales3: {cases:[{s:'场景：销售手上10个大型项目商机需排优先级',sol:'将项目数据交AI按"预算确认度×需求匹配度×决策进度×竞争态势"评分。AI识别2个高优先级（已立项+预算明确）、4个中期培育、4个持续跟踪。80%时间分配前6个，重点攻坚高优先级项目。'}],tools:[{n:'Salesforce Einstein',d:'AI商机评分'},{n:'飞书多维表格',d:'商机看板'},{n:'ChatGPT',d:'策略生成'},{n:'HubSpot',d:'Pipeline管理'}],tips:['大型项目关注预算和决策链','AI评分参考+销售直觉','分级后差异化跟进','定期review预测准确率','输单反馈给AI学习']},
  mega_sales4: {cases:[{s:'场景：需要评估生态伙伴的合作价值',sol:'将伙伴的合作项目/资源能力/历史业绩交AI分析。AI输出伙伴画像：技术能力/交付质量/关系深度/合作潜力。识别3个核心伙伴深化战略合作、5个一般伙伴维持、2个低效伙伴逐步退出。'}],tools:[{n:'CRM系统',d:'伙伴管理'},{n:'ChatGPT',d:'画像和策略生成'},{n:'飞书多维表格',d:'伙伴看板'},{n:'企查查/天眼查',d:'伙伴资质查询'}],tips:['大型项目生态关注资源互补和联合打单','伙伴画像要动态更新','联合投标注意分工和利益分配','建立生态伙伴分级体系','定期AI分析合作活跃度']},
  mega_sales5: {cases:[{s:'场景：大型项目销售周报和里程碑管理混乱',sol:'AI搭建自动化体系：周报→从CRM自动生成项目周报（进展/风险/下周计划）；里程碑→投标/签约/回款关键节点自动提醒；预测→基于项目漏斗自动测算季度业绩。销售每周节省3小时，里程碑零遗漏。'}],tools:[{n:'飞书多维表格+AI',d:'数据汇总和报告'},{n:'Zapier/Make',d:'自动化流程'},{n:'ChatGPT',d:'周报生成'},{n:'CRM系统',d:'数据源'}],tips:['先梳理大型项目销售流程痛点再自动化','里程碑提醒要提前量','从小流程验证逐步扩展','大型项目销售自动化关注回款节点','定期AI分析效果持续优化']},
  internet_hr1: {cases:[{s:'场景：互联网大厂需筛选1000份技术简历',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)技术栈匹配（语言/框架/云原生）2)项目深度（规模/复杂度/架构）3)开源贡献和社区活跃 4)稳定性。AI给出Top50推荐附理由，HR从中筛选20人面试。效率提升5倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['互联网筛选关注技术深度和项目复杂度','AI推荐非决策','建立技术人才画像','定期review筛选准确率','关注开源贡献防AI关键词偏差']},
  internet_hr2: {cases:[{s:'场景：互联网岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD过于技术化缺吸引力 2)缺少成长空间描述 3)福利描述通用。AI优化版：突出技术挑战和团队氛围、增加晋升路径、个性化福利（期权/远程/学习预算）。投递量提升60%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['互联网JD既要专业也要吸引力','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  internet_hr3: {cases:[{s:'场景：互联网企业核心技术人才流失率上升',sol:'将离职和在职数据交AI分析。AI识别高风险特征：入职1-2年技术骨干、最近3月无晋升/调薪、大厂挖角高发岗位。建议：建立关键人才留任计划，高风险人群主动关怀，期权分批兑现留住核心。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['互联网关注期权和成长空间因素','离职预测结合内外因素','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  internet_hr4: {cases:[{s:'场景：互联网企业需设计技术人才培养体系',sol:'将技能矩阵和业务目标交AI生成培训方案。AI设计：1)工程师职级技能树（P5-P9）2)分阶段培训课程（基础/进阶/架构）3)AI工具使用训练营 4)考核标准。自动生成培训材料和考核题库。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['互联网培训覆盖技术+AI工具+软技能','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与晋升绩效挂钩']},
  internet_hr5: {cases:[{s:'场景：互联网企业跨部门协作效率低',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)跨部门项目周期是部门内3倍 2)研发和运营团队信息不同步 3)OKR对齐度低。建议：跨部门敏捷小组、信息同步机制、OKR对齐工作坊。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['互联网诊断关注OKR对齐和协同效率','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
  mega_hr1: {cases:[{s:'场景：大型项目集团需筛选500份工程师简历',sol:'将JD和筛选标准交AI匹配度评分。AI评估：1)项目经验（能源/地产/政务相关）2)资质证书（一建/安全/职称）3)项目规模和复杂度 4)稳定性。AI给出Top30推荐附理由，HR从中筛选15人面试。效率提升4倍。'}],tools:[{n:'BOSS直聘/猎聘',d:'招聘平台AI筛选'},{n:'ChatGPT/Claude',d:'简历分析'},{n:'飞书多维表格',d:'候选人管理'},{n:'Moka/北森',d:'ATS招聘系统'}],tips:['大型项目筛选关注项目经验和资质证书','AI推荐非决策','建立项目人才画像','定期review筛选准确率','关注央企/国企背景匹配度']},
  mega_hr2: {cases:[{s:'场景：大型项目岗位JD投递量低',sol:'AI对比行业热门JD发现：1)JD偏传统缺吸引力 2)缺少平台优势描述 3)职业发展路径不清晰。AI优化版：突出重大项目平台价值、增加技术挑战描述、明确晋升和培养机制。投递量提升50%。'}],tools:[{n:'ChatGPT/Claude',d:'JD分析和优化'},{n:'招聘平台后台',d:'投递数据追踪'},{n:'飞书文档',d:'JD模板库'},{n:'Notion',d:'JD知识库'}],tips:['大型项目JD突出平台和项目价值','数据驱动而非凭感觉','不同岗位不同风格','JD是雇主品牌第一印象','定期AI分析关键词覆盖']},
  mega_hr3: {cases:[{s:'场景：大型项目集团关键岗位人才断层',sol:'将组织结构和项目规划交AI分析。AI识别：项目经理平均年龄偏大、年轻人才梯队不足；BIM/数字化岗位缺口最大。建议：建立"项目副总-项目经理-主管"三级继任梯队、校园招聘数字化人才、内部轮岗培养。'}],tools:[{n:'飞书多维表格+AI',d:'人才分析看板'},{n:'ChatGPT',d:'趋势分析报告'},{n:'HR SaaS',d:'人才管理'},{n:'Power BI/Tableau',d:'数据可视化'}],tips:['大型项目关注资质和梯队储备','梯队建设结合项目规划','人才规划基于业务发展','定期行业人才扫描','建立数据驱动决策文化']},
  mega_hr4: {cases:[{s:'场景：大型项目集团需设计安全与技能培训体系',sol:'将岗位矩阵和安全要求交AI生成培训方案。AI设计：1)三类安全培训（施工/机房/数据）2)技能提升路径（按岗位能力模型）3)合规培训（招投标/廉洁）4)考核与证书管理。自动生成培训材料和考核标准。'}],tools:[{n:'AI达学AIDAX',d:'企业AI培训平台'},{n:'钉钉/飞书',d:'学习管理'},{n:'ChatGPT',d:'方案生成'},{n:'问卷星',d:'效果评估'}],tips:['大型项目培训覆盖安全+技能+合规','AI诊断非领导凭感觉','数据衡量效果非满意度','个性化路径提升ROI','培训与证书晋升挂钩']},
  mega_hr5: {cases:[{s:'场景：大型项目集团多项目协同效率低',sol:'将组织/项目/人力数据交AI诊断。AI发现：1)多个项目团队间资源调配不畅 2)职能部门与项目部汇报线冲突 3)考核标准不统一。建议：建立项目制矩阵管理、统一绩效考核框架、跨项目人才池。'}],tools:[{n:'飞书/钉钉',d:'协作数据分析'},{n:'ChatGPT',d:'诊断报告生成'},{n:'HR SaaS',d:'效能管理'},{n:'Power BI/Tableau',d:'效能看板'}],tips:['大型项目诊断关注矩阵管理和资源调配','数据说话非凭感觉','优化是持续过程非一次性','变革循序渐进','建立效能基线定期检查']},
// v39: 新岗位行业差异化内容覆写（财务/采购/法务 × 6行业 × 5门课）
  auto_fin1: {cases:[{s:'场景：整车厂编制N+3滚动预算，新车型项目研发投入大、量产爬坡期现金流承压',sol:'用AI搭建「车型项目预算+现金流」联动模型：按N+3滚动节奏输入各车型销量计划、研发投入、产能投资、单车成本曲线，AI测算量产爬坡期的资金缺口与融资需求，输出分车型盈亏平衡点与投资回报测算。'}],tools:[{n:'SAP/用友',d:'汽车行业财务主数据'},{n:'Wind',d:'行业与对标数据'},{n:'企业版AI',d:'车型预算建模'},{n:'Power BI',d:'滚动预算看板'}],tips:['整车预算按N+3滚动而非年度一次','车型项目预算要算到盈亏平衡','爬坡期现金流单独压力测试','单车成本曲线是预算关键假设','让AI做销量-成本敏感性分析']},
  auto_fin2: {cases:[{s:'场景：整车厂与供应商结算账期长、单据量大，每月应付对账工作量巨大',sol:'用AI+RPA方案：RPA抓取采购订单/收货单/发票→AI三单匹配（订单-收货-发票金额数量核对）→差异自动分类（单价差异/数量差异/税差）→生成对账差异报告推送应付会计处理。三单匹配从人工2天缩至20分钟。'}],tools:[{n:'RPA（影刀）',d:'应付单据抓取'},{n:'OCR+AI',d:'发票识别'},{n:'SAP',d:'采购与应付模块'},{n:'企业版AI',d:'差异智能分类'}],tips:['汽车供应链单据量大先定匹配规则','三单匹配差异要自动分类','与供应商对账周期固定化','AI匹配结果保留追溯路径','把常发差异沉淀为规则库']},
  auto_fin3: {cases:[{s:'场景：整车集团月度经营分析需覆盖单车收入、单车毛利、车型结构变化',sol:'让AI按「集团→品牌→车型」三层框架生成分析：AI汇总各工厂与品牌数据，识别单车毛利变动来自售价结构、原材料还是规模效应，对标竞品车型定价后输出问题与建议，附车型盈利矩阵。'}],tools:[{n:'Power BI',d:'车型盈利看板'},{n:'企业版AI',d:'经营分析报告'},{n:'Wind/行业数据',d:'竞品对标'},{n:'SAP',d:'单车成本数据'}],tips:['汽车分析核心是单车经济性','毛利变动先拆价-量-结构','对标竞品看定价与成本差距','新能源与燃油车分开分析','让AI输出车型盈利矩阵']},
  auto_fin4: {cases:[{s:'场景：新能源汽车购置税减免政策调整，影响公司售价策略与补贴申报',sol:'让AI解析新政：适用车型范围→减免额度与时限→申报流程→对售价策略的影响测算。结合公司在售车型清单，AI测算各车型税负变化与销量敏感性，输出定价与申报行动建议。'}],tools:[{n:'企业版AI',d:'汽车税收政策解析'},{n:'金税系统',d:'申报数据'},{n:'Wind',d:'行业政策跟踪'},{n:'飞书文档',d:'政策口径库'}],tips:['汽车税收政策变动直接影响定价','让AI测算税负变化对销量的传导','补贴申报材料按新政重检','双积分与碳交易纳入税费统筹','政策窗口期提前布局']},
  auto_fin5: {cases:[{s:'场景：整车厂审计发现部分经销商返利计算与支付存在异常波动',sol:'将经销商返利政策、销量数据、返利计算表与支付记录交AI核查：AI按政策规则重算每笔返利，识别多计/漏计/政策外支付样本，并分析返利支付时间与业绩达标的相关性异常，输出审计样本与访谈清单。'}],tools:[{n:'企业版AI',d:'返利合规核查'},{n:'SQL/BI工具',d:'返利全流程数据'},{n:'飞书多维表格',d:'审计底稿'},{n:'Power BI',d:'异常可视化'}],tips:['经销商返利是汽车行业舞弊高发区','让AI按政策规则全量重算返利','支付时间与业绩相关性要查','返利政策版本要逐一比对','审计发现驱动返利流程再造']},
  auto_legal1: {cases:[{s:'场景：整车厂与供应商签署开发协议，需审查技术规格、知产归属与缺陷责任',sol:'给AI一份零部件开发协议，按清单审查：技术规格与变更流程→知产归属（联合开发成果）→缺陷责任与召回分摊→保密与数据安全→量产供应义务→违约责任。AI输出风险条款与修改建议，重点审查召回责任分摊。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同生命周期'},{n:'北大法宝',d:'汽车法规'},{n:'飞书文档',d:'条款库'}],tips:['汽车开发协议先审知产归属','召回责任分摊是谈判核心','技术变更流程要清晰','让AI检查缺陷责任条款','数据安全条款覆盖车载数据']},
  auto_legal2: {cases:[{s:'场景：智能汽车数据安全管理规定更新，涉及数据出境与测绘合规',sol:'让AI解析新规：适用数据范围→数据处理义务→出境评估→测绘资质要求→违规后果，再映射公司智驾数据业务（采集/存储/出境），输出合规差距清单与整改行动。'}],tools:[{n:'企业版AI',d:'法规解析'},{n:'北大法宝/威科先行',d:'法规数据库'},{n:'飞书文档',d:'政策库'},{n:'行业合规报告',d:'行业实践'}],tips:['智驾数据先定数据分级','出境评估是当前重点','测绘资质要求要核验','让AI输出整改优先级','数据合规随新规持续更新']},
  auto_legal3: {cases:[{s:'场景：车企部署自动驾驶辅助系统（ADAS），需建立产品责任与合规框架',sol:'让AI从四步设计ADAS合规框架：盘点功能与风险场景→对照法规与标准（准入/召回/数据）→治理机制（功能安全/OTA审批/用户告知）→事故应急与责任预案，输出框架与责任归属矩阵。'}],tools:[{n:'企业版AI',d:'合规框架设计'},{n:'ISO 26262/ISO 21448',d:'功能安全标准'},{n:'飞书文档',d:'合规手册'},{n:'行业合规报告',d:'行业实践'}],tips:['ADAS合规先定功能安全基线','OTA升级要走审批流程','用户告知与免责条款要清晰','让AI输出事故应急流程','责任归属矩阵要明确']},
  auto_legal4: {cases:[{s:'场景：车企核心技术（电池/智驾）专利布局薄弱，且存在专利侵权风险',sol:'让AI做专利情报分析：梳理竞争对手专利布局→识别公司技术空白与侵权风险→设计专利挖掘与申请策略→建立FTO（自由实施）审查流程，输出分层布局方案。'}],tools:[{n:'企业版AI',d:'专利情报分析'},{n:'专利检索平台',d:'专利数据'},{n:'飞书文档',d:'知产台账'},{n:'行业报告',d:'技术趋势'}],tips:['先做竞对专利地图再谈布局','FTO审查在研发早期介入','让AI识别侵权高风险项','专利挖掘与研发项目绑定','布局按技术方向分层']},
  auto_legal5: {cases:[{s:'场景：车企面临供应商质量索赔纠纷，且需应对产品召回风险',sol:'将历史纠纷数据交AI分析：按纠纷类型（质量/交付/知产）归因，AI输出高风险供应商条款画像，设计「供应商索赔-召回分摊」应对流程与证据链标准，生成标准应对方案。'}],tools:[{n:'企业版AI',d:'纠纷数据分析'},{n:'合同管理系统',d:'条款画像'},{n:'飞书多维表格',d:'案件台账'},{n:'北大法宝',d:'裁判规则'}],tips:['汽车纠纷先做召回风险排查','让AI回溯高风险合同条款','供应商索赔证据链要标准','召回责任分摊要有预案','案件台账沉淀应对模板']},
  auto_po1: {cases:[{s:'场景：整车厂开发电池/芯片等关键零部件供应商，要求极高',sol:'给AI供应商信息，按「质量体系(VDA6.3)+技术能力+交付产能+成本竞争力+风险」五维评估：AI对照IATF16949/VDA6.3审核结果与量产供货记录打分，生成含产线审核项、PPAP要求的尽调清单与准入报告。'}],tools:[{n:'SAP Ariba',d:'供应商评估'},{n:'企查查/天眼查',d:'供应商风险'},{n:'企业版AI',d:'五维评估模型'},{n:'飞书多维表格',d:'供应商主数据'}],tips:['汽车零部件供应商先过VDA6.3审核','关键件供应商要审产线实况','PPAP文件包是准入硬门槛','芯片/电池供应商做双源规划','供应商绩效季度review']},
  auto_po2: {cases:[{s:'场景：整车厂新车型零部件寻源，多家供应商报价含模具费/工装费/单价，口径不一',sol:'把各供应商报价交给AI：拆分单价、模具分摊、工装折旧、爬坡成本与量纲假设（年产量/生命周期），统一换算为「单车件成本+项目总投资」的TCO口径，AI输出比价矩阵与平台化共用件建议。'}],tools:[{n:'企业版AI',d:'零部件TCO测算'},{n:'SAP',d:'BOM与采购数据'},{n:'飞书多维表格',d:'比价管理'},{n:'Power BI',d:'比价矩阵看板'}],tips:['零部件比价必须统一量纲假设','模具费按生命周期分摊','让AI建议平台化共用件','报价差异要追到成本明细','比价与BOM版本强关联']},
  auto_po3: {cases:[{s:'场景：整车厂核心芯片涨价3倍，供应商要求重新谈价，采购需系统性应对',sol:'让AI拆解芯片涨价归因（产能/代工/物流）并测算对公司单车成本的影响，再设计谈判组合拳：锁量锁价协议、第二供应商导入、芯片pin-to-pin替代方案评估、联合降本（简化外围电路），输出谈判剧本与长期降本路线。'}],tools:[{n:'企业版AI',d:'成本归因+谈判策略'},{n:'行业报告',d:'芯片行情'},{n:'SAP',d:'BOM成本数据'},{n:'飞书多维表格',d:'谈判记录'}],tips:['芯片谈判短期锁量锁价、长期替代','让AI评估pin-to-pin替代方案','涨价影响要量化到单车成本','联合降本要拉上研发','建立关键芯片风险台账']},
  auto_po4: {cases:[{s:'场景：整车厂采购涉及供应商数据交互（图纸/代码/测试数据），需防泄露与违规',sol:'让AI梳理汽车供应链数据安全要点：图纸与源代码分级管控、供应商数据交互的NDA与权限、跨境数据传输合规、质量数据完整性，输出采购数据安全制度与供应商数据审计方案。'}],tools:[{n:'企业版AI',d:'数据安全分析'},{n:'DLP工具',d:'数据防泄露'},{n:'飞书权限管理',d:'文档权限分级'},{n:'ISO27001/等保',d:'安全基线'}],tips:['汽车供应链数据按机密等级管控','NDA条款覆盖数据交互全链','跨境传输走合规评估','让AI定期审计供应商数据权限','质量数据防篡改要技术保障']},
  auto_po5: {cases:[{s:'场景：整车厂缺芯导致产线停产，需构建供应链韧性体系',sol:'用AI设计四层韧性体系：可视化（关键料库存与在途实时可见）→预警（芯片/电池供需失衡提前N周预警）→替代（替代料认证快速通道）→演练（断供情景桌面推演），输出韧性建设路线图与投资优先级。'}],tools:[{n:'SAP/用友',d:'供应链数据'},{n:'企业版AI',d:'韧性建模与预警'},{n:'帆软',d:'供应链看板'},{n:'飞书机器人',d:'断供预警通知'}],tips:['韧性建设从单点依赖盘点开始','预警要提前N周而非事发时','替代料认证流程要提速','断供情景定期桌面推演','韧性投入按停产损失排序']},
  cpg_fin1: {cases:[{s:'场景：快消集团编制预算，渠道费用与促销投入占比高，管理层要求预算绑定ROI',sol:'用AI搭建「渠道×品类」预算模型：输入各渠道历史投入产出与新品计划，AI按「费用率→动销→渠道ROI」测算预算分配，对低效渠道建议压减、对高增长渠道建议加码，输出分渠道分品类预算与ROI承诺表。'}],tools:[{n:'生意参谋/数据银行',d:'电商渠道数据'},{n:'金蝶/用友',d:'财务核算数据'},{n:'飞书多维表格',d:'渠道预算协同'},{n:'Power BI',d:'渠道ROI看板'}],tips:['快消预算核心是渠道费用效率','让AI绑定渠道ROI分配预算','促销费用按动销效果动态调整','新品预算单独建模型','渠道费用率对标行业']},
  cpg_fin2: {cases:[{s:'场景：快消企业经销商数量多、返利与费用结算频繁，每月对账工作量大',sol:'用AI+RPA方案：RPA抓取经销商订单/发货/收款数据→AI按「订单-发货-开票-收款」四流匹配→差异自动分类（退货/折让/在途）→生成经销商对账单与差异报告。经销商对账周期从月结15天缩至3天。'}],tools:[{n:'RPA（影刀）',d:'经销商数据抓取'},{n:'OCR+AI',d:'单据识别'},{n:'金蝶/用友',d:'分销模块'},{n:'企业版AI',d:'四流匹配分析'}],tips:['经销商对账先统一四流口径','退货与折让单独归类','对账单自动生成减少争议','差异分析驱动流程改进','把常见差异做成规则库']},
  cpg_fin3: {cases:[{s:'场景：快消集团月度经营分析要覆盖分渠道、分品类、分SKU的盈利表现',sol:'让AI按「集团→渠道→品类→SKU」框架生成分析报告：AI汇总各渠道数据，识别毛利下滑来自促销让利、渠道结构还是成本上涨，输出SKU级盈利矩阵与问题清单，附渠道调整建议。'}],tools:[{n:'生意参谋',d:'电商渠道数据'},{n:'Power BI',d:'SKU盈利看板'},{n:'企业版AI',d:'经营分析报告'},{n:'飞书多维表格',d:'数据协同'}],tips:['快消分析要下钻到SKU级','促销让利与渠道结构分开归因','让AI输出SKU盈利矩阵','渠道分析结合动销与库存','报告驱动SKU汰换决策']},
  cpg_fin4: {cases:[{s:'场景：直播电商税务稽查趋严，公司主播佣金与推广费用的税务处理存在合规风险',sol:'让AI梳理直播带货税务要点：主播佣金代扣代缴义务→推广费发票要求→跨平台结算的税源地判定→风险自查清单。再对照公司现有结算模式，AI标记不合规环节与整改建议。'}],tools:[{n:'企业版AI',d:'电商税务政策解析'},{n:'金税系统',d:'申报数据'},{n:'飞书文档',d:'政策口径库'},{n:'生意参谋',d:'渠道结算数据'}],tips:['直播佣金代扣义务要合规处理','推广费必须取得合规发票','跨平台结算注意税源地判定','让AI输出风险自查清单','新业态税务政策及时跟踪']},
  cpg_fin5: {cases:[{s:'场景：快消企业审计发现终端陈列费、进场费支出缺乏有效核验，疑似费用套取',sol:'将费用申请单、核销凭证、终端照片与销售数据交AI核查：AI用图像识别核验终端陈列照片的真实性与重复使用，交叉比对费用金额与终端动销数据，识别高费用低动销的异常终端，输出核查清单。'}],tools:[{n:'企业版AI',d:'费用核查+图像识别'},{n:'SQL/BI工具',d:'费用全流程数据'},{n:'飞书多维表格',d:'审计底稿'},{n:'Power BI',d:'异常终端可视化'}],tips:['快消费用舞弊重灾区是陈列费进场费','AI图像识别核验终端照片','费用与动销数据交叉验证','异常终端重点现场核查','核查结果反哺费用审批流程']},
  cpg_legal1: {cases:[{s:'场景：快消企业与经销商/电商平台签署合同，需审查渠道条款与广告合规',sol:'给AI一份渠道经销合同，按清单审查：渠道政策与返利条款→价格体系与乱价管控→广告宣传责任划分→产品质量与召回→数据与个人信息处理→违约责任。AI输出风险条款与修改建议。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同生命周期'},{n:'北大法宝',d:'广告法/消法'},{n:'飞书文档',d:'条款库'}],tips:['快消合同先审渠道返利条款','广告宣传责任划分要清晰','让AI对照广告法/消法检查','产品质量责任条款要对等','数据条款覆盖会员信息']},
  cpg_legal2: {cases:[{s:'场景：新《广告法》配套规定与直播营销规范更新，需评估合规影响',sol:'让AI解析新规：广告内容边界→直播营销责任主体→绝对化用语禁令→违法后果，再映射公司营销物料与直播流程，输出违规风险清单与物料自查整改方案。'}],tools:[{n:'企业版AI',d:'法规解析'},{n:'北大法宝',d:'法规数据库'},{n:'飞书文档',d:'政策库'},{n:'AI合规审查工具',d:'物料自动审查'}],tips:['营销物料先过绝对化用语自查','直播责任主体要明确','让AI批量审查存量物料','违法后果案例要学习','新品物料上线前必审']},
  cpg_legal3: {cases:[{s:'场景：快消企业用AI生成营销文案与客服话术，需防范虚假宣传与消保风险',sol:'让AI从四步建立营销AI治理：盘点AI应用（文案/客服/外呼）→评估风险（虚假宣传/骚扰/个人信息）→治理机制（内容审核/人工复核/用户同意）→应急预案，输出治理框架与审核清单。'}],tools:[{n:'企业版AI',d:'AI治理框架'},{n:'AI合规审查工具',d:'内容自动审核'},{n:'飞书文档',d:'合规手册'},{n:'消保合规清单',d:'监管要求'}],tips:['AI文案先过虚假宣传审核','营销触达要用户同意','让AI输出人工复核机制','投诉处理要闭环','治理框架覆盖全渠道']},
  cpg_legal4: {cases:[{s:'场景：快消品牌商标被抢注/仿冒，电商平台假冒产品泛滥',sol:'让AI设计品牌维权方案：建立商标/包装/产品图台账→监控抢注与仿冒信号（商标公告/平台链接）→评估各侵权线索胜率与维权路径（异议/无效/平台投诉/诉讼）→输出分级维权工作流与证据标准。'}],tools:[{n:'企业版AI',d:'商标风险分析'},{n:'商标检索平台',d:'商标数据'},{n:'电商维权平台',d:'侵权投诉'},{n:'飞书文档',d:'知产台账'}],tips:['品牌维权先建商标台账','让AI监控商标公告抢注','仿冒线索按平台分级处理','维权证据链要标准化','维权结果沉淀为策略库']},
  cpg_legal5: {cases:[{s:'场景：快消企业职业打假投诉与消费者纠纷上升',sol:'将投诉数据交AI分析：按投诉类型（标签/成分/广告）统计与归因，AI输出高风险标签与宣传用语画像，设计「标签合规自查+投诉应对SLA+证据链标准」一体化方案，减少重复投诉。'}],tools:[{n:'企业版AI',d:'投诉数据分析'},{n:'飞书多维表格',d:'案件台账'},{n:'北大法宝',d:'裁判规则'},{n:'标签合规工具',d:'标签自查'}],tips:['职业打假先做标签合规自查','让AI输出高风险用语画像','投诉应对要标准化','证据链覆盖生产到流通','整改要闭环验证']},
  cpg_po1: {cases:[{s:'场景：快消企业开发包材与原料供应商，需评估其产能与质量稳定性',sol:'给AI供应商信息，按「质量+交付+成本+创新+风险」五维评估：AI对照ISO9001/食品级认证（如涉及）与历史供货记录打分，生成含批次一致性、扩产能力、次级料源管控的尽调清单，输出准入报告。'}],tools:[{n:'企查查/天眼查',d:'供应商风险'},{n:'企业版AI',d:'五维评估模型'},{n:'飞书多维表格',d:'供应商主数据'},{n:'生意参谋',d:'原料行情'}],tips:['快消包材先审批次一致性','食品/日化接触材料查资质认证','供应商扩产能力要核验','次级料源与代工要透明','供应商品质月度评分']},
  cpg_po2: {cases:[{s:'场景：快消新品上市需采购包材，三家供应商报价含版费/起订量/交货期差异',sol:'把3份报价交给AI：拆分版费分摊、起订量影响、交货期与旺季产能保障，统一换算为「单位成本+版费+补货柔性」的综合口径，AI输出比价表与决策矩阵，标注旺季供应风险。'}],tools:[{n:'企业版AI',d:'报价口径换算'},{n:'飞书多维表格',d:'比价管理'},{n:'生意参谋',d:'原料行情'},{n:'金蝶/用友',d:'采购数据'}],tips:['快消包材比价看综合成本非单价','版费按预计用量分摊','交货期与旺季保障是隐形价值','让AI标注供应风险','新品首批与补货分开谈价']},
  cpg_po3: {cases:[{s:'场景：快消大促前原料供应商涨价，采购需谈判保住毛利',sol:'让AI基于成本构成拆解涨价归因，再设计谈判：以历史采购量与季度预测锁价、调整账期换价格、切换备选料源、优化包材规格降本，输出谈判剧本与保毛利方案，量化每步对毛利的影响。'}],tools:[{n:'企业版AI',d:'成本归因+谈判剧本'},{n:'生意参谋',d:'原料行情'},{n:'飞书多维表格',d:'谈判记录'},{n:'金蝶/用友',d:'历史采购价'}],tips:['大促备货期谈判要提前布局','让AI量化每步对毛利影响','锁价协议要约定量价挂钩','包材规格优化是降本杠杆','谈判结果反哺成本预算']},
  cpg_po4: {cases:[{s:'场景：快消采购涉及配方、供应商价格等敏感信息，且促销物料采购易滋生舞弊',sol:'让AI梳理快消采购合规要点：配方与价格数据分级、促销物料比价制度、供应商利益冲突申报、费用核销真实性核查，设计AI嵌入采购审批的检查规则（价格偏离预警/供应商集中度/审批绕过检测）。'}],tools:[{n:'企业版AI',d:'合规规则与舞弊检测'},{n:'DLP工具',d:'数据防泄露'},{n:'飞书多维表格',d:'审批与台账'},{n:'Power BI',d:'采购异常看板'}],tips:['促销物料是快消舞弊高发区','让AI做价格偏离自动预警','供应商集中度异常要核查','利益冲突申报要落地执行','采购审批AI预审人工终审']},
  cpg_po5: {cases:[{s:'场景：快消大促期间核心原料与包材供应紧张，需保障供应链稳定',sol:'用AI做产销协同预测：整合大促销量预测、BOM用量、供应商产能与备货周期，AI输出分物料备货计划与供应商产能锁定建议，对产能不足物料自动触发备选料源与替代方案。'}],tools:[{n:'金蝶/用友',d:'MRP与库存数据'},{n:'企业版AI',d:'产销协同预测'},{n:'飞书机器人',d:'供应预警'},{n:'生意参谋',d:'行情与动销'}],tips:['大促供应链要提前锁产能','预测偏差按品类分别校准','让AI自动匹配备选料源','供应商产能要真实可核','大促后复盘修正备货模型']},
  finance_fin1: {cases:[{s:'场景：券商财务部编制年度预算，监管净资本与流动性指标约束叠加，预算必须满足监管红线',sol:'用AI搭建「业务规模→收入→费用→净资本消耗」联动预算模型：先输入各条线业务计划，AI测算净资本充足率、流动性覆盖率等监管指标影响，对触及红线的业务线给出规模或资本补充建议，输出满足监管约束的预算版本。'}],tools:[{n:'企业版AI',d:'金融数据安全分析（必选）'},{n:'恒生/金证系统',d:'金融核心业务数据'},{n:'Wind',d:'市场与同业数据'},{n:'Power BI',d:'监管指标看板'}],tips:['金融预算先算监管指标再谈业务增长','净资本/流动性约束要内嵌模型','让AI做监管情景压力测试','业务线预算与资本占用联动','预算版本留痕以便监管解释']},
  finance_fin2: {cases:[{s:'场景：银行总行每月需向人行报送监管报表，子公司报送口径不一、返工频繁',sol:'设计「RPA抓取各分行数据→AI统一口径映射→自动校验勾稽关系→生成监管报表」流水线：AI把各分行字段映射到监管口径，自动检查表内平衡与跨期一致性，异常项生成说明清单，报送前人工复核高风险项。'}],tools:[{n:'RPA（金智维/艺赛旗）',d:'监管数据抓取'},{n:'企业版AI',d:'口径映射与校验'},{n:'恒生/用友',d:'核算系统'},{n:'帆软',d:'监管报送看板'}],tips:['监管口径先建字典再自动化','AI校验勾稽关系减少返工','报送前人工复核高风险科目','口径变更及时更新映射库','全程留痕应对监管检查']},
  finance_fin3: {cases:[{s:'场景：银行资负部月度经营分析需覆盖净息差、中收、资产质量，数据分散在多个系统',sol:'让AI按「概览→净息差拆解→中间业务收入→资产质量→资本与流动性→同业对标」框架生成分析报告：AI自动汇总各系统数据，识别NIM环比变动来自资产端收益率还是负债端成本，对标同业水平后输出问题与建议。'}],tools:[{n:'企业版AI',d:'金融经营分析'},{n:'Wind/聚源',d:'同业数据'},{n:'恒生系统',d:'资产负债数据'},{n:'Power BI',d:'净息差拆解看板'}],tips:['金融分析先抓净息差与资产质量','让AI拆解利差变动归因','对标同业看相对位置','流动性指标纳入常规监控','报告结论要落到经营动作']},
  finance_fin4: {cases:[{s:'场景：资管新规配套细则更新，公司资管产品税务处理与代扣代缴义务需重新评估',sol:'让AI解析新规细则：适用产品范围→增值税/所得税处理变化→代扣代缴义务→过渡期安排。再对照公司存量产品清单，AI标记需调整的产品与整改时限，输出税务合规行动清单。'}],tools:[{n:'企业版AI',d:'监管政策解析'},{n:'金税系统',d:'申报数据'},{n:'恒生系统',d:'资管产品数据'},{n:'飞书文档',d:'政策口径库'}],tips:['资管税务政策变化快需持续跟踪','让AI把新规义务转成检查清单','存量产品逐一映射新口径','代扣代缴义务不能遗漏','整改时限倒排计划']},
  finance_fin5: {cases:[{s:'场景：保险公司内审发现部分分支机构费用报销集中异常，疑似套取费用',sol:'将报销明细、审批链、供应商与员工数据交AI分析：AI发现特定城市报销笔数与金额显著偏高、同一供应商发票连号、审批人在对应时段密集审批等模式，输出高风险样本清单与访谈提纲，内审据此核查。'}],tools:[{n:'企业版AI',d:'反舞弊数据分析'},{n:'帆软',d:'费用分析看板'},{n:'SQL/BI工具',d:'报销全链路数据'},{n:'飞书多维表格',d:'审计底稿'}],tips:['金融反舞弊关注费用与采购两条线','AI全量扫描找模式再人工核查','发票连号/时间集中是强信号','审批链异常要一并分析','结果归档形成内控改进项']},
  finance_legal1: {cases:[{s:'场景：银行采购金融系统合同审查，需关注数据安全、监管合规与服务连续性',sol:'给AI一份系统采购合同，按清单审查：数据安全与保密条款→监管合规义务（数据本地化/外包报备）→服务可用性与连续性→责任限制与赔偿→合同终止后的数据处置→审计权。AI输出风险清单与修改建议。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同生命周期'},{n:'北大法宝',d:'监管规定'},{n:'飞书文档',d:'条款库'}],tips:['金融合同先过数据安全与外包合规','服务连续性条款要量化SLA','责任限制条款要审合理性','数据处置条款合同终止时生效','让AI对照监管规定逐条核']},
  finance_legal2: {cases:[{s:'场景：资管新规配套细则更新，需评估存量业务合规性',sol:'让AI解析细则：适用范围→过渡期安排→核心合规义务→处罚后果，再映射公司存量资管产品与业务流程，输出差距清单、整改优先级与时间表。'}],tools:[{n:'企业版AI',d:'监管政策解析'},{n:'北大法宝/威科先行',d:'法规数据库'},{n:'飞书文档',d:'政策库'},{n:'恒生系统',d:'产品数据'}],tips:['资管新规先吃透过渡期安排','存量产品逐一映射新规','让AI输出整改优先级','处罚后果要标红提醒','政策库保持实时更新']},
  finance_legal3: {cases:[{s:'场景：金融机构部署AI客服/风控模型，需满足算法备案与可解释性要求',sol:'让AI从四步设计金融AI治理：盘点AI应用（客服/风控/营销）→评估监管要求（算法备案/可解释性/公平性）→治理机制（模型评审/人工兜底/投诉渠道）→应急预案，输出治理框架与备案准备清单。'}],tools:[{n:'企业版AI',d:'AI治理框架'},{n:'监管合规工具',d:'算法备案流程'},{n:'飞书文档',d:'合规手册'},{n:'模型管理平台',d:'模型评审'}],tips:['金融AI先过算法备案关','风控模型可解释性必须满足','让AI输出人工兜底机制','投诉与救济渠道要畅通','治理框架随监管要求迭代']},
  finance_legal4: {cases:[{s:'场景：金融科技公司核心算法与系统知识产权保护不足',sol:'让AI设计金融科技知产保护方案：梳理可保护资产（算法/系统/数据产品）→选择保护方式（专利/软著/商业秘密）→设计开源合规审查流程→建立竞业与保密制度，输出分层保护策略。'}],tools:[{n:'企业版AI',d:'知产保护策略'},{n:'专利检索平台',d:'专利情报'},{n:'软著登记平台',d:'著作权登记'},{n:'飞书文档',d:'知产台账'}],tips:['算法保护优先商业秘密与专利组合','开源合规审查不能省','让AI梳理可保护资产清单','软著登记与代码版本绑定','知产台账定期盘点']},
  finance_legal5: {cases:[{s:'场景：银行信用卡纠纷与消保投诉上升，监管关注度高',sol:'将纠纷与投诉数据交AI分析：按投诉类型（计息/催收/营销）统计与归因，AI输出高风险业务环节画像，设计投诉处理SLA与证据链标准，生成监管应对口径与整改方案。'}],tools:[{n:'企业版AI',d:'投诉数据分析'},{n:'消保管理系统',d:'投诉台账'},{n:'飞书多维表格',d:'案件管理'},{n:'北大法宝',d:'监管处罚案例'}],tips:['消保投诉先分类归因','让AI对标监管处罚案例','投诉处理SLA要量化','证据链要满足监管调阅','整改方案闭环跟踪']},
  finance_po1: {cases:[{s:'场景：银行采购核心系统与软件服务，供应商需满足信息安全与监管要求',sol:'给AI供应商信息，按「金融资质+信息安全+交付能力+监管合规+持续经营」五维评估：AI对照等保三级/ISO27001/金融行业准入资质与历史实施案例打分，输出含数据安全审查项的尽调清单与准入报告。'}],tools:[{n:'企业版AI',d:'金融供应商评估'},{n:'企查查/天眼查',d:'供应商风险'},{n:'飞书多维表格',d:'供应商主数据'},{n:'等保合规检查',d:'安全基线'}],tips:['金融IT供应商先过信息安全关','监管准入资质是硬门槛','数据安全审查项必进尽调清单','供应商持续经营能力要评估','评估结果与采购决策联动']},
  finance_po2: {cases:[{s:'场景：银行采购云服务，三家云厂商报价含资源包/流量/增值服务，口径差异大',sol:'把3份云报价单交给AI：拆分计算/存储/带宽/增值服务明细，按「三年TCO+迁移成本+锁定风险」统一口径，AI输出总拥有成本对比与决策矩阵，标注续费涨价条款与退出成本等隐藏风险。'}],tools:[{n:'企业版AI',d:'云TCO测算'},{n:'飞书多维表格',d:'比价管理'},{n:'云厂商官网',d:'报价信息'},{n:'Power BI',d:'TCO对比看板'}],tips:['云采购按三年TCO比价而非首年','迁移成本与退出成本必须算','让AI标注续费与锁定条款','安全与合规要求写入招标','比价结果存证供审计']},
  finance_po3: {cases:[{s:'场景：银行续约核心软件license，厂商要涨价15%，采购需谈判',sol:'让AI基于使用情况与市场行情设计谈判：分析license利用率与冗余模块、测算自研/替换/降级方案的替代成本，设计谈判剧本——以利用率数据压价、以长期合同换折扣、以替代方案施压，输出谈判要点与底线。'}],tools:[{n:'企业版AI',d:'谈判策略+替代测算'},{n:'飞书多维表格',d:'谈判记录'},{n:'Gartner/行业报告',d:'软件市场行情'},{n:'内部系统',d:'license使用数据'}],tips:['谈判筹码来自利用率数据','替代成本测算增强底气','长期合同换折扣要算现值','让AI模拟对手可能的还价','谈判底线提前与业务对齐']},
  finance_po4: {cases:[{s:'场景：银行采购涉及客户数据处理的系统，需满足数据安全与外包监管要求',sol:'让AI梳理金融外包采购合规要点：外包风险分类→供应商准入与评估→数据安全协议→外包登记与监管报告，输出采购流程合规清单与合同必备条款（数据销毁、审计权、违约追责）。'}],tools:[{n:'企业版AI',d:'金融外包合规分析'},{n:'飞书文档',d:'合规条款库'},{n:'等保合规检查',d:'安全基线'},{n:'合同管理系统',d:'合同模板'}],tips:['金融外包先定风险分类再走采购','数据安全条款必须进合同','供应商审计权要明确保留','外包登记与监管报告不能漏','合规清单随监管政策更新']},
  finance_po5: {cases:[{s:'场景：银行关键系统依赖单一供应商，需构建供应链韧性',sol:'用AI设计供应商韧性体系：识别单点依赖清单（核心系统/云服务/安全设备）→评估替代供应商与切换成本→制定双源或预演切换方案→设置供应商经营风险监控（诉讼/股权/舆情），输出韧性提升路线图。'}],tools:[{n:'企业版AI',d:'依赖分析与风险评估'},{n:'企查查/天眼查',d:'供应商风险监控'},{n:'飞书多维表格',d:'依赖清单管理'},{n:'舆情监控工具',d:'供应商动态'}],tips:['先盘点单点依赖再谈韧性','替代方案要算切换成本','让AI持续监控供应商风险信号','关键系统定期做切换演练','韧性投入按风险优先级排序']},
  internet_fin1: {cases:[{s:'场景：互联网公司编制预算，业务线多、增长不确定性大，管理层要情景化预算',sol:'用AI搭建「业务线×情景」预算模型：按保守/基准/乐观三情景输入各业务线用户与收入假设，AI联动测算人员编制、市场费用、服务器成本与现金流，输出三情景预算包与关键假设敏感表。'}],tools:[{n:'企业版AI',d:'互联网预算建模'},{n:'帆软/Tableau',d:'经营看板'},{n:'飞书多维表格',d:'预算协同'},{n:'数据中台',d:'业务指标数据'}],tips:['互联网预算按情景化而非单点预测','关键假设要敏感性分析','人员与市场费用联动收入假设','亏损业务线单独评审','预算按月滚动review']},
  internet_fin2: {cases:[{s:'场景：互联网公司游戏流水与虚拟道具收入确认复杂，月底结账反复调整',sol:'让AI按收入准则梳理确认规则：游戏流水→道具消耗递延→渠道分成→退款预估，AI搭建收入确认模型自动计算递延与分成，生成收入确认底稿与调整说明，减少月底手工调账。'}],tools:[{n:'RPA+AI',d:'流水数据抓取与处理'},{n:'企业版AI',d:'收入确认模型'},{n:'用友/金蝶',d:'总账'},{n:'数据中台',d:'流水数据'}],tips:['互联网收入确认先定准准则口径','游戏道具递延按消耗模型','渠道分成与退款预估要参数化','让AI生成收入确认底稿','口径变更同步更新模型']},
  internet_fin3: {cases:[{s:'场景：互联网公司月度经营分析要覆盖分业务线收入、用户增长与单位经济模型',sol:'让AI按「集团→业务线→单位经济」框架生成报告：AI汇总各业务线收入与成本，计算LTV/CAC、毛利率、人效等指标，识别增长质量与盈利拐点，对标可比公司后输出问题与建议。'}],tools:[{n:'帆软/Tableau',d:'经营看板'},{n:'企业版AI',d:'经营分析报告'},{n:'数据中台',d:'业务指标数据'},{n:'飞书多维表格',d:'数据协同'}],tips:['互联网分析核心是单位经济模型','LTV/CAC与毛利率是必看指标','增长质量比增速更重要','让AI对标可比公司','报告要落到业务线行动']},
  internet_fin4: {cases:[{s:'场景：互联网公司跨境业务涉及多国增值税/销售税义务，税务合规压力大',sol:'让AI梳理目标市场税务要点：各国增值税/销售税起征点→注册义务→申报频率→发票要求，AI对照公司跨境收入结构标记需注册与申报的税区，输出多国税费成本测算与合规行动清单。'}],tools:[{n:'企业版AI',d:'跨境税务政策解析'},{n:'金税系统',d:'国内申报数据'},{n:'飞书文档',d:'政策口径库'},{n:'帆软',d:'多国税费看板'}],tips:['跨境税务先按国别建义务清单','起征点以下也要持续监控','让AI测算多国税费成本','申报日历统一管理','税务政策变化实时跟踪']},
  internet_fin5: {cases:[{s:'场景：互联网公司审计发现市场费用投放与供应商结算存在异常，疑似利益输送',sol:'将投放订单、代理商结算、流量效果数据交AI核查：AI分析代理商报价与市场均价偏离、结算量与真实效果（转化）不匹配、投放集中在特定审批人等模式，输出高风险样本与访谈清单。'}],tools:[{n:'企业版AI',d:'反舞弊数据分析'},{n:'SQL/BI工具',d:'投放全链路数据'},{n:'飞书多维表格',d:'审计底稿'},{n:'Power BI',d:'异常可视化'}],tips:['互联网舞弊高发区是流量采买','AI比对报价与效果双维度','结算量与转化率交叉验证','供应商集中度异常要查','审计结果反哺采购流程']},
  internet_legal1: {cases:[{s:'场景：互联网公司与广告主/代理商签署合同，需审查数据使用与责任条款',sol:'给AI一份广告服务合同，按清单审查：数据使用范围与合规→广告内容责任划分→效果数据口径与对账→平台免责条款→个人信息处理→违约责任。AI输出风险条款与修改建议，重点审查数据条款。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同生命周期'},{n:'北大法宝',d:'个保法/广告法'},{n:'飞书文档',d:'条款库'}],tips:['互联网合同先审数据使用条款','广告责任划分要清晰','让AI检查效果数据口径','个人信息处理要合规','免责条款要审查合理性']},
  internet_legal2: {cases:[{s:'场景：生成式AI服务管理新规出台，公司AI产品需做算法备案与内容安全评估',sol:'让AI解析新规：适用范围→算法备案义务→内容安全要求→用户权益保护→违规后果，再映射公司AI产品（对话/生成/推荐），输出备案准备清单与内容安全整改方案。'}],tools:[{n:'企业版AI',d:'法规解析'},{n:'北大法宝',d:'法规数据库'},{n:'算法备案平台',d:'备案流程'},{n:'内容安全工具',d:'AI内容审查'}],tips:['生成式AI先做算法备案','内容安全评估不能省','让AI输出备案材料清单','用户权益条款要落地','新规动态持续跟踪']},
  internet_legal3: {cases:[{s:'场景：互联网公司用AI做个性化推荐与内容生成，需建立平台AI治理体系',sol:'让AI从四步建立治理：盘点AI应用（推荐/审核/生成）→评估监管要求（算法备案/内容安全/未成年人保护）→治理机制（审核人机协同/算法透明度/申诉渠道）→应急预案，输出治理框架与职责分工。'}],tools:[{n:'企业版AI',d:'AI治理框架'},{n:'内容安全工具',d:'AI内容审查'},{n:'飞书文档',d:'合规手册'},{n:'算法备案平台',d:'备案管理'}],tips:['平台AI治理先过内容安全关','算法透明度要设计','让AI输出人机协同审核机制','未成年人保护要专项设计','治理框架随监管迭代']},
  internet_legal4: {cases:[{s:'场景：互联网公司开源代码使用不当，面临许可证合规风险',sol:'让AI做开源合规审查：扫描代码库开源组件与许可证→识别传染性许可证（GPL等）风险→建立许可证白名单与引入审批流程→生成合规报告与整改方案（替换/隔离/获得商业许可）。'}],tools:[{n:'企业版AI',d:'开源许可证分析'},{n:'SCA工具',d:'开源组件扫描'},{n:'飞书文档',d:'许可证白名单'},{n:'代码管理平台',d:'代码库扫描'}],tips:['开源合规先做全库扫描','传染性许可证是核心风险','让AI输出许可证白名单','引入审批流程要落地','合规报告定期生成']},
  internet_legal5: {cases:[{s:'场景：互联网公司用户投诉与监管处罚风险上升，涉及内容违规与用户权益',sol:'将投诉与处罚数据交AI分析：按类型（内容/用户权益/数据）归因，AI输出高风险业务环节画像，设计投诉处理SLA与证据链标准，生成监管应对口径与整改方案。'}],tools:[{n:'企业版AI',d:'投诉数据分析'},{n:'飞书多维表格',d:'案件台账'},{n:'北大法宝',d:'监管处罚案例'},{n:'内容审核工具',d:'违规监控'}],tips:['先分类归因再定整改','让AI对标监管处罚案例','投诉SLA要量化管理','证据链满足监管调阅','整改闭环跟踪']},
  internet_po1: {cases:[{s:'场景：互联网公司采购云资源与SaaS服务，供应商众多、合同与价格复杂',sol:'给AI供应商信息，按「技术能力+成本竞争力+安全合规+服务响应+风险」五维评估：AI对照等保/ISO27001认证、故障率记录与服务SLA打分，生成含定价结构拆解、迁移成本评估的尽调清单与准入报告。'}],tools:[{n:'企查查/天眼查',d:'供应商风险'},{n:'企业版AI',d:'五维评估模型'},{n:'飞书多维表格',d:'供应商主数据'},{n:'云厂商官网',d:'产品与价格'}],tips:['互联网供应商先过安全合规关','SLA条款要量化可索赔','让AI拆解供应商定价结构','供应商依赖度要评估','评估与续约决策联动']},
  internet_po2: {cases:[{s:'场景：互联网公司采购云服务，多家厂商报价含预留实例/按量/流量包，口径复杂',sol:'把各家云报价交给AI：拆分计算/存储/网络/增值服务，按「实际用量模型+三年TCO+迁移成本」统一测算，AI输出资源包最优组合与对比矩阵，标注跨云差价套利机会与锁定风险。'}],tools:[{n:'企业版AI',d:'云成本测算'},{n:'FinOps工具',d:'云成本优化'},{n:'飞书多维表格',d:'比价管理'},{n:'Power BI',d:'成本看板'}],tips:['云比价要基于真实用量模型','预留实例与按量混合优化','让AI找跨云差价套利机会','迁出成本与锁定风险要算','云成本月度FinOps复盘']},
  internet_po3: {cases:[{s:'场景：互联网公司CDN/带宽供应商续约涨价，采购需谈判',sol:'让AI基于流量数据与市场行情设计谈判：分析带宽用量趋势与峰值分布、测算自建/多CDN切换的替代成本，设计谈判剧本——以用量规模换折扣、以多CDN策略施压、以长期合同锁价，输出谈判要点与底线。'}],tools:[{n:'企业版AI',d:'谈判策略+替代测算'},{n:'飞书多维表格',d:'谈判记录'},{n:'行业报告',d:'CDN市场行情'},{n:'监控系统',d:'流量数据'}],tips:['谈判底气来自用量数据与替代方案','多CDN策略是核心筹码','长期合同锁价要算现值','让AI模拟对手还价','谈判后复盘优化成本模型']},
  internet_po4: {cases:[{s:'场景：互联网公司采购涉及用户数据的SaaS/外包服务，需符合个保法与数据安全要求',sol:'让AI梳理互联网采购数据合规要点：个人信息处理的最小必要原则→数据出境评估→供应商数据处理协议（DPA）→安全审计权，输出采购合规流程与合同必备条款，并对存量供应商做合规差距检查。'}],tools:[{n:'企业版AI',d:'数据合规分析'},{n:'飞书文档',d:'合规条款库'},{n:'DLP工具',d:'数据防泄露'},{n:'合同管理系统',d:'合同模板'}],tips:['涉及用户数据的采购先过合规评估','DPA条款必须覆盖处理全链','数据出境单独走评估流程','让AI定期检查存量供应商差距','合规清单随监管动态更新']},
  internet_po5: {cases:[{s:'场景：互联网公司核心服务依赖单一云厂商，需降低供应商锁定风险',sol:'用AI设计供应商韧性方案：盘点单点依赖（云/数据库/CDN）→评估多云/混合云迁移成本→设计故障切换预案→设置供应商服务可用性监控，输出降低锁定风险的路线图与分阶段迁移计划。'}],tools:[{n:'企业版AI',d:'依赖与迁移分析'},{n:'FinOps/监控工具',d:'可用性监控'},{n:'飞书多维表格',d:'依赖清单'},{n:'多云管理平台',d:'资源统一管理'}],tips:['降锁定先盘单点依赖','多云架构按业务分级推进','让AI测算迁移成本与收益','故障切换预案要演练','服务可用性SLA要监控']},
  mega_fin1: {cases:[{s:'场景：大型工程集团编制年度预算，项目全周期资金需求与两金（应收/存货）压降压力大',sol:'用AI搭建「项目全周期×资金计划」联动预算：按项目里程碑输入投资计划、回款节点、成本曲线，AI测算各季度资金缺口、融资需求与两金占用，输出分项目预算包与资金平衡方案。'}],tools:[{n:'用友/央企财务共享',d:'项目核算数据'},{n:'广联达',d:'工程成本数据'},{n:'企业版AI',d:'项目预算建模'},{n:'Power BI',d:'资金计划看板'}],tips:['工程预算要按项目全周期编制','资金计划与里程碑强绑定','两金压降指标分解到项目','让AI做资金缺口压力测试','预算与投标报价联动']},
  mega_fin2: {cases:[{s:'场景：工程集团每月与分包商、供应商对账，结算单据多、争议频繁',sol:'用AI+RPA方案：RPA抓取合同/计量单/结算单→AI按「合同-计量-结算-支付」四流匹配→差异自动分类（计量争议/单价差/税差）→生成对账报告与争议清单，重点争议项自动推送给商务人员处理。'}],tools:[{n:'RPA（影刀）',d:'结算数据抓取'},{n:'OCR+AI',d:'单据识别'},{n:'用友/广联达',d:'工程结算模块'},{n:'企业版AI',d:'差异智能分类'}],tips:['工程对账先统一合同-计量口径','计量争议单独跟踪处理','让AI自动分类差异类型','对账结果与支付计划联动','结算争议台账月度复盘']},
  mega_fin3: {cases:[{s:'场景：工程集团月度经营分析要覆盖各项目毛利率、进度与资金占用',sol:'让AI按「集团→板块→项目」三层框架生成报告：AI汇总各项目产值、成本、收款数据，识别项目毛利偏差来自变更索赔、材料涨价还是进度滞后，输出项目风险清单与改进建议，附毛利-进度矩阵。'}],tools:[{n:'用友',d:'项目核算数据'},{n:'广联达',d:'工程进度成本'},{n:'Power BI',d:'项目盈利看板'},{n:'企业版AI',d:'经营分析报告'}],tips:['工程项目分析要盯毛利与资金双线','变更索赔对毛利影响单独归因','让AI输出项目风险矩阵','进度-成本-收款三联动分析','重点项目月度专项review']},
  mega_fin4: {cases:[{s:'场景：工程集团承接政府项目，涉及增值税简易计税与一般计税选择、预缴规则',sol:'让AI梳理工程项目计税要点：简易/一般计税适用条件→异地预缴规则→甲供材处理→发票要求，AI对照公司在建项目清单标记计税方式选择与预缴义务，输出税务合规与筹划建议。'}],tools:[{n:'企业版AI',d:'工程税务政策解析'},{n:'金税系统',d:'申报与预缴数据'},{n:'用友',d:'项目核算数据'},{n:'飞书文档',d:'政策口径库'}],tips:['工程计税方式选择影响利润','异地预缴义务不能遗漏','甲供材处理要单独确认','让AI输出分项目计税清单','税务筹划守住合规底线']},
  mega_fin5: {cases:[{s:'场景：工程集团审计发现部分项目采购分包价格偏高，疑似关联交易与围标',sol:'将招标记录、分包合同、供应商关联信息交AI分析：AI识别投标方关联网络、中标价与市场价偏离、合同拆分规避审批等模式，输出围标串标嫌疑样本与访谈提纲。'}],tools:[{n:'企业版AI',d:'招采反舞弊分析'},{n:'SQL/BI工具',d:'招采全链路数据'},{n:'飞书多维表格',d:'审计底稿'},{n:'Power BI',d:'关联网络可视化'}],tips:['工程舞弊重灾区是招采与分包','AI构建供应商关联网络','中标价与市场价偏离要核查','合同拆分规避审批要识别','审计结果反哺招采制度']},
  mega_legal1: {cases:[{s:'场景：工程集团EPC总承包合同审查，需关注工期、变更与结算条款',sol:'给AI一份EPC合同，按清单审查：工期与延误责任→变更与签证流程→结算与付款节点→质保与缺陷责任→不可抗力→争议解决，AI输出风险条款与修改建议，重点审查变更签证与结算风险。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同生命周期'},{n:'广联达',d:'工程造价数据'},{n:'飞书文档',d:'条款库'}],tips:['EPC合同先审变更签证流程','结算条款要可执行','工期延误责任要约定清晰','让AI检查质保与缺陷责任','争议解决条款要审']},
  mega_legal2: {cases:[{s:'场景：工程项目招投标法规更新，集团投标合规风险需重新评估',sol:'让AI解析新规：招标范围与方式→围标串标认定→投标合规要求→违法后果，再映射集团投标流程与制度，输出合规差距清单、整改方案与投标自查清单。'}],tools:[{n:'企业版AI',d:'法规解析'},{n:'北大法宝',d:'法规数据库'},{n:'飞书文档',d:'政策库'},{n:'电子招标平台',d:'招投标数据'}],tips:['投标合规先过围标串标红线','让AI输出投标自查清单','法规更新及时同步项目部','违法后果案例要学习','制度修订要闭环']},
  mega_legal3: {cases:[{s:'场景：大型项目集团推行数字化与AI应用（BIM/智能工地），需建立合规框架',sol:'让AI从四步建立数字化合规框架：盘点数字化/AI应用场景→评估合规风险（数据安全/招采合规/农民工权益）→治理机制（权限/审计/人工复核）→应急预案，输出框架与责任矩阵。'}],tools:[{n:'企业版AI',d:'合规框架设计'},{n:'等保合规',d:'数据安全基线'},{n:'飞书文档',d:'合规手册'},{n:'行业合规报告',d:'行业实践'}],tips:['数字化合规先做风险盘点','数据安全是首道红线','让AI输出权限与审计机制','农民工权益条款要覆盖','框架随业务扩展迭代']},
  mega_legal4: {cases:[{s:'场景：工程集团技术创新成果（施工工法/软件系统）缺乏系统保护',sol:'让AI设计工程知产保护方案：梳理可保护成果（工法/专利/软著/商业秘密）→选择保护方式→建立成果申报与奖励机制→防范技术泄密（核心技术人员管理），输出分层保护策略。'}],tools:[{n:'企业版AI',d:'知产保护策略'},{n:'专利检索平台',d:'专利情报'},{n:'软著登记平台',d:'著作权登记'},{n:'飞书文档',d:'知产台账'}],tips:['工法成果优先专利与软著','让AI梳理可保护成果清单','核心技术人员要重点管理','成果申报与激励挂钩','知产台账定期盘点']},
  mega_legal5: {cases:[{s:'场景：工程项目纠纷集中于结算争议与农民工工资，涉诉风险高',sol:'将历史纠纷数据交AI分析：按类型（结算/质量/劳务）归因，AI输出高风险合同条款与项目环节画像，设计「结算争议预防+劳务合规管理」方案与标准应对流程。'}],tools:[{n:'企业版AI',d:'纠纷数据分析'},{n:'合同管理系统',d:'条款画像'},{n:'飞书多维表格',d:'案件台账'},{n:'北大法宝',d:'裁判规则'}],tips:['工程纠纷先盯结算争议','劳务合规要专项管理','让AI回溯高风险合同条款','结算资料要完整留痕','案件台账沉淀应对模板']},
  mega_po1: {cases:[{s:'场景：工程集团采购钢材/水泥等大宗物资与设备，供应商需满足资质与业绩要求',sol:'给AI供应商信息，按「资质+业绩+质量+价格+风险」五维评估：AI对照行业资质（如建筑业企业资质/生产许可）、同类工程业绩、质量体系打分，生成含履约能力核验、涉诉风险检查的尽调清单与准入报告。'}],tools:[{n:'企查查/天眼查',d:'供应商涉诉与风险'},{n:'企业版AI',d:'五维评估模型'},{n:'广联达',d:'建材价格与行情'},{n:'飞书多维表格',d:'供应商主数据'}],tips:['工程供应商先核资质与业绩','涉诉与被执行记录必查','大宗物资看行情与锁价能力','让AI输出履约能力评估','供应商准入与黑名单联动']},
  mega_po2: {cases:[{s:'场景：工程项目钢材采购，多家供应商报价含运费/账期/垫资条件差异',sol:'把报价交给AI：统一换算为「到工地含税价+资金占用成本+供应保障」的TCO口径，AI输出比价表与决策矩阵，标注垫资条件与账期成本、供应保障风险，结合行情给出采购时点建议。'}],tools:[{n:'广联达',d:'建材行情'},{n:'企业版AI',d:'报价口径换算'},{n:'飞书多维表格',d:'比价管理'},{n:'用友',d:'采购数据'}],tips:['工程大宗比价先统一到工地口径','垫资与账期成本要量化','让AI结合行情给采购时点建议','供应保障与价格要平衡','比价留痕满足审计要求']},
  mega_po3: {cases:[{s:'场景：工程集团与钢材供应商谈年度集采协议，需锁定价格与供应量',sol:'让AI基于行情趋势与项目需求设计谈判：测算年度需求量与分月锁量节奏、设计价格联动机制（基准价+浮动）、供应商产能与运输保障，输出集采谈判剧本与价格调整条款方案，量化锁价收益。'}],tools:[{n:'广联达',d:'建材行情'},{n:'企业版AI',d:'集采谈判策略'},{n:'飞书多维表格',d:'谈判记录'},{n:'用友',d:'历史采购价'}],tips:['集采谈判先定价格联动机制','锁量节奏匹配项目进度','让AI测算锁价收益与风险','运输与供应保障写入协议','集采协议月度review']},
  mega_po4: {cases:[{s:'场景：工程集团采购需严格执行招投标法规，防止围标串标与利益输送',sol:'让AI梳理工程采购合规要点：招标范围与方式选择→围标串标识别信号（投标关联/报价规律/人员交叉）→评标规范→廉洁纪律，设计AI辅助审查规则：投标人关联网络检测、报价异常分析、审批链监控。'}],tools:[{n:'企业版AI',d:'招采合规与舞弊检测'},{n:'Power BI',d:'关联网络可视化'},{n:'飞书多维表格',d:'招采台账'},{n:'电子招标平台',d:'招投标数据'}],tips:['工程招采先过法规红线清单','让AI检测投标人关联网络','报价异常模式要自动预警','评标过程留痕防争议','廉洁纪律与制度双保障']},
  mega_po5: {cases:[{s:'场景：大型工程项目物资供应波动大，需保障关键物资不断供',sol:'用AI做项目物资保障模型：整合施工进度计划、物资需求清单（BOM）、供应商产能与在途库存，AI输出分阶段备货计划与缺料预警，对长周期物资提前锁定产能，对应急物资建立快速采购通道。'}],tools:[{n:'广联达',d:'施工进度与物资'},{n:'用友',d:'库存与采购数据'},{n:'企业版AI',d:'物资保障模型'},{n:'飞书机器人',d:'缺料预警'}],tips:['物资计划与施工进度强绑定','长周期物资提前锁产能','让AI分阶段输出备货计划','应急采购通道要预建','物资保障月度复盘优化']},
  mfg_fin1: {cases:[{s:'场景：制造集团编制下一年度预算，产线技改与新建产能投入大，管理层要求预算必须体现产能利用率与设备投资回报',sol:'用AI搭建「订单预测→产能负荷→设备投资→三表」联动预算模型：先让AI按历史订单与在手订单预测各产线产量，再结合设备折旧与技改计划测算投资回报率，输出分产线预算与敏感性分析。重点看产能利用率的预算假设是否与技改节奏匹配。'}],tools:[{n:'用友/金蝶ERP',d:'制造业预算与核算主数据'},{n:'帆软FineBI',d:'制造业经营分析看板'},{n:'企业版AI',d:'财务数据安全分析（必选）'},{n:'Power BI',d:'预算预测模型可视化'},{n:'银行回单OCR',d:'流水自动识别对账'}],tips:['制造业预算必须先算清产能负荷再定投资','设备技改预算要附投资回收期测算','研发费用加计扣除预算单独建账','让AI按「订单-产能-资金」联动推演','预算差异分析按月滚动更新']},
  mfg_fin2: {cases:[{s:'场景：制造集团每月银行对账耗时3天，子公司账户多、流水格式各异',sol:'用AI+RPA方案：RPA抓取各银行流水→AI按账户/金额/日期三要素自动匹配账面记录→无法匹配的自动分类（未达账项/跨期/差错）→生成差异清单推送会计复核。匹配规则沉淀为模板后，月结时间从3天缩至半天。'}],tools:[{n:'RPA（影刀/实在RPA）',d:'银行流水抓取'},{n:'OCR+AI',d:'回单/发票识别'},{n:'用友/金蝶',d:'总账与银行模块'},{n:'企业版AI',d:'对账差异智能分析'}],tips:['先统一各银行流水格式再喂AI','未达账项自动归类而非全部人工看','AI匹配结果保留审计轨迹','每月复核AI误匹配率并优化规则','把对账模板沉淀为团队资产']},
  mfg_fin3: {cases:[{s:'场景：集团CFO要一份各工厂月度经营分析报告，业务口径散落在ERP和Excel',sol:'让AI按「集团概览→分厂经营→料工费成本→毛利变动归因→现金流→风险提示」框架自动汇总：先清洗ERP导出数据，AI识别毛利波动来自原料涨价还是工时效率，输出管理层关注的问题清单，附改进建议。报告从3天缩至2小时。'}],tools:[{n:'帆软FineBI',d:'制造经营看板'},{n:'Power BI',d:'分厂对比分析'},{n:'企业版AI',d:'经营分析报告生成'},{n:'飞书多维表格',d:'数据协同汇总'}],tips:['制造业经营分析先抓料工费三大成本','毛利归因要区分量差与价差','让AI对标行业毛利率水平','分析结论必须落到可执行动作','报告模板按月沉淀优化']},
  mfg_fin4: {cases:[{s:'场景：制造企业研发费用加计扣除新政出台，财务担心申报口径不合规',sol:'上传新政原文让AI梳理：适用条件→可归集费用范围→辅助账要求→申报时限。再对照公司研发项目立项、工时分配、材料领用记录，AI输出申报口径核对清单和风险点，财务据此补充辅助账后申报。'}],tools:[{n:'企业版AI',d:'税务政策解析'},{n:'金税系统',d:'发票与申报数据'},{n:'用友/金蝶',d:'研发辅助账'},{n:'飞书文档',d:'政策口径库'}],tips:['研发费用归集口径随政策动态更新','让AI把政策义务转成检查清单','辅助账与项目立项必须逻辑一致','税务风险扫描按季度执行','新政解读先看生效时间与适用边界']},
  mfg_fin5: {cases:[{s:'场景：集团审计部收到举报称某工厂采购部门与供应商串通抬价，需快速核查',sol:'将采购订单、入库单、发票与供应商数据交AI做关联分析：AI识别该供应商报价持续高于市场均价、订单集中在特定采购员、验收环节无质检记录等异常信号，输出重点审计样本与访谈提纲，审计组据此深挖取证。'}],tools:[{n:'企业版AI',d:'审计数据分析'},{n:'SQL+BI工具',d:'采购全链路数据'},{n:'飞书多维表格',d:'审计底稿协同'},{n:'Power BI',d:'异常可视化'}],tips:['制造业舞弊高发区是采购与废料处置','让AI做全量扫描再人工聚焦','异常信号要交叉验证证据链','审计底稿保留AI分析轨迹','内控诊断覆盖招采-验收-付款闭环']},
  mfg_legal1: {cases:[{s:'场景：制造企业设备采购合同审查，需关注验收标准、质保与违约责任',sol:'给AI一份设备采购合同，让它按「对己方不利条款」清单逐项审查：验收标准是否明确→质保期与质保范围→违约责任是否对等→付款节点与验收挂钩→知识产权归属→争议解决。AI输出风险条款清单与修改建议文本。'}],tools:[{n:'企业版AI',d:'合同风险审查'},{n:'合同管理系统',d:'合同全生命周期'},{n:'飞书文档',d:'条款库'},{n:'企查查',d:'对方资信'}],tips:['设备采购先定验收标准再谈付款','质保条款要覆盖隐蔽瑕疵','让AI检查违约责任对等性','知产归属条款不能漏','修改建议要可直接回填']},
  mfg_legal2: {cases:[{s:'场景：制造业新《设备更新改造》相关政策出台，需评估对公司业务影响',sol:'让AI解析政策原文：适用范围→核心义务→支持措施→违规后果→生效时间，再映射公司业务场景（设备采购/技术改造/出口），输出合规差距清单与行动建议。'}],tools:[{n:'企业版AI',d:'法规解析'},{n:'北大法宝/威科先行',d:'法规数据库'},{n:'飞书文档',d:'政策库'},{n:'行业合规报告',d:'行业实践'}],tips:['先让AI梳理政策义务清单','业务映射要逐条对照','让AI标注影响程度与优先级','生效时间与过渡期要盯住','政策库按月更新']},
  mfg_legal3: {cases:[{s:'场景：制造企业引入AI质检/排产系统，需建立AI治理与合规框架',sol:'让AI从四步起草《制造AI合规手册》：盘点AI应用场景→评估风险（质量事故/数据泄露/算法偏见）→治理措施（人工复核/责任归属/数据隔离）→应急预案，输出框架与各部门职责分工。'}],tools:[{n:'企业版AI',d:'AI治理框架设计'},{n:'ISO/IEC 42001',d:'AI管理体系标准'},{n:'飞书文档',d:'合规手册'},{n:'等保合规',d:'数据安全基线'}],tips:['AI质检/排产要先做风险分级','人工复核机制必须设计','让AI输出责任归属矩阵','应急预案覆盖AI失效场景','治理框架随业务扩展迭代']},
  mfg_legal4: {cases:[{s:'场景：制造企业核心技术秘密（工艺配方/图纸）疑似被离职员工带走',sol:'让AI设计商业秘密保护方案：梳理核心秘密清单与密级→评估现有保密措施（NDA/权限/日志）→设计离职管控流程（交接/脱密期/竞业限制）→准备侵权维权证据链（接触记录/比对报告），输出保护与维权行动方案。'}],tools:[{n:'企业版AI',d:'商业秘密保护方案'},{n:'专利检索平台',d:'专利情报'},{n:'飞书权限管理',d:'涉密文档管控'},{n:'DLP工具',d:'数据防泄露'}],tips:['商业秘密先建密级清单再谈保护','让AI梳理接触记录证据链','离职脱密与竞业要流程化','维权证据要可追溯','保护措施定期审计']},
  mfg_legal5: {cases:[{s:'场景：制造企业产品质量纠纷频发，涉及客户索赔与供应商追偿',sol:'将历史纠纷数据交AI分析：按纠纷类型（质量/交付/价格）统计原因与结果，AI输出高风险合同条款画像（模糊验收/无限连带），设计「客户索赔-供应商追偿」证据链管理流程与标准应对方案。'}],tools:[{n:'企业版AI',d:'纠纷数据分析'},{n:'合同管理系统',d:'条款画像'},{n:'飞书多维表格',d:'案件台账'},{n:'北大法宝',d:'裁判规则'}],tips:['纠纷数据先分类再找共性','让AI回溯高风险合同条款','质量纠纷证据链要标准化工单','客户-供应商两端追偿衔接','案件台账沉淀应对模板']},
  mfg_po1: {cases:[{s:'场景：制造工厂开发关键原材料供应商，需评估其质量体系与交付能力',sol:'给AI供应商信息（规模/客户/认证/产线），按「质量(Q)+交付(D)+成本(C)+技术(T)+风险(R)」五维评估：AI对照IATF16949/ISO9001认证与历史供货记录打分，生成尽调问题清单（含产线负荷、批次追溯、次级供应商管控），输出准入评估报告。'}],tools:[{n:'SAP Ariba',d:'供应商门户与评估'},{n:'企查查/天眼查',d:'供应商工商风险'},{n:'企业版AI',d:'五维评估模型'},{n:'飞书多维表格',d:'供应商主数据'}],tips:['制造业供应商先过质量体系关','五维评分权重按物料风险调整','尽调问题清单让AI按类目生成','批次追溯能力是准入硬门槛','供应商主数据要持续更新']},
  mfg_po2: {cases:[{s:'场景：工厂采购钢材/塑胶原料，三家供应商报价口径不一（含税/不含税、运费、账期差异）',sol:'把3份报价单交给AI：提取单价/税点/运费/账期/最小起订量，统一换算为「到厂含税价+资金成本」的TCO口径，AI输出比价表与决策矩阵，标注每家的隐藏成本与议价空间。'}],tools:[{n:'企业版AI',d:'报价口径换算'},{n:'飞书多维表格',d:'比价管理'},{n:'生意参谋(大宗行情)',d:'原料价格跟踪'},{n:'SAP',d:'采购订单数据'}],tips:['大宗采购先统一TCO口径再比价','账期与资金成本要量化进比价','让AI标注隐藏成本与议价空间','行情波动期缩短询价周期','比价记录留痕供审计']},
  mfg_po3: {cases:[{s:'场景：工厂核心原料涨价20%，供应商坚持提价，采购需准备谈判',sol:'让AI基于成本构成拆解涨价归因：原料成本/人工/能源/运费各占多少，判断涨价合理性；再设计谈判剧本——压价空间（剔除不合理部分）、让步底线（锁量换价/账期调整）、替代方案（二供导入/配方优化），输出谈判要点卡。'}],tools:[{n:'企业版AI',d:'成本归因+谈判剧本'},{n:'生意参谋/大宗行情',d:'原料价格趋势'},{n:'飞书多维表格',d:'谈判记录'},{n:'SAP',d:'历史采购价'}],tips:['谈判前先让AI拆解涨价归因','压价要有数据支撑而非硬压','准备锁量换价等替代筹码','二供导入是长期博弈筹码','谈判结果复盘沉淀话术库']},
  mfg_po4: {cases:[{s:'场景：制造企业采购数据涉及图纸、配方等商业秘密，需防止泄露',sol:'让AI梳理采购场景敏感数据清单（图纸/BOM/配方/价格），设计分级脱敏方案：图纸按需可见、BOM加密存储、价格数据权限分级，输出数据安全制度与审批流程建议，并让AI定期扫描共享盘敏感文件。'}],tools:[{n:'企业版AI',d:'敏感数据识别'},{n:'DLP工具',d:'数据防泄露'},{n:'飞书权限管理',d:'文档权限分级'},{n:'等保合规检查',d:'安全基线'}],tips:['采购数据先分级再谈共享','图纸/配方按需最小可见','价格数据权限要独立审计','让AI定期扫描敏感文件外泄','安全制度要落到审批流程']},
  mfg_po5: {cases:[{s:'场景：制造工厂关键物料安全库存常被突破，断供风险高',sol:'用AI搭建需求预测+安全库存模型：整合历史用量、BOM推算、在手订单与供应商交期，AI输出分物料预测区间与动态安全库存建议，对预测外需求波动自动预警，供应链团队据此提前锁量。'}],tools:[{n:'SAP/用友',d:'MRP与库存数据'},{n:'企业版AI',d:'需求预测模型'},{n:'帆软',d:'库存看板'},{n:'飞书机器人',d:'断供预警通知'}],tips:['预测先分物料特性（长周期/易波动）','安全库存随交期与波动动态调','AI预警要分级触发动作','供应商交期数据要真实采集','预测偏差按月复盘修正']},
};

// ==================== PPT SLIDE GENERATOR ====================
function pptFig(type) {
  const figs = {
    cover:`<svg class="ppt-fig" viewBox="0 0 420 130" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="130" rx="16" fill="#0f3460"/><circle cx="70" cy="65" r="34" fill="#4361ee"/><text x="70" y="75" font-size="28" fill="#fff" text-anchor="middle" font-family="sans-serif" font-weight="700">AI</text><rect x="130" y="44" width="250" height="14" rx="7" fill="#748ffc"/><rect x="130" y="72" width="180" height="10" rx="5" fill="#5a78d8"/><circle cx="384" cy="28" r="6" fill="#ffd866"/></svg>`,
    objectives:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#eef2ff"/><rect x="30" y="28" width="20" height="20" rx="5" fill="#4361ee"/><path d="M34 38 l4 4 l8 -9" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><rect x="62" y="32" width="200" height="12" rx="6" fill="#c7d2fe"/><rect x="30" y="68" width="20" height="20" rx="5" fill="#4361ee"/><path d="M34 78 l4 4 l8 -9" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/><rect x="62" y="72" width="150" height="12" rx="6" fill="#c7d2fe"/></svg>`,
    concept:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#f8f9ff"/><circle cx="210" cy="54" r="34" fill="#ffd866"/><path d="M196 80 q14 18 28 0" stroke="#caa400" stroke-width="3" fill="none"/><rect x="200" y="82" width="20" height="14" rx="3" fill="#9aa0b5"/><path d="M182 30 l-20 -14 M238 30 l20 -14" stroke="#748ffc" stroke-width="3"/></svg>`,
    steps:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#16213e"/><rect x="22" y="46" width="66" height="28" rx="8" fill="#4361ee"/><path d="M90 60 h20" stroke="#fff" stroke-width="3"/><rect x="112" y="46" width="66" height="28" rx="8" fill="#5a78d8"/><path d="M180 60 h20" stroke="#fff" stroke-width="3"/><rect x="202" y="46" width="66" height="28" rx="8" fill="#748ffc"/><path d="M270 60 h20" stroke="#fff" stroke-width="3"/><rect x="292" y="46" width="66" height="28" rx="8" fill="#a5b4fc"/></svg>`,
    scenario:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#eef2ff"/><rect x="24" y="26" width="172" height="34" rx="14" fill="#c7d2fe"/><rect x="224" y="64" width="172" height="34" rx="14" fill="#4361ee"/><path d="M62 60 l-14 16 l26 0 z" fill="#c7d2fe"/><path d="M378 64 l14 16 l-26 0 z" fill="#4361ee"/><circle cx="372" cy="38" r="11" fill="#a5b4fc"/></svg>`,
    output:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#f8f9ff"/><rect x="150" y="18" width="120" height="86" rx="8" fill="#fff" stroke="#4361ee" stroke-width="2"/><rect x="166" y="34" width="88" height="8" rx="4" fill="#4361ee"/><rect x="166" y="50" width="88" height="6" rx="3" fill="#c7d2fe"/><rect x="166" y="64" width="64" height="6" rx="3" fill="#c7d2fe"/><rect x="166" y="78" width="80" height="6" rx="3" fill="#c7d2fe"/></svg>`,
    pitfall:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#fff7ed"/><path d="M210 24 l54 94 h-108 z" fill="#f59e0b"/><rect x="204" y="48" width="12" height="40" rx="4" fill="#fff"/><circle cx="210" cy="98" r="6" fill="#fff"/></svg>`,
    summary:`<svg class="ppt-fig" viewBox="0 0 420 120" xmlns="http://www.w3.org/2000/svg"><rect width="420" height="120" rx="14" fill="#0f3460"/><path d="M180 36 h60 v22 a30 30 0 0 1 -60 0 z" fill="#ffd866"/><rect x="204" y="58" width="12" height="20" fill="#ffd866"/><rect x="184" y="78" width="52" height="12" rx="4" fill="#ffd866"/><path d="M180 40 q-22 0 -22 18" stroke="#ffd866" stroke-width="4" fill="none"/><path d="M240 40 q22 0 22 18" stroke="#ffd866" stroke-width="4" fill="none"/></svg>`
  };
  return figs[type] || '';
}
const CHAP_LABEL = {cover:'封面', content:'学习目标', accent:'核心概念', dark:'实操方法', scenario:'场景演示', output:'产出展示', pitfall:'难点误区', summary:'小结'};

function alignSegs(notes, blocks) {
  if (!notes) return [];
  const sents = splitChineseSentences(notes);
  if (!blocks || !blocks.length) return sents.map(t => ({text:t, bid:-1}));
  return sents.map((t, i) => ({text:t, bid: blocks[Math.min(i, blocks.length-1)].bid}));
}

function getPPTSlides(courseId, courseTitle, courseDesc) {
  const c = getAdaptedContent(courseId);
  if (!c) return [];
  const al = c._adaptLevel || {level:'intermediate', score:60};
  const slides = [];
  const finalize = (type, title, blocks, notes, chapter, figType) => {
    blocks.forEach((b, i) => { if (b.bid === undefined) b.bid = i; });
    const FIG_MAP = {content:'objectives', accent:'concept', dark:'steps', cover:'cover', scenario:'scenario', pitfall:'pitfall', summary:'summary'};
    return {type, title, blocks, notes, segs:alignSegs(notes, blocks), chapter: chapter || type, fig: pptFig(figType || FIG_MAP[type] || type)};
  };
  // Slide 1: Cover
  const badgeTxt = al.level === 'beginner' ? ' 🎯 初级适配·重点学习'
    : al.level === 'advanced' ? ' 🚀 高级适配·快速进阶' : '';
  const coverDesc = courseDesc + (c._beginnerHint ? ' | ' + c._beginnerHint : '');
  slides.push(finalize('cover', null, [{el:'h1',txt:courseTitle + badgeTxt},{el:'p',txt:coverDesc}], courseTitle+'。'+courseDesc, 'cover'));
  // Slide 2: Learning Objectives
  if (c.objectives && c.objectives.length) {
    slides.push(finalize('content', {icon:'🎯',txt:'学习目标'}, c.objectives.map(o=>({el:'li',txt:o})), '本课程的学习目标如下：'+c.objectives.join('。'), 'content'));
  }
  // Slide 3: Core Concept
  if (c.concepts && c.concepts.length) {
    const blocks = c.concepts.map(co=>({el:'h3p',title:co.t,txt:co.c.substring(0,200)+(co.c.length>200?'...':'')}));
    slides.push(finalize('accent', {icon:'💡',txt:'核心概念'}, blocks, '核心概念讲解：'+c.concepts.map(co=>co.t+'。'+co.c.substring(0,300)).join('。'), 'accent'));
  }
  // Slide 4: Steps
  if (c.steps && c.steps.length) {
    const blocks = c.steps.map((s,i)=>({el:'card',num:i+1,title:s.t,txt:s.d.substring(0,80)+'...'}));
    slides.push(finalize('dark', {icon:'🛠',txt:'实操方法论'}, blocks, '实操步骤：'+c.steps.map(s=>s.t+'。'+s.d.substring(0,200)).join('。'), 'dark'));
  }
  // Slide 5 (new): 业务场景举例 + AI 实操演示 + 产出物展示
  if (c.cases && c.cases.length) {
    const cs = c.cases[0];
    const blocks = [
      {el:'card', num:1, title:'📍 业务场景举例', txt:cs.s},
      {el:'card', num:2, title:'🤖 AI 实操演示（WorkBuddy）', txt:'打开 WorkBuddy，把场景需求直接交给 AI 对话，按步骤让它产出方案初稿，再人工校对关键结论与数据。'},
      {el:'card', num:3, title:'📦 产出物展示', txt:cs.sol}
    ];
    slides.push(finalize('scenario', {icon:'🎬',txt:'场景演示与产出物'}, blocks, '我们来看一个真实业务场景。'+cs.s+'。在 WorkBuddy 中，我们把这个需求直接交给 AI，让它逐步产出方案初稿。'+cs.sol+'。这就是这门课能帮你稳定交付的产出物。', 'scenario'));
  }
  // Slide 6 (new): 操作难点与误区
  if (c.tips && c.tips.length) {
    const top = c.tips.slice(0, 4);
    const blocks = top.map((t,i)=>({el:'card', num:i+1, title:'⚠️ 操作难点 / 误区 '+(i+1), txt:t}));
    slides.push(finalize('pitfall', {icon:'🚧',txt:'操作难点与误区'}, blocks, '最后提醒几个常见误区。'+top.join('。')+'。避开这些坑，你的产出质量会明显提升。', 'pitfall'));
  }
  // Slide 7: Summary
  const tipsSummary = c.tips ? c.tips.slice(0,3).join('；') : '';
  slides.push(finalize('summary', null, [{el:'h2',txt:'本章小结'},{el:'p',txt:tipsSummary || '请进入关卡练习检验学习成果'}], '课程小结。'+tipsSummary+'现在请进入关卡练习，检验你的学习成果。', 'summary'));
  return slides;
}

// ==================== TASK HINTS & ANSWERS ====================
const TASK_HINTS = {
  // === DEV role task hints ===
  dev1_0: {hints:['第一步：明确API的功能、请求方式、URL路径','第二步：设计数据模型（字段、类型、校验规则）','第三步：用AI生成路由+控制器+数据层代码'],answer:'【参考答案】\n1. 需求描述示例："创建一个POST /api/users接口，接受name(必填,2-20字)、email(必填,合法邮箱)、role(可选,默认user)。返回{id, name, email, createdAt}。需数据校验和错误处理。"\n2. 将上述描述输入AI编程助手\n3. AI生成代码后，检查：路由是否正确、参数校验是否完整、错误处理是否覆盖、响应格式是否符合RESTful规范'},
  dev1_1: {hints:['先让AI分析代码结构，识别性能瓶颈','关注：N+1查询、循环中的重复计算、未使用索引','让AI给出优化方案和优化后的代码'],answer:'【优化示例】\n1. 将上述代码输入AI："请分析这段代码的性能瓶颈和安全问题"\n2. AI可能发现：循环内查询数据库(N+1)、未做分页、缺少输入验证\n3. 针对每个问题，让AI生成优化后的代码\n4. 验证优化后的代码逻辑正确性'},
  dev1_2: {hints:['先让AI分析被测代码的所有分支路径','确保测试覆盖：正常路径、边界条件、异常场景','要求AI使用你团队的测试框架（如Jest/pytest）'],answer:'【测试思路】\n1. 将API代码输入AI："为以下代码编写完整单元测试，覆盖正常、边界、异常场景"\n2. AI生成测试用例后，人工review：是否覆盖了null/空值/超长输入？\n3. 运行测试，根据覆盖率报告补充缺失用例'},

  // === PM role task hints ===
  pm1_0: {hints:['第一步：收集并整理20条用户反馈（可用真实数据或模拟数据）','第二步：将反馈输入AI，要求按主题分类并聚类','第三步：让AI从每个聚类中提取核心痛点和需求'],answer:'【参考答案】\n1. 整理反馈数据示例：共收集20条用户反馈，涉及"注册流程太繁琐""搜索找不到想要的产品""支付页面加载慢"等问题\n2. 将反馈输入AI："请将以下20条用户反馈进行分类聚类，归纳出3-5个核心需求主题，每个主题下列出具体痛点和用户期望"\n3. AI输出分类结果后，人工验证分类合理性，补充缺失维度\n4. 基于聚类结果，让AI生成一份结构化的需求优先级矩阵（按影响范围×实现成本）'},
  pm1_1: {hints:['第一步：基于需求分析结果确定PRD框架','第二步：让AI按模板生成各模块内容','第三步：人工review逻辑一致性和可执行性'],answer:'【参考答案】\n1. 使用AI生成PRD模板框架：背景、目标、用户故事、功能需求、非功能需求、验收标准\n2. 将需求分析结果输入AI："基于以下需求分析，生成一份结构化的产品需求文档（PRD），包含用户故事和验收标准"\n3. AI生成后检查：需求是否对应到具体用户故事、验收标准是否可量化测试、是否有遗漏的边界情况'},
  pm1_2: {hints:['第一步：梳理所有待办需求的完整列表','第二步：定义评估维度（用户价值、实现成本、战略契合度）','第三步：让AI按多维度打分并排序'],answer:'【参考答案】\n1. 列出10-15条待办需求，为每条标注基本信息\n2. 输入AI："请按以下维度评估需求优先级：①用户影响范围(1-5) ②实现成本(1-5反向) ③战略契合度(1-5) ④紧急程度(1-5)，给出加权总分和排序建议"\n3. AI输出后与团队讨论调整，确认最终P0/P1/P2分级'},

  // === OPS role task hints ===
  ops1_0: {hints:['第一步：选择一个内容领域，收集近期热点话题','第二步：用AI分析话题热度和用户兴趣匹配度','第三步：让AI生成本周内容选题方案（含标题和角度）'],answer:'【参考答案】\n1. 选择领域示例："小红书美妆护肤领域"，收集近7天热门话题和搜索关键词\n2. 输入AI："请分析以下话题数据，结合用户兴趣画像，生成本周5个内容选题方案。每个方案包含：选题标题、目标用户群、核心角度、预期互动量"\n3. AI输出后评估：选题是否符合品牌调性、是否有差异化角度、是否可落地执行\n4. 最终选出3个优先选题，确认排期'},
  ops1_1: {hints:['第一步：选择一个核心选题作为内容主题','第二步：分析各平台的用户特征和内容形式差异','第三步：让AI为每个平台生成适配版本'],answer:'【参考答案】\n1. 选题示例："夏季护肤误区TOP5"\n2. 输入AI："请将"夏季护肤误区TOP5"这个选题分别适配为：\u2460小红书图文笔记(活泼种草风) \u2461微信公众号长文(深度科普风) \u2462抖音短视频脚本(反转对比风)"\n3. 检查AI产出：各平台内容风格是否匹配、是否利用了平台算法偏好、是否有引流转化设计'},
  ops1_2: {hints:['第一步：确定一篇待优化内容的核心信息','第二步：让AI生成不同风格的标题变体','第三步：用A/B测试框架评估标题效果'],answer:'【参考答案】\n1. 输入AI："为"夏季防晒霜选购指南"这篇文章生成10个不同风格的标题：\u2460悬念型 \u2461数字清单型 \u2462痛点型 \u2463对比型 \u2464情感型"\n2. AI生成后评估：标题是否包含关键词、是否制造好奇或紧迫感、长度是否适配各平台(公众号≤64字/小红书≤20字)\n3. 选择2-3个标题进行小范围A/B测试，记录点击率数据'},

  // === SALES role task hints ===
  sales1_0: {hints:['第一步：收集客户基础信息（行业、规模、职位等）','第二步：补充客户行为数据（沟通记录、浏览行为、历史成交）','第三步：让AI基于多维数据生成客户画像'],answer:'【参考答案】\n1. 客户信息示例：某制造企业IT总监，公司规模500人，年IT预算200万，关注智能制造和数字化转型\n2. 输入AI："请基于以下客户信息，生成一份详细的B2B客户画像模板。包含：决策链分析、痛点预判、沟通偏好、预算能力评估、成交可能性评分"\n3. AI输出后补充：竞品使用情况、关键决策时间节点、内部政治因素\n4. 将画像存入CRM，用于后续销售策略制定'},
  sales1_1: {hints:['第一步：确定客户意向的评估维度','第二步：设计评分规则和权重','第三步：用AI验证模型并优化'],answer:'【参考答案】\n1. 定义评估维度：沟通频率(20%)、需求明确度(25%)、预算确认度(25%)、决策参与度(15%)、竞品对比度(15%)\n2. 输入AI："请设计一个B2B客户意向评分模型，包含5个维度及评分规则（1-10分制），并说明各维度的数据采集方式"\n3. AI输出后验证：用3-5个已知成交结果的客户数据回测模型准确率\n4. 根据回测结果调整维度权重和阈值'},
  sales1_2: {hints:['第一步：梳理客户的历史互动记录','第二步：识别行为模式变化信号','第三步：让AI预测下一次需求和最佳触达时机'],answer:'【参考答案】\n1. 整理客户数据：最近6个月沟通记录、产品使用数据、服务工单、竞品动态\n2. 输入AI："分析该客户过去6个月的行为数据，识别需求变化信号（如使用频率变化、新功能咨询、预算周期临近），预测未来1-3个月的可能需求点"\n3. AI输出后制定触达策略：确定最佳联系时机、推荐产品方案、准备异议处理话术'},

  // === HR role task hints ===
  hr1_0: {hints:['第一步：准备岗位JD和10份模拟简历','第二步：让AI提取JD中的关键要求并建立评分标准','第三步：逐份评估并排名'],answer:'【参考答案】\n1. JD示例："招聘高级Java工程师，要求5年以上经验，熟悉Spring Cloud微服务架构，有高并发系统经验，带领过3人以上团队"\n2. 输入AI："请根据以下JD要求，对10份简历进行匹配度评分（百分制）。评估维度：技术匹配(40%)、项目经验(30%)、团队管理(15%)、学历背景(10%)、其他加分项(5%)。输出每份简历的评分和排名。"\n3. AI评分后人工复核：确认评分标准一致性、识别AI可能遗漏的隐性信息（如转行潜力、文化契合度）'},
  hr1_1: {hints:['第一步：从简历中提取结构化信息','第二步：让AI分析候选人的核心竞争力和风险点','第三步：生成可视化画像'],answer:'【参考答案】\n1. 候选人简历关键信息提取：工作经历时间线、核心技术栈、项目成果量化数据、教育背景\n2. 输入AI："请从以下简历中提取候选人画像：①核心技能雷达图(5维) ②职业发展路径分析 ③优势领域 ④潜在风险(如跳槽频繁、技能断层) ⑤推荐面试考察重点"\n3. AI生成画像后补充：文化适配性预判、薪酬期望区间判断、竞品挖角风险评估'},
  hr1_2: {hints:['第一步：分析历史招聘数据中的成功案例特征','第二步：识别筛选标准中的偏见和盲区','第三步：让AI提出优化建议'],answer:'【参考答案】\n1. 整理历史数据：过去1年成功入职且6个月内绩效优秀的候选人特征\n2. 输入AI："分析以下历史招聘数据，找出高绩效员工的共有特征，识别当前筛选标准中可能存在的偏见（如过度强调学历而忽视实际能力），给出优化建议"\n3. AI输出后实施：更新JD关键要求权重、增加能力测试维度、减少非关键筛选条件'},

  // === AI 工具指南系列（v37） ===
  tool1_0: {hints:['第一步：把需求写成清晰的注释块（输入/输出/校验规则）','第二步：在Chat中描述需求，先看方案再要代码','第三步：逐项审查生成代码的边界条件与错误处理'],answer:'【参考答案】\n1. 需求注释示例："实现CSV解析模块：输入字符串（含表头），输出对象数组；处理引号内逗号、转义字符、空行；类型自动推断（数字/布尔/字符串）"\n2. Chat对话："为这个模块设计实现方案，说明函数划分和边界处理策略"——确认方案后再让它写代码\n3. 审查清单：空输入、只有表头、字段数不匹配、引号未闭合、超大文件——发现遗漏用"补充对XX场景的处理"定向修正'},
  tool2_0: {hints:['第一步：把文档贴入对话并明确输出结构','第二步：用五段式指令驱动（摘要/大纲/风险/建议）','第三步：让AI自查遗漏，人工复核关键结论'],answer:'【参考答案】\n1. 指令示例："分析以下产品方案，输出：1)核心结论（100字内）2)分章节要点大纲 3)数据支撑薄弱的论点 4)3条可执行改进建议"\n2. 追加自查："这个分析遗漏了哪些文档中的关键信息？"——AI会补充被忽略的风险点\n3. 人工复核：核对AI引用的数据是否真实存在于原文（长文档分析中AI可能脑补细节），重点验证结论与文档原文的一致性'},
  tool3_0: {hints:['第一步：固定纪要的五栏结构（决议/行动项/负责人/截止/待确认）','第二步：把原始记录贴入Notion并下达结构化指令','第三步：人工核对行动项后@责任人'],answer:'【参考答案】\n1. 指令模板："将以上会议记录整理为结构化纪要，分五栏：①决议 ②行动项（含负责人和截止时间）③分歧点 ④待确认问题 ⑤下次会议议程"\n2. 核对重点：AI可能把讨论中的"建议"误判为"决议"、把参与讨论者当成负责人——行动项必须逐条核对\n3. 发布动作：行动项@对应成员，待确认问题单独列出并指定答复人——纪要的价值在于驱动行动而不是记录流水'},
  tool4_0: {hints:['第一步：用四要素结构写提示词（主体+场景+风格+参数）','第二步：先出图看方向，方向对了再迭代','第三步：对比三种风格的效果并记录到素材库'],answer:'【参考答案】\n1. 三条提示词示例（同一产品）：写实风——"玻璃瓶精华液特写，实验室白色大理石台面，柔和顶光，商业摄影，--ar 3:4"；插画风——"精华液产品插画，简约线条，低饱和配色，品牌视觉风格，--ar 3:4"；3D风——"可爱3D渲染的精华液瓶子，奶油质感，柔光棚拍，--ar 3:4"\n2. 迭代方法：每条先看出图方向，风格接近的用变体按钮深挖，偏离的改风格关键词重出\n3. 沉淀：把效果最好的一条完整提示词记录进素材库（含参数和评分），下次同类需求直接改词复用'},
  tool5_0: {hints:['第一步：选一个有明确校验规则的小任务','第二步：分别用Tab补全和Chat完成，记录过程差异','第三步：对比两种模式的代码质量与耗时'],answer:'【参考答案】\n1. 任务示例："写一个校验函数：手机号格式、邮箱格式、身份证校验位"\n2. Tab模式：先写注释"//校验中国手机号：1开头11位数字"，停顿看预测，连续Tab接受——适合这类模式化代码，全程无对话\n3. Chat模式：对话"为输入校验写一组工具函数，要求返回{valid, reason}结构"——适合需要设计决策的场景\n4. 对比结论：样板代码Tab更快（约2分钟 vs 5分钟）；需要设计取舍时Chat质量更高。两者混用是最佳实践'},
  // === 新岗位任务提示（v39：财务/采购/法务） ===
  fin1_0: {hints:['第一步：准备一份模拟经营数据（收入/成本/费用按产品线、渠道、月份展开）','第二步：让AI先做整体毛利变动，再按产品线/渠道/月份三层归因','第三步：让AI输出每层归因的量化贡献（金额+占比）和可行动结论'],answer:'【参考答案】\n1. 数据示例："我公司上半年毛利同比下滑8%，请按产品线（A/B/C）、渠道（线上/线下/经销）、月份三个维度拆解毛利变动原因，量化每个因素的贡献金额和占比"\n2. AI输出应包含：产品结构变化、价格变动、成本上涨（原料/人工）、渠道费用变化等归因项\n3. 人工复核：检查AI归因是否遗漏异常月份（如促销月/大促月），确认结论是否支持管理层决策'},
  fin1_1: {hints:['第一步：确定预算框架：收入预测→成本测算→三表汇总','第二步：给AI明确的业务假设（销量/单价/费用率/税率）','第三步：让AI输出三表并检查勾稽关系（利润表↔现金流↔资产负债表）'],answer:'【参考答案】\n1. 指令示例："我是某消费品公司财务，请按三步链编制2027年部门预算初稿：①收入预测（分产品、分季度）②成本与费用测算（按变动/固定分类）③三表汇总。假设：收入增速15%、毛利率45%、费用率30%、税率25%、回款周期60天"\n2. AI应输出分季度利润表、现金流表、资产负债表的简化版，并说明关键假设\n3. 检查要点：折旧摊销是否计入、应收应付变动是否影响现金流、预算与历史数据是否衔接'},
  fin1_2: {hints:['第一步：给AI历史12个月现金流数据与业务计划','第二步：让AI构建乐观/基准/悲观三情景（收入、回款、费用假设不同）','第三步：让AI输出月度资金缺口预警和融资建议'],answer:'【参考答案】\n1. 指令示例："基于我公司过去12个月现金流数据与明年业务计划，构建未来12个月现金流预测，输出三情景：乐观（收入+20%）、基准（+10%）、悲观（0%），标注每月资金缺口，并给出融资建议"\n2. AI应输出分月现金流表、资金缺口月份标注、建议的融资工具（短期借款/授信/应收账款融资）\n3. 复核：悲观情景下是否有安全垫，资金缺口峰值是否超出授信额度'},
  fin2_0: {hints:['第一步：准备银行流水与账面银行记录（导出为统一格式）','第二步：让AI按账户/金额/日期三要素自动匹配并标记差异','第三步：让AI对差异分类（未达账项/跨期/金额不符/漏记）并生成差异清单'],answer:'【参考答案】\n1. 数据示例：提供5笔银行流水和5条账面记录，其中含1笔未达账项、1笔金额不符\n2. 指令："请将以下银行流水与账面记录自动匹配，按账户+金额+日期三要素核对，输出：匹配成功项、差异项（分类：未达账项/跨期/金额不符/漏记）、差异清单表格"\n3. 复核：对AI分类的差异逐项确认，金额不符项需追查原始凭证，未达账项登记银行存款余额调节表'},
  fin2_1: {hints:['第一步：描述ERP导出数据的现状与目标报表格式','第二步：让AI生成Excel/VBA脚本（或Python脚本）实现自动加工','第三步：验证脚本对异常数据（空值/格式错误/重复行）的处理'],answer:'【参考答案】\n1. 指令示例："我每月从ERP导出销售明细（含客户/产品/日期/金额/税率），需要自动加工成固定格式的月度销售报表（按产品线汇总+同比环比），请生成Excel VBA脚本，要求：①自动清洗空值与重复行 ②按产品线汇总 ③自动生成同比环比 ④格式固定"\n2. AI输出VBA代码后，用一份模拟数据测试运行\n3. 测试要点：含空值行、含格式错误的日期、含重复行，确认脚本不报错且结果正确'},
  fin2_2: {hints:['第一步：梳理集团财务汇总流程现状（子公司报表→合并）','第二步：设计RPA抓取+AI字段映射+自动填模板的三段式流程','第三步：明确异常处理机制（映射失败/数据缺失时的人工介入点）'],answer:'【参考答案】\n1. 流程设计示例：①RPA定时抓取各子公司ERP导出的报表文件 ②AI识别各子公司报表字段并映射到集团统一口径（AI处理不同报表格式）③自动填入集团合并模板并标记无法映射字段 ④异常（格式变化/数据缺失）自动通知财务复核\n2. 输出应包含流程图、每步的工具选型、异常处理规则\n3. 复核：确认口径映射规则的维护机制（子公司科目调整时如何更新），保证合并数据准确性'},
  fin3_0: {hints:['第一步：整理关键财务数据（营收/利润/现金流/资产负债核心指标）','第二步：让AI按管理层关心的5个问题生成2页摘要','第三步：让AI标注数据来源与口径，人工复核关键数字'],answer:'【参考答案】\n1. 指令示例："以下是本公司Q3财务数据：营收3.2亿(+12%)、净利润2800万(-5%)、经营性现金流-800万、应收账款1.1亿(+30%)。请按管理层关心的5个问题生成2页摘要：①整体业绩如何 ②利润为什么下滑 ③现金流为何为负 ④应收账款风险 ⑤下季度展望与建议"\n2. AI输出摘要后，检查是否覆盖全部5个问题、数字是否与原文一致\n3. 复核：让AI指出数据中的异常信号（如应收增幅远超收入增幅），确认摘要逻辑严谨'},
  fin3_1: {hints:['第一步：确定经营分析报告框架：概览→业务线→成本→现金流→风险→规划','第二步：把各板块数据交给AI，让AI按框架撰写初稿','第三步：人工补充业务背景、行业对标，让AI统一风格与结论'],answer:'【参考答案】\n1. 指令示例："请按以下框架撰写我公司2026年度经营分析报告初稿：①经营概览 ②分业务线分析 ③成本结构分析 ④现金流分析 ⑤风险提示 ⑥明年规划建议。数据如下：……（提供营收/利润/成本/现金流数据）"\n2. AI初稿应包含数据表格、趋势判断、风险提示\n3. 人工升级：补充行业对比、战略解读，让AI按"结论先行"原则优化报告结构，输出终稿'},
  fin3_2: {hints:['第一步：整理公司资料（业务模式/财务数据/行业地位）','第二步：让AI预测投资人可能提问（估值/增长/风险/竞争）并生成应答要点','第三步：让AI反向挑战（扮演犀利投资人）补漏'],answer:'【参考答案】\n1. 指令示例："我公司是一家SaaS公司，年营收2亿、增速40%、毛利率75%、亏损3000万。请：①预测投资机构尽调时最可能提出的15个问题 ②对每个问题给出应答要点 ③扮演犀利投资人提出5个最难回答的追问"\n2. AI输出后检查：问题是否覆盖估值逻辑、增长可持续性、竞争壁垒、现金流与融资需求\n3. 对AI反向挑战出的问题，逐条补充应答口径，形成完整问答库'},
  fin4_0: {hints:['第一步：梳理公司业务模式与涉税环节（发票/申报/优惠政策）','第二步：让AI按发票管理、申报合规、优惠政策适用三个维度扫描风险','第三步：让AI对每个风险标注等级、政策依据与整改建议'],answer:'【参考答案】\n1. 指令示例："请按发票管理、申报合规、优惠政策适用三个维度，扫描我公司的税务合规风险点。业务模式：B2B销售+部分线上零售，年营收3亿，享受研发费用加计扣除"\n2. AI应输出风险清单：每项含风险描述、严重等级（高/中/低）、政策依据、整改建议\n3. 复核：重点确认高等级风险（如发票开具不合规、优惠适用条件不符）是否真实存在，制定整改计划'},
  fin4_1: {hints:['第一步：获取政策原文（上传文件或粘贴全文）','第二步：让AI梳理适用范围、核心义务、生效时间与过渡期','第三步：让AI对照公司业务评估影响并输出行动清单'],answer:'【参考答案】\n1. 指令示例："请解析这份税收政策文件：①适用对象与范围 ②核心义务与合规要求 ③生效时间与过渡期安排 ④对制造业企业的影响 ⑤应采取的合规行动清单"\n2. AI应输出结构化解析：义务清单、时间节点、影响评估\n3. 复核：核对AI引用的条款原文，确认影响评估贴合公司实际业务，按时间节点倒排执行计划'},
  fin4_2: {hints:['第一步：清晰描述公司业务模式（收入/成本/交易结构）','第二步：让AI在合规前提下给出税务优化建议（不涉及偷漏税）','第三步：让AI为每条建议标注政策依据与合规风险，人工复核'],answer:'【参考答案】\n1. 指令示例："我公司业务模式：母公司提供技术服务+子公司负责硬件销售，请在不违反税法的前提下，给出合法的税务优化建议（如业务架构、优惠政策适用、发票管理），每条建议标注政策依据与合规风险"\n2. AI应区分：可落地的筹划点（优惠政策/架构安排）vs 有风险的做法（不推荐项）\n3. 复核原则：一切建议以合规为前提，高风险做法一律不采纳，重大筹划咨询税务师确认'},
  fin5_0: {hints:['第一步：准备报销明细数据（部门/城市/职级/金额/类别）','第二步：让AI按多维度拆解并识别统计异常','第三步：让AI用具体规则（如3倍于均值）标记异常样本并说明理由'],answer:'【参考答案】\n1. 指令示例："请分析以下报销数据（含部门、城市、职级、金额、费用类别）：①按部门/城市/职级/类别多维拆解 ②计算各维度均值与分位数 ③标记显著异常样本（如超出同类均值3倍），说明标记理由"\n2. AI输出异常清单后，检查异常样本的合理性\n3. 人工核实：对标记样本查看原始凭证与审批记录，确认是业务需要还是可疑支出，形成核查报告'},
  fin5_1: {hints:['第一步：确定审计目标与风险维度（金额/频率/供应商/审批链）','第二步：让AI基于风险维度设计抽样方案（分层抽样+样本量）','第三步：让AI生成审计底稿框架（抽样表+测试记录模板）'],answer:'【参考答案】\n1. 指令示例："我要审计公司付款流程，请基于以下风险维度设计抽样方案：①按金额分层（>50万全查/10-50万抽30%/1-10万抽10%）②供应商集中度 ③审批链完整性。说明样本量计算逻辑，并生成审计底稿框架（抽样记录表+测试步骤+结论模板）"\n2. AI输出后检查：抽样是否覆盖高风险层、样本量是否可执行\n3. 执行：按抽样方案取数测试，将结果填入底稿，异常项扩大检查'},
  fin5_2: {hints:['第一步：描述财务关键流程（付款/报销/对账）的现状','第二步：让AI识别各环节的内控薄弱点（职责分离/审批/核对）','第三步：让AI输出改进建议并排优先级（风险×整改成本）'],answer:'【参考答案】\n1. 指令示例："请诊断以下三个财务流程的内控薄弱环节：①付款流程（申请→审批→出纳→复核）②报销流程（申请→审批→核销）③对账流程（银行/客户/供应商）。从职责分离、授权审批、独立核对、系统控制四个维度分析，输出薄弱点清单与改进建议，按风险×整改成本排优先级"\n2. AI应输出：薄弱点清单、对应的风险等级、改进建议、优先级排序\n3. 复核：对高优先级建议制定整改计划（如付款与记账职责分离），跟踪落地'},
  legal1_0: {hints:['第一步：准备一份模拟合同文本','第二步：让AI提取合同要素（主体/标的/价款/期限/违约责任）','第三步：让AI按"对己方不利条款"清单逐项审查并输出修改建议'],answer:'【参考答案】\n1. 指令示例："请审查以下合同，输出：①合同要素提取（双方主体、标的、价款、履行期限、违约责任、争议解决）②按风险清单逐项审查：验收标准是否明确、付款节点是否合理、违约责任是否对等、保密与知产条款、单方解除权、争议管辖 ③每条风险给出修改建议文本（可直接回填合同）"\n2. 检查AI是否覆盖全部关键条款、修改建议是否具体可操作\n3. 复核：对违约责任、争议解决等重大条款人工把关，确保符合公司立场'},
  legal1_1: {hints:['第一步：明确存量合同扫描范围与数量','第二步：让AI设计批量扫描方案（风险关键词/条款模式识别）','第三步：让AI输出风险合同清单与优先级'],answer:'【参考答案】\n1. 指令示例："请设计批量扫描500份存量合同的方案：①重点风险条款：知识产权归属、违约上限、自动续期、单方解约、数据条款、管辖条款 ②扫描方法：关键词+条款模式识别，区分"缺失/不利/模糊"三类风险 ③输出：风险合同清单（按风险等级排序）、高频风险条款统计、优先处理建议（如自动续期合同需立即处理）"\n2. 检查扫描维度是否覆盖核心风险\n3. 执行：抽样验证AI识别准确率，按优先级处理高风险合同'},
  legal1_2: {hints:['第一步：确定标准合同类型（销售/采购/服务）与业务场景','第二步：让AI起草标准模板（含可配置条款）','第三步：让AI输出使用说明（条款配置指引+风险提示）'],answer:'【参考答案】\n1. 指令示例："请起草一份销售合同标准模板，要求：①必备条款齐全（标的/价款/交付/验收/付款/违约责任/保密/知产/争议解决）②可配置条款用【】标注并给出选项（如付款方式：预付30%+到货70% 或 月结30天）③含使用说明：每条款的填写指引、对己方有利的默认选项、需法务审核的特殊情形"\n2. 检查模板是否覆盖业务场景、可配置项是否清晰\n3. 复核：模板经业务与法务会签后发布，建立版本管理，定期修订'},
  legal2_0: {hints:['第一步：获取法规原文（上传或粘贴）','第二步：让AI梳理适用范围/核心义务/违规后果/生效时间','第三步：让AI输出合规行动清单与时间节点'],answer:'【参考答案】\n1. 指令示例："请解析以下法规原文，输出：①适用对象与范围 ②核心义务清单（逐条）③违规的法律后果 ④生效时间与过渡期安排 ⑤对企业的影响评估 ⑥合规行动清单（按时间节点排序）"\n2. 检查AI解析是否忠实于原文、有无遗漏关键条款\n3. 复核：对照原文核对义务清单，标注与公司业务直接相关的条款，形成执行计划'},
  legal2_1: {hints:['第一步：清晰描述公司一项业务流程','第二步：让AI对照法规义务清单逐项映射找差距','第三步：让AI输出合规差距清单（条款/现状/差距/整改）'],answer:'【参考答案】\n1. 指令示例："我公司业务流程：APP收集用户手机号用于会员营销，涉及《个人信息保护法》。请：①列出该业务应履行的法定义务（告知同意/最小必要/删除机制等）②逐项对照我们的现状（收集即注册即同意、未区分营销同意）③输出差距清单：条款、现状、差距、整改建议、优先级"\n2. 检查映射是否完整、整改建议是否可落地\n3. 复核后制定整改计划，明确责任部门与完成时限'},
  legal2_2: {hints:['第一步：基于差距清单设计整改方案（流程/合同/技术措施）','第二步：让AI分模块生成整改方案并评估成本与优先级','第三步：让AI输出整改路线图（阶段/责任人/验收标准）'],answer:'【参考答案】\n1. 指令示例："基于以下合规差距清单（用户告知不足/数据出境未评估/第三方合同缺DPA条款），请设计整改方案：①流程整改：注册流程增加单独同意弹窗 ②合同整改：补充数据处理协议（DPA）模板 ③技术措施：数据加密、最小化收集、删除机制。每项给出：实施方式、成本评估、优先级（高/中/低）、责任部门，并输出整体整改路线图（分阶段+验收标准）"\n2. 检查方案是否覆盖全部差距、成本估算是否合理\n3. 复核后立项推进，建立整改台账跟踪闭环'},
  legal3_0: {hints:['第一步：确定评估对象（如进入东南亚市场）','第二步：让AI按政治/法律/税务/数据/劳动多维度识别风险','第三步：让AI输出风险矩阵（可能性×影响）与应对建议'],answer:'【参考答案】\n1. 指令示例："请评估我公司进入东南亚市场（以新加坡+印尼为例）的合规风险：①法律环境：公司法/外资准入/行业监管 ②税务：企业所得税/增值税/转让定价 ③数据与隐私：PDPA等法律要求 ④劳动用工：本地雇佣要求 ⑤知识产权：商标注册与保护。输出风险矩阵（可能性×影响×等级）、每项风险的具体应对建议、进入前必办事项清单"\n2. 检查覆盖维度是否完整、应对建议是否可落地\n3. 复核：结合当地律所意见确认重大风险，制定准入合规计划'},
  legal3_1: {hints:['第一步：确定AI治理框架四步：盘点→评估→治理→预案','第二步：让AI起草《公司AI合规手册》框架与核心内容','第三步：让AI输出各部门职责与落地时间表'],answer:'【参考答案】\n1. 指令示例："请起草《公司AI合规手册》框架：①AI应用盘点（用途/数据/影响）②风险评估（算法偏见/数据泄露/责任归属/监管合规）③治理机制（模型评审流程/人工复核/数据隔离/投诉渠道）④应急预案（AI事故响应/责任界定/对外沟通）。每个模块给出核心内容要点、负责部门、落地时间表，并输出AI使用红线清单（禁止事项）"\n2. 检查手册是否覆盖公司实际AI应用场景\n3. 复核后发布手册，组织培训宣贯，建立年度修订机制'},
  legal3_2: {hints:['第一步：确定监管检查场景与要求','第二步：让AI生成合规自述报告初稿（盘点/制度/执行/成效）','第三步：让AI预演监管追问并准备应答材料'],answer:'【参考答案】\n1. 指令示例："请帮我准备一份面向监管检查的合规自述报告初稿：①公司合规组织与制度 ②重点合规领域执行情况（数据/消保/外包）③自查发现与整改 ④下一步计划。同时扮演监管人员，针对报告提出10个尖锐追问，并给出应答要点与支撑材料清单"\n2. 检查报告结构是否清晰、数据是否真实准确\n3. 复核：对AI预演的追问逐条准备材料，确保口径统一、材料齐备'},
  legal4_0: {hints:['第一步：盘点现有专利/商标/版权资产','第二步：让AI设计台账字段与批量登记流程','第三步：让AI设置年费/续展提醒机制与逾期预警'],answer:'【参考答案】\n1. 指令示例："请设计企业知识产权台账方案：①台账字段：类型（专利/商标/版权）、名称、注册号、权利人、申请日、到期日、年费缴纳日、当前状态 ②批量登记流程：历史资产盘点导入+新申请自动登记 ③提醒机制：年费/续展到期前90天自动提醒，逾期风险预警 ④台账与法律状态核验（权利有效性检查）"\n2. 检查字段是否覆盖管理需要、提醒机制是否可靠\n3. 落地：建立台账（Excel/系统），对接缴费日历，避免因漏缴失效'},
  legal4_1: {hints:['第一步：确定拟注册商标与商品/服务类别','第二步：让AI检索近似商标并评估注册风险','第三步：让AI输出风险报告与应对策略（修改/规避/异议）'],answer:'【参考答案】\n1. 指令示例："我公司拟注册"XX"商标，用于第35类（广告销售）。请：①列出近似商标检索要点（相同/近似/读音近似/类别交叉）②评估注册风险（在先权利冲突的可能性）③输出风险等级与应对策略：修改方案（改名/加元素）、规避设计、异议或无效准备 ④注册策略建议（多类别布局）"\n2. 检查检索分析是否专业、策略是否可行\n3. 复核：结合代理机构检索报告确认风险，确定注册方案'},
  legal4_2: {hints:['第一步：设计商标抢注应对流程（发现→评估→行动）','第二步：让AI评估各条路径胜率（异议/无效/诉讼/协商）','第三步：让AI输出时限管理表与证据清单'],answer:'【参考答案】\n1. 指令示例："我公司核心商标被他人抢注（尚在公告期），请设计应对工作流：①发现与评估：确认抢注主体与恶意证据（抢注人批量注册/抢注后联系出售）②行动路径对比：异议、无效宣告、协商转让、诉讼——评估各路径的胜率/成本/周期 ③文书要点：异议理由（恶意抢注/在先使用）与证据清单 ④时限管理表：各程序的法定期限（异议期3个月等）"\n2. 检查时限与程序是否符合法律规定\n3. 执行：按评估结果启动最优路径，跟踪时限与进展'},
  legal5_0: {hints:['第一步：准备历史纠纷数据（合同类型/原因/结果/金额）','第二步：让AI按多维度统计与归因','第三步：让AI输出风险画像与预防建议'],answer:'【参考答案】\n1. 指令示例："请分析以下历史纠纷数据（30件：合同类型、纠纷原因、标的金额、结果）：①按合同类型/原因/结果/时间统计分布 ②识别高频纠纷类型与共性原因（如验收标准模糊/付款条款不清）③输出纠纷风险画像（哪些业务环节最易产生纠纷）④给出预防建议（合同条款修订/流程改进/培训）"\n2. 检查统计是否准确、归因是否合理\n3. 复核后形成风险预防方案，推动合同模板与流程改进'},
  legal5_1: {hints:['第一步：确定周报数据源（合同审批/案件/咨询记录）','第二步：让AI生成脚本自动汇总数据','第三步：让AI输出周报模板与自动生成流程'],answer:'【参考答案】\n1. 指令示例："请设计法务周报自动化方案：①数据源：合同审批系统、案件台账、法律咨询记录 ②脚本逻辑：自动汇总本周合同审批数/类型分布、案件进展/新增、咨询热点 ③周报模板：本周要闻、合同统计、案件动态、风险提示、下周计划 ④自动生成与推送流程（每周五生成发送）"\n2. 检查数据口径与模板是否贴合法务管理需要\n3. 落地：用脚本+报表工具实现，试运行后优化模板'},
  legal5_2: {hints:['第一步：设计法务数字化三步路线：线上化→自动化→智能化','第二步：让AI规划每阶段的系统/工具与里程碑','第三步：让AI输出投入产出评估与实施优先级'],answer:'【参考答案】\n1. 指令示例："请设计法务数字化三年路线图：①线上化（第1年）：合同全生命周期管理、案件台账线上化 ②自动化（第2年）：合同审批流程自动化、到期提醒、周报自动生成 ③智能化（第3年）：AI合同审查、风险预警、智能问答。每阶段给出：核心系统/工具、关键里程碑、投入估算、收益（效率/风险控制）、实施优先级与部门协同方案"\n2. 检查路线图是否循序渐进、投入产出是否合理\n3. 复核：按预算与业务痛点确定首期项目，形成立项建议'},
  po1_0: {hints:['第一步：收集新供应商信息（规模/认证/客户/产线/财务）','第二步：让AI按质量/交付/成本/技术/风险五维评估并打分','第三步：让AI生成尽调问题清单（按维度分组）'],answer:'【参考答案】\n1. 供应商信息示例："某注塑件供应商：年营收1.5亿、员工300人、ISO9001+16949认证、客户含某整车厂、5条产线、近三年无重大诉讼"\n2. 指令："请按质量/交付/成本/技术/风险五维评估该供应商，每维1-10分并给权重建议，输出综合评分、优势/短板分析、以及现场尽调问题清单（按维度分组，含产能负荷、批次追溯、次级料源管控等）"\n3. 复核：结合行业经验调整权重，对AI遗漏的关键维度（如环保/合规）补充问题'},
  po1_1: {hints:['第一步：准备供应商的质量/交付/价格历史数据','第二步：让AI加权评分并给供应商分级（A/B/C/D）','第三步：让AI针对C/D级输出改善建议或淘汰建议'],answer:'【参考答案】\n1. 指令示例："请基于以下供应商历史数据做绩效分析：质量（批次合格率）、交付（准时率）、价格（相对市场水平）。权重建议：质量40%、交付30%、价格30%。输出：①每家加权得分与等级（A优秀/B合格/C待改进/D淘汰）②C/D级供应商的具体改善建议 ③A级供应商的激励建议"\n2. AI输出分级后，检查评分逻辑与数据一致性\n3. 复核：结合现场审核结果与战略重要性，确认淘汰名单与改善计划，输出绩效报告'},
  po1_2: {hints:['第一步：设计供应商风险监控维度（诉讼/股权/舆情/经营）','第二步：让AI设计自动化监控规则与预警阈值','第三步：让AI输出监控看板与风险升级处理流程'],answer:'【参考答案】\n1. 指令示例："请设计一套供应商经营风险监控方案：①监控维度：涉诉与被执行、股权变动、舆情（停产/欠薪/安全事故）、经营异常 ②数据来源建议 ③预警规则：触发条件与等级（红/黄/绿）④监控看板字段 ⑤风险升级后的处理流程（暂停新单→评审→淘汰）"\n2. AI输出后检查：预警阈值是否合理、处理流程是否闭环\n3. 落地：对接数据源（企查查API等），按等级制定响应机制，每月复盘预警准确率'},
  po2_0: {hints:['第一步：准备3份格式不同的报价单（含税/不含税、运费、账期差异）','第二步：让AI提取关键要素并统一口径（到厂价+资金成本）','第三步：让AI输出比价表并标注差异来源'],answer:'【参考答案】\n1. 指令示例："以下是3家供应商的报价单（格式不同）：A含税13%单价100元、运费到付；B不含税88元、含运费、账期30天；C含税105元、含运费、账期60天。请：①提取各家关键要素 ②统一换算为可比口径（到厂含税价+账期资金成本）③输出比价表 ④标注各家的隐藏成本与差异来源"\n2. 检查AI换算逻辑：税点折算、运费归属、账期资金成本（按年化利率）是否合理\n3. 复核后确定比价结论，作为谈判与决策依据'},
  po2_1: {hints:['第一步：明确比价维度：含税价/运费/账期/质保/服务','第二步：让AI把非价格因素折算为成本（TCO总拥有成本）','第三步：让AI输出TCO对比与决策矩阵（含权重与推荐）'],answer:'【参考答案】\n1. 指令示例："请对以下3家供应商做TCO多维比价：A单价100含税、账期30天、质保1年；B单价98含税、账期15天、质保2年、运费自理；C单价105含税、账期60天、质保1.5年、含安装。假设年采购量10万件、资金成本年化5%、质保期内故障率差异5%。请：①把账期/质保/运费折算为成本 ②输出TCO对比表 ③给决策矩阵（价格权重40%、账期20%、质保20%、服务20%）与推荐结论"\n2. 检查AI折算公式合理性\n3. 复核决策矩阵权重是否贴合业务，确认推荐结论'},
  po2_2: {hints:['第一步：确定需要监控的大宗原料（钢材/铜/塑料等）','第二步：设计数据源+趋势分析+预警规则的监控方案','第三步：让AI输出采购时机建议与库存策略'],answer:'【参考答案】\n1. 指令示例："请设计一套大宗原料行情监控方案（以铜为例）：①数据源建议（期货/现货价格、库存、汇率）②趋势分析方法（均线/波动率/季节性）③预警规则：价格突破阈值/库存低于警戒线/重大事件触发 ④采购时机建议逻辑（价格低位+需求临近时锁价）⑤与库存策略的联动"\n2. AI输出后检查预警规则可落地性\n3. 落地：对接行情数据源，建立监控看板，明确触发预警后的决策流程'},
  po3_0: {hints:['第一步：基于比价结果确定谈判目标（价格/账期/质保）','第二步：让AI设计谈判剧本：压价空间/让步底线/替代方案','第三步：让AI模拟对方可能还价并准备应对话术'],answer:'【参考答案】\n1. 指令示例："基于比价结果（B供应商最具性价比），请设计谈判方案：①谈判目标分解（价格降到95元以下/账期60天/质保2年）②压价空间测算（基于其成本结构与二供报价）③让步底线（最低接受条件）④替代方案（若谈不拢：切换B/锁量换价）⑤模拟对方可能的还价与应对话术"\n2. AI输出谈判剧本后，检查让步底线是否与业务战略一致\n3. 角色扮演：让AI扮演供应商，进行模拟谈判，完善应对话术'},
  po3_1: {hints:['第一步：给AI物料成本构成明细（原料/人工/制造/运输）','第二步：让AI拆解涨价原因（原料/汇率/运费/供需）','第三步：让AI判断涨价趋势（周期/短期事件）并给应对建议'],answer:'【参考答案】\n1. 指令示例："某物料成本构成：原料60%（其中铜占35%）、人工15%、制造费用15%、运输10%。供应商要求涨价12%。请：①分析涨价主要驱动力（结合铜价走势）②评估涨价幅度合理性 ③判断是周期性还是结构性涨价 ④给出应对建议（谈判/锁价/替代/吸收）"\n2. 检查AI对成本传导逻辑的分析（铜价涨幅×原料占比是否支撑12%涨价）\n3. 复核行情数据，确认趋势判断，形成采购策略建议'},
  po3_2: {hints:['第一步：从商务/技术/流程/供应链/需求五维头脑风暴降本点','第二步：让AI量化每个降本点的目标金额与实施难度','第三步：让AI输出降本路线图（优先级+时间表+责任人）'],answer:'【参考答案】\n1. 指令示例："请从五个维度设计系统性降本方案（以年采购额5亿元为目标降本5%）：①商务：集中采购/年度谈判/二供比价 ②技术：物料标准化/价值工程（VE）③流程：采购审批提效/减少加急单 ④供应链：安全库存优化/运输整合 ⑤需求：规格审核/减少过量采购。每项给出：预期降本金额、实施难度（高/中/低）、时间周期、关键动作"\n2. AI输出后检查：五维是否都覆盖、金额估算是否合理、是否有重叠项\n3. 复核排序：按"投入产出比"确定优先实施项，形成年度降本路线图'},
  po4_0: {hints:['第一步：梳理采购场景涉及的数据（价格/供应商/图纸/合同）','第二步：给数据分级（机密/敏感/内部/公开）并设计脱敏方案','第三步：让AI设计权限分级与访问审计机制'],answer:'【参考答案】\n1. 指令示例："请梳理采购场景的敏感数据清单并设计保护方案：①数据盘点：采购价格、供应商主数据、技术图纸、合同条款、商务谈判记录 ②分级建议：机密（价格/图纸）/敏感（供应商/合同）/内部（流程文件）③脱敏方案：图纸加水印按需可见、价格数据脱敏导出、合同全文权限控制 ④权限分级矩阵（岗位×数据级别）⑤访问审计机制"\n2. 检查分级是否合理、脱敏方案是否可落地\n3. 落地：按方案配置权限，建立审计日志，定期检查越权访问'},
  po4_1: {hints:['第一步：梳理采购审批流程现状与风险点','第二步：设计AI嵌入审批的节点（完整性检查/预审/异常标记）','第三步：明确AI预审与人工终审的边界与兜底'],answer:'【参考答案】\n1. 指令示例："请设计AI嵌入采购审批的流程方案：①现有流程：需求申请→比价→审批→下单，识别各环节风险（供应商选择主观/价格偏离/审批流于形式）②AI介入点：申请环节AI查重复采购与预算匹配、比价环节AI校验三家比价与价格偏离预警、审批环节AI输出风险提示（供应商关联/历史绩效/价格水平）③处理规则：AI标记高风险自动升级人工终审，低风险常规放行 ④人工兜底机制"\n2. 检查AI介入点是否影响效率、人工兜底是否充分\n3. 试点落地：选一个品类试运行，统计审批效率与拦截效果'},
  po4_2: {hints:['第一步：准备采购数据（供应商/价格/订单/审批记录）','第二步：让AI分析三类异常模式：供应商集中/价格偏离/审批绕过','第三步：让AI输出风险供应商清单与核查建议'],answer:'【参考答案】\n1. 指令示例："请分析以下采购数据中的舞弊风险信号：①供应商集中度：单家供应商份额、采购员-供应商绑定关系 ②价格偏离：同物料不同供应商/不同时期的价格偏离度 ③审批绕过：订单拆分规避审批、审批人异常模式 ④员工与供应商潜在关联（如手机/地址重复）。输出风险清单，每项标注风险等级与核查建议"\n2. 检查AI识别的异常是否合理、是否有误报\n 3. 对高风险项开展人工核查（访谈/凭证/现场），形成反舞弊报告'},
  po5_0: {hints:['第一步：准备数据：历史用量/BOM物料清单/安全库存/供应商交期','第二步：让AI整合数据做分物料需求预测（区间而非单点）','第三步：让AI输出预测区间、异常波动预警与库存策略'],answer:'【参考答案】\n1. 指令示例："请构建分物料需求预测模型：数据包括——A物料近24个月用量（含季节波动）、BOM用量推算（每台产品用2个）、当前库存与安全库存、供应商交期（A物料45天）。请：①按物料输出未来6个月预测区间（下限-上限）②识别波动大需重点监控的物料 ③给出安全库存调整建议 ④预测外需求（大单/插单）的预警规则"\n2. 检查预测逻辑是否区分长周期/易波动物料\n3. 复核：将预测与历史实际对比校验，确定库存策略（长周期锁量/短周期动态补货）'},
  po5_1: {hints:['第一步：梳理供应商协同痛点（接单/交期/对账靠邮件电话）','第二步：设计在线协同平台功能（接单/报交期/发货/对账）','第三步：让AI设计预警规则与数据对接方案'],answer:'【参考答案】\n1. 指令示例："请设计供应商协同平台方案：①核心功能：供应商在线接单、报交期、发货信息同步、在线对账 ②流程：采购订单→供应商确认交期→生产→发货→收货→对账结算 ③AI预警规则：交期延误风险（按交期与进度偏差）、对账差异自动标记、供应商产能不足预警 ④与ERP数据对接方案 ⑤推广落地节奏（先核心供应商试点）"\n2. 检查功能是否解决痛点、预警规则是否可落地\n3. 复核：确定平台选型（自建/SaaS），制定试点与推广计划'},
  po5_2: {hints:['第一步：确定四层韧性框架：可视化→预警→替代→演练','第二步：让AI逐层设计具体措施与工具','第三步：让AI输出韧性建设路线图与投资优先级'],answer:'【参考答案】\n1. 指令示例："请设计供应链韧性体系方案（四层）：①可视化：关键物料库存/在途/供应商产能实时看板 ②预警：断供风险提前N周预警（单一来源物料、低库存高依赖物料）③替代：备选供应商认证快速通道、替代料导入流程 ④演练：断供情景桌面推演（如核心芯片断供60天）。每层给出工具建议、实施动作、责任部门，并输出整体建设路线图与投资优先级"\n2. 检查四层是否闭环、措施是否可执行\n3. 复核：按风险影响排序优先建设可视化+预警，定期组织演练验证韧性'},
};

function getTaskHint(courseId, taskIdx) {
  const key = courseId + '_' + taskIdx;
  return TASK_HINTS[key] || null;
}

// ==================== AUTO-GRADING ENGINE ====================
// P1.3: Local heuristic-based task answer grading, no external API needed.
// Scores each answer on 4 dimensions and produces targeted feedback.

function extractKeywords(text) {
  // Extract meaningful Chinese+English terms (2+ chars)
  const terms = new Set();
  const re = /[\u4e00-\u9fa5]{2,}|[a-zA-Z]{2,}|[A-Z]{2,}(?:\s+[A-Z]{2,})?/g;
  let m;
  while ((m = re.exec(text || '')) !== null) {
    const term = m[0].toLowerCase().trim();
    if (term && !/^(的|了|在|是|和|或|与|及|等|这|那|也|都|就|还|要|能|会|可以|需要|必须|应该|进行|使用|通过|根据|按照|针对|对于|关于)$/i.test(term)) {
      terms.add(term);
    }
  }
  return [...terms];
}

function gradeAnswer(userAnswer, taskDesc, refAnswer) {
  const ans = (userAnswer || '').trim();
  const len = ans.length;

  // === Completeness (0-100): length + point count ===
  let completeness = 0;
  if (len < 20) { completeness = 5; }
  else if (len < 60) { completeness = 20; }
  else if (len < 120) { completeness = 40; }
  else if (len < 200) { completeness = 55; }
  else if (len < 350) { completeness = 70; }
  else if (len < 500) { completeness = 85; }
  else { completeness = 95; }
  // Bonus for distinct points (line breaks / numbered items)
  const numLines = ans.split(/\n|。/).filter(l => l.trim().length > 8).length;
  completeness = Math.min(100, completeness + numLines * 3);

  // === Specificity (0-100): concrete details ===
  let specificity = 0;
  const hasCode = /[{}()[\];=]|<[a-z]+>|function|class|const|let|var|import|from|SELECT|WHERE|JOIN|API|JSON|XML|REST|HTTP|POST|GET|PUT|DELETE/i.test(ans);
  const hasNumbers = (ans.match(/\d+/g) || []).length >= 2;
  const hasToolNames = /copilot|cursor|chatgpt|claude|gemini|copilot|通义|文心|kimi|豆包|deepseek|midjourney|dall/i.test(ans);
  const hasMetrics = /[\d.]+%|提升|降低|减少|增加|增长|节省|缩短|提高|优化|改善了?[\d.]+/.test(ans);
  const hasExamples = /例如|比如|举例|实例|案例|场景|示例/.test(ans);
  const hasSteps = /第一步|第二步|第三步|步骤\d|首先.*其次.*最后|1\..*2\..*3\./.test(ans);

  specificity += hasCode ? 25 : 0;
  specificity += hasNumbers ? 20 : 0;
  specificity += hasToolNames ? 20 : 0;
  specificity += hasMetrics ? 15 : 0;
  specificity += hasExamples ? 10 : 0;
  specificity += hasSteps ? 10 : 0;
  specificity = Math.min(100, specificity);

  // === Structure (0-100): organization ===
  let structure = 0;
  const hasHeaders = /[【\[(（]|##|：\s*$|^\d+[.、)]/m.test(ans);
  const hasBullets = /[-*•·]|\d+[.、)]/.test(ans);
  const hasParagraphs = (ans.split(/\n\n+/).length >= 2);
  const usesFullSentences = ans.includes('。') || ans.includes('. ');
  const hasSections = ans.includes('\n') && (hasHeaders || hasBullets);

  structure += hasHeaders ? 30 : 0;
  structure += hasBullets ? 25 : 0;
  structure += hasParagraphs ? 20 : 0;
  structure += usesFullSentences ? 15 : 0;
  structure += hasSections ? 10 : 0;
  structure = Math.min(100, structure);

  // === Relevance (0-100): keyword match against task+reference ===
  let relevance = 0;
  const taskKeywords = extractKeywords((taskDesc || '') + ' ' + (refAnswer || ''));
  const ansLower = ans.toLowerCase();
  const ansKeywords = extractKeywords(ans);
  const ansKWSet = new Set(ansKeywords);

  if (taskKeywords.length > 0) {
    let hits = 0;
    for (const kw of taskKeywords) {
      if (ansLower.includes(kw.toLowerCase())) hits++;
    }
    relevance = Math.min(100, Math.round((hits / Math.min(taskKeywords.length, 15)) * 100));
  } else {
    relevance = 60; // default when no reference
  }

  // === Overall score: weighted average ===
  const overall = Math.round(
    completeness * 0.25 + specificity * 0.30 + structure * 0.15 + relevance * 0.30
  );

  // === Generate feedback ===
  const strengths = [];
  const improvements = [];
  const missingTopics = [];

  if (completeness >= 70) strengths.push('回答内容充实，覆盖了较多细节');
  else if (completeness >= 40) improvements.push('可以展开更多细节，当前回答内容偏简短');
  else improvements.push('回答过于简短，建议详细描述操作过程和思考');

  if (specificity >= 60) strengths.push('回答包含具体工具名称、数据或实例，具有实操性');
  else if (specificity >= 30) improvements.push('建议加入具体工具名称、数据指标或实际案例');
  else improvements.push('请补充具体的AI工具名称、操作步骤或量化结果');

  if (structure >= 60) strengths.push('回答结构清晰，层次分明');
  else improvements.push('建议使用分点、分段或编号来组织答案结构');

  if (relevance >= 70) strengths.push('回答紧扣任务要求，相关度高');
  else if (relevance >= 40) improvements.push('部分回答与任务要求关联不紧密');
  else improvements.push('回答偏离任务主题，建议重新聚焦任务要求');

  // Identify missing topics from reference answer
  if (refAnswer) {
    const refKWs = extractKeywords(refAnswer);
    const ansFlat = ansLower + ' ' + ansKeywords.join(' ');
    const missed = refKWs.filter(kw => {
      return kw.length >= 3 && !ansFlat.includes(kw.toLowerCase());
    }).slice(0, 5);
    if (missed.length > 0) {
      missingTopics.push(...missed);
    }
  }

  // Generate score-based level
  let level = '';
  if (overall >= 85) level = '优秀';
  else if (overall >= 70) level = '良好';
  else if (overall >= 50) level = '及格';
  else level = '需改进';

  return {
    overall,
    level,
    dimensions: {
      completeness: Math.round(completeness),
      specificity: Math.round(specificity),
      structure: Math.round(structure),
      relevance: Math.round(relevance)
    },
    strengths: strengths.slice(0, 3),
    improvements: improvements.slice(0, 3),
    missingTopics: missingTopics.slice(0, 5),
    summary: `综合评分${overall}分（${level}）`
  };
}
// ==================== END AUTO-GRADING ENGINE ====================

// ==================== FINAL QUIZ DATA ====================


// ==================== OPTION PREFIX SANITIZER (#186 v52) ====================
// 老库（v43-v49 反选最长 / V2 电报体）opts 内嵌 "A. " 前缀；UI 洗牌后再拼字母标签
// → 出现 "D. A. …" 双前缀 / "AB" 错乱。修复：引导期一次性深度清洗题库数据；
// 渲染时 cleanOpt 兜底（覆盖课中题等动态数据源），保证任何展示路径不再出现内嵌前缀。
function cleanOpt(o) {
  return (typeof o === 'string') ? o.replace(/^[A-Ea-e][.．、]\s*/, '') : o;
}


// ==================== APP STATE ====================
const S = {
  view:'role', // role|quiz|results|dashboard|course|task|final|admin|map|schedule
  industry:null, role:null,
  // v229：登录后的自适应入口子状态（entry|pickJob|pickRole|pickCourse|pickScene）
  _flow:'entry', _entryJob:null, _entryRole:null, _entryCourse:null, _entryIndustry:null, _entryPosition:null,
  quizIdx:0, quizAnswers:{}, quizScores:null,
  _quizDone:{}, _quizLog:{}, _quizPlan:[], _quizSelectedStep:{}, _quizStartAt:{}, _quizTiming:{}, _quizAllDone:false,
  courseIdx:null, courseTaskIdx:0, courseProgress: loadOwnedJSON('ai_training_progress'), // v157 按账号分桶
  questProg: loadOwnedJSON('ai_training_quest'), quest:null, combo:0,
  finalAnswers:[], finalSubjAnswers:{}, finalScore:null, finalSubmitted:false, finalShowHint:{},
  taskShowHint:{}, taskShowAnswer:{},
  quizShown:{}, quizActive:-1,
  transcriptOpen: false,
  employees: JSON.parse(localStorage.getItem('ai_training_employees') || '[]'),
  currentEmployee: null,
  pptCurrentSlide:0, voicePlaying:false, voicePaused:false, voiceRate:1.0,
  companies: JSON.parse(localStorage.getItem('aidax_companies') || '[]'),
  users: JSON.parse(localStorage.getItem('aidax_users') || '[]'),
  adminLogFilter: { date:'', month:'' },
  _sms: null, _loginTab: 'personal', _lastCompanyCreds: null,
  _cloudJwt: localStorage.getItem('aidax_cloud_jwt') || null, // v75b：登录后由 mint-token 签发，sbClient 优先使用；无则回退 anon
  _cloudJwtAt: parseInt(localStorage.getItem('aidax_cloud_jwt_at') || '0', 10) || 0
};

// P2-2：测评完成 → 落「逐学员测评结果」（localStorage + Supabase 异步镜像，复用 DB.put 管道）
// 这是「测评常模 / 前后测ROI」的数据底座：云端此前只有逐题日志，没有逐学员最终定级。
S.saveQuizResult = function () {
  try {
    var sess = (typeof getSessionSafe === 'function') ? getSessionSafe() : (S.session || {});
    var tenant = (sess && (sess.companyId || sess.company)) || '';
    var cyc = (typeof currentCycleForMe === 'function') ? currentCycleForMe() : null;
    var rec = {
      id: S._quizSessionId || uid('q_'),
      ts: Date.now(),
      owner: (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '',
      ownerKey: (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '', // RLS 隔离键（aidax_visible 匹配）
      tenant: tenant,
      company: tenant, // RLS 隔离键（aidax_visible 匹配 company）
      industry: S.industry || '',
      role: S.role || '',
      // 8 维最终定级（0-4）；缺失维补 0，保证 8 维齐全
      dims: (function () {
        var d = {};
        for (var k in AI_DIMS) d[k] = (S.quizAnswers && typeof S.quizAnswers[k] === 'number') ? S.quizAnswers[k] : 0;
        return d;
      })(),
      composite: (S._composite && typeof S._composite.overall === 'number') ? S._composite.overall : 0, // 0-100 综合（基础30%+岗位70%）
      adaptive: (S._quizResult && typeof S._quizResult.overall === 'number') ? S._quizResult.overall : 0, // 0-100 岗位8维加权
      base: (S._baseResult && typeof S._baseResult.pct === 'number') ? S._baseResult.pct : 0,           // 0-100 基础素养
      // P2-3：前后测归属（期次来自管理端激活配置；无激活期次则记空，不参与 ROI 报告）
      cycleId: cyc ? cyc.id : '',
      phase: S._quizPhase || (cyc ? cyc.phase : 'post'),
      learnerName: (sess && (sess.name || sess.user)) || '',                                            // 明细表可读名
      // P3-1：本次测评命中企业自建题数量（>0 说明该结果含企业自有题，与平台常模口径需区分）
      customUsed: S._cbUsed || 0
    };
    DB.put('quiz_results', rec);
  } catch (e) { /* 落库失败不影响测评结果展示（fail-safe） */ }
};

function saveEmployees() {
  localStorage.setItem('ai_training_employees', JSON.stringify(S.employees));
}
// 旧数据兼容：为缺失 id 的存量员工补 id（仅本地，便于云端 upsert 主键对齐）
S.employees.forEach(function(e){ if (e && !e.id) e.id = uid('e_'); });
saveEmployees();

function saveProgress() {
  localStorage.setItem(ownedKey('ai_training_progress'), JSON.stringify(S.courseProgress));
}

// ==================== IN-COURSE QUIZ ENGINE (P2.1) ====================
function getCourseQuizzes(courseId) {
  const content = getCourseContent(courseId);
  return (content && content.quizzes) ? content.quizzes : [];
}

function getQuizResult(courseId, quizIdx) {
  var prog = S.courseProgress[courseId] || {};
  var results = prog.quizResults || {};
  return results[quizIdx] || null;
}

function saveQuizResult(courseId, quizIdx, result) {
  var prog = S.courseProgress[courseId] || {};
  if (!prog.quizResults) prog.quizResults = {};
  prog.quizResults[quizIdx] = result;
  S.courseProgress[courseId] = prog;
  saveProgress();
}

function getTotalQuizStats(courseId) {
  var prog = S.courseProgress[courseId] || {};
  var results = prog.quizResults || {};
  var total = Object.keys(results).length;
  var correct = 0;
  for (var k in results) { if (results[k].correct) correct++; }
  return { total: total, correct: correct, rate: total > 0 ? Math.round(correct/total*100) : 0 };
}

function renderQuizPopup(courseId, quizIdx) {
  var quizzes = getCourseQuizzes(courseId);
  if (!quizzes || quizIdx >= quizzes.length) return '';
  var quiz = quizzes[quizIdx];
  var prevResult = getQuizResult(courseId, quizIdx);
  var answered = !!prevResult;
  var isCorrect = answered && prevResult.correct;
  var labels = ['A', 'B', 'C', 'D'];

  // P2.2: Score stats
  var stats = getTotalQuizStats(courseId);
  var scorePct = stats.rate;

  var html = '<div class="quiz-popup-overlay" id="quizPopup'+quizIdx+'">';
  html += '<div class="quiz-popup-card">';
  // P2.2: Progress bar
  html += '<div class="qp-progress-bar"><div class="qp-progress-fill" style="width:'+((quizIdx+1)/quizzes.length*100)+'%"></div></div>';
  html += '<span class="qp-badge">课中测验 '+(quizIdx+1)+'/'+quizzes.length+'</span>';
  html += '<div class="qp-question">'+escapeHtml(quiz.q)+'</div>';

  quiz.opts.forEach(function(opt, oi) {
    var cls = 'qp-option';
    if (answered) {
      if (oi === quiz.ans) cls += ' reveal-correct';
      if (oi === prevResult.answer && !isCorrect) cls += ' selected-wrong';
      if (oi === prevResult.answer && isCorrect) cls += ' selected-correct';
    }
    html += '<button class="'+cls+'" '+(answered?'disabled':'')+' data-action="answerQuizQ" data-cid="'+courseId+'" data-qidx="'+quizIdx+'" data-ans="'+oi+'">'+labels[oi]+'. '+escapeHtml(opt)+'</button>';
  });

  if (answered) {
    html += '<div class="qp-feedback '+(isCorrect?'correct':'wrong')+'">';
    html += isCorrect ? '✅ 回答正确！+10分' : '❌ 回答错误';
    html += '</div>';
    // P2.2: Score stats row
    html += '<div class="qp-score-row">';
    html += '<div class="qp-score-badge good">✅ '+stats.correct+' 正确</div>';
    html += '<div class="qp-score-badge bad">❌ '+(stats.total-stats.correct)+' 错误</div>';
    html += '<div class="qp-score-badge good">📊 '+stats.rate+'% 正确率</div>';
    html += '</div>';
    html += '<div class="qp-explain">'+escapeHtml(quiz.explain)+'</div>';
    html += '<button class="qp-btn" data-action="closeQuiz">继续学习 →</button>';
  } else {
    html += '<div class="qp-explain" style="text-align:center;margin-top:12px;color:var(--text3);">请选择一个答案</div>';
  }

  html += '</div></div>';
  return html;
}

S.submitQuizAnswer = function(courseId, quizIdx, answer) {
  var quizzes = getCourseQuizzes(courseId);
  if (!quizzes || quizIdx >= quizzes.length) return;
  var quiz = quizzes[quizIdx];
  var correct = (answer === quiz.ans);

  saveQuizResult(courseId, quizIdx, { answer: answer, correct: correct, time: Date.now() });

  // Re-render the quiz popup with result
  var oldPopup = document.getElementById('quizPopup'+quizIdx);
  if (oldPopup) {
    oldPopup.outerHTML = renderQuizPopup(courseId, quizIdx);
    // Re-bind events since we replaced HTML
    bindQuizEvents();
  }
};

S.closeQuizPopup = function() {
  var popups = document.querySelectorAll('.quiz-popup-overlay');
  popups.forEach(function(p) { p.remove(); });
  S.quizActive = -1;
};

function bindQuizEvents() {
  // Re-bind quiz answer and close buttons after HTML replacement
  document.querySelectorAll('[data-action="answerQuizQ"]').forEach(function(btn) {
    btn.onclick = function() {
      var cid = btn.getAttribute('data-cid');
      var qidx = parseInt(btn.getAttribute('data-qidx'));
      var ans = parseInt(btn.getAttribute('data-ans'));
      S.submitQuizAnswer(cid, qidx, ans);
    };
  });
  document.querySelectorAll('[data-action="closeQuiz"]').forEach(function(btn) {
    btn.onclick = function() { S.closeQuizPopup(); };
  });
}

function checkQuizTrigger(courseId) {
  var quizzes = getCourseQuizzes(courseId);
  if (!quizzes || quizzes.length === 0) return;
  var currentSlide = S.pptCurrentSlide;

  // Find the first unanswered quiz whose triggerSlide <= currentSlide
  for (var i = 0; i < quizzes.length; i++) {
    if (quizzes[i].triggerSlide === currentSlide) {
      var key = S.courseIdx+'_'+courseId+'_q'+i;
      if (!S.quizShown[key]) {
        S.quizShown[key] = true;
        S.quizActive = i;
        showQuizOnSlide(courseId, i);
        return;
      }
    }
  }
}

function showQuizOnSlide(courseId, quizIdx) {
  // Insert quiz popup into the PPT container
  var container = document.getElementById('pptContainer');
  if (!container) return;
  var existing = container.querySelector('.quiz-popup-overlay');
  if (existing) existing.remove();
  var quizHTML = renderQuizPopup(courseId, quizIdx);
  container.insertAdjacentHTML('beforeend', quizHTML);
  bindQuizEvents();
}

// ==================== 登录体系 + 管理面板 + 访问日志 + 企业管理（v68）====================
// ---- 平台管理员密码（哈希存储，避免明文；默认 aidax2026）----
function adminPwdHash(p){ var h=0; p=''+p; for (var i=0;i<p.length;i++){ h=(h*31 + p.charCodeAt(i))>>>0; } return 'h' + h.toString(16); }
function getAdminPwdHash(){ var local = localStorage.getItem('aidax_admin_pwd'); return local || adminPwdHash('aidax2026'); }
function setAdminPwd(p){ localStorage.setItem('aidax_admin_pwd', adminPwdHash(p)); }

// ---- 企业账号（管理员生成专属登录ID+密码）----
function companyByLoginId(loginId){ return (S.companies||[]).find(function(c){ return c.loginId === loginId; }); }

// ---- P1-4 订阅/席位计量（¥399/人/年 · 按席位 · v1 线下合同+对公，不接支付网关）----
function seatUsed(companyId){
  if (!companyId) return 0;
  return (S.users||[]).filter(function(u){ return u.companyId === companyId; }).length;
}
function licenseState(co){
  if (!co) return 'none';
  if (co.seatStatus === 'paused') return 'paused';
  var now = Date.now();
  var start = co.licenseStart ? Date.parse(co.licenseStart) : 0;
  var end = co.licenseEnd ? Date.parse(co.licenseEnd) : 0;
  if (end && now > end) return 'expired';
  if (start && now < start) return 'pending';
  return 'active';
}
function seatCapacity(co){
  var used = seatUsed(co && co.id);
  var total = (co && co.seatTotal) ? co.seatTotal : 0;
  return { used: used, total: total, unlimited: total === 0 };
}
function canAcceptSeat(co){
  if (!co || co.active === false) return { ok:false, reason:'企业账号已停用' };
  var st = licenseState(co);
  if (st === 'expired') return { ok:false, reason:'企业授权已过期，请联系管理员续费' };
  if (st === 'paused') return { ok:false, reason:'企业席位已暂停，请联系管理员' };
  var cap = seatCapacity(co);
  if (!cap.unlimited && cap.used >= cap.total) return { ok:false, reason:'该企业席位已满（'+cap.used+'/'+cap.total+'），请联系管理员增购或续费' };
  return { ok:true };
}
function seatPriceYuan(){ var c = (window.AIDAX_CONFIG||{}); return Math.round((c.seatPriceCents||39900)/100*100)/100; }
function seatPeriodDays(){ var c = (window.AIDAX_CONFIG||{}); return c.seatPeriodDays||365; }
function licenseBadge(co){
  var st = licenseState(co);
  if (st === 'none') return '<span style="color:var(--text3)">未配置</span>';
  if (st === 'expired') return '<span style="color:var(--red)">已过期</span>';
  if (st === 'paused') return '<span style="color:var(--orange)">已暂停</span>';
  if (st === 'pending') return '<span style="color:var(--orange)">未开始</span>';
  var end = co.licenseEnd ? Date.parse(co.licenseEnd) : 0;
  var days = end ? Math.ceil((end - Date.now())/86400000) : 0;
  var col = days <= 15 ? 'var(--orange)' : 'var(--green)';
  return '<span style="color:'+col+'">有效（剩 '+days+' 天）</span>';
}
function genCompanyCreds(){
  var loginId = 'CO-' + Math.random().toString(36).slice(2,6).toUpperCase();
  var pwd = Math.random().toString(36).slice(2,8);
  return { loginId: loginId, pwd: pwd };
}

// ==================== v74 数据可见范围（账号级隔离：非管理员只能看到自己的成绩）====================
/**
 * v182: 会话字段补齐——为授权分档(TIER_MATRIX)提供 plan/isSub。
 * 保守原则：企业账号若会话缺字段，从 aidax_companies 按 loginId 反查；
 *          查不到时 isSub=false(按企业管理员档)、plan='pro'(行业专业版)——一律放大，
 *          确保历史会话/老学员不会被误判降级挡在行业深版课外。
 * 只补齐、不覆盖已有值，故不改动任何现有登录/课程/测评行为。
 */
function normalizeSession(s){
  if (!s || typeof s !== 'object') return s || {};
  if (s.loginType === 'ent' || s.role === 'ent'){
    var needSub = (typeof s.isSub !== 'boolean');
    var needPlan = !s.plan;
    if (needSub || needPlan){
      var co = null;
      try {
        var comps = JSON.parse(localStorage.getItem('aidax_companies') || '[]') || [];
        for (var i=0;i<comps.length;i++){ if (comps[i] && comps[i].loginId === s.loginId){ co = comps[i]; break; } }
      } catch(e){}
      if (needSub) s.isSub = !!(co && co.isSub);        // 查不到→主账号(ent)，放大
      if (needPlan) s.plan = (co && co.plan) || 'pro';  // 查不到→pro，放大
    }
  }
  return s;
}
function getSessionSafe(){ try { return normalizeSession(JSON.parse(localStorage.getItem('ai_training_session') || '{}') || {}); } catch(e){ return {}; } }
// 账号唯一标识：管理员=admin；企业账号=ent:企业ID；注册用户=user:注册ID；游客=guest:公司:手机号:个人ID
function currentOwnerKey(){
  var s = getSessionSafe();
  if (s.role === 'admin') return 'admin';
  if (s.role === 'ent') return 'ent:' + (s.companyId || s.company || '');
  if (s.loginType === 'user' && s.loginId) return 'user:' + s.loginId;
  if (s.loginType === 'guest' && s.loginId) return 'guest:' + (s.company || '') + ':' + s.phone + ':' + s.loginId;
  if (s.phone) return 'guest:' + (s.company || '') + ':' + s.phone;
  if (s.loginId) return 'user:' + s.loginId;
  return '';
}
// v163：学习数据按「人」分桶。
// currentOwnerKey 是「租户归属」（云端 RLS、企业看板按公司聚合），不能再兼做学习数据归属：
// 企业账号（role=ent）在它眼里永远是 'ent:<companyId>'，同公司所有人共用一份测评档案与进度。
// personOwnerKey 只在 ent 上做加细，其余角色与 currentOwnerKey 完全一致。
function personOwnerKey(){
  var s = getSessionSafe() || {};
  if (s.role !== 'ent') return currentOwnerKey();
  /* v164：企业学习数据按「登录账号」分桶 —— 一个 CO 账号就是一份记录。
     同一企业要多人各自独立，就在后台给每人增发一个账号（同公司、不同登录 ID）。 */
  if (s.loginId) return 'ent:acct:' + s.loginId;
  var co = s.companyId || s.company || '';
  return 'ent:' + co;   // 拿不到登录账号时退回企业级，不制造空桶
}
// v164：老会话没记登录账号（v163 及更早的会话），能唯一确定就补上 —— 否则学习数据仍按公司共享。
function backfillEntLoginId(){
  var s = getSessionSafe() || {};
  if (s.role !== 'ent' || s.loginId) return;
  var cid = s.companyId || '';
  var accs = (S.companies || []).filter(function(c){
    return c && c.active !== false && ((c.companyId || c.id) === cid) && !c.isSub;
  });
  if (accs.length !== 1) return;              // 一个公司多个账号时无法判断是谁，按账号旧行为兜底
  s.loginId = accs[0].loginId;
  try { localStorage.setItem('ai_training_session', JSON.stringify(s)); } catch(e){}
}
// v164：本机老桶（v163 的 'ent:<公司>:姓名' / 更早的 'ent:<公司>'）在账号首次登录时整体接管到
// 'ent:acct:<登录账号>'。一台设备每个账号只结算一次，后来的账号不会再拿一遍别人的老数据。
// v164b：老桶与当前账号桶同名时合并（当前账号的键优先，老桶只补缺；units/quizzes 这类子表逐项补）
function mergeBucket(nk, ov){
  try {
    var nv = localStorage.getItem(nk); if (nv == null) { localStorage.setItem(nk, ov); return; }
    var a = JSON.parse(nv), b = JSON.parse(ov);
    if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a)) return;
    Object.keys(b).forEach(function(k){
      if (a[k] === undefined) { a[k] = b[k]; return; }
      if (a[k] && b[k] && typeof a[k] === 'object' && typeof b[k] === 'object' && !Array.isArray(a[k])) {
        Object.keys(b[k]).forEach(function(k2){ if (a[k2] === undefined) a[k][k2] = b[k][k2]; });
      }
    });
    localStorage.setItem(nk, JSON.stringify(a));
  } catch (e) {}
}
function migrateEntBuckets(){
  var s = getSessionSafe() || {};
  if (s.role !== 'ent' || !s.loginId) return;
  var target = 'ent:acct:' + s.loginId;
  var pref = 'ent:' + (s.companyId || s.company || '');
  var kEmp = 'aidax_ent_migr_emp:' + s.loginId;
  var kKv  = 'aidax_ent_migr_kv:' + s.loginId;
  // ① 测评档案里的归属
  try {
    if (!localStorage.getItem(kEmp)) {
      var changed = 0;
      (S.employees || []).forEach(function(e){
        var k = (e && e.ownerKey) || '';
        if (k === pref || k.indexOf(pref + ':') === 0) { e.ownerKey = target; changed++; }
      });
      if (changed) saveEmployees();
      localStorage.setItem(kEmp, '1');
    }
  } catch (e) {}
  // ② 学习进度 / 任务等按 ownerKey 分桶的本地键
  try {
    if (!localStorage.getItem(kKv)) {
      var keys = [];
      for (var i = 0; i < localStorage.length; i++) { var kk = localStorage.key(i); if (kk) keys.push(kk); }
      keys.forEach(function(k){
        var idx = k.lastIndexOf('::'); if (idx < 0) return;
        var own = k.slice(idx + 2);
        if (own !== pref && own.indexOf(pref + ':') !== 0) return;
        var nk = k.slice(0, idx + 2) + target, ov = localStorage.getItem(k) || '';
        if (localStorage.getItem(nk) == null) { localStorage.setItem(nk, ov); }
        else { mergeBucket(nk, ov); }
        localStorage.removeItem(k);
      });
      localStorage.setItem(kKv, '1');
    }
  } catch (e) {}
}
// v157：学习数据也要按账号分桶。
// 原来 ai_training_progress / ai_training_quest 是「一台电脑一个键」，同一浏览器换个游客账号登录，
// 新账号会直接继承上一个人的学习进度 —— 看起来就是「两个人有同一份记录」。
// 这里只把键按 ownerKey 分桶，不动数据结构；课程页 tools/patch_owner_scope.py 用的是同一套规则。
var _OWNED_KEYS = ['ai_training_progress', 'ai_training_quest'];
// 这台机器上到底有没有「我」的痕迹：有本账号的档案，或有一条能对上我的老档案。
// v162：原来只要存在**任何**无主档案就允许认领 —— 本机留着一条 v157 之前的数据，
// 之后每个新账号都会把同一份老进度认领走，换谁看到的都是同一个人的记录。
// 现在要求老档案能对上我的登录ID / 手机号 / 姓名+公司，并且一台设备每类数据只结算一次。
function legacyLooksLikeMe(e){
  var s = getSessionSafe() || {};
  if (!e || e.ownerKey) return false;
  if (s.loginId && e.loginId && String(e.loginId) === String(s.loginId)) return true;
  if (s.phone && e.phone && String(e.phone) === String(s.phone)) return true;
  if (s.name && e.name && s.company && e.company && e.name === s.name && e.company === s.company) return true;
  return false;
}
function deviceHasMyRecords(own){
  try {
    var es = JSON.parse(localStorage.getItem('ai_training_employees') || '[]') || [];
    return es.some(function(e){ return e && (e.ownerKey || '') === own; }) || es.some(legacyLooksLikeMe);
  } catch (e) { return false; }
}
function ownedKey(base){
  var own = personOwnerKey();                  // v163：学习进度按人分桶（企业账号不再全公司一份）
  if (!own) return base;                       // 未登录：保持旧行为，匿名也能用
  try {
    var key = base + '::' + own;
    if (localStorage.getItem(key) == null) {
      var mark = 'aidax_claim_' + base;
      if (!localStorage.getItem(mark) && deviceHasMyRecords(own)) {
        var legacy = localStorage.getItem(base);
        if (legacy != null) { localStorage.setItem(key, legacy); localStorage.setItem(mark, own); }
      }
    }
    return key;
  } catch (e) { return base; }
}
function loadOwnedJSON(base){
  try { return JSON.parse(localStorage.getItem(ownedKey(base)) || '{}') || {}; } catch (e) { return {}; }
}
// 切换账号后重新绑定本人数据（登录处统一调用，避免把上一个人的进度带进新会话）
S.rebindOwned = function(){
  S._scopeDone = false;
  S.currentEmployee = null;
  try { backfillEntLoginId(); } catch (e) {}  // v164：老会话补上登录账号
  try { migrateEntBuckets(); } catch (e) {}   // v164：老桶接管到本账号（档案 + 本地键）
  try { S.courseProgress = loadOwnedJSON('ai_training_progress'); } catch (e) {}
  try { S.questProg = loadOwnedJSON('ai_training_quest'); } catch (e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}
};
// 档案归属：v74 之前的历史记录无 ownerKey（视为无主档案，仅管理员可见）
function empOwnerKey(e){ return (e && e.ownerKey) || ''; }
function isManagerRole(){ var r = getSessionSafe().role; return r === 'admin' || r === 'ent'; }
// 学习端可见档案：管理员=全部；其他账号=仅自己
function myEmployees(){
  if (getSessionSafe().role === 'admin') return S.employees.slice();
  var mine = personOwnerKey();                 // v163：只认自己的档案
  if (!mine) return [];
  return S.employees.filter(function(e){ return empOwnerKey(e) === mine; });
}
// 管理端可见档案：管理员=全部；企业账号=仅本企业；其他账号=空
function teamEmployees(){
  var s = getSessionSafe();
  if (s.role === 'admin') return S.employees.slice();
  if (s.role === 'ent') return S.employees.filter(function(e){
    return (s.companyId && e.companyId === s.companyId) || (s.company && e.company === s.company);
  });
  return [];
}
// v157：不再把别人的档案「搬走」，只做两件事——
// ① 把老版本搬进 hidden 的记录合回本地（不回填就等于把上一个人的数据弄丢了）
// ② 清掉运行时指向上一个人的引用
// 谁能看到谁，一律由读取侧（myEmployees / teamEmployees / loadEmployee）按 ownerKey 判定；
// 原来那种「换账号就把别人的记录移出 localStorage」的做法，会让本人再登回来时档案凭空消失。
function scopeLocalEmployees(){
  restoreHiddenEmployees();
  S.currentEmployee = null;
}
function restoreHiddenEmployees(){
  var raw = null;
  try { raw = localStorage.getItem('aidax_employees_hidden'); } catch(e){ return; }
  if (!raw) return;
  localStorage.removeItem('aidax_employees_hidden');
  var hidden = [];
  try { hidden = JSON.parse(raw) || []; } catch(e){ hidden = []; }
  if (!hidden.length) return;
  var map = {};
  hidden.forEach(function(e){ if (e && e.id) map[e.id] = e; });
  S.employees.forEach(function(e){ if (e && e.id) map[e.id] = e; });
  S.employees = Object.keys(map).map(function(k){ return map[k]; });
  saveEmployees();
}

// ---- 登录逻辑 ----
S.loginTab = function(t){ S._loginTab = t; render(); };
S.verifyCode = function(phone, code){
  if (!S._sms || S._sms.phone !== phone) return false;
  if (Date.now() > S._sms.exp) return false;
  return S._sms.code === String(code);
};
S.doLoginPersonal = function(){
  var name = (document.getElementById('loginName')||{}).value || '';
  var company = (document.getElementById('loginCompany')||{}).value || '';
  var phone = (document.getElementById('loginPhone')||{}).value || '';
  var code = (document.getElementById('loginCode')||{}).value || '';
  if (!name.trim()) { alert('请填写姓名'); return; }
  if (!company.trim()) { alert('请填写公司名称'); return; }
  if (!/^1[3-9]\d{9}$/.test(phone)) { alert('请输入有效的 11 位手机号'); return; }
  if (!S.verifyCode(phone, code)) { alert('验证码错误或已过期，请重新获取'); return; }
  var session = { user: name.trim(), name: name.trim(), role:'learner', company: company.trim(), phone: phone, loginType:'learner', verified:true };
  localStorage.setItem('ai_training_session', JSON.stringify(session));
  S.rebindOwned();                  // v162：切人就要切断上一个人的进度引用
  recordAccess('login');
  S.view = 'role'; S._flow = 'entry'; render();
};
S.doLoginEnt = function(){
  var loginId = (document.getElementById('entLoginId')||{}).value || '';
  var pwd = (document.getElementById('entPwd')||{}).value || '';
  var name = (document.getElementById('entName')||{}).value || '';
  var phone = (document.getElementById('entPhone')||{}).value || '';
  var code = (document.getElementById('entCode')||{}).value || '';
  var co = companyByLoginId(loginId.trim());
  if (!co || !co.active) { alert('企业登录ID不存在或已停用'); return; }
  if (co.pwdHash !== adminPwdHash(pwd)) { alert('企业密码错误'); return; }
  if (!name.trim()) { alert('请填写姓名'); return; }
  if (!/^1[3-9]\d{9}$/.test(phone)) { alert('请输入有效的 11 位手机号'); return; }
  if (!S.verifyCode(phone, code)) { alert('验证码错误或已过期，请重新获取'); return; }
  var session = { user: name.trim(), name: name.trim(), personId: name.trim(), role:'ent', company: co.name, companyId: (co.companyId || co.id), loginId: co.loginId, phone: phone, loginType:'ent', verified:true, isSub: !!co.isSub, plan: co.plan || 'pro' }; // v164分桶 / v182补授权字段
  localStorage.setItem('ai_training_session', JSON.stringify(session));
  S.rebindOwned();                  // v162：切人就要切断上一个人的进度引用
  recordAccess('login');
  S.view = 'role'; S._flow = 'entry'; render();
};
S.doLoginAdmin = function(){
  var pwd = (document.getElementById('adminPwd')||{}).value || '';
  if (adminPwdHash(pwd) !== getAdminPwdHash()) { alert('管理员密码错误'); return; }
  var session = { user:'管理员', role:'admin', loginType:'admin' };
  localStorage.setItem('ai_training_session', JSON.stringify(session));
  S.rebindOwned();
  if (sbClient()) { DB.hydrate(function(){ S.companies = DB.all('companies'); S.view='admin'; render(); }); }
  else { S.view='admin'; render(); }
};

// ---- 企业管理（管理员生成企业专属登录ID+密码）----
S.genCompany = function(){
  var name = (document.getElementById('newCompanyName')||{}).value || '';
  var c = genCompanyCreds();
  var rec = { id: uid('c_'), loginId: c.loginId, pwdHash: adminPwdHash(c.pwd), name: name.trim() || ('企业'+c.loginId), active: true, createdAt: Date.now() };
  DB.put('companies', rec); S.companies = DB.all('companies');
  S._lastCompanyCreds = { loginId: rec.loginId, pwd: c.pwd, name: rec.name };
  showToast('已生成企业账号：' + rec.loginId + ' / 密码 ' + c.pwd);
  render();
};
S.regenCompanyPwd = function(id){
  var co = (S.companies||[]).find(function(c){ return c.id===id; }); if (!co) return;
  var c = genCompanyCreds();
  co.pwdHash = adminPwdHash(c.pwd); DB.put('companies', co); S.companies = DB.all('companies');
  S._lastCompanyCreds = { loginId: co.loginId, pwd: c.pwd, name: co.name };
  showToast('已重置密码：' + co.loginId + ' / ' + c.pwd); render();
};
S.toggleCompany = function(id){
  var co = (S.companies||[]).find(function(c){ return c.id===id; }); if (!co) return;
  co.active = !co.active; DB.put('companies', co); S.companies = DB.all('companies'); render();
};
// v164：给同一企业增发一个学员账号（同公司、不同登录 ID）→ 每人一份学习记录
S.addSubAccount = function(id){
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  var label = (prompt('这个学员的姓名（用于后台识别，可留空）', '') || '').trim();
  var c = genCompanyCreds();
  var tail = String(((S.companies||[]).filter(function(x){ return (x.companyId||'') === co.id; }).length + 1));
  if (tail.length < 2) tail = '0' + tail;
  var rec = { id: uid('c_'), loginId: c.loginId + '-' + tail, pwdHash: adminPwdHash(c.pwd), name: co.name,
              label: label, active: true, createdAt: Date.now(), companyId: co.id, isSub: true };
  DB.put('companies', rec); S.companies = DB.all('companies');
  S._lastCompanyCreds = { loginId: rec.loginId, pwd: c.pwd, name: co.name + (label ? ' · ' + label : '') };
  showToast('已生成学员账号：' + rec.loginId + ' / ' + c.pwd);
  render();
};
S.delSubAccount = function(id){
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  if (!confirm('删除学员账号 ' + co.loginId + '？该账号的学习记录会留在本机，换号后不再显示。')) return;
  DB.del('companies', id); S.companies = DB.all('companies'); render();
};
S.delCompany = function(id){
  if (!confirm('确认删除该企业账号？')) return;
  DB.del('companies', id); S.companies = DB.all('companies'); render();
};
// v182：设置企业/学员账号的套餐档位（std=标准版¥399 / pro=行业专业版¥699）
// 仅平台管理员可改；写入 companies 表 doc，登录时随 isSub 一起进会话、mint-token 从 DB 读进 JWT。
// 缺省为 pro（放大），避免历史账号被误判降级。
S.setCompanyPlan = function(id, plan){
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  if (session.role !== 'admin') { showToast('仅平台管理员可修改套餐'); return; }
  if (plan !== 'std' && plan !== 'pro') { showToast('未知套餐档位'); return; }
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  if (co.plan === plan) return;
  co.plan = plan; DB.put('companies', co); S.companies = DB.all('companies');
  showToast('已设为' + (plan === 'pro' ? '行业专业版' : '标准版') + '：' + co.loginId);
  render();
};
// ---- P1-4 订阅/席位管理动作（仅平台管理员可改；企业管理员仅可查看）----
S.seatSave = function(id){
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  if (session.role !== 'admin') { showToast('仅平台管理员可修改席位配置'); return; }
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  var totalRaw = (document.getElementById('seat_'+id)||{}).value || '';
  var total = parseInt(totalRaw, 10);
  if (totalRaw.trim() && (isNaN(total) || total < 0)) { alert('席位必须为非负整数'); return; }
  co.seatTotal = totalRaw.trim() ? total : 0;
  co.licenseStart = (document.getElementById('ls_'+id)||{}).value || '';
  co.licenseEnd = (document.getElementById('le_'+id)||{}).value || '';
  if (!co.seatStatus) co.seatStatus = 'active';
  DB.put('companies', co); S.companies = DB.all('companies');
  showToast('已保存「'+co.name+'」席位配置'); render();
};
S.seatRenew = function(id){
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  if (session.role !== 'admin') { showToast('仅平台管理员可续费'); return; }
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  var days = seatPeriodDays();
  var base = co.licenseEnd ? Date.parse(co.licenseEnd) : 0;
  if (!base || base < Date.now()) base = Date.now();
  var end = new Date(base + days*86400000);
  co.licenseEnd = end.toISOString().slice(0,10);
  if (!co.licenseStart) co.licenseStart = new Date().toISOString().slice(0,10);
  co.seatStatus = 'active';
  DB.put('companies', co); S.companies = DB.all('companies');
  showToast('已续费「'+co.name+'」'+days+' 天（至 '+co.licenseEnd+'）'); render();
};
S.seatToggle = function(id){
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  if (session.role !== 'admin') { showToast('仅平台管理员可操作'); return; }
  var co = (S.companies||[]).find(function(c){ return c.id === id; }); if (!co) return;
  co.seatStatus = (co.seatStatus === 'paused') ? 'active' : 'paused';
  DB.put('companies', co); S.companies = DB.all('companies');
  showToast(co.seatStatus === 'paused' ? ('已暂停「'+co.name+'」席位（新学员将无法绑定）') : ('已恢复「'+co.name+'」席位')); render();
};
S.adminSetPwd = function(){
  var p = (document.getElementById('newAdminPwd')||{}).value || '';
  if (p.length < 6) { alert('密码至少 6 位'); return; }
  setAdminPwd(p); showToast('管理员密码已更新'); render();
};
// v137：日志筛选已并入通用筛选条（S._af.logs），这里仅保留兼容入口
S.logFilterApply = function(){
  S._af = S._af || {}; S._af.logs = S._af.logs || {};
  var d = document.getElementById('logDate'); if (d) S._af.logs.day = d.value || '';
  render();
};
S.logFilterClear = function(){ S._af = S._af || {}; S._af.logs = {}; render(); };

// ---- 渲染：登录首屏 ----
function renderLogin(){
  var tab = S._loginTab || 'personal';
  function tabBtn(id, label){ return '<button class="admin-tab'+(tab===id?' active':'')+'" data-action="loginTab" data-tab="'+id+'">'+label+'</button>'; }
  var html = '<div style="max-width:460px;margin:30px auto;padding:0 16px;">'
    + '<div class="text-center mb-4"><h1 style="font-size:22px;font-weight:700;">AI达学 · AIDAX</h1>'
    + '<p style="color:var(--text2);font-size:13px;">请先登录后开始 AI 技能测评</p></div>'
    + '<div class="card"><div class="admin-tabs" style="margin-bottom:16px">'
    + tabBtn('personal','学员/游客/员工') + tabBtn('ent','企业专属登录') + tabBtn('admin','管理员') + '</div>';
  var fi = 'padding:10px 12px;border:1px solid var(--border);border-radius:8px;font-size:14px;width:100%;box-sizing:border-box';
  var fl = 'display:block;font-size:13px;color:var(--text2);margin-bottom:6px';
  if (tab === 'personal') {
    html += '<div style="margin-bottom:12px"><label style="'+fl+'">姓名 *</label><input id="loginName" style="'+fi+'" placeholder="请输入姓名"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">公司名称 *</label><input id="loginCompany" style="'+fi+'" placeholder="请输入所属公司名称"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">手机号 *</label><input id="loginPhone" style="'+fi+'" placeholder="11 位手机号" maxlength="11"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">验证码 *</label><div style="display:flex;gap:8px"><input id="loginCode" style="'+fi+';flex:1" placeholder="6 位验证码" maxlength="6"><button class="btn btn-outline btn-sm" data-action="sendCode">发送验证码</button></div></div>'
      + '<button class="btn btn-primary" style="width:100%;margin-top:8px" data-action="doLoginPersonal">登录并开始测评</button>';
  } else if (tab === 'ent') {
    html += '<div style="margin-bottom:12px"><label style="'+fl+'">企业登录ID *</label><input id="entLoginId" style="'+fi+'" placeholder="管理员分配的企业登录ID"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">企业密码 *</label><input id="entPwd" type="password" style="'+fi+'" placeholder="企业专属密码"></div>'
      + '<div style="font-size:12px;color:var(--text3);margin:-4px 0 10px">登录成功后公司名称自动带入，仍需填写本人信息</div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">姓名 *</label><input id="entName" style="'+fi+'" placeholder="请输入姓名"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">手机号 *</label><input id="entPhone" style="'+fi+'" placeholder="11 位手机号" maxlength="11"></div>'
      + '<div style="margin-bottom:12px"><label style="'+fl+'">验证码 *</label><div style="display:flex;gap:8px"><input id="entCode" style="'+fi+';flex:1" placeholder="6 位验证码" maxlength="6"><button class="btn btn-outline btn-sm" data-action="sendCode">发送验证码</button></div></div>'
      + '<button class="btn btn-primary" style="width:100%;margin-top:8px" data-action="doLoginEnt">企业登录</button>';
  } else {
    html += '<div style="margin-bottom:12px"><label style="'+fl+'">管理员密码 *</label><input id="adminPwd" type="password" style="'+fi+'" placeholder="请输入管理员密码"></div>'
      + '<button class="btn btn-primary" style="width:100%;margin-top:8px" data-action="doLoginAdmin">进入管理面板</button>'
      + '<p style="font-size:12px;color:var(--text3);margin-top:10px">默认密码 aidax2026，首次进入可在「企业管理」中修改。</p>';
  }
  html += '</div></div>';
  return html;
}

// ---- 渲染：访问日志（#2 按日期/月筛选，列出全部）----
function renderAdminLogs(){
  function pad(n){ return n < 10 ? '0' + n : '' + n; }
  function dayKey(ts){ var d = new Date(ts); return d.getFullYear() + '-' + pad(d.getMonth()+1) + '-' + pad(d.getDate()); }
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  var all = DB.all('access_log').slice().sort(function(a,b){ return b.ts - a.ts; });
  if (session.role === 'ent' && session.company) all = all.filter(function(l){ return l.company === session.company; });

  var af = (S._af || {}).logs || {};
  var list = all.slice();
  if (af.range === 'today') {
    var t0 = new Date(); t0.setHours(0,0,0,0);
    list = list.filter(function(l){ return l.ts >= t0.getTime(); });
  } else if (af.range === '7d') {
    var t1 = new Date(); t1.setHours(0,0,0,0); t1 = t1.getTime() - 6 * 86400000;
    list = list.filter(function(l){ return l.ts >= t1; });
  } else if (af.range === '30d') {
    var t2 = new Date(); t2.setHours(0,0,0,0); t2 = t2.getTime() - 29 * 86400000;
    list = list.filter(function(l){ return l.ts >= t2; });
  }
  if (af.day) list = list.filter(function(l){ return dayKey(l.ts) === af.day; });
  if (af.type) list = list.filter(function(l){
    var t = l.loginType === 'ent' ? 'ent' : (l.loginType === 'admin' ? 'admin' : 'learner');
    return t === af.type;
  });
  if (af.q) list = list.filter(function(l){ return admHit(af.q, [l.name, l.user, l.company, l.phone, VIEW_LABEL[l.view] || l.view]); });
  S._logFiltered = list;

  var pg = admPage('logs', list.length, 30);
  var rows = list.slice(pg.from, pg.to);
  var filtering = !!(af.q || af.day || af.range || af.type);

  var html = '<div class="card slide-up"><div class="section-title"><span class="st-ico">📋</span>访问 / 登录日志'
    + (session.role === 'ent' ? '（仅本企业）' : '')
    + '<span style="font-size:12px;font-weight:400;color:var(--text3);margin-left:8px">'
    + (filtering ? '筛选后 ' + list.length + ' 条 / 共 ' + all.length + ' 条' : '共 ' + all.length + ' 条') + '</span></div>';

  html += admBar('logs', {
    ph: '搜索姓名 / 公司 / 手机号 / 页面…',
    selects: [
      { f:'range', opts: [['','全部时间'],['today','今天'],['7d','近 7 天'],['30d','近 30 天']] },
      { f:'type',  opts: [['','全部身份'],['learner','学员'],['ent','企业账号'],['admin','管理员']] }
    ],
    extra: '<span style="font-size:12px;color:var(--text3)">按日查看</span>'
      + '<input class="adm-sel" type="date" data-af="logs" data-f="day" value="' + (af.day || '') + '">'
      + '<button class="btn btn-sm btn-outline" data-action="admCsv" data-key="logs">⬇️ 导出 CSV</button>'
  });

  if (!all.length) {
    html += admEmpty('📋', '还没有访问记录', '学员浏览测评 / 课程 / 仪表盘都会自动记一条，无需埋点');
  } else if (!list.length) {
    html += admEmpty('🔍', '这个时间范围内没有记录', '放宽时间范围，或点「重置」看全部');
  } else {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
      + '<th>时间</th><th>姓名</th><th>公司</th><th>手机号</th><th>身份</th><th>验证</th><th>页面</th></tr></thead><tbody>';
    rows.forEach(function(l){
      var phone = l.phone ? (String(l.phone).slice(0,3) + '****' + String(l.phone).slice(7)) : '—';
      var type = l.loginType === 'ent' ? '企业账号' : (l.loginType === 'admin' ? '管理员' : '学员');
      var typeTag = l.loginType === 'admin' ? '<span class="tag tag-red">管理员</span>'
        : l.loginType === 'ent' ? '<span class="tag tag-purple">企业账号</span>'
        : '<span class="tag tag-blue">学员</span>';
      html += '<tr><td>' + fmtTs(l.ts) + '</td>'
        + '<td>' + escapeHtml(l.name || l.user || '—') + '</td>'
        + '<td>' + escapeHtml(l.company || '—') + '</td>'
        + '<td>' + phone + '</td>'
        + '<td>' + typeTag + '</td>'
        + '<td>' + (l.verified ? '<span style="color:var(--green)">已验证</span>' : '<span style="color:var(--text3)">游客</span>') + '</td>'
        + '<td>' + (VIEW_LABEL[l.view] || l.view) + '</td></tr>';
    });
    html += '</tbody></table></div>';
    html += pg.html;
    html += '<p style="font-size:11.5px;color:var(--text3);margin-top:10px">「游客」= 未登录仅浏览；手机号已脱敏显示，用于客服回访定位，完整号码不落库到前端展示。</p>';
  }
  html += '</div>';
  return html;
}

// ---- 日志导出 CSV（当前筛选结果）----
S._csv_logs = function(){
  var list = S._logFiltered || DB.all('access_log');
  var rows = [['时间','姓名','公司','手机号','身份','是否验证','页面','行业','岗位']];
  list.forEach(function(l){
    rows.push([
      new Date(l.ts).toLocaleString('zh-CN'),
      l.name || l.user || '',
      l.company || '',
      l.phone || '',
      l.loginType === 'ent' ? '企业账号' : (l.loginType === 'admin' ? '管理员' : '学员'),
      l.verified ? '已验证' : '游客',
      VIEW_LABEL[l.view] || l.view || '',
      (INDUSTRIES[l.industry] || {}).name || '',
      (ROLES[l.role] || {}).name || ''
    ]);
  });
  var d = new Date();
  csvDownload('访问日志_' + d.getFullYear() + ('0' + (d.getMonth()+1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.csv', rows);
};

// ---- 渲染：企业管理（管理员生成企业专属登录ID+密码）----
function renderAdminCompanies(){
  var all = S.companies || [];
  // v164：学员子账号（同公司不同登录ID）归到主企业那一行里展示，不单独占一行
  var list = all.filter(function(c){ return !c.companyId || c.companyId === c.id; });
  var html = '<div class="card slide-up"><div class="section-title"><span class="st-ico">🏢</span>企业管理（生成企业专属登录ID + 密码）</div>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px">'
    + '<input id="newCompanyName" placeholder="企业名称（如：某某科技）" style="flex:1;min-width:160px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px">'
    + '<button class="btn btn-primary btn-sm" data-action="genCompany">+ 生成企业账号</button></div>';
  if (S._lastCompanyCreds) {
    html += '<div class="cred-box">最新生成凭证　企业：<b>'+escapeHtml(S._lastCompanyCreds.name)+'</b>　登录ID：<code>'+S._lastCompanyCreds.loginId+'</code>　密码：<code>'+S._lastCompanyCreds.pwd+'</code>'
      + '　<span style="color:var(--text3)">（请复制发给该企业对接人）</span></div>';
  }
  if (!list.length) { html += '<p style="color:var(--text3);text-align:center;padding:20px">暂无企业账号，点击上方生成</p>'; }
  else {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr><th>企业名称</th><th>登录ID</th><th>状态</th><th>套餐</th><th>创建时间</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function(c){
      var subs = all.filter(function(x){ return x && x.id !== c.id && ((x.companyId || '') === c.id); });
      html += '<tr><td>'+escapeHtml(c.name)+'</td><td><code>'+c.loginId+'</code>'
        + (subs.length ? ' <span style="color:var(--text3);font-size:12px">+' + subs.length + ' 个学员账号</span>' : '')
        + '</td><td>'+(c.active?'<span style="color:var(--green)">启用</span>':'<span style="color:var(--red)">停用</span>')+'</td>'
        + '<td><select onchange="S.setCompanyPlan(\''+c.id+'\',this.value)" style="padding:5px 7px;border:1px solid var(--border);border-radius:6px;font-size:12px">'
        + '<option value="pro"'+((c.plan||'pro')==='pro'?' selected':'')+'>专业版 ¥699</option>'
        + '<option value="std"'+(c.plan==='std'?' selected':'')+'>标准版 ¥399</option></select></td>'
        + '<td>'+fmtTs(c.createdAt)+'</td>'
        + '<td style="white-space:nowrap"><button class="btn btn-sm btn-primary" data-action="addSubAccount" data-id="'+c.id+'">+ 学员账号</button> '
        + '<button class="btn btn-sm btn-outline" data-action="regenCompanyPwd" data-id="'+c.id+'">重置密码</button> '
        + '<button class="btn btn-sm btn-outline" data-action="toggleCompany" data-id="'+c.id+'">'+(c.active?'停用':'启用')+'</button> '
        + '<button class="btn btn-sm btn-outline" data-action="delCompany" data-id="'+c.id+'" style="color:var(--red)">删除</button></td></tr>';
      if (subs.length) {
        html += '<tr><td colspan="6" style="background:rgba(0,0,0,.02);padding:8px 12px 10px 26px">'
          + '<div style="font-size:12px;color:var(--text3);margin-bottom:5px">学员账号 · 每个账号各自一份学习记录</div>';
        subs.forEach(function(x){
          html += '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;font-size:13px;padding:3px 0">'
            + '<code>'+escapeHtml(x.loginId)+'</code>'
            + (x.label ? '<span style="color:var(--text2)">'+escapeHtml(x.label)+'</span>' : '')
            + '<select onchange="S.setCompanyPlan(\''+x.id+'\',this.value)" style="padding:3px 6px;border:1px solid var(--border);border-radius:6px;font-size:12px">'
            + '<option value="pro"'+((x.plan||'pro')==='pro'?' selected':'')+'>专业版</option>'
            + '<option value="std"'+(x.plan==='std'?' selected':'')+'>标准版</option></select>'
            + '<span>'+(x.active?'<span style="color:var(--green)">启用</span>':'<span style="color:var(--red)">停用</span>')+'</span>'
            + '<button class="btn btn-sm btn-outline" data-action="regenCompanyPwd" data-id="'+x.id+'">重置密码</button>'
            + '<button class="btn btn-sm btn-outline" data-action="delSubAccount" data-id="'+x.id+'" style="color:var(--red)">删除</button>'
            + '</div>';
        });
        html += '</td></tr>';
      }
    });
    html += '</tbody></table></div>';
  }
  // v137：演示数据从总览移到这里并折叠——它是会写云端的高危按钮，不该摆在首页
  html += '<div style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px">'
    + '<details><summary style="cursor:pointer;font-size:13px;color:var(--text3)">🧪 调试工具（演示数据）</summary>'
    + '<p style="font-size:12.5px;color:var(--text2);margin:10px 0;line-height:1.7">生成 40 条演示学员档案 + 60 条访问日志，用于空库时预览看板与分析页。'
    + '<b style="color:var(--red)">已连接云端时会同步写入云端</b>，对外演示完请清理，别把假数据留在客户看板里。</p>'
    + '<button class="btn btn-outline btn-sm" data-action="seedDemoData">生成演示数据</button>'
    + '</details></div>';
  html += '<div style="margin-top:18px;border-top:1px solid var(--border);padding-top:14px"><div class="section-title"><span class="st-ico">🔑</span>修改管理员密码</div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
    + '<input id="newAdminPwd" type="password" placeholder="新密码（至少6位）" style="flex:1;min-width:160px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px">'
    + '<button class="btn btn-primary btn-sm" data-action="adminSetPwd">更新密码</button></div></div>';
  html += '</div>';
  return html;
}

// ==================== 登录体系 v70：无弹窗 + 三模式（账号登录 / 游客 / 注册）====================
S.loginMode = function(t){ S._loginMode = t; render(); };
S.sendCode = function(){
  var phone = (document.getElementById('guestPhone')||{}).value || '';
  if (!/^1[3-9]\d{9}$/.test(phone)) { alert('请输入有效的 11 位手机号'); return; }
  var code = String(Math.floor(100000 + Math.random()*900000));
  S._sms = { phone: phone, code: code, exp: Date.now() + 5*60*1000 };
  showToast('演示验证码：' + code + '（生产环境将通过短信发送）');
  // 60s 倒计时（直接操作按钮 DOM，避免整页重渲染丢失输入焦点）
  var btn = document.getElementById('sendCodeBtn');
  if (!btn) return;
  var left = 60; btn.disabled = true; btn.textContent = left + 's 后重发';
  clearInterval(S._codeTimer);
  S._codeTimer = setInterval(function(){
    left--;
    if (left <= 0) { clearInterval(S._codeTimer); btn.disabled = false; btn.textContent = '获取验证码'; }
    else { btn.textContent = left + 's 后重发'; }
  }, 1000);
};
S.togglePwd = function(id){
  var el = document.getElementById(id); if (!el) return;
  var eye = document.querySelector('.login-pwd-eye[data-id="' + id + '"]');
  if (el.type === 'password') { el.type = 'text'; if (eye) eye.textContent = '🙈'; }
  else { el.type = 'password'; if (eye) eye.textContent = '👁️'; }
};
S.doLoginAccount = function(){
  var id = (document.getElementById('accId')||{}).value || '';
  var pwd = (document.getElementById('accPwd')||{}).value || '';
  if (!id.trim() || !pwd) { alert('请输入账号ID和密码'); return; }
  // 管理员（ID=admin + 管理员密码）
  if (id.trim() === 'admin' && adminPwdHash(pwd) === getAdminPwdHash()) {
    localStorage.setItem('ai_training_session', JSON.stringify({ user:'管理员', role:'admin', loginType:'admin' }));
    // v75b：签发管理员租户 JWT；成功回调内把管理员哈希写入 config 表（供 Edge Function 校验，首次为空时回退默认）
    S.mintCloudToken({ type:'admin', loginId:'admin', password: pwd }, function(){ DB.put('config', { id:'admin', pwdHash: getAdminPwdHash() }); });
    if (sbClient()) { DB.hydrate(function(){ S.companies = DB.all('companies'); S.users = DB.all('users'); S.view='admin'; render(); }); }
    else { S.view='admin'; render(); }
    return;
  }
  // 企业专属账号（管理员生成的 CO-XXXX）
  var co = companyByLoginId(id.trim());
  if (co && co.active && co.pwdHash === adminPwdHash(pwd)) {
    // v164：一个登录账号 = 一份学习记录。姓名只用于显示，可以留空
    var pn = ((document.getElementById('accName') || {}).value || '').trim();
    if (pn) { try { localStorage.setItem('aidax_ent_lastname', pn); } catch(e){} }
    var _mainId = co.companyId || co.id;   // 学员子账号归到主企业，企业看板/席位统计不分裂
    var se = { user: pn || co.name, name: pn || co.name, personId: pn, role:'ent', company: co.name, companyId: _mainId, loginId: co.loginId, loginType:'ent', verified:true, isSub: !!co.isSub, plan: co.plan || 'pro' }; // v182补授权字段
    localStorage.setItem('ai_training_session', JSON.stringify(se));
    S.mintCloudToken({ type:'ent', loginId: id.trim(), password: pwd, companyId: co.id }); // v75b：企业租户 JWT（带 companyId → 后端 quiz-stats 按企业下钻，否则报"ent has no company"）
    S.rebindOwned(); recordAccess('login'); S.view='admin'; render(); return;
  }
  // 注册用户
  var u = (S.users||[]).find(function(x){ return x.id === id.trim(); });
  if (u && u.pwdHash === adminPwdHash(pwd)) {
    var su = { user: u.company || id.trim(), name: u.company || id.trim(), role:'learner', company: u.company || '', phone:'', loginId: u.id, loginType:'user', verified:true };
    localStorage.setItem('ai_training_session', JSON.stringify(su));
    S.mintCloudToken({ type:'user', loginId: id.trim(), password: pwd }); // v75b：注册用户租户 JWT
    S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); S.view='role'; S._flow='entry'; render(); return;
  }
  alert('账号或密码错误');
};
S.doLoginGuest = function(){
  var company = (document.getElementById('guestCompany')||{}).value || '';
  var loginId = (document.getElementById('guestLoginId')||{}).value || '';
  var phone = (document.getElementById('guestPhone')||{}).value || '';
  if (!company.trim()) { alert('请填写公司名称'); return; }
  if (!/^[A-Za-z0-9_]{3,20}$/.test(loginId.trim())) { alert('个人登录ID为3-20位字母、数字或下划线'); return; }
  if (!/^1[3-9]\d{9}$/.test(phone)) { alert('请输入有效的 11 位手机号'); return; }
  var s = { user: company.trim(), name: company.trim(), role:'learner', company: company.trim(), phone: phone, loginId: loginId.trim(), loginType:'guest', verified:true };
  localStorage.setItem('ai_training_session', JSON.stringify(s));
  S.mintCloudToken({ type:'guest', company: company.trim(), phone: phone, loginId: loginId.trim() }); // v75b：游客租户 JWT（无密码，限本人 ownerKey）
  S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); S.view='role'; S._flow='entry'; render();
};
S.doRegister = function(){
  var company = (document.getElementById('regCompany')||{}).value || '';
  var id = (document.getElementById('regId')||{}).value || '';
  var phone = (document.getElementById('regPhone')||{}).value || '';
  var invite = (document.getElementById('regInvite')||{}).value || '';
  var pwd = (document.getElementById('regPwd')||{}).value || '';
  var pwd2 = (document.getElementById('regPwd2')||{}).value || '';
  var inviteCompany = null;
  if (invite.trim()) {
    var code = invite.trim().toUpperCase().replace(/^CO-?/, '');
    var co = companyByLoginId('CO-' + code) || companyByLoginId(code);
    if (!co || co.active === false) { alert('企业邀请码无效，或该企业已停用'); return; }
    var cap = canAcceptSeat(co);
    if (!cap.ok) { alert(cap.reason); return; }
    inviteCompany = co;
  }
  if (!company.trim() && !inviteCompany) { alert('请填写公司名称，或填写企业邀请码'); return; }
  if (!/^[A-Za-z0-9_]{3,20}$/.test(id.trim())) { alert('个人登录ID为3-20位字母、数字或下划线'); return; }
  if (!/^1[3-9]\d{9}$/.test(phone)) { alert('请输入有效的 11 位手机号'); return; }
  if (pwd.length < 6) { alert('密码至少 6 位'); return; }
  if (pwd !== pwd2) { alert('两次输入的密码不一致'); return; }
  if (id.trim() === 'admin') { alert('该账号ID不可用'); return; }
  if ((S.users||[]).some(function(x){ return x.id === id.trim(); })) { alert('该账号ID已被注册'); return; }
  if ((S.companies||[]).some(function(c){ return c.loginId === id.trim(); })) { alert('该账号ID已被占用'); return; }
  var compName = inviteCompany ? inviteCompany.name : company.trim();
  var rec = { id: id.trim(), company: compName, phone: phone, pwdHash: adminPwdHash(pwd), role:'learner', createdAt: Date.now() };
  if (inviteCompany) rec.companyId = inviteCompany.id;
  DB.put('users', rec); S.users = DB.all('users');
  var s = { user: compName, name: compName, role:'learner', company: compName, phone: phone, loginId: id.trim(), loginType:'user', verified:true };
  if (inviteCompany) s.companyId = inviteCompany.id;
  localStorage.setItem('ai_training_session', JSON.stringify(s));
  S.mintCloudToken({ type:'user', loginId: id.trim(), password: pwd, companyId: inviteCompany ? inviteCompany.id : '' }); // v75b：注册用户租户 JWT（带企业归属→tenant 写入 quiz_score_log）
  S.rebindOwned(); restoreSceneAfterLogin(); recordAccess('login'); showToast(inviteCompany ? ('注册成功，已绑定「'+compName+'」企业席位') : '注册成功，已自动登录'); S.view='role'; S._flow='entry'; render();
};
function renderLoginV2(){
  var mode = S._loginMode || 'account';
  var tab = function(k,label){ return '<button class="login-tab'+(mode===k?' active':'')+'" data-action="loginMode" data-mode="'+k+'">'+label+'</button>'; };
  var html = '';
  html += '<style>'
    + '.login-v2{min-height:100vh;display:flex;background:linear-gradient(135deg,#eef2ff 0%,#f8fafc 55%,#eaf1ff 100%)}'
    + '.login-hero{flex:1.05;display:flex;flex-direction:column;justify-content:center;padding:52px 56px;color:#fff;background:radial-gradient(130% 130% at 0% 0%,#3b5bdb 0%,#1e40af 52%,#1e3a8a 100%);position:relative;overflow:hidden}'
    + '.login-hero:before{content:"";position:absolute;right:-80px;top:-80px;width:320px;height:320px;border-radius:50%;background:rgba(255,255,255,.08)}'
    + '.login-hero:after{content:"";position:absolute;left:-60px;bottom:-90px;width:260px;height:260px;border-radius:50%;background:rgba(255,255,255,.06)}'
    + '.lh-logo{font-size:24px;font-weight:800;display:flex;align-items:center;gap:10px;z-index:1}'
    + '.lh-logo .lh-badge{width:34px;height:34px;border-radius:10px;background:rgba(255,255,255,.18);display:flex;align-items:center;justify-content:center;font-size:18px}'
    + '.login-hero h1{font-size:30px;line-height:1.4;margin:30px 0 14px;font-weight:800;z-index:1;max-width:460px}'
    + '.login-hero p{font-size:14.5px;opacity:.9;max-width:430px;line-height:1.75;z-index:1}'
    + '.lh-feats{margin-top:28px;display:flex;flex-direction:column;gap:13px;z-index:1}'
    + '.lh-feat{display:flex;gap:11px;align-items:center;font-size:13.5px;opacity:.96}'
    + '.lh-feat .dot{width:28px;height:28px;border-radius:9px;background:rgba(255,255,255,.16);display:flex;align-items:center;justify-content:center;font-size:14px;flex:none}'
    + '.login-formwrap{flex:.95;display:flex;align-items:center;justify-content:center;padding:24px}'
    + '.login-card{width:100%;max-width:390px;background:#fff;border-radius:20px;box-shadow:0 14px 50px rgba(30,64,175,.14);padding:34px 30px;animation:modalSlideIn .3s ease}'
    + '.login-brand{font-size:20px;font-weight:800;color:#1e40af;text-align:center}'
    + '.login-sub{font-size:12.5px;color:#64748b;text-align:center;margin:5px 0 18px}'
    + '.login-tabs{display:flex;gap:4px;background:#f1f5f9;padding:4px;border-radius:11px;margin-bottom:18px}'
    + '.login-tab{flex:1;border:none;background:transparent;padding:9px 0;border-radius:8px;font-size:13px;color:#475569;cursor:pointer;transition:all .15s;font-weight:500}'
    + '.login-tab.active{background:#1e40af;color:#fff;font-weight:600;box-shadow:0 2px 8px rgba(30,64,175,.25)}'
    + '.login-field{margin-bottom:13px}'
    + '.login-field label{display:block;font-size:12px;color:#475569;margin-bottom:6px;font-weight:500}'
    + '.login-field input{width:100%;padding:11px 13px;border:1.5px solid #e2e8f0;border-radius:10px;font-size:14px;box-sizing:border-box;transition:border-color .15s,box-shadow .15s;background:#fbfdff}'
    + '.login-field input:focus{outline:none;border-color:#1e40af;box-shadow:0 0 0 3px rgba(30,64,175,.12)}'
    + '.login-field.row{display:flex;gap:8px;align-items:flex-end}'
    + '.login-field.row input{flex:1}'
    + '.login-pwd-wrap{position:relative}'
    + '.login-pwd-wrap input{padding-right:42px}'
    + '.login-pwd-eye{position:absolute;right:12px;top:50%;transform:translateY(-50%);cursor:pointer;font-size:15px;user-select:none;opacity:.55}'
    + '.login-pwd-eye:hover{opacity:1}'
    + '.login-submit{width:100%;margin-top:8px;padding:12px;border:none;border-radius:11px;background:#1e40af;color:#fff;font-size:15px;font-weight:600;cursor:pointer;transition:background .15s,transform .05s}'
    + '.login-submit:hover{background:#1d4ed8}'
    + '.login-submit:active{transform:scale(.99)}'
    + '.login-submit:disabled{background:#94a3b8;cursor:not-allowed}'
    + '.login-hint{font-size:11px;color:#94a3b8;line-height:1.7;margin-top:14px}'
    + '.login-foot{font-size:11px;color:#cbd5e1;text-align:center;margin-top:16px}'
    + '@media(max-width:780px){.login-hero{display:none}.login-v2{background:#f8fafc}}'
    + '</style>';
  html += '<div class="login-v2">';
  // 左：品牌价值面板
  html += '<div class="login-hero">'
    + '<div class="lh-logo"><span class="lh-badge">🎓</span>AI达学 · AIDAX</div>'
    + '<h1>企业 AI 能力测评与训战<br>一站式学习平台</h1>'
    + '<p>面向 6 大岗位、7 大行业的 AI 素养评测、个性化课程与关卡陪练，帮助企业快速摸清团队 AI 能力短板并补齐。</p>'
    + '<div class="lh-feats">'
    + '<div class="lh-feat"><span class="dot">📊</span>千人千面自适应测评，8 维 AI 能力精准画像</div>'
    + '<div class="lh-feat"><span class="dot">🎯</span>按短板自动生成个性化课程与陪练</div>'
    + '<div class="lh-feat"><span class="dot">🏢</span>企业专属账号，管理后台实时查看学习进度与反馈</div>'
    + '</div></div>';
  // 右：登录卡片
  html += '<div class="login-formwrap"><div class="login-card">';
  html += '<div class="login-brand">欢迎使用 AIDAX</div>';
  html += '<div class="login-sub">请选择登录方式</div>';
  html += '<div class="login-tabs">'+ tab('account','账号登录') + tab('guest','游客登录') + tab('register','注册') +'</div>';
  if (mode === 'account') {
    html += '<div class="login-field"><label>账号ID</label><input id="accId" placeholder="企业ID / 注册ID / admin" autocomplete="username"></div>';
    html += '<div class="login-field"><label>密码</label><div class="login-pwd-wrap"><input id="accPwd" type="password" placeholder="请输入密码" autocomplete="current-password"><span class="login-pwd-eye" data-action="togglePwd" data-id="accPwd">👁️</span></div></div>';
    html += '<div class="login-field"><label>你的姓名 <span style="color:#94a3b8;font-weight:400">（选填，用于记录显示）</span></label><input id="accName" placeholder="留空则显示企业名称" autocomplete="name"></div>';
    html += '<button class="login-submit" data-action="doLoginAccount">登 录</button>';
    html += '<div class="login-hint">管理员：ID 填 <b>admin</b> + 管理员密码；企业账号：管理员分配的 CO-XXXX + 密码（<b>一个账号一份学习记录</b>，同一家企业多人各自学习，请找管理员给每人开一个账号）；注册用户：注册时的 ID + 密码。</div>';
  } else if (mode === 'guest') {
    html += '<div class="login-field"><label>公司名称</label><input id="guestCompany" placeholder="请输入公司名称"></div>';
    html += '<div class="login-field"><label>个人登录ID</label><input id="guestLoginId" placeholder="3-20位字母/数字/下划线（用于识别您的身份）"></div>';
    html += '<div class="login-field"><label>手机号码</label><input id="guestPhone" placeholder="11位手机号" inputmode="numeric"></div>';
    html += '<button class="login-submit" data-action="doLoginGuest">游客进入</button>';
  } else {
    html += '<div class="login-field"><label>公司名称</label><input id="regCompany" placeholder="请输入公司名称"></div>';
    html += '<div class="login-field"><label>个人登录ID</label><input id="regId" placeholder="3-20位字母/数字/下划线"></div>';
    html += '<div class="login-field"><label>手机号码</label><input id="regPhone" placeholder="11位手机号" inputmode="numeric"></div>';
    html += '<div class="login-field"><label>企业邀请码（选填）</label><input id="regInvite" placeholder="如 CO-XXXX，由企业管理员提供；填了即绑定该企业席位"></div>';
    html += '<div class="login-field"><label>密码</label><div class="login-pwd-wrap"><input id="regPwd" type="password" placeholder="至少6位"><span class="login-pwd-eye" data-action="togglePwd" data-id="regPwd">👁️</span></div></div>';
    html += '<div class="login-field"><label>确认密码</label><div class="login-pwd-wrap"><input id="regPwd2" type="password" placeholder="再次输入密码"><span class="login-pwd-eye" data-action="togglePwd" data-id="regPwd2">👁️</span></div></div>';
    html += '<button class="login-submit" data-action="doRegister">注册并登录</button>';
  }
  html += '<div class="login-foot">登录即表示同意《用户协议》与《隐私政策》</div>';
  html += '</div></div></div>';
  return html;
}

// ==================== RENDER ====================
// ==================== 测评分段计时器（v82）====================
// 三段式每部分独立倒计时：基础素养卷 / 岗位自适应卷 / 能力自评；可暂停（暂停时遮罩防偷看）；超时自动收卷。
let PART_TIMER_ID = null;

function currentQuizPart() {
  if (S._basePhase === 'active') return 'base';
  if (S._selfPhase === 'active') return 'self';
  if (S._quizPlan && S._quizPlan.length && !S._quizAllDone &&
      S._basePhase !== 'active' && S._basePhase !== 'intro' &&
      S._selfPhase !== 'active' && S._selfPhase !== 'intro' && S._selfPhase !== 'done') return 'adaptive';
  return null;
}

function estimatePartTime(part) {
  if (part === 'base') return ((S._basePlan && S._basePlan.length) || 10) * 30000; // 10 题 × 30s ≈ 5 分钟
  if (part === 'self') return Math.max(180000, ((S._selfPlan && S._selfPlan.length) || 12) * 15000); // 自报约 15s/题
  return Math.max(8, (S._quizDims && S._quizDims.length) || 8) * 3 * 35000; // v126：每维最多 3 题 × 35s ≈ 14 分钟
}

function clearPartTimer() {
  if (PART_TIMER_ID) { clearInterval(PART_TIMER_ID); PART_TIMER_ID = null; }
  S._timer = null;
}

function startPartTimer(part) {
  clearPartTimer();
  const total = estimatePartTime(part);
  S._timer = { part: part, totalMs: total, leftMs: total, endTs: Date.now() + total, running: true, paused: false };
  PART_TIMER_ID = setInterval(tickPartTimer, 250);
}

function tickPartTimer() {
  const t = S._timer;
  if (!t || t.paused || !t.running) return;
  t.leftMs = t.endTs - Date.now();
  if (t.leftMs <= 0) { t.leftMs = 0; onPartTimeout(t.part); return; }
  renderTimerDom();
}

function renderTimerDom() {
  const t = S._timer; if (!t) return;
  const fill = document.getElementById('partTimerFill');
  const txt = document.getElementById('partTimerText');
  if (!fill || !txt) return;
  const ratio = Math.max(0, Math.min(1, t.leftMs / t.totalMs));
  fill.style.width = (ratio * 100) + '%';
  const ms = Math.max(0, t.leftMs);
  const mm = Math.floor(ms / 60000), ss = Math.floor((ms % 60000) / 1000);
  txt.textContent = (mm > 0 ? mm + '分' : '') + ss + '秒';
  fill.style.background = ratio < 0.2 ? 'linear-gradient(90deg,#ff3b30,#ff9500)' : 'linear-gradient(90deg,#0071e3,#42a5f5)';
}

function renderTimerBar() {
  const t = S._timer;
  if (!t) return '';
  const ratio = Math.max(0, Math.min(1, t.leftMs / t.totalMs));
  const ms = Math.max(0, t.leftMs);
  const mm = Math.floor(ms / 60000), ss = Math.floor((ms % 60000) / 1000);
  const timeStr = (mm > 0 ? mm + '分' : '') + ss + '秒';
  const col = ratio < 0.2 ? 'linear-gradient(90deg,#ff3b30,#ff9500)' : 'linear-gradient(90deg,#0071e3,#42a5f5)';
  const label = t.part === 'base' ? '第一部分 · 限时作答' : t.part === 'self' ? '第三部分 · 限时作答' : '第二部分 · 限时作答';
  return `<div style="margin-bottom:8px;">
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
      <span style="font-size:12px;font-weight:600;color:var(--text2);">⏱️ ${label}</span>
      <span id="partTimerText" style="font-size:13px;font-weight:700;color:${ratio<0.2?'var(--red)':'var(--accent)'};margin-left:auto;">${timeStr}</span>
      <button type="button" id="partTimerPauseBtn" class="btn btn-sm btn-outline" onclick="if(typeof S!=='undefined'){S.togglePartTimer()}">${t.paused?'▶ 继续':'⏸ 暂停'}</button>
    </div>
    <div style="height:8px;background:var(--bg2);border-radius:6px;overflow:hidden;">
      <div id="partTimerFill" style="height:100%;width:${ratio*100}%;background:${col};transition:width .25s linear;"></div>
    </div>
  </div>`;
}

function renderPauseOverlay() {
  const t = S._timer;
  if (!t || !t.paused) return '';
  // v93 修复：遮罩与「继续测评」按钮原先都绑 togglePartTimer，点按钮时先 resume（按钮）、
  // 再冒泡到遮罩又 pause（切换两次 = 净效果为零）→ 按钮看似失灵。
  // 现统一改为幂等的 resumePartTimer（非暂停态直接 return），并让按钮 stopPropagation 双保险。
  return `<div id="pauseOverlay" style="position:absolute;inset:0;background:rgba(255,255,255,.94);backdrop-filter:blur(3px);display:flex;flex-direction:column;align-items:center;justify-content:center;z-index:20;border-radius:12px;cursor:pointer;" onclick="if(typeof S!=='undefined'){S.resumePartTimer()}">
    <div style="font-size:44px;">⏸️</div>
    <div style="font-weight:700;font-size:18px;margin-top:8px;">测评已暂停</div>
    <div style="font-size:13px;color:var(--text2);margin-top:6px;">计时已停止 · 点击此区域任意位置继续</div>
    <button type="button" id="pauseResumeBtn" class="btn btn-primary" style="margin-top:16px;" onclick="event.stopPropagation();if(typeof S!=='undefined'){S.resumePartTimer()}">▶ 继续测评</button>
  </div>`;
}

function pausePartTimer() {
  pausePartTimerSilent();
  if (S._timer && S._timer.paused) render();
}

// v93：静默暂停（不触发 render，供 render 内部调用，避免递归）
function pausePartTimerSilent() {
  const t = S._timer; if (!t || t.paused) return;
  t.leftMs = t.endTs - Date.now();
  t.paused = true; t.running = false;
  if (PART_TIMER_ID) { clearInterval(PART_TIMER_ID); PART_TIMER_ID = null; }
}

function resumePartTimer() {
  const t = S._timer; if (!t || !t.paused) return;
  t.endTs = Date.now() + t.leftMs;
  t.paused = false; t.running = true;
  if (!PART_TIMER_ID) PART_TIMER_ID = setInterval(tickPartTimer, 250);
  render();
}

function onPartTimeout(part) {
  clearPartTimer();
  if (part === 'base') { if (typeof S.baseFinish === 'function') S.baseFinish(); }
  else if (part === 'self') { if (typeof finishSelfQuiz === 'function') finishSelfQuiz(); if (typeof render === 'function') render(); }
  else if (part === 'adaptive') { if (typeof S.finishQuiz === 'function') S.finishQuiz(); }
}

function syncPartTimer() {
  const part = currentQuizPart();
  if (!part) { clearPartTimer(); return; }
  // v93：离开测评页（如确认「返回将丢失当前测评进度」）时静默暂停，
  // 避免倒计时在看不见的地方继续跑、到点后突然强制收卷。
  if (S.view !== 'quiz') { pausePartTimerSilent(); return; }
  if (!S._timer || S._timer.part !== part) { startPartTimer(part); return; }
  if (!S._timer.paused && !PART_TIMER_ID) PART_TIMER_ID = setInterval(tickPartTimer, 250);
}

function render() {
  // v137：局部操作（勾选/翻页/筛选）重渲染时保持滚动位置，否则长列表点一下就被弹回顶部
  var _keepY = null;
  try { if (S._keepScroll != null) { _keepY = S._keepScroll; S._keepScroll = null; } } catch(e) {}
  // v74：进入学习/管理页时按账号可见范围收敛本地档案（每会话首次渲染执行一次）
  if (S.view !== 'login' && !S._scopeDone) { S._scopeDone = true; try { scopeLocalEmployees(); } catch(e){} }
  const app = document.getElementById('app');
  switch(S.view) {
    case 'role': app.innerHTML = (typeof S.redeemBannerHtml === 'function' ? S.redeemBannerHtml() : '') + renderRoleSelection(); break;
    case 'quiz': app.innerHTML = renderQuiz(); break;
    case 'results': app.innerHTML = renderResults(); initRadarChart(); break;
    case 'dashboard': app.innerHTML = renderDashboard(); break;
    case 'account': app.innerHTML = renderAccountPage(); break;
    case 'course': app.innerHTML = renderCourseDetail(); const c = getRoleCourses()?.[S.courseIdx]; if (c && c.type==='video') initPPT(); break;
    case 'task': app.innerHTML = renderTaskModal(); break;
    case 'questmap': app.innerHTML = renderQuestMap(); break;
    case 'quest': app.innerHTML = renderQuestView(); break;
    case 'final': app.innerHTML = renderFinalQuiz(); break;
    case 'login': app.innerHTML = renderLoginV2(); break;
    case 'admin': {
      // v74：管理面板仅管理员/企业账号可进（普通学员无入口，且此处二次校验防越权）
      var _role = getSessionSafe().role;
      if (_role !== 'admin' && _role !== 'ent') { S.view = 'role'; S._flow = 'entry'; app.innerHTML = renderRoleSelection(); break; }
      if (S.adminTab === 'companies' && _role !== 'admin') S.adminTab = 'overview';
      app.innerHTML = renderAdmin(); break;
    }
    case 'map': app.innerHTML = renderLearningMap(); break;
    case 'schedule': app.innerHTML = renderSchedule(); break;
    case 'cases': app.innerHTML = renderCases(); break;
  }
  if (S.view !== 'login') {
    // v249：登录态页面统一「我的」账号入口 —— 入口选择页等没有 headerHtml 的视图也要有出口
    try {
      if (!app.querySelector('.acct-dock')) {
        var _dock = acctDockHtml();
        if (_dock) app.insertAdjacentHTML('afterbegin', '<div class="acct-onlybar">' + _dock + '</div>');
      }
    } catch(e) {}
  }
  if (S.view !== 'login') recordAccess(S.view);
  if (S.view !== 'login') saveScene();   // v247：场景落盘，刷新/回站不用重选
  if (S.view !== 'login') { try { window.__aidaxMirror && window.__aidaxMirror.write(); } catch(e){} } // v274：登录态写 Cookie 镜像
  bindEvents();
  syncPartTimer();
  if (_keepY != null) { try { window.scrollTo(0, _keepY); } catch(e) {} }
}

// ---- v249：全局「我的」账号入口 ----
// 登录后在每一页右上角都有一枚「我的」chip：显示当前账号名，点开可进个人学习中心/账号资料，
// 也能退出登录。此前只有带 headerHtml 的视图有零散按钮，登录后的入口选择页完全没有出口。
function acctRoleLabel(s){
  s = s || {};
  if (s.role === 'admin') return '平台管理员';
  if (s.role === 'ent' || s.loginType === 'ent') return '企业学习账号';
  if (s.loginType === 'guest') return '游客体验账号';
  if (s.loginType === 'user') return '个人注册账号';
  return '学员账号';
}
function acctDisplayName(s){
  s = s || {};
  return s.name || s.user || s.personId || s.loginId || (s.loginType === 'guest' ? (s.company || '游客') : '已登录用户');
}
function acctDockHtml(){
  var s = {};
  try { s = getSessionSafe() || {}; } catch(e){}
  if (!(s && (s.user || s.name || s.loginId || s.loginType))) return '';
  var nm = String(acctDisplayName(s));
  var av = nm.trim().slice(0, 1) || '我';
  var roleTxt = acctRoleLabel(s);
  var isAdminish = s.role === 'admin' || s.role === 'ent';
  var isLearner = s.role === 'learner' || s.loginType === 'guest' || s.loginType === 'user';
  var sub = [roleTxt];
  if (s.loginId) sub.push('ID ' + s.loginId);
  if (S.role && ROLES[S.role]) sub.push(ROLES[S.role].name);
  if (S.industry) sub.push(industryLabel(S.industry));
  return `<div class="acct-dock" id="acct-dock">
    <button type="button" class="acct-chip" data-action="toggleAcct" aria-haspopup="true" aria-expanded="false" title="我的账号 · 个人学习中心 / 退出登录">
      <span class="acct-av">${escHtml(av)}</span>
      <span class="acct-tx"><span class="acct-me">我的</span><b>${escHtml(nm)}</b></span>
      <span class="acct-car">▾</span>
    </button>
    <div class="acct-menu" role="menu">
      <div class="acct-head">
        <span class="acct-av">${escHtml(av)}</span>
        <div style="min-width:0"><div class="acct-hn">${escHtml(nm)}</div><div class="acct-hm">${escHtml(sub.join(' · '))}</div></div>
      </div>
      <button type="button" class="acct-si primary" data-action="goDashboard" role="menuitem"><span class="ic">📊</span><span class="tx"><b>个人学习中心</b><small>学习仪表盘 · 进度与成绩</small></span></button>
      <button type="button" class="acct-si" data-action="goAccount" role="menuitem"><span class="ic">🪪</span><span class="tx"><b>账号资料</b><small>账号信息 · 权益到期 · 历史测评</small></span></button>
      <div class="acct-sep"></div>
      <button type="button" class="acct-si" data-action="goLearningMap" role="menuitem"><span class="ic">📍</span><span class="tx"><b>学习地图</b></span></button>
      <button type="button" class="acct-si" data-action="goSchedule" role="menuitem"><span class="ic">📅</span><span class="tx"><b>学习计划</b></span></button>
      ${isLearner ? '<button type="button" class="acct-si" data-action="openRedeem" role="menuitem"><span class="ic">🎟️</span><span class="tx"><b>邀请码 / 权益</b></span></button>' : ''}
      ${isAdminish && S.view !== 'admin' ? '<button type="button" class="acct-si" data-action="goAdmin" role="menuitem"><span class="ic">🛠️</span><span class="tx"><b>管理后台</b></span></button>' : ''}
      <div class="acct-sep"></div>
      <button type="button" class="acct-si" data-action="reset" role="menuitem"><span class="ic">🔄</span><span class="tx"><b>切换场景 / 岗位</b></span></button>
      <button type="button" class="acct-si danger" data-action="logout" role="menuitem"><span class="ic">↩</span><span class="tx"><b>退出登录</b></span></button>
    </div>
  </div>`;
}
function acctDockEl(){ return document.querySelector('#app .acct-dock'); }
function closeAcctMenu(){
  var d = acctDockEl(); if (!d) return;
  d.classList.remove('open');
  var b = d.querySelector('.acct-chip'); if (b) b.setAttribute('aria-expanded', 'false');
}
function toggleAcctMenu(){
  var d = acctDockEl(); if (!d) return;
  var open = d.classList.toggle('open');
  var b = d.querySelector('.acct-chip'); if (b) b.setAttribute('aria-expanded', open ? 'true' : 'false');
}
// 点空白处 / Esc 收起「我的」菜单（只绑一次）
(function(){
  if (window.__acctDockBound) return;
  window.__acctDockBound = true;
  document.addEventListener('click', function(e){
    var d = acctDockEl();
    if (d && !d.contains(e.target)) closeAcctMenu();
  });
  document.addEventListener('keydown', function(e){ if (e.key === 'Escape') closeAcctMenu(); });
})();

// ---- HEADER ----
function headerHtml(title, sub, showBack, compact) {
  var indText = S.industry ? industryLabel(S.industry) : '';
  var roleText = S.role ? (ROLES[S.role]?.name||'') : '';
  return `
    <div class="flex-between mb-4${compact ? ' topbar-compact' : ''}">
      <div>${showBack ? '<button class="back-nav" data-action="goBack">← 返回</button>' : ''}</div>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;justify-content:flex-end;">
        ${indText ? '<span class="tag tag-blue">'+indText+'</span>' : ''}
        ${roleText ? '<span class="tag tag-purple">'+roleText+'</span>' : ''}
        ${acctDockHtml()}
      </div>
    </div>
    <div class="header${compact ? ' header-compact' : ''}">
      <h1>${title}</h1>
      ${sub ? '<p>'+sub+'</p>' : ''}
    </div>`;
}

// ---- 新人通道面板（v154：替代 Step 2 的岗位双选）----
// 为什么单独一块：新人没有任何行业经验，8 个岗位对他都是「还没定」；硬塞进岗位网格会让
// 另外 7 张卡灰掉，像「你选错了」。改成一条独立通道后，语义是「这里有一条不用选行业的路」。
function renderNewbiePanel() {
  return `<div class="nb-panel">
      <div class="nb-head">🎓 职场新人通道
        <span class="tag tag-green" style="font-size:10px;">已锁定 · 应届生 / 职场新人</span>
      </div>
      <p class="nb-sub">这条通道不按行业出题 —— 新人还没有行业经验，出行业题只会测出「不会」。它按「从零到能用」排：先建预期，再练六项基本功，最后拼成一整周可复用的 AI 工作流。</p>
      <div class="nb-steps">
        <div class="nb-step"><b>M0 建立预期</b><span>AI 能做什么、不能做什么，三条底线</span></div>
        <div class="nb-step"><b>M1–M6 六项基本功</b><span>提示词、找资料、写文档做 PPT、处理数据、开会记纪要、做图做视频</span></div>
        <div class="nb-step"><b>M7 合规与实战</b><span>数据安全红线、可追溯原则，拼出一周工作流</span></div>
      </div>
      <div class="nb-actions">
        <button class="btn btn-primary" data-action="startQuiz" onclick="if(typeof S!=='undefined'){S.startQuiz()}">测一测 AI 基础能力</button>
        <button class="btn btn-outline" data-action="goSchedule" onclick="if(typeof S!=='undefined'){S.goSchedule()}">📅 查看 30 天计划</button>
        <button class="btn btn-outline" data-action="newbiePeek" onclick="if(typeof S!=='undefined'){S.newbiePeek()}">先看看课程讲什么</button>
        <button class="btn btn-outline btn-sm" data-action="resetScenePair" style="margin-left:auto;">换个行业</button>
      </div>
      <p class="nb-note">测评只有一套新人题库，不分行业 · 8 个模块 64 单元 · 192 段真人配音</p>
    </div>`;
}

// ---- FDE 通道面板（v199 / v203 起给测评）----
// 和新人通道同构，区别是测评走专属 FDE 题库（72 题 / 8 维），不借研发池。
// 64 个单元按「一次真实交付」的时间顺序排（认清角色 → 会用工具 → 进场 → 搭方案 → 验收 → 沉淀 → 治理），
// 而不是按 8 个能力维度排 —— 这条通道的学员要的是「这周上线什么」，不是「我哪一维弱」。
function renderFdePanel() {
  return `<div class="nb-panel fde-panel">
      <div class="nb-head">FDE 前线部署工程师通道
        <span class="tag tag-blue" style="font-size:10px;">已锁定 · 不选行业</span>
      </div>
      <p class="nb-sub">这条通道不按行业出题 —— FDE 面对的是客户现场，不是某个行业的标准流程。64 个单元按「一次真实交付」的顺序排：先认清自己是谁、手上有什么工具，再进场挖需求、搭方案、验收交付，最后把项目沉淀成能复用的资产，并守住数据与权限的红线。</p>
      <div class="nb-steps">
        <div class="nb-step"><b>M0–M2 认角色 · 认工具</b><span>三方边界、WorkBuddy 产品矩阵、Prompt / Harness / MCP 基本功</span></div>
        <div class="nb-step"><b>M3–M5 一次完整交付</b><span>进场访谈 → 方案搭建 → PEV 验收，含一线抵触的破法</span></div>
        <div class="nb-step"><b>M6–M7 沉淀 · 治理</b><span>把项目变成可复用资产，数据分级、权限与日志审计</span></div>
      </div>
      <div class="nb-actions">
        <button class="btn btn-primary" data-action="startQuiz" onclick="if(typeof S!=='undefined'){S.startQuiz()}">测一测 FDE 能力</button>
        <button class="btn btn-outline" data-action="fdePeek" onclick="if(typeof S!=='undefined'){S.fdePeek()}">进入 FDE 课程</button>
        <button class="btn btn-outline" data-action="goLearningMap" onclick="if(typeof S!=='undefined'){S.goLearningMap()}">查看 8 个模块</button>
        <button class="btn btn-outline btn-sm" data-action="resetScenePair" style="margin-left:auto;">换个行业</button>
      </div>
      <p class="nb-note">不含行业属性 · 8 个模块 64 单元 · 8 维专岗题库（72 题）· 图文 + 幻灯片版（语音制作中，暂用系统朗读）</p>
    </div>`;
}

// ==================== v229：登录后自适应入口 ====================
// 职业 = 职能大类（对应现有 8 个 ROLE）；岗位 = 细分方向。
// 产品经理按行业分题库，所以产品大类下的岗位自带行业；其他大类细分暂共用一个题库。
const ENTRY_JOBS = [
  {id:'tech', name:'技术研发', ico:'💻', desc:'写代码、做架构、管质量', roles:[
    {n:'后端开发', role:'dev', ind:null, bank:'DEV_QUIZ_V2', focus:'AI 编程助手 · 代码审查',
     d:'后端 / 架构', k:'dev'},
    {n:'前端 / 全栈', role:'dev', ind:null, bank:'DEV_QUIZ_V2', focus:'界面生成 · 前后端联调',
     d:'前端 / 全栈', k:'dev'},
    {n:'测试 / 运维', role:'dev', ind:null, bank:'DEV_QUIZ_V2', focus:'自动化测试 · 故障定位',
     d:'测试 / 运维', k:'dev'}
  ]},
  {id:'prod', name:'产品', ico:'🧩', desc:'需求、用户、产品策略', roles:[
    {n:'产品经理 · 制造', role:'pm', ind:'mfg', bank:'MFG_PM_QUIZ', focus:'场景调研 · PRD 产出', d:'智能制造', k:'pm'},
    {n:'产品经理 · 金融', role:'pm', ind:'finance', bank:'FIN_PM_QUIZ', focus:'风控合规 · 财富场景', d:'金融', k:'pm'},
    {n:'产品经理 · 汽车', role:'pm', ind:'auto', bank:'AUTO_PM_QUIZ', focus:'智能座舱 · 智驾场景', d:'智能汽车', k:'pm'},
    {n:'产品经理 · 零售', role:'pm', ind:'retail', bank:'RETAIL_PM_QUIZ', focus:'会员增长 · 大促场景', d:'零售与消费', k:'pm'},
    {n:'产品经理 · 互联网', role:'pm', ind:'internet', bank:'INTERNET_PM_QUIZ', focus:'A/B 实验 · 用户增长', d:'互联网', k:'pm'}
  ]},
  {id:'mkt', name:'市场运营', ico:'📣', desc:'内容、增长、客户转化', roles:[
    {n:'内容运营', role:'mkt', ind:null, bank:'OPS_QUIZ_V2', focus:'选题 · 文案 · 分发', d:'内容运营', k:'mkt'},
    {n:'增长投放', role:'mkt', ind:null, bank:'SALES_QUIZ_V2', focus:'投放优化 · 数据复盘', d:'增长投放', k:'mkt'},
    {n:'销售转化', role:'mkt', ind:null, bank:'SALES_QUIZ_V2', focus:'客户画像 · 话术跟进', d:'销售转化', k:'mkt'}
  ]},
  {id:'hr', name:'人资行政', ico:'👥', desc:'招聘、培训、组织效能', roles:[
    {n:'招聘配置', role:'hr', ind:null, bank:'HR_QUIZ_V2', focus:'JD · 简历筛选 · 面试', d:'招聘配置', k:'hr'},
    {n:'培训发展', role:'hr', ind:null, bank:'HR_QUIZ_V2', focus:'课程设计 · 人才盘点', d:'培训发展', k:'hr'}
  ]},
  {id:'fc', name:'财务采购', ico:'📊', desc:'预算、核算、供应商', roles:[
    {n:'财务分析', role:'fc', ind:null, bank:'FIN_QUIZ_V2', focus:'预算预测 · 经营分析', d:'财务分析', k:'fc'},
    {n:'采购寻源', role:'fc', ind:null, bank:'PO_QUIZ_V2', focus:'比价 · 供应商评估', d:'采购寻源', k:'fc'}
  ]},
  {id:'legal', name:'法务合规', ico:'⚖️', desc:'合同、合规、风险', roles:[
    {n:'合同审查', role:'legal', ind:null, bank:'LEGAL_QUIZ_V2', focus:'条款比对 · 风险提示', d:'合同审查', k:'legal'},
    {n:'合规管理', role:'legal', ind:null, bank:'LEGAL_QUIZ_V2', focus:'制度检索 · 审计留痕', d:'合规管理', k:'legal'}
  ]},
  {id:'new', name:'职场新人', ico:'🌱', desc:'应届生 / 转行 / 未定岗', roles:[
    {n:'AI 通识 · 从零到能用', role:'graduate', ind:'newbie', bank:'NEWBIE_QUIZ', focus:'六项基本功 · 一周工作流', d:'新人通道', k:'newbie'}
  ]},
  {id:'fde', name:'FDE 交付', ico:'🚀', desc:'客户现场 AI 落地', roles:[
    {n:'前线部署工程师', role:'fde', ind:'fde', bank:'FDE_QUIZ', focus:'进场访谈 · PEV 验收', d:'FDE 通道', k:'fde'}
  ]}
];
// v234：交付状态盘点。ready=true 表示已有独立深版课实体（完整单元 + 真人配音 + 独立课程页），
// 可直接进入；ready=false 目前只有内嵌轻量课，没有配好的深版课，选课页置灰不可点。
const ENTRY_COURSES = [
  // v266：scene 声明这门课在入口到底问什么 —— 只有 product 经理线（scene:'industry'）选行业；
  // 其余课程 role 固定、行业固定为 general（新人 / FDE 走各自通道），不再让学员做无效选择。
  {k:'dev',    n:'AI Coding 实战', s:'从需求到交付',     d:'研发',     c:'#3b82f6', ready:true, scene:'none', role:'dev'},
  {k:'pm',     n:'AI 产品实战',    s:'从需求到产品实现', d:'产品',     c:'#8b5cf6', ready:true, note:'金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共 已上线', scene:'industry', role:'pm', pmIndustries:['finance','auto','retail','mfg','internet','mega']},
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
}
const ENTRY_ROLE_OF = {newbie:'graduate', fde:'fde'};
// v244：反向映射（岗位 → 选课课 key）。原 entryEnterCourse 误把 ENTRY_ROLE_OF 当反表用，
// graduate 查不到就退化成 'graduate'，而 afCourseIdx 只认 'newbie'（/^newbie_grad/），
// 结果 idx=-1 → 误报「该课程即将上线」。这里补上真正的反表，保证 newbie/fde 通道都能命中。
const ENTRY_KEY_OF_ROLE = {graduate:'newbie', fde:'fde'};
function afSteps(names, cur) {
  return '<div class="af-steps">' + names.map(function(x,i){
    return '<div class="af-step '+(i<cur?'done':i===cur?'on':'')+'"><span class="af-n">'+(i<cur?'✓':(i+1))+'</span>'+x+'</div>' + (i<names.length-1?'<div class="af-line"></div>':'');
  }).join('') + '</div>';
}
function afCourseIdx(k, list) {
  var pat;
  if (k === 'mkt') pat = /^mkt_m/;  // v245
  if (k === 'newbie') pat = /^newbie_grad/;
  else if (k === 'fde') pat = /^fde_m/;
  else if (k === 'pm' && ['finance','auto','retail','mfg','internet','mega'].indexOf(S.industry) >= 0) pat = /^(fin|auto|retail|mfg|internet|mega)_pm_m/;
  else pat = new RegExp('^' + k);
  for (var i=0;i<list.length;i++) if (pat.test(list[i].id || '')) return i;
  return -1;
}

// v229：登录后只保留「测一测 / 直接上课」两个入口；行业与岗位后置到各自路径里。
function renderRoleSelection() {
  var flow = S._flow || 'entry';
  var html = `<style>
  .af-wrap{max-width:1000px;margin:0 auto;padding:16px 4px 40px;}
  .af-hero{background:linear-gradient(150deg,#eef2ff,#faf5ff 55%,#f0fdf4);border:1.5px solid #c7d2fe;border-radius:22px;padding:56px 30px;text-align:center;box-shadow:var(--shadow);}
  .af-kicker{font-size:13px;color:#6366f1;font-weight:700;letter-spacing:.08em;}
  .af-hero h1{font-size:32px;line-height:1.35;margin:12px 0;color:#1e1b4b;font-weight:800;}
  .af-hero h1 .g{background:linear-gradient(90deg,#6366f1,#a855f7);-webkit-background-clip:text;background-clip:text;color:transparent;}
  .af-hero p{color:#64748b;font-size:14px;margin-bottom:34px;}
  .af-cta{display:flex;gap:18px;justify-content:center;flex-wrap:wrap;}
  .af-big{width:250px;min-height:116px;border-radius:18px;border:1.5px solid var(--border);background:var(--card);cursor:pointer;padding:20px;text-align:left;transition:all .18s;box-shadow:var(--shadow);}
  .af-big:hover{transform:translateY(-4px);box-shadow:0 14px 32px rgba(99,102,241,.16);border-color:#a5b4fc;}
  .af-big.primary{border-color:#c7d2fe;background:linear-gradient(150deg,#fff,#f5f3ff);}
  .af-big .af-ico{font-size:25px;line-height:1;}
  .af-big b{display:block;font-size:18px;margin:9px 0 4px;color:#1e1b4b;}
  .af-big span{display:block;font-size:12px;color:#64748b;line-height:1.55;}
  .af-note{font-size:12px;color:#94a3b8;margin-top:28px;}
  .af-panel{background:var(--card);border:1px solid var(--border);border-radius:18px;padding:26px 28px;box-shadow:var(--shadow);}
  .af-panel h2{font-size:21px;margin-bottom:6px;color:#1e1b4b;}
  .af-sub{font-size:13px;color:#64748b;margin-bottom:22px;line-height:1.7;}
  .af-steps{display:flex;align-items:center;gap:8px;justify-content:center;margin:2px 0 24px;flex-wrap:wrap;}
  .af-step{display:flex;align-items:center;gap:7px;font-size:12px;color:#94a3b8;}
  .af-step .af-n{width:20px;height:20px;border-radius:50%;border:1.5px solid var(--border);display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;background:#fff;}
  .af-step.on{color:#6366f1;font-weight:700;}
  .af-step.on .af-n{background:#6366f1;border-color:#6366f1;color:#fff;}
  .af-step.done{color:#10b981;}
  .af-step.done .af-n{background:#d1fae5;border-color:#10b981;color:#047857;}
  .af-line{width:26px;height:1px;background:var(--border);}
  .af-back{background:none;border:none;color:#94a3b8;font-size:12px;cursor:pointer;margin-bottom:12px;padding:0;}
  .af-back:hover{color:#6366f1;}
  .af-lbl{font-size:12px;font-weight:700;color:#475569;margin:16px 0 10px;}
  .af-grid{display:grid;gap:12px;}
  .af-g4{grid-template-columns:repeat(4,1fr);}
  .af-g3{grid-template-columns:repeat(3,1fr);}
  .af-opt{border:1.5px solid var(--border);border-radius:13px;padding:15px 13px;cursor:pointer;transition:all .16s;background:var(--card);min-height:88px;}
  .af-opt:hover{border-color:#a5b4fc;transform:translateY(-2px);}
  .af-opt .af-oi{font-size:20px;line-height:1;}
  .af-opt b{display:block;font-size:14px;margin:7px 0 3px;color:var(--text);}
  .af-opt small{display:block;font-size:11px;color:#94a3b8;line-height:1.5;}
  .af-course{border:1.5px solid var(--border);border-radius:14px;padding:17px 16px;cursor:pointer;transition:all .16s;background:var(--card);position:relative;overflow:hidden;}
  .af-course:hover{border-color:#818cf8;transform:translateY(-3px);box-shadow:0 10px 24px rgba(99,102,241,.10);}
  .af-course .af-bar{position:absolute;left:0;top:0;bottom:0;width:4px;}
  .af-course .af-role{font-size:10px;color:#94a3b8;background:var(--bg2);border-radius:20px;padding:2px 8px;display:inline-block;margin-bottom:8px;}
  .af-course b{display:block;font-size:14px;color:var(--text);line-height:1.45;}
  .af-course small{display:block;font-size:11.5px;color:#7c3aed;margin-top:4px;}
  /* v234：未交付课程置灰——不可点、无 hover 反馈、虚线边框 + 筹备中角标 */
  .af-course.off{opacity:.45;filter:grayscale(1);cursor:not-allowed;border-style:dashed;}
  .af-course.off:hover{border-color:var(--border);transform:none;box-shadow:none;}
  .af-course .af-soon{position:absolute;right:10px;top:10px;font-size:10px;color:#64748b;background:#f1f5f9;border:1px solid #e2e8f0;border-radius:20px;padding:2px 7px;line-height:1.5;}
  .af-course .af-note{color:#0f766e!important;font-size:11px!important;}
  .af-chip{display:inline-block;font-size:12px;padding:7px 13px;margin:0 7px 8px 0;border-radius:20px;border:1.5px solid var(--border);background:var(--card);color:#475569;cursor:pointer;transition:all .15s;}
  .af-chip:hover{border-color:#a5b4fc;}
  .af-chip.on{border-color:#6366f1;background:#eef2ff;color:#4338ca;font-weight:700;}
  /* v266：行业筹备中置灰（不可选、保留点击提示筹备中） */
  .af-chip.off{opacity:.45;filter:grayscale(1);cursor:not-allowed;border-style:dashed;}
  .af-chip.off:hover{border-color:var(--border);}
  .af-chip svg{width:14px;height:14px;vertical-align:-2px;stroke:#6366f1;}
  .af-auto{font-size:12px;color:#0f766e;background:#ecfdf5;border:1px solid #a7f3d0;border-radius:10px;padding:10px 13px;margin-top:14px;line-height:1.6;}
  .af-hint{font-size:11.5px;color:#94a3b8;line-height:1.6;}
  .af-actions{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-top:24px;flex-wrap:wrap;}
  @media(max-width:700px){.af-g4,.af-g3{grid-template-columns:repeat(2,1fr);}.af-hero{padding:40px 18px;}.af-hero h1{font-size:25px;}.af-big{width:100%;}.af-panel{padding:20px 17px;}}
  </style><div class="af-wrap">`;

  if (flow === 'entry') {
    html += `<div style="margin-bottom:14px;"><a href="index.html" class="btn btn-outline btn-sm" style="font-size:12px;">← 返回主页</a></div>
    <div class="af-hero">
      <div class="af-kicker">企业 AI 能力测评与实战陪练</div>
      <h1>先看清能力，<span class="g">再学真正用得上的</span></h1>
      <p>登录后只需要做一次选择：测出短板，或直接开始一门课。</p>
      <div class="af-cta">
        <button class="af-big primary" data-action="entryPath" data-id="quiz"><span class="af-ico">🧭</span><b>测一测</b><span>按职业与岗位出题，看清 8 维短板，自动推荐该学的课</span></button>
        <button class="af-big" data-action="entryPath" data-id="course"><span class="af-ico">📚</span><b>直接上课</b><span>先看 12 门实战课，选课后按行业与岗位适配</span></button>
      </div>
      <div class="af-note">测评永久免费 · 不需要邀请码 · 已上线课程均为 64 单元 / 四步链路</div>
    </div>
    ${(function(){
      if (!S.role || !ROLES[S.role]) return '';
      var nm = ROLES[S.role].name, ec = null;
      try { ec = (ENTRY_COURSES || []).filter(function(x){ return x.k === S._entryCourse; })[0] || null; } catch(e){}
      if (ec) nm = ec.n;
      return '<div class="af-auto" style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;">'
        + '<span>上次在学：<b>' + nm + '</b>' + (S.industry ? ' · ' + industryLabel(S.industry) : '') + '</span>'
        + '<button class="btn btn-sm btn-primary" data-action="goDashboard">继续学习 →</button>'
        + '<button class="btn btn-sm btn-outline" data-action="entryReset">换一门</button></div>';
    })()}`;
  } else if (flow === 'pickJob') {
    html += `<div class="af-panel">${afSteps(['选职业','选岗位','开始测评','看推荐'],0)}
      <button class="af-back" data-action="entryBack">← 返回</button>
      <h2>你从事哪一类工作？</h2>
      <p class="af-sub">先选职业大类，下一步再选具体岗位。测评题目与课程推荐都会按你的选择自适应。</p>
      <div class="af-grid af-g4">${ENTRY_JOBS.map(function(j,i){return '<div class="af-opt" data-action="entryJob" data-id="'+i+'"><span class="af-oi">'+j.ico+'</span><b>'+j.name+'</b><small>'+j.desc+'</small></div>';}).join('')}</div>
    </div>`;
  } else if (flow === 'pickRole') {
    var job = ENTRY_JOBS[parseInt(S._entryJob || 0)] || ENTRY_JOBS[0];
    html += `<div class="af-panel">${afSteps(['选职业','选岗位','开始测评','看推荐'],1)}
      <button class="af-back" data-action="entryBack">← 返回职业</button>
      <h2>${job.ico} ${job.name} · 你具体做什么？</h2>
      <p class="af-sub">岗位决定用哪套题库和权重。${job.id==='prod' ? '产品经理按行业分题库，所以细分里带了行业。' : '同一职业下的细分暂共用题库，后续可按岗补题。'}</p>
      <div class="af-grid af-g3">${job.roles.map(function(r,i){return '<div class="af-opt" data-action="entryRole" data-id="'+i+'"><span class="af-oi">🎯</span><b>'+r.n+'</b><small>'+r.focus+'</small><small style="color:#7c3aed;margin-top:5px;">题库 '+r.bank+'</small></div>';}).join('')}</div>
      <div class="af-auto">选定岗位后，进入与之对应的 8 维自适应测评（基础卷 + 场景卷 + 自评）。</div>
    </div>`;
  } else if (flow === 'pickCourse') {
    html += `<div class="af-panel">${afSteps(['选课程','选行业与岗位','进入适配课程'],0)}
      <button class="af-back" data-action="entryBack">← 返回</button>
      <h2>想先学哪一门？</h2>
      <p class="af-sub">按岗位能力命名，每门都是完整单元、学完交得出活。已上线的可直接进入；标注「筹备中」的还在制作，暂不能选。</p>
      <div class="af-grid af-g3">${ENTRY_COURSES.map(function(c){
        var off = c.ready === false;
        return '<div class="af-course'+(off?' off':'')+'" data-action="entryCourse" data-id="'+c.k+'">'
          + '<span class="af-bar" style="background:'+c.c+'"></span>'
          + (off?'<span class="af-soon">筹备中</span>':'')
          + '<span class="af-role">'+c.d+'</span><b>'+c.n+'</b><small>'+c.s+'</small>'
          + (c.note?'<small class="af-note">'+c.note+'</small>':'')
          + '</div>';
      }).join('')}</div>
    </div>`;
  } else if (flow === 'pickScene') {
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
      <p class="af-sub">本课按行业分为不同深版课：金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共 已上线，其余行业筹备中。</p>
      <div class="af-lbl">你所在的行业</div><div>${indTags}</div>
      <div class="af-lbl">你的岗位</div><div><span class="af-chip on">${roleLabel(effRole)}</span></div>
      <div class="af-auto">${autoTxt}</div>
      <div class="af-actions"><button class="btn" data-action="entryBack">换一门课</button><button class="btn btn-primary" data-action="entryEnter"${canEnter?'':' disabled style="opacity:.5;cursor:not-allowed;"'}>进入我的课程 →</button></div>
    </div>`;
  }
  html += '</div>';
  return html;
}

// v229：入口路径动作
S.entryChoosePath = function(p) {
  if (p === 'quiz') { try { loadQuizBanks(function () {}); } catch (e) {} }  /* v253：选测评路径时预取题库 */
  S._flow = (p === 'quiz') ? 'pickJob' : 'pickCourse';
  S._entryJob = null; S._entryRole = null; S._entryCourse = null;
  S._entryIndustry = null; S._entryPosition = null;
  render();
};
S.entryPickJob = function(i) { S._entryJob = i; S._entryRole = null; S._flow = 'pickRole'; render(); };
S.entryPickRole = function(i) {
  var job = ENTRY_JOBS[parseInt(S._entryJob || 0)] || ENTRY_JOBS[0];
  var r = job.roles[parseInt(i)] || job.roles[0];
  S._entryRole = r;
  S.role = r.role;
  // v266：非产品岗位不再默认 mfg，改用中性行业 general；pm 的 r.ind 必填，newbie/fde 用通道值
  S.industry = r.ind || defaultIndustryForRole(r.role);
  S._flow = 'entry';
  try { S.startQuiz(); } catch(e) { console.error('entryPickRole', e); }
};
S.entryPickCourse = function(k) {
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
    showToast('该行业深版课筹备中，可先选金融 / 汽车 / 零售 / 制造 / 互联网 / 能源基建与公共');
    return;
  }
  S._entryIndustry = id; render();
};
S.entrySetPosition = function(id) { S._entryPosition = id; render(); };
S.entryBack = function() {
  if (S._flow === 'pickRole') S._flow = 'pickJob';
  else if (S._flow === 'pickScene') S._flow = 'pickCourse';
  else S._flow = 'entry';
  render();
};
// v247：换一门 —— 清掉记住的场景，回到两个入口
S.entryReset = function() {
  S.role = null; S.industry = null;
  S._entryCourse = null; S._entryPosition = null; S._entryIndustry = null;
  S._flow = 'entry';
  try { localStorage.removeItem(sceneKey()); } catch(e){}
  render();
};
S.entryEnterCourse = function() {  var k = S._entryCourse || 'pm';
  var role = S._entryPosition || (ENTRY_ROLE_OF[k] || k);
  var ind = S._entryIndustry;
  if (role === 'graduate') ind = 'newbie';
  if (role === 'fde') ind = 'fde';
  if (!ind) ind = defaultIndustryForRole(role);
  // v266：产品经理线必须选行业（无可用的通用深版课，不允许静默降级）
  if (!ind) { showToast('请先选择行业'); return; }
  S.role = role; S.industry = ind;
  var list = courseListFor(S.role, S.industry) || [];
  // v244：岗位→课 key 必须用反表；graduate 应映射到 'newbie' 才能匹配 newbie_grad_m0..m7。
  var key = ENTRY_KEY_OF_ROLE[role] || role;
  var idx = afCourseIdx(key, list);
  if (idx < 0) { showToast('该课程即将上线，先选另一门试试'); return; }
  S.courseIdx = idx; S.courseTaskIdx = 0; S.pptCurrentSlide = 0; S.voicePlaying = false;
  S._flow = 'entry';
  // v229 hotfix：深版课（金融/汽车/零售 PM、新人、FDE）没有内嵌 c.tasks，
  // 不能在 app.html 里走 renderCourseDetail()，必须沿用 S.openCourse() 的新标签深链逻辑。
  var deep = isDeepCourse(S.role, S.industry); // v266：深版课判定收敛到单一函数
  if (deep) { S.openCourse(idx); showToast('课程已在新标签页打开'); return; }
  if (!S.canOpenCourse()) return;  // v238 门控：非深版内嵌课（营销/人资/财务/法务等）同样须开通
  S.view = 'course'; render();
};
// 兼容旧入口（历史深链/测试脚本仍可能调用）
S.startQuizPreview = function(){ S._flow='entry'; try{ S.startQuiz(); }catch(e){ console.error('startQuizPreview',e); } };
S.goCoursesPreview = function(){ S._flow='pickCourse'; render(); };
S.goCourseByKeyPreview = function(k){ S.entryPickCourse(k); };

// ===== v51: AI 基础素养卷（独立于 8 维岗位自适应；先答基础卷 → 再进岗位卷；不计入综合分）=====
// 题库 AI_BASE_QUIZ = 6 主题 × 7 题；卷面分层抽 10 题 = 每主题至少 1 题 + 随机补抽 4 题
// 状态字段：S._basePhase（intro|active|done）、S._basePlan/_baseIdx/_baseAnswers/_baseFeedback/_baseResult

function buildBaseQuiz() {
  const themes = Object.keys(AI_BASE_QUIZ || {});
  const plan = [];
  const used = {};
  // ① 每主题锚抽 1 题（保证六主题全覆盖）
  themes.forEach(th => {
    const arr = AI_BASE_QUIZ[th];
    if (!arr || !arr.length) return;
    const idx = Math.floor(Math.random() * arr.length);
    plan.push({ theme: th, q: arr[idx] });
    used[th + ':' + idx] = true;
  });
  // ② 剩余题洗牌补抽：通用补 4 题（共 10 题）；v259 新人通道不补（6 主题各 1 题 = 6 题），降低首测负担
  const extra = (S.role === 'graduate') ? 0 : 4;
  const pool = [];
  themes.forEach(th => {
    (AI_BASE_QUIZ[th] || []).forEach((q, i) => { if (!used[th + ':' + i]) pool.push({ theme: th, q: q }); });
  });
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = pool[i]; pool[i] = pool[j]; pool[j] = t; }
  pool.slice(0, extra).forEach(p => plan.push(p));
  // ③ 整卷洗牌打散主题次序
  for (let i = plan.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = plan[i]; plan[i] = plan[j]; plan[j] = t; }
  // ④ 每题选项 Fisher-Yates 洗牌（正确项不固定于 A，与自适应卷同约定）
  plan.forEach(p => {
    const q = p.q;
    if (!q) return;
    if (typeof q.sc === 'string') { q.scores = aidaxDeobfScores(q.sc); q.best = aidaxDeobfBest(q.b); }
    if (!q.opts || !q.opts.length) return;
    const n = q.opts.length;
    const ix = q.opts.map((_, i) => i);
    for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const t = ix[i]; ix[i] = ix[j]; ix[j] = t; }
    q.opts = ix.map(i => q.opts[i]);
    q.scores = ix.map(i => q.scores[i]);
    if (q.best !== undefined) q.best = ix.indexOf(q.best);
  });
  S._basePlan = plan;
  S._baseIdx = 0;
  S._baseAnswers = [];
  S._baseFeedback = null;
  S._basePending = [];
}

function finishBaseQuiz() {
  const answers = S._baseAnswers || [];
  const plan = S._basePlan || [];
  /* v253：题库未加载/异常时不落「0 题 0% 基础偏弱」的假结果，退回介绍页 */
  if (!plan.length || !answers.length) {
    S._basePhase = 'intro'; S._baseResult = null; S._basePlan = []; S._baseIdx = 0; S._baseAnswers = [];
    if (typeof showToast === 'function') showToast('题目还没有加载好，请稍等重试');
    return;
  }
  const perTheme = {};
  let correct = 0;
  answers.forEach((a, i) => {
    const th = a.theme || (plan[i] && plan[i].theme) || 'boundary';
    if (!perTheme[th]) perTheme[th] = { ok: 0, n: 0 };
    perTheme[th].n++;
    if (a.ok) { perTheme[th].ok++; correct++; }
  });
  S._baseResult = {
    correct: correct,
    total: answers.length,
    pct: answers.length ? Math.round(correct / answers.length * 100) : 0,
    perTheme: perTheme,
    at: Date.now()
  };
  S._basePhase = 'done';
}

function renderBaseIntro() {
  /* v253：外置题库未就绪时不渲染「共 0 道题库」，先加载再渲染 */
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    if (window._quizBanksFailed) {
      return headerHtml('第一部分 · AI 基础素养测评', '题库加载失败', true) +
        '<div class="card text-center"><p style="padding:28px 12px;color:var(--text2)">题库加载失败，请检查网络后重试</p><button class="btn btn-primary" data-action="baseReloadBanks" onclick="window._quizBanksFailed=false;window._quizBanksLoading=false;render()">重新加载题库</button></div>';
    }
    if (!window._quizBanksLoading) {
      window._quizBanksLoading = true;
      loadQuizBanks(function (ok) {
        window._quizBanksLoading = false;
        if (!ok) window._quizBanksFailed = true;
        render();
      });
    }
    return headerHtml('第一部分 · AI 基础素养测评', '题库加载中…', true) +
      '<div class="card text-center"><p style="padding:40px;color:var(--text2)">⏳ 正在加载题库…</p></div>';
  }
  let totalQ = 0;
  Object.keys(AI_BASE_QUIZ || {}).forEach(th => { totalQ += (AI_BASE_QUIZ[th] ? AI_BASE_QUIZ[th].length : 0); });
  const themeChips = Object.entries(AI_BASE_THEMES || {}).map(([, t]) =>
    `<div style="flex:1 1 30%;min-width:150px;background:var(--bg2);border:1px solid var(--line);border-radius:10px;padding:10px 12px;">
      <div style="font-weight:600;font-size:13px;">${t.icon} ${t.name}</div>
      <div style="font-size:11px;color:var(--text2);margin-top:3px;line-height:1.5;">${t.desc}</div>
    </div>`).join('');
  const baseN = (S.role === 'graduate') ? 6 : 10; // v259：新人基础卷 6 题
  let html = headerHtml('第一部分 · AI 基础素养测评', '先做 ' + baseN + ' 题基础认知自检（约 5 分钟）· 计入综合分（30%）', true);
  html += `<div class="card slide-up">
    <div style="display:inline-block;background:linear-gradient(90deg,#0071e3,#42a5f5);color:#fff;font-size:12px;font-weight:600;padding:2px 10px;border-radius:20px;margin-bottom:6px;">第一部分 · AI 基础素养（约 5 分钟）</div>
    <div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap;">
      <div style="font-size:36px;line-height:1.2;">🧭</div>
      <div style="flex:1;min-width:240px;">
        <p style="font-weight:600;font-size:15px;margin-bottom:6px;">这是一次「AI 通识体检」，与岗位专业测评相互独立</p>
        <p style="font-size:13px;color:var(--text2);line-height:1.8;">覆盖 <b>能力与边界 · 基础原理 · 提示词 · Agent · 知识库 · 安全合规</b> 六大主题（共 ${totalQ} 道题库，每卷随机抽 ${baseN} 题）。<br><b style="color:var(--accent);">结果已按 30% 计入综合分</b>，与岗位 8 维得分合并为「AI 综合能力指数」——帮你先补 AI 认知地基，再聚焦专业能力测评。</p>
      </div>
    </div>
    <p style="font-weight:600;font-size:13px;margin:16px 0 8px;">六大主题覆盖</p>
    <div style="display:flex;flex-wrap:wrap;gap:8px;">${themeChips}</div>
    <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap;">
      <button class="btn btn-primary" style="flex:1;min-width:200px;" data-action="baseStart" onclick="if(typeof S!=='undefined'){S.baseStart()}">开始基础测评（${baseN} 题 · 计入综合分）</button>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:12px;">答完 ${baseN} 题后展示基础素养结果，可「重新作答」或一键进入岗位自适应测评；岗位测评仍按 8 维 × 行业权重进行。</p>
  </div>`;
  return html;
}

function renderBaseQuestion() {
  const plan = S._basePlan || [];
  const idx = S._baseIdx || 0;
  const p = plan[idx];
  if (!p) { finishBaseQuiz(); return renderBaseSummary(); }
  const theme = (AI_BASE_THEMES && AI_BASE_THEMES[p.theme]) || { name: p.theme, icon: '📘' };
  const q = p.q;
  const total = plan.length;
  const answeredCount = (S._baseAnswers || []).filter(a => !!a).length;
  const fb = S._baseFeedback;
  const levelNames = ['初阶', '中阶', '高阶'];

  let dots = '';
  for (let i = 0; i < total; i++) {
    const done = !!(S._baseAnswers && S._baseAnswers[i]);
    const cur = i === idx;
    const bg = done ? '#30b158' : cur ? '#0071e3' : 'rgba(0,113,227,.18)';
    dots += `<div style="width:14px;height:14px;border-radius:50%;background:${bg};border:2px solid ${cur ? 'var(--accent)' : 'transparent'};transition:all .2s;"></div>`;
  }

  // v81：题干兜底 —— 部分题目把真实任务写在 scenario 里（q 只是短标签），
  // 基础素养卷原先只渲染 q.q，导致屏幕上看起来「没有题干」。此处与岗位卷渲染口径对齐。
  // v140：情景与提问合并进同一题干块（stemHtml），避免只看到问句就作答。
  const stemCtx = q.scenario ? String(q.scenario).replace('场景：', '') : '';
  let html = headerHtml(theme.icon + ' ' + theme.name + ' · AI 基础素养', '基础卷（计入综合分 · 30%）· ' + `第 ${idx + 1}/${total} 题`, true, true);
  html += `<div class="card slide-up quiz-card" style="position:relative;">
    ${renderTimerBar()}
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap;">
      <span class="tag tag-blue">${theme.name}</span>
      <span style="font-size:12px;color:var(--text2);">${levelNames[q.level] || '通用'} · 难度 ${['低', '中', '高'][q.level] || '中'}</span>
      <span style="margin-left:auto;font-size:12px;color:var(--text2);">已答 ${answeredCount}/${total}</span>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">${dots}</div>
    ${stemHtml(stemCtx, q.q)}
    <div style="display:flex;flex-direction:column;">`;
  // v83：选项仅暂存高亮，不判对错；本部分提交前可随时回看修改
  const recorded = (S._baseAnswers && S._baseAnswers[idx]) ? S._baseAnswers[idx].chosen : undefined;
  const pending = (S._basePending && S._basePending[idx] !== undefined) ? S._basePending[idx] : undefined;
  const shown = (pending !== undefined) ? pending : recorded;
  q.opts.forEach((o, i) => {
    let cls = 'quiz-option';
    if (shown === i) cls += ' selected';
    html += `<button class="${cls}" data-action="selectBaseOption" data-idx="${i}" onclick="if(typeof S!=='undefined'){S.selectBaseOption(${i})}">${String.fromCharCode(65 + i)}. ${cleanOpt(o)}</button>`;
  });
  html += `</div>`;
  if (shown !== undefined) {
    html += `<div style="margin-top:12px;font-size:12.5px;color:var(--text2);">已选 <b style="color:var(--accent);">${String.fromCharCode(65 + shown)}</b> · 可改选，点「提交本题」后生效；对错与解析在本部分结束后统一展示</div>`;
  }
  const isLast = idx >= total - 1;
  const canSubmit = shown !== undefined;
  html += `<div class="flex-between mt-4" style="align-items:center;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" data-action="goBack" onclick="if(typeof S!=='undefined'){S.goBack()}">← 退出</button>
        ${idx > 0 ? `<button class="btn btn-outline" data-action="basePrev" onclick="if(typeof S!=='undefined'){S.basePrev()}">← 上一题</button>` : ''}
      </div>
      <button class="btn btn-primary" data-action="submitBaseOption" ${canSubmit ? '' : 'disabled'} onclick="if(typeof S!=='undefined'){S.submitBaseOption()}">${isLast ? '提交本部分 →' : '提交本题 →'}</button>
    </div></div>`;
  html += renderPauseOverlay();
  return html;
}

function renderBaseReviewCard() {
  const wrong = (S._baseAnswers || []).map((a, i) => ({ a, i })).filter(x => x.a && !x.a.ok);
  if (!wrong.length) return '';
  let h = '<div style="text-align:left;margin-top:16px;"><p style="font-weight:700;font-size:14px;margin-bottom:10px;">📝 错题复盘（' + wrong.length + ' 题 · 含解析）</p>';
  wrong.forEach(({ a, i }) => {
    const p = (S._basePlan || [])[i]; if (!p || !p.q) return;
    const q = p.q;
    h += '<div style="margin-bottom:10px;padding:12px 14px;background:var(--bg2);border-radius:10px;border-left:3px solid var(--red);">'
      + '<div style="font-size:13px;font-weight:600;margin-bottom:6px;">' + (i + 1) + '. ' + q.q + '</div>'
      + '<div style="font-size:13px;color:var(--red);margin-bottom:4px;">✗ 你的选择：' + String.fromCharCode(65 + a.chosen) + '. ' + cleanOpt(q.opts[a.chosen]) + '</div>'
      + '<div style="font-size:13px;color:var(--green);margin-bottom:6px;">✓ 正确答案：' + String.fromCharCode(65 + q.best) + '. ' + cleanOpt(q.opts[q.best]) + '</div>'
      + '<div style="font-size:12px;color:var(--text2);line-height:1.7;">💡 ' + (q.explain || '') + '</div>'
      + '</div>';
  });
  h += '</div>';
  return h;
}

function renderBaseSummary() {
  const r = S._baseResult || { correct: 0, total: ((S._basePlan || []).length || ((S.role === 'graduate') ? 6 : 10)), pct: 0, perTheme: {} };
  const pct = Math.max(0, Math.min(100, r.pct));
  const ringColor = pct >= 80 ? '#30b158' : pct >= 60 ? '#ff9500' : '#ff3b30';
  const ringOffset = Math.round(326 - 326 * pct / 100);
  const themeRows = Object.keys(AI_BASE_THEMES || {}).map(th => {
    const t = AI_BASE_THEMES[th];
    const s = r.perTheme && r.perTheme[th];
    const ok = s ? s.ok : 0;
    const tn = s ? s.n : 0;
    const col = !tn ? 'var(--text3)' : ok === tn ? '#30b158' : ok >= Math.ceil(tn / 2) ? '#ff9500' : '#ff3b30';
    return `<div class="emp-row"><div class="emp-avatar">${t.icon}</div>
      <div class="emp-info"><div class="emp-name">${t.name}</div><div class="emp-meta">${t.desc}</div></div>
      <div class="emp-score" style="color:${col};">${ok}/${tn}</div></div>`;
  }).join('');
  let html = headerHtml('第一部分 · 基础素养测评完成', '计入综合分（30%）· 与岗位能力合并', true);
  html += `<div class="card slide-up text-center">
    <div class="gauge" style="width:132px;height:132px;margin:6px auto 2px;"><svg viewBox="0 0 120 120" width="132" height="132" style="display:block;"><circle class="gauge-bg" cx="60" cy="60" r="52"/><circle class="gauge-fill" cx="60" cy="60" r="52" stroke-dasharray="326" stroke-dashoffset="${ringOffset}" stroke="${ringColor}"/></svg>
      <div class="gauge-text">${pct}%</div></div>
    <div class="gauge-label">AI 基础素养得分（${r.correct}/${r.total} 题）</div>
    <div class="alert ${pct >= 80 ? 'alert-success' : pct >= 60 ? 'alert-warning' : 'alert-info'}" style="margin-top:12px;">
      ${pct >= 80 ? '🎉 基础扎实！可以自信进入岗位专业测评' : pct >= 60 ? '📖 基础尚可——后续课程中留意薄弱主题的补强' : '🌱 基础偏弱——建议优先安排 AI 通识类课程打底'}
    </div>
    <div style="text-align:left;margin-top:14px;">${themeRows}</div>
    ${renderBaseReviewCard()}
    <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">
      <button class="btn btn-outline" style="flex:1;min-width:160px;" data-action="baseRetake" onclick="if(typeof S!=='undefined'){S.baseRetake()}">↺ 重新作答基础卷</button>
      <button class="btn btn-primary" style="flex:1;min-width:200px;" data-action="baseGoAdaptive" onclick="if(typeof S!=='undefined'){S.baseGoAdaptive()}">进入岗位自适应测评 →</button>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:12px;">基础素养得分已按 30% 计入综合分，与岗位 8 维得分共同决定课程推荐与学习地图。</p>
  </div>`;
  return html;
}

// ==================== #193 能力自评（员工 AI 工具使用自报；不计入综合分）====================
// 流程：intro → active（逐题）→ done（画像）；纯自报、不评分，选项含「其他（请填写）」可自填
// 状态：S._selfPhase / S._selfPlan / S._selfIdx / S._selfAnswers / S._selfSel / S._selfOtherText / S._selfResult / S._selfSkipped

function selfSelOf(idx) {
  if (!S._selfSel) S._selfSel = {};
  if (!S._selfSel[idx]) {
    const prev = S._selfAnswers && S._selfAnswers[idx];
    S._selfSel[idx] = prev ? prev.chosen.slice() : [];
  }
  return S._selfSel[idx];
}

function buildSelfQuiz() {
  S._selfPlan = SELF_ASSESS_QUIZ.map((_, i) => i);
  S._selfIdx = 0;
  S._selfAnswers = [];
  S._selfSel = {};
  S._selfOtherText = {};
  S._selfPhase = 'active';
}

function finishSelfQuiz() {
  S._selfResult = { at: Date.now(), n: (S._selfPlan || []).length };
  S._selfPhase = 'done';
}

function renderSelfIntro() {
  const n = SELF_ASSESS_QUIZ.length;
  let html = headerHtml('第三部分 · AI 能力自评', '最后，花 2 分钟说说你自己的 AI 工具使用现状', true);
  html += `<div class="card slide-up">
    <div style="display:inline-block;background:linear-gradient(90deg,#0071e3,#42a5f5);color:#fff;font-size:12px;font-weight:600;padding:2px 10px;border-radius:20px;margin-bottom:6px;">第三部分 · AI 能力自评（约 2 分钟）</div>
    <div style="display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap;">
      <div style="font-size:36px;line-height:1.2;">🪞</div>
      <div style="flex:1;min-width:240px;">
        <p style="font-weight:600;font-size:15px;margin-bottom:6px;">这是一次「自我画像」，与岗位专业测评相互独立</p>
        <p style="font-size:13px;color:var(--text2);line-height:1.8;">我们会了解你<b>用过哪些 AI 工具、在哪些场景用、遇到过什么问题、觉得自己短板在哪、最想学什么</b>（共 ${n} 题）。<br><b style="color:var(--accent);">结果单独展示，不计入 8 维岗位综合分与课程推荐算法</b>——但会帮助你和管理者更清楚你的起点与诉求。</p>
      </div>
    </div>
    <p style="font-size:13px;color:var(--text2);margin-top:14px;line-height:1.9;">
      🛠️ 用过哪些主流 AI 工具　·　📊 使用频率与场景　·　⚠️ 遇到的问题　·　📉 自评能力短板　·　📚 最想学习的内容
    </p>
    <p style="font-size:12px;color:var(--text2);margin-top:8px;line-height:1.8;">所有题目均为选择题，部分题目可勾选「其他」并自行填写；标注「可多选」的题目可选项不止一个。</p>
    <div style="display:flex;gap:10px;margin-top:18px;flex-wrap:wrap;">
      <button class="btn btn-primary" style="flex:1;min-width:200px;" onclick="if(typeof S!=='undefined'){S.selfStart()}">开始能力自评（${n} 题）</button>
      <button class="btn btn-outline" style="flex:1;min-width:200px;" onclick="if(typeof S!=='undefined'){S.selfSkip()}">跳过，直接查看结果 →</button>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:12px;">答完展示你的能力自评画像，可「重新自评」或一键进入岗位自适应测评。</p>
  </div>`;
  return html;
}

function renderSelfQuestion() {
  const plan = S._selfPlan || [];
  const idx = S._selfIdx || 0;
  const q = SELF_ASSESS_QUIZ[plan[idx]];
  if (!q) { finishSelfQuiz(); return renderSelfSummary(); }
  const total = plan.length;
  const sel = selfSelOf(idx);
  const isLast = idx >= total - 1;

  let dots = '';
  for (let i = 0; i < total; i++) {
    const done = !!(S._selfAnswers && S._selfAnswers[i]);
    const cur = i === idx;
    const bg = done ? '#30b158' : cur ? '#0071e3' : 'rgba(0,113,227,.18)';
    dots += `<div style="width:14px;height:14px;border-radius:50%;background:${bg};border:2px solid ${cur ? 'var(--accent)' : 'transparent'};transition:all .2s;"></div>`;
  }

  let html = headerHtml('🪞 能力自评 · ' + (q.multi ? '可多选' : '单选'), '第 ' + (idx + 1) + '/' + total + ' 题 · 不计入综合分', true, true);
  html += `<div class="card slide-up quiz-card" style="position:relative;">
    ${renderTimerBar()}
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap;">
      <span class="tag tag-blue">${q.multi ? '多选题' : '单选题'}</span>
      <span style="margin-left:auto;font-size:12px;color:var(--text2);">已答 ${ (S._selfAnswers||[]).filter(a=>!!a).length }/${total}</span>
    </div>
    <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">${dots}</div>
    <div class="quiz-question">${q.q}</div>
    <div style="display:flex;flex-direction:column;gap:10px;margin-top:14px;">`;

  q.opts.forEach((o, i) => {
    const selected = sel.includes(i);
    const isOther = !!o.other;
    const style = selected ? 'border-color:var(--accent)!important;background:rgba(0,113,227,.08)!important;color:var(--text1);' : '';
    html += `<button class="quiz-option" ${selected?'style="'+style+'"':''} onclick="if(typeof S!=='undefined'){S.selfToggle(${idx},${i})}">${String.fromCharCode(65+i)}. ${o.t}</button>`;
    if (isOther && selected) {
      const val = (S._selfOtherText && S._selfOtherText[idx]) || '';
      html += `<input class="self-other-input" data-qidx="${idx}" value="${escHtml(val)}" placeholder="请填写你的具体内容…" oninput="if(typeof S!=='undefined'){S.selfOtherInput(${idx}, this.value)}" style="margin:-4px 0 4px 0;width:100%;padding:10px 12px;border:1px solid var(--line);border-radius:8px;font-size:14px;outline:none;" onfocus="this.style.borderColor='var(--accent)'" onblur="this.style.borderColor='var(--line)'">`;
    }
  });

  html += `</div>
    <div class="flex-between mt-4" style="align-items:center;">
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-outline" onclick="if(typeof S!=='undefined'){S.goBack()}">← 退出</button>
        ${idx > 0 ? `<button class="btn btn-outline" onclick="if(typeof S!=='undefined'){S.selfPrev()}">← 上一题</button>` : ''}
      </div>
      <button class="btn btn-primary" onclick="if(typeof S!=='undefined'){S.selfNext()}">${isLast ? '提交本部分 · 查看自评画像 →' : '下一题 →'}</button>
    </div>
  </div>`;
  html += renderPauseOverlay();
  return html;
}

function renderSelfSummary() {
  const ans = S._selfAnswers || [];
  let html = headerHtml('第三部分 · 能力自评完成', '你的 AI 工具使用画像 · 不计入综合分', true);
  html += `<div class="card slide-up">
    <p style="font-weight:600;font-size:15px;margin-bottom:6px;">🪞 你的能力自画像</p>
    <p style="font-size:12px;color:var(--text2);margin-bottom:14px;">以下来自你的自报，将随测评报告单独展示，帮助定位你的起点与学习诉求。</p>`;

  SELF_ASSESS_QUIZ.forEach((q, qk) => {
    const a = ans[qk];
    const labels = a ? a.labels : [];
    if (!labels.length) return;
    const chips = labels.map(l => `<span style="display:inline-block;background:var(--bg2);border:1px solid var(--line);border-radius:20px;padding:4px 10px;font-size:12px;margin:3px 4px 3px 0;color:var(--text1);">${escHtml(l)}</span>`).join('');
    html += `<div style="margin-bottom:14px;">
      <div style="font-size:13px;font-weight:600;color:var(--text1);margin-bottom:6px;">${escHtml(q.q)}</div>
      <div>${chips}</div>
    </div>`;
  });

  html += `<div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">
      <button class="btn btn-outline" style="flex:1;min-width:160px;" onclick="if(typeof S!=='undefined'){S.selfRetake()}">↺ 重新自评</button>
      <button class="btn btn-primary" style="flex:1;min-width:200px;" onclick="if(typeof S!=='undefined'){S.selfGoResults()}">查看能力测评结果 →</button>
    </div>
    <p style="font-size:11px;color:var(--text3);margin-top:12px;">能力自评结果独立展示，不影响 8 维得分、雷达图与课程推荐算法。</p>
  </div>`;
  return html;
}

function renderSelfResultCard() {
  const ans = S._selfAnswers || [];
  const answered = ans.filter(Boolean);
  if (!answered.length) return '';
  let chipsHtml = '';
  SELF_ASSESS_QUIZ.forEach((q, qk) => {
    const a = ans[qk];
    if (!a || !a.labels || !a.labels.length) return;
    const chips = a.labels.map(l => `<span style="display:inline-block;background:var(--bg2);border:1px solid var(--line);border-radius:20px;padding:3px 10px;font-size:12px;margin:3px 4px 3px 0;color:var(--text1);">${escHtml(l)}</span>`).join('');
    chipsHtml += `<div style="margin-bottom:8px;"><div style="font-size:12px;color:var(--text2);margin-bottom:3px;">${escHtml(q.q)}</div>${chips}</div>`;
  });
  return `<div class="card slide-up" style="margin-top:14px;border:1px dashed var(--line);background:linear-gradient(180deg,transparent,rgba(0,113,227,.04));">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
      <span style="font-weight:600;font-size:15px;">🪞 能力自评</span>
      <span class="tag tag-blue">员工自报</span>
      <span class="tag tag-green">不计入综合分</span>
    </div>
    <p style="font-size:12px;color:var(--text2);margin-bottom:10px;">你用过的 AI 工具 / 场景 / 自评短板 / 想学的内容，已结合进学习地图与课程推荐优先级（学习地图中以 🪞 标记相关课程）。</p>
    ${chipsHtml}
  </div>`;
}

function selfShareText() {
  const a = S._selfAnswers || [];
  const answered = a.filter(Boolean);
  if (!answered.length) return '';
  const tools = (a[0] && a[0].labels) || [];
  const want = (a[5] && a[5].labels) || [];
  return '能力自评：常用工具 ' + (tools.length ? tools.join('/') : '无') + '；最想学 ' + (want.length ? want.join('/') : '—');
}

// ---- QUIZ (v41: 同维连答自适应 UI; v51: 前置 AI 基础素养卷) ----
function renderQuiz() {
  // #193 能力自评：在「基础素养卷」与「岗位自适应卷」之间插入自报阶段
  if (S._selfPhase === 'intro') return renderSelfIntro();
  if (S._selfPhase === 'active') return renderSelfQuestion();
  if (S._selfPhase === 'done' && (!S._quizPlan || !S._quizPlan.length)) return renderSelfSummary();
  if (S._basePhase === 'intro') return renderBaseIntro();
  if (S._basePhase === 'active') return renderBaseQuestion();
  if (S._basePhase === 'done' && (!S._quizPlan || !S._quizPlan.length)) return renderBaseSummary();
  if (!S._quizPlan || !S._quizPlan.length) {
    // fallback to legacy
    const role = ROLES[S.role];
    return headerHtml('AI能力测评', role ? role.icon + ' ' + role.name : '', true) +
           '<div class="card text-center"><p style="padding:40px;color:var(--text2)">正在初始化测评...</p></div>';
  }
  const step = S.quizIdx;
  const t = S._quizPlan[step];
  if (!t) {
    finishAdaptiveQuiz();
    return '';
  }
  ensureQuizTiming(step); // v34: 记录本题展示起始时间（防猜题计时，每题独立）
  const dimKey = t.d;
  const dimInfo = AI_DIMS[dimKey];
  const q = t.q;
  if (!q) {
    // 懒加载本题（云端抽题，失败兜底本地）；加载中显示占位，完成后重渲染
    // v253：本地兜底是同步回调，必须异步触发 render，否则同步重入会被外层加载占位覆盖
    loadQuizQuestion(step, function () {
      setTimeout(function () { if (typeof render === 'function' && S.view === 'quiz') render(); }, 0);
    });
    return headerHtml((dimInfo ? dimInfo.icon + ' ' + dimInfo.name : 'AI能力测评') + ' · 加载中', '正在抽题...', true) +
      '<div class="card text-center"><p style="padding:40px;color:var(--text2)">⏳ 正在抽取本题...</p></div>';
  }
  // Inject industry context for non-PM roles to make questions industry-specific
  const indCtx = getIndustryContext(S.role, S.industry);
  // v140：情景与提问合并进同一题干块（stemHtml），避免只看到问句就作答
  const stemCtx = q.scenario ? (indCtx + q.scenario.replace('场景：','')) : '';
  const levelNames = ['初阶','中阶','高阶'];
  const levelName = levelNames[t.lv] || '中阶';
  const totalDims = S._quizDims.length;
  const dimPos = S._quizDims.indexOf(dimKey); // 0-based 维度序
  // 本维内第几题：回看 plan 中同维第 1 题位置
  let dimStart = step;
  while (dimStart > 0 && S._quizPlan[dimStart-1].d === dimKey) dimStart--;
  const qNoInDim = step - dimStart + 1;
  const stepAnswered = !!(S._quizSelectedStep && S._quizSelectedStep[step] !== undefined);

  // Progress dots: one dot per dimension — 未测灰 / 当前蓝 / 已定级绿
  let dots = '';
  for (let i=0; i<totalDims; i++) {
    const d = S._quizDims[i];
    let cls = S._quizDone[d] !== undefined ? 'done' : (d === dimKey ? 'current' : '');
    dots += `<div class="quiz-dot ${cls}" title="${(AI_DIMS[d] && AI_DIMS[d].name) || d}"></div>`;
  }

  let html = headerHtml(dimInfo.icon + ' ' + dimInfo.name + ' · ' + levelName, `能力维度 ${dimPos+1}/${totalDims}`, true, true);
  html += `<div class="card slide-up quiz-card" style="position:relative;">
    ${renderTimerBar()}
    <div style="display:inline-block;background:linear-gradient(90deg,#0071e3,#42a5f5);color:#fff;font-size:12px;font-weight:600;padding:2px 10px;border-radius:20px;margin-bottom:6px;">第二部分 · AI 业务场景应用（自适应测评）</div>
    <div style="display:flex;align-items:center;gap:10px;margin-bottom:6px;flex-wrap:wrap;">
      <span class="tag tag-blue">${dimInfo.short}</span>
      <span style="font-size:12px;color:var(--text2);">${levelName} · 难度 ${['低','中','高'][t.lv] || '中'} · 本维第 ${qNoInDim} 题${qNoInDim === 1 ? '（按你的作答动态加题，最多 3 题）' : ''}</span>
      <span style="margin-left:auto;font-size:12px;font-weight:600;color:${Object.keys(S._quizDone).length === totalDims ? 'var(--green)' : 'var(--text2)'};">已定级 ${Object.keys(S._quizDone).length}/${totalDims} 维</span>
    </div>
    <div class="quiz-progress">${dots}</div>
    ${stemHtml(stemCtx, q.q)}
    ${stepAnswered ? '' : '<div style="font-size:12px;color:var(--text3);margin:0 0 8px;">单选 · 点选后可改选，点「提交本题」后进入下一题</div>'}
    <div style="display:flex;flex-direction:column;">`;
  const committed = stepAnswered;
  const pending = committed ? undefined : ((S._quizPending && S._quizPending[step] !== undefined) ? S._quizPending[step] : undefined);
  q.opts.forEach((o, i) => {
    let cls = 'quiz-option';
    if (committed) {
      if (S._quizSelectedStep[step] === i) cls += ' selected';
      cls += ' locked';
      html += `<button class="${cls}" data-action="answerQuiz" data-idx="${i}" disabled style="cursor:default;">${String.fromCharCode(65+i)}. ${cleanOpt(o)}</button>`;
    } else {
      if (pending === i) cls += ' selected';
      html += `<button class="${cls}" data-action="selectQuizOption" data-idx="${i}" onclick="if(typeof S!==\'undefined\'){S.selectQuizOption(${i})}">${String.fromCharCode(65+i)}. ${cleanOpt(o)}</button>`;
    }
  });
  html += `</div>`;

  // v83：不逐题判对错 —— 仅提示已记录，全部完成后在结果页统一展示
  if (committed) {
    html += `<div style="font-size:13px;margin:12px 2px 0;color:var(--text2);display:flex;gap:12px;align-items:center;flex-wrap:wrap;">
      <span>✓ 本题已提交</span><span style="margin-left:auto;color:var(--text3);font-size:11px;">作答已记录 · 结果在本部分结束后统一展示</span></div>`;
  }

  const canBackToFirst = step > 0 && S._quizPlan[step-1].d === dimKey; // 本维第 2 题 → 可回退重答第 1 题
  const isLastPlan = step >= S._quizPlan.length - 1;
  const doneCount = Object.keys(S._quizDone).length;
  const canSubmit = !committed && pending !== undefined;
  html += `<div class="flex-between mt-4">
      <button class="btn btn-outline" data-action="prevQuestion" ${canBackToFirst ? '' : 'disabled'} onclick="if(typeof S!=='undefined'){S.prevQuestion()}">↺ 重答上一题</button>
      <span style="font-size:13px;color:var(--text2);">${doneCount}/${totalDims} 已完成${committed ? '' : ' · 点选后可改选'}</span>
      ${committed
        ? (isLastPlan && S._quizAllDone
            ? '<button class="btn btn-primary" data-action="finishQuiz" onclick="if(typeof S!==\'undefined\'){S.finishQuiz()}">查看结果</button>'
            : '<button class="btn btn-primary" data-action="nextQuestion" onclick="if(typeof S!==\'undefined\'){S.nextQuestion()}">下一题 →</button>')
        : `<button class="btn btn-primary" data-action="submitQuizOption" ${canSubmit ? '' : 'disabled'} onclick="if(typeof S!==\'undefined\'){S.submitQuizOption()}">提交本题 →</button>`}
    </div>
  </div>`;
  html += renderPauseOverlay();
  return html;
}

// Helper: get composite score for a course (weighted across all mapped skills)
function getCourseSkillScore(role, course) {
  const cs = getCourseCompositeScore(course);
  return cs > 0 ? cs : (getPrimarySkillIdx(course) !== undefined ? ((S.quizScores&&S.quizScores[getPrimarySkillIdx(course)])||0) : 0);
}

// ---- RESULTS ----

// v34: 作答质量卡片 + 重新测评入口
function renderQuizQualityCard(result) {
  const q = result && result.quality;
  if (!q) return '';
  const avgSec = (q.avgMs / 1000).toFixed(1);
  let icon, title, msg;
  if (q.level === 'low') {
    icon = '🔴'; title = '作答可信度较低';
    msg = `有 <b>${q.fastCount}/${q.n}</b> 题作答过快（&lt;2.5秒），平均每题仅 ${avgSec} 秒。快速作答可能无法真实反映你的能力，建议重新认真测评一次。`;
  } else if (q.level === 'mid') {
    icon = '🟡'; title = '作答可信度一般';
    msg = `平均每题 ${avgSec} 秒，其中 ${q.fastCount} 题作答较快。结果可作参考，建议结合后续课程学习持续验证。`;
  } else {
    icon = '🟢'; title = '作答认真，结果可信';
    msg = `平均每题 ${avgSec} 秒，全部维度均仔细作答。本测评结果可信度高，可直接据此制定学习计划。`;
  }
  return `<div class="card slide-up" style="margin-top:14px;">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px;">
      <span style="font-size:18px;">${icon}</span>
      <span style="font-weight:600;font-size:14px;">${title}</span>
      <span class="tag ${q.level==='low'?'tag-red':q.level==='mid'?'tag-amber':'tag-green'}" style="margin-left:auto;">${(q.avgMs/1000).toFixed(1)}s/题 · 最快${(q.fastestMs/1000).toFixed(1)}s</span>
    </div>
    <p style="font-size:13px;color:var(--text2);margin-bottom:14px;line-height:1.6;">${msg}</p>
    <div style="display:flex;gap:8px;">
      <button class="btn ${q.level==='low'?'':'btn-outline'}" style="${q.level==='low'?'background:var(--red);color:#fff;flex:1;':'flex:1;'}" data-action="retakeQuiz">🔄 重新测评</button>
      <button class="btn btn-outline" style="flex:1;" data-action="goDashboard">📚 开始学习</button>
    </div>
  </div>`;
}

// ---- REPORT EXPORT (v35) ----
function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

function buildReportRadarSVG(result) {
  const dimKeys = Object.keys(AI_DIMS).filter(k => isDimTested(k, result));
  const N = dimKeys.length;
  if (!N) return '';
  const W = 360, H = 300, cx = W/2, cy = H/2, R = 100;
  const vals = dimKeys.map(k => {
    const s = result.dimScores[k] !== undefined ? result.dimScores[k] : 0;
    return s / 4;
  });
  const pt = (i, r) => {
    const a = (i / N) * Math.PI * 2 - Math.PI / 2;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  };
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="max-width:100%;">`;
  // Grid rings (4 levels)
  for (let ring = 1; ring <= 4; ring++) {
    const r = R * ring / 4;
    const pts = [];
    for (let i = 0; i < N; i++) { const [x, y] = pt(i, r); pts.push(x.toFixed(1) + ',' + y.toFixed(1)); }
    svg += `<polygon points="${pts.join(' ')}" fill="none" stroke="${ring === 4 ? '#c7c7cc' : '#e5e5ea'}" stroke-width="${ring === 4 ? 1.5 : 1}"/>`;
  }
  // Axes
  for (let i = 0; i < N; i++) {
    const [x, y] = pt(i, R);
    svg += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="#e5e5ea" stroke-width="1"/>`;
  }
  // Data polygon
  const dataPts = [];
  for (let i = 0; i < N; i++) { const [x, y] = pt(i, R * vals[i]); dataPts.push(x.toFixed(1) + ',' + y.toFixed(1)); }
  svg += `<polygon points="${dataPts.join(' ')}" fill="rgba(0,113,227,0.18)" stroke="#0071e3" stroke-width="2.5"/>`;
  // Points + labels
  for (let i = 0; i < N; i++) {
    const v = vals[i];
    const [x, y] = pt(i, R * v);
    const color = v >= 0.7 ? '#30b158' : v >= 0.4 ? '#ff9500' : '#ff3b30';
    svg += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4.5" fill="${color}" stroke="#fff" stroke-width="2"/>`;
    const [lx, ly] = pt(i, R + 28);
    const pct = Math.round(v * 100);
    const anchor = Math.abs(Math.cos((i / N) * Math.PI * 2 - Math.PI / 2)) < 0.3 ? 'middle' : (Math.cos((i / N) * Math.PI * 2 - Math.PI / 2) > 0 ? 'start' : 'end');
    const sinV = Math.sin((i / N) * Math.PI * 2 - Math.PI / 2);
    const tdy = sinV > 0.6 ? 16 : (sinV < -0.6 ? -8 : 0);
    svg += `<text x="${lx.toFixed(1)}" y="${(ly + tdy).toFixed(1)}" text-anchor="${anchor}" font-family="-apple-system,'PingFang SC',sans-serif" font-size="11" font-weight="600" fill="#1d1d1f">${escHtml(AI_DIMS[dimKeys[i]].short)}</text>`;
    svg += `<text x="${lx.toFixed(1)}" y="${(ly + tdy + 13).toFixed(1)}" text-anchor="${anchor}" font-family="-apple-system,'PingFang SC',sans-serif" font-size="10" fill="${color}">${pct}%</text>`;
  }
  svg += `</svg>`;
  return svg;
}

function exportReport() {
  const result = S._quizResult;
  const role = ROLES[S.role];
  const industry = INDUSTRIES[S.industry];
  if (!result || !result.dimScores) { alert('请先完成测评，再导出报告'); return; }

  const overall = result.overall || 0;
  const dimKeys = Object.keys(AI_DIMS).filter(k => isDimTested(k, result));
  const dimRows = dimKeys.map(k => {
    const score = result.dimScores[k] !== undefined ? result.dimScores[k] : 0;
    const pct = Math.round(score / 4 * 100);
    const w = (result.weights && result.weights[k]) || 12.5;
    const state = pct >= 70 ? {t:'掌握良好', c:'green'} : pct >= 40 ? {t:'有待提升', c:'amber'} : {t:'薄弱短板', c:'red'};
    return { icon: AI_DIMS[k].icon, name: AI_DIMS[k].name, score, pct, w, state };
  });
  const weakest = [...dimRows].sort((a, b) => a.pct - b.pct).slice(0, 3);

  // Recommended courses
  const courses = getRoleCourses();
  const ordered = courses.map((c, idx) => ({
    ...c, idx,
    priority: getCoursePriority(c),
    compScore: getCourseCompositeScore(c)
  })).sort((a, b) => b.priority - a.priority).slice(0, 8);
  const courseRows = ordered.map((c, i) => {
    const skillIdx = getPrimarySkillIdx(c);
    const skillName = courseDimLabel(c);
    let pct = Math.round(c.compScore / 4 * 100);
    if (pct === 0 && result.dimScores && role.dimKeys && role.dimKeys[skillIdx] && result.dimScores[role.dimKeys[skillIdx]] !== undefined) {
      pct = Math.round(result.dimScores[role.dimKeys[skillIdx]] / 4 * 100);
    }
    const urgency = pct < 40 ? '🔴 急需提升' : pct < 70 ? '🟡 建议学习' : '🟢 进阶提升';
    return `<tr><td>${i + 1}</td><td>${escHtml(courseTitle(c))}</td><td>${escHtml(skillName)}</td><td>${urgency}</td></tr>`;
  }).join('');

  // v261：学员档案里的交付物评审记录（课程页写回账号级 ai_training_progress）
  const dateStr = new Date().toLocaleDateString('zh-CN');  // 修复历史遗留：导出模板引用但未声明
  let reviewHtml = '';
  try {
    const cpAll = loadOwnedJSON('ai_training_progress') || {};
    const rRows = [];
    Object.keys(cpAll).forEach(function(cid){
      const rv = cpAll[cid] && cpAll[cid].reviews;
      if (!rv) return;
      Object.keys(rv).forEach(function(uid){
        const x = rv[uid]; if (!x) return;
        rRows.push('<tr><td>' + escHtml(cid) + '</td><td>' + escHtml(uid) + '</td><td class="num">' + escHtml(String(x.score)) + '</td><td>' + escHtml(x.verdict || (x.ok ? '通过' : '待改进')) + '</td><td>' + escHtml(x.source === 'ai' ? '陪练 AI' : (x.source === 'local' ? '本地规则' : '人工')) + '</td></tr>');
      });
    });
    reviewHtml = '<h2>交付物评审记录（必修 · rubric 交叉判定）</h2>'
      + (rRows.length
        ? '<table><tr><th>课程模块</th><th>单元</th><th class="num">分数</th><th>结论</th><th>判定来源</th></tr>' + rRows.join('') + '</table>'
        : '<p style="font-size:12px;color:#86868b;">暂无记录。完成课程「我要做」单元的 rubric 自检 + AI 判定后会写在这里。</p>');
  } catch (e) { reviewHtml = ''; }

  // Quiz quality
  const q = result.quality || null;
  let qualityHtml = '';
  if (q) {
    const avgSec = (q.avgMs / 1000).toFixed(1);
    const fastSec = q.fastestMs ? (q.fastestMs / 1000).toFixed(1) : '—';
    const lvl = q.level === 'low' ? {t:'作答可信度较低', c:'red', icon:'🔴'} : q.level === 'mid' ? {t:'作答可信度一般', c:'amber', icon:'🟡'} : {t:'作答认真，结果可信', c:'green', icon:'🟢'};
    qualityHtml = `<h2>作答质量</h2>
    <table><tr><th>可信度评级</th><th>平均用时</th><th>最快单题</th><th>快速作答(＜2.5s)</th></tr>
    <tr><td><span class="badge ${lvl.c}">${lvl.icon} ${lvl.t}</span></td><td>${avgSec} 秒/题</td><td>${fastSec} 秒</td><td>${q.fastCount || 0} / ${q.n || '—'} 题</td></tr></table>`;
  }

  // v51: AI 基础素养独立小节（不计入岗位综合分）
  const baseR = S._baseResult || null;
  let baseReportHtml = '';
  const baseTitle = `AI 基础素养 <span style="font-size:11px;color:#86868b;font-weight:400;">（计入综合分 · 权重 30%）</span>`;
  if (baseR) {
    const bRows = Object.keys(AI_BASE_THEMES || {}).map(th => {
      const t = AI_BASE_THEMES[th];
      const s = baseR.perTheme && baseR.perTheme[th];
      const ok = s ? s.ok : 0;
      const tn = s ? s.n : 0;
      return `<tr><td>${t.icon} ${escHtml(t.name)}</td><td class="num">${ok}/${tn}</td><td class="num">${tn ? Math.round(ok / tn * 100) : 0}%</td></tr>`;
    }).join('');
    baseReportHtml = `<h2>${baseTitle}</h2>
    <table>
      <tr><th>主题</th><th class="num">答对/抽中</th><th class="num">掌握度</th></tr>
      ${bRows}
      <tr style="font-weight:600;background:#f5f7fa;"><td>合计</td><td class="num">${baseR.correct}/${baseR.total}</td><td class="num">${baseR.pct}%</td></tr>
    </table>`;
  } else {
    baseReportHtml = `<h2>${baseTitle}</h2>
    <p style="font-size:12px;color:#86868b;">本次未作答 AI 基础素养卷（可重新测评时在入口补答，权重 30%）。</p>`;
  }

  // #193: 能力自评独立小节（员工自报，不计入岗位综合分）
  const selfA = S._selfAnswers || [];
  let selfReportHtml = '';
  const selfTitle = `能力自评 <span style="font-size:11px;color:#86868b;font-weight:400;">（员工自报 · 不计入岗位综合分）</span>`;
  const answeredSelf = selfA.filter(Boolean);
  if (answeredSelf.length) {
    const sRows = SELF_ASSESS_QUIZ.map((q, qk) => {
      const a = selfA[qk];
      if (!a || !a.labels || !a.labels.length) return '';
      return `<tr><td>${escHtml(q.q)}</td><td>${a.labels.map(l => escHtml(l)).join('、 ')}</td></tr>`;
    }).filter(Boolean).join('');
    selfReportHtml = `<h2>${selfTitle}</h2>
    <table>
      <tr><th>自评项</th><th>作答</th></tr>
      ${sRows}
    </table>`;
  } else {
    selfReportHtml = `<h2>${selfTitle}</h2>
    <p style="font-size:12px;color:#86868b;">本次未作答能力自评（可重新测评时在入口作答）。</p>`;
  }

  // P4: 对标行业目标能力画像（仅金融×PM 等已定义专属画像的岗位）
  const tp = getTargetProfile(S.industry, S.role);
  let targetReportHtml = '';
  if (tp) {
    const lvlName = ['未接触','入门','应用','精通','专家'];
    const tRows = dimKeys.map(k => {
      if (!tp[k]) return '';
      const score = result.dimScores[k] !== undefined ? result.dimScores[k] : 0;
      const t = tp[k].target;
      const gap = t - score;
      const reach = score >= t;
      return `<tr><td>${AI_DIMS[k].icon} ${escHtml(AI_DIMS[k].name)}</td><td class="num">${score.toFixed(1)}</td><td class="num">${t}（${lvlName[t]}）</td><td class="num"><span class="badge ${reach?'green':'red'}">${reach?'已达标':'差'+gap+'级'}</span></td></tr>`;
    }).filter(Boolean).join('');
    targetReportHtml = `<h2>对标行业目标能力画像 <span style="font-size:11px;color:#86868b;font-weight:400;">（行业对该岗位 AI 的达标要求）</span></h2>
    <table>
      <tr><th>维度</th><th class="num">实测(0-4)</th><th class="num">行业要求</th><th>差距</th></tr>
      ${tRows}
    </table>`;
  }

  const now = new Date();
  const fileName = `AIDAX测评报告_${industry ? industry.name : ''}_${role ? role.name : ''}_${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-${String(now.getDate()).padStart(2,'0')}.html`;

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>AIDAX AI能力测评报告</title>
<style>
  @page { size: A4; margin: 14mm 12mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, 'PingFang SC', 'Microsoft YaHei', 'Helvetica Neue', sans-serif; color: #1d1d1f; background: #f5f5f7; padding: 24px; }
  .sheet { max-width: 780px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 32px 38px; box-shadow: 0 2px 18px rgba(0,0,0,.08); }
  .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #0071e3; padding-bottom: 14px; margin-bottom: 8px; }
  .logo { font-size: 20px; font-weight: 800; color: #0071e3; }
  .logo small { font-size: 12px; color: #86868b; font-weight: 500; margin-left: 4px; }
  .meta { font-size: 12px; color: #86868b; text-align: right; line-height: 1.8; }
  h2 { font-size: 15px; margin: 22px 0 10px; color: #1d1d1f; border-left: 4px solid #0071e3; padding-left: 8px; }
  .overall { display: flex; align-items: center; gap: 22px; background: #f0f6ff; border-radius: 10px; padding: 16px 22px; }
  .overall .num { font-size: 46px; font-weight: 800; color: #0071e3; line-height: 1; }
  .overall .lbl { font-size: 13px; color: #515154; margin-top: 5px; }
  .overall .desc { font-size: 13px; color: #515154; line-height: 1.7; flex: 1; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #e5e5ea; text-align: left; }
  th { background: #f5f7fa; font-weight: 600; color: #515154; }
  td.num, th.num { text-align: right; }
  .badge { display: inline-block; padding: 2px 10px; border-radius: 20px; font-size: 11px; font-weight: 600; white-space: nowrap; }
  .badge.green { background: #e8f8ee; color: #1d8a44; }
  .badge.amber { background: #fff4e0; color: #c77d00; }
  .badge.red { background: #ffe8e6; color: #c92a22; }
  .radar-box { display: flex; justify-content: center; padding: 8px 0; }
  .weak-list { display: flex; gap: 12px; flex-wrap: wrap; }
  .weak-item { flex: 1; min-width: 180px; background: #fafafa; border: 1px solid #e5e5ea; border-radius: 10px; padding: 12px 14px; }
  .weak-item .wname { font-size: 13px; font-weight: 600; }
  .weak-item .wpct { font-size: 20px; font-weight: 800; margin-top: 4px; }
  .print-btn { position: fixed; top: 16px; right: 16px; background: #0071e3; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-size: 14px; cursor: pointer; box-shadow: 0 2px 10px rgba(0,0,0,.2); z-index: 9; }
  .foot { margin-top: 26px; padding-top: 12px; border-top: 1px solid #e5e5ea; font-size: 11px; color: #86868b; text-align: center; }
  @media print { body { background: #fff; padding: 0; } .sheet { box-shadow: none; border-radius: 0; padding: 0; max-width: 100%; } .print-btn { display: none; } }
</style>
</head>
<body>
<button class="print-btn" onclick="window.print()">🖨️ 打印 / 存为 PDF</button>
<div class="sheet">
  <div class="head">
    <div class="logo">AI达学 <small>AIDAX 能力测评报告</small></div>
    <div class="meta">行业：${escHtml(industry ? industry.name : '—')}<br>岗位：${escHtml(role ? role.name : '—')}<br>生成时间：${escHtml(dateStr)}</div>
  </div>

  <div class="overall">
    <div><div class="num">${overall}%</div><div class="lbl">AI综合能力指数</div></div>
    <div class="desc">${overall >= 80 ? '🎯 你的AI能力较强，课程将聚焦高阶应用和体系化建设' : overall >= 60 ? '📈 你的AI能力有较好基础，课程将帮助你将能力转化为生产力' : '🚀 你处于AI应用起步阶段，课程将从基础开始帮助你建立AI思维'}</div>
  </div>

  ${baseReportHtml}

  ${selfReportHtml}

  ${qualityHtml}

  ${reviewHtml}

  <h2>能力雷达图（8维度）</h2>
  <div class="radar-box">${buildReportRadarSVG(result)}</div>

  <h2>各维度得分</h2>
  <table>
    <tr><th>维度</th><th class="num">得分(0-4)</th><th class="num">掌握度</th><th class="num">岗位权重</th><th>状态</th></tr>
    ${dimRows.map(d => `<tr><td>${d.icon} ${escHtml(d.name)}</td><td class="num">${d.score.toFixed(1)}</td><td class="num">${d.pct}%</td><td class="num">${d.w.toFixed(1)}%</td><td><span class="badge ${d.state.c}">${d.state.t}</span></td></tr>`).join('')}
  </table>

  ${targetReportHtml}

  <h2>能力短板诊断</h2>
  <div class="weak-list">
    ${weakest.map(d => `<div class="weak-item"><div class="wname">${d.icon} ${escHtml(d.name)}</div><div class="wpct" style="color:${d.pct >= 70 ? '#1d8a44' : d.pct >= 40 ? '#c77d00' : '#c92a22'};">${d.pct}%</div><div style="font-size:11px;color:#86868b;margin-top:4px;">${d.pct < 40 ? '建议优先学习相关课程' : '建议结合课程持续提升'}</div></div>`).join('')}
  </div>

  <h2>推荐学习路径（按优先级）</h2>
  <table>
    <tr><th>#</th><th>课程</th><th>关联技能</th><th>紧迫度</th></tr>
    ${courseRows}
  </table>

  <div class="foot">本报告由 AI达学(AIDAX) 自动生成 · 仅供学习规划参考</div>
</div>
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 500);
}

function fallbackCopyText(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); alert('报告摘要已复制，可直接粘贴分享 ✅'); }
  catch (e) { alert('复制失败，请手动截图分享 📷'); }
  document.body.removeChild(ta);
}

function shareReport() {
  const result = S._quizResult;
  const role = ROLES[S.role];
  const industry = INDUSTRIES[S.industry];
  if (!result || !result.dimScores) { alert('请先完成测评'); return; }
  const dimKeys = Object.keys(AI_DIMS);
  const toPct = k => Math.round((result.dimScores[k] || 0) / 4 * 100);
  const top = [...dimKeys].map(k => ({ k, pct: toPct(k) })).sort((a, b) => b.pct - a.pct).slice(0, 2);
  const weak = [...dimKeys].map(k => ({ k, pct: toPct(k) })).sort((a, b) => a.pct - b.pct).slice(0, 2);
  const tp = getTargetProfile(S.industry, S.role);
  let gapLine = '';
  if (tp) {
    const gaps = dimKeys.filter(k => tp[k] && (result.dimScores[k] || 0) < tp[k].target).map(k => AI_DIMS[k].name);
    gapLine = gaps.length ? `🎯 未达行业目标：${gaps.join('、')}` : '🎯 已全面达到行业目标能力画像';
  }
  const text = [
    '【AI达学 · AI能力测评报告】',
    `行业：${industry ? industry.name : '—'} ｜ 岗位：${role ? role.name : '—'}`,
    `综合指数：${result.overall}%`,
    `💪 最强：${top.map(t => AI_DIMS[t.k].name + ' ' + t.pct + '%').join('、')}`,
    `⚠️ 短板：${weak.map(w => AI_DIMS[w.k].name + ' ' + w.pct + '%').join('、')}`,
    gapLine,
    baseResultSummaryText() ? baseResultSummaryText() + '（占综合分 30%）' : 'AI基础素养：本次未作答',
    selfShareText() ? selfShareText() + '（独立 · 不计入综合分）' : '能力自评：本次未作答',
    '—— 来自 AI达学(AIDAX) 8维自适应测评'
  ].join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => alert('报告摘要已复制，可直接粘贴分享 ✅'))
      .catch(() => fallbackCopyText(text));
  } else {
    fallbackCopyText(text);
  }
}

// ===== v51: AI 基础素养独立板块（结果页 / 导出报告 / 分享摘要；不计入 8 维综合分）=====
function renderBaseResultCard() {
  const r = S._baseResult;
  if (!r) return '';
  const pct = Math.max(0, Math.min(100, r.pct || 0));
  const ringColor = pct >= 80 ? '#30b158' : pct >= 60 ? '#ff9500' : '#ff3b30';
  const ringOffset = Math.round(326 - 326 * pct / 100);
  let themeBars = '';
  Object.keys(AI_BASE_THEMES || {}).forEach(th => {
    const t = AI_BASE_THEMES[th];
    const s = r.perTheme && r.perTheme[th];
    const ok = s ? s.ok : 0;
    const tn = s ? s.n : 0;
    const tp = tn ? Math.round(ok / tn * 100) : 0;
    const barCls = tp >= 70 ? 'strong' : tp >= 40 ? 'ok' : 'weak';
    themeBars += `<div class="gap-item">
      <span class="gap-name" style="min-width:118px;">${t.icon} ${t.name}</span>
      <div class="gap-bar"><div class="gap-bar-fill ${barCls}" style="width:${tp}%"></div></div>
      <span class="gap-score">${ok}/${tn}</span></div>`;
  });
  return `<div class="card slide-up" style="margin-top:14px;border:1px dashed var(--line);background:linear-gradient(180deg,transparent,rgba(48,177,88,.04));">
    <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:4px;">
      <span style="font-weight:600;font-size:15px;">🧭 AI 基础素养</span>
      <span class="tag tag-blue">独立评估</span>
      <span class="tag tag-blue">计入综合分</span>
      <span style="margin-left:auto;font-size:12px;color:var(--text2);">答对 ${r.correct}/${r.total} 题</span>
    </div>
    <p style="font-size:12px;color:var(--text2);margin-bottom:12px;">能力与边界 · 基础原理 · 提示词 · Agent · 知识库 · 安全合规 六主题通识体检；<b style="color:var(--blue);">已按 30% 权重计入综合分</b>，与岗位 8 维得分共同决定课程推荐与学习地图。</p>
    <div style="display:flex;gap:18px;align-items:center;flex-wrap:wrap;">
      <div style="text-align:center;flex:0 0 116px;">
        <div class="gauge" style="margin:0 auto 4px;"><svg viewBox="0 0 120 120" width="112" height="112"><circle class="gauge-bg" cx="60" cy="60" r="52"/><circle class="gauge-fill" cx="60" cy="60" r="52" stroke-dasharray="326" stroke-dashoffset="${ringOffset}" stroke="${ringColor}"/></svg>
          <div class="gauge-text">${pct}%</div></div>
        <div style="font-size:11px;color:var(--text2);">基础素养得分（占综合分 30%）</div>
      </div>
      <div style="flex:1;min-width:220px;">${themeBars}</div>
    </div>
  </div>`;
}

function baseResultSummaryText() {
  const r = S._baseResult;
  if (!r) return null;
  const tag = r.pct >= 80 ? '🎉' : r.pct >= 60 ? '📖' : '🌱';
  return 'AI基础素养：' + r.correct + '/' + r.total + ' 题（' + r.pct + '% ' + tag + '）';
}

// P4: 对标行业目标能力画像卡片（结果页）
function renderTargetProfileCard(result) {
  const tp = getTargetProfile(S.industry, S.role);
  if (!tp) return ''; // 仅金融×PM 等已定义专属画像的岗位展示
  const industry = INDUSTRIES[S.industry], role = ROLES[S.role];
  const lvlTxt = l => ['未接触','入门','应用','精通','专家'][l] || l;
  let rows = '', gapN = 0, skipped = [];
  Object.keys(AI_DIMS).forEach(dk => {
    if (!tp[dk]) return;
    // v259：本岗不测的维度（如新人 dev）不参与对标，避免显示成「差 1 级」的假短板
    if (!isDimTested(dk, result)) { skipped.push(AI_DIMS[dk].name); return; }
    const t = tp[dk].target;
    const actual = (result && result.dimScores && result.dimScores[dk] != null) ? result.dimScores[dk] : 0;
    const gap = t - actual;
    const reach = actual >= t;
    if (!reach) gapN++;
    const cls = reach ? 'ok' : 'weak';
    const why = tp[dk].why ? `<div style="flex-basis:100%;font-size:11px;color:var(--text3);padding:2px 0 4px 104px;">为何要求 ${t}（${lvlTxt(t)}）：${tp[dk].why}</div>` : '';
    rows += `<div class="tp-row">
      <span class="tp-name">${AI_DIMS[dk].icon} ${AI_DIMS[dk].name}</span>
      <span class="tp-bar"><div class="tp-fill ${cls}" style="width:${Math.round(actual/4*100)}%"></div></span>
      <span class="tp-actual">实测 ${actual}（${lvlTxt(actual)}）</span>
      <span class="tp-target">行业要求 ${t}（${lvlTxt(t)}）</span>
      <span class="tp-gap ${cls}">${reach ? '已达标' : '差'+gap+'级'}</span>
      ${why}
    </div>`;
  });
  return `<div class="card mt-3 slide-up">
    <p style="font-weight:600;font-size:14px;margin-bottom:2px;">🎯 对标行业目标能力画像（${industry?industry.name:'行业'} · ${role?role.name:'岗位'}）</p>
    <p style="font-size:12px;color:var(--text2);margin-bottom:10px;">左为你的实测水平（0-4 级），右为<b>行业对该岗位 AI 能力的达标要求</b>。标红即「未达行业要求、需重点补齐」的维度，已自动进入你的必修学习地图。</p>
    ${rows}
    <p style="font-size:12px;color:var(--text2);margin-top:8px;">共 <b style="color:var(--red)">${gapN}</b> 个维度未达行业要求。${skipped.length ? '（' + skipped.join('、') + ' 为了解级、本岗不测，不计入。）' : ''}</p>
  </div>`;
}

function renderAdaptiveReviewCard() {
  const snap = S._quizSnap;
  if (!snap || !snap.plan || !snap.plan.length) return '';
  const wrong = [];
  snap.plan.forEach((t, step) => {
    const ans = snap.sel[step];
    if (ans === undefined || !t || !t.q) return;
    const q = t.q;
    const ci = (typeof t.correctIdx === 'number') ? t.correctIdx : quizCorrectIdx(t);
    const known = Number.isInteger(ci) && ci >= 0 && Array.isArray(q.opts) && ci < q.opts.length;
    let isWrong;
    if (known) isWrong = (ans !== ci);
    else if (typeof t.isBest === 'boolean') isWrong = !t.isBest;
    else if (typeof t.score === 'number') isWrong = t.score < 4;
    else return; // 无任何判据：宁可不列错题，也不误判
    if (!isWrong) return;
    const ai = AI_DIMS[t.d];
    wrong.push({ t: t, ans: ans, q: q, ci: known ? ci : -1, dim: ai ? ai.name : t.d });
  });
  if (!wrong.length) return '<div class="alert alert-success" style="margin-top:14px;">🎉 岗位测评全部答对，无错题。</div>';
  let h = '<div class="card mt-3 slide-up"><p style="font-weight:700;font-size:14px;margin-bottom:4px;">🔍 第二部分 · 岗位测评错题复盘（' + wrong.length + ' 题 · 含解析）</p><p style="font-size:12px;color:var(--text2);margin-bottom:12px;">以下为岗位自适应测评中答错的题目，附你的选择与正确答案解析，建议结合薄弱维度课程重点复习。</p>';
  wrong.forEach((w, i) => {
    const q = w.q;
    const rightLine = w.ci >= 0
      ? '<div style="font-size:13px;color:var(--green);margin-bottom:6px;">✓ 正确答案：' + String.fromCharCode(65 + w.ci) + '. ' + cleanOpt(q.opts[w.ci]) + '</div>'
      : '<div style="font-size:12px;color:var(--text2);margin-bottom:6px;">（本题正确答案暂缺，请见下方解析）</div>';
    h += '<div style="margin-bottom:12px;padding:12px 14px;background:var(--bg2);border-radius:10px;border-left:3px solid var(--red);">'
      + '<div style="font-size:12px;color:var(--text2);margin-bottom:4px;">' + w.dim + '</div>'
      + '<div style="font-size:13px;font-weight:600;margin-bottom:6px;">' + (i + 1) + '. ' + q.q + '</div>'
      + '<div style="font-size:13px;color:var(--red);margin-bottom:4px;">✗ 你的选择：' + String.fromCharCode(65 + w.ans) + '. ' + cleanOpt(q.opts[w.ans]) + '</div>'
      + rightLine
      + '<div style="font-size:12px;color:var(--text2);line-height:1.7;">💡 ' + (q.explain || '') + '</div>'
      + '</div>';
  });
  h += '</div>';
  return h;
}

// P2-2：测评常模卡片——展示学员相对全平台常模的位置（百分位）
function renderNormsCard(dimDisplay, comp) {
  const n = S._norms;
  if (!n || n._unavailable) {
    return '<div class="card mt-3" style="text-align:center;color:var(--text2);font-size:13px;padding:18px;">📊 常模对比暂不可用（不影响你的测评结果与推荐）。</div>';
  }
  if (!n.count || n.count < 5) {
    return '<div class="card mt-3" style="text-align:center;color:var(--text2);font-size:13px;padding:18px;">📊 常模数据收集中（需至少 5 名学员完成测评后开放对比）。当前平台已有 <b>' + (n.count || 0) + '</b> 份有效测评结果。</div>';
  }
  const compPct = pctRankFromHistogram(n.compositeHist, comp.overall);
  let html = '<div class="card mt-3 slide-up"><p style="font-weight:600;font-size:14px;margin-bottom:4px;">📊 你在全国学员中的位置</p>';
  html += '<div style="font-size:13px;color:var(--text2);margin-bottom:12px;">基于全平台 <b>' + (n.count || 0) + '</b> 份有效测评的常模对比（参与越多越准）。</div>';
  if (compPct !== null) {
    const cc = compPct >= 70 ? 'var(--green)' : compPct >= 40 ? 'var(--amber)' : 'var(--red)';
    html += '<div style="display:flex;align-items:center;gap:14px;background:#f7f9ff;border-radius:12px;padding:14px;margin-bottom:14px;">'
      + '<div style="font-size:34px;font-weight:800;color:' + cc + ';">' + compPct + '%</div>'
      + '<div style="font-size:13px;color:var(--text2);">你的 AI 综合能力指数超过 <b style="color:' + cc + ';">' + compPct + '%</b> 的学员<br><span style="font-size:12px;">（综合分 ' + comp.overall + '/100）</span></div></div>';
  }
  const rows = dimDisplay.filter(function (d) { return d.tested !== false; }).map(function (d) {
    return { name: d.name, icon: d.icon, score: d.score, pct: pctRankFromBuckets(n.dims[d.key], d.score) };
  }).sort(function (a, b) { return (a.pct === null ? 999 : a.pct) - (b.pct === null ? 999 : b.pct); });
  html += '<div style="display:flex;flex-direction:column;gap:8px;">';
  rows.forEach(function (r) {
    if (r.pct === null) return;
    const barCls = r.pct >= 70 ? 'strong' : r.pct >= 40 ? 'ok' : 'weak';
    html += '<div style="display:flex;align-items:center;gap:10px;">'
      + '<span style="width:88px;font-size:13px;color:var(--text1);">' + r.icon + ' ' + r.name + '</span>'
      + '<div class="gap-bar" style="flex:1;"><div class="gap-bar-fill ' + barCls + '" style="width:' + r.pct + '%"></div></div>'
      + '<span style="width:96px;text-align:right;font-size:12px;color:var(--text2);">高于 ' + r.pct + '% 学员</span></div>';
  });
  html += '</div>';
  html += '<div style="font-size:12px;color:var(--text3);margin-top:10px;">📌 常模随时间与学员规模动态更新；维度等级 0–4（4=精通）。</div>';
  html += '</div>';
  return html;
}

// ===== v259：维度可测性（新人通道不再测 dev）=====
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

// v269：按岗位/行业取对应深版课页面（测评结果页「免费试看第 1 个单元」入口，覆盖全部 12 门课）
function deepCourseUrlOf(role, industry) {
  role = resolveRole(role || (typeof S !== 'undefined' && S.role) || '');
  var ind = industry;
  if (ind === undefined || ind === null) ind = (typeof S !== 'undefined' && S.industry) || '';
  if (role === 'pm') {
    if (ind === 'mega') return 'course_mega_pm_deep.html';
    if (ind === 'mfg') return 'course_mfg_pm_deep.html';
    if (ind === 'internet') return 'course_internet_pm_deep.html';
    if (ind === 'auto') return 'course_auto_ai_pm_deep.html';
    if (ind === 'retail') return 'course_retail_pm_deep.html';
    return 'course_finance_pm_deep.html';   // 金融 + 历史遗留行业统一回退到金融×PM（已上线）
  }
  if (role === 'mkt') return 'course_mkt_deep.html';
  if (role === 'hr') return 'course_hr_deep.html';
  if (role === 'dev') return 'course_dev_deep.html';
  if (role === 'fde') return (ind === 'fde_internal') ? 'course_fde_internal_deep.html' : 'course_fde_deep.html';
  if (role === 'graduate') return 'course_newbie_deep.html';
  if (ind === 'fde_internal') return 'course_fde_internal_deep.html';
  return 'course_newbie_deep.html';         // 其他岗位（财务/法务等暂无深版课）→ 通识实战课试看
}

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

  // v272：结果页转化埋点 —— ④ 区块曝光（每页只记一次）
  try { if (!S._convViewSent) { S._convViewSent = 1; trackConv('result_view', { role: S.role, industry: S.industry, src: 'result' }); } } catch (e) {}

  // v269：④ 现在就动手 —— 免费试看第 1 个单元（无需登录/邀请码，服务端只下发第 1 单元）+ 升级路径 + 直达动作
  const _pvUrl = deepCourseUrlOf(S.role, S.industry);
  h += '<div style="font-size:12px;color:var(--text3);font-weight:600;margin:14px 0 6px;">④ 现在就动手</div>'
    + '<div id="rsp-convert" style="background:#f0f6ff;border:1px solid #d6e4ff;border-radius:10px;padding:10px 12px;">'
    + '<div style="font-size:13px;line-height:1.7;">不用先登录、不用邀请码：<b>免费试看这门课的第 1 个单元</b>，看完再决定要不要开通全量课程。</div>'
    + '<div style="font-size:12px;color:var(--text2);line-height:1.8;margin-top:4px;">升级路径：<b>体验版 ¥199 / 14 天（第一章试听）</b> → <b>标准版 ¥699 / 账号 / 年（全量 12 门课）</b></div>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px;align-items:center;">'
    + '<a class="btn btn-primary btn-sm" id="rsp-preview-btn" href="' + _pvUrl + '?preview=1" target="_blank" rel="noopener" style="text-decoration:none;" onclick="trackConv(\'preview_click\',{page:\'' + _pvUrl + '\',role:\'' + S.role + '\',industry:\'' + S.industry + '\'})">免费试看第 1 个单元 →</a>'
    + '<button class="btn btn-outline btn-sm" id="rsp-redeem-btn" onclick="trackConv(\'redeem_click\',{role:\'' + S.role + '\',industry:\'' + S.industry + '\'});S.openRedeemModal()">输入邀请码开通</button>'
    + '<a class="btn btn-outline btn-sm" id="rsp-price-link" href="index.html#price" target="_blank" rel="noopener" style="text-decoration:none;" onclick="trackConv(\'price_click\',{role:\'' + S.role + '\',industry:\'' + S.industry + '\'})">查看价格与升级说明</a>'
    + '<a class="btn btn-outline btn-sm" id="rsp-contact-link" href="index.html#contact" target="_blank" rel="noopener" style="text-decoration:none;" onclick="trackConv(\'contact_click\',{role:\'' + S.role + '\',industry:\'' + S.industry + '\'})">联系客服开通</a>'
    + '</div></div>';
  h += '</div></div>';
  h += AXP.renderResultCard();
  return h;
}

function renderResults() {
  const role = ROLES[S.role];
  const result = S._quizResult;

  // P2-2：拉取全平台常模（聚合数据，任意已认证角色可读）；仅拉一次，回写后局部重渲染
  if (!S._normsLoaded) {
    S._normsLoaded = true;
    if (S._cloudJwt) {
      fetchNorms(function (st, j) {
        S._norms = (st === 200 && j && j.ok) ? j : { _unavailable: true };
        render();
      });
    } else {
      S._norms = { _unavailable: true };
    }
  }

  // Build dimension display data (8 AI_DIMS)
  let overall, dimDisplay;
  if (result && result.dims) {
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
  } else {
    // Legacy fallback: map old role.skills scores to dims
    const scores = S.quizScores || [];
    let total = 0, maxTotal = 0;
    role.skills.forEach((s,i) => { total += scores[i] || 0; maxTotal += 4; });
    overall = Math.round(total / Math.max(maxTotal,1) * 100);
    dimDisplay = role.skills.map((s,i) => {
      const dk = (role.dimKeys && role.dimKeys[i]) || Object.keys(AI_DIMS)[i] || 'prompt';
      return {
        key: dk,
        name: AI_DIMS[dk] ? AI_DIMS[dk].name : s,
        short: AI_DIMS[dk] ? AI_DIMS[dk].short : s.slice(0,5),
        icon: AI_DIMS[dk] ? AI_DIMS[dk].icon : '📌',
        score: scores[i] || 0,
        weight: 100/role.skills.length,
        tested: true,
        pct: Math.round((scores[i]||0)/4*100)
      };
    });
  }

  const comp = computeComposite(); // v55: 综合分（基础素养30% + 岗位能力70%）
  overall = comp.overall;

  let html = headerHtml('测评结果分析', role.icon + ' ' + role.name, true);

  // Overall gauge
  html += `<div class="card slide-up">
    <div class="text-center mb-4">
      <div class="gauge"><svg viewBox="0 0 120 120" width="120" height="120"><circle class="gauge-bg" cx="60" cy="60" r="52"/><circle class="gauge-fill" cx="60" cy="60" r="52" stroke-dasharray="326" stroke-dashoffset="${326 - 326*overall/100}" stroke="${overall>=80?'var(--green)':overall>=60?'var(--amber)':'var(--red)'}"/></svg>
        <div class="gauge-text">${overall}%</div></div>
      <div class="gauge-label">AI综合能力指数</div>
      <div class="composite-breakdown">综合分 = 基础素养 ${comp.base}% ×30% ＋ 岗位能力 ${comp.adaptive}% ×70%</div>
    </div>
    <div class="alert ${overall>=80?'alert-success':overall>=60?'alert-warning':'alert-info'}">
      ${overall>=80 ? '🎯 你的AI能力较强，课程将聚焦高阶应用和体系化建设' : overall>=60 ? '📈 你的AI能力有较好基础，课程将帮助你将能力转化为生产力' : '🚀 你处于AI应用起步阶段，课程将从基础开始帮助你建立AI思维'}
    </div>

    ${renderNextStepCard(dimDisplay, comp)}

    ${renderQuizQualityCard(result)}<!-- v34: 作答质量卡片 -->

    ${renderNormsCard(dimDisplay, comp)}<!-- P2-2: 测评常模（你在全国学员中的位置） -->

    ${S._baseResult ? renderBaseResultCard() : (S._baseSkipped ? '<div class="alert alert-info" style="margin-top:14px;">ℹ️ 第一部分（AI 基础素养）为必答项，当前综合分已按岗位能力计算（基础卷权重 30% 待补）。</div>' : '')}<!-- v51: 基础素养独立板块 -->

    ${(S._selfResult || (S._selfAnswers && S._selfAnswers.filter(Boolean).length)) ? renderSelfResultCard() : (S._selfSkipped ? '<div class="alert alert-info" style="margin-top:14px;">ℹ️ 本次跳过了能力自评。重新测评时可在入口选择作答（约 2 分钟，独立结果、不计入综合分）。</div>' : '')}<!-- #193: 能力自评独立板块 -->
    ${renderAdaptiveReviewCard()}<!-- v82: 岗位测评错题复盘 -->

    <div style="display:flex;gap:8px;margin-top:12px;"><!-- v35: 报告导出 -->
      <button class="btn btn-primary" style="flex:1;" data-action="exportReport">📄 导出测评报告</button>
      <button class="btn btn-outline" style="flex:1;" data-action="shareReport">🔗 复制报告摘要</button>
    </div>

    <!-- Radar Chart -->
    <p style="font-weight:600;font-size:14px;margin:20px 0 8px;">能力雷达图（8维度）</p>
    <div class="radar-wrap">
      <canvas class="radar-canvas" id="radarChart" width="300" height="260"></canvas>
      <div class="radar-legend" id="radarLegend"></div>
    </div>

    <!-- Dimension mastery % cards -->
    <p style="font-weight:600;font-size:14px;margin:16px 0 10px;">各维度掌握度</p>
    <div class="skill-pct-grid">`;

  dimDisplay.forEach(d => {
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
  });

  html += `</div>

    <!-- Gap bars (compact) sorted weakest first -->
    <p style="font-weight:600;font-size:14px;margin:16px 0 10px;">能力短板诊断</p>`;
  const sortedDims = [...dimDisplay].filter(d => d.tested !== false).sort((a,b) => a.pct - b.pct);
  sortedDims.forEach(d => {
    let barCls = d.pct>=70?'strong':d.pct>=40?'ok':'weak';
    html += `<div class="gap-item">
      <span class="gap-name">${d.icon} ${d.name}</span><div class="gap-bar"><div class="gap-bar-fill ${barCls}" style="width:${d.pct}%"></div></div>
      <span class="gap-score">${d.pct}%</span></div>`;
  });
  html += `</div>`;

  // P4: 对标行业目标能力画像（金融×PM 等已定义专属画像的岗位）
  html += renderTargetProfileCard(result);

  // Recommended courses (sorted by dim score of associated skill)
  const courses = getRoleCourses();
  const tierCourses = courses.map((c, idx) => ({c, idx}));
  const mustN = tierCourses.filter(x => getCourseTier(x.c)==='must').length;
  html += `<div class="card mt-3 slide-up">
    <p style="font-weight:600;font-size:14px;margin-bottom:4px;">🗺️ 为你定制的学习路径</p>
    <p style="font-size:13px;color:var(--text2);margin-bottom:4px;">根据你的8维度能力短板定制：<b style="color:#dc2626;">📌 必修 ${mustN} 门</b>（短板必须补齐）+ 选修 ${courses.length-mustN} 门（进阶提升，同样可点开学习）</p>
    <p style="font-size:12px;color:var(--text2);margin-bottom:14px;">每门课均为多邻国式<b>闯关模式</b>：概念 → 方法 → 案例 → WorkBuddy实操 → 通关测验，答对赚 XP 和星星</p>`;
  const ordered = courses.map((c, idx) => {
    const priority = getCoursePriority(c);
    const compScore = getCourseCompositeScore(c);
    const tier = getCourseTier(c);
    return {...c, origIdx: idx, priority, compScore, tier};
  }).sort((a,b) => (b.tier==='must') - (a.tier==='must') || b.priority - a.priority);
  ordered.forEach((c, i) => {
    const tagCls = c.type==='video' ? 'tag-blue' : 'tag-purple';
    const skillIdx = getPrimarySkillIdx(c);
    const skillName = courseDimLabel(c);
    const dimKey = (role.dimKeys && role.dimKeys[skillIdx]) || null;
    let pct = Math.round(c.compScore / 4 * 100);
    if (pct === 0) {
      if (dimKey && result && result.dimScores) {
        pct = Math.round((result.dimScores[dimKey]||2)/4*100);
      } else if (S.quizScores && S.quizScores[skillIdx] !== undefined) {
        pct = Math.round((S.quizScores[skillIdx]||0)/4*100);
      }
    }
    const urgency = pct < 40 ? '🔴 急需提升' : pct < 70 ? '🟡 建议学习' : '🟢 进阶提升';
    const multiTag = normalizeSkills(c.skills).length > 1 ? ' 🏷️多维' : '';
    const prereqUnmet = c.requires && c.requires.length && c.requires.some(rid => !S.courseProgress[rid]?.done);
    html += `<div class="course-card${S.courseProgress[c.id]?.done?' completed':''}" data-action="openCourse" data-idx="${c.origIdx}" style="animation:slideUp ${0.3 + i*0.05}s ease both;cursor:pointer;">
      <div class="course-num">${i+1}</div>
      <div style="flex:1;min-width:0;">
        <div class="course-title">${courseTitle(c)}${multiTag}</div>
        <div class="course-meta">${c.dur} · ${urgency}${prereqUnmet?' · 建议先学前置':''}</div>
        <span class="map-skill-tag">${skillName}</span>
      </div>
      ${courseTierBadge(c)}
      <span class="tag ${tagCls}">${c.type==='video'?'视频':'图文'}</span>
    </div>`;
  });
  html += `<div style="display:flex;gap:8px;margin-top:16px;">
    <button class="btn btn-outline" style="flex:1;" data-action="goLearningMap">📍 查看学习地图</button>
    <button class="btn btn-primary" style="flex:1;" data-action="goDashboard">开始学习 →</button>
  </div></div>`;

  return html;
}

function initRadarChart() {
  const result = S._quizResult;
  // v259：只画本岗实测维度（新人通道不测 dev，不再画成 0% 的假短板）
  const dimKeys = Object.keys(AI_DIMS).filter(key => isDimTested(key, result));
  if (!result || !result.dimScores || !dimKeys.length) { return; }
  const vals = dimKeys.map(key => {
    const s = result.dimScores[key] !== undefined ? result.dimScores[key] : 0;
    return s / 4;
  });
  const dimNames = dimKeys.map(key => AI_DIMS[key].name);
  const dimShorts = dimKeys.map(key => AI_DIMS[key].short);
  const dimIcons = dimKeys.map(key => AI_DIMS[key].icon);
  const dimWeights = dimKeys.map(key => (result.weights && result.weights[key]) || 12.5);
  const N = dimKeys.length; // 8

  function drawRadar() {
    const canvas = document.getElementById('radarChart');
    if (!canvas) { setTimeout(drawRadar, 100); return; }
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const cx = W/2, cy = H/2 + 10;
    const R = Math.min(W, H)/2 - 48;
    ctx.clearRect(0,0,W,H);

    // Draw grid rings
    for (let ring=1; ring<=4; ring++) {
      const r = R * ring/4;
      ctx.beginPath();
      for (let i=0; i<=N; i++) {
        const angle = (i/N)*Math.PI*2 - Math.PI/2;
        const x = cx + r*Math.cos(angle), y = cy + r*Math.sin(angle);
        if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
      }
      ctx.closePath();
      ctx.strokeStyle = ring===4 ? '#c7c7cc' : '#e5e5ea';
      ctx.lineWidth = ring===4 ? 1.5 : 1;
      ctx.stroke();
    }

    // Draw axes
    for (let i=0; i<N; i++) {
      const angle = (i/N)*Math.PI*2 - Math.PI/2;
      ctx.beginPath(); ctx.moveTo(cx, cy);
      ctx.lineTo(cx + R*Math.cos(angle), cy + R*Math.sin(angle));
      ctx.strokeStyle='#e5e5ea'; ctx.lineWidth=1; ctx.stroke();
    }

    // Draw data polygon
    ctx.beginPath();
    for (let i=0; i<N; i++) {
      const angle = (i/N)*Math.PI*2 - Math.PI/2;
      const v = vals[i];
      const x = cx + R*v*Math.cos(angle), y = cy + R*v*Math.sin(angle);
      if(i===0) ctx.moveTo(x,y); else ctx.lineTo(x,y);
    }
    ctx.closePath();
    ctx.fillStyle='rgba(0,113,227,0.18)'; ctx.fill();
    ctx.strokeStyle='#0071e3'; ctx.lineWidth=2.5; ctx.stroke();

    // Draw data points
    for (let i=0; i<N; i++) {
      const angle = (i/N)*Math.PI*2 - Math.PI/2;
      const v = vals[i];
      const x = cx + R*v*Math.cos(angle), y = cy + R*v*Math.sin(angle);
      ctx.beginPath(); ctx.arc(x,y,4,0,Math.PI*2);
      ctx.fillStyle = v>=0.7?'#30b158':v>=0.4?'#ff9500':'#ff3b30';
      ctx.fill(); ctx.strokeStyle='#fff'; ctx.lineWidth=2; ctx.stroke();
    }

    // Draw labels (use short names to avoid overflow)
    for (let i=0; i<N; i++) {
      const angle = (i/N)*Math.PI*2 - Math.PI/2;
      const labelR = R + 24;
      const x = cx + labelR*Math.cos(angle), y = cy + labelR*Math.sin(angle);
      const pct = Math.round(vals[i]*100);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.font = 'bold 10px -apple-system,sans-serif';
      ctx.fillStyle = '#1d1d1f';
      ctx.fillText(dimShorts[i], x, y-6);
      ctx.font = '9px -apple-system,sans-serif';
      ctx.fillStyle = pct>=70?'#30b158':pct>=40?'#ff9500':'#ff3b30';
      ctx.fillText(pct+'%', x, y+7);
    }

    // Legend
    const legend = document.getElementById('radarLegend');
    if(legend) {
      legend.innerHTML = dimKeys.map((key,i) => {
        const pct = Math.round(vals[i]*100);
        const c = pct>=70?'#30b158':pct>=40?'#ff9500':'#ff3b30';
        return '<div class="radar-legend-item"><div class="radar-legend-dot" style="background:'+c+'"></div><span style="color:var(--text2)">'+dimIcons[i]+' '+AI_DIMS[key].name+' ('+pct+'%)</span></div>';
      }).join('');
    }
  }
  setTimeout(drawRadar, 80);
}

// ---- LEARNING MAP ----
// S2：课程真实学习阶段（按能力依赖分层，而非平均切三段）
//   0 = 导论层（M0，建立 AI 边界与合规底线，所有学习的前置）
//   1 = 单维能力层（M1-M6，按维度突破）
//   2 = 跨维综合层（M7，整合多维度完成真实全案）
function courseStage(c) {
  const dks = courseDimKeys(c) || [];
  if (/_m0$/.test(c.id)) return 0;
  if (dks.length >= 5) return 2;
  return 1;
}
function isIntroCourse(c) { return /_m0$/.test(c.id); }
// 已达标判定：覆盖维度全部达到行业目标（无目标画像则最弱维≥70%）。
// 未测评（无分数）一律判"未达标"，避免把整张地图清空。
function courseAllMet(c) {
  const tp = getTargetProfile(S.industry, S.role);
  const result = S._quizResult;
  const scores = (result && result.dimScores) || S.quizScores || null;
  if (!scores) return false;
  const dks = courseDimKeys(c) || [];
  if (tp) {
    if (!dks.length) return false; // 无覆盖维度无法判定，保守不放行
    return dks.every(function (dk) {
      const t = tp[dk] && tp[dk].target;
      if (t == null) return true;
      const v = dimValOf(dk);
      if (v == null) return true; // v259：本岗不测的维度不拦「已达标」
      return v >= t;
    });
  }
  return getCourseDimPct(c) >= 70;
}

// 单个课程节点（导论/能力/综合三阶段通用渲染）
function mapNodeHtml(c, opts) {
  opts = opts || {};
  const role = ROLES[S.role] || { icon: '🎓', name: '未选岗位', skills: [] };
  const isDone = courseIsDone(c);
  const pct = coursePct(c);
  const pr = S.courseProgress[c.id] || {};
  const prereqUnmet = c.requires && c.requires.length && c.requires.some(function (rid) { return !S.courseProgress[rid]?.done; });
  const isCurrent = !!opts.isCurrent;
  const selfRel = isSelfRelated(c);
  const cDims = courseDimKeys(c);
  var skillName, skillPct;
  if (cDims && cDims.length) {
    skillName = courseDimLabel(c);
    skillPct = getCourseDimPct(c);
  } else {
    const skillIdx = getPrimarySkillIdx(c);
    skillName = role.skills[skillIdx] || '';
    skillPct = S.quizScores ? Math.round((S.quizScores[skillIdx] || 0) / 4 * 100) : 0;
  }
  const urgency = !hasQuiz() ? '未测' : (skillPct < 40 ? '🔴 急需' : skillPct < 70 ? '🟡 建议' : '🟢 进阶');
  const tpMap = getTargetProfile(S.industry, S.role);
  let targetGap = false;
  if (tpMap && cDims && cDims.length) {
    const _dm = (S._quizResult && S._quizResult.dimScores) || (S.quizScores || {});
    targetGap = cDims.some(function (dk) { return tpMap[dk] && ((_dm[dk] != null ? _dm[dk] : 0) < tpMap[dk].target); });
  }
  var nodeCls = 'map-node';
  if (selfRel) nodeCls += ' self-related';
  var iconContent = c.type === 'video' ? '🎬' : '📖';
  var badgeText = '', badgeCls = '';
  if (isDone) { nodeCls += ' done'; iconContent = '✓'; badgeText = '已完成'; badgeCls = 'done-badge'; }
  else if (pct > 0) { nodeCls += ' current'; badgeText = '进行中 ' + pct + '%'; badgeCls = 'current-badge'; }  // v247：学过就有进度，不再一律「待学习」
  else if (isCurrent) { nodeCls += ' current'; badgeText = '进行中'; badgeCls = 'current-badge'; }
  else if (prereqUnmet) { nodeCls += ' suggested'; badgeText = '建议先学前置'; badgeCls = 'suggested-badge'; }
  else { badgeText = '待学习'; badgeCls = 'pending-badge'; }
  const clickHandler = 'data-action="openCourse" data-idx="' + c.origIdx + '" style="cursor:pointer"';
  return '<div class="' + nodeCls + '" ' + clickHandler + '>' +
    '<div class="map-node-icon">' + iconContent + '</div>' +
    '<div class="map-node-body">' +
      '<div class="map-node-title">' + c.title + '</div>' +
      '<div class="map-node-meta">' + c.dur + ' · ' + (c.type === 'video' ? '视频课程' : '图文课程') + (pr.unitCount ? (' · ' + (pr.doneCount || 0) + '/' + pr.unitCount + ' 单元') : '') + lastSeenText(c) + '</div>' +
      '<span class="map-skill-tag">' + skillName + ' ' + urgency + '</span>' +
      '<div style="display:flex;gap:6px;margin-top:4px;flex-wrap:wrap;">' + courseTierBadge(c) + (targetGap ? '<span class="map-node-badge gap-badge">🎯未达行业目标</span>' : '') + (selfRel ? '<span class="map-node-badge self-badge">🪞自评相关</span>' : '') + '</div>' +
    '</div>' +
    '<span class="map-node-badge ' + badgeCls + '">' + badgeText + '</span>' +
  '</div>';
}

function renderLearningMap() {
  const role = ROLES[S.role] || { icon: '🎓', name: '未选岗位' };   // v247：同仪表盘，空岗位不崩
  const courses = getRoleCourses();

  // S2：富化每门课 —— 优先级 / 真实阶段 / 是否达标 / 是否导论
  const enriched = courses.map((c, idx) => ({
    ...c, origIdx: idx,
    priority: getCoursePriority(c),
    stage: courseStage(c),
    allMet: courseAllMet(c),
    intro: isIntroCourse(c)
  }));

  // 全量路径：所有课程，按 导论→单维能力→跨维综合 真实顺序（不再平均切三段）
  const fullPath = enriched.slice().sort((a, b) => a.stage - b.stage || a.origIdx - b.origIdx);

  // 我的路径：剔除「已达标」维度课程（M0 永远保留并置顶，作为导论前置）
  const myPath = enriched.filter(c => c.intro || !c.allMet).sort((a, b) => {
    if (a.intro !== b.intro) return a.intro ? -1 : 1;   // M0 置顶（导论前置）
    if (a.stage !== b.stage) return a.stage - b.stage;
    return b.priority - a.priority;
  });
  const metList = enriched.filter(c => !c.intro && c.allMet);

  let currentIdx = -1;
  // v247：先在「学过但没通关」的模块里找当前节点（pct 0-99），再退回第一个未完成
  for (let i = 0; i < myPath.length; i++) {
    const p = coursePct(myPath[i]);
    if (p > 0 && p < 100 && prereqsMet(myPath[i])) { currentIdx = i; break; }
  }
  if (currentIdx === -1) {
    for (let i = 0; i < myPath.length; i++) {
      if (!courseIsDone(myPath[i]) && prereqsMet(myPath[i])) { currentIdx = i; break; }
    }
  }
  if (currentIdx === -1) currentIdx = myPath.findIndex(c => !courseIsDone(c));

  const total = courses.length;
  const doneAll = courses.filter(c => courseIsDone(c)).length;
  const progressAll = avgPct(courses);                 // v247：按模块内单元完成度折算
  const myDone = myPath.filter(c => courseIsDone(c)).length;
  const myProgress = myPath.length ? avgPct(myPath) : 100;

  let html = headerHtml('个人学习地图', role.icon + ' ' + role.name, true);

  // 顶部进度卡（我的路径口径）
  html += `<div class="card slide-up">
    <div class="map-header">
      <h2>📍 你的AI能力成长路线图</h2>
      <p style="font-size:13px;color:var(--text2);">我的路径 ${myPath.length} 门（已达标免修 ${metList.length} 门）· 已完成 ${myDone} 门 · 进度 ${myProgress}%</p>
    </div>
    <div class="progress-bar"><div class="progress-fill ${myProgress>=80?'high':myProgress>=40?'mid':'low'}" style="width:${myProgress}%"></div></div>
    <div style="display:flex;gap:12px;margin-top:12px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text2);"><div style="width:10px;height:10px;border-radius:50%;background:var(--green);"></div>已完成</div>
      <div style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text2);"><div style="width:10px;height:10px;border-radius:50%;background:var(--blue);"></div>进行中</div>
      <div style="display:flex;align-items:center;gap:5px;font-size:12px;color:var(--text2);"><div style="width:10px;height:10px;border-radius:50%;background:var(--border);"></div>待开始</div>
    </div>
  </div>`;

  // v280 个性化学习 v0：今日 30 分钟 + 动态路径
  html += AXP.renderMapCard();

  // v55: 能力自评画像卡（结合学习地图）
  const selfMapCard = renderSelfMapCard();
  if (selfMapCard) html += selfMapCard;

  // S2：真实学习阶段元信息（导论层 / 单维能力层 / 跨维综合层）
  const stageMeta = [
    { s: 0, icon: '🌱', t: '导论与底线' },
    { s: 1, icon: '⚡', t: '单维能力深化' },
    { s: 2, icon: '🚀', t: '跨维综合实战' }
  ];

  // ---- 全量路径 card ----
  html += `<div class="card mt-3 slide-up"><div class="map-stage-title">🗺️ 全量学习路径（${total} 门 · 完整能力地图）</div>`;
  stageMeta.forEach((sm) => {
    const grp = fullPath.filter(c => c.stage === sm.s);
    if (!grp.length) return;
    html += `<div style="margin:10px 0 4px;font-size:13px;font-weight:600;color:var(--text2);">${sm.icon} ${sm.t}</div>`;
    grp.forEach((c, i) => {
      html += mapNodeHtml(c, { isCurrent: false });
      if (i < grp.length - 1) html += `<div class="map-connector"></div>`;
    });
  });
  html += `</div>`;

  // ---- 我的路径 card ----
  if (!hasQuiz()) {
    html += `<div class="card mt-3 slide-up"><div class="map-stage-title">🎯 我的专属路径</div>
      <p style="font-size:13px;color:var(--text2);line-height:1.8;">你还没做能力测评，暂按上方「全量学习路径」学习；做完测评后，这里会按你的短板筛出专属路径并标出必修/选修。</p>
      <button class="btn btn-primary btn-sm" style="margin-top:8px;" data-action="startQuiz">去测一测 →</button></div>`;
  } else {
  html += `<div class="card mt-3 slide-up"><div class="map-stage-title">🎯 我的专属路径（按测评结果筛选）</div>`;
  if (!myPath.length) {
    html += `<p style="font-size:13px;color:var(--text2);">🎉 你已达标全部维度，去参加成果测验吧！</p>`;
  } else {
    let lastStage = -1;
    myPath.forEach((c, i) => {
      if (c.stage !== lastStage) {
        if (i > 0) html += `<div style="text-align:center;margin:8px 0;color:var(--text3);">↓</div>`;
        const sm = stageMeta.find(x => x.s === c.stage);
        html += `<div style="margin:8px 0 4px;font-size:12px;font-weight:600;color:var(--text3);">${sm ? sm.icon + ' ' + sm.t : ''}</div>`;
        lastStage = c.stage;
      }
      html += mapNodeHtml(c, { isCurrent: i === currentIdx });
      if (i < myPath.length - 1) html += `<div class="map-connector"></div>`;
    });
  }
  html += `</div>`;
  }

  // ---- 已达标·免修 card ----
  html += `<div class="card mt-3 slide-up" style="border-style:dashed;">
    <div class="map-stage-title">✅ 已达标·免修（可复核）</div>
    <p style="font-size:12px;color:var(--text2);margin-bottom:8px;">以下维度你已达成行业目标，对应课程可免修；如需复习仍可点击学习。</p>`;
  if (!metList.length) {
    html += `<p style="font-size:13px;color:var(--text2);">暂无已达标课程——继续加油！</p>`;
  } else {
    metList.forEach((c) => {
      html += `<div class="map-node done" data-action="openCourse" data-idx="${c.origIdx}" style="cursor:pointer;opacity:.85;">
        <div class="map-node-icon" style="background:var(--green);color:#fff;">✓</div>
        <div class="map-node-body">
          <div class="map-node-title">${courseTitle(c)}</div>
          <div class="map-node-meta">${c.dur} · 已达标免修</div>
        </div>
        <span class="map-node-badge done-badge">免修</span>
      </div>`;
    });
  }
  html += `</div>`;

  // 最终成果节点
  const allMyDone = myPath.length > 0 && myPath.every(c => S.courseProgress[c.id]?.done);
  html += `<div class="map-connector${allMyDone?' done-conn':''}"></div>
    <div class="map-node${allMyDone?' done':''}" ${allMyDone?'data-action="startFinalQuiz" style="cursor:pointer"':''} style="border-style:dashed;background:${allMyDone?'var(--green-bg)':'var(--bg)'};">
      <div class="map-node-icon" style="background:${allMyDone?'var(--green)':'var(--border)'};color:${allMyDone?'#fff':'var(--text3)'};">🏆</div>
      <div class="map-node-body">
        <div class="map-node-title">AI能力成果测验</div>
        <div class="map-node-meta">完成我的路径后解锁 · 综合能力考核</div>
      </div>
      <span class="map-node-badge ${allMyDone?'done-badge':'locked-badge'}">${allMyDone?'可参加':'待解锁'}</span>
    </div>
  </div>`;

  html += `<div style="display:flex;gap:8px;margin-top:12px;">
    <button class="btn btn-outline" style="flex:1;" data-action="goSchedule">📅 查看学习计划</button>
    <button class="btn btn-primary" style="flex:1;" data-action="goDashboard">进入课程列表 →</button>
  </div>`;

  return html;
}

// ---- SCHEDULE ----
/* ==== v157 NEWBIE_14D BEGIN ==== */
// 新人 14 天计划：把 8 模块 × 8 单元铺到 14 天。每天给出模块序号与主题；
// 单元级明细从 COURSE 数据（课程页同源）不可得，这里按模块粒度组织，点进去即课程页对应模块。
// 弱维 dims 命中的模块标「建议必修」并前置；「建议选修」只是建议，全套始终可点开。
var NEWBIE_14D = [
  {d:1,  mods:[0],       part:'M0U1–U4', title:'建立预期：AI 能做什么', note:'先把「能交 / 打草稿 / 不能交」分清'},
  {d:2,  mods:[0],       part:'M0U5–U8', title:'分工与工具箱', note:'四象限分工、配齐工具、写下第一份使用清单'},
  {d:3,  mods:[1],       part:'M1U1–U4', title:'写好第一句提示词', note:'四要素模板，从抱怨变成能复用的提示词'},
  {d:4,  mods:[1],       part:'M1U5–U8', title:'让提示词稳定复用', note:'三类约束 + 变成团队资产'},
  {d:5,  mods:[2],       part:'M2U1–U4', title:'收集信息不踩线', note:'信息分级、带来源的简报'},
  {d:6,  mods:[2],       part:'M2U5–U8', title:'信息能用才写', note:'三条判断标准 + 经得起翻的底稿'},
  {d:7,  mods:[3],       part:'M3U1–U4', title:'文档与 PPT：先搭骨架', note:'四段骨架、可编辑大纲、汇报版 PPT'},
  {d:8,  mods:[3],       part:'M3U5–U8', title:'改写与模板库', note:'一份内容三版改写，建成个人模板库'},
  {d:9,  mods:[4],       part:'M4U1–U4', title:'数据处理先洗干净', note:'四查、清洗方案、可复现的体检报告'},
  {d:10, mods:[4],       part:'M4U5–U8', title:'从数字到建议', note:'洞察三问 + 一条能被执行的建议'},
  {d:11, mods:[5],       part:'M5U1–U4', title:'纪要是行动清单', note:'四块纪要、到人到时、发出去有人认'},
  {d:12, mods:[5],       part:'M5U5–U8', title:'把待办跟到底', note:'任务四态、周跟进节奏、三段式汇报'},
  {d:13, mods:[6],       part:'M6U1–U8', title:'做图与做视频', note:'四要素配图 + 先脚本后画面的 30 秒视频'},
  {d:14, mods:[7],       part:'M7U1–U8', title:'红线与结业实战', note:'数据分级、脱敏、个人手册与结业答辩'}
];

// 新人课程页每个模块的进度来自课程页 prog（同源 localStorage: aidax_newbie_grad_v1 等）；
// 主站这里读不到课程页内部 prog，改用 S.courseProgress 里的模块课程 done + 测评弱维做建议。
function newbiePlanWeakMods() {
  var weak = (typeof weakDimList === 'function') ? weakDimList() : [];
  var courses = (typeof COURSES !== 'undefined' && COURSES.newbie_graduate) || [];
  var must = {};
  courses.forEach(function(c, i) {
    if (i === courses.length - 1) return; // v259：综合模块覆盖全维，永远命中，不当作短板命中
    var dims = c.dims || [];
    if (dims.some(function(d){ return weak.indexOf(d) >= 0; })) must[i] = true;
  });
  return must;
}

function renderNewbiePlanDay(day, must, doneMods) {
  var mods = day.mods.map(function(mi) {
    var courses = (typeof COURSES !== 'undefined' && COURSES.newbie_graduate) || [];
    var c = courses[mi] || {};
    var d = doneMods[mi] ? '<span class="tag tag-green" style="font-size:10px;">✓ 已学</span>'
                         : (must[mi] ? '<span class="tag tag-red" style="font-size:10px;">建议必修</span>'
                                     : '<span class="tag" style="font-size:10px;">建议选修</span>');
    return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 0;border-top:1px dashed var(--border);">'
      + '<span style="font-size:13px;font-weight:600;">' + escHtml(c.title || ('M' + mi)) + '</span>' + d + '</div>';
  }).join('');
  return '<div class="card" style="margin-bottom:10px;">'
    + '<div style="display:flex;align-items:center;gap:10px;">'
      + '<div style="flex:0 0 40px;height:40px;border-radius:10px;background:var(--blue-bg);color:var(--blue);font-weight:800;display:flex;align-items:center;justify-content:center;">D' + day.d + '</div>'
      + '<div style="flex:1;min-width:0;"><div style="font-size:14px;font-weight:700;">' + escHtml(day.title) + '</div>'
      + '<div style="font-size:11px;color:var(--text2);">' + escHtml(day.part) + ' · ' + escHtml(day.note) + '</div></div>'
    + '</div>' + mods + '</div>';
}

/* ==== v259 NEWBIE_30D：新人 30 天（4 周）计划 ==== */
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
function renderNewbie14Day() {
  var must = newbiePlanWeakMods();
  var doneMods = {};
  var courses = (typeof COURSES !== 'undefined' && COURSES.newbie_graduate) || [];
  courses.forEach(function(c, i) { doneMods[i] = !!(S.courseProgress && S.courseProgress[c.id] && S.courseProgress[c.id].done); });
  var mustN = Object.keys(must).length;
  var doneN = Object.keys(doneMods).filter(function(k){ return doneMods[k]; }).length;

  var html = headerHtml('14 天学习计划', '🎓 职场新人通道', true);
  html += '<div class="card slide-up">'
    + '<div class="schedule-header"><p style="font-weight:700;font-size:15px;">📅 从零到能用 · 14 天</p>'
    + '<span class="tag tag-green">全套 64 单元始终开放</span></div>'
    + '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:12px;">'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--blue);">14</div><div class="stat-label">学习天数</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:#dc2626;">' + mustN + '</div><div class="stat-label">建议必修模块</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--green);">' + doneN + '/8</div><div class="stat-label">已完成模块</div></div>'
    + '</div>'
    + '<div class="schedule-tip">💡 <strong>关于必修 / 选修：</strong>「建议必修」是按你测评短板排的顺序，'
    + '不是限制——<b>64 单元全套都可以学，也建议全部学完</b>。卡片顺序按你的弱维调整过，先补短板再补齐其余。</div>'
    + '</div>';

  // 按弱维重排：命中必修的模块所在日提前；同一天多模块保持原顺序。
  var days = NEWBIE_14D.slice();
  days.sort(function(a, b) {
    var am = a.mods.some(function(mi){ return must[mi]; }) ? 1 : 0;
    var bm = b.mods.some(function(mi){ return must[mi]; }) ? 1 : 0;
    if (am !== bm) return bm - am;
    return a.d - b.d;
  });
  html += '<div class="mt-3">' + days.map(function(day){ return renderNewbiePlanDay(day, must, doneMods); }).join('') + '</div>';
  html += '<div style="display:flex;gap:10px;margin-top:16px;">'
    + '<button class="btn btn-primary" style="flex:1;" data-action="newbiePeek">进入课程 · 从第一节开始</button>'
    + '<button class="btn btn-outline" style="flex:1;" data-action="goBack">← 返回</button></div>';
  return html;
}
/* ==== v157 NEWBIE_14D END ==== */
function renderSchedule() {
  // v259：新人通道改走 30 天（4 周）计划视图（短板命中的周提前，全套始终开放）
  if (S.industry === 'newbie' && S.role === 'graduate') return renderNewbie30Day();
  const role = ROLES[S.role];
  const courses = getRoleCourses();
  const scores = S.quizScores;

  // S2：已达标维度课程在个人计划里跳过（仅覆盖已达标维度的课程不进计划），
  // 导论(M0)始终保留且排在最前；总时长随之下降。
  const ordered = courses.map((c, idx) => {
    const priority = getCoursePriority(c);
    const isDone = S.courseProgress[c.id]?.done;
    const intro = isIntroCourse(c);
    const allMet = courseAllMet(c);
    return {...c, origIdx: idx, priority, isDone, intro, allMet};
  }).sort((a, b) => {
    if (a.intro !== b.intro) return a.intro ? -1 : 1; // 导论优先
    return b.priority - a.priority;
  }).filter(c => !c.isDone && (c.intro || !c.allMet));

  const total = courses.length;
  const done = courses.filter(c => S.courseProgress[c.id]?.done).length;

  let html = headerHtml('学习时间计划', role.icon + ' ' + role.name, true);

  // Summary card
  // 修复：64 单元课的 dur 是「8 单元」而非分钟数，parseInt("8 单元")=8 会把 8.5h 的课算成 2h。
  // 统一按「每单元 8min 视频 + 4min 练习/陪练」折算真实投入。
  const totalMinutes = ordered.reduce((sum, c) => sum + courseMinutes(c), 0);
  // v253：标签周数与下方列出的周数对齐（每周 2 门，最多列 8 周）
  const weeks = Math.min(8, Math.ceil(ordered.length / 2));

  html += `<div class="card slide-up">
    <div class="schedule-header">
      <p style="font-weight:700;font-size:15px;">📅 个性化学习时间计划</p>
      <span class="tag tag-blue">${weeks}周完成</span>
    </div>
    <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:16px;">
      <div class="stat-card"><div class="stat-value" style="color:var(--blue);">${ordered.length}</div><div class="stat-label">待完成课程</div></div>
      <div class="stat-card"><div class="stat-value">${Math.round(totalMinutes/60)}h</div><div class="stat-label">预计总时长</div></div>
      <div class="stat-card"><div class="stat-value" style="color:var(--green);">${done}</div><div class="stat-label">已完成</div></div>
    </div>
    <div class="schedule-tip">💡 <strong>建议节奏：</strong>每周安排2-3次学习，每次60-90分钟。优先完成标记为"急需提升"的课程，利用碎片时间完成图文课程，保持学习连续性效果最佳。</div>
  </div>`;

  if (ordered.length === 0) {
    html += `<div class="card mt-3 slide-up text-center">
      <p style="font-size:16px;font-weight:700;margin-bottom:8px;">🎉 所有课程已完成！</p>
      <p style="color:var(--text2);font-size:13px;margin-bottom:16px;">你已完成全部学习计划，快去参加成果测验吧</p>
      <button class="btn btn-primary" data-action="startFinalQuiz">开始成果测验</button>
    </div>`;
    return html;
  }

  // Generate weekly plan
  const weekDays = ['周一','周三','周五'];
  html += `<div class="card mt-3 slide-up"><p style="font-weight:600;font-size:14px;margin-bottom:16px;">分周学习安排</p>`;

  let courseQueue = [...ordered];
  let weekNum = 1;

  while (courseQueue.length > 0 && weekNum <= 8) {
    const weekCourses = courseQueue.splice(0, 2);
    const isCurrentWeek = weekNum === 1 && done === 0 || (weekNum === Math.ceil(done/2)+1);

    html += `<div class="schedule-week">
      <div class="schedule-week-title">第${weekNum}周${isCurrentWeek?' (当前)':''}</div>`;

    weekCourses.forEach((c, ci) => {
      const compScore = getCourseCompositeScore(c);
      const _cd = courseDimKeys(c);
      const skillPct = (_cd && _cd.length) ? getCourseDimPct(c)
        : (compScore > 0 ? Math.round(compScore/4*100) : (scores ? Math.round((scores[getPrimarySkillIdx(c)]||0)/4*100) : 50));
      const priorityCls = skillPct < 40 ? 'priority-high' : skillPct < 70 ? 'priority-mid' : 'priority-low';
      const day = weekDays[ci] || weekDays[0];
      const dur = courseMinutes(c);
      const tagCls = c.type==='video' ? 'tag-blue' : 'tag-purple';

      const prereqUnmet = c.requires && c.requires.length && c.requires.some(rid => !S.courseProgress[rid]?.done);
      html += `<div class="schedule-item ${priorityCls}" data-action="openCourse" data-idx="${c.origIdx}" style="cursor:pointer;">
        <div class="schedule-day">${day}</div>
        <div class="schedule-course">
          <div class="schedule-course-name">${courseTitle(c)}</div>
          <div class="schedule-course-dur">${c.dur} · 约 ${dur} 分钟（含演示/练习/陪练） · <span class="tag ${tagCls}" style="font-size:10px;padding:1px 6px;">${c.type==='video'?'视频':'图文'}</span>${prereqUnmet?' · <span style="color:var(--amber);font-size:11px;">建议先学前置</span>':''}</div>
        </div>
      </div>`;
    });

    // Add review/practice day if week has 2 courses
    if (weekCourses.length === 2) {
      html += `<div class="schedule-item" style="border-left-color:#9b59b6;opacity:.7;">
        <div class="schedule-day">周日</div>
        <div class="schedule-course">
          <div class="schedule-course-name">📝 复习巩固 + AI工具实操练习</div>
          <div class="schedule-course-dur">约20分钟 · 自主实践</div>
        </div>
      </div>`;
    }

    html += `</div>`;
    weekNum++;
  }

  // Tips section
  html += `<div style="background:var(--bg);border-radius:var(--radius-sm);padding:14px;margin-top:4px;">
    <p style="font-weight:600;font-size:13px;margin-bottom:8px;">🌟 高效学习建议</p>
    <div style="font-size:12px;color:var(--text2);line-height:2;">
      ① <strong>学前预热</strong>：提前5分钟回顾上节课内容，提升新知识吸收率<br>
      ② <strong>即学即用</strong>：每次学完立即在实际工作中尝试应用，不留作业到明天<br>
      ③ <strong>工具配套</strong>：先在 WorkBuddy（或同类 DeepSeek 助手）里建好会话，学习时同步实操<br>
      ④ <strong>记录卡点</strong>：遇到疑惑的地方记录下来，用AI工具本身去求解答案<br>
      ⑤ <strong>分享输出</strong>：每周跟同事分享1个AI使用心得，教别人是最好的学习
    </div>
  </div>`;

  html += `</div>`;
  html += `<div style="display:flex;gap:8px;margin-top:12px;">
    <button class="btn btn-outline" style="flex:1;" data-action="goLearningMap">📍 返回学习地图</button>
    <button class="btn btn-primary" style="flex:1;" data-action="goDashboard">进入课程列表 →</button>
  </div>`;

  return html;
}

// ---- DASHBOARD ----
/* v247：模块完成度统一口径 —— 深版课 syncMapProgress() 回写的 pct/doneCount/avgScore 优先，
   内嵌轻量课（没有 pct）退回 done?100:0。看板 / 学习地图 / 计划都走这三个函数，
   避免「在深版课里学完 3 个单元，回主站仍显示 0% / 待学习」。 */
function coursePct(c){
  var p = S.courseProgress[c.id];
  if (!p) return 0;
  if (typeof p.pct === 'number' && isFinite(p.pct)) return Math.max(0, Math.min(100, Math.round(p.pct)));
  return p.done ? 100 : 0;
}
function courseIsDone(c){ var p = S.courseProgress[c.id]; return !!(p && p.done); }
function avgPct(list){
  if (!list || !list.length) return 0;
  return Math.round(list.reduce(function(a, c){ return a + coursePct(c); }, 0) / list.length);
}
/* 单元级汇总：只统计有 unitCount 的课（深版课），给看板「已学 X / Y 单元 · 均分 Z」。 */
function unitStats(list){
  var done = 0, total = 0, scoreSum = 0, scoreN = 0, started = 0;
  (list || []).forEach(function(c){
    var p = S.courseProgress[c.id];
    if (!p || !p.unitCount) return;
    done += (p.doneCount || 0); total += p.unitCount;
    started += (p.startedCount || 0);   // v248：未结算但已看屏的单元数
    if (typeof p.avgScore === 'number') { scoreSum += p.avgScore; scoreN++; }
  });
  return { done: done, total: total, avg: scoreN ? Math.round(scoreSum / scoreN) : null, started: started };
}
/* v248：屏级进度 —— 深版课每切一屏就把 units[uid] = {pos, slides, seen, at} 回写，
   这里找「没结算但已开始看」的单元里最近打开的，展示成「M0U2 看到第 4/9 屏」。 */
function lastSeenUnit(c){
  var p = S.courseProgress[c.id];
  if (!p || !p.units) return null;
  var best = null;
  Object.keys(p.units).forEach(function(uid){
    var u = p.units[uid];
    if (!u || u.done || !(u.seen || (typeof u.pos === 'number' && u.pos >= 0))) return;
    if (typeof u.pos !== 'number' || u.pos < 0 || !u.slides) return;
    if (!best || (u.at || 0) > (best.at || 0)) best = { uid: uid, pos: u.pos, slides: u.slides, at: u.at || 0 };
  });
  return best;
}
function lastSeenText(c){
  var s = lastSeenUnit(c);
  return s ? (' · 上次看到 ' + s.uid + ' ' + (s.pos + 1) + '/' + s.slides + ' 屏') : '';
}

function renderDashboard() {
  // v247：S.role 可能为空（刷新后未选岗位 / 企业账号直接进学习 / 旧链接），
  // 原来 ROLES[S.role] 为 undefined，读 .icon 直接抛错白屏。这里兜底并引导回选课。
  const role = ROLES[S.role] || { icon: '🎓', name: '未选岗位' };
  const courses = getRoleCourses();
  const total = courses.length;
  const done = courses.filter(c => courseIsDone(c)).length;
  const progress = avgPct(courses);
  const us = unitStats(courses);

  let html = headerHtml('学习仪表盘', role.icon + ' ' + role.name + ' · ' + (S.currentEmployee?.name || '新学员'), true);
  if (!S.role) {
    html += `<div class="alert alert-info" style="margin-bottom:12px;">还没有选岗位，先去「直接上课」或「测一测」把场景定下来，学习进度才会归到你这条线上。
      <button class="btn btn-sm btn-primary" style="margin-left:8px;" data-action="entryReset">去选课程 →</button></div>`;
  }
  html += `<div class="card slide-up">
    <div class="stat-grid">
      <div class="stat-card"><div class="stat-value" style="color:var(--blue);">${total}</div><div class="stat-label">课程总数</div></div>
      <div class="stat-card"><div class="stat-value" style="color:var(--green);">${done}</div><div class="stat-label">已完成</div></div>
      <div class="stat-card"><div class="stat-value">${progress}%</div><div class="stat-label">学习进度</div></div>
      <div class="stat-card"><div class="stat-value" style="color:${progress>=80?'var(--green)':'var(--amber)'};">${done>=total/2?'阶段二':'阶段一'}</div><div class="stat-label">当前阶段</div></div>
    </div>
    <div class="progress-bar mt-2"><div class="progress-fill ${progress>=80?'high':progress>=40?'mid':'low'}" style="width:${progress}%"></div></div>
    ${us.total ? `<div style="font-size:12px;color:var(--text2);margin-top:8px;">📚 已学 <b style="color:var(--blue);">${us.done}</b> / ${us.total} 单元${us.started?` · 进行中 <b style="color:var(--amber);">${us.started}</b> 个`:''}${us.avg!==null?` · 单元均分 <b>${us.avg}</b>`:''}（进度按模块内单元 + 屏级折算，深版课看到哪一屏都算）</div>` : ''}
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
      <button class="btn btn-outline" style="flex:1;font-size:12px;min-width:104px;" data-action="goLearningMap">📍 学习地图</button>
      <button class="btn btn-outline" style="flex:1;font-size:12px;min-width:104px;" data-action="goSchedule">📅 学习计划</button>
      <button class="btn btn-outline" style="flex:1;font-size:12px;min-width:104px;" data-action="goCases">🏆 案例库</button>
      <button class="btn btn-outline" style="flex:1;font-size:12px;min-width:104px;" data-action="goAccount">👤 账号资料</button>
    </div>
  </div>`;

  const _hasQ = hasQuiz();
  const mustCount0 = courses.filter(c=>getCourseTier(c)==='must').length;
  const _tierHead = _hasQ
    ? '短板必修优先 · 共 <span style="color:#dc2626;font-weight:700;">' + mustCount0 + ' 门必修</span> / ' + (total-mustCount0) + ' 门选修'
    : '未测评 · <b style="color:var(--blue);">全部 ' + total + ' 门开放</b>';
  const _tierTip = _hasQ
    ? '📌 必修 = 覆盖你的能力短板，需优先补齐；选修 = 进阶课程，同样可以随时点开学习'
    : '你还没做过能力测评，暂不区分必修 / 选修，' + total + ' 门课全部开放可直接学；做完测评会按你的短板标注必修并排好顺序。<button class="btn btn-sm btn-primary" style="margin-left:6px;" data-action="startQuiz">去测一测</button>';
  html += `<div class="card mt-3 slide-up"><p style="font-weight:600;font-size:14px;margin-bottom:4px;">课程列表 <span style="font-weight:400;font-size:12px;color:var(--text2);">（${_tierHead}）</span></p>
  <p style="font-size:12px;color:var(--text2);margin-bottom:14px;">${_tierTip}</p>`;
  const ordered = courses.map((c, idx) => {
    const priority = getCoursePriority(c);
    const tier = getCourseTier(c);
    return {...c, origIdx: idx, priority, tier};
  }).sort((a,b) => (b.tier==='must') - (a.tier==='must') || b.priority - a.priority);

  // P2.3: Calculate adaptive learning stats
  let totalQuizAttempted = 0, totalQuizCorrect = 0;
  courses.forEach(c => {
    const stats = getTotalQuizStats(c.id);
    totalQuizAttempted += stats.total;
    totalQuizCorrect += stats.correct;
  });

  ordered.forEach((c, i) => {
    const prog = S.courseProgress[c.id];
    const isDone = courseIsDone(c);
    const pct = coursePct(c);
    const prereqUnmet = c.requires && c.requires.length && c.requires.some(rid => !S.courseProgress[rid]?.done);
    const cls = isDone ? 'completed' : prereqUnmet ? 'suggested' : '';
    const tagCls = c.type==='video' ? 'tag-blue' : 'tag-purple';
    const statusLabel = isDone ? '已完成' : pct > 0 ? ('进行中 ' + pct + '%') : prereqUnmet ? '建议先学前置' : '待学习';
    const unitTxt = (prog && prog.unitCount) ? ` · ${prog.doneCount || 0}/${prog.unitCount} 单元` : '';
    const seenTxt = lastSeenText(c);   // v248：深版课回写的「上次看到 M0U2 第 4/9 屏」

    // P2.3: Quiz stats for adaptive feedback
    const quizStats = getTotalQuizStats(c.id);
    const hasQuizData = quizStats.total > 0;
    const quizWarning = hasQuizData && quizStats.rate < 70;
    const quizOk = hasQuizData && quizStats.rate >= 70;
    let quizBadge = '';
    if (quizWarning) quizBadge = `<span style="display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:10px;background:#fef2f2;color:var(--red);font-size:11px;font-weight:600;margin-left:6px;">⚠️ 需复习 (${quizStats.rate}%)</span>`;
    else if (quizOk) quizBadge = `<span style="display:inline-flex;align-items:center;gap:3px;padding:2px 8px;border-radius:10px;background:var(--green-bg);color:var(--green);font-size:11px;font-weight:600;margin-left:6px;">✓ 已掌握 (${quizStats.rate}%)</span>`;

    html += `<div class="course-card ${cls}" data-action="openCourse" data-idx="${c.origIdx}" style="cursor:pointer;">
      <div class="course-num">${i+1}</div>
      <div style="flex:1;min-width:0;"><div class="course-title">${courseTitle(c)}${quizBadge}</div><div class="course-meta">${c.dur}${unitTxt}${seenTxt}${c.requires?.length?' · 前置：'+c.requires.map(r=>courseTitle(getRoleCourses().find(rc=>rc.id===r))||r).join('+ '):''}</div></div>
      ${courseTierBadge(c)}
      <span style="font-size:12px;margin-left:8px;">${statusLabel}</span>
    </div>`;
  });
  html += `</div>`;

  // P2.3: Adaptive review recommendations
  const needReview = ordered.filter(c => {
    const stats = getTotalQuizStats(c.id);
    return stats.total > 0 && stats.rate < 70;
  });
  if (needReview.length > 0) {
    html += `<div class="card mt-3 slide-up" style="border-left:4px solid var(--red);">
      <p style="font-weight:600;font-size:14px;margin-bottom:8px;color:var(--red);">📋 需重点复习</p>
      <p style="font-size:12px;color:var(--text2);margin-bottom:12px;">以下课程的课中测验正确率偏低，建议重新学习</p>`;
    needReview.forEach(c => {
      const stats = getTotalQuizStats(c.id);
      html += `<div style="padding:8px 12px;background:var(--bg);border-radius:8px;margin-bottom:6px;display:flex;align-items:center;gap:10px;cursor:pointer;" data-action="openCourse" data-idx="${ordered.indexOf(c)}">
        <span style="font-weight:600;font-size:13px;flex:1;">${courseTitle(c)}</span>
        <span style="font-size:12px;color:var(--red);">${stats.correct}/${stats.total} 正确 (${stats.rate}%)</span>
        <span style="font-size:11px;color:var(--blue);">→ 重新学习</span>
      </div>`;
    });
    html += `</div>`;
  }

  // v247: 深版课的单元级成绩（深版课把每单元 score 回写到 units，主站原来只统计内嵌课 quizResults，
  // 导致 64 单元课上完也看不到任何成绩）
  if (us.total > 0) {
    html += `<div class="card mt-3 slide-up">
      <p style="font-weight:600;font-size:14px;margin-bottom:10px;">📈 单元学习与成绩（来自深版课逐单元记录）</p>
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-value" style="color:var(--blue);">${us.done}<span style="font-size:14px;color:var(--text3);">/${us.total}</span></div><div class="stat-label">已学单元</div></div>
        <div class="stat-card"><div class="stat-value" style="color:${us.avg!==null&&us.avg>=70?'var(--green)':'var(--amber)'};">${us.avg!==null?us.avg:'—'}</div><div class="stat-label">单元均分</div></div>
        <div class="stat-card"><div class="stat-value">${done}<span style="font-size:14px;color:var(--text3);">/${total}</span></div><div class="stat-label">整模块通关</div></div>
        <div class="stat-card"><div class="stat-value" style="color:var(--text2);">${us.total - us.done}</div><div class="stat-label">剩余单元</div></div>
      </div>
      <p style="font-size:12px;color:var(--text2);margin-top:10px;">口径：单元结算后即计入；整模块通关 = 该模块 8 个单元全部完成。成绩只用于给你排复习优先级，不做考核。</p>
    </div>`;
  }

  // P2.3: Overall quiz stats card
  if (totalQuizAttempted > 0) {
    const quizRate = Math.round(totalQuizCorrect/totalQuizAttempted*100);
    html += `<div class="card mt-3 slide-up">
      <div class="stat-grid">
        <div class="stat-card"><div class="stat-value" style="color:var(--blue);">${totalQuizAttempted}</div><div class="stat-label">课中测验总数</div></div>
        <div class="stat-card"><div class="stat-value" style="color:${quizRate>=70?'var(--green)':'var(--red)'};">${totalQuizCorrect}</div><div class="stat-label">答对数量</div></div>
        <div class="stat-card"><div class="stat-value" style="color:${quizRate>=70?'var(--green)':'var(--orange)'};">${quizRate}%</div><div class="stat-label">综合正确率</div></div>
        <div class="stat-card"><div class="stat-value" style="color:${needReview.length===0?'var(--green)':'var(--orange)'};">${needReview.length}</div><div class="stat-label">需复习课程</div></div>
      </div>
    </div>`;
  }

  if (done === total) {
    html += `<div class="card mt-3 slide-up text-center">
      <p style="font-size:18px;font-weight:700;margin-bottom:8px;">恭喜完成全部课程！</p>
      <p style="color:var(--text2);font-size:13px;margin-bottom:16px;">现在可以进行AI能力成果测验</p>
      <button class="btn btn-primary" data-action="startFinalQuiz">开始成果测验</button>
      ${S.finalScore!==null ? `<div class="alert alert-success mt-3">上次测验成绩：${S.finalScore}分</div>` : ''}
    </div>`;
  }

  return html;
}

/* ==================== v248：个人中心 · 账号资料页 ====================
   独立于学习仪表盘：账号信息（登录ID / 手机号 / 公司 / 账号类型）、邀请码与到期时间、
   历史测评记录（本地 DB 的 quiz_results 按当前账号过滤）。顶栏与仪表盘都有入口。 */
function fmtFullTs(ts){
  var t = (typeof ts === 'number') ? ts : Date.parse(ts);
  if (!isFinite(t)) return '—';
  var d = new Date(t);
  function p(n){ return n < 10 ? '0' + n : '' + n; }
  return d.getFullYear() + '-' + p(d.getMonth()+1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
/* 当前账号的邀请码/权益缓存。缓存里带 owner 时必须是本人，避免同浏览器换号后把别人的激活态读过来。 */
function myRedeemCache(){
  var own = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
  var c = null;
  try { c = JSON.parse(localStorage.getItem('aidax_redeem') || 'null'); } catch(e){}
  if (c && c.owner && own && c.owner !== own) return null;
  return c || null;
}
function myRedeemDays(c){
  if (!c || !c.expiresAt) return null;
  var t = (typeof c.expiresAt === 'number') ? c.expiresAt : Date.parse(c.expiresAt);
  if (!isFinite(t)) return null;
  return Math.ceil((t - Date.now()) / 86400000);
}
function tierNameOf(t){ try { return (window.AIDAX_ACL && window.AIDAX_ACL.TIER_META && window.AIDAX_ACL.TIER_META[t] && window.AIDAX_ACL.TIER_META[t].name) || t; } catch(e){ return t; } }
/* 当前账号的历史测评记录（DB 本地缓存 + 云端 hydrate 后的同一份） */
function myQuizHistory(){
  var own = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
  var list = [];
  try { list = DB.all('quiz_results') || []; } catch(e){}
  if (!own) return [];
  return list.filter(function(r){ return r && ((r.owner || r.ownerKey || '') === own); })
             .sort(function(a, b){ return (b.ts || 0) - (a.ts || 0); });
}
function maskPhone4(p){
  p = String(p || '');
  if (p.length < 7) return p || '—';
  return p.slice(0, 3) + '****' + p.slice(-4);
}
function maskRedeemCode(c){
  c = String(c || '');
  if (c.length <= 8) return c || '—';
  return c.slice(0, 6) + '****' + c.slice(-4);
}
function renderAccountPage(){
  var s = getSessionSafe() || {};
  var rl = ROLES[S.role] || null;
  var html = headerHtml('账号资料', '👤 我的账号、课程权益与历史测评记录', true);

  // ---- 账号信息 ----
  var typeTxt = '学员';
  if (s.role === 'admin') typeTxt = '平台管理员';
  else if (s.role === 'ent' || s.loginType === 'ent') typeTxt = '企业学习账号';
  else if (s.loginType === 'guest') typeTxt = '游客体验账号（公司 + 手机号 + 个人ID）';
  else if (s.loginType === 'user') typeTxt = '个人注册账号（账号密码登录）';
  var rows = [
    ['姓名 / 显示名', s.name || s.user || s.personId || '—'],
    ['账号 ID', s.loginId || '—'],
    ['手机号', s.phone ? maskPhone4(s.phone) : '—'],
    ['公司', s.company || '—'],
    ['账号类型', typeTxt],
    ['学习岗位', rl ? rl.name : '未选择'],
    ['当前行业', S.industry ? industryLabel(S.industry) : '未选择']
  ];
  html += `<div class="card slide-up">
    <p style="font-weight:600;font-size:14px;margin-bottom:10px;">🪪 账号信息</p>
    <div style="display:flex;flex-direction:column;gap:2px;">`;
  rows.forEach(function(r){
    html += `<div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px dashed var(--border);font-size:13px;">
      <span style="color:var(--text2);">${escHtml(r[0])}</span>
      <span style="font-weight:600;text-align:right;word-break:break-all;">${escHtml(r[1])}</span>
    </div>`;
  });
  html += `</div>
    <p style="font-size:12px;color:var(--text3);margin-top:8px;">账号信息来自当前登录会话；手机号、账号 ID 与公司用于学习记录归属，换设备登录同一账号进度一致。</p>
    <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
      <button class="btn btn-outline btn-sm" data-action="goDashboard" style="flex:1;">← 返回学习仪表盘</button>
      <button class="btn btn-outline btn-sm" data-action="reset" style="flex:1;">切换场景/岗位</button>
    </div>
  </div>`;

  // ---- 邀请码 / 权益到期 ----
  var c = myRedeemCache();
  var days = myRedeemDays(c);
  var expired = days !== null && days <= 0;
  html += `<div class="card mt-3 slide-up">
    <p style="font-weight:600;font-size:14px;margin-bottom:10px;">🎟️ 邀请码与课程权益</p>`;
  if (c && c.tier) {
    var tName = tierNameOf(c.tier);
    var statusHtml = expired
      ? '<span class="tag tag-red">已过期</span>'
      : '<span class="tag tag-green">生效中' + (days !== null ? ' · 剩余 ' + days + ' 天' : '') + '</span>';
    html += `<div style="display:flex;flex-direction:column;gap:2px;">
      <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px dashed var(--border);font-size:13px;"><span style="color:var(--text2);">当前版本</span><span style="font-weight:600;">${escHtml(tName)}</span></div>
      <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px dashed var(--border);font-size:13px;"><span style="color:var(--text2);">状态</span><span>${statusHtml}</span></div>
      <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;border-bottom:1px dashed var(--border);font-size:13px;"><span style="color:var(--text2);">到期时间</span><span style="font-weight:600;">${escHtml(fmtFullTs(c.expiresAt))}</span></div>
      <div style="display:flex;justify-content:space-between;gap:12px;padding:7px 0;font-size:13px;"><span style="color:var(--text2);">已用邀请码</span><span style="font-weight:600;">${escHtml(maskRedeemCode(c.code))}</span></div>
    </div>`;
  } else if (s.role === 'admin' || s.role === 'ent') {
    html += `<p style="font-size:13px;color:var(--text2);">当前为${s.role === 'admin' ? '平台管理员' : '企业账号'}，由后台直接开通学习权限，无需输入邀请码。</p>`;
  } else {
    html += `<p style="font-size:13px;color:var(--text2);">当前账号 <b>未激活邀请码</b>：测评免费，观看课程需要先输入邀请码（体验版 14 天 / 标准版全量课程）。</p>
      <button class="btn btn-primary btn-sm" data-action="openRedeem" style="margin-top:8px;">输入邀请码 / 查看权益</button>`;
  }
  html += `<div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
      <button class="btn btn-outline btn-sm" data-action="refreshRedeem" style="flex:1;">↻ 刷新云端权益状态</button>
      ${(c && c.tier) ? '<button class="btn btn-outline btn-sm" data-action="openRedeem" style="flex:1;">管理邀请码/权益</button>' : ''}
    </div>
    <p style="font-size:12px;color:var(--text3);margin-top:8px;">到期时间以云端校验结果为准；本页显示最近一次同步到本机的状态，点「刷新云端权益状态」可重新核对。</p>
  </div>`;

  // ---- 历史测评记录 ----
  var hist = myQuizHistory();
  html += `<div class="card mt-3 slide-up">
    <p style="font-weight:600;font-size:14px;margin-bottom:4px;">📋 历史测评记录 <span style="font-weight:400;font-size:12px;color:var(--text2);">（共 ${hist.length} 次）</span></p>
    <p style="font-size:12px;color:var(--text2);margin-bottom:10px;">8 维能力测评 / 前后测成绩只用于给你排学习优先级，不做考核。</p>`;
  if (!hist.length) {
    html += `<p style="font-size:13px;color:var(--text2);margin:4px 0 10px;">还没有测评记录。做一次 8 维能力测评，学习地图会按你的短板排序，课程列表也会标出必修 / 选修。</p>
      <button class="btn btn-primary btn-sm" data-action="startQuiz">去测一测 →</button>`;
  } else {
    hist.slice(0, 20).forEach(function(r, ri){
      var comp = (typeof r.composite === 'number') ? r.composite : null;
      var mainScore = (comp !== null && comp > 0) ? comp
        : ((typeof r.adaptive === 'number' && r.adaptive > 0) ? r.adaptive : (r.base || 0));
      var rn = (r.role && ROLES[r.role] && ROLES[r.role].name) || r.role || '';
      var ind = r.industry ? industryLabel(r.industry) : '';
      /* v253：没有期次的记录不再一律标「后测」，按第 N 次标注 */
      var phase = r.phase === 'pre' ? '前测' : (r.cycleId && r.phase === 'post' ? '后测' : '第 ' + (hist.length - ri) + ' 次');
      var sub = [];
      if (typeof r.base === 'number') sub.push('基础素养 ' + r.base);
      if (typeof r.adaptive === 'number') sub.push('岗位自适应 ' + r.adaptive);
      if (comp !== null) sub.push('综合 ' + comp);
      if (r.customUsed > 0) sub.push('含企业自建题 ' + r.customUsed + ' 道');
      var tone = mainScore >= 70 ? 'var(--green)' : mainScore >= 40 ? 'var(--amber)' : 'var(--red)';
      html += `<div style="display:flex;gap:10px;align-items:center;padding:9px 0;border-top:1px dashed var(--border);">
        <div style="flex:none;width:52px;text-align:center;font-weight:800;font-size:16px;color:${tone};">${mainScore}<span style="font-size:11px;font-weight:400;color:var(--text3);"> 分</span></div>
        <div style="flex:1;min-width:0;">
          <div style="font-size:13px;font-weight:600;">${escHtml(fmtFullTs(r.ts))}${phase ? ' · ' + phase : ''}</div>
          <div style="font-size:12px;color:var(--text2);">${escHtml([ind, rn].filter(Boolean).join(' · ') || '能力测评')}${sub.length ? ' ｜ ' + escHtml(sub.join(' · ')) : ''}</div>
        </div>
      </div>`;
    });
    if (hist.length > 20) html += `<p style="font-size:12px;color:var(--text3);margin-top:8px;">仅显示最近 20 条，共 ${hist.length} 条记录。</p>`;
  }
  html += `</div>`;

  return html;
}

// ---- COURSE DETAIL ----
function renderCourseDetail() {
  const c = getRoleCourses()[S.courseIdx];
  const role = ROLES[S.role];
  const prog = S.courseProgress[c.id];
  const content = getCourseContent(c.id);
  const adaptLevel = getAdaptationLevel(c.id);

  let html = headerHtml(c.title, role.icon + ' ' + role.name, true);
  // v53: 闯关模式入口（多邻国式学练一体，替代视频教学作为主学习方式）
  const qprog = S.questProg[c.id] || {lv:[],stars:[],xp:0,done:false};
  const qLevels = buildQuestLevels(c);
  const qDoneCnt = qprog.lv.filter(Boolean).length;
  html += `<div class="quest-banner slide-up">
    <h3>🚀 闯关模式 ${qprog.done?'· 🏁 已通关':'<span style="font-size:11px;background:rgba(255,255,255,.25);border-radius:8px;padding:2px 8px;">推荐</span>'}</h3>
    <p>5 大关卡学练一体：${qLevels.map(l=>l.icon+l.name).join(' → ')}。答对赚 XP，连击有奖励，星星评价你的表现。</p>
    <button class="duo-btn-white" data-action="openQuestMap" data-idx="${S.courseIdx}">${qDoneCnt>0 ? `继续闯关（${qDoneCnt}/${qLevels.length}）` : '开始闯关 →'}</button>
  </div>`;
  html += `<div class="card slide-up">
    <div class="flex-between mb-3"><span class="tag ${c.type==='video'?'tag-blue':'tag-purple'}">${c.type==='video'?'视频课程（配音+PPT）':'图文课程'}</span>
    ${adaptLevel.level !== 'intermediate' ? `<span class="tag" style="background:${adaptLevel.level==='beginner'?'#fef3c7':'#dbeafe'};color:${adaptLevel.level==='beginner'?'#92400e':'#1e40af'};">${adaptLevel.level==='beginner'?'🎯 初级适配':'🚀 高级适配'}</span>` : ''}
    <span style="font-size:13px;color:var(--text2);">${c.dur}</span></div>
    <p style="font-size:14px;color:var(--text2);margin-bottom:16px;">${c.desc}</p>`;

  if (c.type === 'video' && content) {
    const slides = getPPTSlides(c.id, c.title, c.desc);

    // P2.2: Chapter markers (dynamic from slides)
    const chapterNames = slides.map((s, i) => (CHAP_LABEL[s.chapter] || CHAP_LABEL[s.type] || ('章节 ' + (i + 1))));
    const chapterSlides = slides.map((s, i) => i);
    S._chapterSlides = chapterSlides;
    html += `<div class="chapter-strip" id="chapterStrip">`;
    chapterNames.forEach((name, ci) => {
      html += `<span class="chapter-dot${S.pptCurrentSlide===chapterSlides[ci]?' active':''}" onclick="S.pptCurrentSlide=${chapterSlides[ci]};stopVoice();updatePPTUI();" title="跳转到：${name}">${name}</span>`;
    });
    html += `</div>`;

    // PPT Player
    html += `<div class="ppt-container" id="pptContainer">
      <div class="ppt-frame" id="pptFrame">`;
    slides.forEach((s, i) => {
      html += renderPPTSlide(s, i, slides.length);
    });
    html += `</div>
      <!-- Subtitles -->
      <div class="subtitle-bar" id="subtitleBar">${escapeHtml(slides[0]?.notes || '')}</div>
      <!-- Voice Controls -->
      <div class="voice-controls">
        <button class="voice-btn voice-btn-play" id="voicePlayBtn" onclick="S.toggleVoice()" title="播放/暂停">▶</button>
        <button class="voice-btn voice-btn-outline" onclick="S.prevPPTSlide()" title="上一页">⏮</button>
        <button class="voice-btn voice-btn-outline" onclick="S.nextPPTSlide()" title="下一页">⏭</button>
        <div class="voice-progress"><div class="voice-progress-fill" id="voiceProgress" style="width:0%"></div></div>
        <select class="voice-speed-select" onchange="S.setVoiceSpeed(this.value)" title="语速">
          <option value="0.7">0.7x</option><option value="0.85">0.85x</option><option value="1" selected>1x</option><option value="1.2">1.2x</option>
        </select>
        <span class="voice-slide-counter" id="slideCounter">1/${slides.length}</span>
      </div>
    </div>`;

    // P2.2: Transcript toggle + panel
    html += `<button class="transcript-toggle" id="transcriptToggle" onclick="S.toggleTranscript()">📜 查看字幕文本</button>`;
    html += `<div class="transcript-panel" id="transcriptPanel">`;
    slides.forEach((s, i) => {
      html += `<div class="transcript-entry" onclick="S.pptCurrentSlide=${i};stopVoice();updatePPTUI();S.toggleTranscript();" data-tslide="${i}">
        <span class="ts-num">${i+1}</span>
        <span class="ts-title">${s.type==='cover'?c.title:'章节 '+(i+1)}</span>
        <div class="ts-text">${escapeHtml(s.notes || '')}</div>
      </div>`;
    });
    html += `</div>`;

    // P2.3: Quiz score summary if any quizzes taken
    const quizStats = getTotalQuizStats(c.id);
    if (quizStats.total > 0) {
      html += `<div class="alert alert-${quizStats.rate>=70?'success':quizStats.rate>=40?'warning':'danger'} mt-2" style="font-size:13px;">
        课中测验：${quizStats.correct}/${quizStats.total} 正确（正确率 ${quizStats.rate}%）${quizStats.rate<70?' — 建议复习相关章节':''}
      </div>`;
    }

    // Full content below PPT (only show if transcript is hidden)
    html += `<div class="mt-4" id="courseFullContent">${buildContentHTML(content, c)}</div>`;
  } else if (c.type === 'video') {
    html += `<div class="video-placeholder"><div class="play-btn">▶</div><p style="font-weight:600;font-size:16px;">${courseTitle(c)}</p><p style="font-size:13px;opacity:0.8;">课程PPT视频演示</p></div>`;
  } else {
    if (content) { html += buildContentHTML(content, c); }
    else { html += `<div style="background:var(--bg);border-radius:var(--radius);padding:20px;"><p style="font-size:13px;color:var(--text2);text-align:center;">课程内容加载中…</p></div>`; }
  }

  // Task progress
  html += `<div style="margin-top:24px;padding-top:20px;border-top:1px solid var(--border);">
    <p style="font-weight:600;font-size:14px;margin-bottom:12px;">关卡任务 (${prog?.tasksDone||0}/${c.tasks.length})</p>`;
  c.tasks.forEach((t, i) => {
    const taskDone = prog?.tasksDone > i;
    html += `<div class="task-step"><div class="task-num ${taskDone?'done':'active'}">${taskDone?'✓':i+1}</div>
      <div class="task-desc"><strong>关卡${i+1}：${t.t}</strong>${t.h}</div></div>`;
  });
  html += `</div>`;

  html += `<div class="flex-between mt-4">
    <button class="btn btn-outline" data-action="goDashboard">返回课程列表</button>
    <button class="btn btn-outline" data-action="openTask">${prog?.tasksDone >= c.tasks.length ? '任务提交模式（已完成）' : '任务提交模式（旧版）'}</button>
  </div></div>`;
  return html;
}

function escapeHtml(str) { return str.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;'); }

function renderPPTSlide(slide, idx, total) {
  const clsMap = {cover:'ppt-slide-cover', content:'ppt-slide-content', accent:'ppt-slide-accent', dark:'ppt-slide-dark', summary:'ppt-slide-summary', scenario:'ppt-slide-accent', pitfall:'ppt-slide-content'};
  const cls = clsMap[slide.type] || 'ppt-slide-content';
  let inner = '';
  if (slide.fig) inner += slide.fig;
  if (slide.title) {
    inner += `<div class="ppt-h2"><span class="ppt-icon" style="background:var(--blue-bg);">${slide.title.icon||''}</span>${slide.title.txt}</div>`;
  }
  const bs = slide.blocks || [];
  const lis = bs.filter(b=>b.el==='li');
  const cards = bs.filter(b=>b.el==='card');
  const others = bs.filter(b=>b.el!=='li' && b.el!=='card');
  others.forEach(b => {
    switch(b.el) {
      case 'h1': inner += `<div class="narr-block" data-block="${b.bid}"><div class="ppt-badge ppt-badge-blue">视频课程</div><div class="ppt-h1">${b.txt}</div></div>`; break;
      case 'h2': inner += `<div class="narr-block" data-block="${b.bid}" style="font-size:22px;font-weight:800;">${b.txt}</div>`; break;
      case 'p': inner += `<div class="narr-block" data-block="${b.bid}" style="color:rgba(255,255,255,0.78);max-width:520px;margin:0 auto;line-height:1.8;font-size:14px;">${b.txt}</div>`; break;
      case 'h3p': inner += `<div class="narr-block" data-block="${b.bid}" style="margin-bottom:12px;"><div class="ppt-h3">${b.title}</div><div class="ppt-p">${b.txt}</div></div>`; break;
    }
  });
  if (lis.length) {
    inner += '<ul class="ppt-list">';
    lis.forEach(b => { inner += `<li class="narr-block" data-block="${b.bid}">${b.txt}</li>`; });
    inner += '</ul>';
  }
  if (cards.length) {
    inner += '<div class="ppt-grid2">';
    cards.forEach(b => {
      inner += `<div class="narr-block" data-block="${b.bid}"><div class="ppt-card-mini"><div class="ppt-card-num">${String(b.num).padStart(2,'0')}</div><div class="ppt-card-t">${b.title}</div><div class="ppt-card-d">${b.txt}</div></div></div>`;
    });
    inner += '</div>';
  }
  return `<div class="ppt-slide ${cls}${idx===0?' active':''}" data-slide="${idx}">${inner}</div>`;
}

function buildContentHTML(content, c) {
  if (!content) return '';
  let h = '';

  // Objectives
  if (content.objectives && content.objectives.length) {
    h += `<div class="content-section"><h3>学习目标</h3>`;
    content.objectives.forEach((o,i) => {
      h += `<div class="obj-card"><div class="obj-num">${i+1}</div><div>${o}</div></div>`;
    });
    h += `</div>`;
  }

  // Core Concepts
  if (content.concepts && content.concepts.length) {
    h += `<div class="content-section"><h3>核心概念</h3>`;
    content.concepts.forEach(c => {
      h += `<div style="margin-bottom:14px;">
        <p style="font-weight:600;font-size:14px;margin-bottom:4px;color:var(--text);">${c.t}</p>
        <p style="font-size:13px;color:var(--text2);line-height:1.8;">${c.c}</p>
      </div>`;
    });
    h += `</div>`;
  }

  // Steps
  if (content.steps && content.steps.length) {
    h += `<div class="content-section"><h3>实操步骤</h3>`;
    content.steps.forEach(s => {
      h += `<div class="step-card"><div class="step-num">${content.steps.indexOf(s)+1}</div>
        <div class="step-body"><strong>${s.t}</strong>${s.d}</div></div>`;
    });
    h += `</div>`;
  }

  // Demo (req5: 动画演示，供学员模仿)
  const demoHtml = buildDemoHTML(content);
  if (demoHtml) h += demoHtml;

  // Cases
  if (content.cases && content.cases.length) {
    h += `<div class="content-section"><h3>场景案例</h3>`;
    content.cases.forEach(c => {
      h += `<div class="case-box"><div class="case-label">场景</div><p>${c.s}</p>
        <div class="case-label" style="margin-top:8px;color:var(--green);">最佳实践</div><p>${c.sol}</p></div>`;
    });
    h += `</div>`;
  }

  // Tools (req4: 非研发岗以 WorkBuddy 为主力 AI 平台)
  if (content.tools && content.tools.length) {
    h += `<div class="content-section"><h3>推荐工具</h3>`;
    const isDev = S.role === 'dev';
    if (!isDev) {
      h += `<div class="wb-tool-banner">🛠️ 本课程以 <b>WorkBuddy</b> 作为主力 AI 平台：课前 / 课中 / 课后实操均优先在 WorkBuddy 中完成，其余工具作为补充能力。</div>`;
    }
    h += `<div class="tools-grid">`;
    if (!isDev) {
      h += `<div class="tool-card" style="border:2px solid var(--blue);background:var(--blue-bg);">
        <div class="tool-name">⭐ WorkBuddy <span style="font-size:11px;background:var(--blue);color:#fff;border-radius:6px;padding:1px 6px;margin-left:4px;">主力平台</span></div>
        <div class="tool-desc">一站式 AI 工作平台：对话 / 文档 / 数据分析 / 自动化，课程实操的统一入口</div></div>`;
    }
    content.tools.forEach(t => {
      h += `<div class="tool-card"><div class="tool-name">${t.n}</div><div class="tool-desc">${t.d}</div></div>`;
    });
    h += `</div></div>`;
  }

  // Tips
  if (content.tips && content.tips.length) {
    h += `<div class="content-section"><h3>实践要点</h3>`;
    content.tips.forEach((t,i) => {
      h += `<div class="tip-item"><div class="tip-icon">${i+1}</div><div>${t}</div></div>`;
    });
    h += `</div>`;
  }

  // Assignment (req6: 作业 + 输出提示要点 + 得分点)
  const assignHtml = buildAssignmentHTML(c, content);
  if (assignHtml) h += assignHtml;

  // Summary
  if (content.summary) {
    h += `<div class="summary-box"><h4>本章小结</h4><p>${content.summary}</p></div>`;
  }

  return h;
}

// ===== v55: 演示动画 + 作业（提示要点/得分点）辅助构建 =====
function _truncStr(s, n) { if (!s) return ''; s = String(s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
function _stripPromptPrefix(s) { if (!s) return ''; return String(s).replace(/^\/\/\s*/, '').replace(/^["'"'"'「『]/, '').trim(); }

// 演示：从「实操步骤/核心概念」派生 AI 对话窗口（动画由 CSS 驱动，每次打开重播）
function buildDemoHTML(content) {
  if (!content) return '';
  const steps = (content.steps || []).map(s => ({ t: _stripStep(s.t), d: s.d }));
  const concepts = content.concepts || [];
  const ex = [];
  steps.slice(0, 3).forEach(s => {
    ex.push({ u: '我想完成「' + _truncStr(s.t, 20) + '」，给我可直接用的提示词和步骤。' });
    ex.push({ a: _truncStr(_stripPromptPrefix(s.d), 120) });
  });
  if (!ex.length && concepts.length) {
    ex.push({ u: '一句话讲清「' + concepts[0].t + '」的核心？' });
    ex.push({ a: _truncStr(concepts[0].c, 120) });
  }
  if (!ex.length) return '';
  let rows = '', d = 0;
  ex.forEach((o, i) => {
    if (o.u !== undefined) {
      rows += `<div class="demo-row user" style="animation-delay:${d}s"><div class="demo-bubble user">${escHtml(o.u)}</div></div>`;
    } else {
      const last = (i === ex.length - 1);
      rows += `<div class="demo-row ai" style="animation-delay:${d.toFixed(1)}s"><div class="demo-bubble ai">${escHtml(o.a)}${last ? '<span class="demo-cursor">▋</span>' : ''}</div></div>`;
    }
    d += 1.4;
  });
  return `<div class="content-section"><h3>🎬 演示 · 模仿练习</h3>
    <div class="demo-window">
      <div class="demo-bar"><span class="demo-dot r"></span><span class="demo-dot y"></span><span class="demo-dot g"></span><span class="demo-title">AI 助手实时演示</span></div>
      <div class="demo-body">${rows}</div>
    </div>
    <div class="demo-note">👀 观察提示词结构与 AI 回复风格，进入下方「作业」动手模仿。每次打开课程演示自动重播。</div>
  </div>`;
}

// 作业：实战任务 + 输出提示要点 + 得分点（对齐 4 维评分）
function buildAssignmentHTML(c, content) {
  if (!c || !c.tasks || !c.tasks.length) return '';
  const tips = (content && content.tips) ? content.tips : [];
  const taskList = c.tasks.map((t, i) => `${i + 1}. ${escHtml(t.t)} —— ${escHtml(_truncStr(t.h, 60))}`).join('<br>');
  let hintPoints = tips.slice(0, 3).map(t => t);
  if (hintPoints.length < 3) hintPoints.push('先明确任务背景、目标与验收标准，再给 AI 下指令');
  if (hintPoints.length < 3) hintPoints.push('用「角色 + 任务 + 输出格式 + 约束」结构写提示词，减少返工');
  hintPoints = hintPoints.slice(0, 4);
  const scorePoints = [
    { n: '完整性', d: '覆盖任务全部要素，过程与成果描述充分（占比 25%）' },
    { n: '具体性', d: '含具体工具 / 数据 / 实例，避免空泛表述（占比 30%）' },
    { n: '结构性', d: '条理清晰，分步骤 / 分模块呈现（占比 15%）' },
    { n: '相关性', d: '紧扣任务要求，与岗位场景高度相关（占比 30%）' }
  ];
  return `<div class="content-section"><h3>📝 作业 · 输出要点与得分点</h3>
    <div class="assign-box">
      <div class="assign-task"><span class="assign-label">实战任务</span><br>${taskList}</div>
      <div class="assign-points">
        <h4>💡 输出提示要点</h4>
        ${hintPoints.map((p, i) => `<div class="point-item hint"><div class="point-num">${i + 1}</div><div class="point-t">${escHtml(p)}</div></div>`).join('')}
        <h4>✅ 得分点（评分维度）</h4>
        ${scorePoints.map((p, i) => `<div class="point-item score"><div class="point-num">${i + 1}</div><div class="point-t"><b>${p.n}</b>：${p.d}</div></div>`).join('')}
      </div>
    </div>
    <div class="demo-note">📌 提交入口在课程底部「任务提交模式」，系统按上述 4 个维度自动评分并给出改进建议。</div>
  </div>`;
}

// 学习地图中的能力自评画像卡（结合自评数据驱动推荐）
function renderSelfMapCard() {
  const labels = selfSelectedLabels();
  if (!labels.length) return '';
  const chips = labels.map(l => `<span class="self-chip">${escHtml(l)}</span>`).join('');
  return `<div class="self-map-card">
    <h3>🪞 你的能力自评画像</h3>
    <div class="self-chips">${chips}</div>
    <div class="self-note">学习地图中与以上自评高度相关的课程已用 <b>🪞 自评相关</b> 标记，并在课程排序中优先推荐（排序已结合你的自评维度）。</div>
  </div>`;
}

// ---- TASK MODAL ----
function renderTaskModal() {
  const c = getRoleCourses()[S.courseIdx];
  const ti = S.courseTaskIdx;
  const t = c.tasks[ti];
  const prog = S.courseProgress[c.id] || {};
  const hintData = getTaskHint(c.id, ti);
  const showHint = S.taskShowHint[c.id+'_'+ti];
  const showAnswer = S.taskShowAnswer[c.id+'_'+ti];

  let html = headerHtml(c.title + ' — 关卡' + (ti+1), '任务陪练', true);
  html += `<div class="card slide-up">
    <div style="display:flex;gap:8px;margin-bottom:16px;">`;
  c.tasks.forEach((_, i) => {
    const done = prog.tasksDone > i;
    html += `<div style="flex:1;height:4px;border-radius:2px;background:${done?'var(--green)':i===ti?'var(--blue)':'var(--border)'};"></div>`;
  });
  html += `</div>
    <p style="font-weight:700;font-size:16px;margin-bottom:8px;">关卡 ${ti+1}：${t.t}</p>
    <p style="font-size:14px;color:var(--text2);margin-bottom:16px;">${t.h}</p>`;

  // Hint system
  if (hintData && hintData.hints && hintData.hints.length) {
    html += `<button class="hint-toggle" data-action="toggleTaskHint" data-cid="${c.id}" data-ti="${ti}">${showHint ? '🔽 收起提示' : '💡 查看解题提示 ('+hintData.hints.length+'步)'}</button>`;
    if (showHint) {
      html += `<div class="hint-steps">`;
      hintData.hints.forEach((h, hi) => {
        html += `<div class="hint-step"><div class="hint-num">${hi+1}</div><div>${h}</div></div>`;
      });
      html += `</div>`;
    }
  }

  html += `<div style="background:var(--bg);border-radius:var(--radius-sm);padding:14px;margin-bottom:12px;margin-top:12px;">
      <p style="font-size:13px;font-weight:500;margin-bottom:6px;">请在下方完成你的任务</p>
      <p style="font-size:12px;color:var(--text2);">模拟真实工作场景，用AI工具完成对应任务。在文本框中描述你的操作过程和成果。</p>
    </div>
    <textarea class="task-input" id="taskAnswer" placeholder="请描述你使用AI工具完成任务的过程和成果...">${prog['taskAns'+ti]||''}</textarea>`;

  // Reference answer — only before submission (after submission it's in grade area)
  const hasSubmitted = !!prog['taskAns'+ti];
  if (!hasSubmitted && hintData && hintData.answer) {
    html += `<button class="hint-toggle" style="margin-top:8px;" data-action="toggleTaskAnswer" data-cid="${c.id}" data-ti="${ti}">${showAnswer ? '🔼 收起参考' : '📋 查看参考答案'}</button>`;
    html += `<div class="task-answer-box${showAnswer?' show':''}" id="taskAnswerBox">${hintData.answer.replace(/\n/g,'<br>')}</div>`;
  }

  html += `<div class="flex-between mt-4">
      <button class="btn btn-outline" data-action="goBack">返回课程</button>
      <div style="display:flex;gap:8px;">
        ${ti>0?`<button class="btn btn-outline" data-action="prevTask">上一关卡</button>`:''}
        <button class="btn btn-primary" data-action="submitTask">提交任务</button>
      </div>
    </div>`;

  if (prog['taskAns'+ti]) {
    const grade = prog['taskGrade'+ti];
    if (grade) {
      // P1.3: Rich grading display
      const ringCls = grade.overall >= 85 ? 'excellent' : grade.overall >= 70 ? 'good' : grade.overall >= 50 ? 'ok' : 'poor';
      html += `<div class="grade-box">
        <div class="grade-header">
          <div class="grade-score-ring ${ringCls}">${grade.overall}</div>
          <div>
            <div class="grade-level" style="color:${grade.overall>=70?'var(--green)':grade.overall>=50?'var(--orange)':'var(--red)'};">${grade.level} · 任务已提交</div>
            <div style="font-size:12px;color:var(--text3);">${grade.summary}</div>
          </div>
        </div>
        <div class="grade-section-label">评分维度</div>`;
      const dims = [
        {k:'completeness',name:'完整性',color:'var(--blue)'},
        {k:'specificity',name:'具体性',color:'var(--purple)'},
        {k:'structure',name:'结构性',color:'var(--orange)'},
        {k:'relevance',name:'相关性',color:'var(--green)'}
      ];
      dims.forEach(d => {
        const v = grade.dimensions[d.k] || 0;
        html += `<div class="grade-dim-row">
          <div class="grade-dim-label">${d.name}</div>
          <div class="grade-dim-bar"><div class="grade-dim-fill" style="width:${v}%;background:${d.color};"></div></div>
          <div class="grade-dim-score">${v}分</div>
        </div>`;
      });
      html += `</div>`;

      // Strengths & improvements
      if (grade.strengths && grade.strengths.length) {
        html += `<div class="grade-box" style="margin-top:8px;">
          <div class="grade-section-label">优点</div>
          <ul class="grade-feedback-list">`;
        grade.strengths.forEach(s => { html += `<li class="strength">${s}</li>`; });
        html += `</ul></div>`;
      }
      if (grade.improvements && grade.improvements.length) {
        html += `<div class="grade-box" style="margin-top:8px;">
          <div class="grade-section-label">改进建议</div>
          <ul class="grade-feedback-list">`;
        grade.improvements.forEach(s => { html += `<li class="improve">${s}</li>`; });
        html += `</ul></div>`;
      }
      if (grade.missingTopics && grade.missingTopics.length) {
        html += `<div class="grade-box" style="margin-top:8px;">
          <div class="grade-section-label">参考答案中未覆盖的关键点</div>
          <ul class="grade-feedback-list">`;
        grade.missingTopics.forEach(s => { html += `<li class="missing">${s}</li>`; });
        html += `</ul></div>`;
      }
    } else {
      // Legacy: no grade data (old submission)
      html += `<div class="alert alert-success mt-3">
        <strong>任务已提交！</strong>
        <p style="margin-top:4px;">AI评估：${prog['taskFeedback'+ti] || '正在评估中...'}</p>
      </div>`;
    }

    // Reference answer always show after submission
    if (hintData && hintData.answer) {
      html += `<button class="hint-toggle" style="margin-top:8px;" data-action="toggleTaskAnswer" data-cid="${c.id}" data-ti="${ti}">${showAnswer ? '🔼 收起参考' : '📋 查看参考答案'}</button>`;
      html += `<div class="task-answer-box${showAnswer?' show':''}" id="taskAnswerBox">${hintData.answer.replace(/\n/g,'<br>')}</div>`;
    }

    html += `<div style="margin-top:12px;">
      ${ti < c.tasks.length-1 ? `<button class="btn btn-green" data-action="nextTask" style="width:100%;">进入下一关卡 →</button>` :
      `<button class="btn btn-green" data-action="finishCourse" style="width:100%;">完成课程 ✓</button>`}
    </div>`;
  }

  html += `</div>`;
  return html;
}

// ---- QUEST 闯关模式 (v53)：多邻国式学练一体 ----
function saveQuest() { localStorage.setItem(ownedKey('ai_training_quest'), JSON.stringify(S.questProg)); }
function totalQuestXP() { return Object.values(S.questProg||{}).reduce((a,p)=>a+(p.xp||0),0); }

// 必修/选修分层：课程主维度掌握度 <70% → 必修（短板补齐），否则选修
function getCourseDimPct(c) {
  const dks = courseDimKeys(c);
  const result = S._quizResult;
  if (dks && dks.length) {
    let mn = 4, hit = 0;
    dks.forEach(dk => {
      const v = dimValOf(dk, result);
      if (v == null) return; // v259：未测维度不参与短板判定
      hit++;
      if (v < mn) mn = v;
    });
    if (!hit) return 100;
    return Math.round(mn/4*100);
  }
  let pct = Math.round(getCourseCompositeScore(c)/4*100);
  if (pct === 0) {
    const role = ROLES[S.role];
    const skillIdx = getPrimarySkillIdx(c);
    const dimKey = (role.dimKeys && role.dimKeys[skillIdx]) || null;
    if (dimKey && result && result.dimScores) pct = Math.round((result.dimScores[dimKey]||2)/4*100);
    else if (S.quizScores && S.quizScores[skillIdx] !== undefined) pct = Math.round((S.quizScores[skillIdx]||0)/4*100);
    else pct = 100;
  }
  return pct;
}
/* v248：是否做过能力测评。没有测评就没有「短板」，不能再按 0 分一律判必修 ——
   原来未测评账号 8 门全是「📌 必修」（0 必修 / 0 选修的假象），学员会误以为被强制安排。
   现在未测评统一返回 'open'，页面显示「未测 · 全开放」。 */
/* v253：从落库的 quiz_results 回填最近一次测评结果。
   此前 hasQuiz 只读内存，刷新/重登后仪表盘/学习地图/学习计划全部退回「未测·全开放」。 */
function hydrateQuizFromHistory() {
  try {
    if (S._quizResult && S._quizResult.dimScores) return true;
    if (S.quizScores && typeof S.quizScores === 'object') {
      for (var k in S.quizScores) { if (typeof S.quizScores[k] === 'number') return true; }
    }
    if (typeof myQuizHistory !== 'function') return false;
    var hist = myQuizHistory();
    if (!hist || !hist.length) return false;
    var r = hist[0];
    if (!r || !r.dims || typeof r.dims !== 'object') return false;
    S.quizScores = r.dims;
    S._quizResult = { dimScores: r.dims, overall: (typeof r.adaptive === 'number' ? r.adaptive : 0), _fromHistory: true };
    if (r.industry && !S.industry) S.industry = r.industry;
    if (r.role && !S.role && ROLES[r.role]) S.role = r.role;
    return true;
  } catch (e) { return false; }
}
function hasQuiz() {
  if (hydrateQuizFromHistory()) return true;
  if (S._quizResult && S._quizResult.dimScores) return true;
  if (S.quizScores && typeof S.quizScores === 'object') {
    for (var k in S.quizScores) { if (typeof S.quizScores[k] === 'number') return true; }
  }
  return false;
}
function getCourseTier(c) {
  if (!hasQuiz()) return 'open';
  if (getCourseDimPct(c) < 70) return 'must';
  // P4: 有专属目标画像时，覆盖维度「实测 < 行业要求」也判必修（对标行业要求输出学习地图）
  const tp = getTargetProfile(S.industry, S.role);
  const result = S._quizResult;
  if (tp && result && result.dimScores) {
    const dks = courseDimKeys(c);
    if (dks && dks.length) {
      const gap = dks.some(dk => {
        if (!tp[dk]) return false;
        const v = dimValOf(dk);
        return v != null && v < tp[dk].target; // v259：不测维度不算未达标
      });
      if (gap) return 'must';
    }
  }
  return 'elec';
}
function courseTierBadge(c) {
  const tier = getCourseTier(c);
  if (tier === 'open') return `<span class="tag tag-blue" title="还没做能力测评，暂不区分必修/选修，全部课程可直接学">未测 · 全开放</span>`;
  const must = tier === 'must';
  return `<span class="tag ${must?'tag-must':'tag-elec'}">${must?'📌 必修':'选修'}</span>`;
}

// seeded shuffle（mulberry32）：同一关内重复渲染不重排
function _qHash(str) { let h=2166136261; for(let i=0;i<str.length;i++){h^=str.charCodeAt(i);h=Math.imul(h,16777619);} return h>>>0; }
function _qRng(seed) { let a=seed>>>0; return function(){ a|=0;a=a+0x6D2B79F5|0; let t=Math.imul(a^a>>>15,1|a); t=t+Math.imul(t^t>>>7,61|t)^t; return ((t^t>>>14)>>>0)/4294967296; }; }
function qShuffle(arr, seed) { const r=_qRng(seed); const a=arr.slice(); for(let i=a.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[a[i],a[j]]=[a[j],a[i]];} return a; }

// 通用劣质做法干扰池（案例关/提示词关共用）
const WB_BAD_POOL = [
  '直接让AI一次性输出完整结果，不做需求梳理，成稿后也不审查修订，出现问题只能整体返工',
  '把任务整体丢给AI后就不管了，既不提供背景与约束，也不设人工复核环节，产出的内容与业务实际脱节',
  '完全靠个人经验和记忆手工完成，不借助AI沉淀流程与模板，下次遇到同类任务还要从零开始',
  '先急着出成果再回头补方法和依据，过程缺少数据支撑与口径统一，结论难以通过评审',
  '把所有中间决策都交给AI自动完成，关键环节不做人工确认，责任与可追溯性无从保障',
  '只在单个环节零散使用AI，各环节产出缺乏统一标准与衔接，整体效率与质量提升有限',
  '只给AI一句笼统指令就开始执行，缺少输入材料与验收标准，产出质量全凭运气',
  '把过程文档与数据依据省略掉直接交结论，评审时无法回答依据是什么，可信度被打折扣'
];

function _stripStep(t){ return t.replace(/^第[一二三四五六七八九十百\d]+步[：:]\s*/,''); }

function buildQuestLevels(c) {
  const content = getCourseContent(c.id) || {};
  const concepts = content.concepts || [];
  const steps = (content.steps || []).map(s => ({t:_stripStep(s.t), d:s.d}));
  const cases = content.cases || [];
  const tips = content.tips || [];
  const quizzes = content.quizzes || [];
  const task0 = (c.tasks && c.tasks[0]) || {t:c.title, h:c.desc};
  const seedBase = _qHash(c.id);
  const levels = [];

  // L1 概念关
  {
    const c0 = concepts[0] || {t:c.title, c:c.desc};
    const opts = concepts.map(x => x.c.split('。')[0] + '。');
    const shuffled = qShuffle(opts, seedBase + 1);
    levels.push({ icon:'🧠', name:'概念关', sub:'先学后练 · 核心概念',
      learn: concepts.map(x => ({t:x.t, d:x.c})),
      qs:[{type:'mcq', stem:`以下哪项最能概括「${c0.t}」的核心要点？`, opts:shuffled, ans:shuffled.indexOf(opts[0]),
        explain:`「${c0.t}」：${c0.c.slice(0,90)}${c0.c.length>90?'…':''}`}]
    });
  }
  // L2 方法关：步骤排序
  {
    const items = (steps.length>=3 ? steps : [{t:'明确任务目标与输入材料',d:''},{t:'分步执行与迭代',d:''},{t:'审查确认产出',d:''}]).slice(0,4).map(s=>s.t);
    const disp = qShuffle(items.map((_,i)=>i), seedBase + 2);
    levels.push({ icon:'🧩', name:'方法关', sub:'先学后练 · 实操步骤',
      learn: steps.length ? steps.map(s=>({t:s.t, d:s.d})) : [{t:'实操方法', d:c.desc}],
      qs:[{type:'order', stem:'将实操步骤按正确顺序排列（按顺序点击下方卡片）', items, dispOrder:disp,
        ans: items.map((_,i)=>i).join(','),
        explain:`正确顺序：${items.map((x,i)=>(i+1)+'. '+x).join('；')}`}]
    });
  }
  // L3 案例关
  {
    const cs = cases[0] || {s:c.desc, sol:c.desc};
    const sol = cs.sol.replace(/^(好的做法|策略|最佳实践)[：:]\s*/,'');
    const pool = qShuffle(WB_BAD_POOL, seedBase + 3).slice(0,3).map(x=>x);
    const opts = qShuffle([sol, ...pool], seedBase + 31);
    levels.push({ icon:'🎯', name:'案例关', sub:'先学后练 · 情景判断',
      learn: [{t:'场景', d:cs.s}, {t:'最佳实践', d:cs.sol}],
      qs:[{type:'mcq', stem:`${cs.s}\n结合本课方法论，下列哪种做法最合适？`, opts, ans:opts.indexOf(sol), explain:sol}]
    });
  }
  // L4 WorkBuddy 实操关
  {
    const _bgRaw = cases[0] ? cases[0].s.replace(/^场景：?\s*/,'') : c.desc;
    const bg = _bgRaw.slice(0,42) + (_bgRaw.length>42?'…':'');
    const good = `【背景】${bg}【任务】${task0.t}【要求】先给方案框架再分步执行，输出注明依据，完成后我逐项审查确认`;
    const bads = [
      `帮我搞定「${task0.t}」，直接给我最终结果就行，不用解释过程`,
      `${task0.t}应该怎么做？给我一份完整答案，我照着抄就可以`,
      `把「${task0.t}」全自动处理掉，中间过程不用给我看，做完叫我就好`
    ];
    const opts = qShuffle([good, ...bads], seedBase + 4);
    const stepTitles = steps.map(s=>s.t);
    const fsOpts = qShuffle(stepTitles, seedBase + 41);
    levels.push({ icon:'🛠️', name:'WorkBuddy 实操关', sub:'操作演示 · 在 WorkBuddy 中完成任务', wb:true,
      wbTask: task0.h,
      learn: [
        {t:'任务', d:task0.h},
        {t:'WorkBuddy 实操路径', d:'上传/准备输入资料 → 设定角色与背景 → 提出明确任务与要求 → 分步生成 → 人工审查确认关键产出'}
      ],
      qs:[
        {type:'mcq', wb:true, stem:`你要在 WorkBuddy 中完成该任务。选择最符合课程方法论的启动提示词发送：`, opts, ans:opts.indexOf(good),
          explain:'好提示词 = 背景上下文 + 明确任务 + 约束要求 + 人工审查环节。四要素齐全，AI 的产出才稳定可用。'},
        {type:'mcq', stem:'动手执行时，按照课程方法论，第一步应该做什么？', opts:fsOpts, ans:fsOpts.indexOf(stepTitles[0]),
          explain: steps[0] ? steps[0].d.slice(0,90) : '第一步永远是明确目标与输入，再进入执行。'}
      ]
    });
  }
  // L5 通关测验
  {
    const qs = quizzes.map((z,i)=>({type:'mcq', stem:z.q, opts:qShuffle(z.opts, seedBase+50+i), ans:-1, explain:z.explain||''}))
      .map((q,i)=>{ const z=quizzes[i]; q.ans=q.opts.indexOf(z.opts[z.ans]); return q; });
    levels.push({ icon:'🏆', name:'通关测验', sub:'学练成果检验',
      learn: tips.map((t,i)=>({t:'实践要点 '+(i+1), d:t})),
      qs: qs.length ? qs : levels[0].qs
    });
  }
  return levels;
}

function renderQuestMap() {
  const courses = getRoleCourses();
  const c = courses[S.courseIdx];
  if (!c) { S.goDashboard(); return ''; }
  const role = ROLES[S.role];
  const prog = S.questProg[c.id] || {lv:[],stars:[],xp:0,done:false};
  const levels = buildQuestLevels(c);
  const curIdx = (() => { for(let i=0;i<levels.length;i++){ if(!prog.lv[i]) return i; } return levels.length-1; })();

  let html = headerHtml(c.title, '闯关模式 · ' + role.icon + ' ' + role.name, true);
  html += `<div class="qp-xpbar">
    <span>⚡ 总 XP <span class="xp-val">${totalQuestXP()}</span></span>
    ${S.combo>1?`<span class="combo-val">🔥 连击 ×${S.combo}</span>`:''}
    <span>⭐ ${prog.stars.reduce((a,b)=>a+(b||0),0)}/${levels.length*3} 星</span>
    <span style="margin-left:auto;font-size:12px;color:var(--text3);">${prog.done?'🏁 已通关':'进度 ' + prog.lv.filter(Boolean).length + '/' + levels.length}</span>
  </div>`;

  html += `<div class="card slide-up"><div class="q-path">`;
  levels.forEach((lv, i) => {
    const done = !!prog.lv[i];
    const isCur = !done && i === curIdx;
    const locked = !done && i > curIdx;
    const stars = done ? '★'.repeat(prog.stars[i]||1) + '☆'.repeat(3-(prog.stars[i]||1)) : '';
    const circleCls = done?'done':isCur?'current':'locked';
    html += `<div class="q-node">
      <div class="q-node-circle ${circleCls}" ${locked?'':`data-action="startQuestLevel" data-lvl="${i}"`} title="${lv.name}">${done?'✓':lv.icon}</div>
      <div class="q-node-label">${lv.name}</div>
      <div class="q-node-stars">${stars}</div>
    </div>`;
    if (i === curIdx && !prog.done) {
      html += `<button class="q-start-btn" data-action="startQuestLevel" data-lvl="${i}">START</button>`;
    }
    if (i < levels.length-1) html += `<div class="q-connector${done?' done-conn':''}"></div>`;
  });
  html += `</div>`;
  if (prog.done) {
    html += `<div class="alert alert-success text-center" style="margin-bottom:10px;">🏁 本课程已通关！累计 ⭐${prog.stars.reduce((a,b)=>a+(b||0),0)} 星 · 可重玩任意关卡刷新星级</div>`;
  }
  html += `<div style="display:flex;gap:8px;">
    <button class="btn btn-outline" style="flex:1;" data-action="goDashboard">← 课程列表</button>
    <button class="btn btn-outline" style="flex:1;" data-action="openCourse" data-idx="${S.courseIdx}">📖 查看完整讲义</button>
  </div></div>`;
  return html;
}

function renderWbMock(q) {
  const c = getRoleCourses()[S.courseIdx];
  let chat = `<div class="q-wb-msg bot">你好，我是 <b>WorkBuddy</b>！今天要完成的任务：<br>${(c.tasks&&c.tasks[0])?c.tasks[0].h:c.desc}</div>`;
  if (q && q.wb) {
    chat += `<div class="q-wb-msg bot">请从下方选择一条提示词发送给我 👇</div>`;
    q.opts.forEach((o, i) => {
      const checked = S.quest && S.quest.sel === i;
      const cls = S.quest && S.quest.checked ? (i===q.ans?'sel-correct':(checked?'sel-wrong':'')) : '';
      chat += `<div class="q-wb-msg user-opt ${cls}" ${S.quest&&S.quest.checked?'':`data-action="questAnswer" data-idx="${i}"`}>${o}</div>`;
    });
  }
  return `<div class="q-wb">
    <div class="q-wb-titlebar"><span class="wb-dots"><span class="wb-dot"></span><span class="wb-dot"></span><span class="wb-dot"></span></span> WorkBuddy · AI 工作台</div>
    <div class="q-wb-body">
      <div class="q-wb-side"><div class="wb-item active">💬 对话</div><div class="wb-item">🧠 技能</div><div class="wb-item">📚 知识库</div><div class="wb-item">⚙️ 自动化</div></div>
      <div class="q-wb-chat">${chat}</div>
    </div>
    <div class="q-wb-inputbar">✏️ 输入消息… <span style="margin-left:auto;">发送 ⏎</span></div>
  </div>`;
}

function renderQuestView() {
  const courses = getRoleCourses();
  const c = courses[S.courseIdx];
  if (!c || !S.quest) { S.goDashboard(); return ''; }
  const q = S.quest;
  const levels = buildQuestLevels(c);
  const lv = levels[q.lvl];
  const curQ = q.qs[q.qi];

  let html = headerHtml(c.title, '闯关 · ' + lv.name, true);
  html += `<div class="card slide-up">
    <div class="q-lvl-head">
      <div class="q-lvl-badge">${lv.icon}</div>
      <div><div class="q-lvl-name">${lv.name}</div><div class="q-lvl-sub">${lv.sub}</div></div>
      <div style="margin-left:auto;text-align:right;font-size:12px;font-weight:700;">
        <div style="color:#e6a700;">⚡ +${q.sessionXp} XP</div>
        ${q.combo>1?`<div style="color:#ff9600;">🔥 连击 ×${q.combo}</div>`:''}
      </div>
    </div>
    <div class="q-progress-dots">`;
  q.qs.forEach((_, i) => {
    html += `<div class="qdot ${i<q.qi?'done':i===q.qi?'cur':''}"></div>`;
  });
  html += `</div>`;

  // Phase: learn
  if (q.phase === 'learn') {
    html += `<div class="q-learn-tag">📖 先学后练</div>`;
    if (lv.wb) html += renderWbMock(null);
    lv.learn.forEach(card => {
      html += `<div class="q-card"><h4>${card.t}</h4><p>${card.d}</p></div>`;
    });
    html += `<button class="duo-btn" data-action="questLearnDone" style="margin-top:8px;">我学会了，开始挑战 →</button>`;
  }
  // Phase: play
  else if (q.phase === 'play') {
    const checked = q.checked;
    if (!(curQ.wb)) html += `<div class="q-stem">${curQ.stem}</div>`;
    if (curQ.type === 'mcq') {
      if (curQ.wb) {
        html += renderWbMock(curQ);
      } else {
        curQ.opts.forEach((o, i) => {
          let cls = '';
          if (checked) cls = i===curQ.ans ? 'sel-correct' : (q.sel===i ? 'sel-wrong' : '');
          html += `<button class="q-opt ${cls}" ${checked?'':`data-action="questAnswer" data-idx="${i}"`}>${o}</button>`;
        });
      }
    } else if (curQ.type === 'order') {
      html += `<div class="q-stem" style="font-size:13px;font-weight:600;color:var(--text2);">已排列 ${q.order.length}/${curQ.items.length}</div>`;
      for (let i=0;i<curQ.items.length;i++) {
        const picked = q.order[i];
        html += `<div class="q-order-slot ${picked!==undefined?'filled':''}" id="qslot${i}">${picked!==undefined?`<div class="q-token placed">${curQ.items[picked]}</div>`:`<span style="color:var(--text3);font-size:12px;align-self:center;">第 ${i+1} 步</span>`}</div>`;
      }
      html += `<div style="display:flex;flex-wrap:wrap;gap:8px;margin:12px 0;">`;
      curQ.dispOrder.forEach(idx => {
        if (!q.order.includes(idx)) {
          html += `<div class="q-token bank" data-action="questOrderPick" data-idx="${idx}">${curQ.items[idx]}</div>`;
        }
      });
      html += `</div>`;
    }
    // Feedback
    if (checked) {
      const correct = q.sel === curQ.ans;
      html += `<div class="q-feedback ${correct?'good':'bad'}">
        <div class="q-fb-title">${correct ? (q.firstTryThis?'✨ 太棒了！ +'+q.lastXp+' XP':'💪 答对了！ +'+q.lastXp+' XP') : '🔍 再想想'}</div>
        <div class="q-fb-explain">${curQ.explain||''}</div>
      </div>
      <div style="margin-top:10px;">
        ${correct
          ? `<button class="duo-btn" data-action="questContinue">${q.qi < q.qs.length-1 ? '继续 →' : '完成关卡'}</button>`
          : `<button class="duo-btn-outline" data-action="questRetry" style="width:100%;">↻ 再试一次</button>`}
      </div>`;
    } else if (curQ.type === 'order') {
      html += `<button class="duo-btn" data-action="questOrderCheck" ${q.order.length===curQ.items.length?'':'disabled'}>检查答案</button>`;
    }
  }
  // Phase: level done
  else if (q.phase === 'done') {
    const stars = q.stars;
    html += `<div class="q-complete">
      <h2>${q.lvl === levels.length-1 ? '🏁 全部关卡完成！' : '关卡完成！'}</h2>
      <div class="q-stars-big">${'⭐'.repeat(stars)}${'·'.repeat(3-stars)}</div>
      <div class="q-xp-line">+${q.sessionXp} XP ${q.comboMax>=3?` · 🔥 最高连击 ×${q.comboMax}`:''}</div>
      <p style="font-size:13px;color:var(--text2);margin-bottom:18px;">${stars===3?'完美通关，一次全对！':stars===2?'表现不错，再冲一次满星？':'已完成，重玩可以刷新星级'}</p>
      <button class="duo-btn" data-action="questNextLevel">${q.lvl < levels.length-1 ? '下一关 →' : '查看通关结果'}</button>
      <button class="duo-btn-outline" data-action="startQuestLevel" data-lvl="${q.lvl}" style="width:100%;margin-top:10px;">↻ 重玩本关</button>
    </div>`;
  }
  html += `</div>`;
  html += `<div style="margin-top:10px;text-align:center;"><button class="btn btn-outline btn-sm" data-action="openQuestMap">← 返回关卡地图（进度已保存）</button></div>`;
  return html;
}

// ---- QUEST: S actions ----
S.openQuestMap = function(idx) {
  stopVoice();
  if (idx !== undefined) { S.courseIdx = idx; }
  S.quest = null; S.view = 'questmap'; render();
};
S.startQuestLevel = function(lvl) {
  const c = getRoleCourses()[S.courseIdx];
  if (!c) return;
  const levels = buildQuestLevels(c);
  const lv = levels[lvl];
  const prog = S.questProg[c.id] = S.questProg[c.id] || {lv:[],stars:[],xp:0,done:false};
  if (lvl > 0 && !prog.lv[lvl-1] && !prog.lv[lvl]) { /* 顺序解锁 */ 
    let cur=0; for(let i=0;i<levels.length;i++){ if(!prog.lv[i]){cur=i;break;} }
    if (lvl !== cur) return;
  }
  S.quest = {cid:c.id, lvl, phase:'learn', qs:lv.qs, qi:0, sel:null, checked:false, order:[], firstTryThis:true,
    sessionXp:0, combo:S.combo||0, comboMax:S.combo||0, retries:0, stars:3, lastXp:0};
  S.view = 'quest'; render();
};
S.questLearnDone = function() { if (S.quest) { S.quest.phase = 'play'; render(); } };
S.questAnswer = function(idx) {
  const q = S.quest; if (!q || q.checked) return;
  q.sel = idx; q.checked = true;
  const curQ = q.qs[q.qi];
  if (idx === curQ.ans) { _questAwardXp(); } 
  render();
};
S.questOrderPick = function(idx) {
  const q = S.quest; if (!q || q.checked) return;
  q.order.push(idx);
  render();
};
S.questOrderCheck = function() {
  const q = S.quest; if (!q || q.checked) return;
  const curQ = q.qs[q.qi];
  const seq = q.order.join(',');
  const correct = seq === curQ.ans;
  q.checked = true; q.sel = seq;
  if (correct) { _questAwardXp(); }
  render();
  if (!correct) {
    const slot = document.getElementById('qslot0');
    if (slot) { slot.classList.add('shake'); setTimeout(()=>slot.classList.remove('shake'), 450); }
  }
};
S.questRetry = function() {
  const q = S.quest; if (!q) return;
  const curQ = q.qs[q.qi];
  q.sel = null; q.checked = false; q.firstTryThis = false; q.retries++;
  if (curQ.type === 'order') q.order = [];
  render();
};
S.questContinue = function() {
  const q = S.quest; if (!q) return;
  if (q.qi < q.qs.length - 1) {
    q.qi++; q.sel=null; q.checked=false; q.order=[]; q.firstTryThis=true;
    render();
  } else {
    // 关卡结算
    q.stars = q.retries === 0 ? 3 : (q.retries === 1 ? 2 : 1);
    q.phase = 'done';
    const prog = S.questProg[q.cid];
    prog.lv[q.lvl] = true;
    prog.stars[q.lvl] = Math.max(prog.stars[q.lvl]||0, q.stars);
    prog.xp = (prog.xp||0) + q.sessionXp;
    saveQuest();
    render();
  }
};
S.questNextLevel = function() {
  const q = S.quest; if (!q) return;
  const c = getRoleCourses()[S.courseIdx];
  const levels = buildQuestLevels(c);
  if (q.lvl < levels.length - 1) { S.startQuestLevel(q.lvl + 1); }
  else {
    // 课程通关
    if (!S.courseProgress[c.id]) S.courseProgress[c.id] = {tasksDone:0};
    S.courseProgress[c.id].done = true;
    S.courseProgress[c.id].completedAt = Date.now();
    saveProgress();
    S.combo = 0;
    S.openQuestMap();
  }
};
function _questAwardXp() {
  const q = S.quest;
  let xp = 0;
  if (q.firstTryThis) { xp = 10; q.combo++; q.comboMax = Math.max(q.comboMax, q.combo); if (q.combo>0 && q.combo % 3 === 0) xp += 5; }
  else { xp = 5; q.combo = 0; }
  q.lastXp = xp; q.sessionXp += xp;
  S.combo = q.combo;
}

// ---- FINAL QUIZ ----
function renderFinalQuiz() {
  const role = ROLES[S.role];
  const questions = FINAL_QUIZZES[S.role];

  let html = headerHtml('AI能力成果测验', role.icon + ' ' + role.name, true);
  html += `<div class="card slide-up">
    <p style="font-weight:600;font-size:15px;margin-bottom:16px;">完成学习后，检验你的AI应用能力（${questions.filter(q=>q.type==='choice').length}道选择题 + ${questions.filter(q=>q.type==='subjective').length}道主观题）</p>`;

  if (S.finalSubmitted) {
    html += renderFinalResults();
  } else {
    questions.forEach((q, i) => {
      const typeBadge = q.type === 'choice'
        ? '<span class="quiz-type-badge quiz-type-choice">选择题</span>'
        : '<span class="quiz-type-badge quiz-type-subj">主观题</span>';
      html += `<div style="margin-bottom:20px;border:1px solid var(--border);border-radius:var(--radius-sm);padding:16px;">
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:10px;">
          <span style="font-weight:700;font-size:14px;color:var(--blue);">第${i+1}题</span>${typeBadge}
        </div>
        <p style="font-weight:600;font-size:14px;margin-bottom:8px;">${q.q}</p>`;

      if (q.type === 'choice') {
        q.opts.forEach((o, j) => {
          const sel = S.finalAnswers[i];
          html += `<label class="quiz-option" style="margin-bottom:4px;${sel===j?'border-color:var(--blue);background:var(--blue-bg);':''}">
            <input type="radio" name="q${i}" value="${j}" ${sel===j?'checked':''} onchange="S.answerFinal(${i},${j})" style="margin-right:8px;">${String.fromCharCode(65+j)}. ${cleanOpt(o)}</label>`;
        });
      } else {
        // Subjective question
        html += `<div class="subj-template"><div class="subj-label">📋 答案模板</div><div class="subj-content">${q.template}</div></div>`;
        const showHint = S.finalShowHint[i];
        html += `<button class="hint-toggle" data-action="toggleFinalHint" data-idx="${i}">${showHint ? '🔼 收起提示' : '💡 查看解题步骤 ('+q.steps.length+'步)'}</button>`;
        if (showHint) {
          html += `<div class="hint-steps">`;
          q.steps.forEach((s, si) => {
            html += `<div class="hint-step"><div class="hint-num">${si+1}</div><div>${s}</div></div>`;
          });
          html += `</div>`;
        }
        html += `<textarea class="task-input" id="subjAns${i}" onchange="S.answerSubjFinal(${i},this.value)" placeholder="请按照模板在此作答...">${S.finalSubjAnswers[i]||''}</textarea>`;
      }
      html += `</div>`;
    });

    const allAnswered = questions.every((q,i) => {
      if (q.type === 'choice') return S.finalAnswers[i] !== undefined;
      return S.finalSubjAnswers[i] && S.finalSubjAnswers[i].trim();
    });
    html += `<button class="btn btn-primary" data-action="submitFinal" ${!allAnswered?'disabled':''}>提交测验</button>`;
  }

  html += `</div>`;
  return html;
}

function renderFinalResults() {
  const questions = FINAL_QUIZZES[S.role];
  let html = `<div class="text-center" style="padding:20px 0;">
      <div class="gauge"><svg viewBox="0 0 120 120" width="120" height="120"><circle class="gauge-bg" cx="60" cy="60" r="52"/><circle class="gauge-fill" cx="60" cy="60" r="52" stroke-dasharray="326" stroke-dashoffset="${326 - 326*S.finalScore/100}" stroke="${S.finalScore>=80?'var(--green)':S.finalScore>=60?'var(--amber)':'var(--red)'}"/></svg>
        <div class="gauge-text">${S.finalScore}</div></div>
      <div class="gauge-label">分</div>
      <p style="margin-top:12px;font-size:14px;font-weight:500;">${S.finalScore>=80?'优秀！你已掌握AI核心应用能力':S.finalScore>=60?'良好！继续练习可进一步提升':'需要加强，建议重新学习重点课程'}</p>
    </div>`;

  // Show correct answers for choice questions
  html += `<div class="mt-3"><p style="font-weight:600;font-size:14px;margin-bottom:10px;">答案解析</p>`;
  questions.forEach((q, i) => {
    if (q.type === 'choice') {
      const userAns = S.finalAnswers[i];
      const correct = userAns === q.ans;
      html += `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;">
        <span style="color:${correct?'var(--green)':'var(--red)'};font-weight:600;">${correct?'✓':'✗'}</span> ${i+1}. ${q.q}
        <span style="display:block;margin-top:4px;color:var(--text2);">正确答案：${String.fromCharCode(65+q.ans)}. ${cleanOpt(q.opts[q.ans])} — ${q.explain||''}</span></div>`;
    } else {
      const hasAnswer = S.finalSubjAnswers[i] && S.finalSubjAnswers[i].trim();
      html += `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px;">
        <span style="color:${hasAnswer?'var(--green)':'var(--red)'};font-weight:600;">${hasAnswer?'✓ 已作答':'✗ 未作答'}</span> ${i+1}. ${q.q}
        <span style="display:block;margin-top:4px;color:var(--text2);">评分要点：${(q.keyPoints||[]).join(' | ')}</span></div>`;
    }
  });
  html += `</div>`;

  html += `<div class="text-center mt-3" style="display:flex;gap:10px;justify-content:center;">
      <button class="btn btn-outline" data-action="goDashboard">返回学习</button>
      <button class="btn btn-outline" data-action="startFinalQuiz">重新测验</button>
      <button class="btn btn-primary" data-action="saveAndFinish">保存并完成</button>
    </div>`;
  return html;
}

// ---- ADMIN ----
// ==================== #2/#3/#4 后端地基：本地优先 + 可切换云端 ====================
// 设计约定：所有新模块（访问日志 / 用户反馈 / 产品需求 / 销售陪跑方案）统一走 DB 抽象层。
// 当前 adapter = localStorage（离线可用、零依赖）；未来接入 Supabase / 云数据库时，
// 只需实现同签名 API（all / get / put / del / clear，可返回 Promise）并替换实现，
// 上层业务与 UI 代码零改动。
// ---- 云端后端配置（Supabase）：留空/未连则自动降级为纯本地，上层零改动 ----
// 优先级：localStorage('aidax_cloud') > window.AIDAX_CONFIG（代码内注入）。管理员可在后台「云端数据同步」面板填写并保存。
window.AIDAX_CONFIG = window.AIDAX_CONFIG || { supabaseUrl: 'https://nyqiwjwzbpnepamldqto.supabase.co', supabaseAnonKey: 'sb_publishable_rnBBDPdiDI5vnc9IEaTP6g_1ZyxJjHI', seatPriceCents: 39900, seatPeriodDays: 365 };

// ---- 云端同步 outbox：依赖/网络未就绪时缓存待同步操作，连接恢复后自动补推 ----
function outboxPush(c, op, item){
  try {
    var q = JSON.parse(localStorage.getItem('aidax_outbox') || '[]');
    q.push({ c: c, op: op, item: item });
    localStorage.setItem('aidax_outbox', JSON.stringify(q));
  } catch(e){}
}
function outboxFlush(){
  var cl = sbClient(); if (!cl) return;
  var q = [];
  try { q = JSON.parse(localStorage.getItem('aidax_outbox') || '[]'); } catch(e){}
  if (!q.length) return;
  localStorage.removeItem('aidax_outbox'); // 先清，避免重复补推
  q.forEach(function(job){
    try {
      if (job.op === 'upsert') cl.from(job.c).upsert({ id: job.item.id, doc: job.item }, { onConflict: 'id' })
        .then(function(){}).catch(function(){ outboxPush(job.c, job.op, job.item); }); // 失败回流入队
      else if (job.op === 'delete') cl.from(job.c).delete().eq('id', job.item.id)
        .then(function(){}).catch(function(){ outboxPush(job.c, job.op, job.item); });
    } catch(e){ outboxPush(job.c, job.op, job.item); }
  });
}

const DB = {
  mode: 'local',
  _key: function(c){ return 'aidax_' + c; },
  all: function(c){
    try { return JSON.parse(localStorage.getItem(this._key(c)) || '[]'); } catch(e){ return []; }
  },
  get: function(c, id){
    var l = this.all(c);
    for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i];
    return null;
  },
  put: function(c, item){
    var list = this.all(c), i = -1;
    for (var k = 0; k < list.length; k++) { if (list[k].id === item.id) { i = k; break; } }
    if (i >= 0) list[i] = item; else list.push(item);
    try { localStorage.setItem(this._key(c), JSON.stringify(list)); }
    catch(e){
      // 配额不足：优先丢弃体积最大的媒体字段，保住文字信息
      if (item.media) {
        delete item.media; item._mediaDropped = true;
        try { localStorage.setItem(this._key(c), JSON.stringify(list)); showToast('存储空间不足：媒体已丢弃，文字已保存'); return item; } catch(e2){}
      }
      showToast('存储空间不足，本次未保存');
    }
    this._sync(c, 'upsert', item);
    return item;
  },
  del: function(c, id){
    var list = this.all(c).filter(function(x){ return x.id !== id; });
    try { localStorage.setItem(this._key(c), JSON.stringify(list)); } catch(e){}
    this._sync(c, 'delete', { id: id });
    return list;
  },
  clear: function(c){ try { localStorage.removeItem(this._key(c)); } catch(e){} }, // clear 仅清本地，避免误删云端全表
  // ---- 云端同步（本地优先 + 异步镜像，失败静默降级本地）----
  _sync: function(c, op, item){
    var cl = sbClient(); // 若本次调用才完成依赖初始化，会顺带补推既有 outbox
    if (cl) {
      try {
        if (op === 'upsert') {
          cl.from(c).upsert({ id: item.id, doc: item }, { onConflict: 'id' })
            .then(function(){}).catch(function(){ outboxPush(c, op, item); }); // 网络抖动：回流入队，连接恢复后补推
        } else if (op === 'delete') {
          cl.from(c).delete().eq('id', item.id).then(function(){}).catch(function(){});
        }
        return;
      } catch(e){}
    }
    outboxPush(c, op, item); // 依赖未就绪或调用失败：入队，连接恢复后自动补推，避免游客提交静默丢失
  },
  hydrate: function(cb){
    var cl = sbClient(); if (!cl) { cb && cb(); return; }
    var cols = ['access_log','feedback','requirements','sales_plans','sales_leads','cases','quiz_results','quiz_cycles','custom_banks','companies','users'];
    var done = 0;
    cols.forEach(function(c){
      cl.from(c).select('*').then(function(res){
        if (res.data) {
          var map = {}, local = DB.all(c);
          local.forEach(function(x){ if (x && x.id) map[x.id] = x; });
          res.data.forEach(function(x){ if (x && x.id) map[x.id] = x.doc; });
          localStorage.setItem(DB._key(c), JSON.stringify(Object.keys(map).map(function(k){ return map[k]; })));
        }
      }).catch(function(){}).finally(function(){ done++; if (done === cols.length) cb && cb(); });
    });
  }
};

// 读取云端配置（localStorage 优先，便于后台免改码配置）
function cloudConfig(){
  try { var s = JSON.parse(localStorage.getItem('aidax_cloud') || 'null'); if (s && s.supabaseUrl && s.supabaseAnonKey) return s; } catch(e){}
  var cfg = (typeof window !== 'undefined' && window.AIDAX_CONFIG) || {};
  if (cfg.supabaseUrl && cfg.supabaseAnonKey) return cfg;
  return null;
}
// 懒加载 Supabase 客户端（配置缺失/网络不可达时返回 null → 纯本地）
// 注意：仅在「已成功建连」时缓存客户端；若 supabase 尚在延迟加载（window.supabase 未定义），
// 本次返回 null 但不写死，下次 supabase 就绪后（__aidaxCloudReady / 下次调用）可重建——
// 避免首屏过早调用把 null 永久缓存，导致云端从此再也连不上、outbox 永不补推。
var _sbClient = undefined; // undefined=未初始化（可重试）；null=明确不可用；object=已建连
function sbClient(){
  if (_sbClient && typeof _sbClient.from === 'function') return _sbClient;
  if (_sbClient === null) return null;
  var cfg = cloudConfig();
  if (cfg && typeof window.supabase !== 'undefined') {
    try {
      // v75c：优先用登录后签发的租户 JWT（由 Postgres mint_token RPC 签发）；无或过期则回退 anon
      var jwt = (typeof S !== 'undefined' && S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 12*3600*1000)) ? S._cloudJwt : null; // v268: JWT 12h
      // v134：apikey 只能是 anon/publishable key（网关只认这一把），租户 JWT 只能放 Authorization 头。
      // 旧写法把 JWT 当第二个参数传给 createClient → supabase-js 把 JWT 同时当 apikey，
      // 网关直接 401，带权限的读取全部失败：管理员后台因此永远只看到本地缓存（=看不到反馈）。
      if (jwt) {
        _sbClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
          global: { headers: { Authorization: 'Bearer ' + jwt } },
          auth: { persistSession: false, autoRefreshToken: false }
        });
      } else {
        _sbClient = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey);
      }
      DB.mode = 'cloud'; outboxFlush(); return _sbClient;
    }
    catch(e){ _sbClient = null; return null; }
  }
  return null; // supabase 延迟加载中：本次不建连，留待其就绪后触发
}

// v75b：登录后向 Edge Function(mint-token) 换取租户 JWT；失败则清空、回退 anon（不影响现有云同步）
S.mintCloudToken = function(meta, cb){
  cb = cb || function(){};
  try {
    var cfg = cloudConfig();
    if (!cfg || !cfg.supabaseUrl) { cb(); return; }
    var fnUrl = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/mint_token'; // v75c：改为 Postgres 内 mint_token RPC（密钥存私有 schema，免 Edge Function Secret 配置）
    var m = meta || {};
    var body = {
      p_type: m.type, p_loginId: m.loginId, p_password: m.password,
      p_company: m.company, p_phone: m.phone, p_owner: currentOwnerKey()
    };
    // v134：形参名必须全小写 p_companyid —— PostgREST 按形参名精确匹配，写成 p_companyId
    // 会直接 404 PGRST202（函数找不到），于是所有登录都签不到 JWT、只能以 anon 身份读表，
    // RLS 一行不放 → 管理员后台反馈恒为 0 条。空值不传，避免多余匹配。
    if (m.companyId) body.p_companyid = m.companyId;
    fetch(fnUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'apikey': cfg.supabaseAnonKey, 'Authorization': 'Bearer ' + cfg.supabaseAnonKey },
      body: JSON.stringify(body)
    }).then(function(r){ return r.json(); }).then(function(j){
      if (j && j.jwt) {
        S._cloudJwt = j.jwt; S._cloudJwtAt = Date.now();
        localStorage.setItem('aidax_cloud_jwt', j.jwt);
        localStorage.setItem('aidax_cloud_jwt_at', String(S._cloudJwtAt));
        // JWT 换了 key，旧的 client 缓存失效，下次 sbClient 重建
        _sbClient = undefined;
        cb(j);
        // v134：拿到租户 JWT 后立刻用它重拉一次云端。
        // 此前只在登录前用 anon key 拉过（RLS 一行不放），登录后不重拉，
        // 管理员/企业账号必须手动点「刷新云端」才看得到反馈与线索。
        setTimeout(function(){ try { if (sbClient()) bootCloud(); } catch(e){} }, 0);
      } else {
        // v134：重签失败别顺手清掉仍然有效的旧令牌。管理员/企业/注册用户重签要密码，
        // 密码不落地 → 无密码重签必然失败，一清就把刚拿到的权限丢了，后台随即读不到反馈。
        var _keep = S._cloudJwt && (Date.now() - (S._cloudJwtAt || 0) < 12*3600*1000); // v268: 重签失败保留到 exp
        if (!_keep) { S._cloudJwt = null; localStorage.removeItem('aidax_cloud_jwt'); }
        cb();
      }
    }).catch(function(){ S._cloudJwt = null; localStorage.removeItem('aidax_cloud_jwt'); cb(); });
  } catch(e){ S._cloudJwt = null; cb(); }
};
// v274：登录凭证滑动续期 —— 用旧 JWT 调 aidax_renew_token 换一枚新 12h 令牌（服务端验签 + 沿用身份 claims）。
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
    var fnUrl = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/aidax_renew_token';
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

// 员工档案云端镜像（S.employees 本地优先 + 异步同步；id 为 upsert 主键）
function cloudPushEmployee(emp){
  var cl = sbClient(); if (!cl || !emp || !emp.id) return;
  cl.from('employees').upsert({ id: emp.id, doc: emp }, { onConflict: 'id' }).then(function(){}).catch(function(){});
}
function cloudHydrateEmployees(cb){
  var cl = sbClient(); if (!cl) { cb && cb(); return; }
  cl.from('employees').select('*').then(function(res){
    if (res.data && res.data.length) {
      var map = {};
      var _s = getSessionSafe(), _own = currentOwnerKey();
      var _wide = (_s.role === 'admin' || _s.role === 'ent');   // 只有管理端需要看别人的档案
      S.employees.forEach(function(e){ if (e && e.id) map[e.id] = e; });
      res.data.forEach(function(x){
        if (!x || !x.id || !x.doc) return;
        // v162：普通学员只收自己的档案。原来无过滤全量灌进本机，
        // 配合「认领老数据」就把别人的进度/成绩带进了新账号。
        if (!_wide && _own && (x.doc.ownerKey || '') !== _own) return;
        if (!_wide && !_own) return;
        map[x.id] = x.doc;
      });
      S.employees = Object.keys(map).map(function(k){ return map[k]; });
      localStorage.setItem('ai_training_employees', JSON.stringify(S.employees));
      // v74：云端拉回后再次收敛（普通账号只留自己的，别人的移入 hidden 暂存）
      scopeLocalEmployees();
    }
  }).catch(function(){}).finally(function(){ cb && cb(); });
}
// 应用启动：未配置云端则静默跳过；配置了则从云端拉取跨设备数据（仅本地读，渲染即时）
function bootCloud(){
  if (!sbClient()) return;
  DB.hydrate(function(){ cloudHydrateEmployees(function(){ S.companies = DB.all('companies'); S.users = DB.all('users'); if (S.view === 'admin') render(); }); });
}

function uid(p){ return (p||'') + Date.now().toString(36) + Math.random().toString(36).slice(2,7); }

// v140：题干渲染 —— 情景描述与提问合并为一个题干块。
// 旧版把情景做成灰底独立块（蓝色小字）、提问另起一行单独加粗，视觉上像两段无关内容，
// 学员容易只看下面那句问句就作答。合并后连续阅读，视觉权重一致。
function stemHtml(ctx, question) {
  var c = ctx ? String(ctx).trim() : '';
  if (!c) return '<div class="quiz-question">' + question + '</div>';
  return '<div class="quiz-stem">'
    + '<span class="quiz-stem-ctx">' + c + '</span> '
    + '<span class="quiz-stem-q">' + question + '</span>'
    + '</div>';
}

function showToast(msg){
  var t = document.getElementById('toastBox');
  if (!t) { t = document.createElement('div'); t.id = 'toastBox'; t.className = 'toast'; document.body.appendChild(t); }
  t.textContent = msg; t.classList.add('show');
  clearTimeout(t._t); t._t = setTimeout(function(){ t.classList.remove('show'); }, 2400);
}

function fmtTs(ts){
  var d = new Date(ts);
  function p(n){ return n < 10 ? '0' + n : '' + n; }
  return p(d.getMonth()+1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

var VIEW_LABEL = {role:'场景/岗位选择', quiz:'测评', results:'能力结果', dashboard:'学习仪表盘',
  course:'课程学习', task:'任务提交', questmap:'闯关地图', quest:'闯关练习', final:'终极测验',
  admin:'管理后台', map:'学习地图', schedule:'学习计划', account:'账号资料'};
var FB_TYPE = {text:{n:'文字',i:'✍️'}, image:{n:'截图',i:'🖼️'}, audio:{n:'语音',i:'🎙️'}, video:{n:'录屏',i:'🎬'}};
var FB_STATUS = {new:'待处理', triaged:'处理中', done:'已解决'};
var FB_SEV = {high:'高', mid:'中', low:'低'};
// ===== 反馈产品分类与需求分析引擎（PM 级） =====
// 产品分类：缺陷 / 功能建议 / 体验问题 / 其他（与 FB_TYPE 录入形态区分）
var FB_CAT = {
  bug:  {n:'功能缺陷', i:'🐞', d:'功能异常、报错、崩溃、数据错误'},
  feat: {n:'功能建议', i:'💡', d:'新功能、能力增强、用户明确期望但缺失'},
  ux:   {n:'体验问题', i:'😣', d:'操作繁琐、找不到入口、卡顿、文案歧义、视觉不适'},
  other:{n:'其他',     i:'💬', d:'咨询、赞美、无法归入以上三类'}
};
// 主题聚类词表：反馈归入「问题域」，便于 PM 归并同类诉求
var FB_TOPICS = [
  {k:'登录与账号', kw:['登录','账号','密码','注册','验证码','企业','游客','身份','权限','管理员']},
  {k:'测评与题目', kw:['测评','题目','测验','考试','答题','选项','得分','雷达','自适应','试卷','能力']},
  {k:'课程与学习', kw:['课程','学习','视频','关卡','陪练','知识点','课件','任务','内容','作业']},
  {k:'反馈与提交', kw:['反馈','提交','上传','截图','语音','录屏','附件','气泡','描述']},
  {k:'性能与稳定', kw:['卡','慢','崩','闪退','白屏','加载','超时','响应','性能','掉线']},
  {k:'界面与体验', kw:['界面','页面','布局','样式','颜色','图标','按钮','导航','菜单','字体','适配','手机','移动端','pc','居中','遮挡']},
  {k:'数据与同步', kw:['同步','云端','数据','保存','丢失','存储','缓存','本地','刷新']},
  {k:'管理后台', kw:['后台','管理','看板','汇总','统计','分析','员工','报表']}
];
function classifyFeedback(text){
  text = (text || '') + '';
  var s = {bug:0, feat:0, ux:0};
  ['报错','错误','崩','闪退','打不开','无法','不能','失效','白屏','卡死','异常','乱码','丢失','失败','不对','重复','bug','404','无反应','没反应','提示错误'].forEach(function(w){ if(text.indexOf(w)>=0) s.bug++; });
  ['希望','建议','增加','添加','支持','期待','想要','最好能','能否','能不能','希望有','上新','拓展','能不能加','应该提供','缺少','没有','需要','功能'].forEach(function(w){ if(text.indexOf(w)>=0) s.feat++; });
  ['太慢','太卡','卡顿','找不到','难找','复杂','繁琐','麻烦','看不懂','不清楚','不明显','丑','难用','体验','布局','样式','太小','太大','遮挡','误触','引导','提示不清','别扭','绕','步骤多','点不到'].forEach(function(w){ if(text.indexOf(w)>=0) s.ux++; });
  var best='other', bn=0;
  ['bug','feat','ux'].forEach(function(c){ if(s[c]>bn){ bn=s[c]; best=c; } });
  return best;
}
function topicOfFeedback(f){
  var text = (f.text || '') + ' ' + (f.page || '');
  // 页面 → 主题优先映射（反馈发生在某页面，大概率属于该域）
  var PAGE_TOPIC = {
    '登录':'登录与账号','login':'登录与账号',
    '测评':'测评与题目','能力结果':'测评与题目','终极测验':'测评与题目','quiz':'测评与题目','results':'测评与题目',
    '课程学习':'课程与学习','学习地图':'课程与学习','闯关地图':'课程与学习','闯关练习':'课程与学习','任务提交':'课程与学习',
    'course':'课程与学习','map':'课程与学习','quest':'课程与学习','questmap':'课程与学习','task':'课程与学习',
    '管理后台':'管理后台','admin':'管理后台',
    '场景/岗位选择':'反馈与提交','role':'反馈与提交'
  };
  var best=null, bn=-1;
  FB_TOPICS.forEach(function(t){
    var n = (PAGE_TOPIC[f.page] === t.k) ? 5 : 0; // 页面命中给强权重
    t.kw.forEach(function(w){ if(text.indexOf(w)>=0) n++; });
    if(n>bn){ bn=n; best=t.k; }
  });
  return best || (f.page || '未分类页面');
}
function sevNum(s){ return s==='high'?3 : s==='low'?1 : 2; }
function rootHypothesis(e){
  if(e.domCat==='bug')  return '「'+e.topic+'」在部分路径/数据组合下未正确处理，触发异常或错误结果；需结合代表反馈复现并定位代码分支。';
  if(e.domCat==='feat') return '「'+e.topic+'」场景用户有明确诉求但产品未覆盖，属能力缺口；建议明确用户故事与验收标准后排入迭代。';
  if(e.domCat==='ux')   return '「'+e.topic+'」交互/信息架构/视觉未贴合用户心智，导致操作成本高或理解偏差；建议还原用户路径后优化。';
  return '「'+e.topic+'」收到多条反馈，性质待人工甄别，建议结合原文判断是否归并为缺陷或需求。';
}
function solutionTemplate(e){
  if(e.domCat==='bug')  return '① 复现代表路径 → ② 定位根因（前端/接口/数据）→ ③ 修复并补回归用例 → ④ 灰度验证后全量。';
  if(e.domCat==='feat') return '① 写用户故事与验收标准 → ② 评估工作量与依赖 → ③ 排期开发 → ④ 上线后回收使用数据。';
  if(e.domCat==='ux')   return '① 还原用户操作路径 → ② 优化交互/文案/布局（可出原型）→ ③ 小范围可用性验证 → ④ 全量并监控指标。';
  return '先人工定性，再按对应类型推进。';
}
// 核心：把一批反馈转成 PM 需求分析
function analyzeFeedback(items){
  var catCount = {bug:0, feat:0, ux:0, other:0};
  items.forEach(function(f){ f._cat = f.cat || classifyFeedback(f.text); catCount[f._cat]++; });
  var groups = {};
  items.forEach(function(f){ var t = topicOfFeedback(f); (groups[t] = groups[t] || []).push(f); });
  var epics = Object.keys(groups).map(function(t){
    var ms = groups[t], catMix={bug:0,feat:0,ux:0,other:0}, sevMix={high:0,mid:0,low:0};
    var pages={}, inds={}, comps={}, sevScore=0, quotes=[];
    ms.forEach(function(f){
      catMix[f._cat]++; sevMix[f.sev||'mid']++;
      pages[f.page||'—']=1; if(f.industry) inds[f.industry]=1; if(f.company) comps[f.company]=1;
      sevScore += sevNum(f.sev);
      quotes.push({sev:f.sev||'mid', text:f.text||'（无文字，见附件）', user:f.user||''});
    });
    quotes.sort(function(a,b){ return sevNum(b.sev)-sevNum(a.sev); });
    var reach = Object.keys(pages).length + Object.keys(inds).length*0.5 + Object.keys(comps).length*0.5;
    var freq = ms.length;
    var score = Math.round(freq * sevScore * (1 + reach) * 10) / 10;
    var dom='other', dn=0; Object.keys(catMix).forEach(function(c){ if(catMix[c]>dn){ dn=catMix[c]; dom=c; } });
    var hasHigh = sevMix.high>0, moscow, rank;
    if((hasHigh && freq>=2) || (reach>=3 && freq>=2) || freq>=4){ moscow='P0'; rank=0; }
    else if(freq>=2 || sevScore>=4){ moscow='P1'; rank=1; }
    else if(sevMix.low>0 && freq===1){ moscow='P3'; rank=3; }
    else { moscow='P2'; rank=2; }
    return { topic:t, members:ms.map(function(f){ return f.id; }), count:freq, catMix:catMix, sevMix:sevMix,
      domCat:dom, pages:Object.keys(pages), industries:Object.keys(inds), companies:Object.keys(comps),
      reach:Math.round(reach*10)/10, sevScore:sevScore, score:score, moscow:moscow, rank:rank,
      quotes:quotes.slice(0,3) };
  });
  epics.sort(function(a,b){ return (a.rank-b.rank) || (b.score-a.score); });
  epics.forEach(function(e){ e.root = rootHypothesis(e); e.solution = solutionTemplate(e); });
  return { catCount:catCount, total:items.length, epics:epics,
    doNow:epics.filter(function(e){ return e.moscow==='P0'||e.moscow==='P1'; }),
    later:epics.filter(function(e){ return e.moscow==='P2'||e.moscow==='P3'; }) };
}
function buildReqMarkdown(A, title, recLine){
  var L = [];
  L.push('# ' + title);
  L.push('');
  L.push('> 样本 ' + A.total + ' 条 · 分类：' + Object.keys(A.catCount).filter(function(c){return A.catCount[c];}).map(function(c){return FB_CAT[c].i+FB_CAT[c].n+' '+A.catCount[c];}).join(' / '));
  L.push('');
  L.push('## 一、数据概览');
  L.push('- 样本量：' + A.total + ' 条');
  L.push('- 缺陷 ' + A.catCount.bug + ' / 功能建议 ' + A.catCount.feat + ' / 体验问题 ' + A.catCount.ux + ' / 其他 ' + A.catCount.other);
  L.push('- 归并主题数：' + A.epics.length + ' 个');
  L.push('');
  L.push('## 二、需求主题与优先级（P0→P3）');
  A.epics.forEach(function(e){
    L.push('');
    L.push('### [' + e.moscow + '] ' + e.topic + '（频次 ' + e.count + ' / 主导 ' + FB_CAT[e.domCat].n + ' / 评分 ' + e.score + '）');
    L.push('- 分类构成：' + Object.keys(e.catMix).filter(function(c){return e.catMix[c];}).map(function(c){return FB_CAT[c].n+' '+e.catMix[c];}).join('、'));
    L.push('- 影响面：页面【' + e.pages.join('、') + '】' + (e.industries.length?' · 行业【'+e.industries.join('、')+'】':'') + (e.companies.length?' · 企业【'+e.companies.join('、')+'】':''));
    L.push('- 代表原声：');
    e.quotes.forEach(function(q){ L.push('  - [' + FB_SEV[q.sev] + '] ' + q.text); });
    L.push('- 根因假设：' + e.root);
    L.push('- 建议方案：' + e.solution);
  });
  L.push('');
  L.push('## 三、迭代建议');
  L.push('- 本迭代优先：' + (A.doNow.length ? A.doNow.map(function(e){return e.topic+'('+e.moscow+')';}).join('、') : '无高优项'));
  L.push('- 后续需求池：' + (A.later.length ? A.later.map(function(e){return e.topic+'('+e.moscow+')';}).join('、') : '无'));
  L.push('');
  L.push('> ' + recLine);
  return L.join('\n');
}

// ---- 访问日志（#2 看板「访问情况」数据源）----
var _accessThrottle = {};
function recordAccess(view){
  if (!view) return;
  try {
    var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
    var user = session.user || '游客';
    var now = Date.now();
    if (view !== 'login') {
      var key = user + '|' + view;
      if (_accessThrottle[key] && now - _accessThrottle[key] < 10*60*1000) return; // 同一人同页面 10 分钟内只记一次
      _accessThrottle[key] = now;
    }
    var item = { id: uid('a_'), ts: now, user: user, name: session.name||'', company: session.company||'', phone: session.phone||'', role: S.role || '', industry: S.industry || '', view: view, loginType: session.loginType||'', verified: !!session.verified };
    // 游客阶段还没有租户 JWT，云端表 RLS 会直接拒（401/403），并在控制台刷红、进 outbox 反复重推。
    // 这类访问也进不了企业看板，所以先在本地记录，等登录拿到 JWT 后再走 DB.put 镜像上云。
    if (!S._cloudJwt) {
      var list = DB.all('access_log');
      list.push(item);
      try { localStorage.setItem(DB._key('access_log'), JSON.stringify(list)); } catch(e2){}
      return;
    }
    DB.put('access_log', item);
  } catch(e){}
}

// ---- 测评聚合（#3 行业 / 企业维度分析）----
// quizScores 兼容两种形态：v41 自适应为 {dimKey:0-4} 对象；旧版为按技能索引的数组
function dimScoresOf(e){
  var q = e.quizScores, out = {};
  if (!q) return out;
  if (Object.prototype.toString.call(q) === '[object Array]') {
    var r = ROLES[e.role];
    q.forEach(function(s, i){
      var dk = (r && r.dimKeys) ? r.dimKeys[i] : null;
      if (!dk) return;
      if (out[dk] == null) out[dk] = s; else out[dk] = Math.max(out[dk], s);
    });
  } else {
    Object.keys(q).forEach(function(dk){ if (AI_DIMS[dk]) out[dk] = q[dk]; });
  }
  return out;
}

function aggregateBy(keyFn, list){
  var src = list || teamEmployees(), map = {}; // v74：管理端聚合按账号可见范围（管理员=全部；企业账号=本企业）
  src.forEach(function(e){
    var k = keyFn(e) || '未填写';
    if (!map[k]) map[k] = {key:k, n:0, completed:0, scores:[], dimSum:{}, dimN:{}, roles:{}, courses:0};
    var g = map[k];
    g.n++;
    g.roles[e.role] = (g.roles[e.role] || 0) + 1;
    g.courses += (e.doneCourses || 0);
    if (e.finalScore != null) { g.completed++; g.scores.push(e.finalScore); }
    var ds = dimScoresOf(e);
    Object.keys(ds).forEach(function(dk){
      g.dimSum[dk] = (g.dimSum[dk] || 0) + ds[dk];
      g.dimN[dk] = (g.dimN[dk] || 0) + 1;
    });
  });
  var arr = Object.keys(map).map(function(k){ return map[k]; });
  arr.forEach(function(g){
    g.avg = g.scores.length ? Math.round(g.scores.reduce(function(a,b){ return a+b; }, 0) / g.scores.length) : null;
    g.rate = g.n ? Math.round(g.completed / g.n * 100) : 0;
    g.dimAvg = {};
    Object.keys(g.dimSum).forEach(function(dk){ g.dimAvg[dk] = g.dimSum[dk] / g.dimN[dk]; });
    g.weak = Object.keys(g.dimAvg).sort(function(a,b){ return g.dimAvg[a] - g.dimAvg[b]; }).slice(0, 3);
  });
  return arr.sort(function(a,b){ return b.n - a.n; });
}

function scoreColor(pct){ return pct >= 70 ? 'var(--green)' : pct >= 45 ? 'var(--amber)' : 'var(--red)'; }

function dimBarsHtml(dimAvg){
  var html = '<div class="dim-bars">';
  Object.keys(AI_DIMS).forEach(function(dk){
    var v = dimAvg ? dimAvg[dk] : null;
    var pct = (v == null) ? 0 : Math.round(v / 4 * 100);
    var color = scoreColor(pct);
    html += '<div class="dim-bar"><span class="db-name">' + AI_DIMS[dk].icon + ' ' + AI_DIMS[dk].short + '</span>'
          + '<span class="db-track"><span class="db-fill" style="width:' + pct + '%;background:' + color + '"></span></span>'
          + '<span class="db-val" style="color:' + (v == null ? 'var(--text3)' : color) + '">' + (v == null ? '—' : pct) + '</span></div>';
  });
  return html + '</div>';
}

// ---- #4 销售：培训陪跑方案生成 ----
function buildSalesPlan(o){
  var ind = INDUSTRIES[o.industry] || {name:o.industry, desc:''};
  // v154：历史记录里可能是旧岗位 id（ops/sales/fin/po），显示按「新岗位名（原细分）」，
  // 读课程按归一后的 id，保证老报告不出现「岗位 ops / 课表为空」。
  var _rid = resolveRole(o.role);
  var role = ROLES[_rid] || {name: roleLabel(o.role), skills:[]};
  var _roleName = roleLabel(o.role);
  var groups = aggregateBy(function(e){ return e.industry; });
  var g = null;
  groups.forEach(function(x){ if (x.key === o.industry) g = x; });
  var clist = COURSES[_rid + '_' + o.industry] || COURSES[o.industry + '_' + _rid] || COURSES[_rid] || [];
  var weak = (g && g.weak && g.weak.length) ? g.weak : [];
  var weakNames = weak.map(function(d){ return AI_DIMS[d].name; });
  if (!weakNames.length) { // 无实测数据时用岗位能力基线兜底
    var w = BASE_ROLE_WEIGHTS[_rid] || {};
    weakNames = Object.keys(w).sort(function(a,b){ return w[a] - w[b]; }).slice(0, 2).map(function(k){ return AI_DIMS[k].name; });
  }
  function dimOf(cid){
    var base = cid.indexOf('_') >= 0 ? cid.split('_').pop() : cid;
    return COURSE_SKILL_MAP[base] || COURSE_SKILL_MAP[cid] || 'general';
  }
  var sorted = clist.slice().sort(function(a,b){
    var wa = weak.indexOf(dimOf(a.id)), wb = weak.indexOf(dimOf(b.id));
    return (wa < 0 ? 99 : wa) - (wb < 0 ? 99 : wb);
  });
  var pick = sorted.slice(0, Math.min(5, sorted.length));
  var wks = Math.max(2, o.weeks || 4);
  var midEnd = Math.max(2, Math.round(wks / 2));
  var t = [];
  t.push('# ' + ind.name + ' × ' + _roleName + ' 岗位 · AI 能力训战陪跑方案');
  t.push('> 规模 ' + o.size + ' 人 ｜ 周期 ' + wks + ' 周 ｜ 生成于 ' + fmtTs(Date.now()));
  t.push('');
  t.push('## 一、现状诊断' + (g ? '（基于本地 ' + g.n + ' 条实测数据）' : '（暂无实测数据，按岗位基线推断）'));
  if (g) {
    t.push('- 已参训 ' + g.n + ' 人，测评完成率 ' + g.rate + '%，平均成绩 ' + (g.avg == null ? '—' : g.avg) + ' 分');
    t.push('- 能力短板（全员均值最低）：' + weakNames.join('、'));
    t.push('- 累计完成课程 ' + g.courses + ' 门');
  } else {
    t.push('- 该行业暂无学员测评数据，建议先组织 ' + o.size + ' 人完成「AI 基础素养 + 岗位自适应」双测评');
    t.push('- 按岗位能力基线，重点攻坚方向预判为：' + weakNames.join('、'));
  }
  t.push('');
  t.push('## 二、培养目标与验收标准');
  t.push('- 全员完成双测评，形成个人 8 维能力画像与短板清单');
  t.push('- 短板维度平均等级提升 ≥ 1 级（0-4 级标尺）');
  t.push('- 每人产出 ≥ 1 个可复用的岗位 AI 工作流（提示词 / 智能体 / 自动化）');
  t.push('- 终极测验通过率 ≥ 80%，平均分 ≥ 75');
  t.push('');
  t.push('## 三、' + wks + ' 周陪跑路径');
  t.push('- 第 1 周｜测评定级：全员完成 AI 基础素养卷 + 岗位自适应测评，输出团队能力热力图');
  t.push('- 第 2-' + midEnd + ' 周｜必修攻坚：按短板维度推送必修课，闯关模式通关（概念→步骤→案例→WorkBuddy 实操）');
  t.push('- 第 ' + (midEnd + 1) + '-' + Math.max(midEnd + 1, wks - 1) + ' 周｜场景陪练：以' + ind.name + '真实业务场景做 WorkBuddy 实操，助教点评与迭代');
  t.push('- 第 ' + wks + ' 周｜成果验收：终极测验 + 产出物答辩，沉淀企业提示词库与案例集');
  t.push('');
  t.push('## 四、推荐课程清单（按短板维度排序）');
  pick.forEach(function(c, i){
    var d = AI_DIMS[dimOf(c.id)];
    t.push('- ' + (i + 1) + '. ' + (c.title || c.id) + '（主维度：' + (d ? d.name : '综合') + '）');
  });
  t.push('');
  t.push('## 五、服务节奏与交付物');
  t.push('- 周会：每周 1 次 60 分钟线上复盘（数据看板 + 答疑）');
  t.push('- 陪跑：企业微信群内随时提问，24h 内响应');
  t.push('- 交付：个人能力报告 / 团队能力热力图 / 企业提示词库 / 优秀案例集 / 结营证书');
  t.push('');
  t.push('## 六、数据看板（管理员可持续追踪）');
  t.push('- 访问与活跃：管理后台「总览」查看今日 / 累计访问与活跃学员');
  t.push('- 考试进度：按行业 / 按企业查看完成率与平均分');
  t.push('- 反馈闭环：学员提交的问题自动汇总为产品迭代需求');
  var meta = {
    weakDims: weak.slice(),
    weakDimNames: weakNames.slice(),
    recommendedCourseIds: pick.map(function(c){ return c.id; }),
    recommendedCourseTitles: pick.map(function(c){ return c.title || c.id; }),
    hasData: !!g, size: o.size, weeks: wks
  };
  return { text: t.join('\n'), meta: meta };
}

function planToHtml(txt){
  var out = [], inUl = false;
  txt.split('\n').forEach(function(line){
    var s = escapeHtml(line);
    function closeUl(){ if (inUl) { out.push('</ul>'); inUl = false; } }
    if (s.indexOf('# ') === 0) { closeUl(); out.push('<div class="pb-h">' + s.slice(2) + '</div>'); }
    else if (s.indexOf('## ') === 0) { closeUl(); out.push('<h3>' + s.slice(3) + '</h3>'); }
    else if (s.indexOf('&gt; ') === 0) { closeUl(); out.push('<div class="pb-tip">' + s.slice(5) + '</div>'); }
    else if (s.indexOf('- ') === 0) { if (!inUl) { out.push('<ul>'); inUl = true; } out.push('<li>' + s.slice(2) + '</li>'); }
    else if (s.trim() === '') { closeUl(); out.push('<div style="height:6px"></div>'); }
    else { closeUl(); out.push('<div>' + s + '</div>'); }
  });
  if (inUl) out.push('</ul>');
  return out.join('');
}

// ---- #2 反馈气泡：提交与汇总 ----
var _fbRec = null, _fbStream = null, _fbChunks = [];

function fbModalHtml(){
  var type = S._fbType || 'text';
  var sev = S._fbSev || 'mid';
  var media = S._fbMedia || {};
  var html = '<div class="fb-head"><span style="font-size:20px">🐞</span><h3>提交问题反馈</h3>'
           + '<button class="fb-close" onclick="S.fbClose()">×</button></div><div class="fb-body">';
  html += '<div class="fb-type-grid">';
  Object.keys(FB_TYPE).forEach(function(k){
    html += '<button class="fb-type ' + (type === k ? 'active' : '') + '" onclick="S.fbSetType(\'' + k + '\')">'
          + '<span class="ft-ico">' + FB_TYPE[k].i + '</span>' + FB_TYPE[k].n + '</button>';
  });
  html += '</div>';
  html += '<div id="fbEditor" class="fb-editor" contenteditable="true" data-ph="遇到什么问题？可直接 Ctrl/⌘+V 粘贴截图，文字与截图自由混排描述…"></div>';
  html += '<div class="fb-paste-tip">💡 支持直接粘贴截图（Ctrl/⌘+V）或拖拽图片到上方输入框，文字与截图可图文混编</div>';
  html += '<div class="fb-media-row">';
  html += '<button class="fb-media-btn" onclick="document.getElementById(\'fbImg\').click()">🖼️ 上传截图</button>';
  html += '<button class="fb-media-btn' + (_fbRec && _fbRec.state === 'recording' ? ' recording' : '') + '" onclick="S.fbToggleRec()">' + (_fbRec && _fbRec.state === 'recording' ? '⏹ 停止录音' : '🎙️ 录制语音') + '</button>';
  html += '<button class="fb-media-btn" onclick="document.getElementById(\'fbVid\').click()">🎬 上传录屏</button>';
  html += '</div>';
  html += '<input type="file" id="fbImg" accept="image/*" style="display:none" onchange="S.fbPickMedia(event,\'image\')">';
  html += '<input type="file" id="fbAud" accept="audio/*" style="display:none" onchange="S.fbPickMedia(event,\'audio\')">';
  html += '<input type="file" id="fbVid" accept="video/*" style="display:none" onchange="S.fbPickMedia(event,\'video\')">';
  var hasMedia = media.image || media.audio || media.video;
  html += '<div class="fb-preview' + (hasMedia ? ' show' : '') + '">';
  if (media.image) html += '<img src="' + media.image + '" alt="截图">';
  if (media.audio) html += '<audio class="fb-audio" src="' + media.audio + '" controls style="margin-top:8px"></audio>';
  if (media.video) html += '<video src="' + media.video + '" controls style="margin-top:8px"></video>';
  if (hasMedia) html += '<div style="margin-top:8px"><button class="chip" onclick="S.fbClearMedia()">移除附件</button></div>';
  html += '</div>';
  html += '<div class="sev-row"><span class="sev-lbl">严重程度</span>';
  Object.keys(FB_SEV).forEach(function(k){
    html += '<button class="chip ' + (sev === k ? 'active' : '') + '" onclick="S.fbSev(\'' + k + '\')">' + FB_SEV[k] + '</button>';
  });
  html += '</div>';
  var fcat = S._fbCat || '';
  html += '<div class="sev-row"><span class="sev-lbl">反馈类型</span>';
  Object.keys(FB_CAT).forEach(function(k){
    html += '<button class="chip ' + (fcat === k ? 'active' : '') + '" onclick="S.fbSetCat(\'' + k + '\')">' + FB_CAT[k].i + FB_CAT[k].n + '</button>';
  });
  html += '</div>';
  html += '<p style="font-size:11.5px;color:var(--text3);margin-top:12px">当前页面：' + (VIEW_LABEL[S.view] || S.view || '—') + '（自动附带，便于定位）</p>';
  html += '</div><div class="fb-foot">'
        + '<button class="btn btn-outline" style="flex:1" onclick="S.fbClose()">取消</button>'
        + '<button class="btn btn-primary" style="flex:1" onclick="S.fbSubmit()">提交反馈</button></div>';
  return html;
}

function fbRenderInner(){
  var m = document.getElementById('fbModalInner');
  if (m) m.innerHTML = fbModalHtml();
  var ed = document.getElementById('fbEditor');
  if (ed) {
    ed.innerHTML = S._fbHtml || '';
    ed.addEventListener('paste', handleFbPaste);
    ed.addEventListener('dragover', function(e){ e.preventDefault(); ed.style.borderColor = 'var(--blue)'; });
    ed.addEventListener('dragleave', function(e){ ed.style.borderColor = ''; });
    ed.addEventListener('drop', handleFbDrop);
  }
}
// 把当前编辑器内容（纯文本 + 内联图片 dataURL）存入 S，供重渲染恢复与提交提取
function fbSaveEditor(){
  var ed = document.getElementById('fbEditor'); if (!ed) return;
  S._fbText = (ed.innerText || '').replace(/ /g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  S._fbImages = Array.prototype.slice.call(ed.querySelectorAll('img')).map(function(img){ return img.getAttribute('src'); }).filter(Boolean);
  S._fbHtml = ed.innerHTML;
}
function fbInsertImgAtCaret(ed, src){
  ed.focus();
  var img = document.createElement('img');
  img.src = src; img.className = 'fb-inline-img'; img.alt = '截图';
  var sel = window.getSelection();
  if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) {
    var range = sel.getRangeAt(0); range.deleteContents();
    range.insertNode(img);
    var sp = document.createTextNode(' '); img.after(sp);
    var nr = document.createRange(); nr.setStartAfter(sp); nr.collapse(true);
    sel.removeAllRanges(); sel.addRange(nr);
  } else {
    ed.appendChild(img); ed.appendChild(document.createTextNode(' '));
  }
  fbSaveEditor();
}
function handleFbPaste(e){
  var items = (e.clipboardData && e.clipboardData.items) || [];
  var imgItem = null;
  for (var i = 0; i < items.length; i++) { if (items[i].type && items[i].type.indexOf('image') === 0) { imgItem = items[i]; break; } }
  if (!imgItem) return; // 非图片（如纯文本）放行默认粘贴
  e.preventDefault();
  var file = imgItem.getAsFile(); if (!file) return;
  fbReadImage(file, function(dataUrl){
    var ed = document.getElementById('fbEditor'); if (!ed) return;
    fbInsertImgAtCaret(ed, dataUrl); showToast('已粘贴截图');
  });
}
function handleFbDrop(e){
  var files = (e.dataTransfer && e.dataTransfer.files) || [];
  var hasImg = false;
  for (var i = 0; i < files.length; i++) { if (files[i].type && files[i].type.indexOf('image') === 0) { hasImg = true; break; } }
  if (!hasImg) return; // 放行非图片拖拽（如文字）
  e.preventDefault();
  var ed = document.getElementById('fbEditor'); if (!ed) return;
  ed.style.borderColor = '';
  for (var j = 0; j < files.length; j++) {
    if (files[j].type && files[j].type.indexOf('image') === 0) {
      (function(f){ fbReadImage(f, function(dataUrl){ fbInsertImgAtCaret(ed, dataUrl); showToast('已插入图片'); }); })(files[j]);
    }
  }
}

S.fbOpen = function(){
  if (!S._fbType) S._fbType = 'text';
  if (!S._fbSev) S._fbSev = 'mid';
  if (!S._fbMedia) S._fbMedia = {};
  fbRenderInner();
  document.getElementById('fbModal').classList.add('show');
};
S.fbClose = function(){
  document.getElementById('fbModal').classList.remove('show');
  if (_fbRec && _fbRec.state !== 'inactive') { try { _fbRec.stop(); } catch(e){} }
};
S.fbSetType = function(t){ fbSaveEditor(); S._fbType = t; fbRenderInner(); };
S.fbSev = function(v){ fbSaveEditor(); S._fbSev = v; fbRenderInner(); };
S.fbSetCat = function(c){ fbSaveEditor(); S._fbCat = c; fbRenderInner(); };
S.fbClearMedia = function(){ S._fbMedia = {}; fbRenderInner(); };

function fbReadImage(file, cb){
  var fr = new FileReader();
  fr.onload = function(){
    var img = new Image();
    img.onload = function(){
      try {
        var max = 900, w = img.width, h = img.height;
        if (w > max) { h = Math.round(h * max / w); w = max; }
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
        cb(cv.toDataURL('image/jpeg', 0.75));
      } catch(e){ cb(fr.result); }
    };
    img.onerror = function(){ cb(fr.result); };
    img.src = fr.result;
  };
  fr.readAsDataURL(file);
}

S.fbPickMedia = function(ev, kind){
  var f = ev.target.files && ev.target.files[0];
  if (!f) return;
  if (!S._fbMedia) S._fbMedia = {};
  function done(dataUrl){
    S._fbMedia[kind] = dataUrl;
    S._fbType = kind;
    fbRenderInner();
    showToast('已附加' + (FB_TYPE[kind] ? FB_TYPE[kind].n : '文件'));
  }
  if (kind === 'image') { fbReadImage(f, done); }
  else {
    var fr = new FileReader();
    fr.onload = function(){ done(fr.result); };
    fr.readAsDataURL(f);
  }
  ev.target.value = '';
};

S.fbToggleRec = function(){
  if (_fbRec && _fbRec.state === 'recording') { try { _fbRec.stop(); } catch(e){} return; }
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
    showToast('当前环境不支持录音，请改用上传文件');
    document.getElementById('fbAud').click();
    return;
  }
  navigator.mediaDevices.getUserMedia({audio:true}).then(function(stream){
    _fbStream = stream; _fbChunks = [];
    try { _fbRec = new MediaRecorder(stream); } catch(e){ showToast('浏览器不支持录音'); return; }
    _fbRec.ondataavailable = function(e){ if (e.data && e.data.size) _fbChunks.push(e.data); };
    _fbRec.onstop = function(){
      if (_fbStream) { _fbStream.getTracks().forEach(function(t){ t.stop(); }); _fbStream = null; }
      if (!_fbChunks.length) { fbRenderInner(); return; }
      var blob = new Blob(_fbChunks, {type:'audio/webm'});
      var fr = new FileReader();
      fr.onload = function(){
        if (!S._fbMedia) S._fbMedia = {};
        S._fbMedia.audio = fr.result; S._fbType = 'audio';
        fbRenderInner(); showToast('录音已附加');
      };
      fr.readAsDataURL(blob);
    };
    _fbRec.start(); fbRenderInner(); showToast('开始录音…');
  }).catch(function(){ showToast('麦克风不可用，请改用上传文件'); document.getElementById('fbAud').click(); });
};

S.fbSubmit = function(){
  fbSaveEditor();
  var text = S._fbText || '';
  var imgs = S._fbImages || [];
  var media = S._fbMedia || {};
  if (!text && !imgs.length && !media.audio && !media.video) { showToast('请填写描述或粘贴/附加截图'); return; }
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  var type = imgs.length ? 'image' : (media.audio ? 'audio' : (media.video ? 'video' : 'text'));
  var cat = S._fbCat || classifyFeedback(text); // 用户自选优先，否则关键词分类
  DB.put('feedback', {
    id: uid('f_'), ts: Date.now(),
    user: session.user || '游客', role: session.role || '', company: session.company || '',
    type: type, sev: S._fbSev || 'mid', cat: cat,
    text: text, images: imgs, media: media, ownerKey: currentOwnerKey(), // v75b：服务端按 ownerKey 隔离
    page: VIEW_LABEL[S.view] || S.view || '', industry: S.industry || '',
    status: 'new'
  });
  S._fbText = ''; S._fbImages = []; S._fbHtml = ''; S._fbMedia = {}; S._fbType = 'text'; S._fbSev = 'mid'; S._fbCat = '';
  S.fbClose();
  if (sbClient()) showToast('反馈已提交，感谢！');
  else showToast('已保存到本地，联网后将自动同步到后台');
  if (S.view === 'admin') render();
};

// ---- 反馈管理（管理员）----
S.fbToggleSel = function(id){
  if (!S._fbSel) S._fbSel = {};
  S._fbSel[id] = !S._fbSel[id];
  if (S.view === 'admin') render(); // 仅在后台视图重渲染，避免侵入学员侧渲染状态
};
// 汇总为产品需求（PM 级）：分类 → 聚类 → 根因/方案 → 优先级 → 迭代建议
S.fbAggregate = function(){
  var sel = S._fbSel || {};
  var ids = Object.keys(sel).filter(function(k){ return sel[k]; });
  if (!ids.length) { showToast('请先勾选要汇总的反馈'); return; }
  var items = DB.all('feedback').filter(function(f){ return ids.indexOf(f.id) >= 0; });
  if (!items.length) { showToast('未找到对应反馈'); return; }
  var A = analyzeFeedback(items);
  var catLine = Object.keys(A.catCount).filter(function(c){ return A.catCount[c]; })
    .map(function(c){ return FB_CAT[c].i + FB_CAT[c].n + ' ' + A.catCount[c]; }).join('，');
  var title = '用户反馈需求分析 · ' + new Date().toLocaleDateString('zh-CN') + '（' + A.total + ' 条 / ' + catLine + '）';
  var recLine = A.doNow.length
    ? ('建议本迭代优先处理 ' + A.doNow.length + ' 个主题：' + A.doNow.map(function(e){ return e.topic + '(' + e.moscow + ')'; }).join('、') + '。')
    : '本批反馈暂无高优项，建议纳入常规需求池评估。';
  var md = buildReqMarkdown(A, title, recLine);
  DB.put('requirements', {
    id: uid('r_'), ts: Date.now(), title: title,
    desc: md, analysis: A, src: ids, status: 'todo', rec: recLine,
    company: (items[0] && items[0].company) || getSessionSafe().company || ''
  });
  items.forEach(function(f){ f.status = 'triaged'; DB.put('feedback', f); });
  S._fbSel = {};
  showToast('已生成 PM 需求分析（' + A.epics.length + ' 个主题 / ' + A.total + ' 条反馈）');
  if (S.view === 'admin') render();
};
// 复制需求文档（markdown）到剪贴板
S.reqCopy = function(id){
  var r = DB.get('requirements', id); if (!r) return;
  var txt = r.desc || '';
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt);
    else {
      var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta);
      ta.select(); document.execCommand('copy'); document.body.removeChild(ta);
    }
    showToast('需求文档已复制，可粘贴到 PRD / 飞书 / 企微');
  } catch(e){ showToast('复制失败，请手动选择文本'); }
};
S.fbStatus = function(id, st){
  var f = DB.get('feedback', id);
  if (f) { f.status = st; DB.put('feedback', f); if (S.view === 'admin') render(); }
};
S.fbRefresh = function(){
  var cl = sbClient();
  if (!cl) { showToast('云端未连接，无法拉取'); return; }
  showToast('正在从云端拉取最新反馈…');
  DB.hydrate(function(){ render(); showToast('已刷新'); });
};
S.fbDelete = function(id){ DB.del('feedback', id); if (S.view === 'admin') render(); };
S.reqStatus = function(id, st){
  var r = DB.get('requirements', id);
  if (r) { r.status = st; DB.put('requirements', r); if (S.view === 'admin') render(); }
};

// ---- 销售陪跑方案动作 ----
S.genSalesPlan = function(){
  var ind = document.getElementById('spInd').value;
  var role = document.getElementById('spRole').value;
  var size = parseInt(document.getElementById('spSize').value) || 20;
  var weeks = parseInt(document.getElementById('spWeeks').value) || 4;
  S._spForm = {industry:ind, role:role, size:size, weeks:weeks};
  var res = buildSalesPlan({industry:ind, role:role, size:size, weeks:weeks});
  S._spPlan = res.text;
  var planId = uid('p_');
  // v183：补租户隔离键，配合 sales_plans 写谓词收紧（aidax_writable 要求 company 或 ownerKey 命中）
  var _spSess = getSessionSafe();
  DB.put('sales_plans', {id:planId, ts:Date.now(), industry:ind, role:role, size:size, weeks:weeks, plan:res.text,
    company: (_spSess.companyId || _spSess.company || ''), ownerKey: currentOwnerKey()});
  // P1-5：生成同时沉淀结构化商机线索进 CRM（AIDAX 自带轻量线索库；可导出交付起点课堂销售系统）
  var estLicense = size * seatPriceYuan();
  var sess = getSessionSafe();
  var owner = (sess && (sess.name || sess.company)) || currentOwnerKey();
  // S1-1：线索 doc 必须带隔离键（company / ownerKey），与 JWT claims 对齐——
  // 否则新的写谓词 aidax_writable 会把学习者写入的线索拒掉（旧谓词靠空 company 误放）。
  var leadCompany = (sess && (sess.companyId || sess.company)) || '';
  var leadOwnerKey = currentOwnerKey();
  var leadId = uid('lead_');
  DB.put('sales_leads', {
    id: leadId, ts: Date.now(), planId: planId,
    industry: ind, role: role, size: size, weeks: weeks,
    weakDims: res.meta.weakDims, weakDimNames: res.meta.weakDimNames,
    recommendedCourseIds: res.meta.recommendedCourseIds,
    recommendedCourseTitles: res.meta.recommendedCourseTitles,
    hasData: res.meta.hasData,
    estSeats: size, estLicenseYuan: estLicense, amount: estLicense,
    status: 'new', source: '陪跑方案生成器', owner: owner, note: '',
    company: leadCompany, ownerKey: leadOwnerKey,
    planText: res.text
  });
  S._spLeadId = leadId; S._spLeadEst = estLicense;
  showToast('方案已生成，并已沉淀为商机线索（预估授权费 ¥' + estLicense + '）');
  if (S.view === 'admin') render();
};
S.copyPlan = function(){
  if (!S._spPlan) return;
  var ta = document.createElement('textarea');
  ta.value = S._spPlan; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); showToast('已复制到剪贴板'); } catch(e){ showToast('复制失败，请手动选择'); }
  document.body.removeChild(ta);
};
S.downloadPlan = function(){
  if (!S._spPlan) return;
  var blob = new Blob([S._spPlan], {type:'text/plain;charset=utf-8'});
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AI陪跑方案_' + fmtTs(Date.now()).replace(/[-: ]/g,'') + '.txt';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
};

// ---- P1-5 商机线索（陪跑方案生成器沉淀的结构化线索，进 AIDAX 自带线索库 / 可导出交付起点课堂销售系统）----
S.goLeads = function(){ S.adminTab = 'leads'; S._leadViewId = null; render(); };
S.leadView = function(id){ S._leadViewId = id; if (S.view === 'admin') render(); };
S.leadClose = function(){ S._leadViewId = null; if (S.view === 'admin') render(); };
S.leadFilter = function(st){ S._leadFilter = st; if (S.view === 'admin') render(); };
S.leadSetStatus = function(id, st){
  var l = DB.get('sales_leads', id); if (!l) return;
  l.status = st; DB.put('sales_leads', l);
  if (S.view === 'admin') render();
};
S.leadSetNote = function(id){
  var l = DB.get('sales_leads', id); if (!l) return;
  l.note = (document.getElementById('leadNote') || {}).value || '';
  DB.put('sales_leads', l); showToast('备注已保存');
  if (S.view === 'admin') render();
};
S.copyPlanText = function(id){
  var l = DB.get('sales_leads', id); if (!l || !l.planText) return;
  var ta = document.createElement('textarea'); ta.value = l.planText; document.body.appendChild(ta); ta.select();
  try { document.execCommand('copy'); showToast('方案已复制'); } catch(e){ showToast('复制失败'); }
  document.body.removeChild(ta);
};
S.downloadLeadPlan = function(id){
  var l = DB.get('sales_leads', id); if (!l || !l.planText) return;
  var blob = new Blob([l.planText], {type:'text/plain;charset=utf-8'});
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'AI陪跑方案_' + fmtTs(l.ts).replace(/[-: ]/g,'') + '.txt';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
};
function csvCell(v){ v = v == null ? '' : String(v); return '"' + v.replace(/"/g,'""') + '"'; }
S.leadExportCsv = function(){
  var all = DB.all('sales_leads');
  var rows = [['生成时间','行业','岗位','参训人数','周期(周)','短板维度','推荐课程数','预估席位','预估授权费(¥)','商机金额(¥)','状态','来源','负责人','备注']];
  var ST = {new:'新建',contacted:'已联系',won:'已转化',lost:'已丢单'};
  all.forEach(function(l){
    rows.push([
      fmtTs(l.ts),
      (INDUSTRIES[l.industry] && INDUSTRIES[l.industry].name) || l.industry,
      (ROLES[l.role] && ROLES[l.role].name) || l.role,
      l.size, l.weeks, (l.weakDimNames||[]).join('、'), (l.recommendedCourseIds||[]).length,
      l.estSeats, l.estLicenseYuan||0, l.amount||0,
      ST[l.status]||l.status, l.source||'', l.owner||'', l.note||''
    ]);
  });
  var csv = rows.map(function(r){ return r.map(csvCell).join(','); }).join('\r\n');
  var blob = new Blob(['﻿'+csv], {type:'text/csv;charset=utf-8'});
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_商机线索_' + fmtTs(Date.now()).replace(/[-: ]/g,'') + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出 ' + all.length + ' 条线索 CSV');
};
S.leadExportJson = function(){
  var all = DB.all('sales_leads');
  var blob = new Blob([JSON.stringify(all, null, 2)], {type:'application/json'});
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_商机线索_' + fmtTs(Date.now()).replace(/[-: ]/g,'') + '.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出 ' + all.length + ' 条线索 JSON');
};

// v137：高危动作（会写云端）加二次确认，避免误点污染客户看板
S.seedDemoData = function(){
  showConfirm({
    title: '生成演示数据',
    msg: '将写入 <b>40 条</b>演示学员档案 + <b>60 条</b>访问日志。<br>'
       + (DB.mode === 'cloud' ? '<b style="color:#ef4444">当前已连接云端，这些假数据会同步写入云端</b>：' : '当前为本地模式，只写本机 localStorage：')
       + '对外演示后请自行清理，不要留在客户看板里。',
    okText: '确认生成',
    danger: DB.mode === 'cloud',
    onOk: function(){ S._seedDemoDataRaw(); }
  });
};

// ---- 演示数据（便于本地验证分析看板）----
S._seedDemoDataRaw = function(){
  var inds = Object.keys(INDUSTRIES), roles = Object.keys(ROLES);
  var companies = ['某头部家电制造集团','某城市商业银行','某新能源车企','某快消集团','某零售连锁集团'];
  var surnames = ['张','李','王','刘','陈','杨','赵','黄','周','吴'];
  for (var i = 0; i < 40; i++) {
    var dimScores = {};
    Object.keys(AI_DIMS).forEach(function(dk){ dimScores[dk] = Math.floor(Math.random() * 5); });
    var vals = Object.keys(dimScores).map(function(k){ return dimScores[k]; });
    var overall = Math.round(vals.reduce(function(a,b){ return a+b; }, 0) / vals.length / 4 * 100);
    S.employees.push({
      name: surnames[i % surnames.length] + '学员' + (i + 1),
      role: roles[i % roles.length], industry: inds[i % inds.length],
      company: companies[i % companies.length],
      date: fmtTs(Date.now() - Math.floor(Math.random() * 30) * 86400000),
      quizScores: dimScores, courseProgress: {}, questProg: {},
      finalScore: overall, doneCourses: Math.floor(Math.random() * 4)
    });
  }
  for (var j = 0; j < 60; j++) {
    DB.put('access_log', {
      id: uid('a_'), ts: Date.now() - Math.floor(Math.random() * 14) * 86400000,
      user: surnames[j % surnames.length] + '学员' + ((j % 40) + 1),
      role: roles[j % roles.length], industry: inds[j % inds.length],
      view: ['role','quiz','results','dashboard','course','final'][j % 6]
    });
  }
  saveEmployees();
  showToast('已生成 40 条演示学员数据 + 60 条访问日志');
  if (S.view === 'admin') render();
};

function renderAdminSubscription(){
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  var isAdmin = session.role === 'admin';
  var list = (S.companies||[]).slice();
  if (!isAdmin && session.companyId) list = list.filter(function(c){ return c.id === session.companyId; });
  var price = seatPriceYuan(), days = seatPeriodDays();
  var html = '<div class="card slide-up">';
  html += '<div class="section-title"><span class="st-ico">💳</span>订阅 / 席位管理</div>';
  html += '<div style="background:var(--bg2);border:1px solid var(--border);border-radius:10px;padding:12px 14px;margin-bottom:14px;font-size:13px;color:var(--text2);line-height:1.8">'
    + '套餐：<b>¥'+price+' / 人 / 年</b>（'+days+' 天）· 按席位计费，线下合同 + 对公转账，后台手动开通与续费（v1 不接支付网关）。'
    + (isAdmin ? ' 在下方为各企业设置授权席位与有效期。' : ' 如需增购席位或续费，请联系平台运营。')
    + '</div>';
  if (!list.length) { html += '<p style="color:var(--text3);text-align:center;padding:20px">暂无企业账号</p>'; }
  else {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
      + '<th>企业</th><th>启用</th><th>授权状态</th><th>已用/总席位</th><th>有效期（起~止）</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function(c){
      var cap = seatCapacity(c);
      var usedStr = cap.unlimited ? (cap.used + ' / 不限') : (cap.used + ' / ' + cap.total);
      var overWarn = (!cap.unlimited && cap.used > cap.total) ? ' <span style="color:var(--red)">（超 '+(cap.used-cap.total)+'）</span>' : '';
      var ena = (c.active === false) ? '<span style="color:var(--red)">停用</span>' : '<span style="color:var(--green)">启用</span>';
      var lic = licenseBadge(c);
      var seatCell, startCell, endCell;
      if (isAdmin) {
        seatCell = '<input id="seat_'+c.id+'" value="'+(cap.total||'')+'" placeholder="不限" style="width:62px;padding:5px 7px;border:1px solid var(--border);border-radius:6px;font-size:13px">';
        startCell = '<input id="ls_'+c.id+'" value="'+(c.licenseStart||'')+'" type="date" style="padding:5px 7px;border:1px solid var(--border);border-radius:6px;font-size:13px">';
        endCell = '<input id="le_'+c.id+'" value="'+(c.licenseEnd||'')+'" type="date" style="padding:5px 7px;border:1px solid var(--border);border-radius:6px;font-size:13px">';
      } else {
        seatCell = cap.unlimited ? '不限' : (''+(cap.total));
        startCell = c.licenseStart || '—';
        endCell = c.licenseEnd || '—';
      }
      html += '<tr><td>'+escapeHtml(c.name)+'</td><td>'+ena+'</td><td>'+lic+'</td><td>'+usedStr+overWarn+'</td>'
        + '<td>'+startCell+'<br>'+endCell+'</td>'
        + '<td style="white-space:nowrap">';
      if (isAdmin) {
        html += '<button class="btn btn-sm btn-primary" data-action="seatSave" data-id="'+c.id+'">保存</button> '
          + '<button class="btn btn-sm btn-outline" data-action="seatRenew" data-id="'+c.id+'">续费'+days+'天</button> '
          + '<button class="btn btn-sm btn-outline" data-action="seatToggle" data-id="'+c.id+'">'+(c.seatStatus==='paused'?'恢复':'暂停')+'</button>';
      } else {
        html += '<span style="color:var(--text3)">请联系运营增购/续费</span>';
      }
      html += '</td></tr>';
    });
    html += '</tbody></table></div>';
    if (isAdmin) html += '<p style="color:var(--text3);font-size:12px;margin-top:10px">提示：席位填 0 或留空 = 不限；已用超过总数的企业会标红，新学员将无法绑定该企业，但存量学员不受影响。</p>';
  }
  html += '</div>';
  return html;
}

// ==================== 管理后台（#2 看板 / #3 分析 / #4 方案）====================
S.adminSetTab = function(t){ S.adminTab = t; render(); };
S.quizRefresh = function(){ S._quizStats = undefined; render(); };


// ==================== v137 管理后台：分组导航 + 通用组件 ====================
// 背景：14 个 tab 平铺成一行会换行成两行、长短参差、找不着东西。
// 改为「5 个一级分组 + 组内子 tab」，并按角色过滤；待办数字直接标在导航上。
var ADMIN_NAV = [
  { g:'概览', ico:'📊', tabs:[['overview','总览']] },
  { g:'分析', ico:'📈', tabs:[['industry','行业分析'],['company','企业分析'],['quiz','测评分析'],['learnboard','学习看板'],['conv','转化漏斗']] },
  { g:'客户', ico:'🎯', tabs:[['leads','商机线索'],['cases','案例库'],['sales','销售方案']] },
  { g:'运营', ico:'🛠️', tabs:[['feedback','反馈汇总'],['logs','访问日志'],['report','企业报告'],['roi','ROI 报告']] },
  { g:'设置', ico:'⚙️', tabs:[['companies','企业管理'],['subscription','订阅/席位'],['invites','邀请码'],['bank','企业题库']] }
];
// 仅平台管理员可见的页（企业管理员看会空/越权）
var ADMIN_ONLY_TABS = { companies:1, quiz:1, leads:1, cases:1, invites:1, conv:1 };

function adminIsAdmin(){ try { return getSessionSafe().role === 'admin'; } catch(e) { return false; } }
function adminNavVisible(isAdmin){
  return ADMIN_NAV.map(function(g){
    return { g:g.g, ico:g.ico, tabs:g.tabs.filter(function(t){ return isAdmin || !ADMIN_ONLY_TABS[t[0]]; }) };
  }).filter(function(g){ return g.tabs.length > 0; });
}
function adminGroupOfTab(tab){
  for (var i=0;i<ADMIN_NAV.length;i++){
    var ts = ADMIN_NAV[i].tabs;
    for (var j=0;j<ts.length;j++) if (ts[j][0] === tab) return ADMIN_NAV[i].g;
  }
  return '概览';
}
// 导航上的待办角标：只统计「真的等人处理」的，不统计总条数（总条数会一直涨，失去提示意义）
function adminBadgeOf(tab, isAdmin){
  try {
    if (tab === 'feedback') {
      var fs = DB.all('feedback');
      if (!isAdmin) { var co = (getSessionSafe().company || ''); fs = fs.filter(function(f){ return (f.company||'') === co; }); }
      return fs.filter(function(f){ return (f.status || 'new') === 'new'; }).length;
    }
    if (tab === 'leads' && isAdmin) {
      return DB.all('sales_leads').filter(function(x){ return !x.stage || x.stage === 'new'; }).length;
    }
  } catch(e) {}
  return 0;
}
function adminPersistTab(tab){
  try { localStorage.setItem('aidax_admin_tab', tab); } catch(e) {}
}
function renderAdminTabs(isAdmin, curTab){
  var nav = adminNavVisible(isAdmin);
  if (!nav.length) return '';
  var curG = adminGroupOfTab(curTab);
  var grp = nav.filter(function(g){ return g.g === curG; })[0] || nav[0];
  var has = grp.tabs.some(function(t){ return t[0] === curTab; });
  var active = has ? curTab : grp.tabs[0][0];
  var h = '<div class="adm-seg">';
  nav.forEach(function(g){
    var badge = g.tabs.reduce(function(s,t){ return s + adminBadgeOf(t[0], isAdmin); }, 0);
    h += '<button class="adm-seg-btn' + (g.g === grp.g ? ' active' : '') + '" data-action="admGroup" data-val="' + g.g + '">'
      + '<span class="asb-ico">' + g.ico + '</span>' + g.g
      + (badge ? '<span class="asb-badge">' + badge + '</span>' : '')
      + '</button>';
  });
  h += '</div>';
  // 组内只有一个页时（如「概览」），二级栏没必要占一整行
  if (grp.tabs.length > 1) {
    h += '<div class="adm-sub">';
    grp.tabs.forEach(function(t){
      var b = adminBadgeOf(t[0], isAdmin);
      h += '<button class="adm-sub-btn' + (t[0] === active ? ' active' : '') + '" data-action="admTab" data-val="' + t[0] + '">'
        + t[1] + (b ? '<i>' + b + '</i>' : '') + '</button>';
    });
    h += '</div>';
  } else {
    h += '<div style="height:14px"></div>';
  }
  return { html:h, tab:active };
}

// ---- CSV 导出（统一走这里，带 BOM 防 Excel 中文乱码）----
function csvDownload(name, rows){
  if (!rows || rows.length < 2) { showToast('没有可导出的数据'); return; }
  function cell(v){ v = (v == null ? '' : String(v)); return '"' + v.replace(/"/g, '""') + '"'; }
  var text = rows.map(function(r){ return r.map(cell).join(','); }).join('\r\n');
  try {
    var blob = new Blob(['\ufeff' + text], { type:'text/csv;charset=utf-8;' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url; a.download = name; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(url); if (a.parentNode) a.parentNode.removeChild(a); }, 1000);
    showToast('已导出 ' + (rows.length - 1) + ' 行 → ' + name);
  } catch(e) { showToast('导出失败：' + (e && e.message ? e.message : e)); }
}

// ---- 分页（状态存 S._pg_<key>，返回当前页切片区间 + 页码条 HTML）----
function admPage(key, total, per){
  per = per || 30;
  var pages = Math.max(1, Math.ceil(total / per));
  var cur = Math.min(pages, Math.max(1, parseInt(S['_pg_' + key]) || 1));
  S['_pg_' + key] = cur;
  var h = '';
  if (pages > 1) {
    h = '<div class="adm-pager">'
      + '<button class="pg-btn" data-action="admPageGo" data-key="' + key + '" data-val="' + (cur - 1) + '"' + (cur <= 1 ? ' disabled' : '') + '>上一页</button>'
      + '<span class="pg-info">第 ' + cur + ' / ' + pages + ' 页 · 共 ' + total + ' 条</span>'
      + '<button class="pg-btn" data-action="admPageGo" data-key="' + key + '" data-val="' + (cur + 1) + '"' + (cur >= pages ? ' disabled' : '') + '>下一页</button>'
      + '</div>';
  } else if (total > 0) {
    h = '<div class="adm-pager"><span class="pg-info">共 ' + total + ' 条</span></div>';
  }
  return { from:(cur - 1) * per, to:cur * per, cur:cur, pages:pages, per:per, html:h };
}

// ---- 筛选条（关键词 + 下拉；回车即搜）----
function admEnter(e, key){
  if (e && e.key === 'Enter') {
    var b = document.querySelector('[data-action="admFilter"][data-key="' + key + '"]');
    if (b) b.click();
  }
}
function admBar(key, opts){
  opts = opts || {};
  S._af = S._af || {};
  var cur = S._af[key] || {};
  var h = '<div class="adm-bar">';
  h += '<input class="adm-inp" id="adm-q-' + key + '" placeholder="' + (opts.ph || '搜索…') + '"'
     + ' value="' + escapeHtml(cur.q || '') + '" onkeydown="admEnter(event,\'' + key + '\')">';
  (opts.selects || []).forEach(function(s){
    h += '<select class="adm-sel" data-af="' + key + '" data-f="' + s.f + '">';
    s.opts.forEach(function(o){
      h += '<option value="' + escapeHtml(o[0]) + '"' + (String(cur[s.f] == null ? '' : cur[s.f]) === String(o[0]) ? ' selected' : '') + '>' + escapeHtml(o[1]) + '</option>';
    });
    h += '</select>';
  });
  h += '<button class="btn btn-sm btn-primary" data-action="admFilter" data-key="' + key + '">搜索</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="admFilterClear" data-key="' + key + '">重置</button>';
  h += (opts.extra || '');
  h += '</div>';
  return h;
}
// 通用文本匹配（多字段包含，大小写不敏感）
function admHit(q, fields){
  if (!q) return true;
  q = String(q).toLowerCase();
  for (var i=0;i<fields.length;i++){
    if (String(fields[i] == null ? '' : fields[i]).toLowerCase().indexOf(q) >= 0) return true;
  }
  return false;
}
// 统一空态（图标 + 标题 + 说明 + 可选操作）
function admEmpty(ico, title, desc, extra){
  return '<div class="adm-empty"><div class="ae-ico">' + ico + '</div><div class="ae-t">' + title + '</div>'
    + (desc ? '<div class="ae-d">' + desc + '</div>' : '') + (extra || '') + '</div>';
}

// ---- 后台通用交互入口（避免往大 switch 里塞十几个 case）----
S.admAction = function(action, el){
  var key = el.getAttribute('data-key') || '';
  var val = el.getAttribute('data-val') || '';
  var id  = el.getAttribute('data-id') || '';
  function keepRender(){ S._keepScroll = window.scrollY || document.documentElement.scrollTop || 0; render(); }

  if (action === 'admGroup') {
    var nav = adminNavVisible(adminIsAdmin());
    var g = nav.filter(function(x){ return x.g === val; })[0];
    if (g && g.tabs.length) { S.adminTab = g.tabs[0][0]; adminPersistTab(S.adminTab); keepRender(); }
    return;
  }
  if (action === 'admTab') { S.adminTab = val; adminPersistTab(val); if (val === 'conv' && typeof S.convLoad === 'function') { S.convLoad(); return; } keepRender(); return; }
  if (action === 'admPageGo') { S['_pg_' + key] = Math.max(1, parseInt(val) || 1); keepRender(); return; }
  if (action === 'admFilter') {
    var o = {};
    var q = document.getElementById('adm-q-' + key);
    if (q) o.q = q.value.trim();
    var sels = document.querySelectorAll('[data-af="' + key + '"]');
    for (var i=0;i<sels.length;i++) o[sels[i].getAttribute('data-f')] = sels[i].value;
    S._af = S._af || {}; S._af[key] = o; S['_pg_' + key] = 1;
    keepRender(); return;
  }
  if (action === 'admFilterClear') {
    S._af = S._af || {}; S._af[key] = {}; S['_pg_' + key] = 1;
    keepRender(); return;
  }
  // 多选：S._sel[key][id]
  if (action === 'admToggleSel') {
    S._sel = S._sel || {}; S._sel[key] = S._sel[key] || {};
    S._sel[key][id] = !S._sel[key][id];
    keepRender(); return;
  }
  if (action === 'admSelAll') {
    S._sel = S._sel || {}; S._sel[key] = S._sel[key] || {};
    var on = (val === '1');
    (S['_selPool_' + key] || []).forEach(function(x){ S._sel[key][x] = on; });
    keepRender(); return;
  }
  if (action === 'admCsv') { (S['_csv_' + key] || function(){ showToast('该页暂不支持导出'); })(); return; }
  if (action === 'admCleanTest') { S.admCleanTest(key); return; }
  if (action === 'admBulk') { S.admBulkDo(key, val); return; }
};

// 清理明显是测试/占位的脏数据：先给命中预览，确认后才删
S.admCleanTest = function(kind){
  var TEST_RE = /^(1+|a+|aaa+|test|测试|abc|xxx|1111|1234|请?忽略)/i;
  function dirty(v){
    v = String(v == null ? '' : v).trim();
    if (!v) return false;
    if (TEST_RE.test(v)) return true;
    if (v.replace(/[^\u4e00-\u9fa5a-z0-9]/gi, '').length <= 2) return true; // 「111」「aa」「。」这类
    return false;
  }
  var hits = [];
  if (kind === 'feedback') {
    DB.all('feedback').forEach(function(f){
      var badText = dirty(f.text);
      var badWho  = dirty(f.user) || dirty(f.org) || dirty(f.contact);
      if (badText || (badWho && String(f.text || '').length < 8)) hits.push(f);
    });
  }
  if (!hits.length) { showToast('没有检出测试数据'); return; }
  var preview = hits.slice(0, 5).map(function(f){ return '· ' + escapeHtml(String(f.text || '').slice(0, 18).replace(/\s+/g, ' ')); }).join('<br>');
  showConfirm({
    title: '清理测试数据',
    msg: '检出 <b>' + hits.length + '</b> 条疑似测试/占位内容，确认后永久删除：<br>' + preview
       + (hits.length > 5 ? '<br>…（仅预览前 5 条）' : ''),
    okText: '删除 ' + hits.length + ' 条',
    danger: true,
    onOk: function(){
      var n = 0;
      hits.forEach(function(f){ try { DB.del('feedback', f.id); n++; } catch(e) {} });
      S._fbSel = {}; S._sel = {};
      showToast('已删除 ' + n + ' 条测试数据');
      render();
    }
  });
};

function renderAdmin() {
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  var isAdmin = session.role === 'admin';
  // v137：记忆上次停留的页（刷新/返回后回到原处），首次进入默认总览
  if (!S.adminTab) {
    var last = '';
    try { last = localStorage.getItem('aidax_admin_tab') || ''; } catch(e) {}
    S.adminTab = last || 'overview';
  }
  var navInfo = renderAdminTabs(isAdmin, S.adminTab);
  if (navInfo && navInfo.tab !== S.adminTab) S.adminTab = navInfo.tab; // 角色无权访问该页时回落到组内第一页
  var html = headerHtml('管理员看板', isAdmin ? '平台管理员视角 · 团队AI学习全景' : '企业管理员视角 · 团队AI学习进度', true);
  html += (navInfo ? navInfo.html : '');
if (S.adminTab === 'industry') html += renderAdminIndustry();
  else if (S.adminTab === 'company') html += renderAdminCompany();
  else if (S.adminTab === 'learnboard') html += renderAdminLearnBoard(); else if (S.adminTab === 'conv') html += renderAdminConv();
  else if (S.adminTab === 'feedback') html += renderAdminFeedback();
  else if (S.adminTab === 'logs') html += renderAdminLogs();
  else if (S.adminTab === 'companies') html += renderAdminCompanies();
  else if (S.adminTab === 'sales') html += renderAdminSales();
  else if (S.adminTab === 'quiz') html += renderAdminQuiz();
  else if (S.adminTab === 'subscription') html += renderAdminSubscription();
  else if (S.adminTab === 'leads') html += renderAdminLeads();
  else if (S.adminTab === 'cases') html += renderAdminCases();
  else if (S.adminTab === 'invites') html += renderAdminInvites();
  else if (S.adminTab === 'bank') html += renderAdminBank();
  else if (S.adminTab === 'roi') html += renderAdminRoi();
  else if (S.adminTab === 'report') html += renderAdminReport();
  else html += renderAdminOverview(isAdmin);
  return html;
}

// v137：员工档案（ai_training_employees）只写学员本机 localStorage，从不上云。
// 管理员换台电脑登录就会看到「参训人数 0」——但访问日志是上云的，这里按人聚合出「活跃学员」兜底。
function activeLearnersFromLogs(logs){
  var map = {};
  (logs || []).forEach(function(l){
    var k = l.user || l.name || '';
    if (!k || k === '管理员') return;
    var g = map[k] || (map[k] = { name:k, company:'', role:'', industry:'', phone:'', n:0, last:0, views:{} });
    g.n++;
    if ((l.ts || 0) > g.last) g.last = l.ts || 0;
    if (l.company) g.company = l.company;
    if (l.role) g.role = l.role;
    if (l.industry) g.industry = l.industry;
    if (l.phone) g.phone = l.phone;
    if (l.view) g.views[l.view] = (g.views[l.view] || 0) + 1;
  });
  return Object.keys(map).map(function(k){ return map[k]; }).sort(function(a, b){ return b.last - a.last; });
}

function renderAdminOverview(isAdmin) {
  var all = teamEmployees(); // v74：管理员=全部；企业账号=仅本企业
  var total = all.length;
  var doneList = all.filter(function(e){ return e.finalScore != null; });
  var completed = doneList.length;
  var avgScore = completed > 0 ? Math.round(doneList.reduce(function(s,e){ return s + e.finalScore; }, 0) / completed) : 0;
  var rate = total ? Math.round(completed / total * 100) : 0;

  var logs = DB.all('access_log');
  // v137：企业管理员只能看本企业的访问数据（原来这里没过滤，会把全平台访问量露给租户）
  if (!isAdmin) {
    var _sess = getSessionSafe();
    var _co = _sess.company || '';
    logs = logs.filter(function(l){ return _co && l.company === _co; });
  }
  var todayStart = new Date(); todayStart.setHours(0,0,0,0);
  var weekStart = todayStart.getTime() - 6 * 86400000;
  var todayLogs = logs.filter(function(l){ return l.ts >= todayStart.getTime(); });
  var weekLogs = logs.filter(function(l){ return l.ts >= weekStart; });
  var uniq = {}; logs.forEach(function(l){ uniq[l.user] = 1; });
  var uniqCount = Object.keys(uniq).length;
  var recent = logs.slice().sort(function(a,b){ return b.ts - a.ts; }).slice(0, 6);

  var html = '';

  // ---------- ① 需要你处理（行动导向，置顶；没有待办就整块不出现）----------
  var todos = [];
  (function(){
    var _fs = DB.all('feedback').filter(function(f){ return (f.status || 'new') === 'new'; });
    if (!isAdmin) {
      var _c = getSessionSafe().company || '';
      _fs = _fs.filter(function(f){ return _c && f.company === _c; });
    }
    if (_fs.length) todos.push({ tab:'feedback', ico:'🐞', n:_fs.length, t:'条反馈待处理', d:'学员提交后还没人跟进，超过 3 天容易失去信任' });
  })();
  if (isAdmin) {
    var leadNew = DB.all('sales_leads').filter(function(l){ return !l.status || l.status === 'new'; });
    if (leadNew.length) todos.push({ tab:'leads', ico:'🎯', n:leadNew.length, t:'条线索待跟进', d:'生成陪跑方案后自动沉淀，尚未联系' });
    var overSeat = (S.companies || []).filter(function(c){ var cap = seatCapacity(c); return !cap.unlimited && cap.used > cap.total; });
    if (overSeat.length) todos.push({ tab:'subscription', ico:'🪑', n:overSeat.length, t:'家企业席位超限', d:'新学员已无法绑定，需要增购或调整' });
    var soon = (S.companies || []).filter(function(c){
      if (!c.licenseEnd || licenseState(c) !== 'active') return false;
      var days = Math.ceil((Date.parse(c.licenseEnd) - Date.now()) / 86400000);
      return days >= 0 && days <= 30;
    });
    if (soon.length) todos.push({ tab:'subscription', ico:'⏳', n:soon.length, t:'家企业 30 天内到期', d:'提前续费，别等学员登不上再补' });
  }
  if (todos.length) {
    html += '<div class="card slide-up" style="border-left:3px solid #ef4444">'
      + '<div class="section-title" style="margin-bottom:12px"><span class="st-ico">🔔</span>需要你处理</div>'
      + '<div style="display:flex;flex-wrap:wrap;gap:10px">';
    todos.forEach(function(t){
      html += '<button class="adm-todo" data-action="admTab" data-val="' + t.tab + '">'
        + '<span class="ato-ico">' + t.ico + '</span>'
        + '<span class="ato-main"><b>' + t.n + ' ' + t.t + '</b><i>' + t.d + '</i></span>'
        + '<span class="ato-go">→</span></button>';
    });
    html += '</div></div>';
  }

  // ---------- ② 学习与考试进度 ----------
  html += '<div class="card ' + (todos.length ? 'mt-3 ' : '') + 'slide-up">'
    + '<div class="section-title"><span class="st-ico">📊</span>学习与考试进度</div>'
    + '<div class="stat-grid">'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--blue);">' + total + '</div><div class="stat-label">参训人数</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--green);">' + completed + '</div><div class="stat-label">已完成测评</div></div>'
    + '<div class="stat-card"><div class="stat-value">' + avgScore + '</div><div class="stat-label">平均成绩</div></div>'
    + '<div class="stat-card"><div class="stat-value">' + rate + '%</div><div class="stat-label">完成率</div></div>'
    + '</div>'
    + '<div class="progress-bar mt-2"><div class="progress-fill ' + (total && rate >= 80 ? 'high' : total && rate >= 40 ? 'mid' : 'low') + '" style="width:' + rate + '%"></div></div>'
    + '<p style="font-size:11.5px;color:var(--text3);margin:8px 0 0">口径：完成率 = 已完成终极测评人数 ÷ 参训人数；平均成绩只统计已完成者，学习中不计入。</p>'
    + '</div>';

  // ---------- ③ 访问情况 ----------
  html += '<div class="card mt-3 slide-up">'
    + '<div class="section-title"><span class="st-ico">👣</span>访问情况</div>'
    + '<div class="stat-grid">'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--blue);">' + todayLogs.length + '</div><div class="stat-label">今日访问</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--green);">' + weekLogs.length + '</div><div class="stat-label">近 7 天</div></div>'
    + '<div class="stat-card"><div class="stat-value" style="color:var(--purple);">' + uniqCount + '</div><div class="stat-label">活跃学员</div></div>'
    + '<div class="stat-card"><div class="stat-value">' + logs.length + '</div><div class="stat-label">累计访问</div></div>'
    + '</div><div style="margin-top:14px">';
  if (!recent.length) {
    html += admEmpty('👣', '还没有访问记录', '学员浏览测评/课程后会自动记录，无需埋点');
  } else {
    recent.forEach(function(l){
      html += '<div class="log-line"><span class="ll-dot"></span>'
        + '<span class="ll-time">' + fmtTs(l.ts) + '</span>'
        + '<span class="ll-user">' + escapeHtml(l.user) + '</span>'
        + '<span class="ll-meta">' + (VIEW_LABEL[l.view] || l.view) + (l.industry && INDUSTRIES[l.industry] ? ' · ' + INDUSTRIES[l.industry].name : '') + '</span></div>';
    });
    html += '<div style="text-align:right;margin-top:8px"><button class="btn btn-sm btn-outline" data-action="admTab" data-val="logs">查看全部 ' + logs.length + ' 条 →</button></div>';
  }
  html += '</div></div>';

  // ---------- ④ 行业 / 岗位分布（合并成一张卡两列，省一屏高度）----------
  if (total > 0) {
    var byInd = {}, byRole = {};
    all.forEach(function(e){
      byInd[e.industry || '未填'] = (byInd[e.industry || '未填'] || 0) + 1;
      byRole[e.role || '未填'] = (byRole[e.role || '未填'] || 0) + 1;
    });
    function bars(map, labelFn){
      return Object.keys(map).sort(function(a,b){ return map[b] - map[a]; }).map(function(k){
        var n = map[k], p = Math.round(n / total * 100);
        return '<div class="analysis-row"><div class="analysis-name">' + labelFn(k) + '</div>'
          + '<div class="analysis-bar"><div class="analysis-fill" style="width:' + p + '%"></div></div>'
          + '<div class="analysis-val"><b>' + n + '</b> 人 · ' + p + '%</div></div>';
      }).join('');
    }
    html += '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">🏢</span>人群分布</div>'
      + '<div class="adm-two">'
      + '<div><div class="adm-two-h">按行业</div>' + bars(byInd, function(k){ return INDUSTRIES[k] ? INDUSTRIES[k].name : k; }) + '</div>'
      + '<div><div class="adm-two-h">按岗位</div>' + bars(byRole, function(k){ return ROLES[k] ? ROLES[k].name : k; }) + '</div>'
      + '</div></div>';
  }

  // ---------- ⑤ 员工详细记录（搜索 / 筛选 / 分页）----------
  var af = (S._af || {}).emp || {};
  var emps = all.slice();
  if (af.role) emps = emps.filter(function(e){ return e.role === af.role; });
  if (af.status === 'done') emps = emps.filter(function(e){ return e.finalScore != null; });
  if (af.status === 'learning') emps = emps.filter(function(e){ return e.finalScore == null; });
  if (af.q) {
    emps = emps.filter(function(e){
      return admHit(af.q, [e.name, e.company, e.role, (ROLES[e.role] || {}).name, e.industry, (INDUSTRIES[e.industry] || {}).name]);
    });
  }
  var roleOpts = [['', '全部岗位']];
  Object.keys(ROLES).forEach(function(k){ roleOpts.push([k, ROLES[k].name]); });
  var pg = admPage('emp', emps.length, 15);
  var pageRows = emps.slice(pg.from, pg.to);
  html += '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">🧾</span>员工详细记录'
    + '<span style="font-size:12px;font-weight:400;color:var(--text3);margin-left:8px">共 ' + emps.length + ' 人'
    + (af.q || af.role || af.status ? '（已筛选，原 ' + total + ' 人）' : '') + '</span></div>';
  html += admBar('emp', {
    ph: '搜索姓名 / 公司 / 岗位…',
    selects: [
      { f:'role', opts: roleOpts },
      { f:'status', opts: [['','全部状态'],['done','已完成测评'],['learning','学习中']] }
    ]
  });
  if (!pageRows.length) {
    var alive = activeLearnersFromLogs(logs);
    if (alive.length && !(af.q || af.role || af.status)) {
      html += '<div class="adm-note" style="margin-top:0">📌 本机还没有学员测评档案（测评档案存在学员自己的浏览器里，不跨设备同步）。'
        + '下面是<b>云端访问日志中出现的 ' + alive.length + ' 位学员</b>，可用于确认「谁在用、看到哪一步」。'
        + '要做完整能力画像，需学员在其本机完成后用同一个浏览器打开，或开启档案同步。</div>';
      html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
        + '<th>学员</th><th>企业</th><th>岗位 / 行业</th><th>访问次数</th><th>最近活跃</th><th>常去哪一页</th></tr></thead><tbody>';
      alive.slice(0, 15).forEach(function(a){
        var topView = '', topN = 0;
        Object.keys(a.views).forEach(function(v){ if (a.views[v] > topN) { topN = a.views[v]; topView = v; } });
        html += '<tr><td>' + escapeHtml(a.name) + '</td>'
          + '<td>' + escapeHtml(a.company || '—') + '</td>'
          + '<td>' + (escapeHtml((ROLES[a.role] || {}).name || a.role || '—')) + ' / ' + (escapeHtml((INDUSTRIES[a.industry] || {}).name || a.industry || '—')) + '</td>'
          + '<td>' + a.n + '</td>'
          + '<td>' + fmtTs(a.last) + '</td>'
          + '<td>' + (VIEW_LABEL[topView] || topView || '—') + ' ' + topN + ' 次</td></tr>';
      });
      html += '</tbody></table></div>';
      if (alive.length > 15) {
        html += '<p style="font-size:12px;color:var(--text3);margin-top:8px">仅显示最近活跃的 15 位，完整名单见「访问日志」。</p>';
      }
    } else {
      html += admEmpty('🔍', af.q || af.role || af.status ? '没有匹配的学员' : '暂无员工数据',
        af.q || af.role || af.status ? '换个关键词，或点「重置」看全部' : (isAdmin ? '学员完成测评后会自动出现在这里；若是新设备登录，先看下方「访问日志」里谁来过' : '本企业还没有学员完成测评'));
    }
  } else {
    pageRows.forEach(function(e){
      var r = ROLES[e.role];
      var scoreCls = e.finalScore >= 80 ? 'var(--green)' : e.finalScore >= 60 ? 'var(--amber)' : 'var(--red)';
      html += '<div class="emp-row">'
        + '<div class="emp-avatar">' + escapeHtml(String(e.name || '?').slice(0,1)) + '</div>'
        + '<div class="emp-info"><div class="emp-name">' + escapeHtml(e.name || '—') + '</div>'
        + '<div class="emp-meta">' + (r ? r.icon + ' ' + r.name : '') + ' · ' + (e.company ? escapeHtml(e.company) + ' · ' : '') + (e.date || '') + ' · ' + (e.doneCourses || 0) + '/' + (courseListFor(e.role, e.industry).length || 0) + '课</div></div>'
        + '<div class="emp-score" style="color:' + (e.finalScore != null ? scoreCls : 'var(--text3)') + '">' + (e.finalScore != null ? e.finalScore + '分' : '学习中') + '</div>'
        + '<button class="btn btn-sm btn-outline" data-action="loadAndGoDashboard" data-emp="' + e.id + '">查看</button>'
        + '</div>';
    });
    html += pg.html;
  }
  html += '</div>';

  // ---------- ⑥ 云端同步（移到最底部；anon key 默认密文，别在会议室投屏时裸露）----------
  var cc = cloudConfig() || {};
  html += '<div class="card mt-3 slide-up"><details>'
    + '<summary style="cursor:pointer;font-size:14px;font-weight:600;color:var(--text)">'
    + '<span class="st-ico">☁️</span>云端数据同步'
    + '<span style="font-weight:400;font-size:12.5px;margin-left:10px;color:' + (DB.mode === 'cloud' ? 'var(--green)' : 'var(--text3)') + '">'
    + (DB.mode === 'cloud' ? '已连接' : '本地模式（未连接）') + '</span></summary>'
    + '<div style="margin-top:12px">'
    + '<p style="font-size:12.5px;color:var(--text2);margin-bottom:10px">本地优先存储，云端只做跨设备镜像。填入项目 URL 与 anon key 后点「保存并连接」，学员档案/反馈/测评记录会在后台自动补推。</p>'
    + '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">'
    + '<input id="cloudUrl" placeholder="Supabase 项目 URL" value="' + escapeHtml(cc.supabaseUrl || '') + '" style="flex:1;min-width:150px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px">'
    + '<input id="cloudKey" type="password" placeholder="anon public key" value="' + escapeHtml(cc.supabaseAnonKey || '') + '" style="flex:1;min-width:150px;padding:9px 12px;border:1px solid var(--border);border-radius:8px;font-size:13px">'
    + '<button class="btn btn-sm btn-outline" onclick="var i=document.getElementById(\'cloudKey\');i.type=i.type===\'password\'?\'text\':\'password\';">显示</button>'
    + '<button class="btn btn-primary" data-action="cloudConnect">保存并连接</button>'
    + '<button class="btn" data-action="cloudSync">从云端同步</button>'
    + '</div></div></details></div>';
  return html;
}

function renderAdminIndustry() {
  var groups = aggregateBy(function(e){ return e.industry; });
  var html = `<div class="card slide-up"><div class="section-title"><span class="st-ico">🏭</span>按行业汇总用户水平</div>`;
  if (!groups.length) {
    html += `<p style="color:var(--text3);text-align:center;padding:24px">暂无学员数据</p></div>`;
    return html;
  }
  groups.forEach(function(g){
    var ind = INDUSTRIES[g.key];
    html += `<div style="padding:14px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:10px">
        <span style="font-size:14px;font-weight:700">${ind?ind.name:g.key}</span>
        <span class="tag tag-blue">${g.n} 人</span>
        <span class="tag ${g.rate>=80?'tag-green':g.rate>=40?'tag-amber':'tag-red'}">完成率 ${g.rate}%</span>
        <span class="tag tag-purple">平均 ${g.avg==null?'—':g.avg} 分</span>
      </div>
      ${dimBarsHtml(g.dimAvg)}
      <div style="margin-top:8px;font-size:12px;color:var(--text2)">能力短板：<b>${g.weak.map(function(d){return AI_DIMS[d].name;}).join('、')||'—'}</b></div>
    </div>`;
  });
  html += `</div>`;
  return html;
}

function renderAdminCompany() {
  var groups = aggregateBy(function(e){ return e.company; });
  var html = `<div class="card slide-up"><div class="section-title"><span class="st-ico">🏢</span>按企业汇总员工总体测评</div>`;
  if (!groups.length) {
    html += `<p style="color:var(--text3);text-align:center;padding:24px">暂无企业数据（员工保存学习记录时会登记所属企业）</p></div>`;
    return html;
  }
  groups.forEach(function(g){
    var roleStr = Object.keys(g.roles).map(function(r){ return (ROLES[r]?ROLES[r].name:r)+'×'+g.roles[r]; }).join('、');
    html += `<div style="padding:14px 0;border-bottom:1px solid var(--border)">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <span style="font-size:14px;font-weight:700">${escapeHtml(g.key)}</span>
        <span class="tag tag-blue">${g.n} 人</span>
        <span class="tag ${(g.avg||0)>=75?'tag-green':(g.avg||0)>=60?'tag-amber':'tag-red'}">平均 ${g.avg==null?'—':g.avg} 分</span>
        <span class="tag tag-purple">完成率 ${g.rate}%</span>
      </div>
      <div class="kv"><span class="k">岗位构成</span><span class="v">${roleStr||'—'}</span></div>
      <div class="kv"><span class="k">累计完课</span><span class="v">${g.courses} 门</span></div>
      <div class="kv"><span class="k">能力短板</span><span class="v">${g.weak.map(function(d){return AI_DIMS[d].name;}).join('、')||'—'}</span></div>
      ${dimBarsHtml(g.dimAvg)}
    </div>`;
  });
  html += `</div>`;
  return html;
}

// 结构化渲染 PM 需求分析卡片（兼容旧版 desc 字符串）
function renderRequirementCard(r, REQ_ST){
  REQ_ST = REQ_ST || {todo:'待排期', doing:'开发中', done:'已上线'};
  var A = r.analysis;
  var head = '<div class="req-card"><h4>' + escapeHtml(r.title) + '</h4>';
  if (!A) {
    head += '<div class="rc-desc">' + escapeHtml(r.desc || '') + '</div>';
  } else {
    var catLine = Object.keys(A.catCount).filter(function(c){ return A.catCount[c]; })
      .map(function(c){ return FB_CAT[c].i + FB_CAT[c].n + ' ' + A.catCount[c]; }).join(' · ');
    head += '<div class="rc-overview">样本 ' + A.total + ' 条 · ' + catLine + ' · 归并 ' + A.epics.length + ' 个主题</div>';
    // 迭代建议
    head += '<div class="rc-rec">📌 ' + escapeHtml(r.rec || '') + '</div>';
    // 主题卡片
    A.epics.forEach(function(e){
      var mColor = e.moscow==='P0' ? 'var(--red)' : e.moscow==='P1' ? 'var(--amber)' : e.moscow==='P2' ? 'var(--blue)' : 'var(--text3)';
      head += '<div class="epic">';
      head += '<div class="epic-h"><span class="moscow" style="background:' + mColor + '">' + e.moscow + '</span>'
            + '<b>' + escapeHtml(e.topic) + '</b><span class="epic-meta">频次 ' + e.count + ' · 主导 ' + FB_CAT[e.domCat].n + ' · 评分 ' + e.score + '</span></div>';
      head += '<div class="epic-row"><span class="epic-k">分类</span>' + Object.keys(e.catMix).filter(function(c){return e.catMix[c];}).map(function(c){return '<span class="tag tag-purple">'+FB_CAT[c].i+FB_CAT[c].n+' '+e.catMix[c]+'</span>';}).join('') + '</div>';
      head += '<div class="epic-row"><span class="epic-k">影响面</span>页面【' + (e.pages.join('、')||'—') + '】'
            + (e.industries.length?' · 行业【'+e.industries.join('、')+'】':'') + (e.companies.length?' · 企业【'+e.companies.join('、')+'】':'') + '</div>';
      head += '<div class="epic-row"><span class="epic-k">代表原声</span><div class="quotes">'
            + e.quotes.map(function(q){ return '<div class="quote">[' + FB_SEV[q.sev] + '] ' + escapeHtml(q.text) + '</div>'; }).join('') + '</div></div>';
      head += '<div class="epic-row"><span class="epic-k">根因假设</span>' + escapeHtml(e.root) + '</div>';
      head += '<div class="epic-row"><span class="epic-k">建议方案</span>' + escapeHtml(e.solution) + '</div>';
      head += '</div>';
    });
    // 优先级总表
    head += '<div class="rc-table-title">优先级总表（P0→P3）</div><table class="rc-table"><thead><tr><th>优先级</th><th>主题</th><th>频次</th><th>主导</th><th>评分</th></tr></thead><tbody>';
    A.epics.forEach(function(e){
      head += '<tr><td><span class="moscow mw-sm" style="background:' + (e.moscow==='P0'?'var(--red)':e.moscow==='P1'?'var(--amber)':e.moscow==='P2'?'var(--blue)':'var(--text3)') + '">' + e.moscow + '</span></td>'
            + '<td>' + escapeHtml(e.topic) + '</td><td>' + e.count + '</td><td>' + FB_CAT[e.domCat].n + '</td><td>' + e.score + '</td></tr>';
    });
    head += '</tbody></table>';
  }
  head += '<div class="rc-meta">' + fmtTs(r.ts) + ' · 关联 ' + (r.src||[]).length + ' 条反馈 · 状态：' + (REQ_ST[r.status||'todo']||r.status) + '</div>';
  head += '<div class="fi-meta">'
    + '<button class="chip" data-action="reqCopy" data-id="' + r.id + '">📋 复制需求文档</button>'
    + '<button class="chip" data-action="reqStatus" data-id="' + r.id + '" data-st="doing">开发中</button>'
    + '<button class="chip" data-action="reqStatus" data-id="' + r.id + '" data-st="done">已上线</button>'
    + '</div></div>';
  return head;
}

// 反馈截图放大（点击缩略图 → 灯箱；点背景或 × 关闭；Esc 关闭）
function zoomImg(src){
  if (!src) return;
  var old = document.getElementById('lb-mask');
  if (old) old.remove();
  var m = document.createElement('div');
  m.id = 'lb-mask'; m.className = 'lb-mask';
  m.innerHTML = '<button class="lb-close" aria-label="关闭">×</button><img src="' + src + '" alt="截图放大">';
  m.addEventListener('click', function(e){ if (e.target === m || e.target.className === 'lb-close') m.remove(); });
  document.body.appendChild(m);
  document.addEventListener('keydown', function esc(e){
    if (e.key === 'Escape') { var x = document.getElementById('lb-mask'); if (x) x.remove(); document.removeEventListener('keydown', esc); }
  });
}

// 图片加载失败兜底：云端附件会过期，破图比「已失效」提示更让人困惑
function fbImgFail(el){
  try {
    el.style.display = 'none';
    var d = document.createElement('div');
    d.style.cssText = 'font-size:11px;color:var(--text3);padding:6px 0';
    d.textContent = '图片已失效（云端附件过期或本地缓存缺失）';
    if (el.parentNode) el.parentNode.appendChild(d);
  } catch(e) {}
}

function renderAdminFeedback() {
  // v75：企业账号仅看本企业反馈/需求（管理员看全部；无归属的历史记录仅管理员可见）
  var _s = getSessionSafe();
  var _co = _s.role === 'ent' ? (_s.company || '') : null;
  var all = DB.all('feedback').slice().sort(function(a,b){ return b.ts - a.ts; });
  var reqs = DB.all('requirements').slice().sort(function(a,b){ return b.ts - a.ts; });
  if (_co !== null) {
    all = all.filter(function(f){ return (f.company || '') === _co; });
    reqs = reqs.filter(function(r){ return !r.company || r.company === _co; });
  }

  // ---- 筛选（关键词 / 状态 / 严重度 / 类型）----
  var af = (S._af || {}).feedback || {};
  var list = all.slice();
  if (af.status) list = list.filter(function(f){ return (f.status || 'new') === af.status; });
  if (af.sev) list = list.filter(function(f){ return (f.sev || 'mid') === af.sev; });
  if (af.type) list = list.filter(function(f){ return f.type === af.type; });
  if (af.q) list = list.filter(function(f){ return admHit(af.q, [f.text, f.user, f.org, f.contact, f.ctx, f.company, f.page]); });
  S._fbFiltered = list;

  // 选中态：统一存 S._sel.feedback，同时镜像到 S._fbSel 兼容「汇总为产品需求」
  var selObj = (S._sel || {}).feedback || {};
  var selIds = Object.keys(selObj).filter(function(k){ return selObj[k]; });
  S._fbSel = {};
  selIds.forEach(function(k){ S._fbSel[k] = true; });

  var newCount = all.filter(function(f){ return (f.status || 'new') === 'new'; }).length;
  var filtering = !!(af.q || af.status || af.sev || af.type);
  var pg = admPage('feedback', list.length, 20);
  var rows = list.slice(pg.from, pg.to);
  S._selPool_feedback = rows.map(function(f){ return f.id; });
  var allPageSel = rows.length > 0 && rows.every(function(f){ return selObj[f.id]; });

  var typeOpts = [['', '全部类型']];
  Object.keys(FB_TYPE).forEach(function(k){ typeOpts.push([k, FB_TYPE[k].i + ' ' + FB_TYPE[k].n]); });

  var html = '<div class="card slide-up">'
    + '<div class="section-title"><span class="st-ico">🐞</span>用户反馈'
    + '<span style="font-size:12px;font-weight:400;color:var(--text3);margin-left:8px">'
    + (filtering ? '筛选后 ' + list.length + ' 条 / 共 ' + all.length + ' 条' : '共 ' + all.length + ' 条')
    + ' · 待处理 <b style="color:' + (newCount ? '#ef4444' : 'var(--text3)') + '">' + newCount + '</b> 条</span></div>';

  html += admBar('feedback', {
    ph: '搜索内容 / 姓名 / 企业 / 联系方式…',
    selects: [
      { f:'status', opts: [['','全部状态'],['new','待处理'],['triaged','处理中'],['done','已解决']] },
      { f:'sev',    opts: [['','全部优先级'],['high','高优先级'],['mid','中优先级'],['low','低优先级']] },
      { f:'type',   opts: typeOpts }
    ]
  });

  // ---- 批量操作条（选中时才展开动作，平时只留导出/清理）----
  html += '<div class="adm-bar" style="margin-top:-4px">';
  if (rows.length) {
    html += '<label class="adm-chklab"><input type="checkbox" class="adm-chk" data-action="admSelAll" data-key="feedback" data-val="' + (allPageSel ? '0' : '1') + '"' + (allPageSel ? ' checked' : '') + '> 全选本页</label>';
  }
  if (selIds.length) {
    html += '<span class="tag tag-blue">已选 ' + selIds.length + ' 条</span>'
      + '<button class="btn btn-sm btn-primary" data-action="fbAggregate">汇总为产品需求</button>'
      + '<button class="btn btn-sm btn-outline" data-action="admBulk" data-key="feedback" data-val="triaged">标记处理中</button>'
      + '<button class="btn btn-sm btn-outline" data-action="admBulk" data-key="feedback" data-val="done">标记已解决</button>'
      + '<button class="btn btn-sm btn-outline" data-action="admBulk" data-key="feedback" data-val="del" style="color:var(--red)">删除</button>';
  } else {
    html += '<span style="font-size:12px;color:var(--text3)">勾选后可批量改状态、汇总为需求</span>';
  }
  html += '<span style="flex:1"></span>'
    + '<button class="btn btn-sm btn-outline" data-action="admCsv" data-key="feedback">⬇️ 导出 CSV</button>'
    + '<button class="btn btn-sm btn-outline" data-action="admCleanTest" data-key="feedback">🧹 清理测试数据</button>'
    + '<button class="btn btn-sm btn-outline" data-action="fbRefresh">🔄 刷新云端</button>'
    + '</div>';

  if (!all.length) {
    html += admEmpty('🐞', '还没有收到反馈', '学员可在课程页左下角「反馈」气泡提交文字 / 截图 / 语音 / 录屏');
  } else if (!list.length) {
    html += admEmpty('🔍', '没有匹配的反馈', '换个关键词，或点「重置」看全部 ' + all.length + ' 条');
  } else {
    rows.forEach(function(f){
      var m = f.media || {};
      var isSel = !!selObj[f.id];
      var catKey = f.cat || classifyFeedback(f.text);
      html += '<div class="fb-row">'
        + '<input type="checkbox" class="adm-chk" data-action="admToggleSel" data-key="feedback" data-id="' + f.id + '"' + (isSel ? ' checked' : '') + '>'
        + '<div class="fb-item' + (isSel ? ' sel' : '') + '">'
        + '<div class="fi-top">'
        + '<span class="tag tag-blue">' + (FB_TYPE[f.type] ? FB_TYPE[f.type].i + ' ' + FB_TYPE[f.type].n : f.type) + '</span>'
        + '<span class="tag ' + (f.sev === 'high' ? 'tag-red' : f.sev === 'low' ? 'tag-green' : 'tag-amber') + '">' + (FB_SEV[f.sev] || '中') + '优先级</span>'
        + '<span class="tag tag-purple">' + (FB_CAT[catKey] ? FB_CAT[catKey].i + ' ' + FB_CAT[catKey].n : '其他') + '</span>'
        + '<span class="status-pill status-' + (f.status || 'new') + '">' + FB_STATUS[f.status || 'new'] + '</span>'
        + '<span style="margin-left:auto;font-size:11.5px;color:var(--text3)">' + fmtTs(f.ts) + ' · ' + escapeHtml(f.user || '匿名') + '</span>'
        + '</div>'
        + '<div class="fi-text">' + escapeHtml(f.text || '（无文字描述）') + '</div>';

      // v134：把「谁提的 / 哪家 / 什么岗位 / 怎么回访 / 在哪一页」显式列出
      var who = [];
      if (f.user) who.push('<span>姓名 <b>' + escapeHtml(f.user) + '</b></span>');
      if (f.org) who.push('<span>企业 <b>' + escapeHtml(f.org) + '</b></span>');
      if (f.role && f.role !== 'learner') who.push('<span>岗位 <b>' + escapeHtml(f.role) + '</b></span>');
      if (f.contact) who.push('<span>联系 <b>' + escapeHtml(f.contact) + '</b></span>');
      if (who.length) html += '<div class="fi-who">' + who.join('') + '</div>';
      if (f.ctx) html += '<div class="fi-who"><span>位置 ' + escapeHtml(f.ctx) + '</span></div>';

      var imgs = (f.images && f.images.length) ? f.images : (m.image ? [m.image] : []);
      if (imgs.length) {
        html += '<div class="fi-imgs">';
        imgs.forEach(function(src){
          html += '<img class="fi-thumb" src="' + src + '" alt="截图" title="点击放大" onclick="zoomImg(this.src)" onerror="fbImgFail(this)" loading="lazy">';
        });
        html += '</div>';
      }
      if (m.audio) html += '<audio class="fi-thumb" src="' + m.audio + '" controls style="width:100%;max-width:220px"></audio>';
      if (m.video) html += '<video class="fi-thumb" src="' + m.video + '" controls></video>';
      if (f._mediaDropped) html += '<div style="font-size:11px;color:var(--amber);margin-top:6px">（附件因存储空间不足未保留）</div>';

      html += '<div class="fi-meta"><span>页面：' + escapeHtml(f.page || '—') + '</span>'
        + (f.industry && INDUSTRIES[f.industry] ? '<span>行业：' + INDUSTRIES[f.industry].name + '</span>' : '')
        + '</div><div class="fi-meta">'
        + (f.status === 'triaged' ? '' : '<button class="chip" data-action="fbStatus" data-id="' + f.id + '" data-st="triaged">标记处理中</button>')
        + (f.status === 'done' ? '' : '<button class="chip" data-action="fbStatus" data-id="' + f.id + '" data-st="done">标记已解决</button>')
        + (f.status === 'new' ? '' : '<button class="chip" data-action="fbStatus" data-id="' + f.id + '" data-st="new">退回待处理</button>')
        + '<button class="chip" data-action="fbDelete" data-id="' + f.id + '" style="color:var(--red)">删除</button>'
        + '</div></div></div>';
    });
    html += pg.html;
  }
  html += '</div>';

  // ---- 产品迭代需求 ----
  html += '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">📌</span>产品迭代需求（' + reqs.length + ' 条）</div>';
  if (!reqs.length) {
    html += admEmpty('📌', '还没有汇总过需求', '勾选若干条同主题反馈，点「汇总为产品需求」会自动分类聚类、给出优先级与迭代建议');
  } else {
    var REQ_ST = {todo:'待排期', doing:'开发中', done:'已上线'};
    reqs.forEach(function(r){ html += renderRequirementCard(r, REQ_ST); });
  }
  html += '</div>';
  return html;
}

// ---- 批量改状态 / 批量删除 ----
S.admBulkDo = function(key, act){
  if (key !== 'feedback') return;
  var selObj = (S._sel || {}).feedback || {};
  var ids = Object.keys(selObj).filter(function(k){ return selObj[k]; });
  if (!ids.length) { showToast('请先勾选反馈'); return; }
  if (act === 'del') {
    showConfirm({
      title: '批量删除反馈',
      msg: '将永久删除 <b>' + ids.length + '</b> 条反馈（本地与云端同时删除，不可恢复）。',
      okText: '删除 ' + ids.length + ' 条',
      danger: true,
      onOk: function(){
        var n = 0;
        ids.forEach(function(id){ try { DB.del('feedback', id); n++; } catch(e) {} });
        S._sel.feedback = {}; S._fbSel = {};
        showToast('已删除 ' + n + ' 条');
        render();
      }
    });
    return;
  }
  var n = 0;
  ids.forEach(function(id){
    var f = DB.get('feedback', id);
    if (f) { f.status = act; DB.put('feedback', f); n++; }
  });
  S._sel.feedback = {}; S._fbSel = {};
  showToast('已把 ' + n + ' 条改为「' + (FB_STATUS[act] || act) + '」');
  render();
};

// ---- 反馈导出 CSV（用当前筛选结果，不是全量）----
S._csv_feedback = function(){
  var list = S._fbFiltered || DB.all('feedback');
  var rows = [['提交时间','类型','优先级','分类','状态','内容','姓名','企业','岗位','联系方式','所在位置','页面','行业']];
  list.forEach(function(f){
    rows.push([
      new Date(f.ts).toLocaleString('zh-CN'),
      FB_TYPE[f.type] ? FB_TYPE[f.type].n : (f.type || ''),
      FB_SEV[f.sev] || '中',
      FB_CAT[f.cat || classifyFeedback(f.text)] ? FB_CAT[f.cat || classifyFeedback(f.text)].n : '其他',
      FB_STATUS[f.status || 'new'] || '待处理',
      f.text || '',
      f.user || '', f.org || '', f.role || '', f.contact || '', f.ctx || '', f.page || '',
      (INDUSTRIES[f.industry] || {}).name || ''
    ]);
  });
  var d = new Date();
  csvDownload('用户反馈_' + d.getFullYear() + ('0' + (d.getMonth()+1)).slice(-2) + ('0' + d.getDate()).slice(-2) + '.csv', rows);
};

function renderAdminSales() {
  // v266：销售方案必须落到真实行业；当前是中性的 general/newbie 时默认展示金融
  var _spDefInd = (S.industry && INDUSTRIES[S.industry] && !INDUSTRIES[S.industry].hidden) ? S.industry : 'finance';
  var f = S._spForm || {industry: _spDefInd, role: S.role || 'pm', size: 20, weeks: 4};
  var plans = DB.all('sales_plans').slice().sort(function(a,b){ return b.ts - a.ts; }).slice(0, 5);
  var html = `<div class="card slide-up">
    <div class="section-title"><span class="st-ico">🧭</span>生成培训陪跑方案</div>
    <p style="font-size:12.5px;color:var(--text2);margin-bottom:14px">按行业 / 岗位 / 测评与学习数据，自动生成可交付给客户的训战陪跑方案（含现状诊断、目标验收、分阶段路径、推荐课程、服务节奏）。</p>
    <div class="plan-form">
      <div><label>行业</label><select id="spInd">`;
  // v154：下拉只给 7 个现行行业 + 新人通道（elec / cpg 已并入，不再单独出现）
  IND_VISIBLE.forEach(function(k){
    html += `<option value="${k}"${f.industry===k?' selected':''}>${INDUSTRIES[k].name}</option>`;
  });
  html += `<option value="newbie"${f.industry==='newbie'?' selected':''}>新人通道（职场新人 / 应届生）</option>`;
  html += `</select></div>
      <div><label>岗位</label><select id="spRole">`;
  Object.keys(ROLES).forEach(function(k){
    html += `<option value="${k}"${f.role===k?' selected':''}>${ROLES[k].name}</option>`;
  });
  html += `</select></div>
      <div><label>参训人数</label><input id="spSize" type="number" min="1" value="${f.size}"></div>
      <div><label>周期（周）</label><input id="spWeeks" type="number" min="2" max="52" value="${f.weeks}"></div>
      <div class="pf-full"><button class="btn btn-primary" data-action="genSalesPlan" style="width:100%">生成方案</button></div>
    </div>`;
  if (S._spPlan) {
    html += `<div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0 10px">
      <button class="btn btn-sm btn-outline" data-action="copyPlan">复制</button>
      <button class="btn btn-sm btn-outline" data-action="downloadPlan">下载 .txt</button>
    </div><div class="plan-box">${planToHtml(S._spPlan)}</div>`;
  }
  if (S._spLeadId) {
    html += `<div style="margin-top:10px;padding:10px 12px;border:1px solid var(--border);border-radius:8px;background:var(--card2,#f5f7fb);font-size:12.5px;color:var(--text2)">
      ✅ 已同步生成 <b>结构化商机线索</b>（预估授权费 ¥${(S._spLeadEst||0).toLocaleString()}）｜ <button class="btn btn-sm btn-primary" data-action="goLeads" style="vertical-align:middle">前往「商机线索」跟进 →</button></div>`;
  }
  html += `</div>`;

  if (plans.length) {
    html += `<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">🗂️</span>历史方案</div>`;
    plans.forEach(function(p){
      html += `<div class="kv"><span class="k">${fmtTs(p.ts)}</span><span class="v">${INDUSTRIES[p.industry]?INDUSTRIES[p.industry].name:p.industry} × ${ROLES[p.role]?ROLES[p.role].name:p.role} · ${p.size} 人 / ${p.weeks} 周</span></div>`;
    });
    html += `</div>`;
  }
  return html;
}

// ==================== P1-5 · 商机线索库（陪跑方案生成器沉淀的结构化线索）====================
function renderAdminLeads(){
  var all = DB.all('sales_leads').slice().sort(function(a,b){ return b.ts - a.ts; });
  var f = S._leadFilter || 'all';
  var list = all.filter(function(l){ return f === 'all' || l.status === f; });
  var lq = (S._af || {}).leads || {};
  if (lq.q) list = list.filter(function(l){
    return admHit(lq.q, [l.industry, (INDUSTRIES[l.industry] || {}).name, l.role, (ROLES[l.role] || {}).name, (l.weakDimNames || []).join(' ')]);
  });
  var LEAD_ST = { new:'新建', contacted:'已联系', won:'已转化', lost:'已丢单' };
  var ST_COLOR = { new:'#3b6fe0', contacted:'#e0a400', won:'#2e9e5b', lost:'#d94a3d' };
  var totalEst = all.reduce(function(s,l){ return s + (l.estLicenseYuan||0); }, 0);
  var wonList = all.filter(function(l){ return l.status === 'won'; });
  var wonEst = wonList.reduce(function(s,l){ return s + (l.amount||0); }, 0);
  var html = '<div class="card slide-up">';
  html += '<div class="section-title"><span class="st-ico">💼</span>商机线索（陪跑方案生成器沉淀）</div>';
  html += '<p style="font-size:12.5px;color:var(--text2);margin-bottom:14px">每次生成「培训陪跑方案」会自动沉淀一条结构化商机线索（行业 / 岗位 / 人数 / 周期 / 短板维度 / 推荐课程 / 预估授权费）。可在此跟进状态、记录备注，并导出 CSV / JSON 交付起点课堂销售系统。</p>';
  html += '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">'
    + aqKpi('线索总数', all.length)
    + aqKpi('预估授权费合计', '¥' + totalEst.toLocaleString())
    + aqKpi('已转化金额', '¥' + wonEst.toLocaleString(), wonList.length + ' 单')
    + '</div>';
  html += '<div class="adm-bar"><input class="adm-inp" id="adm-q-leads" placeholder="搜索行业 / 岗位 / 短板维度…" value="' + escapeHtml(lq.q || '') + '" onkeydown="admEnter(event,\'leads\')">'
    + '<button class="btn btn-sm btn-primary" data-action="admFilter" data-key="leads">搜索</button>'
    + '<button class="btn btn-sm btn-outline" data-action="admFilterClear" data-key="leads">重置</button></div>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">';
  var chips = [['all','全部'],['new','新建'],['contacted','已联系'],['won','已转化'],['lost','已丢单']];
  chips.forEach(function(c){
    html += '<button class="btn btn-sm ' + (f===c[0]?'btn-primary':'btn-outline') + '" data-action="leadFilter" data-st="'+c[0]+'">'+c[1]+'</button>';
  });
  html += '<span style="flex:1"></span>';
  html += '<button class="btn btn-sm btn-outline" data-action="leadExportCsv">⬇️ 导出 CSV</button>';
  html += '<button class="btn btn-sm btn-outline" data-action="leadExportJson">⬇️ 导出 JSON</button>';
  html += '</div>';
  if (!list.length) {
    html += '<p style="text-align:center;color:var(--text3);padding:24px">暂无线索。前往「销售方案」生成陪跑方案即可自动沉淀。</p>';
  } else {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
      + '<th>生成时间</th><th>行业×岗位</th><th>人数/周期</th><th>短板维度</th><th>预估授权费</th><th>状态</th><th>操作</th></tr></thead><tbody>';
    var lpg = admPage('leads', list.length, 20);
    var lrows = list.slice(lpg.from, lpg.to);
    lrows.forEach(function(l){
      var indn = (INDUSTRIES[l.industry] && INDUSTRIES[l.industry].name) || l.industry;
      var roln = (ROLES[l.role] && ROLES[l.role].name) || l.role;
      var wd = (l.weakDimNames||[]).join('、') || '—';
      html += '<tr>'
        + '<td>'+fmtTs(l.ts)+'</td>'
        + '<td>'+indn+' × '+roln+'</td>'
        + '<td>'+l.size+' 人 / '+l.weeks+' 周</td>'
        + '<td style="max-width:200px;white-space:normal">'+wd+'</td>'
        + '<td>¥'+(l.estLicenseYuan||0).toLocaleString()+'</td>'
        + '<td><span style="color:'+(ST_COLOR[l.status]||'#888')+';font-weight:600">●</span> '+(LEAD_ST[l.status]||l.status)+'</td>'
        + '<td><button class="btn btn-sm btn-outline" data-action="leadView" data-id="'+l.id+'">查看</button></td>'
        + '</tr>';
    });
    html += '</tbody></table></div>';
    html += lpg.html;
  }
  html += '</div>';
  if (S._leadViewId) {
    var lv = DB.get('sales_leads', S._leadViewId);
    if (lv) {
      var indn2 = (INDUSTRIES[lv.industry] && INDUSTRIES[lv.industry].name) || lv.industry;
      var roln2 = (ROLES[lv.role] && ROLES[lv.role].name) || lv.role;
      html += '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">📋</span>线索详情</div>';
      html += '<div class="kv"><span class="k">行业×岗位</span><span class="v">'+indn2+' × '+roln2+'</span></div>';
      html += '<div class="kv"><span class="k">参训规模</span><span class="v">'+lv.size+' 人 / '+lv.weeks+' 周</span></div>';
      html += '<div class="kv"><span class="k">短板维度</span><span class="v">'+((lv.weakDimNames||[]).join('、')||'—')+'</span></div>';
      html += '<div class="kv"><span class="k">推荐课程</span><span class="v" style="white-space:normal">'+((lv.recommendedCourseTitles||[]).join('、')||'—')+'</span></div>';
      html += '<div class="kv"><span class="k">预估席位授权费</span><span class="v">¥'+(lv.estLicenseYuan||0).toLocaleString()+'（'+lv.size+' 席 × ¥'+seatPriceYuan()+'/人/年）</span></div>';
      html += '<div class="kv"><span class="k">商机金额</span><span class="v">¥'+(lv.amount||0).toLocaleString()+'</span></div>';
      html += '<div class="kv"><span class="k">来源 / 负责人</span><span class="v">'+(lv.source||'')+' / '+(lv.owner||'')+'</span></div>';
      html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin:10px 0"><span style="font-size:12px;color:var(--text3);align-self:center">状态：</span>';
      Object.keys(LEAD_ST).forEach(function(k){
        html += '<button class="btn btn-sm '+(lv.status===k?'btn-primary':'btn-outline')+'" data-action="leadSetStatus" data-id="'+lv.id+'" data-st="'+k+'">'+LEAD_ST[k]+'</button>';
      });
      html += '</div>';
      html += '<textarea id="leadNote" class="fb-editor" style="min-height:60px;width:100%;border:1px solid var(--border);border-radius:8px;padding:8px;font-size:13px" placeholder="跟进备注（如：已加企业微信 / 报价单已发 / 卡在合同审批）">'+(lv.note||'')+'</textarea>';
      html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">'
        + '<button class="btn btn-sm btn-primary" data-action="leadSetNote" data-id="'+lv.id+'">保存备注</button>'
        + '<button class="btn btn-sm btn-outline" data-action="copyPlanText" data-id="'+lv.id+'">复制方案</button>'
        + '<button class="btn btn-sm btn-outline" data-action="downloadLeadPlan" data-id="'+lv.id+'">下载方案 .txt</button>'
        + '<button class="btn btn-sm btn-outline" data-action="leadClose">返回列表</button>'
        + '</div>';
      html += '<div class="plan-box" style="margin-top:12px;max-height:320px;overflow:auto">'+planToHtml(lv.planText||'')+'</div>';
      html += '</div>';
    }
  }
  return html;
}

// ============ P2-1 大赛作品 → 案例库 ============
// AIDAX 只做「案例沉淀 / 浏览 / 反哺课程」，不办赛（赛归起点课堂）。
// 案例来自起点课堂 Agent 大赛等优质作品，管理员脱敏录入后学员可浏览学习。
var AGENT_TYPES = { service:'智能客服', growth:'营销增长', data:'数据分析', content:'内容创作', dev:'代码开发', office:'办公协同', knowledge:'知识管理', other:'其他' };
function allCoursesFlat(){
  var out=[]; try{ for(var g in COURSES){ (COURSES[g]||[]).forEach(function(c){ out.push({id:c.id,title:c.title,group:g}); }); } }catch(e){}
  return out;
}
function caseOpts(dict, keyName, cur){
  var h='<option value="">—</option>';
  Object.keys(dict).forEach(function(k){ h+='<option value="'+k+'"'+(cur===k?' selected':'')+'>'+(keyName?dict[k][keyName]:dict[k])+'</option>'; });
  return h;
}
function caseSel(name, val, label, dict, keyName){
  return '<div style="min-width:120px"><div style="font-size:11px;color:var(--text2);margin-bottom:3px">'+label+'</div>'
    + '<select onchange="S.caseFilter(\''+name+'\', this.value)" style="padding:6px 8px;border:1px solid var(--border);border-radius:8px;font-size:12px;background:var(--bg);">'
    + caseOpts(dict, keyName, val) + '</select></div>';
}
function caseField(id,label,val){
  return '<div><div style="font-size:12px;color:var(--text2);margin-bottom:4px">'+label+'</div><input id="'+id+'" class="fb-editor" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px;font-size:13px" value="'+escapeHtml(val||'')+'"></div>';
}
function caseArea(id,label,val){
  return '<div style="margin-top:12px"><div style="font-size:12px;color:var(--text2);margin-bottom:4px">'+label+'</div><textarea id="'+id+'" class="fb-editor" style="width:100%;min-height:70px;padding:8px;border:1px solid var(--border);border-radius:8px;font-size:13px">'+escapeHtml(val||'')+'</textarea></div>';
}
function caseStatusLabel(s){ return ({draft:'草稿',published:'已发布',archived:'已下架'}[s]||s); }

function renderCases(){
  var all = DB.all('cases').filter(function(c){ return c.status === 'published'; });
  var q = (S._caseSearch||'').trim().toLowerCase();
  var fInd = S._caseFInd||'all', fRole = S._caseFRole||'all', fType = S._caseFType||'all', fDim = S._caseFDim||'all';
  var list = all.filter(function(c){
    if (fInd!=='all' && c.industry!==fInd) return false;
    if (fRole!=='all' && c.role!==fRole) return false;
    if (fType!=='all' && c.agentType!==fType) return false;
    if (fDim!=='all' && (c.dims||[]).indexOf(fDim) === -1) return false;
    if (q) { var hay=(c.title+' '+(c.summary||'')+' '+(c.author||'')+' '+((c.tags||[]).join(' '))).toLowerCase(); if (hay.indexOf(q)===-1) return false; }
    return true;
  }).sort(function(a,b){ return b.ts - a.ts; });
  var html = headerHtml('真实案例库', '来自 Agent 大赛的优质作品 · 反哺你的学习路径', true);
  html += '<div class="card slide-up">';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">';
  html += '<input id="caseSearch" class="fb-editor" style="flex:1;min-width:180px;padding:8px;border:1px solid var(--border);border-radius:8px;font-size:13px" placeholder="搜索标题 / 简介 / 作者 / 标签" value="'+escapeHtml(S._caseSearch||'')+'" oninput="S._caseSearch=this.value;render()">';
  html += '<button class="btn btn-sm btn-outline" data-action="caseSearch">🔍 搜索</button>';
  html += '</div>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px">';
  html += caseSel('industry', fInd, '行业', INDUSTRIES, 'name');
  html += caseSel('role', fRole, '岗位', ROLES, 'name');
  html += caseSel('type', fType, 'Agent类型', AGENT_TYPES, null);
  html += caseSel('dim', fDim, '能力维度', QDIM_LABEL, null);
  html += '</div>';
  if (!list.length) {
    html += '<p style="text-align:center;color:var(--text3);padding:30px">暂无匹配案例。管理员从大赛优质作品录入并发布后，这里会展示。</p>';
  } else {
    html += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px">';
    list.forEach(function(c){
      html += '<div class="case-card" data-action="caseView" data-id="'+c.id+'" style="cursor:pointer;border:1px solid var(--border);border-radius:12px;padding:14px;background:var(--card2,#f5f7fb)">';
      html += '<div style="font-weight:600;font-size:14px;margin-bottom:6px">'+escapeHtml(c.title||'未命名')+'</div>';
      html += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">'
        + (c.industry?('<span class="tag tag-blue" style="font-size:10px">'+((INDUSTRIES[c.industry]||{}).name||c.industry)+'</span>'):'')
        + (c.role?('<span class="tag tag-purple" style="font-size:10px">'+((ROLES[c.role]||{}).name||c.role)+'</span>'):'')
        + (c.agentType?('<span class="tag" style="font-size:10px">'+escapeHtml(c.agentType)+'</span>'):'')
        + '</div>';
      if (c.dims && c.dims.length) html += '<div style="display:flex;gap:4px;flex-wrap:wrap;margin-bottom:8px">'+c.dims.map(function(d){return '<span style="font-size:10px;color:var(--text3);background:var(--bg2);padding:1px 6px;border-radius:8px">'+((QDIM_LABEL[d]||d))+'</span>';}).join('')+'</div>';
      html += '<div style="font-size:12px;color:var(--text2);line-height:1.6;max-height:48px;overflow:hidden">'+escapeHtml(c.summary||'')+'</div>';
      html += '<div style="font-size:11px;color:var(--text3);margin-top:8px">来源：'+escapeHtml(c.source||'—')+'</div>';
      html += '</div>';
    });
    html += '</div>';
  }
  html += '</div>';
  if (S._caseViewId) { var v = DB.get('cases', S._caseViewId); if (v) html += renderCaseDetail(v); }
  return html;
}

function renderCaseDetail(c){
  var html = '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">🏆</span>'+escapeHtml(c.title||'未命名')+'</div>';
  html += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">';
  html += (c.industry?('<span class="tag tag-blue">'+((INDUSTRIES[c.industry]||{}).name||c.industry)+'</span>'):'');
  html += (c.role?('<span class="tag tag-purple">'+((ROLES[c.role]||{}).name||c.role)+'</span>'):'');
  html += (c.agentType?('<span class="tag">'+escapeHtml(c.agentType)+'</span>'):'');
  if (c.dims&&c.dims.length) html += c.dims.map(function(d){return '<span class="tag" style="background:var(--bg2)">'+((QDIM_LABEL[d]||d))+'</span>';}).join('');
  html += '</div>';
  html += '<div class="kv"><span class="k">来源</span><span class="v">'+escapeHtml(c.source||'—')+'</span></div>';
  html += '<div class="kv"><span class="k">作者/团队</span><span class="v">'+escapeHtml(c.author||'匿名')+'</span></div>';
  if (c.summary) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">📌 简介</div><div style="font-size:13px;color:var(--text2);line-height:1.8">'+escapeHtml(c.summary)+'</div></div>';
  if (c.pain) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">🎯 解决的痛点</div><div style="font-size:13px;color:var(--text2);line-height:1.8;white-space:pre-wrap">'+escapeHtml(c.pain)+'</div></div>';
  if (c.approach) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">🛠 做法 / 架构</div><div style="font-size:13px;color:var(--text2);line-height:1.8;white-space:pre-wrap">'+escapeHtml(c.approach)+'</div></div>';
  if (c.highlights&&c.highlights.length) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">✨ 亮点</div><ul style="margin:0;padding-left:18px;font-size:13px;color:var(--text2);line-height:1.8">'+c.highlights.map(function(h){return '<li>'+escapeHtml(h)+'</li>';}).join('')+'</ul></div>';
  if (c.assets) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">📦 可复用资产（已脱敏）</div><div class="plan-box" style="white-space:pre-wrap;font-size:13px;line-height:1.8">'+escapeHtml(c.assets)+'</div></div>';
  if (c.outcome) html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">📈 效果 / 收益</div><div style="font-size:13px;color:var(--text2);line-height:1.8;white-space:pre-wrap">'+escapeHtml(c.outcome)+'</div></div>';
  if (c.relatedCourses&&c.relatedCourses.length) {
    html += '<div style="margin:10px 0"><div style="font-weight:600;font-size:13px;margin-bottom:6px">📚 关联课程</div><div style="display:flex;gap:8px;flex-wrap:wrap">';
    c.relatedCourses.forEach(function(rc){ html += '<button class="btn btn-sm btn-outline" data-action="openCourseById" data-cid="'+rc.id+'">📖 '+escapeHtml(rc.title)+'</button>'; });
    html += '</div></div>';
  }
  if (c.tags&&c.tags.length) html += '<div style="margin:10px 0;font-size:11px;color:var(--text3)">标签：'+c.tags.map(function(t){return '#'+escapeHtml(t);}).join(' ')+'</div>';
  html += '<div style="display:flex;gap:8px;margin-top:12px"><button class="btn btn-sm btn-outline" data-action="caseClose">返回列表</button></div>';
  html += '</div>';
  return html;
}

function renderCaseForm(c){
  var id = c.id || '__new__';
  var html = '<div class="card mt-3 slide-up" style="border-left:4px solid var(--blue)"><div class="section-title">'+(id==='__new__'?'➕ 新增案例':'✏️ 编辑案例')+'</div>';
  html += '<div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">';
  html += caseField('caseF_title','标题', c.title);
  html += caseField('caseF_source','来源（如：起点课堂Agent大赛·第1届）', c.source);
  html += caseField('caseF_author','作者/团队（脱敏）', c.author);
  html += caseField('caseF_tags','标签（逗号分隔）', (c.tags||[]).join(','));
  html += '<div><div style="font-size:12px;color:var(--text2);margin-bottom:4px">行业</div><select id="caseF_industry" class="fb-editor" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px">'+caseOpts(INDUSTRIES,'name',c.industry)+'</select></div>';
  html += '<div><div style="font-size:12px;color:var(--text2);margin-bottom:4px">岗位</div><select id="caseF_role" class="fb-editor" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px">'+caseOpts(ROLES,'name',c.role)+'</select></div>';
  html += '<div><div style="font-size:12px;color:var(--text2);margin-bottom:4px">Agent类型</div><select id="caseF_agentType" class="fb-editor" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px">'+caseOpts(AGENT_TYPES,null,c.agentType)+'</select></div>';
  html += '<div><div style="font-size:12px;color:var(--text2);margin-bottom:4px">状态</div><select id="caseF_status" class="fb-editor" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:8px"><option value="draft"'+((c.status!=='published'&&c.status!=='archived')?' selected':'')+'>草稿</option><option value="published" '+(c.status==='published'?'selected':'')+'>已发布</option><option value="archived" '+(c.status==='archived'?'selected':'')+'>已下架</option></select></div>';
  html += '</div>';
  html += '<div style="margin-top:12px"><div style="font-size:12px;color:var(--text2);margin-bottom:6px">能力维度（8维，可多选）</div><div style="display:flex;gap:10px;flex-wrap:wrap">';
  Object.keys(QDIM_LABEL).forEach(function(d){ var chk=(c.dims||[]).indexOf(d)>=0; html+='<label style="font-size:12px;display:flex;align-items:center;gap:4px"><input type="checkbox" '+(chk?'checked':'')+' data-dim="'+d+'">'+QDIM_LABEL[d]+'</label>'; });
  html += '</div></div>';
  html += caseArea('caseF_summary','一句话简介', c.summary);
  html += caseArea('caseF_pain','解决的痛点', c.pain);
  html += caseArea('caseF_approach','做法 / 架构', c.approach);
  html += caseArea('caseF_highlights','亮点（每行一条）', (c.highlights||[]).join('\n'));
  html += caseArea('caseF_assets','可复用资产（已脱敏的prompt/工作流/要点）', c.assets);
  html += caseArea('caseF_outcome','效果 / 收益（脱敏数据）', c.outcome);
  var flat = allCoursesFlat();
  html += '<div style="margin-top:12px"><div style="font-size:12px;color:var(--text2);margin-bottom:6px">关联课程（可多选，学员可一键去学习）</div><select id="caseF_related" multiple class="fb-editor" style="width:100%;min-height:90px;padding:8px;border:1px solid var(--border);border-radius:8px">';
  flat.forEach(function(c2){ var sel=(c.relatedCourses||[]).some(function(r){return r.id===c2.id;}); html+='<option value="'+c2.id+'"'+(sel?' selected':'')+'>'+escapeHtml(c2.title)+'</option>'; });
  html += '</select></div>';
  html += '<div style="display:flex;gap:8px;margin-top:14px"><button class="btn btn-sm btn-primary" data-action="caseSave" data-id="'+id+'">💾 保存</button><button class="btn btn-sm btn-outline" data-action="caseCancelEdit">取消</button></div>';
  html += '</div>';
  return html;
}

function renderAdminCases(){
  var all = DB.all('cases').slice().sort(function(a,b){ return b.ts - a.ts; });
  var f = S._caseAdminFilter || 'all';
  var list = all.filter(function(c){ return f==='all' || c.status===f; });
  var html = '<div class="card slide-up">';
  html += '<div class="section-title"><span class="st-ico">🏆</span>案例库（大赛作品沉淀）</div>';
  html += '<p style="font-size:12.5px;color:var(--text2);margin-bottom:14px">从「起点课堂 Agent 大赛」等来源的优质作品，脱敏后沉淀为可学习案例，反哺学员课程路径。管理员录入 / 发布 / 下架，学员在「案例库」浏览学习。</p>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">';
  [['all','全部'],['published','已发布'],['draft','草稿'],['archived','已下架']].forEach(function(x){ html+='<button class="btn btn-sm '+(f===x[0]?'btn-primary':'btn-outline')+'" data-action="caseAdminFilter" data-st="'+x[0]+'">'+x[1]+'</button>'; });
  html += '<span style="flex:1"></span>';
  html += '<button class="btn btn-sm btn-primary" data-action="caseNew">＋ 新增案例</button>';
  html += '<button class="btn btn-sm btn-outline" data-action="caseExportCsv">⬇️ CSV</button>';
  html += '<button class="btn btn-sm btn-outline" data-action="caseExportJson">⬇️ JSON</button>';
  html += '</div>';
  if (S._caseEditId) html += renderCaseForm(DB.get('cases', S._caseEditId) || {});
  if (!list.length && !S._caseEditId) {
    html += '<p style="text-align:center;color:var(--text3);padding:24px">暂无案例。点击「新增案例」录入第一个大赛作品。</p>';
  } else if (!S._caseEditId) {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr><th>标题</th><th>来源</th><th>行业×岗位</th><th>Agent类型</th><th>状态</th><th>更新时间</th><th>操作</th></tr></thead><tbody>';
    list.forEach(function(c){
      var indn=(INDUSTRIES[c.industry]||{}).name||c.industry||'—';
      var roln=(ROLES[c.role]||{}).name||c.role||'—';
      var dot = c.status==='published' ? 'color:var(--green);font-weight:600' : 'color:var(--text3)';
      html+='<tr><td>'+escapeHtml(c.title||'未命名')+'</td><td>'+escapeHtml(c.source||'—')+'</td><td>'+indn+' × '+roln+'</td><td>'+escapeHtml(c.agentType||'—')+'</td><td><span style="'+dot+'">●</span> '+caseStatusLabel(c.status)+'</td><td>'+fmtTs(c.updatedAt||c.ts)+'</td><td><div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn btn-sm btn-outline" data-action="caseEdit" data-id="'+c.id+'">编辑</button>'+(c.status!=='published'?'<button class="btn btn-sm btn-outline" data-action="casePublish" data-id="'+c.id+'">发布</button>':'<button class="btn btn-sm btn-outline" data-action="caseArchive" data-id="'+c.id+'">下架</button>')+'<button class="btn btn-sm btn-outline" data-action="caseDelete" data-id="'+c.id+'">删除</button></div></td></tr>';
    });
    html+='</tbody></table></div>';
  }
  html += '</div>';
  return html;
}

// ---- 学员侧行为 ----
S.goCases = function(){ S.view='cases'; S._caseViewId=null; render(); };
S.caseView = function(id){ S._caseViewId=id; render(); };
S.caseClose = function(){ S._caseViewId=null; render(); };
S.caseSearch = function(){ render(); };
S.caseFilter = function(f,v){
  if (f==='industry') S._caseFInd=v; else if (f==='role') S._caseFRole=v; else if (f==='type') S._caseFType=v; else if (f==='dim') S._caseFDim=v;
  render();
};
S.openCourseById = function(cid){
  var cur = getRoleCourses();
  for (var i=0;i<cur.length;i++){ if (cur[i].id===cid){ S.openCourse(i); return; } }
  for (var g in COURSES){ var arr=COURSES[g]||[]; for (var j=0;j<arr.length;j++){ if (arr[j].id===cid){
    // v231：深版课不能内嵌（无 c.tasks）。第二循环命中深版课模块卡时，
    // 还原对应 industry/role 后统一走 S.openCourse() 的新标签判定。
    if (/^dev_m\d+$/.test(cid)){ S.role='dev'; S.openCourse(j); return; }
    if (/^(fin|auto|retail)_pm_m\d+$/.test(cid)){
      S.role='pm';
      S.industry = cid.indexOf('fin_')===0?'finance':(cid.indexOf('auto_')===0?'auto':'retail');
      S.openCourse(j); return;
    }
    if (/^fde_m\d+$/.test(cid)){ S.role='fde'; S.industry='fde'; S.openCourse(j); return; }
    if (/^newbie_grad_m\d+$/.test(cid)){ S.role='graduate'; S.industry='newbie'; S.openCourse(j); return; }
    S.role=g; S.courseIdx=j; S.courseTaskIdx=0; S.pptCurrentSlide=0; S.voicePlaying=false;
    if (!S.canOpenCourse()) return;  // v238 门控：关联课程里的非深版课同样须开通
    S.view='course'; render(); return;
  } } }
  showToast('未找到关联课程');
};

// ---- 管理端行为 ----
S.caseNew = function(){ S._caseEditId='__new__'; if (S.view==='admin') render(); };
S.caseEdit = function(id){ S._caseEditId=id; if (S.view==='admin') render(); };
S.caseCancelEdit = function(){ S._caseEditId=null; if (S.view==='admin') render(); };
S.caseAdminFilter = function(st){ S._caseAdminFilter=st; if (S.view==='admin') render(); };
S.casePublish = function(id){ var c=DB.get('cases',id); if(c){ c.status='published'; c.updatedAt=Date.now(); DB.put('cases',c); showToast('已发布'); if(S.view==='admin')render(); } };
S.caseArchive = function(id){ var c=DB.get('cases',id); if(c){ c.status='archived'; c.updatedAt=Date.now(); DB.put('cases',c); showToast('已下架'); if(S.view==='admin')render(); } };
S.caseDelete = function(id){ if (typeof confirm==='function' && !confirm('确认删除该案例？此操作不可撤销。')) return; DB.del('cases',id); if(S._caseViewId===id)S._caseViewId=null; showToast('已删除'); render(); };
S.caseSave = function(id){
  var isNew = !id || id==='__new__';
  var rec = isNew ? {id:uid('case_'), ts:Date.now()} : (DB.get('cases', id) || {id:id, ts:Date.now()});
  var g = function(x){ var el=document.getElementById(x); return el?el.value:''; };
  rec.title = g('caseF_title') || '未命名案例';
  rec.source = g('caseF_source');
  rec.author = g('caseF_author');
  rec.tags = g('caseF_tags').split(',').map(function(s){return s.trim();}).filter(Boolean);
  rec.industry = g('caseF_industry');
  rec.role = g('caseF_role');
  rec.agentType = g('caseF_agentType');
  rec.status = g('caseF_status') || 'draft';
  rec.summary = g('caseF_summary');
  rec.pain = g('caseF_pain');
  rec.approach = g('caseF_approach');
  rec.highlights = g('caseF_highlights').split('\n').map(function(s){return s.trim();}).filter(Boolean);
  rec.assets = g('caseF_assets');
  rec.outcome = g('caseF_outcome');
  rec.dims = []; var chks=document.querySelectorAll('input[data-dim]:checked'); for (var i=0;i<chks.length;i++) rec.dims.push(chks[i].getAttribute('data-dim'));
  var rel=document.getElementById('caseF_related'); rec.relatedCourses=[]; if(rel){ for(var j=0;j<rel.options.length;j++){ if(rel.options[j].selected){ var rv=rel.options[j].value; if(rv) rec.relatedCourses.push({id:rv, title:rel.options[j].text}); } } }
  rec.updatedAt = Date.now();
  DB.put('cases', rec);
  S._caseEditId = null;
  showToast(isNew?'案例已新增':'案例已保存');
  if (S.view==='admin') render();
};
S.caseExportCsv = function(){
  var all = DB.all('cases');
  var cols=['id','title','source','industry','role','agentType','dims','summary','pain','approach','highlights','assets','outcome','author','relatedCourses','status','tags','ts'];
  var rows=[cols];
  all.forEach(function(c){ rows.push(cols.map(function(k){ var v=c[k]; if(v&&typeof v==='object')v=JSON.stringify(v); return v==null?'':v; })); });
  var csv='﻿'+rows.map(function(r){return r.map(csvCell).join(',');}).join('\r\n');
  var blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
  var a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='AIDAX_案例库_'+fmtTs(Date.now()).replace(/[-: ]/g,'')+'.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(function(){URL.revokeObjectURL(a.href);},1000);
  showToast('已导出 '+all.length+' 条案例 CSV');
};
S.caseExportJson = function(){
  var all = DB.all('cases');
  var blob=new Blob([JSON.stringify(all,null,2)],{type:'application/json'});
  var a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download='AIDAX_案例库_'+fmtTs(Date.now()).replace(/[-: ]/g,'')+'.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a); setTimeout(function(){URL.revokeObjectURL(a.href);},1000);
  showToast('已导出 '+all.length+' 条案例 JSON');
};

// ==================== P2-3 前后测 ROI 报告 ====================
// 目的：把「培训前测 → 培训后测」的能力提升，折算成能交给企业/续费的证据（提升幅度 · 达线率 · 年化节省 · ROI 倍数）。
// 数据源：quiz_results（P2-2 已落逐学员 8 维等级 + 综合分），学员测评时按管理端设定的「期次 + 阶段」自动归属。
var ROI_PHASE = { pre:'前测中', post:'后测中', closed:'已结束' };
var ROI_PHASE_COLOR = { pre:'#e0a400', post:'#2e9e5b', closed:'#8a93a5' };

function roiCycles(){ return DB.all('quiz_cycles').slice().sort(function(a,b){ return (b.ts||0)-(a.ts||0); }); }
function roiActiveCycle(){ var l = roiCycles().filter(function(c){ return c && c.active; }); return l.length ? l[0] : null; }

// ---- 数据作用域（企业自助看 ROI）----
// 平台管理员看全部期次；企业管理员只看本企业期次。
// 本地 localStorage 与账号无关，同一浏览器先登管理员再登企业号会残留别家期次，
// 云端 RLS 已按 company 过滤，前端必须再兜一层，避免 UI 层面泄露他企数据。
function roiSession(){ try { return JSON.parse(localStorage.getItem('ai_training_session') || '{}') || {}; } catch(e){ return {}; } }
function roiIsAdmin(){ return roiSession().role === 'admin'; }
function roiMyCompany(){ var s = roiSession(); return { id: s.companyId || '', name: s.company || '' }; }
function roiCycleMine(c){
  if (!c) return false;
  if (roiIsAdmin()) return true;
  var me = roiMyCompany();
  if (me.id && c.companyId) return c.companyId === me.id;
  if (me.name && c.company) return c.company === me.name;
  return false; // 平台通用期次（无企业归属）不对企业号开放
}
function roiCyclesScoped(){ return roiCycles().filter(roiCycleMine); }
function roiActiveCycleScoped(){ var l = roiCyclesScoped().filter(function(c){ return c && c.active; }); return l.length ? l[0] : null; }
// 写操作统一守卫：期次的新建/编辑/激活/切阶段/删除仅平台管理员
function roiRequireAdmin(){
  if (roiIsAdmin()) return true;
  showToast('期次由平台管理员维护，企业账号为只读查看');
  return false;
}
function roiNum(v, d){ var n = parseFloat(v); return isFinite(n) ? n : d; }
function roiMoney(n){ return '¥' + Math.round(n || 0).toLocaleString(); }

// ROI 折算模型（参数都在期次里可改 → 口径透明、可对企业解释）
//   入参：rep = roi_report 返回的整份报告（paired 在根层、均分在 summary）
//   人效提升   = 综合分提升(/100) × 弹性系数        （综合分 +10 分 ≈ 人效 +5%，默认弹性 0.5）
//   年化省工时 = 人数 × 月工时 × 12 × 人效提升
//   年化金额   = 省工时 × 时薪；ROI 倍数 = 年化金额 / 席位授权成本
function roiCalc(rep, c){
  var sum = (rep && rep.summary) || rep || {};
  var n = (rep && rep.paired) || 0;
  var seat = roiNum(c && c.seatPrice, 399);
  var rate = roiNum(c && c.hourlyRate, 80);
  var hpm  = roiNum(c && c.hoursPerMonth, 160);
  var k    = roiNum(c && c.elasticity, 0.5);
  var dlt  = (sum && sum.deltaAvg) || 0;
  var gainPct = Math.max(0, dlt) / 100 * k;
  var hoursYear = n * hpm * 12 * gainPct;
  var moneyYear = hoursYear * rate;
  var cost = n * seat;
  return { paired:n, seat:seat, rate:rate, hpm:hpm, k:k, delta:dlt,
    gainPct:gainPct, hoursYear:hoursYear, moneyYear:moneyYear, cost:cost,
    roi: cost > 0 ? moneyYear / cost : 0 };
}

// 调 Postgres RPC roi_report（SECURITY DEFINER；RPC 内按 JWT claims 做 admin/ent 鉴权）
function fetchRoi(cycleId, cb){
  cb = cb || function(){};
  try {
    var cfg = cloudConfig();
    if (!cfg || !cfg.supabaseUrl || !cycleId) { cb(0, null); return; }
    var url = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/roi_report';
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': cfg.supabaseAnonKey,
        'Authorization': 'Bearer ' + (S._cloudJwt || cfg.supabaseAnonKey)
      },
      body: JSON.stringify({ p_cycle: cycleId })
    })
      .then(function(r){ return r.json().then(function(j){ return { status:r.status, json:j }; }); })
      .then(function(res){ cb(res.status, res.json); })
      .catch(function(){ cb(0, null); });
  } catch(e){ cb(0, null); }
}

// 8 维前后对比条（灰=前测，蓝=后测；级别 0-4 折算百分比）
function roiDimRow(label, preLv, postLv){
  var prePct = Math.max(2, Math.round((preLv || 0) / 4 * 100));
  var postPct = Math.max(2, Math.round((postLv || 0) / 4 * 100));
  var d = Math.round(((postLv || 0) - (preLv || 0)) * 100) / 100;
  var dc = d > 0 ? '#2e9e5b' : (d < 0 ? '#d94a3d' : '#8a93a5');
  return '<div style="display:flex;align-items:center;gap:10px;margin:7px 0">'
    + '<span style="width:88px;flex:none;font-size:12.5px;color:var(--text2);text-align:right">' + label + '</span>'
    + '<span style="flex:1">'
    +   '<span style="display:block;height:8px;background:#eef1f6;border-radius:4px;overflow:hidden;margin-bottom:3px"><span style="display:block;height:100%;width:' + prePct + '%;background:#b9c3d4"></span></span>'
    +   '<span style="display:block;height:8px;background:#eef1f6;border-radius:4px;overflow:hidden"><span style="display:block;height:100%;width:' + postPct + '%;background:#3b6fe0"></span></span>'
    + '</span>'
    + '<span style="width:118px;flex:none;font-size:12px;color:var(--text1);font-variant-numeric:tabular-nums">'
    +   (preLv || 0) + ' → ' + (postLv || 0)
    +   ' <b style="color:' + dc + '">' + (d > 0 ? '+' : '') + d + '</b></span>'
    + '</div>';
}

function roiField(id, label, val, ph, w){
  return '<div style="' + (w ? 'width:' + w + ';' : 'flex:1;min-width:120px;') + '">'
    + '<div style="font-size:11.5px;color:var(--text2);margin-bottom:4px">' + label + '</div>'
    + '<input id="' + id + '" class="fb-editor" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:8px;font-size:13px" value="' + escapeHtml(val == null ? '' : String(val)) + '"' + (ph ? ' placeholder="' + ph + '"' : '') + '>'
    + '</div>';
}

function renderRoiEditForm(){
  if (!roiIsAdmin()) return ''; // 企业号只读，绝不渲染期次编辑表单
  var id = S._roiEditId || '';
  var c = id ? DB.get('quiz_cycles', id) : (S._roiDraft || {});
  c = c || {};
  var cos = DB.all('companies').filter(function(x){ return x && x.active; });
  var coOpts = '<option value="">平台通用（不限企业）</option>';
  cos.forEach(function(x){
    coOpts += '<option value="' + x.id + '"' + (c.companyId === x.id ? ' selected' : '') + '>' + escapeHtml(x.name || x.id) + '</option>';
  });
  var h = '<div class="card mt-3 slide-up"><div class="section-title"><span class="st-ico">🗂️</span>' + (id ? '编辑期次' : '新建期次') + '</div>';
  h += '<p style="font-size:12px;color:var(--text2);margin-bottom:12px">一个期次 = 一批学员的「前测 → 培训 → 后测」。设定后，学员在该企业下做测评会自动记录为期次的对应阶段，无需学员手动选择。</p>';
  h += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">';
  h += roiField('roiName', '期次名称', c.name, '如：某头部家电制造集团 · 2026Q4 AI训战营');
  h += '<div style="width:200px"><div style="font-size:11.5px;color:var(--text2);margin-bottom:4px">所属企业</div>'
    + '<select id="roiCo" style="width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:var(--bg)">' + coOpts + '</select></div>';
  h += '</div>';
  h += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">';
  h += roiField('roiBatch', '对比批次（可选）', c.batch, '如：2026Q4 制造行业训战营（同名即同批次，可跨企业横向对比）');
  h += '</div>';
  h += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-bottom:10px">';
  h += roiField('roiSeat', '席位单价(元/人/年)', c.seatPrice == null ? 399 : c.seatPrice);
  h += roiField('roiRate', '时薪(元/小时)', c.hourlyRate == null ? 80 : c.hourlyRate);
  h += roiField('roiHours', '月工时(小时)', c.hoursPerMonth == null ? 160 : c.hoursPerMonth);
  h += roiField('roiElastic', '效率弹性系数', c.elasticity == null ? 0.5 : c.elasticity);
  h += '</div>';
  h += '<p style="font-size:11.5px;color:var(--text3);margin-bottom:12px">折算口径：人效提升 = 综合分提升 ÷ 100 × 弹性系数（默认 0.5，即综合分 +10 分≈人效 +5%）；年化节省 = 人数 × 月工时 × 12 × 人效提升 × 时薪；ROI 倍数 = 年化节省 ÷ 席位成本。参数可按企业真实口径调整。</p>';
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap">'
    + '<button class="btn btn-sm btn-primary" data-action="roiSave" data-id="' + (id || '') + '">保存期次</button>'
    + '<button class="btn btn-sm btn-outline" data-action="roiCancelEdit">取消</button></div>';
  h += '</div>';
  return h;
}

function renderRoiReport(cyc){
  var st = S._roi || {};
  var h = '';
  if (!cyc) {
    h += '<p style="text-align:center;color:var(--text3);padding:24px">'
      + (roiIsAdmin()
          ? '还没有期次。先「新建期次」，把学员测评归属到「前测/后测」，报告才会出数。'
          : '本企业暂无 ROI 期次。平台运营为贵司开通「前测 → 培训 → 后测」期次后，这里会自动出现报告。')
      + '</p>';
    return h;
  }
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:4px 0 12px">';
  h += '<span style="font-size:12.5px;color:var(--text2)">查看期次：</span>';
  h += '<select onchange="S.roiSelectCycle(this.value)" style="padding:6px 9px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:var(--bg)">';
  roiCyclesScoped().forEach(function(c){
    h += '<option value="' + c.id + '"' + (c.id === cyc.id ? ' selected' : '') + '>' + escapeHtml(c.name || c.id) + '</option>';
  });
  h += '</select>';
  h += '<span style="flex:1"></span>';
  h += '<button class="btn btn-sm btn-outline" data-action="roiExportCsv" data-id="' + cyc.id + '">⬇️ 明细 CSV</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="roiExportHtml" data-id="' + cyc.id + '">🖨️ 导出报告(可打印)</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="roiRefresh">↻ 刷新</button>';
  h += '</div>';

  if (st.status === 'loading') return h + '<p style="text-align:center;color:var(--text3);padding:20px">正在汇总前后测数据…</p>';
  if (st.status === 'err') {
    var msg = (st.data && st.data.error) ? st.data.error : ('HTTP ' + (st.code || '?'));
    var hint = msg === 'forbidden' ? '当前账号无权查看该期次（需平台管理员，或该企业自己的企业号）。'
      : (msg === 'cycle not found' ? '期次在云端不存在（可能只存在本地）。' : '请确认已登录管理员账号且云端可连通。');
    return h + '<p style="text-align:center;color:#d94a3d;padding:20px">汇总失败：' + escapeHtml(msg) + '<br><span style="font-size:12px;color:var(--text3)">' + hint + '</span></p>';
  }

  var d = st.data || {};
  var sum = d.summary || {};
  var calc = roiCalc(d, cyc);
  if (!d.paired) {
    h += '<p style="text-align:center;color:var(--text3);padding:20px">本期次暂无「前测+后测都完成」的配对学员。'
      + '<br><span style="font-size:12px">当前：仅前测 ' + (d.preOnly || 0) + ' 人 / 仅后测 ' + (d.postOnly || 0) + ' 人。等同一批学员做完两次测评即可出报告。</span></p>';
  } else {
    h += '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:14px">'
      + aqKpi('配对学员', d.paired + ' 人', '仅前测 ' + (d.preOnly || 0) + ' / 仅后测 ' + (d.postOnly || 0))
      + aqKpi('综合分 前→后', sum.preAvg + ' → ' + sum.postAvg, '平均提升 <b style="color:#2e9e5b">+' + sum.deltaAvg + '</b> 分')
      + aqKpi('达线率（≥' + sum.passLine + '）', sum.postPassRate + '%', '前测 ' + sum.prePassRate + '% → 后测 ' + sum.postPassRate + '%')
      + aqKpi('年化节省', roiMoney(calc.moneyYear), Math.round(calc.hoursYear).toLocaleString() + ' 小时 / 年（人效 +' + (calc.gainPct * 100).toFixed(1) + '%）')
      + aqKpi('ROI 倍数', calc.roi.toFixed(2) + 'x', '成本 ' + roiMoney(calc.cost) + '（' + calc.paired + ' 席 × ¥' + calc.seat + '）')
      + '</div>';

    h += '<div style="font-size:13px;font-weight:600;margin:6px 0 8px">8 维能力：前测（灰）vs 后测（蓝）</div>';
    var dims = sum.dims || {};
    Object.keys(AI_DIMS).forEach(function(k){
      var o = dims[k] || {};
      h += roiDimRow(AI_DIMS[k].shortCn, o.pre, o.post);
    });

    h += '<div style="margin-top:16px;font-size:13px;font-weight:600;margin-bottom:8px">学员明细（' + (d.learners || []).length + ' 人）</div>';
    h += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
      + '<th>学员</th><th>行业×岗位</th><th>前测综合</th><th>后测综合</th><th>提升</th><th>前测时间</th><th>后测时间</th></tr></thead><tbody>';
    (d.learners || []).forEach(function(l){
      var indn = (INDUSTRIES[l.industry] && INDUSTRIES[l.industry].name) || l.industry || '—';
      var roln = (ROLES[l.role] && ROLES[l.role].name) || l.role || '—';
      var dv = Number(l.delta || 0);
      var col = dv > 0 ? '#2e9e5b' : (dv < 0 ? '#d94a3d' : '#8a93a5');
      h += '<tr><td>' + escapeHtml(l.name || l.owner || '—') + '</td>'
        + '<td>' + indn + ' × ' + roln + '</td>'
        + '<td>' + l.pre + '</td><td>' + l.post + '</td>'
        + '<td style="color:' + col + ';font-weight:600">' + (dv > 0 ? '+' : '') + dv + '</td>'
        + '<td>' + (l.preTs ? fmtTs(Number(l.preTs)) : '—') + '</td>'
        + '<td>' + (l.postTs ? fmtTs(Number(l.postTs)) : '—') + '</td></tr>';
    });
    h += '</tbody></table></div>';
    h += '<p style="font-size:11.5px;color:var(--text3);margin-top:10px">配对规则：同一学员「前测取最早一次、后测取最新一次」，避免重复刷分抬高成绩。汇总时间：' + escapeHtml(d.updatedAt || '') + '</p>';
  }
  return h;
}

// ==================== P2-4 批次横向对比（同批次多企业）====================
// 服务端 roi_batch 已按 claims 鉴权：admin 返回批次内全部企业行；
// 企业号只返回自己那一行 + 排名 + 参与企业数——别家企业的名称与数值根本不会下发到浏览器。
function roiBatches(){
  var m = {}, order = [];
  roiCyclesScoped().forEach(function(c){
    var b = String((c && c.batch) || '').trim();
    if (!b) return;
    if (!m[b]) { m[b] = []; order.push(b); }
    m[b].push(c);
  });
  return order.map(function(b){ return { batch: b, cycles: m[b] }; });
}
function fetchRoiBatch(batch, cb){
  cb = cb || function(){};
  try {
    var cfg = cloudConfig();
    if (!cfg || !cfg.supabaseUrl || !batch) { cb(0, null); return; }
    var url = cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/roi_batch';
    fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': cfg.supabaseAnonKey,
        'Authorization': 'Bearer ' + (S._cloudJwt || cfg.supabaseAnonKey)
      },
      body: JSON.stringify({ p_batch: batch })
    })
      .then(function(r){ return r.json().then(function(j){ return { status: r.status, json: j }; }); })
      .then(function(res){ cb(res.status, res.json); })
      .catch(function(){ cb(0, null); });
  } catch(e){ cb(0, null); }
}
// 单行折算：复用与单期次报告完全相同的口径（roiCalc）
function roiBatchRowCalc(r){
  return roiCalc({ paired: r.paired || 0, summary: { deltaAvg: r.deltaAvg || 0 } }, r.params || {});
}
function roiBatchSorted(rows){
  return (rows || []).slice().sort(function(a, b){ return Number(b.deltaAvg || 0) - Number(a.deltaAvg || 0); });
}

function renderRoiBatchCompare(){
  var list = roiBatches();
  if (!list.length) return '';   // 没有任何期次填了批次 → 整块不出现，不干扰原视图
  var isAdmin = roiIsAdmin();

  var sel = S._roiBatch, found = false;
  for (var i = 0; i < list.length; i++) { if (list[i].batch === sel) { found = true; break; } }
  if (!found) sel = list[0].batch;
  S._roiBatch = sel;

  var scope = isAdmin ? 'admin' : 'ent';
  var ck = S._roiBatchCache;
  if (!ck || ck.batch !== sel || ck.scope !== scope) {
    S._roiBatchCache = { batch: sel, scope: scope, status: 'loading', data: null };
    fetchRoiBatch(sel, function(st, j){
      if (S._roiBatch !== sel) return;  // 期间切换了批次，丢弃过期响应
      S._roiBatchCache = { batch: sel, scope: scope, status: (st === 200 && j && j.ok) ? 'ok' : 'err', data: j, code: st };
      if (S.view === 'admin' && S.adminTab === 'roi') render();
    });
  }

  var h = '<div style="margin-top:24px;padding-top:18px;border-top:1px dashed var(--border)">';
  h += '<div class="section-title" style="font-size:14px"><span class="st-ico">📊</span>批次横向对比</div>';
  h += '<p style="font-size:12px;color:var(--text2);margin-bottom:10px">同一「对比批次」下的多家企业期次并排对比（按平均提升排序）。'
    + (isAdmin ? '平台管理员可见全部企业列。' : '企业账号仅可查看本企业那一列，其他企业数据不对企业开放。') + '</p>';

  h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:12px">';
  h += '<span style="font-size:12.5px;color:var(--text2)">对比批次：</span>';
  h += '<select onchange="S.roiBatchSelect(this.value)" style="padding:6px 9px;border:1px solid var(--border);border-radius:8px;font-size:13px;background:var(--bg)">';
  list.forEach(function(x){
    h += '<option value="' + escapeHtml(x.batch) + '"' + (x.batch === sel ? ' selected' : '') + '>'
      + escapeHtml(x.batch) + '（' + x.cycles.length + ' 家）</option>';
  });
  h += '</select>';
  h += '<span style="flex:1"></span>';
  h += '<button class="btn btn-sm btn-outline" data-action="roiBatchExportCsv">⬇️ 对比 CSV</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="roiBatchRefresh">↻ 刷新</button>';
  h += '</div>';

  var st = S._roiBatchCache || {};
  if (st.status === 'loading') {
    h += '<p style="text-align:center;color:var(--text3);padding:18px">正在汇总批次数据…</p></div>';
    return h;
  }
  if (st.status === 'err') {
    var msg = (st.data && st.data.error) ? st.data.error : ('HTTP ' + (st.code || '?'));
    var hint = msg === 'forbidden'
      ? '当前账号不在该批次内（需平台为其建好带批次的期次）。'
      : (msg === 'batch not found' ? '该批次云端无数据（可能只存在本地，或期次未同步到云端）。' : '请确认云端可连通。');
    h += '<p style="text-align:center;color:#d94a3d;padding:18px">对比加载失败：' + escapeHtml(msg)
      + '<br><span style="font-size:12px;color:var(--text3)">' + hint + '</span></p></div>';
    return h;
  }

  var d = st.data || {};
  var rows = roiBatchSorted(d.rows);

  if (!isAdmin && d.myRank) {
    h += '<div style="padding:10px 12px;background:var(--card2,#f5f7fb);border:1px solid var(--border);border-radius:10px;margin-bottom:10px;font-size:13px">'
      + '本企业在同批次 <b>' + (d.totalCompanies || 0) + '</b> 家企业中，平均提升排名 <b style="color:#3b6fe0">第 ' + d.myRank + '</b>。'
      + '<span style="color:var(--text3);font-size:11.5px">（排名口径：后测均分 − 前测均分）</span></div>';
  }

  h += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
    + '<th>排名</th><th>企业</th><th>阶段</th><th>配对人数</th><th>前测均分</th><th>后测均分</th><th>平均提升</th><th>达线率</th><th>年化节省</th><th>ROI</th>'
    + '</tr></thead><tbody>';

  var lastDelta = null, lastRank = 0;
  rows.forEach(function(r, idx){
    var dl = Number(r.deltaAvg || 0);
    // 同分并列（小数比较留容差）
    var rank = (lastDelta !== null && Math.abs(dl - lastDelta) < 0.0001) ? lastRank : (idx + 1);
    lastDelta = dl; lastRank = rank;
    var rankText = isAdmin ? ('第 ' + rank) : ('第 ' + (d.myRank || rank));
    var col = dl > 0 ? '#2e9e5b' : (dl < 0 ? '#d94a3d' : '#8a93a5');
    var calc = roiBatchRowCalc(r);
    var passCell = (r.paired ? (r.prePassRate + '% → ' + r.postPassRate + '%') : '—');
    h += '<tr>'
      + '<td style="font-weight:600">' + rankText + '</td>'
      + '<td>' + escapeHtml(r.company || '平台通用') + '</td>'
      + '<td><span style="color:' + (ROI_PHASE_COLOR[r.phase] || '#888') + ';font-weight:600">●</span> ' + (ROI_PHASE[r.phase] || r.phase || '—') + '</td>'
      + '<td>' + (r.paired || 0) + '</td>'
      + '<td>' + (r.paired ? r.preAvg : '—') + '</td>'
      + '<td>' + (r.paired ? r.postAvg : '—') + '</td>'
      + '<td style="color:' + col + ';font-weight:600">' + (r.paired ? ((dl > 0 ? '+' : '') + dl) : '—') + '</td>'
      + '<td>' + passCell + '</td>'
      + '<td>' + (r.paired ? roiMoney(calc.moneyYear) : '—') + '</td>'
      + '<td>' + (r.paired && calc.cost > 0 ? calc.roi.toFixed(2) + 'x' : '—') + '</td>'
      + '</tr>';
  });

  if (!isAdmin && (d.othersCount || 0) > 0) {
    h += '<tr style="background:var(--card2,#f7f9fc)"><td>—</td>'
      + '<td colspan="9" style="color:var(--text3);font-size:12.5px">其他 ' + d.othersCount
      + ' 家企业（同批次共 ' + (d.totalCompanies || 0) + ' 家）· 数据仅平台可见</td></tr>';
  }
  h += '</tbody></table></div>';

  if (rows.some(function(r){ return !r.paired; })) {
    h += '<p style="font-size:11.5px;color:var(--text3);margin-top:10px">提示：标「—」的企业尚未完成「前测 + 后测」配对，提升与 ROI 待两次测评齐全后自动出数。</p>';
  }
  h += '<p style="font-size:11.5px;color:var(--text3);margin-top:6px">折算口径与单期次报告一致：人效提升 = 平均提升 ÷ 100 × 弹性系数，年化节省 = 人数 × 月工时 × 12 × 人效提升 × 时薪；ROI = 年化节省 ÷ 席位成本。</p>';
  h += '</div>';
  return h;
}

S.roiBatchSelect = function(b){ S._roiBatch = b; S._roiBatchCache = null; render(); };
S.roiBatchRefresh = function(){ S._roiBatchCache = null; render(); };
S.roiBatchExportCsv = function(){
  var ck = S._roiBatchCache;
  if (!ck || ck.status !== 'ok' || !ck.data) { alert('暂无可导出的对比数据'); return; }
  var d = ck.data, isAdmin = roiIsAdmin();
  var rows = roiBatchSorted(d.rows);
  var out = [];
  out.push(['对比批次', ck.batch]);
  out.push(['参与企业数', d.totalCompanies || 0, '导出范围', isAdmin ? '全部企业' : '仅本企业']);
  if (!isAdmin && d.myRank) out.push(['本企业排名', '第 ' + d.myRank + ' / ' + (d.totalCompanies || 0)]);
  out.push([]);
  out.push(['排名', '企业', '阶段', '配对人数', '前测均分', '后测均分', '平均提升', '前测达线率(%)', '后测达线率(%)', '年化节省(元)', 'ROI倍数', '席位成本(元)']);
  var lastDelta = null, lastRank = 0;
  rows.forEach(function(r, idx){
    var dl = Number(r.deltaAvg || 0);
    var rank = (lastDelta !== null && Math.abs(dl - lastDelta) < 0.0001) ? lastRank : (idx + 1);
    lastDelta = dl; lastRank = rank;
    var calc = roiBatchRowCalc(r);
    out.push([
      isAdmin ? rank : (d.myRank || ''),
      r.company || '平台通用',
      ROI_PHASE[r.phase] || r.phase || '',
      r.paired || 0,
      r.paired ? r.preAvg : '',
      r.paired ? r.postAvg : '',
      r.paired ? dl : '',
      r.paired ? r.prePassRate : '',
      r.paired ? r.postPassRate : '',
      r.paired ? Math.round(calc.moneyYear) : '',
      r.paired && calc.cost > 0 ? calc.roi.toFixed(2) : '',
      r.paired ? calc.cost : ''
    ]);
  });
  var csv = '\ufeff' + out.map(function(r){ return r.map(csvCell).join(','); }).join('\r\n');
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_ROI批次对比_' + String(ck.batch || 'batch').replace(/[\\/:*?"<>|]/g, '') + '_' + fmtTs(Date.now()).replace(/[-: ]/g, '') + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出批次对比 CSV（' + rows.length + ' 家）');
};

function renderAdminRoi(){
  var isAdmin = roiIsAdmin();
  var list = roiCyclesScoped();
  var act0 = roiActiveCycleScoped();
  var selId = S._roiCycleId || (act0 ? act0.id : ((list[0] && list[0].id) || ''));
  var cyc = null;
  for (var i = 0; i < list.length; i++) { if (list[i].id === selId) { cyc = list[i]; break; } }
  if (!cyc && list.length) cyc = list[0];
  S._roiCycleId = cyc ? cyc.id : '';
  // 作用域切换（管理员 ↔ 企业号）时清掉可能越权的报告缓存
  if (S._roi && S._roi.cycleId !== S._roiCycleId) S._roi = null;

  // 企业号首次进入且本地无期次：主动拉一次云端（期次由平台运营在别处创建）
  if (!list.length && !isAdmin && !S._roiHydrated) {
    S._roiHydrated = true;
    try {
      DB.hydrate(function(){
        if (S.view === 'admin' && S.adminTab === 'roi') render();
      });
    } catch(e){}
  }

  if (cyc && (!S._roi || S._roi.cycleId !== cyc.id)) {
    S._roi = { cycleId: cyc.id, status: 'loading', data: null };
    fetchRoi(cyc.id, function(st, j){
      S._roi = { cycleId: cyc.id, status: (st === 200 && j && j.ok) ? 'ok' : 'err', data: j, code: st };
      if (S.view === 'admin' && S.adminTab === 'roi') render();
    });
  }

  var html = '<div class="card slide-up">';
  html += '<div class="section-title"><span class="st-ico">📈</span>' + (isAdmin ? '前后测 ROI 报告（续费证据）' : '本企业培训 ROI 报告') + '</div>';
  html += '<p style="font-size:12.5px;color:var(--text2);margin-bottom:12px">把「培训前测 → 培训后测」的能力提升，折算成企业听得懂的三件事：<b>提升幅度</b>、<b>达线率</b>、<b>年化节省与 ROI 倍数</b>。学员在所属企业下做测评会自动归入当前期次的对应阶段。'
    + (isAdmin ? '' : ' 你可随时导出明细 CSV 或可打印报告，用于内部复盘与续约评估。') + '</p>';

  // 当前期次状态条（企业号只读：看不到切换阶段与新建入口）
  var act = act0;
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 12px;background:var(--card2,#f5f7fb);border:1px solid var(--border);border-radius:10px;margin-bottom:14px">';
  html += '<span style="font-size:12.5px;color:var(--text2)">当前生效期次：</span>';
  if (act) {
    html += '<b style="font-size:13px">' + escapeHtml(act.name || act.id) + '</b>';
    html += '<span style="font-size:12px;color:' + (ROI_PHASE_COLOR[act.phase] || '#888') + ';font-weight:600">● ' + (ROI_PHASE[act.phase] || act.phase) + '</span>';
    if (isAdmin) {
      html += '<span style="flex:1"></span><span style="font-size:11.5px;color:var(--text3)">切换阶段：</span>';
      ['pre', 'post', 'closed'].forEach(function(p){
        html += '<button class="btn btn-sm ' + (act.phase === p ? 'btn-primary' : 'btn-outline') + '" data-action="roiSetPhase" data-id="' + act.id + '" data-st="' + p + '">' + ROI_PHASE[p] + '</button>';
      });
    } else {
      html += '<span style="flex:1"></span><span style="font-size:11.5px;color:var(--text3)">阶段由平台运营统一切换，如需调整（如开始后测）请联系统营。</span>';
    }
  } else {
    html += '<span style="color:var(--text3);font-size:12.5px">' + (isAdmin ? '未激活（学员测评暂不计入任何期次）' : '本企业暂未开训（平台运营开通期次后自动显示报告）') + '</span>';
  }
  if (isAdmin) html += '<button class="btn btn-sm btn-outline" data-action="roiNew">＋ 新建期次</button>';
  html += '</div>';

  // 期次列表
  if (list.length) {
    html += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
      + '<th>期次名称</th><th>所属企业</th><th>阶段</th><th>席位/时薪</th><th>状态</th>'
      + (isAdmin ? '<th>操作</th>' : '') + '</tr></thead><tbody>';
    list.forEach(function(c){
      html += '<tr>'
        + '<td>' + escapeHtml(c.name || c.id) + '</td>'
        + '<td>' + escapeHtml(c.company || '平台通用') + '</td>'
        + '<td><span style="color:' + (ROI_PHASE_COLOR[c.phase] || '#888') + ';font-weight:600">●</span> ' + (ROI_PHASE[c.phase] || c.phase || '—') + '</td>'
        + '<td>¥' + roiNum(c.seatPrice, 399) + ' / ¥' + roiNum(c.hourlyRate, 80) + '</td>'
        + '<td>' + (c.active ? '<span style="color:#2e9e5b;font-weight:600">生效中</span>' : '<span style="color:var(--text3)">未激活</span>') + '</td>'
        + (isAdmin
            ? '<td style="white-space:nowrap">'
              +   '<button class="btn btn-sm btn-outline" data-action="roiEdit" data-id="' + c.id + '">编辑</button> '
              +   (c.active ? '' : '<button class="btn btn-sm btn-outline" data-action="roiActivate" data-id="' + c.id + '">激活</button> ')
              +   '<button class="btn btn-sm btn-outline" data-action="roiDelete" data-id="' + c.id + '">删除</button>'
              + '</td>'
            : '')
        + '</tr>';
    });
    html += '</tbody></table></div>';
  }

  html += renderRoiReport(cyc);
  html += renderRoiBatchCompare();
  html += '</div>';

  if (isAdmin && S._roiEditId !== undefined && S._roiEditId !== null) html += renderRoiEditForm();
  return html;
}

// ---- 期次 CRUD（写操作限平台管理员；企业号为只读）----
S.roiSelectCycle = function(id){
  if (!roiCycleMine(DB.get('quiz_cycles', id))) { showToast('无权查看该期次'); return; }
  S._roiCycleId = id; S._roi = null; render();
};
S.roiRefresh = function(){ S._roi = null; render(); };
S.roiNew = function(){ if (!roiRequireAdmin()) return; S._roiEditId = ''; render(); };
S.roiEdit = function(id){ if (!roiRequireAdmin()) return; S._roiEditId = id; render(); };
S.roiCancelEdit = function(){ S._roiEditId = null; render(); };
S.roiSave = function(id){
  if (!roiRequireAdmin()) return;
  var name = ((document.getElementById('roiName') || {}).value || '').trim();
  if (!name) { alert('请填写期次名称'); return; }
  var coId = (document.getElementById('roiCo') || {}).value || '';
  var coName = '';
  if (coId) { var co = DB.get('companies', coId); coName = (co && co.name) || coId; }
  var old = id ? (DB.get('quiz_cycles', id) || {}) : {};
  var rec = {
    id: id || uid('cyc_'),
    ts: old.ts || Date.now(),
    name: name,
    companyId: coId,
    company: coName,
    // P2-4：对比批次——同名即同批次，用于多企业横向对比（空=不参与对比）
    batch: String(((document.getElementById('roiBatch') || {}).value) || '').trim(),
    phase: old.phase || 'pre',                 // 新期次默认从「前测中」开始
    active: old.active === undefined ? true : old.active,
    seatPrice: roiNum((document.getElementById('roiSeat') || {}).value, 399),
    hourlyRate: roiNum((document.getElementById('roiRate') || {}).value, 80),
    hoursPerMonth: roiNum((document.getElementById('roiHours') || {}).value, 160),
    elasticity: roiNum((document.getElementById('roiElastic') || {}).value, 0.5),
    ownerKey: (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '',
    companyKey: coName || 'platform'
  };
  // RLS 需要 company 或 ownerKey 之一匹配；平台通用期次靠 ownerKey=admin 可见
  DB.put('quiz_cycles', rec);
  S._roiEditId = null;
  S._roiCycleId = rec.id;
  S._roi = null;
  showToast(id ? '期次已保存' : '期次已创建（默认「前测中」）');
  if (S.view === 'admin') render();
};
S.roiActivate = function(id){
  if (!roiRequireAdmin()) return;
  roiCycles().forEach(function(c){ if (c && c.id !== id && c.active) { c.active = false; DB.put('quiz_cycles', c); } });
  var c = DB.get('quiz_cycles', id);
  if (c) { c.active = true; DB.put('quiz_cycles', c); }
  S._roiCycleId = id; S._roi = null;
  showToast('已激活期次，学员测评将计入该期次');
  render();
};
S.roiSetPhase = function(id, phase){
  if (!roiRequireAdmin()) return;
  var c = DB.get('quiz_cycles', id);
  if (!c) return;
  c.phase = phase; c.active = true;
  roiCycles().forEach(function(x){ if (x && x.id !== id && x.active) { x.active = false; DB.put('quiz_cycles', x); } });
  DB.put('quiz_cycles', c);
  S._roiCycleId = id; S._roi = null;
  showToast('阶段已切换为「' + (ROI_PHASE[phase] || phase) + '」');
  render();
};
S.roiDelete = function(id){
  if (!roiRequireAdmin()) return;
  var c = DB.get('quiz_cycles', id);
  if (!c) return;
  if (!confirm('删除期次「' + (c.name || id) + '」？已产生的测评记录不会被删除，但会失去期次归属（不再进入本报告）。')) return;
  DB.del('quiz_cycles', id);
  if (S._roiCycleId === id) { S._roiCycleId = ''; S._roi = null; }
  showToast('期次已删除');
  render();
};

// ---- 导出 ----
function roiCurrentData(){
  var d = (S._roi && S._roi.data) || null;
  return (d && d.ok) ? d : null;
}
S.roiExportCsv = function(){
  var d = roiCurrentData();
  if (!d) { alert('暂无可导出的报告数据'); return; }
  var cyc = DB.get('quiz_cycles', d.cycle) || {};
  var calc = roiCalc(d, cyc);
  var rows = [];
  rows.push(['期次', cyc.name || d.cycleName || d.cycle]);
  rows.push(['所属企业', cyc.company || '平台通用']);
  rows.push(['配对学员', d.paired, '仅前测', d.preOnly || 0, '仅后测', d.postOnly || 0]);
  rows.push(['前测均分', d.summary.preAvg, '后测均分', d.summary.postAvg, '平均提升', d.summary.deltaAvg]);
  rows.push(['前测达线率(%)', d.summary.prePassRate, '后测达线率(%)', d.summary.postPassRate, '达线分', d.summary.passLine]);
  rows.push(['人效提升(%)', (calc.gainPct * 100).toFixed(1), '年化省工时', Math.round(calc.hoursYear), '年化节省(元)', Math.round(calc.moneyYear), '席位成本(元)', calc.cost, 'ROI倍数', calc.roi.toFixed(2)]);
  rows.push([]);
  var dimKeys = Object.keys(AI_DIMS);
  var head = ['学员', '归属', '行业', '岗位', '前测综合', '后测综合', '提升', '前测时间', '后测时间'];
  dimKeys.forEach(function(k){ head.push('前测-' + AI_DIMS[k].shortCn); });
  dimKeys.forEach(function(k){ head.push('后测-' + AI_DIMS[k].shortCn); });
  rows.push(head);
  (d.learners || []).forEach(function(l){
    var indn = (INDUSTRIES[l.industry] && INDUSTRIES[l.industry].name) || l.industry || '';
    var roln = (ROLES[l.role] && ROLES[l.role].name) || l.role || '';
    var r = [l.name || '', l.owner || '', indn, roln, l.pre, l.post, l.delta,
      l.preTs ? fmtTs(Number(l.preTs)) : '', l.postTs ? fmtTs(Number(l.postTs)) : ''];
    dimKeys.forEach(function(k){ r.push((l.preDims && l.preDims[k]) || 0); });
    dimKeys.forEach(function(k){ r.push((l.postDims && l.postDims[k]) || 0); });
    rows.push(r);
  });
  var csv = '﻿' + rows.map(function(r){ return r.map(csvCell).join(','); }).join('\r\n');
  var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_ROI_' + (cyc.name || 'report').replace(/[\\/:*?"<>|]/g, '') + '_' + fmtTs(Date.now()).replace(/[-: ]/g, '') + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出 ROI 明细 CSV');
};

// 导出可直接发给企业 / 打印成 PDF 的独立 HTML 报告
S.roiExportHtml = function(){
  var d = roiCurrentData();
  if (!d) { alert('暂无可导出的报告数据'); return; }
  var cyc = DB.get('quiz_cycles', d.cycle) || {};
  var sum = d.summary || {};
  var calc = roiCalc(d, cyc);
  var dimKeys = Object.keys(AI_DIMS);
  var e = escapeHtml;
  var h = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<title>AI 能力训战 ROI 报告 · ' + e(cyc.name || d.cycleName || '') + '</title>'
    + '<style>body{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;max-width:860px;margin:32px auto;padding:0 20px;color:#1c2430;line-height:1.6}'
    + 'h1{font-size:22px;margin:0 0 6px}h2{font-size:15px;margin:26px 0 10px;padding-left:9px;border-left:3px solid #3b6fe0}'
    + '.sub{color:#6b7688;font-size:12.5px;margin-bottom:22px}'
    + '.kpis{display:flex;gap:10px;flex-wrap:wrap;margin:14px 0}'
    + '.kpi{flex:1;min-width:120px;border:1px solid #e3e8f0;border-radius:10px;padding:12px 14px;background:#f7f9fc}'
    + '.kpi .t{font-size:11.5px;color:#6b7688}.kpi .v{font-size:19px;font-weight:700;margin-top:4px}.kpi .s{font-size:11px;color:#8a93a5;margin-top:3px}'
    + 'table{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:8px}'
    + 'th,td{border-bottom:1px solid #eaedf3;padding:7px 8px;text-align:left}th{background:#f5f7fb;font-weight:600;font-size:12px}'
    + '.up{color:#2e9e5b;font-weight:600}.down{color:#d94a3d;font-weight:600}'
    + 'footer{margin-top:28px;font-size:11.5px;color:#8a93a5;border-top:1px solid #eaedf3;padding-top:12px}'
    + '@media print{body{margin:0;padding:0}.noprint{display:none}}</style></head><body>';
  h += '<h1>AI 能力训战 · 前后测 ROI 报告</h1>';
  h += '<div class="sub">' + e(cyc.name || d.cycleName || d.cycle) + '　|　' + e(cyc.company || '平台通用')
    + '　|　生成时间 ' + new Date().toLocaleString('zh-CN') + '　|　AIDAX · AI达学</div>';

  h += '<h2>核心结论</h2><div class="kpis">'
    + '<div class="kpi"><div class="t">配对学员</div><div class="v">' + d.paired + ' 人</div><div class="s">仅前测 ' + (d.preOnly || 0) + ' / 仅后测 ' + (d.postOnly || 0) + '</div></div>'
    + '<div class="kpi"><div class="t">综合能力分</div><div class="v">' + sum.preAvg + ' → ' + sum.postAvg + '</div><div class="s">平均提升 +' + sum.deltaAvg + ' 分</div></div>'
    + '<div class="kpi"><div class="t">达线率（≥' + sum.passLine + '）</div><div class="v">' + sum.prePassRate + '% → ' + sum.postPassRate + '%</div><div class="s">后测达线 ' + sum.postPassRate + '%</div></div>'
    + '<div class="kpi"><div class="t">年化节省</div><div class="v">' + roiMoney(calc.moneyYear) + '</div><div class="s">' + Math.round(calc.hoursYear).toLocaleString() + ' 工时/年</div></div>'
    + '<div class="kpi"><div class="t">ROI 倍数</div><div class="v">' + calc.roi.toFixed(2) + 'x</div><div class="s">成本 ' + roiMoney(calc.cost) + '</div></div>'
    + '</div>';

  h += '<h2>8 维能力变化（等级 0-4）</h2><table><thead><tr><th>能力维度</th><th>前测</th><th>后测</th><th>提升</th></tr></thead><tbody>';
  dimKeys.forEach(function(k){
    var o = (sum.dims || {})[k] || {};
    var dv = Number(o.delta || 0);
    h += '<tr><td>' + e(AI_DIMS[k].name) + '</td><td>' + (o.pre || 0) + '</td><td>' + (o.post || 0) + '</td>'
      + '<td class="' + (dv > 0 ? 'up' : (dv < 0 ? 'down' : '')) + '">' + (dv > 0 ? '+' : '') + dv + '</td></tr>';
  });
  h += '</tbody></table>';

  h += '<h2>学员明细</h2><table><thead><tr><th>学员</th><th>行业×岗位</th><th>前测</th><th>后测</th><th>提升</th></tr></thead><tbody>';
  (d.learners || []).forEach(function(l){
    var indn = (INDUSTRIES[l.industry] && INDUSTRIES[l.industry].name) || l.industry || '—';
    var roln = (ROLES[l.role] && ROLES[l.role].name) || l.role || '—';
    var dv = Number(l.delta || 0);
    h += '<tr><td>' + e(l.name || l.owner || '—') + '</td><td>' + e(indn + ' × ' + roln) + '</td><td>' + l.pre + '</td><td>' + l.post + '</td>'
      + '<td class="' + (dv > 0 ? 'up' : (dv < 0 ? 'down' : '')) + '">' + (dv > 0 ? '+' : '') + dv + '</td></tr>';
  });
  h += '</tbody></table>';

  h += '<h2>折算口径</h2><table><tbody>'
    + '<tr><td>人效提升</td><td>综合分提升 ÷ 100 × 弹性系数 ' + calc.k + ' = ' + (calc.gainPct * 100).toFixed(1) + '%</td></tr>'
    + '<tr><td>年化节省工时</td><td>' + calc.paired + ' 人 × ' + calc.hpm + ' 小时/月 × 12 × ' + (calc.gainPct * 100).toFixed(1) + '% = ' + Math.round(calc.hoursYear).toLocaleString() + ' 小时</td></tr>'
    + '<tr><td>年化节省金额</td><td>' + Math.round(calc.hoursYear).toLocaleString() + ' 小时 × ¥' + calc.rate + '/小时 = ' + roiMoney(calc.moneyYear) + '</td></tr>'
    + '<tr><td>席位投资</td><td>' + calc.paired + ' 席 × ¥' + calc.seat + '/人/年 = ' + roiMoney(calc.cost) + '</td></tr>'
    + '<tr><td>ROI 倍数</td><td>' + roiMoney(calc.moneyYear) + ' ÷ ' + roiMoney(calc.cost) + ' = ' + calc.roi.toFixed(2) + ' 倍</td></tr>'
    + '</tbody></table>';

  h += '<footer>口径说明：前测取该学员最早一次、后测取最新一次，避免重复刷分；达线指综合分 ≥ ' + sum.passLine + '。'
    + '折算参数（席位单价 ¥' + calc.seat + '、时薪 ¥' + calc.rate + '、月工时 ' + calc.hpm + ' 小时、弹性系数 ' + calc.k + '）可在系统内按期次调整。'
    + '汇总时间 ' + e(d.updatedAt || '') + '。</footer>';
  h += '<p class="noprint" style="text-align:center;margin-top:22px"><button onclick="window.print()" style="padding:9px 20px;border:0;border-radius:8px;background:#3b6fe0;color:#fff;font-size:13px;cursor:pointer">打印 / 另存为 PDF</button></p>';
  h += '</body></html>';

  var blob = new Blob([h], { type: 'text/html;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_ROI报告_' + (cyc.name || 'report').replace(/[\\/:*?"<>|]/g, '') + '_' + fmtTs(Date.now()).replace(/[-: ]/g, '') + '.html';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出可打印 ROI 报告');
};

// ==================== P3-1 · 企业自上传题库（custom_banks）====================
// 定位：企业把自己岗位的真实题目导入，供本企业学员测评时补充。
// 风险控制（关键）：默认「不参与测评」，只入库可浏览；企业自己开启后，抽题时才优先命中，
//   且测评结果标 customUsed 计数，保证与平台常模 / ROI 的口径可区分（避免自出简单题刷高分）。
var CB_DIMS = ['prompt','tools','data','content','dev','workflow','security','strategy'];
var CB_DIM_LABEL = { prompt:'提示词', tools:'工具', data:'数据', content:'内容', dev:'开发', workflow:'工作流', security:'安全', strategy:'战略' };
var CB_LV_LABEL = { 0:'初阶', 1:'中阶', 2:'高阶' };

function cbSession(){ try { return JSON.parse(localStorage.getItem('ai_training_session') || '{}') || {}; } catch(e){ return {}; } }
function cbIsAdmin(){ return cbSession().role === 'admin'; }
function cbMyCompany(){ var s = cbSession(); return s.company || s.companyId || ''; }
function cbAll(){ return DB.all('custom_banks') || []; }
function cbScoped(){
  if (cbIsAdmin()) return cbAll();
  var s = cbSession(), co = s.company || '', coId = s.companyId || '';
  if (!co && !coId) return [];
  return cbAll().filter(function(x){
    if (!x) return false;
    // company 与 companyId 双轨匹配：历史数据可能只写了其中一个
    if (co && (x.company === co || x.companyId === co)) return true;
    if (coId && (x.companyId === coId || x.company === coId)) return true;
    return false;
  });
}
// 该企业是否允许自建题参与测评（默认关；按企业各自记住）
function cbQuizOnKey(co){ return 'aidax_cb_quiz_' + (co || '__none__'); }
function cbQuizEnabled(){
  try { return localStorage.getItem(cbQuizOnKey(cbMyCompany() || (cbIsAdmin() ? '__admin__' : ''))) === '1'; } catch(e){ return false; }
}
// 抽题命中：仅在该企业开启「参与测评」时生效
function cbPickForQuiz(dim, level){
  try {
    if (!cbQuizEnabled()) return null;
    var co = cbMyCompany();
    var pool = cbScoped().filter(function(x){
      return x && x.status === 'active' && x.dim === dim && Number(x.level) === Number(level);
    });
    if (!pool.length) return null;
    var x = pool[Math.floor(Math.random() * pool.length)];
    var opts = Array.isArray(x.opts) ? x.opts.slice() : [];
    if (opts.length !== 5) return null;
    var best = (typeof x.best === 'number') ? x.best : 0;
    var scores = Array.isArray(x.scores) && x.scores.length === 5 ? x.scores.slice() : (function(){ var s=[0,0,0,0,0]; s[best]=4; return s; })();
    return {
      id: x.id, bank: 'CUSTOM', dim: dim, level: Number(level), custom: true,
      q: x.q, scenario: x.scenario || '', explain: x.explain || '',
      opts: opts, _scores: scores, _best: best
    };
  } catch(e) { return null; }
}

// 简易 CSV 切分（支持双引号包裹与 "" 转义）
function cbParseCsv(text){
  var rows = [], row = [], cur = '', q = false;
  for (var i = 0; i < text.length; i++) {
    var c = text[i], n = text[i+1];
    if (q) {
      if (c === '"' && n === '"') { cur += '"'; i++; }
      else if (c === '"') q = false;
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
      else if (c !== '\r') cur += c;
    }
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(function(r){ return r.some(function(x){ return String(x).trim() !== ''; }); });
}

// 解析导入文本（JSON 优先，其次 CSV）→ {items, errors}
function cbParseInput(text){
  text = String(text || '').trim();
  if (!text) return { items: [], errors: ['内容为空'] };
  if (text[0] === '[' || text[0] === '{') {
    var raw;
    try { raw = JSON.parse(text); } catch(e) { return { items: [], errors: ['JSON 解析失败：' + e.message] }; }
    var arr = Array.isArray(raw) ? raw : (Array.isArray(raw.questions) ? raw.questions : null);
    if (!arr) return { items: [], errors: ['JSON 需为数组，或 {questions:[...]} 结构'] };
    return cbValidate(arr);
  }
  var rows = cbParseCsv(text);
  if (!rows.length) return { items: [], errors: ['CSV 无可读行'] };
  var head = rows[0].map(function(h){ return String(h).trim(); });
  var need = ['dim','level','q','A','B','C','D','E','best'];
  var miss = need.filter(function(k){ return head.indexOf(k) < 0; });
  if (miss.length) return { items: [], errors: ['CSV 表头缺列：' + miss.join(',')] };
  var objs = rows.slice(1).map(function(r){
    var o = {};
    head.forEach(function(h, i){ o[h] = r[i] === undefined ? '' : String(r[i]).trim(); });
    return {
      dim: o.dim, level: o.level, q: o.q, scenario: o.scenario || '', explain: o.explain || '',
      opts: [o.A, o.B, o.C, o.D, o.E], best: o.best
    };
  });
  return cbValidate(objs);
}

function cbBestIndex(v){
  if (typeof v === 'number' && v >= 0 && v <= 4) return v;
  var s = String(v == null ? '' : v).trim().toUpperCase();
  if (/^[A-E]$/.test(s)) return s.charCodeAt(0) - 65;
  if (/^[0-4]$/.test(s)) return parseInt(s, 10);
  return -1;
}

// 校验并规整为可入库记录（不含企业/归属字段，由调用方补齐）
function cbValidate(arr){
  var items = [], errors = [];
  arr.forEach(function(o, idx){
    var no = idx + 1;
    var dim = String(o.dim || '').trim();
    var lv = parseInt(o.level, 10);
    var q = String(o.q || '').trim();
    var opts = (o.opts || []).map(function(x){ return String(x == null ? '' : x).trim(); });
    var best = cbBestIndex(o.best);
    if (CB_DIMS.indexOf(dim) < 0) { errors.push('第' + no + '行 dim 非法（应为 ' + CB_DIMS.join('/') + '）'); return; }
    if (!(lv >= 0 && lv <= 2)) { errors.push('第' + no + '行 level 需为 0/1/2'); return; }
    if (!q) { errors.push('第' + no + '行题干为空'); return; }
    if (opts.length !== 5 || opts.some(function(x){ return !x; })) { errors.push('第' + no + '行需 5 个非空选项'); return; }
    if (best < 0) { errors.push('第' + no + '行 best 需为 A-E 或 0-4'); return; }
    if (new Set(opts).size !== 5) { errors.push('第' + no + '行存在重复选项'); return; }
    var scores = (Array.isArray(o.scores) && o.scores.length === 5) ? o.scores.map(Number) : (function(){ var s=[0,0,0,0,0]; s[best]=4; return s; })();
    items.push({
      dim: dim, level: lv, difficulty: String(o.difficulty || CB_LV_LABEL[lv] || '').trim(),
      scenario: String(o.scenario || '').trim(), q: q, opts: opts,
      scores: scores, best: best, explain: String(o.explain || '').trim()
    });
  });
  return { items: items, errors: errors };
}

/* ===== v230: 邀请码后台（仅平台管理员） =====
   发码走服务端 RPC admin_gen_invites（SECURITY DEFINER + aidax_app_role()='admin'），
   前端只带管理员 JWT，不再暴露 service token。列表/停用/启用同理。 */
function inviteRpc(name, body, cb){
  cb = cb || function(){};
  try {
    var c = (typeof cloudConfig === 'function') ? cloudConfig() : null;
    if (!c || !c.supabaseUrl) { cb(null, {msg:'云端配置缺失，请先在后台配置 Supabase'}); return; }
    if (!S._cloudJwt) { cb(null, {msg:'管理员凭证已过期，请重新用管理员账号登录'}); return; }
    var url = c.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + name;
    fetch(url, {
      method:'POST',
      headers:{ 'Content-Type':'application/json', 'apikey':c.supabaseAnonKey, 'Authorization':'Bearer ' + S._cloudJwt },
      body: JSON.stringify(body || {})
    }).then(function(r){ return r.json().then(function(j){ return {status:r.status, json:j}; }); })
      .then(function(res){
        if (res.status >= 400 || (res.json && res.json.error))
          cb(null, { msg: (res.json && (res.json.message || res.json.error)) || ('RPC 失败（HTTP '+res.status+'）') });
        else cb(res.json, null);
      }).catch(function(e){ cb(null, {msg:'网络错误：'+(e && e.message || '未知')}); });
  } catch(e){ cb(null, {msg:String(e && e.message || e)}); }
}
S.inviteGen = function(){
  var tier = (document.getElementById('ivTier')||{}).value || 'trial';
  var cnt = parseInt((document.getElementById('ivCount')||{}).value, 10) || 10;
  var days = parseInt((document.getElementById('ivDays')||{}).value, 10) || 14;
  var note = ((document.getElementById('ivNote')||{}).value || '').trim();
  S._ivMsg = '正在生成…'; S._ivMsgBad = false; render();
  inviteRpc('admin_gen_invites', { p_tier:tier, p_count:cnt, p_days:days, p_note:note }, function(j, err){
    if (err) { S._ivMsg = err.msg; S._ivMsgBad = true; }
    else if (j && j.ok) {
      S._ivLast = j.codes || [];
      S._ivMsg = '已生成 ' + S._ivLast.length + ' 个' + (tier==='trial'?'体验版':'标准版') + '邀请码，请复制下方码发给学员';
      S._ivMsgBad = false;
      S.inviteLoad();
      return;
    } else { S._ivMsg = (j && j.msg) || '生成失败'; S._ivMsgBad = true; }
    render();
  });
};
S.inviteLoad = function(){
  S._ivLoading = true; render();
  inviteRpc('admin_list_invites', { p_limit:200 }, function(j, err){
    S._ivLoading = false;
    if (err) { S._ivRows = []; S._ivMsg = err.msg; S._ivMsgBad = true; }
    else if (j && j.ok) { S._ivRows = j.rows || []; }
    render();
  });
};
S.inviteToggle = function(code, active){
  inviteRpc('admin_toggle_invite', { p_code:code, p_active:!!active }, function(j, err){
    if (err) { S._ivMsg = err.msg; S._ivMsgBad = true; }
    else if (j && j.ok) { S._ivMsg = '已' + (active?'启用':'停用') + ' ' + code; S._ivMsgBad = false; }
    else { S._ivMsg = (j && j.msg) || '操作失败'; S._ivMsgBad = true; }
    S.inviteLoad();
  });
};
S.inviteCopy = function(){
  var codes = S._ivLast || [];
  if (!codes.length) { showToast('还没有可复制的邀请码'); return; }
  var text = codes.join('\n');
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
    else { var ta=document.createElement('textarea'); ta.value=text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); document.body.removeChild(ta); }
    showToast('已复制 ' + codes.length + ' 个邀请码');
  } catch(e){ showToast('复制失败，请手动选中'); }
};
function renderAdminInvites(){
  if (!S._ivRows && !S._ivLoading && !S._ivMsg) S.inviteLoad();
  var h = '<div class="card slide-up">';
  h += '<div class="section-title"><span class="st-ico">🎟️</span>邀请码管理（平台管理员）</div>';
  h += '<p style="font-size:12.5px;color:var(--text2);margin-bottom:14px">生成后把码发给学员，学员在「邀请码/权益」入口输入即可激活。'
     + '每个码默认<b>限用 1 次</b>，绑定首次激活的账号；体验版 14 天、标准版有效期按下方天数。'
     + '发码权限由服务端校验管理员身份，普通账号无法调用。</p>';

  // 生成表单
  h += '<div style="border:1px solid var(--border);border-radius:10px;padding:14px;margin-bottom:14px;background:var(--card2,#f8fafc)">';
  h += '<div style="font-size:12.5px;font-weight:700;margin-bottom:10px">生成邀请码</div>';
  h += '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end">';
  h += '<label style="font-size:12px;color:var(--text2)">类型<br><select id="ivTier" style="margin-top:4px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px">'
     + '<option value="trial">体验版 ADX-T（14 天完整体验）</option>'
     + '<option value="standard">标准版 ADX-S（全量课程+陪练）</option></select></label>';
  h += '<label style="font-size:12px;color:var(--text2)">数量<br><input id="ivCount" type="number" min="1" max="200" value="10" style="margin-top:4px;width:90px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px"></label>';
  h += '<label style="font-size:12px;color:var(--text2)">有效天数<br><input id="ivDays" type="number" min="1" max="365" value="14" style="margin-top:4px;width:90px;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px"></label>';
  h += '<label style="font-size:12px;color:var(--text2);flex:1;min-width:160px">备注<br><input id="ivNote" placeholder="如：3月企业参训" style="margin-top:4px;width:100%;padding:8px 10px;border:1px solid var(--border);border-radius:8px;font-size:13px"></label>';
  h += '<button class="btn btn-sm btn-primary" data-action="inviteGen">生成</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="inviteLoad">刷新列表</button>';
  h += '</div>';
  if (S._ivMsg) h += '<div style="margin-top:10px;font-size:12.5px;color:'+(S._ivMsgBad?'#c0392b':'#2e9e5b')+'">'+escapeHtml(S._ivMsg)+'</div>';
  h += '</div>';

  // 本批结果
  if (S._ivLast && S._ivLast.length) {
    h += '<div style="border:1px solid #bbf7d0;background:#f0fdf4;border-radius:10px;padding:12px;margin-bottom:14px">';
    h += '<div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><b style="font-size:12.5px;color:#166534">本批生成的邀请码（'+S._ivLast.length+' 个）</b>'
       + '<button class="btn btn-sm btn-outline" data-action="inviteCopy" style="margin-left:auto">一键复制</button></div>';
    h += '<div style="font-family:ui-monospace,Menlo,monospace;font-size:12.5px;line-height:1.9;color:#065f46;user-select:all">'+S._ivLast.map(escapeHtml).join('<br>')+'</div>';
    h += '</div>';
  }

  // 历史列表
  var rows = S._ivRows || [];
  h += '<div style="font-size:12.5px;font-weight:700;margin-bottom:8px">已发放邀请码' + (S._ivLoading?'（加载中…）':'（'+rows.length+'）') + '</div>';
  if (!rows.length && !S._ivLoading) {
    h += '<p style="text-align:center;color:var(--text3);padding:18px">还没有邀请码。用上方表单生成第一批。</p>';
  } else {
    h += '<div style="overflow-x:auto"><table class="log-table"><thead><tr><th>邀请码</th><th>类型</th><th>天数</th><th>使用</th><th>状态</th><th>备注</th><th>操作</th></tr></thead><tbody>';
    rows.forEach(function(r){
      var used = (r.usedCount||0), max = (r.maxUses||0);
      h += '<tr><td style="font-family:ui-monospace,Menlo,monospace;font-size:12px">'+escapeHtml(r.code)+'</td>'
        + '<td>'+(r.tier==='trial'?'体验版':'标准版')+'</td><td>'+(r.days||'')+'</td>'
        + '<td>'+used+'/'+(max||'∞')+'</td>'
        + '<td>'+(r.active ? '<span style="color:#2e9e5b">启用</span>' : '<span style="color:#c0392b">停用</span>')+'</td>'
        + '<td>'+escapeHtml(r.note||'')+'</td>'
        + '<td><button class="btn btn-sm btn-outline" data-action="inviteToggle" data-id="'+escapeHtml(r.code)+'" data-val="'+(r.active?'0':'1')+'">'+(r.active?'停用':'启用')+'</button></td></tr>';
    });
    h += '</tbody></table></div>';
  }
  h += '</div>';
  return h;
}

function renderAdminBank(){
  var isAdmin = cbIsAdmin();
  var co = cbMyCompany();
  var list = cbScoped();
  var active = list.filter(function(x){ return x.status === 'active'; });
  var on = cbQuizEnabled();
  var h = '<div class="card slide-up">';
  h += '<div class="section-title"><span class="st-ico">📥</span>企业题库' + (isAdmin ? '（平台视角 · 全部企业）' : '（' + escapeHtml(co || '本企业') + '）') + '</div>';
  h += '<p style="font-size:12.5px;color:var(--text2);margin-bottom:12px">把本企业岗位的真实题目导入，学员测评时可命中补充。'
     + '<b>默认不参与测评</b>：先入库核对，确认后再打开开关，避免自出简单题把分数刷高、与平台常模失去可比性。</p>';

  // 状态条
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:10px 12px;background:var(--card2,#f5f7fb);border:1px solid var(--border);border-radius:10px;margin-bottom:14px">';
  h += '<span style="font-size:12.5px;color:var(--text2)">已入库：</span><b>' + list.length + '</b><span style="font-size:12px;color:var(--text3)">题（启用 ' + active.length + '）</span>';
  h += '<span style="flex:1"></span>';
  h += '<span style="font-size:12.5px;color:var(--text2)">参与本企业测评：</span>';
  h += '<button class="btn btn-sm ' + (on ? 'btn-primary' : 'btn-outline') + '" data-action="bankToggleQuiz">' + (on ? '已开启' : '已关闭') + '</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="bankTemplate">下载模板</button>';
  h += '<button class="btn btn-sm btn-outline" data-action="bankExport">导出 JSON</button>';
  h += '</div>';

  // 导入区
  h += '<div style="border:1px dashed var(--border);border-radius:10px;padding:12px;margin-bottom:14px">';
  h += '<div style="font-size:12.5px;font-weight:600;margin-bottom:6px">导入题目</div>';
  h += '<p style="font-size:12px;color:var(--text3);margin-bottom:8px">支持 JSON（数组或 {questions:[…]}）与 CSV（表头：dim,level,scenario,q,A,B,C,D,E,best,explain）。best 可写 A–E 或 0–4。</p>';
  h += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px">';
  h += '<input type="file" id="cbFile" accept=".json,.csv,.txt" style="display:none" onchange="S.bankPickFile(event)">';
  h += '<button class="btn btn-sm btn-outline" data-action="bankPick">选择文件…</button>';
  h += '<button class="btn btn-sm btn-primary" data-action="bankImportText">导入下方文本</button>';
  h += '</div>';
  h += '<textarea id="cbText" placeholder=\'粘贴 JSON 或 CSV…\n例：[{"dim":"prompt","level":0,"q":"题干","opts":["A","B","C","D","E"],"best":"B","explain":"解析"}]\' style="width:100%;min-height:96px;padding:9px;border:1px solid var(--border);border-radius:8px;font-size:12.5px;background:var(--bg);font-family:ui-monospace,Menlo,monospace"></textarea>';
  if (S._cbMsg) h += '<div style="margin-top:8px;font-size:12.5px;color:' + (S._cbMsgBad ? '#c0392b' : '#2e9e5b') + '">' + escapeHtml(S._cbMsg) + '</div>';
  h += '</div>';

  // 列表
  if (!list.length) {
    h += '<p style="text-align:center;color:var(--text3);padding:22px">还没有自定义题。先「下载模板」按格式填好再导入。</p>';
    h += '</div>';
    return h;
  }
  var sorted = list.slice().sort(function(a, b){
    var da = CB_DIMS.indexOf(a.dim), db2 = CB_DIMS.indexOf(b.dim);
    if (da !== db2) return da - db2;
    if (Number(a.level) !== Number(b.level)) return Number(a.level) - Number(b.level);
    return (a.ts || 0) - (b.ts || 0);
  });
  h += '<div style="overflow-x:auto"><table class="log-table"><thead><tr>'
     + '<th>维度</th><th>级别</th>' + (isAdmin ? '<th>企业</th>' : '') + '<th>题干</th><th>正确项</th><th>状态</th><th>操作</th></tr></thead><tbody>';
  sorted.forEach(function(x){
    var bi = (typeof x.best === 'number') ? x.best : 0;
    var bestText = (x.opts && x.opts[bi] ? String(x.opts[bi]).slice(0, 24) : '—');
    h += '<tr>'
      + '<td>' + escapeHtml(CB_DIM_LABEL[x.dim] || x.dim) + '</td>'
      + '<td>L' + escapeHtml(String(x.level)) + '</td>'
      + (isAdmin ? '<td>' + escapeHtml(x.company || '—') + '</td>' : '')
      + '<td style="max-width:320px">' + escapeHtml(String(x.q || '').slice(0, 60)) + '</td>'
      + '<td style="max-width:200px;color:var(--text3)">' + escapeHtml(bestText) + '</td>'
      + '<td>' + (x.status === 'active' ? '<span style="color:#2e9e5b;font-weight:600">启用</span>' : '<span style="color:var(--text3)">停用</span>') + '</td>'
      + '<td style="white-space:nowrap">'
      +   '<button class="btn btn-sm btn-outline" data-action="bankToggle" data-id="' + x.id + '">' + (x.status === 'active' ? '停用' : '启用') + '</button> '
      +   '<button class="btn btn-sm btn-outline" data-action="bankDelete" data-id="' + x.id + '">删除</button>'
      + '</td></tr>';
  });
  h += '</tbody></table></div>';
  h += '</div>';
  return h;
}

S.bankPick = function(){
  var el = document.getElementById('cbFile');
  if (el) el.click();
};
S.bankPickFile = function(ev){
  var f = ev && ev.target && ev.target.files && ev.target.files[0];
  if (!f) return;
  var fr = new FileReader();
  fr.onload = function(){
    var t = document.getElementById('cbText');
    if (t) t.value = String(fr.result || '');
    S._cbMsg = '已读入 ' + f.name + '，点「导入下方文本」开始校验入库';
    S._cbMsgBad = false;
    render();
  };
  fr.readAsText(f);
};
S.bankToggleQuiz = function(){
  var co = cbMyCompany() || (cbIsAdmin() ? '__admin__' : '');
  var on = cbQuizEnabled();
  try { localStorage.setItem(cbQuizOnKey(co), on ? '0' : '1'); } catch(e){}
  showToast(on ? '已关闭：自建题不再参与测评' : '已开启：测评将优先命中本企业题');
  render();
};
S.bankImportText = function(){
  var el = document.getElementById('cbText');
  var res = cbParseInput(el ? el.value : '');
  if (!res.items.length) {
    S._cbMsg = (res.errors.length ? res.errors.slice(0, 4).join('；') : '没有可入库的题目');
    S._cbMsgBad = true;
    render();
    return;
  }
  var sess = cbSession();
  var co = cbMyCompany() || sess.companyId || '';
  var coId = sess.companyId || '';
  var owner = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
  var ts = Date.now();
  res.items.forEach(function(it, i){
    DB.put('custom_banks', {
      id: uid('cb_'), ts: ts + i,
      company: co, companyId: coId, ownerKey: owner,
      dim: it.dim, level: it.level, difficulty: it.difficulty,
      scenario: it.scenario, q: it.q, opts: it.opts, scores: it.scores, best: it.best, explain: it.explain,
      status: 'active', source: '企业自上传'
    });
  });
  S._cbMsg = '成功导入 ' + res.items.length + ' 题' + (res.errors.length ? '；另有 ' + res.errors.length + ' 行被跳过（' + res.errors.slice(0, 3).join('；') + '）' : '');
  S._cbMsgBad = res.errors.length > 0;
  var t = document.getElementById('cbText');
  if (t) t.value = '';
  showToast('已导入 ' + res.items.length + ' 题');
  render();
};
S.bankToggle = function(id){
  var x = DB.get('custom_banks', id);
  if (!x) return;
  if (!cbIsAdmin() && cbMyCompany() && x.company !== cbMyCompany() && x.companyId !== cbMyCompany()) { showToast('无权操作其他企业的题'); return; }
  x.status = x.status === 'active' ? 'off' : 'active';
  DB.put('custom_banks', x);
  showToast(x.status === 'active' ? '已启用' : '已停用');
  render();
};
S.bankDelete = function(id){
  var x = DB.get('custom_banks', id);
  if (!x) return;
  if (!cbIsAdmin() && cbMyCompany() && x.company !== cbMyCompany() && x.companyId !== cbMyCompany()) { showToast('无权删除其他企业的题'); return; }
  DB.del('custom_banks', id);
  showToast('已删除');
  render();
};
S.bankTemplate = function(){
  var head = 'dim,level,scenario,q,A,B,C,D,E,best,explain';
  var sample = 'prompt,0,场景：给新品写一页纸卖点,提示词怎么写最省返工？,'
    + '先定受众与三段结构再让AI填,直接让AI自由发挥,只贴参数让AI自己挑,参考竞品话术套用,先写长文再压缩,A,先定结构输出可直接复用';
  var csv = head + '\n' + sample + '\n';
  var blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_企业题库导入模板.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('模板已下载');
};
S.bankExport = function(){
  var list = cbScoped().map(function(x){
    return { dim: x.dim, level: x.level, difficulty: x.difficulty, scenario: x.scenario, q: x.q,
             opts: x.opts, best: x.best, explain: x.explain, status: x.status, company: x.company || '' };
  });
  var blob = new Blob([JSON.stringify({ questions: list }, null, 1)], { type: 'application/json' });
  var a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_企业题库_' + fmtTs(Date.now()).replace(/[-: ]/g, '') + '.json';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出 ' + list.length + ' 题');
};

// ==================== P2 · 测评分析面板（quiz-stats Edge Function 驱动）====================
var QDIM_LABEL = {prompt:'提示词',tools:'工具',data:'数据',content:'内容',dev:'开发',workflow:'工作流',security:'安全',strategy:'策略'};
function aqRateColor(r){ return r>=75?'#2e9e5b':(r>=50?'#e0a400':'#d94a3d'); }
function aqLetter(i){ return String.fromCharCode(65+i); }
function aqKpi(title, val, sub){
  return '<div style="flex:1;min-width:130px;background:var(--card2,#f5f7fb);border:1px solid var(--border,#e6eaf2);border-radius:12px;padding:14px 16px">'
    + '<div style="font-size:12px;color:var(--text3);margin-bottom:6px">'+title+'</div>'
    + '<div style="font-size:22px;font-weight:700;color:var(--text1)">'+val+'</div>'
    + (sub?'<div style="font-size:11.5px;color:var(--text3);margin-top:4px">'+sub+'</div>':'')+'</div>';
}
function aqBar(label, rate, sub){
  return '<div style="display:flex;align-items:center;gap:10px;margin:7px 0">'
    + '<span style="width:84px;flex:none;font-size:12.5px;color:var(--text2);text-align:right">'+label+'</span>'
    + '<span style="flex:1;height:14px;background:var(--card2,#f5f7fb);border-radius:7px;overflow:hidden">'
    + '<span style="display:block;height:100%;width:'+Math.max(2,rate)+'%;background:'+aqRateColor(rate)+';border-radius:7px"></span></span>'
    + '<span style="width:96px;flex:none;font-size:12.5px;color:var(--text1);font-variant-numeric:tabular-nums">'+rate+'%'+(sub?' <span style="color:var(--text3);font-size:11px">'+sub+'</span>':'')+'</span></div>';
}
function renderAdminQuiz() {
  if (S._quizStats === undefined) {
    S._quizStats = null;
    // v137：同报告页，fetchCloud 不回调时会永久停在「加载中」
    setTimeout(function(){
      if (S._quizStats === null) {
        S._quizStats = { error: '请求超时（8 秒无响应）' };
        if (S.view === 'admin' && S.adminTab === 'quiz') render();
      }
    }, 8000);
    fetchCloud('quiz-stats', {}, function(st, j){
      if (st === 200 && j && j.ok && !j.empty) S._quizStats = j;
      else if (j && j.empty) S._quizStats = { empty: true };
      else S._quizStats = { error: (j && j.error) ? String(j.error) : ('HTTP ' + st) };
      if (S.view === 'admin' && S.adminTab === 'quiz') render();
    });
  }
  var d = S._quizStats;
  var html = '<div class="card slide-up"><div class="section-title"><span class="st-ico">📊</span>测评分析（平台级 · 全租户）</div>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:14px"><span class="tag tag-blue">数据来源：quiz_score_log 云端回流</span><button class="btn btn-sm btn-outline" data-action="quizRefresh">🔄 刷新</button></div>';
  if (!d) { html += '<p style="text-align:center;color:var(--text3);padding:30px">正在从云端加载测评数据…</p></div>'; return html; }
  if (d.error) { html += '<p style="color:var(--red);padding:20px">加载失败：'+escapeHtml(d.error)+'<br><span style="color:var(--text3)">排查：①已配置云端 ②当前为管理员账号 ③网络可达（Edge Function quiz-stats）</span></p></div>'; return html; }
  if (d.empty) { html += '<p style="text-align:center;color:var(--text3);padding:30px">暂无测评数据（学员尚未完成测评作答）。</p></div>'; return html; }

  var ov = d.overview;
  html += '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px">'
    + aqKpi('总答题数', ov.total)
    + aqKpi('整体正确率', ov.correctRate + '%', ov.correct + ' / ' + ov.total + ' 正确')
    + aqKpi('覆盖题目', ov.distinctQ + ' 题')
    + aqKpi('数据区间', (ov.firstDate||'?') + '<br>~ ' + (ov.lastDate||'?'))
    + '</div>';

  // v137：加一段「怎么读」，避免只看到正确率数字就误判培训无效
  (function(){
    var cr = ov.correctRate || 0, n = ov.total || 0;
    var notes = [];
    if (n < 200) notes.push('样本仅 <b>' + n + '</b> 答，结论仅供参考；建议覆盖到 200 答以上再做判断。');
    if (cr < 40) notes.push('正确率 <b>' + cr + '%</b> 偏低，常见两种原因：学员<b>快速作答</b>（题目秒过）、或题库<b>难度偏高</b>。先看下方「难度校准」：若高阶也低于 30%，更可能是难度问题；若初阶同样很低，更可能是没认真作答。');
    else if (cr >= 70) notes.push('正确率 <b>' + cr + '%</b> 属健康区间，可重点看「维度掌握度」里低于 40% 的维度作为下一轮培训方向。');
    else notes.push('正确率 <b>' + cr + '%</b> 中等，建议对照「维度掌握度」找最弱 2 个维度，而不是整体加练。');
    html += '<div class="adm-note">💡 <b>怎么读</b>：' + notes.join(' ') + '</div>';
  })();

  // 维度掌握度
  html += '<div class="mt-3" style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">🧩</span>维度掌握度（8 维正确率）</div>';
  (d.byDim||[]).forEach(function(x){ html += aqBar((QDIM_LABEL[x.dim]||x.dim), x.correctRate, x.n+' 答'); });
  html += '</div>';

  // 难度校准
  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">🎚️</span>难度校准（初 / 中 / 高阶正确率）</div>';
  (d.byLevel||[]).forEach(function(x){ var lv = x.lvl==='L0'?'初阶':x.lvl==='L1'?'中阶':x.lvl==='L2'?'高阶':x.lvl; html += aqBar(lv, x.correctRate, x.n+' 答'); });
  html += '</div>';

  // 题库正确率
  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">📚</span>题库正确率（按 bank）</div>';
  (d.byBank||[]).forEach(function(x){ html += aqBar(x.bank, x.correctRate, x.n+' 答'); });
  html += '</div>';

  // 每日趋势
  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">📈</span>每日趋势（答题量 / 正确率）</div>';
  if ((d.byDay||[]).length) {
    html += '<div style="display:flex;gap:8px;align-items:flex-end;overflow-x:auto;padding:6px 2px">';
    (d.byDay||[]).forEach(function(x){
      var h = Math.max(8, Math.round(x.n / Math.max.apply(null, d.byDay.map(function(y){return y.n;})) * 90));
      html += '<div style="flex:none;width:54px;text-align:center">'
        + '<div style="font-size:11px;color:var(--text1);font-weight:600">'+x.correctRate+'%</div>'
        + '<div style="height:'+h+'px;background:'+aqRateColor(x.correctRate)+';border-radius:5px 5px 0 0;margin:3px 0"></div>'
        + '<div style="font-size:10.5px;color:var(--text3)">'+x.n+'</div>'
        + '<div style="font-size:10px;color:var(--text3)">'+x.date.slice(5)+'</div></div>';
    });
    html += '</div>';
  } else { html += '<p style="color:var(--text3)">暂无数据</p>'; }
  html += '</div>';

  // 弱题 / 干扰项质量
  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">🔍</span>弱题 & 干扰项质量排行（正确率最低 15 题）</div>';
  if ((d.weak||[]).length) {
    d.weak.forEach(function(q){
      var topWrong = q.topWrong;
      var warn = (topWrong && q.n >= 3 && topWrong.cnt > q.n * 0.4)
        ? '<span style="color:var(--red);font-size:11.5px">⚠ 干扰项「'+aqLetter(topWrong.opt)+'」过强（'+topWrong.cnt+'/'+q.n+'），建议复核题干与正确项</span>'
        : '';
      html += '<div style="border:1px solid var(--border,#e6eaf2);border-radius:10px;padding:10px 12px;margin:8px 0">';
      html += '<div style="display:flex;gap:8px;align-items:baseline;flex-wrap:wrap">'
        + '<span style="font-weight:600;color:var(--text1)">'+escapeHtml(q.q || '（题目未匹配 · 该题已不在题库，qid '+String(q.qid).slice(0,8)+'）')+'</span>'
        + '<span class="tag tag-blue">'+(QDIM_LABEL[q.dim]||q.dim)+'</span>'
        + '<span class="tag">'+(q.lvl===0?'初':q.lvl===1?'中':q.lvl===2?'高':q.lvl)+'阶</span>'
        + '<span class="tag">'+escapeHtml(q.bank)+'</span>'
        + '<span style="margin-left:auto;font-weight:700;color:'+aqRateColor(q.correctRate)+'">'+q.correctRate+'%</span>'
        + '<span style="font-size:11.5px;color:var(--text3)">'+q.correct+'/'+q.n+'</span></div>';
      // 选项分布
      html += '<div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:8px">';
      (q.opts||[]).forEach(function(optText, i){
        var cnt = (q.choiceDist && q.choiceDist[i]) || 0;
        var pct = q.n ? Math.round(cnt / q.n * 100) : 0;
        var isBest = (i === q.best);
        var isWrong = (topWrong && i === topWrong.opt);
        var col = isBest ? '#2e9e5b' : (isWrong ? '#d94a3d' : '#9aa6b8');
        html += '<div style="flex:none;min-width:120px">'
          + '<div style="font-size:11px;color:var(--text2);margin-bottom:3px">'+aqLetter(i)+'. '+escapeHtml(String(optText||'').slice(0,12))+(isBest?' ✓':'')+'</div>'
          + '<div style="height:8px;background:var(--card2,#f5f7fb);border-radius:4px;overflow:hidden">'
          + '<span style="display:block;height:100%;width:'+Math.max(2,pct)+'%;background:'+col+';border-radius:4px"></span></div>'
          + '<div style="font-size:10.5px;color:var(--text3);margin-top:2px">'+cnt+' 次 · '+pct+'%</div></div>';
      });
      html += '</div>';
      if (warn) html += '<div style="margin-top:6px">'+warn+'</div>';
      html += '</div>';
    });
  } else { html += '<p style="color:var(--text3)">暂无弱题数据</p>'; }
  html += '</div>';

  html += '</div>';
  return html;
}

// ==================== P1-2 下半 · 企业能力报告（向企业交付学习成果）====================
// 复用 quiz-stats Edge Function：scope=enterprises(企业列表) / enterprise(企业聚合) / enterprise_learners(逐学员档案)
// 安全：ent 角色后端强制按其 JWT.companyId 下钻，前端传 tenant 仅 admin 可用；绝不越权看别家企业。
var REPORT_DIMS = ['prompt','tools','data','content','dev','workflow','security','strategy'];

// 逐学员 8 维雷达（dims: {dim: rate0-100|-1}）
function buildLearnerRadarSVG(dims) {
  var order = REPORT_DIMS, N = order.length, W = 300, H = 260, cx = W/2, cy = H/2, R = 84;
  function pt(i, r){ var a = (i/N)*Math.PI*2 - Math.PI/2; return [cx + r*Math.cos(a), cy + r*Math.sin(a)]; }
  var svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+W+' '+H+'" width="'+W+'" height="'+H+'" style="max-width:100%">';
  for (var ring = 1; ring <= 4; ring++) {
    var rr = R*ring/4, pts = [];
    for (var i = 0; i < N; i++){ var p = pt(i, rr); pts.push(p[0].toFixed(1)+','+p[1].toFixed(1)); }
    svg += '<polygon points="'+pts.join(' ')+'" fill="none" stroke="'+(ring===4?'#c7c7cc':'#e5e5ea')+'" stroke-width="'+(ring===4?1.5:1)+'"/>';
  }
  for (var i = 0; i < N; i++){ var p = pt(i, R); svg += '<line x1="'+cx+'" y1="'+cy+'" x2="'+p[0].toFixed(1)+'" y2="'+p[1].toFixed(1)+'" stroke="#e5e5ea" stroke-width="1"/>'; }
  var dpts = [];
  for (var i = 0; i < N; i++){ var v = (dims[order[i]]==null || dims[order[i]]<0) ? 0 : Math.min(100, dims[order[i]])/100; var p = pt(i, R*v); dpts.push(p[0].toFixed(1)+','+p[1].toFixed(1)); }
  svg += '<polygon points="'+dpts.join(' ')+'" fill="rgba(0,113,227,0.18)" stroke="#0071e3" stroke-width="2.5"/>';
  for (var i = 0; i < N; i++) {
    var raw = (dims[order[i]]==null) ? -1 : dims[order[i]];
    var v = (raw<0) ? 0 : Math.min(100, raw)/100;
    var p = pt(i, R*v); var color = v>=0.7?'#30b158':v>=0.4?'#ff9500':'#ff3b30';
    svg += '<circle cx="'+p[0].toFixed(1)+'" cy="'+p[1].toFixed(1)+'" r="3.5" fill="'+color+'" stroke="#fff" stroke-width="2"/>';
    var lp = pt(i, R+20); var anchor = Math.abs(Math.cos((i/N)*Math.PI*2 - Math.PI/2))<0.3?'middle':(Math.cos((i/N)*Math.PI*2 - Math.PI/2)>0?'start':'end');
    var nm = QDIM_LABEL[order[i]]||order[i];
    svg += '<text x="'+lp[0].toFixed(1)+'" y="'+(lp[1]+4).toFixed(1)+'" text-anchor="'+anchor+'" font-family="-apple-system,PingFang SC,sans-serif" font-size="10.5" font-weight="600" fill="#1d1d1f">'+nm+'</text>';
    if (raw>=0) svg += '<text x="'+lp[0].toFixed(1)+'" y="'+(lp[1]+15).toFixed(1)+'" text-anchor="'+anchor+'" font-family="-apple-system,PingFang SC,sans-serif" font-size="9.5" fill="'+color+'">'+Math.round(raw)+'%</text>';
  }
  svg += '</svg>';
  return svg;
}

function reportLearnerCard(l) {
  var dims = l.dims || {};
  var radar = buildLearnerRadarSVG(dims);
  var html = '<div style="border:1px solid var(--border,#e6eaf2);border-radius:12px;padding:12px;background:var(--card,#fff)">';
  html += '<div style="display:flex;gap:8px;align-items:center">'+radar+'<div style="flex:1;min-width:0">';
  html += '<div style="font-weight:700;font-size:14px;color:var(--text1);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">'+escapeHtml(l.label||l.owner)+'</div>';
  html += '<div style="font-size:12px;color:var(--text3);margin-top:2px">综合 <b style="color:'+aqRateColor(l.composite)+'">'+l.composite+'</b>/100 · 覆盖 '+(l.covered||0)+'/8 维 · '+(l.tests||0)+' 答</div>';
  html += '<div style="font-size:11.5px;color:var(--text3);margin-top:3px">最近测评：'+(l.lastTest||'—')+'</div>';
  html += '<button class="btn btn-sm btn-outline mt-1" data-action="reportViewLearner" data-owner="'+escapeHtml(l.owner)+'">查看详情</button>';
  html += '</div></div></div>';
  return html;
}

function loadEnterpriseReport(tenant) {
  S._reportAgg = null; S._reportLearners = null;
  // v137：同上的 8 秒兜底，避免企业报告页永久「加载中」
  setTimeout(function(){
    var stuck = (S._reportAgg === null || S._reportLearners === null);
    if (stuck) {
      if (S._reportAgg === null) S._reportAgg = { error: '请求超时（8 秒无响应）' };
      if (S._reportLearners === null) S._reportLearners = { error: '请求超时（8 秒无响应）' };
      if (S.view === 'admin' && S.adminTab === 'report') render();
    }
  }, 8000);
  fetchCloud('quiz-stats', { scope: 'enterprise', tenant: tenant }, function(st, j){
    if (st===200 && j && !j.error && !j.empty) S._reportAgg = j;
    else if (j && j.empty) S._reportAgg = { empty: true };
    else S._reportAgg = { error: (j&&j.error)?String(j.error):('HTTP '+st) };
    if (S.view==='admin' && S.adminTab==='report') render();
  });
  fetchCloud('quiz-stats', { scope: 'enterprise_learners', tenant: tenant }, function(st, j){
    if (st===200 && j && !j.error && !j.empty) S._reportLearners = j;
    else if (j && j.empty) S._reportLearners = { empty: true };
    else S._reportLearners = { error: (j&&j.error)?String(j.error):('HTTP '+st) };
    if (S.view==='admin' && S.adminTab==='report') render();
  });
}

/* ===================== v262：企业侧轻量学习看板 =====================
   口径：本机按账号分桶的 ai_training_progress（含 v261 交付物 reviews）
        + quiz_results（云端/本机）+ feedback 中 type=deliverable_review（如有）。
   只给 admin / ent 角色使用；企业账号只能看到本企业学员。 */
function learnBoardRows(){
  var s=getSessionSafe()||{};
  if(s.role!=='admin' && s.role!=='ent') return [];
  var emps=teamEmployees()||[];
  var byOwner={};
  emps.forEach(function(e){ var k=empOwnerKey(e)||''; if(k) byOwner[k]=e; });
  var progByOwner={};
  try{
    for(var i=0;i<localStorage.length;i++){
      var k=localStorage.key(i);
      if(!k || k.indexOf('ai_training_progress::')!==0) continue;
      var own=k.slice('ai_training_progress::'.length);
      if(s.role!=='admin' && !byOwner[own]) continue;
      try{ progByOwner[own]=JSON.parse(localStorage.getItem(k)||'{}')||{}; }catch(e){}
    }
    if(s.role==='admin'){
      var old=localStorage.getItem('ai_training_progress');
      if(old){ try{ progByOwner['']=JSON.parse(old)||{}; }catch(e){} }
    }
  }catch(e){}
  // 没有档案但有学习记录的人也列出来，避免进度丢失在统计里
  Object.keys(progByOwner).forEach(function(own){
    if(own && !byOwner[own]) byOwner[own]={name:own,company:'',role:'',ownerKey:own};
  });
  var quizzes=[];
  try{ quizzes=(DB.all('quiz_results')||[]).slice(); }catch(e){}
  try{
    var lq=JSON.parse(localStorage.getItem('aidax_quiz_results')||'[]');
    if(Array.isArray(lq)) quizzes=quizzes.concat(lq);
  }catch(e){}
  var quizByOwner={};
  quizzes.forEach(function(q){
    var own=q.ownerKey||q.owner||'';
    if(!own || (s.role!=='admin' && !byOwner[own])) return;
    var prev=quizByOwner[own];
    if(!prev || (q.ts||0)>=(prev.ts||0)) quizByOwner[own]=q;
  });
  var reviewsByOwner={};
  try{
    (DB.all('feedback')||[]).forEach(function(f){
      if(!f || f.type!=='deliverable_review') return;
      var own=f.ownerKey||'';
      if(!own || (s.role!=='admin' && !byOwner[own])) return;
      (reviewsByOwner[own]=reviewsByOwner[own]||[]).push(f);
    });
  }catch(e){}
  var rows=[];
  Object.keys(byOwner).sort().forEach(function(own){
    var e=byOwner[own]||{};
    var cp=progByOwner[own]||{};
    var cids=Object.keys(cp).filter(function(k){ return cp[k] && typeof cp[k]==='object'; });
    var done=0,total=0,pass=0,fail=0,last=0,mods=[],revs=[];
    cids.forEach(function(cid){
      var m=cp[cid]||{};
      var uDone=Number(m.doneCount||0), uTotal=Number(m.unitCount||0);
      if(!uTotal && m.units) uTotal=Object.keys(m.units).length;
      done+=uDone; total+=uTotal;
      var rv=m.reviews||{};
      var p=0,f=0;
      Object.keys(rv).forEach(function(k){ var r=rv[k]||{}; if(r.ok) p++; else f++; revs.push({cid:cid, unit:k, score:r.score!=null?Number(r.score):null, ok:!!r.ok, verdict:r.verdict||'', source:r.source||'', ts:Number(r.ts||0)||0}); });
      pass+=p; fail+=f;
      last=Math.max(last,Number(m.updatedAt||0)||0);
      mods.push({cid:cid,pct:Number(m.pct||0),done:uDone,total:uTotal,pass:p,fail:f});
    });
    (reviewsByOwner[own]||[]).forEach(function(f){
      if(f.ok) pass++; else fail++;
      last=Math.max(last,Number(f.ts||0)||0);
    });
    var q=quizByOwner[own]||{};
    var composite=(q.composite!=null?Number(q.composite):null);
    if(isNaN(composite)) composite=null;
    var status=pass>0?'pass':(fail>0?'fail':(total>0?'learning':'pending'));
    rows.push({
      owner:own, name:e.name||e.user||own||'匿名学员', company:e.company||'', role:e.role||'',
      composite:composite, quizAt:q.ts||0,
      done:done,total:total,pct:total?Math.round(done/total*100):0,
      pass:pass,fail:fail,status:status,last:last,mods:mods,
      dims:(q.dims && typeof q.dims==='object')?q.dims:null,
      revs:revs.slice().sort(function(a,b){ return (b.ts||0)-(a.ts||0); })
    });
  });
  return rows.sort(function(a,b){ return (b.last||0)-(a.last||0); });
}
function learnBoardData(){
  var rows=learnBoardRows();
  var f=S._learnFilter||(S._learnFilter={q:'',course:'all',status:'all'});
  var cids={};
  rows.forEach(function(r){ r.mods.forEach(function(m){ cids[m.cid]=1; }); });
  var all=Object.keys(cids).sort();
  var shown=rows.filter(function(r){
    if(f.course!=='all' && !r.mods.some(function(m){return m.cid===f.course;})) return false;
    if(f.status!=='all' && r.status!==f.status) return false;
    if(f.q){
      var q=String(f.q).toLowerCase();
      if((r.name+' '+r.company+' '+r.role+' '+r.owner).toLowerCase().indexOf(q)<0) return false;
    }
    return true;
  });
  var doneTotal=shown.reduce(function(a,r){return a+r.done;},0);
  var unitTotal=shown.reduce(function(a,r){return a+r.total;},0);
  var quizN=shown.filter(function(r){return r.composite!=null;}).length;
  var revPass=shown.filter(function(r){return r.pass>0;}).length;
  var avg=quizN?Math.round(shown.reduce(function(a,r){return a+(r.composite||0);},0)/quizN):0;
  return {all:rows,shown:shown,cids:all,f:f,doneTotal:doneTotal,unitTotal:unitTotal,quizN:quizN,revPass:revPass,avg:avg};
}
function renderAdminLearnBoard(){
  var s=getSessionSafe()||{};
  if(s.role!=='admin' && s.role!=='ent') return '<div class="card"><p style="padding:20px;color:var(--text3)">仅企业/平台管理员可用。</p></div>';
  var d=learnBoardData();
  var stName={pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'};
  var html='<div class="card slide-up"><div class="section-title"><span class="st-ico">📚</span>企业学习看板（轻量版）</div>'
    +'<div style="font-size:12.5px;color:var(--text3);margin-bottom:12px">口径：本机按账号分桶的课程进度 + 交付物评审（v261 起）+ 云端测评记录；同一台设备上切换账号学习的记录会自动汇总，跨设备需企业账号统一登录后再统计。</div>'
    +'<div class="stat-grid">'
    +'<div class="stat-card"><div class="stat-value" style="color:var(--blue)">'+d.shown.length+'</div><div class="stat-label">学员</div></div>'
    +'<div class="stat-card"><div class="stat-value" style="color:var(--green)">'+d.quizN+'</div><div class="stat-label">已测评 · 均分 '+d.avg+'</div></div>'
    +'<div class="stat-card"><div class="stat-value">'+(d.unitTotal?Math.round(d.doneTotal/d.unitTotal*100):0)+'%</div><div class="stat-label">单元完成 '+d.doneTotal+'/'+d.unitTotal+'</div></div>'
    +'<div class="stat-card"><div class="stat-value" style="color:var(--amber)">'+d.revPass+'</div><div class="stat-label">评审通过学员</div></div>'
    +'</div>'
    +'<div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">'
    +'<input class="adm-input" data-key="learnQ" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);min-width:180px" placeholder="姓名 / 企业 / 岗位" value="'+escapeHtml(d.f.q||'')+'" style="min-width:180px">'
    +'<select data-key="learnCourse" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);min-width:180px"><option value="all">全部课程模块</option>'
    +d.cids.map(function(c){return '<option value="'+escapeHtml(c)+'"'+(d.f.course===c?' selected':'')+'>'+escapeHtml(c)+'</option>';}).join('')
    +'</select>'
    +'<select data-key="learnStatus" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;background:var(--card);color:var(--text);min-width:130px">'
    +[['all','全部状态'],['pass','评审通过'],['fail','待改进'],['learning','学习中'],['pending','未开始']].map(function(x){return '<option value="'+x[0]+'"'+(d.f.status===x[0]?' selected':'')+'>'+x[1]+'</option>';}).join('')
    +'</select>'
    +'<button class="btn btn-sm btn-primary" data-action="learnBoardFilter">筛选</button>'
    +'<button class="btn btn-sm btn-outline" data-action="learnBoardFilterClear">重置</button>'
    +'<button class="btn btn-sm btn-outline" data-action="learnBoardCsv">⬇️ 导出 CSV</button>'
    +'</div>';
  if(!d.shown.length){
    html+='<p style="text-align:center;color:var(--text3);padding:28px">暂无匹配学员。学员在课程页完成学习或 v261 交付物评审后，这里会自动汇总。</p></div>';
    return html;
  }
  html+='<div style="overflow-x:auto"><table class="adm-table" style="min-width:860px"><thead><tr>'
    +'<th>学员</th><th>企业 / 岗位</th><th>测评</th><th>课程进度</th><th>交付物评审</th><th>最近活跃</th><th>学习报告</th></tr></thead><tbody>';
  d.shown.forEach(function(r){
    var pct=Math.min(100,r.pct);
    var col=pct>=80?'var(--green)':pct>=40?'var(--amber)':'var(--text3)';
    html+='<tr><td><b>'+escapeHtml(r.name)+'</b></td><td>'+escapeHtml(r.company||'—')+' / '+escapeHtml(r.role||'—')+'</td>'
      +'<td>'+(r.composite!=null?('<b style="color:var(--blue)">'+r.composite+'</b> 分'):'—')+'</td>'
      +'<td><div style="min-width:130px"><div class="progress-bar" style="height:6px"><div class="progress-fill" style="width:'+pct+'%;background:'+col+'"></div></div><span style="font-size:11.5px;color:var(--text3)">'+r.done+'/'+r.total+' · '+pct+'%</span></div></td>'
      +'<td><span class="tag '+(r.status==='pass'?'tag-green':r.status==='fail'?'tag-red':'tag-blue')+'">'+stName[r.status]+'</span>'+(r.pass||r.fail?('<span style="font-size:11.5px;color:var(--text3)"> 通过 '+r.pass+' / 待改进 '+r.fail+'</span>'):'')+'</td>'
      +'<td>'+(r.last?escapeHtml(new Date(r.last).toLocaleDateString('zh-CN')):'—')+'</td>'
      +'<td><button class="btn btn-sm btn-outline" data-action="learnReport" data-owner="'+escapeHtml(r.owner)+'">📄 报告</button></td></tr>';
  });
  html+='</tbody></table></div>';
  html+='<div style="margin-top:16px"><div class="section-title" style="font-size:14px">课程模块汇总</div><div style="display:flex;gap:10px;flex-wrap:wrap">';
  var byCid={};
  d.shown.forEach(function(r){ r.mods.forEach(function(m){
    var g=byCid[m.cid]||(byCid[m.cid]={cid:m.cid,done:0,total:0,pass:0,fail:0});
    g.done+=m.done; g.total+=m.total; g.pass+=m.pass; g.fail+=m.fail;
  }); });
  Object.keys(byCid).sort().forEach(function(k){
    var g=byCid[k], pct=g.total?Math.round(g.done/g.total*100):0;
    html+='<div style="border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-width:190px">'
      +'<b>'+escapeHtml(k)+'</b><div style="font-size:12.5px;color:var(--text2);margin-top:4px">完成 '+pct+'% ('+g.done+'/'+g.total+')</div>'
      +'<div style="font-size:12.5px;color:var(--text2)">评审 通过 '+g.pass+' / 待改进 '+g.fail+'</div></div>';
  });
  html+='</div></div></div>';
  return html;
}
S.learnBoardFilter=function(){
  function val(key){ var el=document.querySelector('[data-key="'+key+'"]'); return el?String(el.value||'').trim():''; }
  S._learnFilter={q:val('learnQ'),course:val('learnCourse')||'all',status:val('learnStatus')||'all'};
  render();
};
S.learnBoardFilterClear=function(){ S._learnFilter={q:'',course:'all',status:'all'}; render(); };
S.learnBoardCsv=function(){
  var d=learnBoardData();
  var rows=[['姓名','企业','岗位','测评综合分','课程模块','完成单元','总单元','完成率%','评审通过','评审待改进','状态','最近活跃']];
  d.shown.forEach(function(r){
    if(!r.mods.length) rows.push([r.name,r.company,r.role,r.composite==null?'':r.composite,'',r.done,r.total,r.pct,r.pass,r.fail,stNameOf(r.status),'']);
    else r.mods.forEach(function(m){ rows.push([r.name,r.company,r.role,r.composite!=null?r.composite:'',m.cid,m.done,m.total,m.pct,m.pass,m.fail,stNameOf(r.status),'']); });
  });
  csvDownload('企业学习看板_'+new Date().toISOString().slice(0,10)+'.csv',rows);
};
function stNameOf(k){ return {pass:'评审通过',fail:'待改进',learning:'学习中',pending:'未开始'}[k]||k; }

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


function renderAdminReport() {
  var session = getSessionSafe();
  var isAdmin = session.role === 'admin';
  var isEnt = session.role === 'ent';
  if (isAdmin) {
    if (S._reportTenants === undefined) {
      S._reportTenants = null;
      // v137：8 秒兜底——网络/RLS 异常时 fetchCloud 可能永不回调，页面会一直停在「正在加载」
      setTimeout(function(){
        if (S._reportTenants === null) {
          S._reportTenants = { error: '请求超时（8 秒无响应）' };
          if (S.view === 'admin' && S.adminTab === 'report') render();
        }
      }, 8000);
      fetchCloud('quiz-stats', { scope: 'enterprises' }, function(st, j){
        if (st===200 && j && j.ok) S._reportTenants = j.tenants || [];
        else S._reportTenants = { error: (j&&j.error)?String(j.error):('HTTP '+st) };
        if (S.view==='admin' && S.adminTab==='report') render();
      });
    }
    if (S._reportTenant && S._reportAgg === undefined) loadEnterpriseReport(S._reportTenant);
  } else {
    if (S._reportAgg === undefined) loadEnterpriseReport(''); // ent：tenant 由后端按 JWT.companyId 强制
  }

  var html = '<div class="card slide-up"><div class="section-title"><span class="st-ico">🏢</span>企业能力报告（向企业交付学习成果）</div>';
  html += '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><span class="tag tag-blue">数据来源：quiz_score_log 云端回流</span><button class="btn btn-sm btn-outline" data-action="reportRefresh">🔄 刷新</button>'+(isAdmin?'<button class="btn btn-sm btn-outline" data-action="reportExportCsv">⬇️ 导出 CSV</button>':'')+'</div>';
  if (isEnt) html += '<div style="font-size:12.5px;color:var(--text3);margin-bottom:10px">仅展示贵企业（'+(escapeHtml(session.company||'')||'—')+'）的学习成果；数据按企业隔离，不可跨企业查看。</div>';

  if (isAdmin) {
    var tenants = S._reportTenants;
    if (!tenants) { html += '<p style="color:var(--text3);padding:16px">正在加载企业列表…</p></div>'; return html; }
    if (tenants.error) { html += '<p style="color:var(--red);padding:16px">企业列表加载失败：'+escapeHtml(tenants.error)+'<br><span style="color:var(--text3)">需管理员账号且云端可达（Edge Function quiz-stats）</span></p></div>'; return html; }
    if (!tenants.length) { html += '<p style="color:var(--text3);padding:16px">暂无带企业归属的测评数据（学员须通过企业邀请码或企业账号归属企业）。</p></div>'; return html; }
    html += '<div style="margin-bottom:14px"><span style="font-size:12.5px;color:var(--text2);margin-right:8px">选择企业</span>';
    tenants.forEach(function(t){
      var found = (S.companies||[]).filter(function(c){ return c.id === t.tenant; })[0];
      var name = found ? found.name : t.tenant;
      html += '<button class="btn btn-sm '+(S._reportTenant===t.tenant?'btn-primary':'btn-outline')+'" data-action="reportSelectTenant" data-tenant="'+escapeHtml(t.tenant)+'" style="margin:3px">'+(escapeHtml(name)+' ('+t.n+')')+'</button>';
    });
    html += '</div>';
    if (!S._reportTenant) { html += '<p style="color:var(--text3);padding:16px">请选择一家企业查看其能力报告。</p></div>'; return html; }
  }

  var agg = S._reportAgg, lr = S._reportLearners;
  if (!agg || !lr) { html += '<p style="text-align:center;color:var(--text3);padding:30px">正在从云端加载企业测评数据…</p></div>'; return html; }
  if (agg.error) { html += '<p style="color:var(--red);padding:20px">报告加载失败：'+escapeHtml(agg.error)+'</p></div>'; return html; }
  if (agg.empty) { html += '<p style="text-align:center;color:var(--text3);padding:30px">该企业暂无测评数据（学员尚未完成测评作答）。</p></div>'; return html; }

  var ov = agg.overview || {};
  html += '<div style="display:flex;gap:12px;flex-wrap:wrap;margin-bottom:8px">'
    + aqKpi('企业总答题', ov.total||0)
    + aqKpi('整体正确率', (ov.correctRate||0)+'%', (ov.correct||0)+' / '+(ov.total||0)+' 正确')
    + aqKpi('参测学员', (lr.learners||[]).length)
    + aqKpi('覆盖维度', (ov.distinctDim||0)+' 维')
    + '</div>';

  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">🧩</span>企业维度掌握度（8 维正确率）</div>';
  (agg.byDim||[]).forEach(function(x){ html += aqBar((QDIM_LABEL[x.dim]||x.dim), x.correctRate, x.n+' 答'); });
  html += '</div>';

  var learners = (lr.learners||[]);
  html += '<div style="margin-top:18px"><div class="section-title" style="font-size:14px"><span class="st-ico">👥</span>逐学员能力档案（'+(isAdmin?'企业全员':(session.company||''))+'，共 '+learners.length+' 人）</div>';
  if (!learners.length) { html += '<p style="color:var(--text3)">暂无学员作答数据。</p>'; }
  else {
    html += '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;margin-top:10px">';
    learners.forEach(function(l){ html += reportLearnerCard(l); });
    html += '</div>';
  }
  html += '</div>';
  html += '</div>';

  if (S._reportDetail && lr && lr.learners) {
    var d = null;
    for (var i=0;i<lr.learners.length;i++){ if (lr.learners[i].owner === S._reportDetail){ d = lr.learners[i]; break; } }
    if (d) {
      html += '<div class="modal-mask" style="position:fixed;inset:0;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;z-index:90;padding:16px" data-action="reportCloseLearner">'
        + '<div style="background:var(--card,#fff);border-radius:16px;max-width:520px;width:100%;padding:20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px"><div style="font-size:17px;font-weight:700;color:var(--text1)">'+escapeHtml(d.label||d.owner)+' · 能力档案</div><button class="btn btn-sm" data-action="reportCloseLearner">✕</button></div>'
        + '<div style="text-align:center">'+buildLearnerRadarSVG(d.dims||{})+'</div>'
        + '<div style="font-size:13px;color:var(--text2);margin:8px 0">综合 <b style="color:'+aqRateColor(d.composite)+'">'+d.composite+'</b>/100 · 覆盖 '+(d.covered||0)+'/8 维 · '+(d.tests||0)+' 答 · 正确率 '+(d.correctRate||0)+'% · 最近 '+(d.lastTest||'—')+'</div>';
      html += '<div style="margin-top:6px">';
      REPORT_DIMS.forEach(function(dim){
        var v = (d.dims && d.dims[dim]!=null) ? d.dims[dim] : -1;
        html += aqBar((QDIM_LABEL[dim]||dim), v<0?0:v, v<0?'未作答':(v+'%'));
      });
      html += '</div>';
      var weak = REPORT_DIMS.filter(function(dim){ return d.dims && d.dims[dim]!=null && d.dims[dim]>=0 && d.dims[dim]<55; });
      if (weak.length) {
        html += '<div style="margin-top:12px;font-size:13px;color:var(--text2)">短板维度：'+weak.map(function(x){return QDIM_LABEL[x]||x;}).join('、')+'，建议优先安排对应维度的学习路径。</div>';
      }
      html += '</div></div>';
    }
  }
  return html;
}

S.reportRefresh = function(){ S._reportTenants = undefined; S._reportAgg = undefined; S._reportLearners = undefined; S._reportTenant = null; S._reportDetail = null; render(); };
S.reportSelectTenant = function(t){ S._reportTenant = t; S._reportAgg = undefined; S._reportLearners = undefined; S._reportDetail = null; render(); };
S.reportViewLearner = function(owner){ S._reportDetail = owner; render(); };
S.reportCloseLearner = function(){ S._reportDetail = null; render(); };
S.reportExportCsv = function(){
  var lr = S._reportLearners;
  if (!lr || !lr.learners || !lr.learners.length){ showToast('暂无可导出的学员数据'); return; }
  var learners = lr.learners;
  var head = ['学员','综合得分','覆盖维度','答题数','正确率','最近测评'];
  REPORT_DIMS.forEach(function(d){ head.push(QDIM_LABEL[d]||d); });
  var rows = [head];
  learners.forEach(function(l){
    var row = [l.label||l.owner, l.composite, (l.covered||0)+'/8', l.tests||0, (l.correctRate||0)+'%', l.lastTest||''];
    REPORT_DIMS.forEach(function(d){ var v=(l.dims&&l.dims[d]!=null)?l.dims[d]:''; row.push(v===''?'':v+'%'); });
    rows.push(row);
  });
  var compSum=0, compN=0;
  var meanRow = ['企业均值','','','',''];
  REPORT_DIMS.forEach(function(d){
    var s=0,n=0; learners.forEach(function(l){ var v=(l.dims&&l.dims[d]!=null)?l.dims[d]:-1; if(v>=0){s+=v;n++;} });
    meanRow.push(n?Math.round(s/n)+'%':'');
  });
  learners.forEach(function(l){ if((l.composite||0)>0||(l.covered||0)>0){compSum+=l.composite;compN++;} });
  meanRow[1] = compN?Math.round(compSum/compN):'';
  rows.push(meanRow);
  var csv = '﻿'+rows.map(function(r){ return r.map(csvCell).join(','); }).join('\r\n');
  var blob = new Blob([csv], {type:'text/csv;charset=utf-8'});
  var a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'AIDAX_企业能力报告_' + (S._reportTenant||'ent') + '_' + fmtTs(Date.now()).replace(/[-: ]/g,'') + '.csv';
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(function(){ URL.revokeObjectURL(a.href); }, 1000);
  showToast('已导出 ' + learners.length + ' 名学员能力档案 CSV');
};

// ==================== ACTIONS ====================
// v154：新人通道一键进入 —— 行业与岗位同时定成唯一合法组合（newbie × graduate），
// 之后不再让学员在行业/岗位两块里来回点。
S.enterNewbieLane = function() {
  S.industry = 'newbie';
  S.role = 'graduate';
  render();
  showToast('已进入新人通道，不用再选行业和岗位');
};
// 新人通道「先看看课程讲什么」：直接开深版新人课（64 单元），不依赖测评状态
S.newbiePeek = function() {
  if (!S.canOpenCourse()) return;   // v216 课程闸门
  window.open('course_newbie_deep.html', '_blank', 'noopener');
};
// v199：FDE 通道一键进入 —— 行业与岗位同时定成唯一合法组合（fde × fde）。
// 刻意不复用 newbie 的写法：FDE 的 industry 与 role 同名，是为了让 getWeights / getTargetProfile
// 直接命中 fde × fde 这组专属权重与达标线，不必再加一层「通道 id → 岗位 id」的映射表。
S.enterFdeLane = function() {
  S.industry = 'fde';
  S.role = 'fde';
  render();
  showToast('已进入 FDE 通道，不用再选行业和岗位');
};
// FDE 通道「进入课程」：直接开深版 FDE 课（48 单元），不依赖测评状态
S.fdePeek = function() {
  if (!S.canOpenCourse()) return;   // v216 课程闸门
  window.open('course_fde_deep.html', '_blank', 'noopener');
};
// v241：FDE 企业内部版 —— 企业内训独立课（8 模块 64 单元 549 屏）。
// 与 fdePeek 一样先过 canOpenCourse()，再开独立页面；
// ⚠️新增任何进入课程的入口都必须过门控（v238 教训：renderCourseDetail 无二次校验）。
S.fdeInternalPeek = function() {
  if (!S.canOpenCourse()) return;
  window.open('course_fde_internal_deep.html', '_blank', 'noopener');
};
S.selectIndustry = function(id) {
  // v140：若当前岗位只属于特定场景（应届生 → 新人小白），点其他场景＝以本次点击为准，
  // 自动解除岗位选择并提示重选，而不是让灰卡点了没反应。
  var lockedInd = PICK_LOCK.role2industry[S.role];
  if (lockedInd && id !== lockedInd) {
    var droppedRole = (ROLES[S.role] || {}).name || '';
    S.role = null;
    S.industry = id;
    render();
    showToast('已切到「' + ((INDUSTRIES[id] || {}).name || '') + '」场景；「' + droppedRole + '」只属于「' + ((INDUSTRIES[lockedInd] || {}).name || '') + '」，请重新选择岗位');
    return;
  }
  S.industry = id;
  // 新人小白 → 岗位同步锁定应届生，不必再让学员多点一步
  var forcedRole = PICK_LOCK.industry2role[id];
  if (forcedRole) S.role = forcedRole;
  render();
};
S.selectRole = function(id) {
  // v140：若当前场景只配套特定岗位（新人小白 → 应届生），点其他岗位＝以本次点击为准，
  // 自动解除场景选择并提示重选。
  var lockedRole = PICK_LOCK.industry2role[S.industry];
  if (lockedRole && id !== lockedRole) {
    var droppedInd = (INDUSTRIES[S.industry] || {}).name || '';
    S.industry = null;
    S.role = id;
    render();
    showToast('已切到「' + ((ROLES[id] || {}).name || '') + '」岗位；「' + droppedInd + '」场景只配套「' + ((ROLES[lockedRole] || {}).name || '') + '」，请重新选择行业场景');
    return;
  }
  S.role = id;
  // 应届生 → 场景同步锁定新人小白
  var forcedInd = PICK_LOCK.role2industry[id];
  if (forcedInd) S.industry = forcedInd;
  render();
};
S.resetScenePair = function() { // v140：解除配对锁，回到自由选择
  S.industry = null; S.role = null; render();
  showToast('已解除锁定，请重新选择行业场景与岗位');
};
S.startQuiz = function() { // 三段式：①AI基础素养 → ②AI业务场景应用(自适应) → ③AI能力自评
  // v140：开考前再兜一次配对规则，防止任何路径带进错位组合（新人小白 × 非应届生）
  if (normalizeScenePair()) { render(); showToast('已按场景-岗位配对规则校正为「新人小白 × 应届生」，请确认后重新点击'); return; }
  if (!S._baseResult && !S._baseSkipped) {
    S._basePhase = 'intro';
    S._quizPlan = []; // 清空旧计划，防止基础卷阶段误入自适应渲染
    S.view = 'quiz';
    render();
    return;
  }
  // ② 业务场景自适应：基础已完成后进入（若尚未全部维度定级）
  if (!S._quizAllDone) {
    loadQuizBanks(function (ok) { if (!ok) return; startAdaptiveQuiz(); S.view = 'quiz'; render(); });
    return;
  }
  // ③ 能力自评：自适应完成后进入（若未做且未跳过）
  if (!S._selfResult && !S._selfSkipped) {
    S._selfPhase = 'intro';
    S.view = 'quiz';
    render();
    return;
  }
  S.view = 'results'; render();
};
S.baseStart = function() {
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    loadQuizBanks(function (ok) { if (ok) S.baseStart(); else { if (typeof showToast === 'function') showToast('题库加载失败，请检查网络后重试'); render(); } });
    return;
  }
  S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render();
};
S.baseSkip = function() { if (typeof alert !== 'undefined') alert('第一部分（AI 基础素养）为必答项，计入综合分（30%），不可跳过，请先完成 ' + ((S.role === 'graduate') ? 6 : 10) + ' 题。'); };
S.answerBase = function(i) {
  const plan = S._basePlan || [];
  const idx = S._baseIdx || 0;
  const p = plan[idx];
  if (!p || !p.q) return;
  if (S._baseAnswers && S._baseAnswers[idx]) return; // 已作答即锁定（防重复提交）
  const q = p.q;
  const ok = !!(q.scores && q.scores[i] === 4);
  if (!S._baseAnswers) S._baseAnswers = [];
  S._baseAnswers[idx] = { theme: p.theme, chosen: i, ok: ok };
  S._baseFeedback = { chosen: i, correct: q.best, ok: ok, explain: q.explain };
  render();
};
S.baseNext = function() {
  const plan = S._basePlan || [];
  if ((S._baseIdx || 0) < plan.length - 1) { S._baseIdx++; S._baseFeedback = null; render(); }
  else { S.baseFinish(); }
};
S.baseFinish = function() { finishBaseQuiz(); render(); };
S.baseRetake = function() {
  if (!AI_BASE_QUIZ || !Object.keys(AI_BASE_QUIZ).length) {
    loadQuizBanks(function (ok) { if (ok) S.baseRetake(); else render(); });
    return;
  }
  S._baseSkipped = false; buildBaseQuiz(); S._basePhase = 'active'; S.view = 'quiz'; startPartTimer('base'); render();
};
S.baseGoAdaptive = function() {
  // 三段式：基础卷完成后直接进入 ②AI业务场景应用（自适应）；能力自评在自适应之后
  loadQuizBanks(function (ok) { if (!ok) return; startAdaptiveQuiz(); S.view = 'quiz'; render(); });
};
// #193 能力自评动作
S.selfStart = function() {
  if (!SELF_ASSESS_QUIZ || !SELF_ASSESS_QUIZ.length) {
    loadQuizBanks(function (ok) { if (ok) S.selfStart(); else render(); });
    return;
  }
  S._selfSkipped = false; buildSelfQuiz(); S.view = 'quiz'; startPartTimer('self'); render();
};
S.selfSkip = function() {
  S._selfPhase = 'done'; S._selfResult = null; S._selfSkipped = true; S._selfPlan = [];
  // 三段式：自评在最后，跳过即出结果
  S.view = 'results'; render();
};
S.selfToggle = function(idx, optIdx) {
  const sel = selfSelOf(idx);
  const q = SELF_ASSESS_QUIZ[S._selfPlan[idx]];
  if (q.multi) {
    const p = sel.indexOf(optIdx);
    if (p >= 0) {
      sel.splice(p, 1);
    } else if (q.opts[optIdx] && q.opts[optIdx].none) {
      // v140：「以上都没用过」为互斥项，选中即清空其它已选工具
      S._selfSel[idx] = [optIdx];
    } else {
      // 选了具体工具 → 自动去掉「以上都没用过」，避免自相矛盾
      const noneIdx = q.opts.findIndex(o => o && o.none);
      if (noneIdx >= 0) { const np = sel.indexOf(noneIdx); if (np >= 0) sel.splice(np, 1); }
      sel.push(optIdx);
    }
  } else {
    S._selfSel[idx] = [optIdx];
  }
  render();
};
S.selfOtherInput = function(idx, val) {
  if (!S._selfOtherText) S._selfOtherText = {};
  S._selfOtherText[idx] = val; // 仅暂存，不触发重渲染（避免输入框失焦）
};
S.selfNext = function() {
  const idx = S._selfIdx || 0;
  const plan = S._selfPlan || [];
  const q = SELF_ASSESS_QUIZ[plan[idx]];
  if (!q) { finishSelfQuiz(); return; }
  const sel = (S._selfSel && S._selfSel[idx]) ? S._selfSel[idx].slice() : [];
  if (!sel.length) { alert(q.multi ? '请至少选择一项（可多选）' : '请选择一个选项'); return; }
  const labels = sel.map(i => {
    const o = q.opts[i];
    if (o.other) {
      const txt = (S._selfOtherText && S._selfOtherText[idx]) ? S._selfOtherText[idx].trim() : '';
      return '其他：' + (txt || '（未填写）');
    }
    return o.t;
  });
  if (!S._selfAnswers) S._selfAnswers = [];
  S._selfAnswers[idx] = { q: q.q, multi: q.multi, chosen: sel.slice(), labels: labels };
  if (S._selfSel) delete S._selfSel[idx];
  if (idx < plan.length - 1) { S._selfIdx++; render(); }
  else { finishSelfQuiz(); render(); }
};
S.selfPrev = function() { // v83：回看并修改上一题（提交前均可改；selfSelOf 会自动恢复已选）
  if ((S._selfIdx || 0) > 0) { S._selfIdx--; render(); }
};
S.selfRetake = function() { S._selfSkipped = false; buildSelfQuiz(); S.view = 'quiz'; startPartTimer('self'); render(); };
S.selfGoResults = function() { S.view = 'results'; render(); };
S.retakeQuiz = function() { // 三段式重测评：清空三段成绩，从第一部分重新开始
  showConfirm({
    title: '🔄 重新测评',
    msg: '重新测评将<b>清空当前三段测评成绩</b>，并从第一部分（AI 基础素养）重新开始三段式测评。<br>确定继续吗？',
    okText: '重新测评',
    cancelText: '再想想',
    danger: true,
    onOk: () => {
      clearPartTimer();
      S._baseResult = null; S._baseSkipped = false; S._basePhase = null;
      S.quizScores = null; S._quizResult = null; S._quizAllDone = false; S._quizSnap = null; S._quizSessionId = null;
      S._selfResult = null; S._selfSkipped = false; S._selfPhase = null; S._selfAnswers = null;
      S._basePending = []; S._quizPending = {};
      S.view = 'quiz';
      S.startQuiz();
    }
  });
};
S.answerQuiz = function(i) {
  if (S._basePhase === 'active') { S.selectBaseOption(i); return; }
  answerCurrentQuestion(i);
};
S.selectBaseOption = function(i) { // v147：点选仅暂存高亮，须点「提交本题」才生效
  const idx = S._baseIdx || 0;
  if (!S._basePending) S._basePending = [];
  S._basePending[idx] = i;
  cancelAutoAdvance();   // 清掉可能残留的旧自动推进计时器
  render();
};
S.submitBaseOption = function() { // v83：记录选择并前进（不判对错），末题即「提交本部分」
  const idx = S._baseIdx || 0;
  const plan = S._basePlan || [];
  const p = plan[idx]; if (!p || !p.q) return;
  const recorded = (S._baseAnswers && S._baseAnswers[idx]) ? S._baseAnswers[idx].chosen : undefined;
  const pending = (S._basePending && S._basePending[idx] !== undefined) ? S._basePending[idx] : undefined;
  const choice = (pending !== undefined) ? pending : recorded;
  if (choice === undefined) return;
  const q = p.q;
  const ok = !!(q.scores && q.scores[choice] === 4);
  if (!S._baseAnswers) S._baseAnswers = [];
  S._baseAnswers[idx] = { theme: p.theme, chosen: choice, ok: ok };
  if (S._basePending) S._basePending[idx] = undefined;
  if (idx < plan.length - 1) { S._baseIdx = idx + 1; render(); }
  else { S.baseFinish(); }
};
S.basePrev = function() { // v83：回看并修改上一题（本部分提交前均可改）
  if ((S._baseIdx || 0) > 0) { S._baseIdx--; render(); }
};
// v147：恢复「点选 → 显式提交」两步式。点选只暂存高亮，学员点「提交本题」才定稿。
// 推进统一由 commitAnswer 的 afterScore 驱动（等下一题生成后再走），
// 避免云端算分异步时 plan 尚未追加就被 nextQuestion 判为「本部分结束」。
var QUIZ_AUTO_ADV_MS = 380;   // 保留：兼容旧会话残留计时器
function cancelAutoAdvance(){ if (S._autoAdvTimer) { clearTimeout(S._autoAdvTimer); S._autoAdvTimer = null; } }
S.selectQuizOption = function(i) {
  const step = S.quizIdx;
  if (S._quizSelectedStep && S._quizSelectedStep[step] !== undefined) return;
  if (!S._quizPending) S._quizPending = {};
  S._quizPending[step] = i;
  cancelAutoAdvance();
  render();
};
S.submitQuizOption = function() { // v147：显式提交入口——提交前可自由改选，提交后由引擎按答案推进
  const step = S.quizIdx;
  if (S._quizSelectedStep && S._quizSelectedStep[step] !== undefined) return; // 已提交锁定
  const pending = (S._quizPending && S._quizPending[step] !== undefined) ? S._quizPending[step] : undefined;
  if (pending === undefined) return;
  answerCurrentQuestion(pending); // → commitAnswer → afterScore：算分 + 生成下一题 + 推进
  render();                       // 立即给出「已提交」反馈，云端算分慢时不会像卡住
};
S.togglePartTimer = function() {
  const t = S._timer; if (!t) return;
  if (t.paused) resumePartTimer(); else pausePartTimer();
};
// v93：幂等动作（供暂停遮罩使用，重复触发无副作用 —— 防冒泡导致「继续」被立刻反向切换）
S.resumePartTimer = function() { if (S._timer && S._timer.paused) resumePartTimer(); };
S.pausePartTimer = function() { if (S._timer && !S._timer.paused) pausePartTimer(); };
S.prevQuestion = function() { // v41: 回退一步（撤销上一题），v126: 同步清掉该维后续证据，避免旧证据参与定级
  if (!S._quizPlan || S.quizIdx <= 0) return;
  const cur = S._quizPlan[S.quizIdx];
  const prev = S._quizPlan[S.quizIdx - 1];
  if (!cur || !prev || cur.d !== prev.d) return;
  const step = S.quizIdx;
  S._quizPlan.pop();
  if (S._quizLog && S._quizLog[cur.d]) S._quizLog[cur.d] = S._quizLog[cur.d].filter(e => e.step < step - 1);
  if (S._quizSelectedStep) { delete S._quizSelectedStep[step]; delete S._quizSelectedStep[step - 1]; }
  if (S._quizStartAt) { delete S._quizStartAt[step]; delete S._quizStartAt[step - 1]; }
  if (S._quizTiming) { delete S._quizTiming[step]; delete S._quizTiming[step - 1]; }
  if (S._quizPending) { delete S._quizPending[step]; delete S._quizPending[step - 1]; }
  if (cur.d in S._quizDone) { delete S._quizDone[cur.d]; delete S.quizAnswers[cur.d]; }
  S._quizAllDone = false;
  S.quizIdx--;
  render();
};
S.nextQuestion = function() { // v41 推进；v147：计划出尽时只有全部定级完成才收口
  if (!S._quizPlan) return;
  if (S.quizIdx < S._quizPlan.length - 1) { S.quizIdx++; render(); }
  else if (S._quizAllDone) { finishAdaptiveQuiz(); }
  // 否则：仍在等算分 / 出题，不做动作（推进由 afterScore 接管）
};
S.finishQuiz = function() { finishAdaptiveQuiz(); };
S.calcResults = function() {
  const questions = ASSESSMENTS[S.role];
  const scores = Array(ROLES[S.role].skills.length).fill(0);
  questions.forEach((q, i) => { scores[q.dim] += q.scores[S.quizAnswers[i]]; });
  const dimCount = {};
  questions.forEach(q => { dimCount[q.dim] = (dimCount[q.dim]||0)+1; });
  Object.keys(dimCount).forEach(k => { scores[k] = Math.round(scores[k] / dimCount[k]); });
  S.quizScores = scores;
  S.view = 'results';
  render();
};
// v183：行业深版课授权闸门。只拦"行业深版课"这一新增能力边界——
// 历史通用课不设闸门（老学员/注册用户一直能上，硬接会误伤）。
// 档位来自 v182 的 plan/isSub 会话字段 + TIER_MATRIX；缺省 pro 放大，老账号不被挡。
function canOpenIndustryDeep(){
  try {
    var acl = (typeof S !== 'undefined' && S.acl) || (typeof window !== 'undefined' && window.AIDAX_ACL);
    if (!acl || typeof acl.gate !== 'function') return true;   // 配置未加载：放行，不因权限组件故障挡住学员
    var s = (typeof getSessionSafe === 'function') ? getSessionSafe() : (JSON.parse(localStorage.getItem('ai_training_session')||'{}')||{});
    var r = acl.gate(acl.FEATURES.INDUSTRY_DEEP, s, null);
    if (r && r.allow === false) { showToast(r.why || '当前版本不含行业深版课，请升级或联系管理员'); return false; }
    return true;
  } catch(e){ return true; }  // 闸门异常一律放行，绝不因权限逻辑挡住正常上课
}
S.openCourse = function(idx) {
  if (!S.canOpenCourse()) return;   // v216: 课程全锁，须凭邀请码激活（内嵌通用课）
  const courses = getRoleCourses();
  const c = courses[idx];
  // 金融×产品经理：直接进入深版 64 单元课程（course_finance_pm_deep.html，2026-11-18 起，
  // 320 段陈观复刻音），而非主站内嵌的轻量课。带 ?m=Mx 深链定位模块、&weak= 弱维用于个性化高亮。
  // ⚠️ 与 COURSES.finance_pm 的 M0/M7 标题+desc+dims 是原子改动：只改这里不改地图会造错位。
  if (S.industry === 'finance' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;  // v216 课程闸门
    const mparam = (c && c.id && /fin_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/fin_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_finance_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // 智能汽车 × 产品经理：进入深版 64 单元课程（course_auto_ai_pm_deep.html，2026-11-14 起），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1（跳过测验/考试直接看视频）。
  // ⚠️ 与 COURSES.auto_pm 的 M0/M3 标题+desc+dims 是原子改动：只改这里不改地图（或反之）会造地图与落地页错位。
  if (S.industry === 'auto' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;  // v216 课程闸门
    const mparam = (c && c.id && /auto_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/auto_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_auto_ai_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // 零售电商 × 产品经理：进入完整 64 单元课程（course_retail_pm_deep.html，2026-10-30 深版），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1（跳过测验/考试直接看视频）。
  if (S.industry === 'retail' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;  // v216 课程闸门
    const mparam = (c && c.id && /retail_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/retail_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_retail_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // v276（B5）制造 × 产品经理：进入深版 64 单元课程（course_mfg_pm_deep.html），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1。
  // ⚠️ 与 COURSES.mfg_pm_deep 的模块卡 id（mfg_pm_m0..m7）是原子改动。
  if (S.industry === 'mfg' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /mfg_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/mfg_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_mfg_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // v276（B5）互联网 × 产品经理：进入深版 64 单元课程（course_internet_pm_deep.html），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1。
  // ⚠️ 与 COURSES.internet_pm_deep 的模块卡 id（internet_pm_m0..m7）是原子改动。
  if (S.industry === 'internet' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /internet_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/internet_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_internet_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // v279（第 12 门课）能源基建与公共 × 产品经理：进入深版 64 单元课程（course_mega_pm_deep.html）。
  // ⚠️ 与 COURSES.mega_pm_deep 的模块卡 id（mega_pm_m0..m7）是原子改动。
  if (S.industry === 'mega' && S.role === 'pm') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /mega_pm_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/mega_pm_m(\d+)/)[1]) : '';
    const weak = weakDimList();
    const wparam = weak.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weak.join(','))) : '';
    window.open('course_mega_pm_deep.html' + mparam + wparam + adminParam(mparam || wparam), '_blank', 'noopener');
    return;
  }
  // v201 FDE 通道：进入深版 64 单元课程（course_fde_deep.html），
  // 带 ?m=Mx 深链定位模块、&weak= 弱维做个性化高亮；管理员会话自动带 admin=1。
  // v216: FDE 课同样受课程闸门约束（无邀请码不可看）
  if (S.industry === 'fde' && S.role === 'fde') {
    if (!S.canOpenCourse()) return;
    const mparam = (c && c.id && /fde_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/fde_m(\d+)/)[1]) : '';
    const weakF = weakDimList();
    const wparamF = weakF.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weakF.join(','))) : '';
    window.open('course_fde_deep.html' + mparam + wparamF + adminParam(mparam || wparamF), '_blank', 'noopener');
    return;
  }
  // v245 市场运营通道：进入 AI 营销实战深版课（course_mkt_deep.html，8 模块 64 单元 · 婉君配音）。
  // role=mkt 不带行业属性，带 ?m=Mx 深链、&weak 弱维高亮、admin=1。
  // ⚠️ 与 COURSES.mkt_deep 的模块卡 id（mkt_m0..m7）是原子改动。
  if (S.role === 'mkt') {
    if (!S.canOpenCourse()) return;   // v216 课程闸门
    const mparam = (c && c.id && /mkt_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/mkt_m(\d+)/)[1]) : '';
    const weakM = weakDimList();
    const wparamM = weakM.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weakM.join(','))) : '';
    window.open('course_mkt_deep.html' + mparam + wparamM + adminParam(mparam || wparamM), '_blank', 'noopener');
    return;
  }
  // v246 人资通道：进入 AI 人资实战深版课（course_hr_deep.html，8 模块 64 单元 640 屏 · 婉君配音）。
  // role=hr 不带行业属性，带 ?m=Mx 深链、&weak 弱维高亮、admin=1。
  // ⚠️ 与 COURSES.hr_deep 的模块卡 id（hr_m0..m7）是原子改动。
  if (S.role === 'hr') {
    if (!S.canOpenCourse()) return;   // v216 课程闸门
    const mparam = (c && c.id && /hr_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/hr_m(\d+)/)[1]) : '';
    const weakH = weakDimList();
    const wparamH = weakH.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weakH.join(','))) : '';
    window.open('course_hr_deep.html' + mparam + wparamH + adminParam(mparam || wparamH), '_blank', 'noopener');
    return;
  }
  // v231 研发通道：进入 AI Coding 深版课（course_dev_deep.html，9 模块 65 单元 · 陈观配音）。
  // 通用研发场景不带行业属性，role=dev 无论 industry 为何都走这一门；带 ?m=Mx 深链、&weak 弱维高亮、admin=1。
  // ⚠️ 与 COURSES.dev_deep 的模块卡 id（dev_m0..m7）是原子改动。
  if (S.role === 'dev') {
    if (!S.canOpenCourse()) return;   // v216 课程闸门
    const mparam = (c && c.id && /dev_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/dev_m(\d+)/)[1]) : '';
    const weakD = weakDimList();
    const wparamD = weakD.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weakD.join(','))) : '';
    window.open('course_dev_deep.html' + mparam + wparamD + adminParam(mparam || wparamD), '_blank', 'noopener');
    return;
  }
  // 新人小白 × 应届生：进入深版 64 单元课程（course_newbie_deep.html），
  // cid 与旧课一致（newbie_grad_m0..m7），因此学习地图 / 学习计划无需迁移。
  if (S.industry === 'newbie' && S.role === 'graduate') {
    if (!S.canOpenCourse()) return;  // v216 课程闸门
    const mparam = (c && c.id && /newbie_grad_m(\d+)/.test(c.id)) ? ('?m=M' + c.id.match(/newbie_grad_m(\d+)/)[1]) : '';
    const weakN = weakDimList();
    const wparamN = weakN.length ? ((mparam ? '&' : '?') + 'weak=' + encodeURIComponent(weakN.join(','))) : '';
    window.open('course_newbie_deep.html' + mparam + wparamN + adminParam(mparam || wparamN), '_blank', 'noopener');
    return;
  }
  S.courseIdx = idx; S.courseTaskIdx = 0; S.pptCurrentSlide = 0; S.voicePlaying = false; S.view = 'course'; render();
};

// 管理员会话打开丰富课时自动带 admin=1：课程页据此跳过测验/考试，直接观看视频。
// 会话角色取自 ai_training_session；无会话时返回空串（普通学员走正常解锁流程）。
function adminParam(hasQuery) {
  try {
    var s = JSON.parse(localStorage.getItem('ai_training_session') || '{}') || {};
    if (s.role === 'admin') return hasQuery ? '&admin=1' : '?admin=1';
  } catch(e) {}
  return '';
}

// 取测评中低于 70%（<2.8/4）的维度，作为「短板」传给丰富课做个性化高亮
function weakDimList() {
  const r = S._quizResult; const out = [];
  if (!r || !r.dimScores) return out;
  const tp = getTargetProfile(S.industry, S.role);
  Object.keys(r.dimScores).forEach(k => {
    // P4: 有专属目标画像则「实测 < 行业要求」即弱；否则回落原 2.8 通用阈值（避免其他岗位行为回归）
    const target = (tp && tp[k] && tp[k].target != null) ? tp[k].target : 2.8;
    if (r.dimScores[k] < target) out.push(k);
  });
  return out;
}
/* v247：记住上次场景（岗位 + 行业 + 选中的课）。刷新页面、从课程页点「学习中心」回来时
   不用重新选一次；按账号分桶，换账号不继承别人的场景。 */
function sceneKey(){ try { return 'aidax_last_scene::' + (personOwnerKey() || 'anon'); } catch(e){ return 'aidax_last_scene::anon'; } }
function saveScene(){
  try {
    if (!S.role || !ROLES[S.role]) return;
    var v = JSON.stringify({ role: S.role, industry: S.industry || null, course: S._entryCourse || null, at: Date.now() });
    if (localStorage.getItem(sceneKey()) !== v) localStorage.setItem(sceneKey(), v);
  } catch(e){}
}
function loadScene(){
  try {
    var sc = JSON.parse(localStorage.getItem(sceneKey()) || 'null');
    if (!sc || !sc.role || !ROLES[sc.role]) return null;
    return sc;
  } catch(e){ return null; }
}
/* v253：登录成功后立刻把上次场景（岗位/行业/课程）恢复到内存，并回填最近一次测评 */
function restoreSceneAfterLogin(){
  try {
    var sc = loadScene();
    if (sc) {
      if (ROLES[sc.role]) S.role = sc.role;
      if (sc.industry) S.industry = sc.industry;
      if (sc.course) S._entryCourse = sc.course;
    }
  } catch (e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}
}

S.goDashboard = function() {
  stopVoice();
  try { restoreSceneAfterLogin(); } catch (e) {}
  // v247：没有岗位就进看板会拿到空课表（历史上还会因 ROLES[null] 白屏），先回入口选课
  if (!S.role || !ROLES[S.role]) {
    S._flow = 'entry'; S.view = 'role';
    try { showToast('先选一门课或做一次测评，再进学习中心'); } catch(e){}
    render(); return;
  }
  S.view = 'dashboard'; S.courseIdx = null; S.courseTaskIdx = 0; render();
};
/* v247：学习类视图统一守卫 —— 没有岗位就没有课表，硬进会拿到空列表（历史上还会白屏）。
   统一退回入口并提示，不各视图各写一份兜底。 */
function needRoleOrBack(tip){
  if (!S.role || !ROLES[S.role]) { try { restoreSceneAfterLogin(); } catch (e) {} }
  if (S.role && ROLES[S.role]) return true;
  S._flow = 'entry'; S.view = 'role';
  try { showToast(tip || '先选一门课或做一次测评，再进学习中心'); } catch(e){}
  render();
  return false;
}
S.goLearningMap = function() { stopVoice(); if (!needRoleOrBack()) return; S.view = 'map'; render(); };
/* v248：个人中心「账号资料」页 —— 不依赖岗位，任何已登录账号都能看自己的账号信息/权益到期/历史测评 */
S.goAccount = function() { stopVoice(); S.view = 'account'; render(); };
S.goSchedule = function() { stopVoice(); if (!needRoleOrBack()) return; S.view = 'schedule'; render(); };
S.openTask = function() {
  const c = getRoleCourses()[S.courseIdx];
  const prog = S.courseProgress[c.id];
  S.courseTaskIdx = prog?.tasksDone || 0;
  if (S.courseTaskIdx >= c.tasks.length) S.courseTaskIdx = c.tasks.length - 1;
  S.view = 'task'; render();
};
S.submitTask = function() {
  const c = getRoleCourses()[S.courseIdx];
  const ti = S.courseTaskIdx;
  const t = c.tasks[ti];
  const ans = document.getElementById('taskAnswer')?.value || '';
  if (!ans.trim()) { alert('请先完成任务描述'); return; }
  if (!S.courseProgress[c.id]) S.courseProgress[c.id] = {tasksDone:0};
  const prog = S.courseProgress[c.id];
  prog['taskAns'+ti] = ans;

  // P1.3: Auto-grade the answer
  const hintData = getTaskHint(c.id, ti);
  const refAnswer = hintData?.answer || '';
  const grade = gradeAnswer(ans, t.h, refAnswer);
  prog['taskGrade'+ti] = grade;
  prog['taskFeedback'+ti] = grade.summary;

  if (ti >= prog.tasksDone) prog.tasksDone = ti + 1;
  saveProgress();
  render();
};
S.prevTask = function() { if(S.courseTaskIdx>0) S.courseTaskIdx--; render(); };
S.nextTask = function() { S.courseTaskIdx++; render(); };
S.finishCourse = function() {
  const c = getRoleCourses()[S.courseIdx];
  if (!S.courseProgress[c.id]) S.courseProgress[c.id] = {tasksDone:0};
  S.courseProgress[c.id].done = true;
  S.courseProgress[c.id].completedAt = Date.now();
  saveProgress();

  // P2.3: Adaptive recommendation based on quiz performance
  const quizStats = getTotalQuizStats(c.id);
  if (quizStats.total > 0) {
    var msg = quizStats.rate >= 70
      ? '课中测验正确率 ' + quizStats.rate + '% — 掌握良好，可以进入下一门课程！'
      : '课中测验正确率仅 ' + quizStats.rate + '% — 建议在仪表盘查看详细错题并重新学习相关章节。';
    // Store recommendation for dashboard display
    S._lastCourseFinishMsg = msg;
    S._lastCourseFinishQuizRate = quizStats.rate;
  }
  S.goDashboard();
};
S.startFinalQuiz = function() { S.finalAnswers = []; S.finalSubjAnswers = {}; S.finalShowHint = {}; S.finalSubmitted = false; S.view = 'final'; render(); };
S.answerFinal = function(i, j) { S.finalAnswers[i] = j; render(); };
S.answerSubjFinal = function(i, val) { S.finalSubjAnswers[i] = val; };
S.toggleFinalHint = function(i) { S.finalShowHint[i] = !S.finalShowHint[i]; render(); };
S.toggleTaskHint = function(courseId, ti) { const k = courseId+'_'+ti; S.taskShowHint[k] = !S.taskShowHint[k]; render(); };
S.toggleTaskAnswer = function(courseId, ti) { const k = courseId+'_'+ti; S.taskShowAnswer[k] = !S.taskShowAnswer[k]; render(); };
S.submitFinal = function() {
  const questions = FINAL_QUIZZES[S.role];
  let score = 0;
  let maxScore = 0;
  questions.forEach((q,i) => {
    if (q.type === 'choice') { maxScore += 20; if (S.finalAnswers[i] === q.ans) score += 20; }
    else { maxScore += 20; if (S.finalSubjAnswers[i] && S.finalSubjAnswers[i].trim().length > 50) score += 16; else if (S.finalSubjAnswers[i] && S.finalSubjAnswers[i].trim()) score += 8; }
  });
  S.finalScore = Math.round(score / maxScore * 100);
  S.finalSubmitted = true;
  render();
};
S.saveAndFinish = function() {
  var _sess = getSessionSafe();
  // v162：只认「当前账号自己的」那份档案。旧写法直接继承 S.currentEmployee 的 id / ownerKey，
  // 只要它还指着上一个人的档案，这次成绩就写进了别人的记录里 —— 两个账号从此共用一条。
  var _own = (typeof personOwnerKey === 'function') ? personOwnerKey() : ((typeof currentOwnerKey === 'function') ? currentOwnerKey() : '');   // v163：档案归属按人
  var _cur = (S.currentEmployee && (!_own || (S.currentEmployee.ownerKey || '') === _own)) ? S.currentEmployee : null;
  const name = prompt('请输入你的姓名（用于管理看板）：', (_cur && _cur.name) || _sess.name || '');
  if (!name) return;
  // #3 企业维度分析：登记所属企业（登录账号已带公司则默认填入）
  let company = prompt('请输入所属企业/公司名称（用于企业维度汇总分析，可留空）：', (_cur && _cur.company) || _sess.company || '');
  if (company === null) company = '';
  const emp = {
    id: (_cur && _cur.id) || uid('e_'),
    name, role: S.role,
    industry: S.industry,
    company: company.trim() || '未填写',
    // v74 账号归属：非管理员仅能在首页看到 ownerKey 与本人一致的记录
    // v162：归属一律以当前会话为准，不再从别人的档案上继承
    ownerKey: _own || (_cur && _cur.ownerKey) || '',
    companyId: _sess.companyId || '',
    loginId: _sess.loginId || '',
    phone: _sess.phone || '',
    date: new Date().toLocaleDateString('zh-CN'),
    quizScores: S.quizScores,
    _baseResult: S._baseResult || null,
    _baseSkipped: S._baseSkipped || false,
    _selfResult: S._selfResult || null,
    _selfSkipped: S._selfSkipped || false,
    _selfAnswers: S._selfAnswers || null,
    courseProgress: S.courseProgress,
    questProg: S.questProg,
    finalScore: S.finalScore,
    doneCourses: Object.values(S.courseProgress).filter(p=>p.done).length
  };
  if (_cur) {
    const idx = S.employees.findIndex(e => e===_cur);
    if (idx>=0) S.employees[idx] = emp; else S.employees.push(emp);
  } else {
    S.employees.push(emp);          // v162：绝不去改别人的档案
  }
  S.currentEmployee = emp;
  saveEmployees();
  cloudPushEmployee(emp);
  alert('数据已保存！');
};
S.reset = function() { stopVoice(); S.industry=null; S.role=null; S.view='role'; S._flow='entry'; S._entryJob=null; S._entryRole=null; S._entryCourse=null; S._entryIndustry=null; S._entryPosition=null; S.quizIdx=0; S._basePhase=null; S._baseResult=null; S._basePlan=null; S._baseIdx=0; S._baseAnswers=[]; S._baseFeedback=null; S._baseSkipped=false; S._selfPhase=null; S._selfResult=null; S._selfPlan=null; S._selfIdx=0; S._selfAnswers=[]; S._selfSel={}; S._selfOtherText={}; S._selfSkipped=false; S.quizAnswers={}; S._quizDims=null; S._quizByDim=null; S._quizWeights=null; S._quizResult=null; S.quizScores=null; S._quizDone={}; S._quizLog={}; S._quizPlan=[]; S._quizSelectedStep={}; S._quizStartAt={}; S._quizTiming={}; S._quizAllDone=false; S.courseIdx=null; S.courseTaskIdx=0; S.courseProgress={}; S.questProg={}; S.quest=null; S.combo=0; S.finalAnswers=[]; S.finalSubjAnswers={}; S.finalScore=null; S.finalSubmitted=false; S.finalShowHint={}; S.currentEmployee=null; render(); };
S.goAdmin = function() {
  S.view='admin';
  if (sbClient()) { DB.hydrate(function(){ render(); }); } // 进入后台即从云端拉取最新反馈/需求，确保看到游客（含其他设备）提交的
  else { render(); }
};
S.cloudConnect = function() {
  var url = (document.getElementById('cloudUrl')||{}).value || '';
  var key = (document.getElementById('cloudKey')||{}).value || '';
  if (!url || !key) { alert('请填写 Supabase 项目 URL 与 anon key'); return; }
  localStorage.setItem('aidax_cloud', JSON.stringify({ supabaseUrl: url, supabaseAnonKey: key }));
  showToast('已保存，正在连接云端…');
  setTimeout(function(){ location.reload(); }, 600);
};
S.cloudSync = function() {
  if (!sbClient()) { showToast('尚未连接云端，请先填写并保存'); return; }
  showToast('正在从云端同步…');
  DB.hydrate(function(){ cloudHydrateEmployees(function(){ showToast('已从云端同步'); if (S.view === 'admin') render(); }); });
};
S.logout = function() {
  stopVoice();
  localStorage.removeItem('ai_training_session');
  localStorage.removeItem('ai_training_emp_role');
  // v274：退出登录一并清云端凭证与镜像 Cookie（否则下次会被 Cookie 自动恢复）
  try { localStorage.removeItem('aidax_cloud_jwt'); localStorage.removeItem('aidax_cloud_jwt_at'); } catch(e){}
  S._cloudJwt = null; S._cloudJwtAt = 0;
  try { window.__aidaxMirror && window.__aidaxMirror.clear(); } catch(e){}
  window.location.replace('index.html');
};
S.loadEmployee = function(ref) {
  // v74：只能在"当前账号可见范围"内打开档案（管理员=全部 / 企业账号=本企业 / 其他=仅自己）
  var _vis = (getSessionSafe().role === 'admin' || getSessionSafe().role === 'ent') ? teamEmployees() : myEmployees();
  var e = (typeof ref === 'string') ? _vis.find(function(x){ return x.id === ref; }) : _vis[ref];
  if (!e) { showToast('该测评记录不属于当前账号，无法查看'); return false; }
  S.currentEmployee = e;
  S.role = e.role;
  S.industry = e.industry || null;   // v226: 补齐行业回放——历史档案只恢复岗位会用当前行业+旧岗位取课，导致画像/推荐错位
  S.quizScores = e.quizScores;
  S.courseProgress = e.courseProgress;
  S.questProg = e.questProg || JSON.parse(localStorage.getItem('ai_training_quest') || '{}');
  S.quest = null; S.combo = 0;
  S.finalScore = e.finalScore;
  S.finalSubmitted = e.finalScore != null;
  S._baseResult = e._baseResult || null;
  S._baseSkipped = e._baseSkipped || false;
  S._selfResult = e._selfResult || null;
  S._selfSkipped = e._selfSkipped || false;
  S._selfAnswers = e._selfAnswers || null;
  S._selfPhase = null;
  return true;   // v247：调用方据此决定要不要跳学习页（找不到档案就别跳）
};
S.goBack = function() {
  stopVoice();
  if (S.view === 'quiz') {
    if (confirm('返回将丢失当前测评进度，确定返回？')) {
      S.view='role'; S._flow='entry';
    } else { return; }
  }
  else if (S.view === 'results') { S.view='role'; S._flow='entry'; }
  else if (S.view === 'final') { S.goDashboard(); return; }
  else if (S.view === 'quest') { S.quest = null; S.view = 'questmap'; }
  else if (S.view === 'questmap') { S.view = 'dashboard'; }
  else if (S.view === 'map') { S.view='results'; }
  else if (S.view === 'schedule') { S.view='map'; }
  else { S.goDashboard(); return; }
  render();
};

// ==================== PPT & VOICE SYSTEM ====================
let _voiceSynth = window.speechSynthesis;
let _voiceUtterance = null;
let _audioEl = null; // 方案B：预生成 mp3 播放元素
let _pptInterval = null;
let _subtitleTimer = null;
let _narrTimer = null;
let _ttsKeepAlive = null;   // speechSynthesis 长播保活定时器（Chrome 约 15s 会自动断）
let _ttsWatchdog = null;    // 无声看门狗：判断语音是否真的开始播
let _ttsClock = null;       // 语音不可用时的时长兜底：仍按估算时长推进到下一页

function clearNarr() {
  if (_narrTimer) { clearInterval(_narrTimer); _narrTimer = null; }
  S._narrSegIdx = -1;
  var acts = document.querySelectorAll('.narr-active');
  acts.forEach(function(el){ el.classList.remove('narr-active'); });
}

// 字幕 + 高亮联动：根据音频/语音播放进度，定位当前解说句并高亮对应 block
function startNarrSync(segs, getElapsed, getDur) {
  if (_narrTimer) { clearInterval(_narrTimer); _narrTimer = null; }
  S._curSegs = segs;
  S._narrSegIdx = -1;
  var lens = segs.map(function(s){ return Math.max(1, s.text.length); });
  var total = lens.reduce(function(a,b){ return a+b; }, 0) || 1;
  var bounds = []; var acc = 0;
  segs.forEach(function(s, i){ bounds.push([acc/total, (acc+lens[i])/total]); acc += lens[i]; });
  function tick() {
    var dur = getDur(); if (!dur || !isFinite(dur)) return;
    var frac = Math.min(1, Math.max(0, getElapsed()/dur));
    var idx = segs.length - 1;
    for (var i=0; i<bounds.length; i++){ if (frac >= bounds[i][0] && frac < bounds[i][1]) { idx = i; break; } }
    if (idx !== S._narrSegIdx) { S._narrSegIdx = idx; updateNarr(idx); }
  }
  tick();
  _narrTimer = setInterval(tick, 120);
}

function updateNarr(idx) {
  var segs = S._curSegs; if (!segs || !segs[idx]) return;
  var seg = segs[idx];
  var bar = document.getElementById('subtitleBar');
  if (bar) bar.textContent = seg.text;
  var acts = document.querySelectorAll('.narr-active');
  acts.forEach(function(el){ el.classList.remove('narr-active'); });
  var blk = document.querySelector('[data-slide="'+S.pptCurrentSlide+'"] [data-block="'+seg.bid+'"]');
  if (blk) blk.classList.add('narr-active');
}

// P2.4: Smart Chinese sentence splitting
function splitChineseSentences(text) {
  if (!text || text.length < 80) return [text];
  var parts = [];
  var current = '';
  var i = 0;
  while (i < text.length) {
    current += text[i];
    // Split on Chinese punctuation
    if ('。！？；\n'.indexOf(text[i]) !== -1 && current.length > 20) {
      parts.push(current.trim());
      current = '';
    }
    // Force split if too long
    if (current.length > 120) {
      // Try to split at a comma
      var commaIdx = current.lastIndexOf('，');
      if (commaIdx > 20) {
        parts.push(current.substring(0, commaIdx+1).trim());
        current = current.substring(commaIdx+1);
      } else {
        parts.push(current.trim());
        current = '';
      }
    }
    i++;
  }
  if (current.trim()) parts.push(current.trim());
  return parts.length > 0 ? parts : [text];
}

function initPPT() {
  S.pptCurrentSlide = 0;
  S.voicePlaying = false;
  stopVoice();
  updatePPTUI();
  // Auto-start voice for slide 0
  setTimeout(function() { S.toggleVoice(); }, 500);
}

function stopVoice() {
  if (_voiceUtterance) { _voiceUtterance.onend = null; _voiceUtterance.onerror = null; }
  clearTtsTimers();
  try { _voiceSynth.cancel(); } catch(e) {}
  if (_audioEl) { try { _audioEl.pause(); _audioEl.onended = null; _audioEl.onerror = null; _audioEl.onloadedmetadata = null; } catch(e){} }
  if (_pptInterval) clearInterval(_pptInterval);
  if (_subtitleTimer) clearInterval(_subtitleTimer);
  clearNarr();
  setPlayStatus('', 'info');
  S.voicePlaying = false;
  S.voicePaused = false;
}

S.toggleVoice = function() {
  if (S.voicePlaying && !S.voicePaused) { // pause
    if (_audioEl && !_audioEl.paused) { try { _audioEl.pause(); } catch(e){} }
    _voiceSynth.pause();
    S.voicePaused = true;
    updateVoiceButton();
    return;
  }
  if (S.voicePaused) { // resume
    if (_audioEl) { try { _audioEl.play().catch(function(){}); } catch(e){} }
    _voiceSynth.resume();
    S.voicePaused = false;
    updateVoiceButton();
    return;
  }
  // Start playing from current slide
  playCurrentSlide();
};

S.prevPPTSlide = function() {
  if (S.pptCurrentSlide > 0) {
    stopVoice();
    S.pptCurrentSlide--;
    updatePPTUI();
    if (S.voicePlaying) setTimeout(function() { playCurrentSlide(); }, 200);
  }
};

S.nextPPTSlide = function() {
  const slides = document.querySelectorAll('.ppt-slide');
  if (S.pptCurrentSlide < slides.length - 1) {
    stopVoice();
    S.pptCurrentSlide++;
    updatePPTUI();
    if (S.voicePlaying) setTimeout(function() { playCurrentSlide(); }, 200);
  }
};

S.setVoiceSpeed = function(rate) {
  S.voiceRate = parseFloat(rate);
};

function ensureAudioEl() {
  if (!_audioEl) { try { _audioEl = new Audio(); _audioEl.preload = 'auto'; } catch(e){ _audioEl = null; } }
  return _audioEl;
}

function playCurrentSlide() {
  S.voicePlaying = true;
  S.voicePaused = false;
  updateVoiceButton();
  setPlayStatus('正在装载音频…', 'info');
  var c = getRoleCourses()?.[S.courseIdx];
  if (!c) return;
  const slides = getPPTSlides(c.id, c.title, c.desc);
  const slide = slides[S.pptCurrentSlide];
  if (!slide) return;
  const segs = slide.segs && slide.segs.length ? slide.segs : null;
  const rawNotes = slide.notes || '';
  if (!rawNotes.trim()) { onSlideAudioEnded(); return; }
  S._curSegs = segs;
  clearNarr();
  updateSubtitle(rawNotes);

  // 方案B：优先播放预生成音频（自然人声 mp3/m4a）；无则回退浏览器 TTS
  const audioBase = 'audio/' + c.id + '/' + S.pptCurrentSlide;
  const a = ensureAudioEl();
  if (a) {
    a.playbackRate = (S.voiceRate || 1);
    a.onended = function() { onSlideAudioEnded(); };
    if (segs) {
      a.onloadedmetadata = function() { startNarrSync(segs, function(){ return a.currentTime; }, function(){ return a.duration; }); };
    }
    const exts = ['mp3', 'm4a'];
    let ei = 0;
    // 一次失败只允许推进一次扩展名：媒体资源加载失败时 onerror 与 play().catch
    // 可能会先后触发，不加闸门会让 ei 直接跳到 2，把 .m4a 整轮跳过、掉进 TTS ——
    // 这正是「明明有音频却没声音」的根因。
    let advanced = false;
    function advance() { if (advanced) return; advanced = true; ei++; tryNext(); }
    function tryNext() {
      if (ei >= exts.length) {
        advanced = false;
        a.onerror = null; a.onended = null; a.onloadedmetadata = null;
        setPlayStatus('info', '本页暂无预生成真人配音，已切换本机语音播报（音色会略有不同）。');
        playSlideTTS(rawNotes, segs);
        return;
      }
      advanced = false;
      a.onerror = advance;
      a.onloadedmetadata = segs ? function() { startNarrSync(segs, function(){ return a.currentTime; }, function(){ return a.duration; }); } : null;
      a.src = audioBase + '.' + exts[ei];
      let pr = null;
      try { pr = a.play(); } catch (e) { advance(); return; }
      if (pr && pr.catch) pr.catch(function() { advance(); });
    }
    tryNext();
    if (!segs) updateSubtitle(rawNotes); // 静态字幕
    setPlayStatus('🔊 真人配音播放中', 'audio');
    return;
  }
  // 无 Audio 支持，直接 TTS
  playSlideTTS(rawNotes, segs);
}

function onSlideAudioEnded() {
  if (_subtitleTimer) clearInterval(_subtitleTimer);
  clearNarr();
  S._voiceSlideProgress = S._voiceSlideProgress || {};
  S._voiceSlideProgress[S.pptCurrentSlide] = true;
  const allSlides = document.querySelectorAll('.ppt-slide');
  if (S.pptCurrentSlide < allSlides.length - 1) {
    S.pptCurrentSlide++;
    updatePPTUI();
    playCurrentSlide();
  } else {
    S.voicePlaying = false;
    updateVoiceButton();
    setPlayStatus('✅ 本节播完了，点击进入练习。', 'done');
    updateSubtitle('课程语音播放完成，可进入关卡练习。');
  }
}

// 浏览器内置 TTS 回退（原 playCurrentSlide 逻辑），支持字幕逐句高亮
// 语音播报健壮性：① Chrome/Edge 长时间朗读会在约 15s 处自动中断，用周期性
// pause+resume 维持会话；② 环境不支持语音（无中文语音包 / 内嵌 webview 关了 TTS）时
// speak() 既不发声也不触发 onend，会永久卡在当前页 —— 看门狗 1.6s 内没进入 speaking
// 就判定不可用，给出可见提示，并按字数估算时长继续把课程推进下去（无声但完整）。
function clearTtsTimers() {
  if (_ttsKeepAlive) { clearInterval(_ttsKeepAlive); _ttsKeepAlive = null; }
  if (_ttsWatchdog) { clearTimeout(_ttsWatchdog); _ttsWatchdog = null; }
  if (_ttsClock) { clearTimeout(_ttsClock); _ttsClock = null; }
}

// 播放状态条。tone: info(中性) / warn(本机语音兜底) / done(播完)
// 要点：用户点播放后必须**立刻**看到状态，否则「没反应」就会被当成视频打不开。
function setPlayStatus(msg, tone) {
  var host = document.getElementById('pptContainer');
  if (!host) return;
  var tip = document.getElementById('ttsNotice');
  if (!tip) {
    tip = document.createElement('div');
    tip.id = 'ttsNotice';
    tip.setAttribute('data-tone', 'info');
    host.appendChild(tip);
  }
  tip.textContent = msg || '';
  tip.setAttribute('data-tone', tone || 'info');
}
function ttsNotice(msg) { setPlayStatus(msg, 'info'); }

function speakSafely(notes, segs, estSeconds) {
  var supported = false;
  try { supported = !!(window.speechSynthesis && window.SpeechSynthesisUtterance); } catch (e) { supported = false; }
  clearTtsTimers();
  if (!supported) { ttsFallbackByClock(estSeconds, '当前环境不支持语音播报，已按讲解时长自动翻页，可阅读下方字幕学习。'); return; }
  try { _voiceSynth.cancel(); } catch (e) {}
  _voiceUtterance = new SpeechSynthesisUtterance(notes);
  _voiceUtterance.lang = 'zh-CN';
  _voiceUtterance.rate = S.voiceRate || 1;
  _voiceUtterance.onend = function() { clearTtsTimers(); clearNarr(); ttsNotice(''); onSlideAudioEnded(); };
  _voiceUtterance.onerror = function() {
    clearTtsTimers();
    ttsFallbackByClock(estSeconds, '当前环境未能播放语音（可能未安装中文语音包），已按讲解时长自动翻页，可阅读下方字幕学习。');
  };
  try { _voiceSynth.speak(_voiceUtterance); } catch (e) {
    ttsFallbackByClock(estSeconds, '当前环境未能播放语音（可能未安装中文语音包），已按讲解时长自动翻页，可阅读下方字幕学习。');
    return;
  }
  // 看门狗
  _ttsWatchdog = setTimeout(function() {
    var alive = false;
    try { alive = !!(_voiceSynth.speaking || _voiceSynth.pending); } catch (e) {}
    if (!alive && S.voicePlaying) {
      ttsFallbackByClock(estSeconds, '没检测到语音输出（可能未安装中文语音包），已按讲解时长自动翻页，可阅读下方字幕学习。');
    }
  }, 1600);
  // 长播保活
  _ttsKeepAlive = setInterval(function() {
    if (!S.voicePlaying) { clearTtsTimers(); return; }
    var sp = false;
    try { sp = _voiceSynth.speaking; } catch (e) {}
    if (!sp) { clearInterval(_ttsKeepAlive); _ttsKeepAlive = null; return; }
    try { _voiceSynth.pause(); _voiceSynth.resume(); } catch (e) {}
  }, 8000);
}

function ttsFallbackByClock(estSeconds, msg) {
  clearTtsTimers();
  setPlayStatus(msg || '', 'warn');
  var sec = Math.max(3, Number(estSeconds) || 12);
  if (_ttsClock) clearTimeout(_ttsClock);
  _ttsClock = setTimeout(function() {
    if (S.voicePlaying && !S.voicePaused) onSlideAudioEnded();
  }, sec * 1000);
}

function playSlideTTS(rawNotes, segs) {
  const sentences = splitChineseSentences(rawNotes);
  const notes = sentences.join('。');
  S._currentSentences = sentences;
  S._currentSentenceIdx = 0;
  const total = (segs && segs.length ? segs.reduce(function(a, s){ return a + Math.max(1, s.text.length); }, 0) : notes.length);
  const est = total / 4.5 / (S.voiceRate || 1);   // 估算朗读秒数（约 4.5 字/秒）
  if (!segs || !segs.length) {
    updateSubtitle(notes, sentences);
    speakSafely(notes, segs, est);
    return;
  }
  // 用虚拟时钟驱动高亮（按字数估算总时长，随语速缩放）
  S._ttsStart = Date.now();
  startNarrSync(segs, function(){ return (Date.now() - S._ttsStart) / 1000; }, function(){ return est; });
  updateSubtitle(notes, sentences);
  speakSafely(notes, segs, est);
}

function updatePPTUI() {
  var slides = document.querySelectorAll('.ppt-slide');
  slides.forEach(function(s, i) { s.classList.toggle('active', i === S.pptCurrentSlide); });
  clearNarr();
  var counter = document.getElementById('slideCounter');
  if (counter) counter.textContent = (S.pptCurrentSlide+1) + '/' + slides.length;
  var prog = document.getElementById('voiceProgress');
  if (prog && slides.length > 1) prog.style.width = Math.round(S.pptCurrentSlide/(slides.length-1)*100) + '%';
  // P2.1: Check for in-course quiz trigger
  var c = getRoleCourses()?.[S.courseIdx];
  if (c) checkQuizTrigger(c.id);
  // P2.2: Update chapter markers
  updateChapterMarkers();
  // P2.2: Update transcript highlights
  updateTranscriptHighlight();
}

S.toggleTranscript = function() {
  S.transcriptOpen = !S.transcriptOpen;
  var panel = document.getElementById('transcriptPanel');
  var toggle = document.getElementById('transcriptToggle');
  if (panel) panel.classList.toggle('show', S.transcriptOpen);
  if (toggle) toggle.textContent = S.transcriptOpen ? '📜 收起字幕文本' : '📜 查看字幕文本';
};

function updateChapterMarkers() {
  var strip = document.getElementById('chapterStrip');
  if (!strip) return;
  var dots = strip.querySelectorAll('.chapter-dot');
  var chapterSlides = S._chapterSlides || [0,1,2,3,4];
  dots.forEach(function(d, i) {
    d.classList.remove('active', 'current');
    if (S.pptCurrentSlide === chapterSlides[i]) d.classList.add('active');
    else if (S.pptCurrentSlide > chapterSlides[i]) d.classList.add('current');
  });
}

function updateTranscriptHighlight() {
  var entries = document.querySelectorAll('.transcript-entry');
  entries.forEach(function(e) {
    e.classList.toggle('active', parseInt(e.getAttribute('data-tslide')) === S.pptCurrentSlide);
  });
}

function updateSubtitle(text) {
  const bar = document.getElementById('subtitleBar');
  if (bar) bar.textContent = text;
  if (bar) bar.classList.remove('paused');
}

function updateVoiceButton() {
  const btn = document.getElementById('voicePlayBtn');
  if (!btn) return;
  if (S.voicePlaying && !S.voicePaused) { btn.textContent = '⏸'; }
  else { btn.textContent = '▶'; }
  const bar = document.getElementById('subtitleBar');
  if (bar) bar.classList.toggle('paused', S.voicePaused);
}

document.addEventListener('keydown', function(e) {
  if (S.view !== 'course') return;
  if (e.key === 'ArrowRight') { S.nextPPTSlide(); }
  else if (e.key === 'ArrowLeft') { S.prevPPTSlide(); }
  else if (e.key === ' ') { e.preventDefault(); S.toggleVoice(); }
  // P2.4: Skip voice / jump to next slide
  else if (e.key === 's' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    stopVoice();
    S.nextPPTSlide();
    if (S.voicePlaying) setTimeout(function() { playCurrentSlide(); }, 200);
  }
});

// ==================== INIT ====================
function bindEvents() {
  // Event delegation handler
  const app = document.getElementById('app');
  if (!app._bound) {
    app._bound = true;
    app.addEventListener('click', function(e) {
      let el = e.target;
      while (el && el !== app) {
        const action = el.getAttribute('data-action');
        if (action) {
          // Skip if element has inline onclick to avoid double-firing
          if (el.hasAttribute('onclick')) return;
          const id = el.getAttribute('data-id') || el.getAttribute('data-idx');
          const idx = parseInt(el.getAttribute('data-idx'));
          switch (action) {
            case 'openRedeem': S.openRedeemModal(); break;
            case 'refreshRedeem': if (typeof S.refreshRedeem === 'function') S.refreshRedeem(function(j){ render(); showToast(j && j.ok ? '权益状态已刷新' : '暂未查到激活记录'); }); break;
            case 'closeRedeemModal': S.closeRedeemModal(); break;
            case 'doRedeem': S.doRedeem(); break;
            case 'selectIndustry': S.selectIndustry(id); break;
            case 'enterNewbieLane': S.enterNewbieLane(); break;
            case 'newbiePeek': S.newbiePeek(); break;
            case 'enterFdeLane': S.enterFdeLane(); break;
            case 'fdePeek': S.fdePeek(); break;
            case 'selectRole': S.selectRole(id); break;
            case 'resetScenePair': S.resetScenePair(); break;
            case 'startQuiz': S.startQuiz(); break;
            case 'goCourseByKey': S.goCourseByKeyPreview(id); break;
            // v229：登录后自适应入口
            case 'entryPath': S.entryChoosePath(id); break;
            case 'entryJob': S.entryPickJob(parseInt(id)); break;
            case 'entryRole': S.entryPickRole(parseInt(id)); break;
            case 'entryCourse': S.entryPickCourse(id); break;
            case 'entryInd': S.entrySetIndustry(id); break;
            case 'entryPos': S.entrySetPosition(id); break;
            case 'entryEnter': S.entryEnterCourse(); break;
            case 'entryBack': S.entryBack(); break;
            case 'entryReset': S.entryReset(); break;
            // v230：邀请码后台
            case 'inviteGen': S.inviteGen(); break;
            case 'inviteLoad': S.inviteLoad(); break;
            case 'inviteToggle': S.inviteToggle(id, el.getAttribute('data-val') === '1'); break;
            case 'inviteCopy': S.inviteCopy(); break;
            case 'answerQuiz': S.answerQuiz(idx); break;
            case 'selectBaseOption': S.selectBaseOption(idx); break;
            case 'submitBaseOption': S.submitBaseOption(); break;
            case 'selectQuizOption': S.selectQuizOption(idx); break;
            case 'submitQuizOption': S.submitQuizOption(); break;
            case 'baseStart': S.baseStart(); break;
            case 'baseSkip': S.baseSkip(); break;
            case 'baseNext': S.baseNext(); break;
            case 'baseFinish': S.baseFinish(); break;
            case 'baseRetake': S.baseRetake(); break;
            case 'baseGoAdaptive': S.baseGoAdaptive(); break;
            case 'retakeQuiz': S.retakeQuiz(); break;
            case 'exportReport': exportReport(); break;
            case 'shareReport': shareReport(); break;
            case 'prevQuestion': S.prevQuestion(); break;
            case 'nextQuestion': S.nextQuestion(); break;
            case 'loadEmployee': S.loadEmployee(el.getAttribute('data-emp') || idx); break;
            case 'goDashboard': S.goDashboard(); break;
            case 'goAccount': S.goAccount(); break;
            case 'toggleAcct': toggleAcctMenu(); break;
            case 'goLearningMap': S.goLearningMap(); break;
            case 'goSchedule': S.goSchedule(); break;
            case 'openCourse': S.openCourse(idx); break;
            case 'openTask': S.openTask(); break;
            case 'openQuestMap': S.openQuestMap(); break;
            case 'startQuestLevel': S.startQuestLevel(parseInt(el.getAttribute('data-lvl'))); break;
            case 'questLearnDone': S.questLearnDone(); break;
            case 'questAnswer': S.questAnswer(parseInt(el.getAttribute('data-idx'))); break;
            case 'questOrderPick': S.questOrderPick(parseInt(el.getAttribute('data-idx'))); break;
            case 'questOrderCheck': S.questOrderCheck(); break;
            case 'questRetry': S.questRetry(); break;
            case 'questContinue': S.questContinue(); break;
            case 'questNextLevel': S.questNextLevel(); break;
            case 'submitTask': S.submitTask(); break;
            case 'prevTask': S.prevTask(); break;
            case 'nextTask': S.nextTask(); break;
            case 'finishCourse': S.finishCourse(); break;
            case 'startFinalQuiz': S.startFinalQuiz(); break;
            case 'submitFinal': S.submitFinal(); break;
            case 'saveAndFinish': S.saveAndFinish(); break;
            case 'reset': S.reset(); break;
            case 'goAdmin': S.goAdmin(); break;
            case 'loginMode': S.loginMode(el.getAttribute('data-mode')); break;
            case 'togglePwd': S.togglePwd(el.getAttribute('data-id')); break;
            case 'sendCode': S.sendCode(); break;
            case 'doLoginAccount': S.doLoginAccount(); break;
            case 'doLoginGuest': S.doLoginGuest(); break;
            case 'doRegister': S.doRegister(); break;
            case 'genCompany': S.genCompany(); break;
            case 'regenCompanyPwd': S.regenCompanyPwd(el.getAttribute('data-id')); break;
            case 'toggleCompany': S.toggleCompany(el.getAttribute('data-id')); break;
            case 'delCompany': S.delCompany(el.getAttribute('data-id')); break;
            case 'addSubAccount': S.addSubAccount(el.getAttribute('data-id')); break;
            case 'delSubAccount': S.delSubAccount(el.getAttribute('data-id')); break;
            case 'seatSave': S.seatSave(el.getAttribute('data-id')); break;
            case 'seatRenew': S.seatRenew(el.getAttribute('data-id')); break;
            case 'seatToggle': S.seatToggle(el.getAttribute('data-id')); break;
            case 'adminSetPwd': S.adminSetPwd(); break;
            case 'logFilterApply': S.logFilterApply(); break;
            case 'logFilterClear': S.logFilterClear(); break;
            case 'cloudConnect': S.cloudConnect(); break;
            case 'cloudSync': S.cloudSync(); break;
            case 'adminSetTab': S.adminSetTab(el.getAttribute('data-tab')); break;
            case 'quizRefresh': S.quizRefresh(); break;
            case 'reportRefresh': S.reportRefresh(); break;
            case 'reportSelectTenant': S.reportSelectTenant(el.getAttribute('data-tenant')); break;
            case 'reportViewLearner': S.reportViewLearner(el.getAttribute('data-owner')); break;
            case 'reportCloseLearner': S.reportCloseLearner(); break;
            case 'reportExportCsv': S.reportExportCsv(); break;
            case 'seedDemoData': S.seedDemoData(); break;
            case 'fbToggleSel': S.fbToggleSel(id); break;
            case 'fbAggregate': S.fbAggregate(); break;
            case 'fbStatus': S.fbStatus(id, el.getAttribute('data-st')); break;
            case 'fbDelete': S.fbDelete(id); break;
            case 'fbRefresh': S.fbRefresh(); break;
            case 'reqStatus': S.reqStatus(id, el.getAttribute('data-st')); break;
            case 'reqCopy': S.reqCopy(id); break;
            case 'genSalesPlan': S.genSalesPlan(); break;
            case 'copyPlan': S.copyPlan(); break;
            case 'downloadPlan': S.downloadPlan(); break;
            case 'goLeads': S.goLeads(); break;
            case 'leadView': S.leadView(id); break;
            case 'leadClose': S.leadClose(); break;
            case 'leadFilter': S.leadFilter(el.getAttribute('data-st')); break;
            case 'leadSetStatus': S.leadSetStatus(id, el.getAttribute('data-st')); break;
            case 'leadSetNote': S.leadSetNote(id); break;
            case 'leadExportCsv': S.leadExportCsv(); break;
            case 'leadExportJson': S.leadExportJson(); break;
            case 'copyPlanText': S.copyPlanText(id); break;
            case 'downloadLeadPlan': S.downloadLeadPlan(id); break;
            case 'goBack': S.goBack(); break;
            case 'logout': S.logout(); break;
            case 'toggleTaskHint': S.toggleTaskHint(el.getAttribute('data-cid'), parseInt(el.getAttribute('data-ti'))); break;
            case 'toggleTaskAnswer': S.toggleTaskAnswer(el.getAttribute('data-cid'), parseInt(el.getAttribute('data-ti'))); break;
            case 'toggleFinalHint': S.toggleFinalHint(idx); break;
            case 'loadAndGoDashboard': if (S.loadEmployee(el.getAttribute('data-emp') || idx) !== false) S.goDashboard(); break;
            case 'goCases': S.goCases(); break;
            case 'caseView': S.caseView(id); break;
            case 'caseClose': S.caseClose(); break;
            case 'caseNew': S.caseNew(); break;
            case 'caseEdit': S.caseEdit(id); break;
            case 'caseSave': S.caseSave(el.getAttribute('data-id')); break;
            case 'caseCancelEdit': S.caseCancelEdit(); break;
            case 'casePublish': S.casePublish(id); break;
            case 'caseArchive': S.caseArchive(id); break;
            case 'caseDelete': S.caseDelete(id); break;
            case 'caseAdminFilter': S.caseAdminFilter(el.getAttribute('data-st')); break;
            case 'caseSearch': S.caseSearch(); break;
            case 'openCourseById': S.openCourseById(el.getAttribute('data-cid')); break;
            case 'roiSelectCycle': S.roiSelectCycle(el.value); break;
            case 'roiRefresh': S.roiRefresh(); break;
            case 'roiNew': S.roiNew(); break;
            case 'roiEdit': S.roiEdit(id); break;
            case 'roiCancelEdit': S.roiCancelEdit(); break;
            case 'roiSave': S.roiSave(el.getAttribute('data-id')); break;
            case 'roiActivate': S.roiActivate(id); break;
            case 'roiSetPhase': S.roiSetPhase(id, el.getAttribute('data-st')); break;
            case 'roiDelete': S.roiDelete(id); break;
            case 'roiExportCsv': S.roiExportCsv(); break;
            case 'roiExportHtml': S.roiExportHtml(); break;
            case 'bankPick': S.bankPick(); break;
            case 'bankPickFile': S.bankPickFile(event); break;
            case 'bankImportText': S.bankImportText(); break;
            case 'bankToggle': S.bankToggle(el.getAttribute('data-id')); break;
            case 'bankDelete': S.bankDelete(el.getAttribute('data-id')); break;
            case 'bankTemplate': S.bankTemplate(); break;
            case 'bankExport': S.bankExport(); break;
            case 'bankToggleQuiz': S.bankToggleQuiz(); break;
            case 'roiBatchSelect': S.roiBatchSelect(el.value); break;
            case 'roiBatchRefresh': S.roiBatchRefresh(); break;
            case 'roiBatchExportCsv': S.roiBatchExportCsv(); break;
            // v137 管理后台通用交互：分组导航 / 页签 / 分页 / 筛选 / 多选 / 批量 / 导出 / 清理测试数据
            case 'learnBoardFilter': S.learnBoardFilter(); break;
            case 'learnBoardFilterClear': S.learnBoardFilterClear(); break;
            case 'learnBoardCsv': S.learnBoardCsv(); break;
            case 'convRefresh': if (typeof S.convLoad === 'function') S.convLoad(); break;
            case 'convCsv': if (typeof S.convCsv === 'function') S.convCsv(); break;
            case 'learnReport': if (typeof S.learnReport === 'function') S.learnReport(el.getAttribute('data-owner') || ''); break;
            case 'admGroup': case 'admTab': case 'admPageGo': case 'admFilter': case 'admFilterClear':
            case 'admToggleSel': case 'admSelAll': case 'admBulk': case 'admCsv': case 'admCleanTest':
              S.admAction(action, el); break;
          }
          // v249：点「我的」菜单项后收起菜单（即使动作不切页，如打开邀请码弹窗）
          try { if (el.closest && el.closest('.acct-menu')) closeAcctMenu(); } catch(e) {}
          return;
        }
        el = el.parentElement;
      }
    });
  }
}
// 注入登录/日志/企业表格所需样式
(function(){
  try {
    var st = document.createElement('style');
    st.textContent = '.log-table{width:100%;border-collapse:collapse;font-size:13px}.log-table th,.log-table td{border-bottom:1px solid var(--border);padding:8px 10px;text-align:left;white-space:nowrap}.log-table th{color:var(--text3);font-weight:600;background:rgba(0,0,0,0.02)}.cred-box{background:#eef2ff;border:1px solid var(--border);border-radius:8px;padding:10px 12px;margin-bottom:12px;font-size:13px}.cred-box code{background:#fff;padding:2px 6px;border-radius:4px;font-family:monospace}';
    document.head.appendChild(st);
  } catch(e){}
})();
// Init: start at role/industry selection page
(function() {
  var session = JSON.parse(localStorage.getItem('ai_training_session') || '{}');
  var empRole = localStorage.getItem('ai_training_emp_role');
  if (empRole) {
    // Legacy: pre-selected role from old login flow
    if (ROLES[empRole]) {
      S.role = empRole;
      localStorage.removeItem('ai_training_emp_role');
    }
  }
  var _sessRole = session && session.role;
  // 仅认可 v68 三类合法角色；老版本会话(guest/employee)或缺少公司/手机信息 → 强制重新登录（满足公司名称+手机号校验要求）
  var _validRole = (_sessRole === 'admin' || _sessRole === 'ent' || _sessRole === 'learner');
  var _needsReLogin = !_validRole
    || ((_sessRole === 'learner' || _sessRole === 'ent') && !session.company)
    || (session.loginType === 'guest' && !session.phone)
    || (_sessRole === 'ent' && !session.companyId)   // v163：企业账号认公司，不再强求手机号（CO 登录不收手机号，原来一刷新就被踢回登录页）
    || (session.loginType === 'user' && !session.loginId); // v74：注册账号会话需带 loginId（成绩归属标识）
  S.view = _needsReLogin ? 'login' : ((_sessRole === 'admin' || _sessRole === 'ent') ? 'admin' : 'role');
  // v247：恢复上次场景（仅 learner；企业/管理员本来就进后台，不掺岗位状态）
  try {
    if (!_needsReLogin && _sessRole === 'learner') {
      var _sc = loadScene();
      if (_sc) {
        S.role = _sc.role;
        S.industry = _sc.industry || null;
        if (_sc.course) S._entryCourse = _sc.course;
      }
    }
  } catch(e) {}
  try { if (typeof hydrateQuizFromHistory === 'function') hydrateQuizFromHistory(); } catch (e) {}
  window.S = S;  // expose S for inline onclick handlers
  // v216: 邀请码 UI 样式（一次性注入，不动主样式表）
  try {
    if (!document.getElementById('aidaxRedeemCss')) {
      var st = document.createElement('style'); st.id = 'aidaxRedeemCss';
      st.textContent = '.redeem-banner{display:flex;align-items:center;gap:12px;background:#fff7ed;border:1px solid #fed7aa;border-radius:12px;padding:12px 16px;margin-bottom:18px}'
        + '.redeem-banner.on{background:#f0fdf4;border-color:#bbf7d0}'
        + '.redeem-banner .rb-ico{flex:none;width:26px;height:26px;border-radius:50%;background:#f97316;color:#fff;font-weight:800;display:flex;align-items:center;justify-content:center;font-size:14px}'
        + '.redeem-banner.on .rb-ico{background:#22c55e}'
        + '.redeem-banner .rb-body{flex:1;min-width:0}.redeem-banner .rb-t{font-size:13px;color:#7c2d12;line-height:1.5}.redeem-banner.on .rb-t{color:#166534}'
        + '.redeem-banner .rb-s{font-size:11.5px;color:#9a3412;opacity:.8;margin-top:2px}.redeem-banner.on .rb-s{color:#15803d}'
        + '.redeem-modal{position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:20px}'
        + '.redeem-mask{position:absolute;inset:0;background:rgba(15,23,42,.55)}'
        + '.redeem-card{position:relative;background:#fff;border-radius:18px;max-width:460px;width:100%;padding:28px 26px 24px;box-shadow:0 24px 70px rgba(15,23,42,.28)}'
        + '.redeem-x{position:absolute;right:14px;top:10px;border:0;background:none;font-size:24px;color:#94a3b8;cursor:pointer}'
        + '.redeem-h{font-size:20px;font-weight:800;color:#0f172a;margin-bottom:10px}'
        + '.redeem-p{font-size:13px;color:#475569;line-height:1.7;margin-bottom:14px}'
        + '.redeem-cur{font-size:12.5px;color:#4338ca;background:#eef2ff;border-radius:8px;padding:8px 12px;margin-bottom:14px}'
        + '.redeem-input{width:100%;box-sizing:border-box;padding:12px 14px;border:1.5px solid #cbd5e1;border-radius:10px;font-size:15px;letter-spacing:.5px;text-transform:uppercase;outline:none}'
        + '.redeem-input:focus{border-color:#6366f1;box-shadow:0 0 0 3px rgba(99,102,241,.12)}'
        + '.redeem-msg{font-size:12.5px;min-height:20px;margin:8px 2px;color:#64748b}.redeem-msg.err{color:#dc2626}.redeem-msg.ok{color:#059669}'
        + '.redeem-ok{width:100%;padding:12px;border-radius:50px;background:linear-gradient(135deg,#6366f1,#7c3aed);color:#fff;border:0;font-weight:700;font-size:14px;cursor:pointer}'
        + '.redeem-foot{font-size:12px;color:#94a3b8;text-align:center;margin-top:14px}.redeem-foot a{color:#6366f1;text-decoration:none}';
      document.head.appendChild(st);
    }
  } catch(e){}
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
  try {
    if (_sessRole === 'learner' || _sessRole === 'ent') {
      setTimeout(function(){ try { if (S.refreshRedeem) S.refreshRedeem(function(){ if (S.view === 'role' || S.view === 'admin') render(); }); } catch(e){} }, 1200);
    }
  } catch(e){}
  // 跨标签页实时同步：其他标签写入反馈/需求后，本标签若在后台则立即刷新
  window.addEventListener('storage', function(e){
    if (!e || !e.key) return;
    if (e.key === DB._key('feedback') || e.key === DB._key('requirements') || e.key === 'aidax_outbox') {
      if (S.view === 'admin') render();
    }
    // 深版课（course_finance_pm_deep.html）通关后写回 ai_training_progress → 学习地图实时刷新
    if (e.key === ownedKey('ai_training_progress')) {
      try { S.courseProgress = JSON.parse(e.newValue || '{}'); } catch(_) {}
      if (S.view === 'map' || S.view === 'role') render();
    }
  });
})();

try {
  // v164：不再追问姓名 —— 学习数据按登录账号区分（见 migrateEntBuckets）
  render();
} catch(e) {
  console.error('Render error:', e);
  var app = document.getElementById('app');
  if (app) app.innerHTML = '<div class="card" style="margin:40px;padding:30px;text-align:center"><h3 style="color:var(--red)">页面渲染失败</h3><p style="color:var(--text2);margin:12px 0">' + e.message + '</p><button class="btn btn-primary" onclick="location.reload()" style="margin-top:12px">刷新重试</button></div>';
}

// v269：app.html?redeem=1（试看横幅/课程页引导）或 #redeem 进入时，自动弹出邀请码输入框
try {
  if (/[?&]redeem=1(?:&|#|$)/.test(location.search || '') || location.hash === '#redeem') {
    setTimeout(function () { try { if (window.S && S.openRedeemModal) S.openRedeemModal(); } catch (e) {} }, 350);
  }
} catch (e) {}

/* ===== v184: 权限矩阵配置（三类账号 trial/pro/custom，替换 v181 六档） ===== */
(function(){
/* ---------- 1. 能力项常量（key 稳定，业务代码只引用 key） ---------- */
const FEATURES = {
  BROWSE:        'browse',         // 浏览首页/课程介绍
  TRIAL_UNIT:    'trialUnit',      // 课程试听（体验版=14 天完整体验）
  ASSESS:        'assess',         // 8 维自适应测评
  PROFILE:       'profile',        // 个人能力画像与报告
  LEARN_MAP:     'learnMap',       // 测评后学习计划
  GENERAL_COURSE:'generalCourse',  // 通用课程全量
  INDUSTRY_DEEP: 'industryDeep',   // 1 行业 × 1 岗位全量深版课
  WORKBUDDY:     'workbuddy',      // 场景实操演示
  AI_COACH:      'aiCoach',        // AI 实景陪练
  HOMEWORK:      'homework',       // 作业批改 / 写收获
  CERTIFICATE:   'certificate',    // 学习证书
  CLOUD_PROGRESS:'cloudProgress',  // 学习进度云端保存
  PRE_POST:      'prePost',        // 前后测效果对比
  ENT_DASHBOARD: 'entDashboard',   // 企业管理看板
  SEAT_ADD:      'seatAdd',        // 企业内部增发账号（不限数量）
  DATA_EXPORT:   'dataExport',     // 数据导出 CSV
  DATA_ISOLATION:'dataIsolation',  // 企业数据隔离
  CUSTOM_BANK:   'customBank',     // 定制测评 / 题库
  CUSTOM_SERVICE:'customService',  // 定制内容 / 陪练角色
  OFFLINE:       'offline'         // 线下课程与陪练（定制版专属）
};

const FULL = true, NONE = false;
const LIMITED = (label, limit) => ({ level:'limited', label, limit });
const PARTIAL = (label) => ({ level:'partial', label });

/* ---------- 2. 三类元信息（用于入口展示与升级引导） ---------- */
const TIER_META = {
  visitor: { name:'未激活',   price:'测评免费',                    upgradeTo:'trial'    },
  trial:   { name:'体验版',   price:'¥199 / 14天试用',             upgradeTo:'standard' },
  standard:{ name:'标准版',   price:'¥699 / 账号 / 年',            upgradeTo:'pro'      },
  pro:     { name:'专业版',   price:'¥12999 / 年 · 不限账号',       upgradeTo:'custom'   },
  custom:  { name:'定制版',   price:'价格面聊',                    upgradeTo:null       },
  admin:   { name:'平台管理员', price:'内部',                      upgradeTo:null       }
};
const TIER_ORDER = ['visitor','trial','standard','pro','custom'];

/* ---------- 3. 权限矩阵（三类 × 20 项能力） ---------- */
const TIER_MATRIX = {
  // v216: 未激活访客 —— 测评免费，课程全锁（注册后默认态，须凭邀请码解锁）
  visitor: {
    [FEATURES.BROWSE]: FULL,
    [FEATURES.TRIAL_UNIT]: NONE,
    [FEATURES.ASSESS]: LIMITED('免费体验 1 次', 1),
    [FEATURES.PROFILE]: FULL,
    [FEATURES.LEARN_MAP]: FULL,
    [FEATURES.GENERAL_COURSE]: NONE,
    [FEATURES.INDUSTRY_DEEP]: NONE,
    [FEATURES.WORKBUDDY]: NONE,
    [FEATURES.AI_COACH]: NONE,
    [FEATURES.HOMEWORK]: NONE,
    [FEATURES.CERTIFICATE]: NONE,
    [FEATURES.CLOUD_PROGRESS]: FULL,
    [FEATURES.PRE_POST]: NONE,
    [FEATURES.ENT_DASHBOARD]: NONE,
    [FEATURES.SEAT_ADD]: NONE,
    [FEATURES.DATA_EXPORT]: NONE,
    [FEATURES.DATA_ISOLATION]: NONE,
    [FEATURES.CUSTOM_BANK]: NONE,
    [FEATURES.CUSTOM_SERVICE]: NONE,
    [FEATURES.OFFLINE]: NONE
  },
  trial: {
    [FEATURES.BROWSE]: FULL,
    [FEATURES.TRIAL_UNIT]: PARTIAL('14 天完整体验'),
    [FEATURES.ASSESS]: LIMITED('完整体验 1 次', 1),
    [FEATURES.PROFILE]: FULL,                          // 测评后看画像
    [FEATURES.LEARN_MAP]: FULL,                        // 测评后看学习计划
    [FEATURES.GENERAL_COURSE]: NONE,
    [FEATURES.INDUSTRY_DEEP]: NONE,
    [FEATURES.WORKBUDDY]: NONE,
    [FEATURES.AI_COACH]: NONE,
    [FEATURES.HOMEWORK]: NONE,
    [FEATURES.CERTIFICATE]: NONE,
    [FEATURES.CLOUD_PROGRESS]: FULL,
    [FEATURES.PRE_POST]: NONE,
    [FEATURES.ENT_DASHBOARD]: NONE,
    [FEATURES.SEAT_ADD]: NONE,
    [FEATURES.DATA_EXPORT]: NONE,
    [FEATURES.DATA_ISOLATION]: NONE,
    [FEATURES.CUSTOM_BANK]: NONE,
    [FEATURES.CUSTOM_SERVICE]: NONE,
    [FEATURES.OFFLINE]: NONE
  },
  // v216: 标准版 ¥699/账号/年 —— 1 行业 × 1 岗位全量，按账号（企业能力归专业版）
  standard: {
    [FEATURES.BROWSE]: FULL,
    [FEATURES.TRIAL_UNIT]: FULL,
    [FEATURES.ASSESS]: FULL,
    [FEATURES.PROFILE]: FULL,
    [FEATURES.LEARN_MAP]: FULL,
    [FEATURES.GENERAL_COURSE]: FULL,
    [FEATURES.INDUSTRY_DEEP]: FULL,
    [FEATURES.WORKBUDDY]: FULL,
    [FEATURES.AI_COACH]: FULL,
    [FEATURES.HOMEWORK]: FULL,
    [FEATURES.CERTIFICATE]: FULL,
    [FEATURES.CLOUD_PROGRESS]: FULL,
    [FEATURES.PRE_POST]: PARTIAL('个人'),
    [FEATURES.ENT_DASHBOARD]: NONE,
    [FEATURES.SEAT_ADD]: NONE,
    [FEATURES.DATA_EXPORT]: NONE,
    [FEATURES.DATA_ISOLATION]: NONE,
    [FEATURES.CUSTOM_BANK]: NONE,
    [FEATURES.CUSTOM_SERVICE]: NONE,
    [FEATURES.OFFLINE]: NONE
  },
  pro: {
    [FEATURES.BROWSE]: FULL,
    [FEATURES.TRIAL_UNIT]: FULL,
    [FEATURES.ASSESS]: FULL,
    [FEATURES.PROFILE]: FULL,
    [FEATURES.LEARN_MAP]: FULL,
    [FEATURES.GENERAL_COURSE]: FULL,
    [FEATURES.INDUSTRY_DEEP]: FULL,                    // 1 行业 × 1 岗位全量
    [FEATURES.WORKBUDDY]: FULL,
    [FEATURES.AI_COACH]: FULL,
    [FEATURES.HOMEWORK]: FULL,
    [FEATURES.CERTIFICATE]: FULL,
    [FEATURES.CLOUD_PROGRESS]: FULL,
    [FEATURES.PRE_POST]: PARTIAL('个人 + 团队'),
    [FEATURES.ENT_DASHBOARD]: PARTIAL('基础看板'),
    [FEATURES.SEAT_ADD]: FULL,                         // 不限账号数量
    [FEATURES.DATA_EXPORT]: FULL,
    [FEATURES.DATA_ISOLATION]: FULL,
    [FEATURES.CUSTOM_BANK]: NONE,
    [FEATURES.CUSTOM_SERVICE]: NONE,
    [FEATURES.OFFLINE]: NONE
  },
  custom: {
    [FEATURES.BROWSE]: FULL,
    [FEATURES.TRIAL_UNIT]: FULL,
    [FEATURES.ASSESS]: FULL,
    [FEATURES.PROFILE]: FULL,
    [FEATURES.LEARN_MAP]: FULL,
    [FEATURES.GENERAL_COURSE]: FULL,
    [FEATURES.INDUSTRY_DEEP]: FULL,
    [FEATURES.WORKBUDDY]: FULL,
    [FEATURES.AI_COACH]: FULL,
    [FEATURES.HOMEWORK]: FULL,
    [FEATURES.CERTIFICATE]: FULL,
    [FEATURES.CLOUD_PROGRESS]: FULL,
    [FEATURES.PRE_POST]: FULL,
    [FEATURES.ENT_DASHBOARD]: FULL,
    [FEATURES.SEAT_ADD]: FULL,
    [FEATURES.DATA_EXPORT]: FULL,
    [FEATURES.DATA_ISOLATION]: FULL,
    [FEATURES.CUSTOM_BANK]: FULL,
    [FEATURES.CUSTOM_SERVICE]: FULL,
    [FEATURES.OFFLINE]: FULL
  },
  admin: null   // 运行时特判全开
};

/* ---------- 4. 授权三态（到期只读 30 天口径保留） ---------- */
const READONLY_DAYS = 30;
const MODE = { FULL:'full', READONLY:'readonly', LOCKED:'locked' };

/* ---------- 5. 受限提示 ---------- */
const GATE_HINT = {
  [FEATURES.ASSESS]:         '免费体验 1 次测评',
  [FEATURES.TRIAL_UNIT]:     '输入体验版邀请码，解锁 14 天完整体验',
  [FEATURES.GENERAL_COURSE]: '输入标准版邀请码，解锁全量课程',
  [FEATURES.INDUSTRY_DEEP]:  '输入标准版邀请码，解锁 1 行业 × 1 岗位全量课程',
  [FEATURES.AI_COACH]:       '输入标准版邀请码，解锁 AI 实景陪练',
  [FEATURES.ENT_DASHBOARD]:  '升级专业版解锁企业管理看板',
  [FEATURES.SEAT_ADD]:       '升级专业版解锁不限账号',
  [FEATURES.DATA_EXPORT]:    '升级专业版解锁数据导出',
  [FEATURES.CUSTOM_BANK]:    '定制版支持定制测评与题库',
  [FEATURES.OFFLINE]:        '定制版支持线下课程与陪练'
};

/* ---------- 6. 核心函数 ---------- */
/**
 * 会话 → 三类档位。
 * 缺省放大：任何识别不出的账号按 pro（专业版）放行，绝不因权限逻辑误伤学员。
 */
// v216: 有效邀请码（本地缓存，云端为真相源；owner 必须与当前会话一致且未过期）
function validRedeemTier(){
  try {
    var o = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
    var raw = localStorage.getItem('aidax_redeem');
    if (!o || !raw) return null;
    var r = JSON.parse(raw);
    if (!r || r.owner !== o) return null;
    if (r.tier !== 'trial' && r.tier !== 'standard') return null;
    if (!r.expiresAt || Date.parse(r.expiresAt) <= Date.now()) return null;
    return r.tier;
  } catch(e){ return null; }
}
function accountTier(ctx){
  if (!ctx) return 'pro';
  if (ctx.loginType === 'admin' || ctx.role === 'admin') return 'admin';
  if (ctx.plan === 'custom' || ctx.tier === 'custom') return 'custom';
  if (ctx.loginType === 'ent') return (ctx.plan === 'standard') ? 'standard' : 'pro';
  if (ctx.loginType === 'user' || ctx.loginType === 'guest' || !ctx.loginType) {
    return validRedeemTier() || 'visitor';   // v216: 注册默认仅测评，课程须凭邀请码
  }
  return 'pro';                              // 缺省放大（未知账号不误伤）
}
function authMode(ent){
  if (!ent) return MODE.FULL;
  if (ent.mode) return ent.mode;
  if (ent.ok === false) return MODE.LOCKED;
  return MODE.FULL;
}
function gate(feature, ctx, ent){
  const mode = authMode(ent);
  if (mode === MODE.LOCKED)
    return { allow:false, value:NONE, why:'授权已到期，请联系管理员续费' };
  const tier = accountTier(ctx);
  let value = (tier === 'admin') ? FULL : (TIER_MATRIX[tier] || TIER_MATRIX.pro)[feature];
  const NEW_CONTENT = [FEATURES.INDUSTRY_DEEP, FEATURES.GENERAL_COURSE,
                       FEATURES.WORKBUDDY, FEATURES.AI_COACH];
  if (mode === MODE.READONLY && NEW_CONTENT.indexOf(feature) >= 0)
    return { allow:false, value, why:'授权已到期，当前为只读期（'+READONLY_DAYS+' 天），可查看已学内容' };
  if (value === undefined || value === NONE || value === false)
    return { allow:false, value:NONE, why:GATE_HINT[feature] || '当前账号类型不含此功能', upsell:true, to:TIER_META[tier] && TIER_META[tier].upgradeTo };
  if (value && typeof value === 'object' && value.level === 'limited' && value.limit){
    const usedKey = feature === FEATURES.ASSESS ? 'usedAssess' : (feature === FEATURES.AI_COACH ? 'usedCoach' : null);
    const used = usedKey && ctx && ctx[usedKey] ? ctx[usedKey] : 0;
    if (used >= value.limit)
      return { allow:false, value, why:GATE_HINT[feature] || '体验次数已用完', upsell:true, to:TIER_META[tier] && TIER_META[tier].upgradeTo };
  }
  return { allow:true, value };
}

/* ---------- 7. 挂载 ---------- */
if (typeof window !== 'undefined'){
  window.AIDAX_ACL = {
    FEATURES, TIER_META, TIER_ORDER, TIER_MATRIX, MODE, READONLY_DAYS,
    accountTier, authMode, gate, validRedeemTier
  };
  try { if (typeof S !== 'undefined') S.acl = window.AIDAX_ACL; } catch(_) {}
}


})();

/* ===== v216: 邀请码试用模块（云端发码 / 限时14天 / 测评免费只锁课程） ===== */
(function(){
  var CACHE = 'aidax_redeem';
  function cfg(){ return (typeof cloudConfig === 'function') ? cloudConfig() : null; }
  function rpc(name, body, cb){
    cb = cb || function(){};
    try {
      var c = cfg(); var owner = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
      if (!c || !c.supabaseUrl || !owner) { cb(null); return; }
      var url = c.supabaseUrl.replace(/\/$/, '') + '/rest/v1/rpc/' + name;
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type':'application/json', 'apikey': c.supabaseAnonKey, 'Authorization':'Bearer ' + c.supabaseAnonKey },
        body: JSON.stringify(body)
      }).then(function(r){ return r.json(); }).then(function(j){ cb(j); }).catch(function(){ cb(null); });
    } catch(e){ cb(null); }
  }
  // 云端查询当前激活态 → 写本地缓存（离线时保留旧缓存，不误伤已激活用户）
  S.refreshRedeem = function(cb){
    cb = cb || function(){};
    var owner = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
    if (!owner) { cb(null); return; }
    rpc('redeem_status', { p_owner: owner }, function(j){
      if (j && j.ok && j.tier) {
        try { localStorage.setItem(CACHE, JSON.stringify({ owner: owner, tier: j.tier, expiresAt: j.expiresAt, code: j.code, daysLeft: j.daysLeft })); } catch(e){}
      } else if (j && j.ok === false) {
        try { localStorage.removeItem(CACHE); } catch(e){}
      }
      cb(j);
    });
  };
  // 兑换邀请码 → 写本地缓存 → 刷新界面
  S.redeemSubmit = function(code, cb){
    cb = cb || function(){};
    var owner = (typeof currentOwnerKey === 'function') ? currentOwnerKey() : '';
    if (!owner) { cb({ ok:false, msg:'请先登录后再输入邀请码' }); return; }
    rpc('redeem_code', { p_code: String(code||'').trim().toUpperCase(), p_owner: owner }, function(j){
      if (j && j.ok && j.tier) {
        try { localStorage.setItem(CACHE, JSON.stringify({ owner: owner, tier: j.tier, expiresAt: j.expiresAt, days: j.days, code: String(code||'').trim().toUpperCase() })); } catch(e){}
        S._redeemChk = null;
      }
      cb(j || { ok:false, msg:'云端校验失败，请检查网络后重试' });
    });
  };
  function tierLabel(){
    var acl = window.AIDAX_ACL;
    var t = (typeof getSessionSafe === 'function') ? acl.accountTier(getSessionSafe()) : 'visitor';
    return { key: t, name: (acl.TIER_META[t] || {}).name || t };
  }
  function cached(){
    try { var o = JSON.parse(localStorage.getItem(CACHE) || 'null'); return o && o.tier ? o : null; } catch(e){ return null; }
  }
  // 角色选择页顶部权益条
  S.redeemBannerHtml = function(){
    var lab = tierLabel();
    if (lab.key === 'admin' || lab.key === 'pro' || lab.key === 'custom') return '';
    var c = cached();
    var days = c && c.expiresAt ? Math.max(0, Math.ceil((Date.parse(c.expiresAt) - Date.now()) / 86400000)) : 0;
    var on = c ? ' on' : '';
    var name = c ? ((window.AIDAX_ACL.TIER_META[c.tier] || {}).name || c.tier) : '未激活';
    var text = c
      ? '<b>' + name + '</b> 试用中 · 剩余 <b>' + days + ' 天</b> · 已解锁' + (c.tier === 'standard' ? '全量课程' : '14 天完整体验')
      : '测评免费开放 · <b>观看课程需先输入邀请码</b>（体验版 / 标准版）';
    return '<div class="redeem-banner' + on + '">'
      + '<div class="rb-ico">' + (c ? '✓' : '!') + '</div>'
      + '<div class="rb-body"><div class="rb-t">' + text + '</div>'
      + '<div class="rb-s">' + (c ? '课程权益已激活，到期后可联系客服续期或签约正式版' : '找客服获取邀请码，激活后限时体验课程（14 天）') + '</div></div>'
      + '<button class="btn btn-sm ' + (c ? 'btn-outline' : 'btn-primary') + '" data-action="openRedeem">' + (c ? '管理权益' : '输入邀请码') + '</button>'
      + '</div>';
  };
  // 邀请码弹窗
  S.openRedeemModal = function(){
    var old = document.getElementById('redeemModal'); if (old) old.parentNode.removeChild(old);
    var c = cached();
    var lab = tierLabel();
    var name = c ? ((window.AIDAX_ACL.TIER_META[c.tier] || {}).name || c.tier) : lab.name;
    var days = c && c.expiresAt ? Math.max(0, Math.ceil((Date.parse(c.expiresAt) - Date.now()) / 86400000)) : 0;
    var div = document.createElement('div'); div.id = 'redeemModal'; div.className = 'redeem-modal';
    div.innerHTML = ''
      + '<div class="redeem-mask" onclick="S.closeRedeemModal()"></div>'
      + '<div class="redeem-card">'
      + '<button class="redeem-x" onclick="S.closeRedeemModal()">×</button>'
      + '<div class="redeem-h">输入邀请码</div>'
      + '<p class="redeem-p">测评免费，无需邀请码；<b>观看课程需要先开通</b>。已有邀请码直接输入激活；还没有邀请码，可以先看价格、或联系客服开通（试学 ¥199 / 14 天，标准 ¥699 / 账号 / 年）。</p>'
      + '<div class="redeem-cur">当前版本：<b>' + name + '</b>' + (c ? ' · 剩余 ' + days + ' 天' : ' · 未激活') + '</div>'
      + '<input id="redeemInput" class="redeem-input" placeholder="请输入邀请码，如 ADX-T-XXXX-XXXX" autocomplete="off">'
      + '<div id="redeemMsg" class="redeem-msg"></div>'
      + '<button class="btn btn-primary redeem-ok" onclick="S.doRedeem()">激活并解锁课程</button>'
      + '<div class="redeem-foot">没有邀请码？<a href="index.html#price" target="_blank" rel="noopener">查看价格与开通</a> · <a href="tel:18682011582">联系客服 18682011582</a></div>'
      + '</div>';
    document.body.appendChild(div);
    setTimeout(function(){ var el = document.getElementById('redeemInput'); if (el) el.focus(); }, 60);
  };
  S.closeRedeemModal = function(){
    var d = document.getElementById('redeemModal'); if (d && d.parentNode) d.parentNode.removeChild(d);
  };
  S.doRedeem = function(){
    var el = document.getElementById('redeemInput'); var code = el ? el.value.trim() : '';
    var msg = document.getElementById('redeemMsg');
    if (!code) { if (msg) { msg.textContent = '请输入邀请码'; msg.className = 'redeem-msg err'; } return; }
    if (msg) { msg.textContent = '正在校验…'; msg.className = 'redeem-msg'; }
    S.redeemSubmit(code, function(j){
      if (j && j.ok) {
        if (msg) { msg.textContent = '激活成功：' + ((window.AIDAX_ACL.TIER_META[j.tier] || {}).name || j.tier) + ' · ' + (j.days || j.daysLeft || 14) + ' 天'; msg.className = 'redeem-msg ok'; }
        setTimeout(function(){ S.closeRedeemModal(); render(); showToast('课程权益已激活，开始学习吧'); }, 700);
      } else {
        if (msg) { msg.textContent = (j && j.msg) || '激活失败，请稍后重试'; msg.className = 'redeem-msg err'; }
      }
    });
  };
  // 课程闸门：无权限时 toast + 弹邀请码窗（配置异常一律放行，绝不误伤）
  S.canOpenCourse = function(feature){
    try {
      var acl = (typeof S !== 'undefined' && S.acl) || (typeof window !== 'undefined' && window.AIDAX_ACL);
      if (!acl || typeof acl.gate !== 'function') return true;
      var sess = (typeof getSessionSafe === 'function') ? getSessionSafe() : {};
      // v226: 体验版(trial)的 INDUSTRY_DEEP=NONE，但 TRIAL_UNIT=PARTIAL 是放行的——
      // 原实现写死 INDUSTRY_DEEP 导致体验版邀请码激活后仍打不开任何课程（承诺"第一章试听"落空）。
      // 课程页本身无章节锁（全链接入即全量可见），故按方案 A 让体验版走 TRIAL_UNIT 闸门 = 可进全课。
      var picked = feature;
      if (!picked && acl.accountTier && acl.accountTier(sess) === 'trial') picked = acl.FEATURES.TRIAL_UNIT;
      var r = acl.gate(picked || acl.FEATURES.INDUSTRY_DEEP, sess, null);
      if (r && r.allow === false) {
        // v235：未登录先引导登录，已登录才走「购买 / 输入邀请码」
        var _lg = !!(sess && (sess.loginId || sess.phone || sess.user || sess.name));
        if (!_lg) {
          showToast('请先登录，登录后可用邀请码开通课程');
          try { S.view = 'login'; render(); } catch(e){}
          return false;
        }
        showToast(r.why || '当前版本不含此课程');
        try { S.openRedeemModal(); } catch(e){}
        return false;
      }
      return true;
    } catch(e){ return true; }
  };
})();
