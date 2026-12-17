#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""③ 交付物评审改必修 + 陪练 AI 按 rubric 判 2–3 条 + 入学员档案（v261 rollout）

产物：
- 9 门课程各自的新版本 JS（旧版保留）+ 课程 HTML 引用同步；
- js/app.v192.js（主站导出报告新增「交付物评审记录」小节）+ app.html 切到 ?v=261。

改造点（9 门课程内容完全相同、引擎同源，统一替换）：
1. openScore 弹窗：rubric 自检（至少 2 条）→ 粘贴/带入产出 → 提交给陪练 AI 按 2–3 条 rubric 判定。
2. 新增 AI 判定解析 + 本地规则兜底（AI 未连接时仍可必修通关，明确标注来源）。
3. computeUnit 的 todo 分支：没有匹配当前产出 hash 的评审记录 / 评审未过 60 → 不能结算。
4. prog.reviews 记录（分数、结论、2–3 条逐项判定、改进建议、来源、时间）→ saveProg →
   syncMapProgress 把 reviews 写回主站账号级 ai_training_progress，主站导出报告可见。
5. 文案：学习指引/下一步把「可选」改成「必修」。

用法：python3 tools/patch_deliverable_review_v261.py [--check]
"""
import os, re, sys, shutil

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv

COURSES = [
    ('course_hr_deep', 'v3', 'v4'),
    ('course_mkt_deep', 'v7', 'v8'),
    ('course_fde_internal_deep', 'v252', 'v253'),
    ('course_finance_pm_deep', 'v192', 'v193'),
    ('course_newbie_deep', 'v193', 'v194'),
    ('course_retail_pm_deep', 'v192', 'v193'),
    ('course_auto_ai_pm_deep', 'v194', 'v195'),
    ('course_fde_deep', 'v27', 'v28'),
    ('course_dev_deep', 'v8', 'v9'),
]
APP_SRC, APP_DST = 'app.v191.js', 'app.v192.js'

# ---------- 新增：评审引擎（替换原 openScore / genScore / saveScore 三个函数） ----------
NEW_REVIEW_FUNCS = r'''function reviewKeyOf(uid){ return uid && uid!=='capstone' ? 'u_'+uid : 'capstone'; }
function reviewHashOf(t){
  const s=String(t||''); let h=5381;
  for(let i=0;i<s.length;i++){ h=((h<<5)+h+s.charCodeAt(i))|0; }
  return (h>>>0).toString(36);
}
function rubricReviewItemsOf(u){
  let a=(u&&u.rubric)?u.rubric.slice():[];
  const d=u&&u.deliverable;
  if(d&&d.rubric&&d.rubric.length) a=a.concat(d.rubric);
  a=Array.from(new Set(a.map(function(x){return String(x||'').trim();}).filter(Boolean)));
  if(a.length<2) a=a.concat(['结构完整','有据可依','可执行']);
  return Array.from(new Set(a)).slice(0,3);
}
function buildReviewPrompt(u,text,items){
  const d=(u&&u.deliverable)||{};
  const base=buildScorePrompt(d, text, u||null);
  return base+'\n\n# 本轮只判以下 '+items.length+' 条 rubric（必须逐条给出 0–100 子分和一句具体改进点）'
    +'\n'+items.map(function(x,i){return (i+1)+'. '+x;}).join('\n')
    +'\n\n# 机器可读输出（除此之外不要输出任何文字）'
    +'\n{"items":[{"name":"'+String(items[0]).replace(/"/g,'')+'","score":85,"note":"具体依据"},{"name":"...","score":75,"note":"..."}],"score":80,"verdict":"通过","tips":["改法1","改法2","改法3"]}'
    +'\n要求：items 必须 2–3 条、必须用上面给出的 rubric 原文作 name；score 为 0–100 整数；tips 给 2–3 条可执行改法；不要替学员重写。';
}
function parseRubricReview(raw,items){
  const txt=String(raw||'');
  let obj=null;
  try{
    const m=txt.match(/\{[\s\S]*\}/);
    if(m) obj=JSON.parse(m[0]);
  }catch(e){}
  const clean=[];
  if(obj && Array.isArray(obj.items)){
    obj.items.forEach(function(x){
      const n=Number(x&&x.score);
      if(!isNaN(n)) clean.push({name:String((x&&x.name)||'').slice(0,80),score:Math.max(0,Math.min(100,Math.round(n))),note:String((x&&x.note)||'').slice(0,180)});
    });
  }
  if(clean.length<2){
    items.forEach(function(it){
      const re=new RegExp(String(it).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'[^0-9]{0,12}(\\d{1,3})');
      const m=txt.match(re);
      if(m) clean.push({name:it,score:Math.max(0,Math.min(100,parseInt(m[1],10))),note:''});
    });
  }
  if(clean.length<2) return null;
  let score=obj?Number(obj.score!=null?obj.score:obj.overall):NaN;
  if(isNaN(score)){
    const m=txt.match(/综合分[^0-9]{0,8}(\d{1,3})/);
    if(m) score=parseInt(m[1],10);
  }
  if(isNaN(score)) score=Math.round(clean.reduce(function(a,x){return a+x.score;},0)/clean.length);
  score=Math.max(0,Math.min(100,Math.round(score)));
  let tips=[];
  if(obj && Array.isArray(obj.tips)) tips=obj.tips.map(function(x){return String(x||'').trim();}).filter(Boolean).slice(0,3);
  if(!tips.length) tips=clean.filter(function(x){return x.note;}).map(function(x){return x.note;}).slice(0,3);
  if(!tips.length) tips=items.slice(0,2).map(function(x){return '按「'+x+'」补一句具体依据或口径，别只写结论。';});
  return {items:clean.slice(0,3),score:score,tips:tips};
}
function localRubricReview(u,text,items){
  let sc=0, advice=[];
  try{
    const r=scoreWorkText(u,text);
    sc=Math.max(0,Math.min(100,Math.round(r.score||0)));
    advice=(r.advice||[]).concat(r.blockers||[]).map(function(x){return String(x||'').trim();}).filter(Boolean);
  }catch(e){ sc=60; }
  const its=items.map(function(x){return {name:x,score:sc,note:'本地规则判定：按这条自检，补齐具体对象/数字/口径；AI 恢复连接后可重新评审。'};});
  const tips=advice.slice(0,3);
  while(tips.length<2) tips.push('按「'+items[tips.length%items.length]+'」补一句可核对的依据（数字、来源、责任人）。');
  return {items:its,score:sc,tips:tips.slice(0,3)};
}
function saveReviewRecord(uid,rec){
  const key=reviewKeyOf(uid);
  prog.reviews=prog.reviews||{};
  prog.reviews[key]=rec;
  prog.scores=prog.scores||{};
  prog.scores[key]=rec.score;
  saveProg(); refreshProg();
  return rec;
}
function renderReviewResult(rec){
  if(!rec) return '<div style="text-align:left;color:var(--mut);font-size:12.5px">尚未提交评审。完成 rubric 自检后点「提交给陪练 AI 评审」。</div>';
  const its=(rec.items||[]).map(function(x){
    return '<li><b>'+esc(x.name||'')+'</b> '+esc(x.score)+' 分'+(x.ok?' ✅':' ⚠️')
      +(x.note?' <span style="color:var(--mut)">— '+esc(x.note)+'</span>':'')+'</li>';
  }).join('');
  const tips=(rec.tips||[]).map(function(x){return '<li>'+esc(x)+'</li>';}).join('');
  return '<div class="rv-result" style="text-align:left;margin-top:10px;padding:10px 12px;border-radius:10px;background:'+(rec.ok?'#f0fdf4':'#fff7ed')+';border:1px solid '+(rec.ok?'#bbf7d0':'#fed7aa')+'">'
    +'<div style="font-weight:700;color:'+(rec.ok?'#166534':'#9a3412')+'">'+(rec.ok?'✅ 通过':'⚠️ 待改进')+' · '+esc(rec.score)+'/100 · '+esc(rec.source==='ai'?'陪练 AI 判定':(rec.source==='local'?'本地规则判定':'人工回填'))+' · '+esc(new Date(rec.ts||Date.now()).toLocaleString())+'</div>'
    +(its?'<ul class="rub" style="margin:8px 0 0">'+its+'</ul>':'')
    +(tips?'<div style="font-size:12.5px;color:#9a3412;margin-top:6px">改法：</div><ul class="rub" style="margin:4px 0 0">'+tips+'</ul>':'')
    +'<div style="font-size:12px;color:var(--mut);margin-top:6px">结论已写入学习档案；按以上改法修改产出后重新提交，评审会按新版本重判。</div></div>';
}
async function runAiReview(uid){
  const ctx=window.__scoreCtx||{};
  uid=uid||ctx.uid;
  const key=reviewKeyOf(uid);
  const ta=document.getElementById('score-ta');
  let text=String((ta&&ta.value)||'').trim();
  if(!text && uid!=='capstone') text=String((actsOf(uid).work)||'').trim();
  if(text.length<20){ toast('请先按模板写出可评审的产出（至少 20 字）'); return null; }
  const checks=Array.from(document.querySelectorAll('#art-modal .rv-self')).filter(function(x){return x.checked;});
  if(checks.length<2){ toast('先按 rubric 自检至少 2 条，再提交'); return null; }
  const u=(uid&&uid!=='capstone')?(findUnit(uid)||{}).u:null;
  const items=rubricReviewItemsOf(u);
  const out=document.getElementById('rv-out');
  if(out) out.innerHTML='<div style="text-align:left;color:var(--mut);font-size:12.5px">陪练 AI 正在按 '+items.length+' 条 rubric 判定，请稍候…</div>';
  let parsed=null, source='ai', err='';
  try{
    if(typeof llmChat!=='function') throw new Error('陪练服务不可用');
    const raw=await llmChat([
      {role:'system',content:'你是严格的交付物评审官。只按给定 rubric 判定并给可操作改法，不代写，不虚构数据。输出必须是 JSON。'},
      {role:'user',content:buildReviewPrompt(u,text,items)}
    ],{temperature:0.2,max_tokens:1200});
    parsed=parseRubricReview(raw,items);
    if(!parsed) throw new Error('评审结果格式不符合要求');
  }catch(e){
    source='local'; err=(e&&e.message)||String(e);
    parsed=localRubricReview(u,text,items);
  }
  const rec=Object.assign({},parsed,{
    uid:uid||'', key:key, ts:Date.now(), hash:reviewHashOf(text), source:source,
    ok:parsed.score>=60,
    verdict:parsed.score>=60?'通过':'待改进',
    checked:checks.map(function(x){return x.value;}),
    err:err.slice(0,200)
  });
  rec.items=(rec.items||[]).map(function(x){return Object.assign({},x,{ok:x.score>=60});});
  saveReviewRecord(uid,rec);
  if(out) out.innerHTML=renderReviewResult(rec);
  toast(source==='ai'?'AI 判定完成，已入学习档案':'AI 未接通，已按本地规则判定并标注来源');
  return rec;
}
function genScore(){ return runAiReview(); }
function saveScore(){ return runAiReview(); }
function openScore(uid){
  let d=null, name='', key='capstone', unit=null;
  if(uid && uid!=='capstone'){
    const f=findUnit(uid); if(!f||!f.u.deliverable){ toast('该单元无产出物'); return; }
    d=f.u.deliverable; name=d.name; key='u_'+uid; unit=f.u;
  } else {
    d={ type:'artifact', name:'结业产出物（自选 skill / agent / workflow / kb）',
        rubric:['完整性','可用性','合规'],
        acceptance:'学员能运用课程方法，独立产出一份可带回工作使用的 AI 产物。',
        templateText:'（按你选择的产物类型，对照课程中各模块模板）',
        exemplarText:'（参考课程中各模块范例）' };
    name='结业产出物'; key='capstone';
  }
  window.__scoreCtx={uid:uid,d:d,name:name,key:key,u:unit};
  const items=rubricReviewItemsOf(unit);
  const ticked=(prog.reviews&&prog.reviews[key]&&prog.reviews[key].checked)||[];
  const selfHtml=items.map(function(x,i){return '<label class="rv-label" style="display:block;text-align:left;margin:6px 0;font-size:13px"><input type="checkbox" class="rv-self" value="'+esc(x)+'"'+(ticked.indexOf(x)>=0?' checked':'')+'> 我已按「'+esc(x)+'」自检过</label>';}).join('');
  const a=uid&&uid!=='capstone'?actsOf(uid):{};
  const work=String(a.work||'');
  const prev=(prog.reviews&&prog.reviews[key])||null;
  const box=document.getElementById('art-box');
  box.innerHTML='<h3 style="text-align:left">📝 交付物评审 · 必修（rubric 自检 → 陪练 AI 判定）</h3>'
    +'<p style="text-align:left;color:var(--muted)">先逐条自检至少 2 条，再把成品交陪练 AI 按 '+items.length+' 条 rubric 判定；≥60 分才能结算本单元。2–3 条逐项结论、改法和分数会写入学习档案。</p>'
    +'<div class="rv-selfbox" style="text-align:left;padding:8px 10px;border:1px dashed var(--line);border-radius:10px">'+selfHtml+'</div>'
    +'<textarea id="score-ta" class="score-ta" placeholder="在此粘贴你的产出物；做单元会自动带入你已提交的终稿…">'+esc(work)+'</textarea>'
    +'<div class="acts"><button class="btn" onclick="runAiReview()">🤖 提交给陪练 AI 评审</button><button class="btn ghost" onclick="copyText(buildReviewPrompt(window.__scoreCtx.u,document.getElementById(\'score-ta\').value,rubricReviewItemsOf(window.__scoreCtx.u)))">复制评审指令</button><button class="btn ghost" onclick="closeArt()">关闭</button></div>'
    +'<div id="rv-out">'+(prev?renderReviewResult(prev):renderReviewResult(null))+'</div>';
  document.getElementById('art-modal').classList.add('on');
}'''

TODO_OLD = """  } else if(u.step==='todo'){
    const t=(a.work||'').trim();
    if(!t){ R.push({k:'提交产出内容',ok:false,hint:'按模板逐节填写后提交'}); block.push('先按模板写出你的产出并提交'); }
    else {
      const r=scoreWorkText(u,t);
      r.blockers = r.ok ? [] : [(r.need||'产出未达 60 分，按下方提示补强后重新提交')];
      r.advice = [];
      r.need = r.blockers.join('；');
      return r;
    }

  } else if(u.step==='spar'){"""

TODO_NEW = """  } else if(u.step==='todo'){
    const t=(a.work||'').trim();
    if(!t){ R.push({k:'提交产出内容',ok:false,hint:'按模板逐节填写后提交'}); block.push('先按模板写出你的产出并提交'); }
    else {
      const r=scoreWorkText(u,t);
      const rv=(prog.reviews&&prog.reviews['u_'+uid])||null;
      const fresh=!!rv && rv.hash===reviewHashOf(t) && rv.score!=null;
      if(!fresh){
        r.ok=false;
        r.blockers=(r.blockers||[]).concat(['完成交付物评审：rubric 自检 ≥2 条 + 陪练 AI 判定 ≥60 分（必修）']);
      } else if(!rv.ok || rv.score<60){
        r.ok=false;
        r.blockers=(r.blockers||[]).concat(['交付物 AI 评审 '+rv.score+' 分未过 60：按评审改法修改产出后重新评审']);
      } else {
        r.score=Math.round((Number(r.score||0)+Number(r.score))*0); // placeholder replaced below
      }
      r.blockers=(r.blockers||[]).filter(Boolean);
      r.ok=(r.score>=60 && r.blockers.length===0);
      r.need=r.blockers.join('；');
      r.advice=[];
      return r;
    }

  } else if(u.step==='spar'){"""

TODO_NEW = TODO_NEW.replace(
    "        r.score=Math.round((Number(r.score||0)+Number(r.score))*0); // placeholder replaced below",
    "        r.score=Math.round((Number(r.score||0)+Number(rv.score))/2);\n"
    "        r.detail=(r.detail||[]).concat([{k:'交付物 AI 评审 '+rv.score+' 分（'+(rv.source==='ai'?'陪练 AI':'本地规则')+'）',ok:true}]);")

LITERAL_REPS = [
    ('（可选，作能力佐证）', '（必修 · rubric 自检 + AI 判定）'),
    ('完成交付物评审（AI 打分）', '完成交付物 AI 评审（自检 + 判定）'),
    ('按模板产出本单元交付物，提交后系统自动评分（≥60 分通关）。',
     '按模板产出本单元交付物并提交 → 打开「交付物评审」自检 rubric（≥2 条）→ 交陪练 AI 判定 ≥60 分，才能结算。'),
    ('本单元含交付物：复制模板 → 在 WorkBuddy 找 <b>真·AI 陪练</b> → 回来做 <b>AI 打分</b>（可选，作能力佐证）',
     '本单元含交付物：复制模板 → 在 WorkBuddy 产出终稿 → 回来做 <b>交付物评审</b>（rubric 自检 + 陪练 AI 判定，必修）'),
    ('① 完成交付物评审（若还没做）→ ', '① 交付物 AI 评审（必修）→ '),
]

# ---------- 主站导出报告新增评审记录 ----------
REVIEW_SECTION = r'''  // v261：学员档案里的交付物评审记录（课程页写回账号级 ai_training_progress）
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
'''


def extract_function(src, name):
    m = re.search(r'(?m)^function ' + re.escape(name) + r'\(', src)
    if not m:
        raise AssertionError('missing function ' + name)
    i = m.start(); depth = 0; started = False
    for j in range(i, len(src)):
        c = src[j]
        if c == '{': depth += 1; started = True
        elif c == '}':
            depth -= 1
            if started and depth == 0:
                return i, j + 1
    raise AssertionError('unclosed function ' + name)


def patch_course(name, oldv, newv):
    fp = 'js/%s.%s.js' % (name, oldv)
    outp = 'js/%s.%s.js' % (name, newv)
    htmlp = name + '.html'
    src = open(os.path.join(ROOT, fp), encoding='utf-8').read()
    # 1) 用新引擎替换 openScore / genScore / saveScore 三个函数（保持原有顺序）
    i1, j1 = extract_function(src, 'openScore')
    i2, j2 = extract_function(src, 'genScore')
    i3, j3 = extract_function(src, 'saveScore')
    assert i1 < i2 < i3, (name, 'function order')
    src = src[:i1] + NEW_REVIEW_FUNCS + src[j3:]
    # 2) todo 硬门槛
    assert src.count(TODO_OLD) == 1, (name, 'todo')
    src = src.replace(TODO_OLD, TODO_NEW)
    # 3) syncMapProgress 把 reviews 回写主站账号档案
    i, j = extract_function(src, 'syncMapProgress')
    seg = src[i:j]
    a_old = 'const units={}; let doneCnt=0, scoreSum=0, scoreCnt=0, taskCnt=0'
    assert seg.count(a_old) == 1, (name, 'sync-a')
    seg = seg.replace(a_old, 'const reviews={}; ' + a_old)
    b_old = 'units[u.id]={done:!!st.done, watched:!!st.watched,'
    assert seg.count(b_old) == 1, (name, 'sync-b')
    seg = seg.replace(b_old, "if(prog.reviews && prog.reviews['u_'+u.id]) reviews[u.id]=prog.reviews['u_'+u.id];\n        " + b_old)
    c_old = 'units:(Object.keys(units).length?units:prev.units||null),'
    assert seg.count(c_old) == 1, (name, 'sync-c')
    seg = seg.replace(c_old, c_old + ' reviews:(Object.keys(reviews).length?reviews:prev.reviews||null),')
    src = src[:i] + seg + src[j:]
    # 4) 文案统一
    for old, new in LITERAL_REPS:
        src = src.replace(old, new)
    assert 'rubric 自检 ≥2 条' in src and 'function runAiReview' in src, name
    if CHECK:
        print('CHECK OK', name, oldv, '->', newv, len(src))
        return
    open(os.path.join(ROOT, outp), 'w', encoding='utf-8').write(src)
    hp = os.path.join(ROOT, htmlp)
    html = open(hp, encoding='utf-8').read()
    oldref = './js/%s.%s.js' % (name, oldv)
    newref = './js/%s.%s.js' % (name, newv)
    n = html.count(oldref)
    assert n >= 1, (name, 'html ref', n)
    open(hp, 'w', encoding='utf-8').write(html.replace(oldref, newref))
    print('WROTE', outp, len(src), '| html refs', n)


def patch_app():
    src = open(os.path.join(ROOT, 'js', APP_SRC), encoding='utf-8').read()
    i, j = extract_function(src, 'exportReport')
    seg = src[i:j]
    marker = "  // Quiz quality\n"
    assert seg.count(marker) == 1, 'app marker'
    seg = seg.replace(marker, REVIEW_SECTION + '\n' + marker)
    tail = '  ${qualityHtml}\n'
    assert seg.count(tail) == 1, 'app html slot'
    seg = seg.replace(tail, tail + '\n  ${reviewHtml}\n')
    src = src[:i] + seg + src[j:]
    if CHECK:
        print('CHECK OK app', APP_SRC, '->', APP_DST, len(src))
        return
    open(os.path.join(ROOT, 'js', APP_DST), 'w', encoding='utf-8').write(src)
    hp = os.path.join(ROOT, 'app.html')
    html = open(hp, encoding='utf-8').read()
    oldref = './js/app.v191.js?v=260'
    assert html.count(oldref) == 2, html.count(oldref)
    open(hp, 'w', encoding='utf-8').write(html.replace(oldref, './js/app.v192.js?v=261'))
    print('WROTE js/' + APP_DST, len(src), '| app.html -> v261')


if __name__ == '__main__':
    for name, oldv, newv in COURSES:
        patch_course(name, oldv, newv)
    patch_app()
