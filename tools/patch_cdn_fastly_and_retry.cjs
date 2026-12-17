#!/usr/bin/env node
/* v249/v250 配音线路修复（七门深版课通用）
 *
 * 三个问题，都是实测出来的：
 * 1) fastly.jsdelivr.net 在部分网络下 60 秒无响应（不是慢，是挂）。
 *    播放器的线路轮换会切到它，等于把「等 2 秒」变成「等 1 分钟」。
 *    → audAlt 只在 gcore 与 cdn 之间互切，fastly 一律回到 gcore。
 * 2) onerror 允许换两次线路，第二次会绕回原节点，白等一轮。
 *    → tries<2 收敛为 tries<1。
 * 3) 重试时若元素已进入错误态（例如站内备用也 404），会死守坏地址。
 *    → 错误时清掉线路标记、回到主 CDN 重新拉；正常下载中绝不 load()，
 *      否则会把正在下载的请求打断（线上实测站内音频"永远加载不完"）。
 *
 * 用法：node tools/patch_cdn_fastly_and_retry.cjs <from.js> <to.js>
 */
const fs = require('fs');
const path = require('path');

const from = process.argv[2];
const to = process.argv[3];
if (!from || !to) { console.error('用法: node tools/patch_cdn_fastly_and_retry.cjs <from.js> <to.js>'); process.exit(1); }

const ROOT = path.join(__dirname, '..');
let s = fs.readFileSync(path.join(ROOT, from), 'utf8');

function rep(oldStr, newStr, label) {
  const n = s.split(oldStr).length - 1;
  if (n !== 1) throw new Error(label + ': 期望 1 处，实际 ' + n + ' 处');
  s = s.replace(oldStr, newStr);
}

/* 1) 摘掉 fastly */
rep(
  `  if(u.indexOf('cdn.jsdelivr.net')>=0) return u.replace('cdn.jsdelivr.net','fastly.jsdelivr.net');`,
  `  /* v249：只在 gcore 与 cdn 互切。fastly.jsdelivr.net 实测 60 秒无响应（是挂不是慢），
     轮换到它等于把「等 2 秒」变成「等 1 分钟」，不再使用。 */
  if(u.indexOf('cdn.jsdelivr.net')>=0) return u.replace('cdn.jsdelivr.net','gcore.jsdelivr.net');`,
  'audAlt-fastly'
);

/* 2) 只换一次线路 */
rep(`      if(tries<2){`,
    `      /* v249：只换一次线路，原来第二次会绕回原节点白等一轮 */\n      if(tries<1){`,
    'onerror-tries');

/* 3) 重试不再打断正常下载，错误时才回主 CDN */
rep(
`  function retryAudio(){
    if(!playing||mode!=='audio'||audioIdx!==cur||!audio) return;
    try{ if(audio.error) audio.load(); }catch(e){}
    try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
    armStall();
  }`,
`  function retryAudio(){
    if(!playing||mode!=='audio'||audioIdx!==cur||!audio) return;
    try{
      if(audio.error){
        /* 所有线路都失败：清掉线路标记，回到主 CDN 重新拉，别死守坏地址 */
        audio.dataset.alt=''; audio.dataset.salt=''; audio.dataset.fb=''; audio.dataset.sfb='';
        audio.src=audUrl(aud[cur]);
        audio.load();
      }
      /* 没有 error 就只 play()，绝不 load() —— load 会取消正在下载的请求，
         线上实测表现就是「站内音频明明可用却永远 readyState=0」。 */
    }catch(e){}
    try{ const p=audio.play(); if(p&&p.catch) p.catch(function(){}); }catch(e){}
    armStall();
  }`,
  'retryAudio'
);

fs.writeFileSync(path.join(ROOT, to), s);
console.log('OK ' + to);
