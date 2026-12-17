#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""④ 企业侧轻量学习看板（v262 rollout）

在 admin 后台「分析」组新增「学习看板」：
- 按学员汇总：测评综合分、课程进度、交付物评审通过/待改进/未评审、最近活跃
- 按课程模块汇总：完成率、评审通过率
- 支持企业/姓名搜索、课程筛选、状态筛选、CSV 导出
数据源：本机按账号分桶的 ai_training_progress（含 v261 reviews）+ 云端/本机 quiz_results + feedback 中 deliverable_review（如有）。
跨设备完整汇总仍需企业账号统一登录 / 后续云端回流，看板会标注口径。

用法：python3 tools/patch_learnboard_v262.py [--check]
"""
import os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECK = '--check' in sys.argv
SRC = 'js/app.v192.js'
DST = 'js/app.v193.js'

LEARNBOARD_JS = r'''/* ===================== v262：企业侧轻量学习看板 =====================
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
    var done=0,total=0,pass=0,fail=0,last=0,mods=[];
    cids.forEach(function(cid){
      var m=cp[cid]||{};
      var uDone=Number(m.doneCount||0), uTotal=Number(m.unitCount||0);
      if(!uTotal && m.units) uTotal=Object.keys(m.units).length;
      done+=uDone; total+=uTotal;
      var rv=m.reviews||{};
      var p=0,f=0;
      Object.keys(rv).forEach(function(k){ var r=rv[k]||{}; if(r.ok) p++; else f++; });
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
      pass:pass,fail:fail,status:status,last:last,mods:mods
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
  html+='<div style="overflow-x:auto"><table class="adm-table" style="min-width:760px"><thead><tr>'
    +'<th>学员</th><th>企业 / 岗位</th><th>测评</th><th>课程进度</th><th>交付物评审</th><th>最近活跃</th></tr></thead><tbody>';
  d.shown.forEach(function(r){
    var pct=Math.min(100,r.pct);
    var col=pct>=80?'var(--green)':pct>=40?'var(--amber)':'var(--text3)';
    html+='<tr><td><b>'+escapeHtml(r.name)+'</b></td><td>'+escapeHtml(r.company||'—')+' / '+escapeHtml(r.role||'—')+'</td>'
      +'<td>'+(r.composite!=null?('<b style="color:var(--blue)">'+r.composite+'</b> 分'):'—')+'</td>'
      +'<td><div style="min-width:130px"><div class="progress-bar" style="height:6px"><div class="progress-fill" style="width:'+pct+'%;background:'+col+'"></div></div><span style="font-size:11.5px;color:var(--text3)">'+r.done+'/'+r.total+' · '+pct+'%</span></div></td>'
      +'<td><span class="tag '+(r.status==='pass'?'tag-green':r.status==='fail'?'tag-red':'tag-blue')+'">'+stName[r.status]+'</span>'+(r.pass||r.fail?('<span style="font-size:11.5px;color:var(--text3)"> 通过 '+r.pass+' / 待改进 '+r.fail+'</span>'):'')+'</td>'
      +'<td>'+(r.last?escapeHtml(new Date(r.last).toLocaleDateString('zh-CN')):'—')+'</td></tr>';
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

'''

PATCHES = [
    ("{ g:'分析', ico:'📈', tabs:[['industry','行业分析'],['company','企业分析'],['quiz','测评分析']] },",
     "{ g:'分析', ico:'📈', tabs:[['industry','行业分析'],['company','企业分析'],['quiz','测评分析'],['learnboard','学习看板']] },"),
    ("else if (S.adminTab === 'company') html += renderAdminCompany();",
     "else if (S.adminTab === 'company') html += renderAdminCompany();\n  else if (S.adminTab === 'learnboard') html += renderAdminLearnBoard();"),
    ("function renderAdminReport() {", LEARNBOARD_JS + "function renderAdminReport() {"),
    ("case 'admGroup': case 'admTab': case 'admPageGo': case 'admFilter': case 'admFilterClear':",
     "case 'learnBoardFilter': S.learnBoardFilter(); break;\n            case 'learnBoardFilterClear': S.learnBoardFilterClear(); break;\n            case 'learnBoardCsv': S.learnBoardCsv(); break;\n            case 'admGroup': case 'admTab': case 'admPageGo': case 'admFilter': case 'admFilterClear':"),
]


def main():
    src = open(os.path.join(ROOT, SRC), encoding='utf-8').read()
    for old, new in PATCHES:
        n = src.count(old)
        assert n == 1, (old[:60], n)
        src = src.replace(old, new)
    assert 'function renderAdminLearnBoard' in src and "case 'learnBoardCsv'" in src
    if CHECK:
        print('CHECK OK', SRC, '->', DST, len(src))
        return
    open(os.path.join(ROOT, DST), 'w', encoding='utf-8').write(src)
    p = os.path.join(ROOT, 'app.html')
    html = open(p, encoding='utf-8').read()
    oldref = './js/app.v192.js?v=261'
    assert html.count(oldref) == 2, html.count(oldref)
    open(p, 'w', encoding='utf-8').write(html.replace(oldref, './js/app.v193.js?v=262'))
    print('WROTE js/' + DST, len(src), '| app.html -> v262')


if __name__ == '__main__':
    main()
