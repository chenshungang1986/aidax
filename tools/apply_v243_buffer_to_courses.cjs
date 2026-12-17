#!/usr/bin/env node
/* 把 FDE 内部课 v243 的配音缓冲体验同步到其余深版课。
   用法：node tools/apply_v243_buffer_to_courses.cjs
   只生成新版本 JS 并原地更新 HTML 引用，不推送线上。 */
const fs = require('fs');
const path = require('path');
const BASE = path.join(__dirname, '..');

const TARGETS = [
  { name: 'auto',   js: 'js/course_auto_ai_pm_deep.v186.js', out: 'js/course_auto_ai_pm_deep.v187.js', ver: 'v187', html: ['course_auto_ai_pm_deep.html'] },
  { name: 'retail', js: 'js/course_retail_pm_deep.v184.js',  out: 'js/course_retail_pm_deep.v185.js',  ver: 'v185', html: ['course_retail_pm_deep.html'] },
  { name: 'finance',js: 'js/course_finance_pm_deep.v184.js', out: 'js/course_finance_pm_deep.v185.js', ver: 'v185', html: ['course_finance_pm_deep.html'] },
  { name: 'newbie', js: 'js/course_newbie_deep.v186.js',     out: 'js/course_newbie_deep.v187.js',     ver: 'v187', html: ['course_newbie_deep.html'] },
  { name: 'fde',    js: 'js/course_fde_deep.v18.js',         out: 'js/course_fde_deep.v19.js',         ver: 'v19',  html: ['course_fde_deep.html'] },
  { name: 'dev',    js: 'js/course_dev_deep.v1.js',          out: 'js/course_dev_deep.v2.js',          ver: 'v2',   html: ['course_dev_deep.html', 'course_dev_deep_local.html'] }
];

function assert(ok, msg) { if (!ok) throw new Error(msg); }
function cut(s, start, end, label) {
  const i = s.indexOf(start);
  assert(i >= 0, label + ': start marker not found');
  const j = s.indexOf(end, i + start.length);
  assert(j >= 0, label + ': end marker not found');
  return { i, j };
}
function cutReplace(s, start, end, text, label) {
  const r = cut(s, start, end, label);
  return s.slice(0, r.i) + text + s.slice(r.j);
}
function rep(s, oldStr, newStr, label) {
  const n = s.split(oldStr).length - 1;
  assert(n === 1, label + ': expected 1 match, got ' + n);
  return s.replace(oldStr, newStr);
}
function repAny(s, candidates, newStr, label) {
  for (const oldStr of candidates) {
    const n = s.split(oldStr).length - 1;
    if (n === 1) return s.replace(oldStr, newStr);
    if (n > 1) throw new Error(label + ': candidate matched ' + n + ' times');
  }
  throw new Error(label + ': no candidate matched');
}

const CSS_OLD = String.raw`  .pbuf{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;align-items:center;gap:9px;
        background:rgba(8,16,40,.82);color:#fff;padding:10px 16px;border-radius:99px;font-size:13px;font-weight:600;
        backdrop-filter:blur(6px);z-index:5;pointer-events:none;white-space:nowrap}
  .pbuf.on{display:flex}
  .pbuf i{width:14px;height:14px;border-radius:50%;border:2px solid rgba(255,255,255,.28);border-top-color:#fff;
          animation:pbspin .8s linear infinite;flex:none}
  @keyframes pbspin{to{transform:rotate(360deg)}}
  @media (max-width:620px){.pbuf{font-size:12px;padding:8px 13px;gap:7px}}`;
const CSS_NEW = String.raw`  .pbuf{position:absolute;right:12px;top:12px;display:none;align-items:center;gap:7px;
        background:rgba(8,16,40,.72);color:#fff;padding:6px 10px;border-radius:8px;font-size:11.5px;font-weight:600;
        backdrop-filter:blur(6px);z-index:5;pointer-events:none;white-space:nowrap;box-shadow:0 2px 10px rgba(0,0,0,.18)}
  .pbuf.on{display:flex}
  .pbuf i{width:10px;height:10px;border-radius:50%;border:1.5px solid rgba(255,255,255,.32);border-top-color:#fff;
          animation:pbspin .8s linear infinite;flex:none}
  @keyframes pbspin{to{transform:rotate(360deg)}}
  @media (max-width:620px){.pbuf{right:8px;top:8px;font-size:10.5px;padding:5px 8px;gap:6px}}`;

const BUF_BASE = String.raw`  /* 缓冲反馈延后 250ms 再显示，快网下不会闪一下；慢网下只在右上角出小角标 */
  let bufT0=0, bufTimer=null, bufDelay=null;
  function bufOn(txt){
    if(!bufEl) return;
    if(!bufT0) bufT0=performance.now();
    if(bufTxt) bufTxt.textContent=txt||'音频加载中';
    bufEl.classList.add('on');
  }
  function bufOff(){
    bufT0=0; clearInterval(bufTimer); bufTimer=null; clearTimeout(bufDelay); bufDelay=null;
    if(bufEl) bufEl.classList.remove('on');
  }
  function bufHint(){
    if(!audio) return;
    if(!bufT0) bufT0=performance.now();
    /* 不再报「已等 N 秒」/百分比：数字只会让人盯着转圈，信息量却为零 */
    bufOn('音频缓冲中');
  }
  function bufWatch(on, instant){
    clearTimeout(bufDelay); bufDelay=null;
    clearInterval(bufTimer); bufTimer=null;
    if(!on){ bufOff(); return; }
    const show=function(){ bufHint(); bufTimer=setInterval(bufHint, 600); };
    if(instant) show(); else bufDelay=setTimeout(show, 250);
  }
`;

const STALL_HEAD = String.raw`  /* 卡顿看门狗：6 秒没有推进就自动换线路，再不行退本机语音，绝不让角标无限挂着 */
  let stallTimer=null, stallT0=0, stallBase=0;
  function clearStall(){ clearTimeout(stallTimer); stallTimer=null; }
  function armStall(){
    clearStall();
    if(mode!=='audio'||!audio||!playing) return;
    stallT0=performance.now(); stallBase=audio.currentTime||0;
    stallTimer=setTimeout(onStall, 6000);
  }
  function onStall(){
    if(!playing||mode!=='audio'||audioIdx!==cur||!audio) return;
    if((audio.currentTime||0)-stallBase>0.15){ armStall(); return; }
    const full=audio.dataset.full||'';
    const src=audio.currentSrc||audio.src||full;
`;

const STALL_TAIL = String.raw`    bufWatch(false); clearStall();
    audioFail('网络较慢，已切换本机语音播报（音色会略有不同）');
    try{ audio.pause(); }catch(e){}
    try{ ttsSlide(cur, posOf[cur]||0); }catch(e){ clockSlide(cur, posOf[cur]||0); }
  }
`;

function stallBlock(blob) {
  if (!blob) return BUF_BASE + STALL_HEAD + String.raw`    const alt=audAlt(src);
    if(alt && !audio.dataset.salt){
      audio.dataset.salt='1'; audio.src=alt;
      bufOn('网络较慢，正在切换线路…');
      try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
      armStall(); return;
    }
    const loc=localOf(full);
    if(loc && !audio.dataset.sfb && audio.dataset.fb!==loc){
      audio.dataset.sfb='1'; audio.src=loc;
      bufOn('网络较慢，正在切换备用线路…');
      try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
      armStall(); return;
    }
` + STALL_TAIL;
  return BUF_BASE + STALL_HEAD + String.raw`    if(!/^blob:/.test(src||'')){
      const alt=audAlt(src);
      if(alt && !audio.dataset.salt){
        audio.dataset.salt='1'; audio.src=alt;
        bufOn('网络较慢，正在切换线路…');
        try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
        armStall(); return;
      }
      const loc=localOf(full);
      if(loc && !audio.dataset.sfb && audio.dataset.fb!==loc){
        audio.dataset.sfb='1'; audio.src=loc; AUD_ROUTE='local';
        bufOn('网络较慢，正在切换备用线路…');
        try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
        armStall(); return;
      }
    }
    const blobUrl=blobOf(full);
    if(blobUrl && blobUrl!==src){
      audio.src=blobUrl; _curBlob=blobUrl;
      bufOn('本地缓存较慢，正在重试…');
      try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
      armStall(); return;
    }
` + STALL_TAIL;
}

function cdnBlock(blob) {
  const head = String.raw`  /* CDN 看门狗：jsDelivr 在部分地区会被拖住（不报错、就是不动）。
     3 秒还没拿到元数据就换站内地址，别让人对着转圈等到放弃。 */
  let cdnTimer=null;
  function armCdnWatch(a){
    clearTimeout(cdnTimer); cdnTimer=null;
`;
  if (!blob) return head + String.raw`    if(!a || !/jsdelivr\.net/.test(a.dataset.full||'')) return;
    cdnTimer=setTimeout(function(){
      if(!playing||mode!=='audio'||audioIdx!==cur) return;
      if(a.readyState>=1) return;
      const loc=localOf(a.dataset.full||'');
      if(!loc||a.dataset.fb===loc) return;
      a.dataset.fb=loc;
      a.src=loc;
      bufOn('线路较慢，已切换备用地址…');
      try{ const p=a.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
    }, 3000);
  }
`;
  return head + String.raw`    if(!a || /^blob:/.test(a.src||'')) return;
    if(!/jsdelivr\.net/.test(a.dataset.full||'')) return;
    cdnTimer=setTimeout(function(){
      if(!playing||mode!=='audio'||audioIdx!==cur) return;
      if(a.readyState>=1) return;
      const full=a.dataset.full||'';
      if(blobOf(full)){ a.src=blobOf(full); _curBlob=blobOf(full); }
      else{
        const loc=localOf(full);
        if(!loc||a.dataset.fb===loc) return;
        a.dataset.fb=loc;
        AUD_ROUTE='local';
        a.src=loc;
      }
      bufOn('线路较慢，已切换备用地址…');
      try{ const p=a.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
    }, 3000);
  }
`;
}

const AUDIO_FAIL = String.raw`  function audioFail(msg){
    const n=gid('p-note');
    if(n){ n.textContent=msg || '\u26a0 配音加载失败，已改用本机语音代读（音色会明显不同）';
           n.style.color='#b45309'; n.style.fontWeight='800'; }
  }
`;

const CALLBACKS = String.raw`    audio.onloadedmetadata=function(){
      clearTimeout(cdnTimer); cdnTimer=null;
      if(audioIdx>=0 && audio.duration) dur[audioIdx]=audio.duration;
      if(pendingAt!==null){
        try{ audio.currentTime=Math.min(pendingAt, Math.max(0,(audio.duration||dur[audioIdx]||1)-0.1)); }catch(e){}
        pendingAt=null;
        if(playing && audioIdx===cur){ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }
      }
      updateSeek();
      if(playing && mode==='audio' && audioIdx===cur && audio.readyState<2) { bufOn('音频缓冲中'); bufWatch(true); }
    };
    /* 等待数据：只换按钮文字 + 右上角小角标，画面和字幕始终可见 */
    audio.onwaiting=function(){
      if(!playing||mode!=='audio'||audioIdx!==cur) return;
      playBtn&&(playBtn.innerHTML='\u23F3 缓冲中');
      bufWatch(true);
      armStall();
    };
    audio.onplaying=function(){
      clearStall();
      bufWatch(false);
      /* 切源后浏览器会把 playbackRate 重置回 1，必须在真正开始播时再压一次，
         否则按钮显示 1.25× 而实际按 1.0 播（听感与标注时长都对不上）。 */
      try{ audio.playbackRate=rate; audio.defaultPlaybackRate=rate; }catch(e){}
      if(playing&&mode==='audio'&&audioIdx===cur&&playBtn) playBtn.innerHTML='\u23F8 暂停';
      /* 真出声后再补后面 5 段，别把整节都拉下来，也别跟当前段抢带宽 */
      if(mode==='audio'&&aud&&aud.length) prefetchUnit(aud.slice(cur+1, cur+6));
    };
    audio.oncanplay=function(){ if(playing&&mode==='audio'&&audioIdx===cur) { clearStall(); bufWatch(false); } };
    audio.onprogress=function(){ if(bufT0) bufHint(); };
`;

function onerrorBlock(blob) {
  return String.raw`    audio.onerror=function(){
      if(mode!=='audio'||audioIdx!==cur) return;
      const full0=audio.dataset.full||'';
      const tries=Number(audio.dataset.alt||0);
      if(tries<2){
        const alt=audAlt(audio.currentSrc||audio.src||full0);
        if(alt){
          audio.dataset.alt=String(tries+1);
          audio.src=alt;
          bufOn('正在切换线路…');
          try{ const pr=audio.play(); if(pr&&pr.catch) pr.catch(function(){}); }catch(e){}
          armStall(); return;
        }
      }
      const loc=localOf(full0);
      if(loc && audio.dataset.fb!==loc){
        audio.dataset.fb=loc;
` + (blob ? String.raw`        AUD_ROUTE='local';
` : '') + String.raw`        audio.src=loc;
        bufOn('正在切换备用线路…');
        try{ const pr=audio.play(); if(pr&&pr.catch) pr.catch(function(){}); }catch(e){}
        armStall(); return;
      }
      bufWatch(false); clearStall();
      audioFail();
      if(playing) ttsSlide(cur, posOf[cur]||0);
    };
`;
}

const CLOCK_TTS = String.raw`  /* 完全无语音环境：按估算时长滚筒式推进，保证画面一定会走 */
  function clockSlide(i, off){
    off=Math.max(0,Number(off)||0);
    mode='tts'; ttsStart=performance.now()-off*1000;
    bufWatch(false); clearStall();
    if(playing&&playBtn) playBtn.innerHTML='\u23F8 暂停';
    setCaption(i, off/(dur[i]||1)); updateSeek();
    clearInterval(ttsTimer); ttsTimer=setInterval(updateSeek,200);
    clearInterval(ttsPulse); ttsPulse=setInterval(function(){ maybePulse(i,(performance.now()-ttsStart)/1000/(dur[i]||1)); },150);
    clearTimeout(ttsGuard);
    ttsGuard=setTimeout(function(){ if(playing&&mode==='tts'&&cur===i) advance(); },
                        Math.max(1200, Math.round((dur[i]-off+1)*1000)));
  }
  function ttsSlide(i, off){
    off=Math.max(0,Number(off)||0);
    var sup=true;
    try{ sup=!!(typeof speechSynthesis!=='undefined'&&typeof SpeechSynthesisUtterance!=='undefined'); }catch(e){ sup=false; }
    if(!sup){ clockSlide(i, off); return; }
    var u2;
    try{ u2=new SpeechSynthesisUtterance(sub(slides[i].n)); }catch(e){ clockSlide(i, off); return; }
    mode='tts'; ttsStart=performance.now()-off*1000;
    bufWatch(false); clearStall();
    if(playing&&playBtn) playBtn.innerHTML='\u23F8 暂停';
    u2.lang='zh-CN'; u2.rate=Math.max(0.5, Math.min(2, rate));
    u2.onboundary=function(e){
      const n=sub(slides[i].n), before=n.slice(0,e.charIndex);
      const f=before.length/Math.max(1,n.length);
      setCaption(i,f); maybePulse(i,f); updateSeek();
    };
    u2.onend=function(){ if(playing) advance(); };
    try{ speechSynthesis.cancel(); speechSynthesis.speak(u2); }catch(e){ clockSlide(i, off); return; }
    setCaption(i, off/(dur[i]||1)); updateSeek();
    clearInterval(ttsTimer); ttsTimer=setInterval(updateSeek,200);
    clearInterval(ttsPulse); ttsPulse=setInterval(function(){ maybePulse(i,(performance.now()-ttsStart)/1000/(dur[i]||1)); },150);
    /* 语音静默失败兜底：到估算时长还没在播报，就自动翻页，避免永久卡住 */
    clearTimeout(ttsGuard);
    ttsGuard=setTimeout(function(){
      if(!playing||mode!=='tts'||cur!==i) return;
      let sp=false; try{ sp=!!(speechSynthesis.speaking||speechSynthesis.pending); }catch(e){}
      if(!sp) advance();
    }, Math.max(1200, Math.round((dur[i]-off+1.5)*1000)));
  }
`;

const PREFETCH_NEW = String.raw`/* 整单元顺序预取：第一段立刻拉，后面几段等前面的落地再排队。
   省流量模式 1 路，普通网络 3 路；既不让十几段一起抢带宽，也能在切段前备好。 */
function prefetchUnit(list){
  const q=(list||[]).slice();
  let run=0;
  let max=3;
  try{ if(navigator.connection && navigator.connection.saveData) max=1; }catch(e){}
  function pump(){
    while(run<max && q.length){
      const one=q.shift(); run++;
      prefetchAud(one).then(function(){ run--; pump(); });
    }
  }
  pump();
}

`;

function patchJs(s, blob, t) {
  const b = String.raw`<div class="pbuf" id="p-buf"><i></i><span id="p-buft">正在加载配音…</span></div>`;
  s = rep(s, b, String.raw`<div class="pbuf" id="p-buf"><i></i><span id="p-buft">音频加载中</span></div>`, t.name + ':pbuf-text');

  s = cutReplace(s, '/* 整单元顺序预取：', 'function findUnit(uid){', PREFETCH_NEW, t.name + ':prefetch');

  s = cutReplace(s, '  /* 缓冲反馈：慢网下首声要等几秒', '  let cur=0, playing=false, mode=null, rate=RATE_DEF, dragging=false;',
                 stallBlock(blob), t.name + ':buffer');

  s = cutReplace(s, '  /* CDN 看门狗：jsDelivr', '  let ttsTimer=null, ttsPulse=null, ttsStart=0, ttsGuard=null, pulsedIdx=-1;',
                 cdnBlock(blob), t.name + ':cdn');

  s = cutReplace(s, '  function audioFail(){', '  function ensureAudio(){', AUDIO_FAIL, t.name + ':audioFail');
  s = cutReplace(s, '    audio.onloadedmetadata=function(){', '    audio.ontimeupdate=function(){', CALLBACKS, t.name + ':callbacks');
  s = cutReplace(s, '    audio.onerror=function(){', '    return audio;', onerrorBlock(blob), t.name + ':onerror');

  s = cutReplace(s, '  /* 完全无语音环境：按估算时长滚筒式推进，保证画面一定会走 */',
                 '  /* ===================== v161 吉利式 PPT 版式 =====================',
                 CLOCK_TTS, t.name + ':clock-tts');

  s = rep(s, String.raw`  function playSlide(i, autoplay){
    cur=i; if(posOf[i]===undefined) posOf[i]=0;
    render(); resetHl(i); pulsedIdx=-1;
    clearInterval(ttsTimer); clearInterval(ttsPulse); clearTimeout(ttsGuard);
`, String.raw`  function playSlide(i, autoplay){
    cur=i; if(posOf[i]===undefined) posOf[i]=0;
    render(); resetHl(i); pulsedIdx=-1;
    clearInterval(ttsTimer); clearInterval(ttsPulse); clearTimeout(ttsGuard); clearStall();
`, t.name + ':playSlide-clear');

  const oldSlide = blob
    ? [String.raw`      if(audioIdx!==i){ audioIdx=i; pendingAt=off; a.dataset.full=audUrl(aud[i]); a.dataset.fb=''; a.dataset.alt='0'; _curBlob=blobOf(a.dataset.full); a.src=segSrc(aud[i]); prefetchAud(aud[i+1]); armCdnWatch(a); }`]
    : [
        String.raw`      if(audioIdx!==i){ audioIdx=i; pendingAt=off; a.dataset.full=audUrl(aud[i]); a.dataset.fb=''; a.dataset.alt='0'; a.src=audUrl(aud[i]); prefetchAud(aud[i+1]); armCdnWatch(a); }`,
        String.raw`      if(audioIdx!==i){ audioIdx=i; pendingAt=off; a.dataset.full=audUrl(aud[i]); a.dataset.fb=''; a.dataset.alt='0'; a.src=audUrl(aud[i]); prefetchUnit(aud.slice(i+1)); armCdnWatch(a); }`
      ];
  const newSlide = String.raw`      if(audioIdx!==i){
        audioIdx=i; pendingAt=off;
        a.dataset.full=audUrl(aud[i]); a.dataset.fb=''; a.dataset.alt='0';
        a.dataset.salt=''; a.dataset.sfb='';
` + (blob ? String.raw`        _curBlob=blobOf(a.dataset.full); a.src=segSrc(aud[i]);
` : String.raw`        a.src=audUrl(aud[i]);
`) + String.raw`        prefetchUnit(aud.slice(i+1, i+6)); armCdnWatch(a);
        if(autoplay) armStall();
      }`;
  s = repAny(s, oldSlide, newSlide, t.name + ':playSlide-switch');

  s = rep(s, String.raw`{ audioFail(); ttsSlide(i); }`, String.raw`{ audioFail(); ttsSlide(i, off); }`, t.name + ':playSlide-fail');
  s = rep(s, String.raw`}else{ mode='tts'; ttsSlide(i); }`, String.raw`}else{ mode='tts'; ttsSlide(i, off); }`, t.name + ':playSlide-tts');

  s = rep(s, String.raw`  function stop(){
    playing=false;
    bufWatch(false);
`, String.raw`  function stop(){
    playing=false;
    bufWatch(false); clearStall();
`, t.name + ':stop');

  s = rep(s, String.raw`const needBuf=!(mode==='audio'&&audio&&audioIdx===cur&&audio.readyState>=3);`,
         String.raw`const needBuf=!(mode==='audio'&&audio&&audioIdx===cur&&audio.readyState>=2);`,
         t.name + ':needBuf');

  s = rep(s, String.raw`      const p=audio.play(); if(p&&p.catch) p.catch(function(){});
      return;
`, String.raw`      const p=audio.play(); if(p&&p.catch) p.catch(function(){});
      armStall();
      return;
`, t.name + ':resume-stall');

  s = rep(s, String.raw`    cur=idx; posOf[idx]=off; render(); resetHl(idx); pulsedIdx=-1;
    clearInterval(ttsTimer); clearInterval(ttsPulse); clearTimeout(ttsGuard);
`, String.raw`    cur=idx; posOf[idx]=off; render(); resetHl(idx); pulsedIdx=-1;
    clearInterval(ttsTimer); clearInterval(ttsPulse); clearTimeout(ttsGuard); clearStall();
`, t.name + ':seek-clear');

  const oldSeek = blob
    ? [String.raw`      if(audioIdx!==idx){ audioIdx=idx; a.dataset.full=audUrl(aud[idx]); a.dataset.fb=''; a.dataset.alt='0'; _curBlob=blobOf(a.dataset.full); a.src=segSrc(aud[idx]); pendingAt=off; prefetchAud(aud[idx+1]); armCdnWatch(a); }`]
    : [
        String.raw`      if(audioIdx!==idx){ audioIdx=idx; a.dataset.full=audUrl(aud[idx]); a.dataset.fb=''; a.dataset.alt='0'; a.src=audUrl(aud[idx]); pendingAt=off; prefetchAud(aud[idx+1]); armCdnWatch(a); }`,
        String.raw`      if(audioIdx!==idx){ audioIdx=idx; a.dataset.full=audUrl(aud[idx]); a.dataset.fb=''; a.dataset.alt='0'; a.src=audUrl(aud[idx]); pendingAt=off; prefetchUnit(aud.slice(idx+1)); armCdnWatch(a); }`
      ];
  const newSeek = String.raw`      if(audioIdx!==idx){
        audioIdx=idx; a.dataset.full=audUrl(aud[idx]); a.dataset.fb=''; a.dataset.alt='0';
        a.dataset.salt=''; a.dataset.sfb='';
` + (blob ? String.raw`        _curBlob=blobOf(a.dataset.full); a.src=segSrc(aud[idx]);
` : String.raw`        a.src=audUrl(aud[idx]);
`) + String.raw`        pendingAt=off; prefetchUnit(aud.slice(idx+1, idx+6)); armCdnWatch(a);
      }`;
  s = repAny(s, oldSeek, newSeek, t.name + ':seek-switch');

  s = rep(s, String.raw`      if(was){ const p=a.play(); if(p&&p.catch) p.catch(function(){}); }`,
         String.raw`      if(was){ const p=a.play(); if(p&&p.catch) p.catch(function(){}); armStall(); }`,
         t.name + ':seek-stall');

  s = rep(s, String.raw`      mode='tts'; ttsStart=performance.now()-off*1000;
      setCaption(idx, off/(dur[idx]||1)); updateSeek();
      if(was) ttsSlide(idx);
`, String.raw`      mode='tts';
      if(was) ttsSlide(idx, off);
      else { ttsStart=performance.now()-off*1000; setCaption(idx, off/(dur[idx]||1)); updateSeek(); }
`, t.name + ':seek-tts');

  s = rep(s, String.raw`if(mode==='tts'&&playing) ttsSlide(cur);`,
         String.raw`if(mode==='tts'&&playing) ttsSlide(cur, posOf[cur]||0);`,
         t.name + ':rate-tts');

  return s;
}

function patchHtml(h, t) {
  /* 页面原本有两处脚本加载：head 里的本地对 + body 里的 CDN 对。
     两者同时存在会让旧脚本覆盖新脚本，所以先清掉已插入的 head 对，只保留 body 一处。 */
  if (h.indexOf(CSS_NEW) >= 0) {
    /* already patched */
  } else {
    h = rep(h, CSS_OLD, CSS_NEW, t.name + ':css');
  }
  const outBase = path.basename(t.out);
  const newTag = '<script src="./js/' + outBase + '"></script>';
  const comment = '<!-- v243 缓冲体验同步：右上角小角标 + 6 秒卡顿自动换线/降级；用新脚本文件破 Pages 缓存 -->';
  let lines = h.split('\n');
  for (let k = lines.length - 2; k >= 0; k--) {
    if (lines[k] === comment && lines[k + 1] === newTag) lines.splice(k, 2);
  }
  let i = lines.findIndex(l => /gcore\.jsdelivr\.net/.test(l) && /js\/course_/.test(l));
  if (i < 0) i = lines.findIndex(l => /<script src="\.\/js\/course_/.test(l));
  assert(i >= 0, t.name + ': script tag not found');
  assert(/document\.write/.test(lines[i + 1] || ''), t.name + ': fallback tag missing at line ' + (i + 2));
  lines.splice(i, 2, comment, newTag);
  return lines.join('\n');
}

for (const t of TARGETS) {
  const src = path.join(BASE, t.js);
  const dst = path.join(BASE, t.out);
  assert(fs.existsSync(src), t.name + ': missing ' + t.js);
  let s = fs.readFileSync(src, 'utf8');
  const blob = /function blobOf\(/.test(s);
  s = String.raw`/* ${t.ver}（2026-12-10，同步 v243 缓冲体验）：右上角小角标、去掉「已等 N 秒」、6 秒卡顿自动换线/降级、预取收敛到前 6 段。 */

` + patchJs(s, blob, t);
  fs.writeFileSync(dst, s);
  console.log(t.name + ' JS -> ' + t.out + ' (' + (blob ? 'blob' : 'media') + ' family)');

  for (const hp of t.html) {
    const hpAbs = path.join(BASE, hp);
    assert(fs.existsSync(hpAbs), t.name + ': missing ' + hp);
    const before = fs.readFileSync(hpAbs, 'utf8');
    const after = patchHtml(before, t);
    fs.writeFileSync(hpAbs, after);
    console.log(t.name + ' HTML -> ' + hp);
  }
}
console.log('DONE');
