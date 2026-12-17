const fs=require('fs');
const ROOT=require("path").join(__dirname,"..")+"/";
const newFn=`function shPromptText(u){
  const sh=shOf(u); if(!sh) return sub(u.demoScript.prompt);
  const vals=shVals(u.id), rows=[]; let needRaw=false;
  sh.mats.forEach(function(m){
    const v=vals[m.id]||{}, parts=[];
    sh.cols.forEach(function(c){
      if(c.type==='text') return;               /* 原话单独放末尾，不混在字段里 */
      let x=v[c.k];
      if(c.type==='multi') x=(x&&x.length)?x.join('、'):'';
      if(x) parts.push(c.name.replace(/[（(].*$/,'')+'：'+x);
    });
    const q=String((vals[m.id]||{}).quote||'').trim();
    if(!parts.length && !q){ rows.push(m.id+'｜素材原文【'+m.src+'】：'+String(m.text||'').slice(0,160)); needRaw=true; }
    else rows.push(m.id+(parts.length?('｜'+parts.join('｜')):'')+(q?('｜原话：'+q):''));
  });
  return '以下是「'+((COURSE.customization&&COURSE.customization.product)||'本店')+'」的 '+sh.mats.length
    +' 份素材'+(needRaw?'（你还没填的格子已附素材原文，可按框架照原文整理后再交给模型；不含昵称、手机号、订单号、收货城市）':'，已按框架整理成结构化字段（不含昵称、手机号、订单号、收货城市）')+'：\\n\\n'
    +rows.join('\\n')+'\\n\\n'+sh.gen;
}
`;
for(const [src,dst] of [['js/course_retail_pm_deep.v191.js','js/course_retail_pm_deep.v192.js'],['js/course_auto_ai_pm_deep.v193.js','js/course_auto_ai_pm_deep.v194.js']]){
  const p=ROOT+src; let s=fs.readFileSync(p,'utf8');
  const i=s.indexOf('function shPromptText(u){'); const j=s.indexOf('function shRefreshPrompt', i);
  if(i<0||j<0) throw new Error('anchor missing '+src);
  s=s.slice(0,i)+newFn+s.slice(j);
  if(!s.includes('素材原文【')) throw new Error('patch failed '+src);
  fs.writeFileSync(ROOT+dst,s,'utf8');
  console.log('wrote',dst,s.length);
}
