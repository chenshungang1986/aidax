#!/usr/bin/env node
/* v245 回归：
 * 1) 陪练单元（原本缺 u.spar）必须完整渲染，不再空白 / 不再降级卡
 * 2) 缓冲看门狗：卡顿时不切机读语音，停在当前位置显示等待；恢复后原配音续播
 * 用法：node tests/verify_buffer_wait_and_spar_v245.cjs
 *       AIDAX_BASE=https://aidax.cn node ...
 */
const { chromium } = require('../node_modules/playwright');
const BASE = process.env.AIDAX_BASE || 'http://127.0.0.1:8765';
const SPAR = [
  ['course_fde_internal_deep.html','M0U5','course_fde_internal_deep.v245.js'],
  ['course_dev_deep.html','M1U7','course_dev_deep.v3.js']
];
let pass=0, fail=0;
function ck(name, ok, extra){ if(ok){pass++;console.log('PASS',name);} else {fail++;console.log('FAIL',name,extra===undefined?'':JSON.stringify(extra));} }

(async () => {
  const b = await chromium.launch({ headless: true, executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' });

  // --- 陪练 ---
  for(const [file,uid,ver] of SPAR){
    const ctx=await b.newContext({viewport:{width:1400,height:900}});
    const p=await ctx.newPage();
    const errs=[]; p.on('pageerror',e=>errs.push(e.message)); p.on('console',m=>{if(m.type()==='error')errs.push(m.text());});
    await p.goto(BASE+'/'+file,{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>typeof openUnit==='function',null,{timeout:30000});
    const scripts=await p.evaluate(()=>Array.from(document.scripts).map(s=>s.src));
    ck(file+' 加载 '+ver, scripts.some(s=>s.includes(ver)), scripts.filter(s=>/course_/.test(s)));
    const r=await p.evaluate((u)=>{
      const g=document.getElementById('ax-gate');if(g)g.remove();
      openUnit(u); setWatched(u);
      const act=document.getElementById('act-area');
      return {
        idx:CHECK&&CHECK.idx,
        actLen:(act.innerHTML||'').length,
        chips:act?act.querySelectorAll('.qlnk').length:0,
        input:!!document.getElementById('spar-text'),
        role:typeof sparOf==='function'?sparOf(COURSE.modules.flatMap(m=>m.units).find(x=>x.id===u)).role:null,
        fallback:/加载异常/.test(act.innerText),
        navBtns:document.getElementById('task-nav')?document.getElementById('task-nav').querySelectorAll('button').length:0
      };
    },uid);
    const tag=file.replace('.html','');
    ck(tag+' 做任务区非空', r.actLen>600, r);
    ck(tag+' 追问 chips >=3', r.chips>=3, r.chips);
    ck(tag+' 输入区在位', r.input);
    ck(tag+' 角色兜底有值', !!r.role && r.role.length>=2, r.role);
    ck(tag+' 非降级卡', !r.fallback);
    ck(tag+' 零 JS 错误', errs.filter(e=>!/supabase|net::ERR|Failed to load|favicon|jsdelivr/i.test(e)).length===0, errs);
    await ctx.close();
  }

  // --- 缓冲（FDE 企业内部版）---
  {
    const ctx=await b.newContext({viewport:{width:1400,height:900}});
    const p=await ctx.newPage();
    const errs=[]; p.on('pageerror',e=>errs.push(e.message));
    await p.route('**/*', async route => {
      const url=route.request().url();
      if(/^https?:\/\//.test(url) && /\.m4a(\?|$)/.test(url)){
        await new Promise(r=>setTimeout(r,12000));
        try{ await route.continue(); }catch(e){}
      } else await route.continue();
    });
    await p.goto(BASE+'/course_fde_internal_deep.html',{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>typeof openUnit==='function',null,{timeout:30000});
    await p.evaluate(()=>{const g=document.getElementById('ax-gate');if(g)g.remove();openUnit('M0U1');});
    await p.waitForTimeout(300);
    await p.click('#p-play');
    await p.waitForTimeout(9000);
    const stuck=await p.evaluate(()=>({
      note:(document.getElementById('p-note')||{}).textContent||'',
      bufText:(document.getElementById('p-buft')||{}).textContent||'',
      bufOn:((document.getElementById('p-buf')||{}).className||'').includes('on'),
      btn:(document.getElementById('p-play')||{}).innerHTML||'',
      bodyTTS:/本机语音|代读|机器音|音色/.test(document.body.innerText)
    }));
    ck('缓冲角标提示原位等待', stuck.bufOn && /缓冲中/.test(stuck.bufText) && /当前位置/.test(stuck.bufText), stuck);
    ck('缓冲时不切机读语音', !stuck.bodyTTS && !/本机语音|代读/.test(stuck.note), stuck);
    ck('缓冲时按钮非播放态', /暂停|缓冲/.test(stuck.btn), stuck.btn);
    await p.waitForTimeout(9000);
    const resumed=await p.evaluate(()=>({
      note:(document.getElementById('p-note')||{}).textContent||'',
      bufOn:((document.getElementById('p-buf')||{}).className||'').includes('on'),
      btn:(document.getElementById('p-play')||{}).innerHTML||''
    }));
    ck('恢复后角标消失', !resumed.bufOn, resumed);
    ck('恢复后原配音续播（按钮=暂停）', /暂停/.test(resumed.btn), resumed);
    ck('恢复后无机读提示', !/本机语音|代读/.test(resumed.note), resumed.note);
    ck('缓冲零 JS 错误', errs.filter(e=>!/net::ERR|Failed to load|favicon|jsdelivr|supabase/i.test(e)).length===0, errs);
    await ctx.close();
  }

  await b.close();
  console.log('RESULT', pass+'/'+ (pass+fail));
  process.exit(fail?1:0);
})().catch(e=>{console.error('ERR',e.message);process.exit(2);});
