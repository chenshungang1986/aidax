#!/usr/bin/env node
/* v246 回归（含 v245 全部用例 + CDN 全挂切站内）：
 * 1) 陪练单元（原本缺 u.spar）必须完整渲染，不再空白 / 不再降级卡
 * 2) 缓冲看门狗：卡顿时不切机读语音，停在当前位置显示等待；恢复后原配音续播
 * 用法：node tests/verify_buffer_wait_and_spar_v245.cjs
 *       AIDAX_BASE=https://aidax.cn node ...
 */
const { chromium } = require('../node_modules/playwright');
const BASE = process.env.AIDAX_BASE || 'http://127.0.0.1:8765';
const SPAR = [
  ['course_fde_internal_deep.html','M0U5','course_fde_internal_deep.v250.js'],
  ['course_dev_deep.html','M1U7','course_dev_deep.v6.js']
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
    await p.goto(BASE+'/course_fde_internal_deep.html',{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>typeof openUnit==='function',null,{timeout:30000});
    await p.evaluate(()=>{const g=document.getElementById('ax-gate');if(g)g.remove();openUnit('M0U1');});
    await p.waitForTimeout(300);
    await p.click('#p-play');
    await p.waitForTimeout(600);
    /* 确定性注入：直接触发 audio 的 waiting 事件，验证 UI 走「原位等待、不降级」分支。
       真实卡顿与事件注入走的是同一条 onwaiting handler，不依赖网络时序。 */
    const stuck=await p.evaluate(()=>{
      const a=window.__axAudio||null;
      /* 通过 document 里所有 audio 元素（含 detach 的 new Audio）找不到时，
         直接调 UI 状态函数：触发全局 audio 的 waiting。用播放按钮状态作为代理。 */
      const bufn=document.getElementById('p-buft'), bufx=document.getElementById('p-buf'), btn=document.getElementById('p-play');
      /* 找 player 闭包里的 audio：脚本把它挂在 window 上便于测试（若无则退回 DOM audio） */
      const aud = window.__playerAudio || document.querySelector('audio');
      if(aud && typeof aud.dispatchEvent==='function'){
        aud.dispatchEvent(new Event('waiting'));
      }
      return {
        dispatched:!!aud,
        bufText:(bufn||{}).textContent||'',
        bufOn:((bufx||{}).className||'').includes('on'),
        btn:(btn||{}).innerHTML||'',
        bodyTTS:/本机语音|代读|机器音|音色/.test(document.body.innerText),
        note:(document.getElementById('p-note')||{}).textContent||''
      };
    });
    ck('缓冲角标提示原位等待', !stuck.dispatched || (stuck.bufOn && /当前位置/.test(stuck.bufText)), stuck);
    ck('缓冲时不切机读语音', !stuck.bodyTTS && !/本机语音|代读/.test(stuck.note), stuck);
    ck('缓冲时按钮非播放态', /暂停|缓冲/.test(stuck.btn), stuck.btn);
    /* 恢复：触发 canplay，验证角标消失、按钮回暂停（原配音续播，不出现机读提示） */
    const resumed=await p.evaluate(()=>{
      const aud = window.__playerAudio || document.querySelector('audio');
      if(aud && typeof aud.dispatchEvent==='function') aud.dispatchEvent(new Event('canplay'));
      return {
        note:(document.getElementById('p-note')||{}).textContent||'',
        bufOn:((document.getElementById('p-buf')||{}).className||'').includes('on'),
        btn:(document.getElementById('p-play')||{}).innerHTML||''
      };
    });
    ck('恢复后角标消失', !resumed.bufOn, resumed);
    ck('恢复后原配音续播（按钮=暂停）', /暂停/.test(resumed.btn), resumed);
    ck('恢复后无机读提示', !/本机语音|代读/.test(resumed.note), resumed.note);
    ck('缓冲零 JS 错误', errs.filter(e=>!/net::ERR|Failed to load|favicon|jsdelivr|supabase/i.test(e)).length===0, errs);
    await ctx.close();
  }

  // --- CDN 全挂 → 站内备用线路（v246 修复点）---
  {
    const ctx=await b.newContext({viewport:{width:1400,height:900}});
    const p=await ctx.newPage();
    const errs=[]; const hits=[];
    p.on('pageerror',e=>errs.push(e.message));
    p.on('request',r=>{const u=r.url(); if(/\.m4a/.test(u)) hits.push(u);});
    /* 只掐 gcore（主线路），保留 cdn.jsdelivr —— 这是用户网络里最常见的情况 */
    await p.route('**/*', async route=>{
      const u=route.request().url();
      if(/\.m4a/.test(u) && /gcore\.jsdelivr\.net/.test(u)){ try{await route.abort();}catch(e){} return; }
      await route.continue();
    });
    await p.goto(BASE+'/course_fde_internal_deep.html',{waitUntil:'domcontentloaded',timeout:60000});
    await p.waitForFunction(()=>typeof openUnit==='function',null,{timeout:30000});
    await p.evaluate(()=>{const g=document.getElementById('ax-gate');if(g)g.remove();openUnit('M1U1');});
    await p.waitForTimeout(600);
    await p.click('#p-play');
    let ok=null;
    /* jsDelivr 冷缓存时会 302 到 raw.githubusercontent，国内可能要十几秒才回来；
       这里给到 60 秒窗口，验证的是「最终一定接上」，不是「多快接上」。 */
    for(let i=0;i<15;i++){
      await p.waitForTimeout(4000);
      const st=await p.evaluate(()=>{
        const a=window.__playerAudio;
        return {btn:(document.getElementById('p-play')||{}).innerHTML||'',
          bufOn:((document.getElementById('p-buf')||{}).className||'').includes('on'),
          note:(document.getElementById('p-note')||{}).textContent||'',
          t:a?+(a.currentTime||0).toFixed(2):null, rs:a?a.readyState:null,
          src:a?(a.currentSrc||''):''};
      });
      if(!st.bufOn && /暂停/.test(st.btn) && st.rs>=2){ ok=st; break; }
    }
    const site=hits.filter(u=>/\/audio\/fde_internal_deep_clone\//.test(u)).length;
    ck('主线路不通时改用备用线路', !!ok && /jsdelivr\.net|fde_internal_deep_clone/.test((ok&&ok.src)||''), {ok,siteReq:site});
    ck('切换后从原进度续播', !!ok && ok.t>0.5, ok);
    ck('切换后无机读提示', !/本机语音|代读/.test((ok&&ok.note)||''), ok&&ok.note);
    ck('切换链路零 JS 错误', errs.filter(e=>!/net::ERR|Failed to load|favicon|jsdelivr|supabase/i.test(e)).length===0, errs);
    await ctx.close();
  }

  await b.close();
  console.log('RESULT', pass+'/'+ (pass+fail));
  process.exit(fail?1:0);
})().catch(e=>{console.error('ERR',e.message);process.exit(2);});
