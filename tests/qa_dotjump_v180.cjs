/*
 * qa_dotjump_v180 — 金融/新人播放器圆点点击跳段验收（v180）
 * 用法：node tests/qa_dotjump_v180.cjs [baseUrl]
 *   不带参数=本地 file://（CDN 请求路由到本地 js/）；带 http(s) 基址=线上。
 */
const path = require('path'), fs = require('fs');
const ROOT = path.resolve(__dirname, '..');
const BASE = process.argv[2] || '';
const IS_URL = /^https?:\/\//.test(BASE);

function findChrome(){
  const C = process.env.HOME + '/Library/Caches/ms-playwright';
  for (const d of fs.readdirSync(C)) {
    if (!/^chromium-\d+$/.test(d)) continue;
    for (const rel of ['chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing','chrome-mac-arm64/chrome']) {
      const p = C + '/' + d + '/' + rel;
      if (fs.existsSync(p)) return p;
    }
  }
}
let pass = 0, fail = 0;
const ck = (name, ok, info) => { (ok ? pass++ : fail++); console.log((ok?'  ✓ ':'  ✗ ')+name+(info!==undefined?'  → '+JSON.stringify(info):'')); };

(async () => {
  const { chromium } = require(path.join(process.env.HOME,'.workbuddy/binaries/node/workspace/node_modules/playwright'));
  const b = await chromium.launch({ executablePath: findChrome() });
  const CASES = [
    ['course_finance_pm_deep.html','M4U2','course_finance_pm_deep.v192.js'],
    ['course_newbie_deep.html','M0U2','course_newbie_deep.v193.js'],
  ];
  for (const [page, uid, jsName] of CASES) {
    const p = await b.newPage({ viewport: { width: 1280, height: 820 } });
    const errs = []; p.on('pageerror', e => errs.push(String(e).slice(0,100)));
    if (!IS_URL) {
      await p.route('**/cdn.jsdelivr.net/**/js/*.js', async r => {
        const f = path.join(ROOT,'js', r.request().url().split('/').pop());
        if (fs.existsSync(f)) return r.fulfill({status:200,contentType:'application/javascript',body:fs.readFileSync(f,'utf8')});
        return r.abort();
      });
    }
    const target = IS_URL ? BASE.replace(/\/$/,'')+'/'+page : 'file://'+path.join(ROOT,page);
    await p.goto(target, { waitUntil:'domcontentloaded', timeout: IS_URL?120000:60000 });
    await p.waitForFunction(() => typeof COURSE!=='undefined', null, { timeout: IS_URL?60000:30000 });
    if (IS_URL) await p.waitForTimeout(4000);

    const r = await p.evaluate(async (u) => {
      openUnit(u); await new Promise(x=>setTimeout(x,500));
      const dots = [...document.querySelectorAll('.dots i')];
      const slides = [...document.querySelectorAll('#p-stage .slide')];
      const onClick = dots.map(d => typeof d.onclick === 'function');
      const titles = dots.map(d => d.title || '');
      const before = slides.findIndex(x=>x.classList.contains('on'));
      let after = before;
      if (dots[2]) { dots[2].click(); await new Promise(x=>setTimeout(x,350));
        after = [...document.querySelectorAll('#p-stage .slide')].findIndex(x=>x.classList.contains('on')); }
      return { seg:slides.length, dots:dots.length, onClick, titles, before, after };
    }, uid);

    console.log('\n['+page+']');
    ck('圆点数 = 段数', r.dots===r.seg && r.seg>1, {dots:r.dots, seg:r.seg});
    ck('全部圆点可点击', r.onClick.every(Boolean), r.onClick);
    ck('圆点带段落标题', r.titles.every(t=>t.length>0), r.titles.slice(0,3));
    ck('点第3个圆点跳到该段', r.before===0 && r.after===2, {before:r.before, after:r.after});
    ck('零 JS 报错', errs.length===0, errs);
    if (IS_URL) {
      const html = fs.readFileSync(path.join(ROOT,page),'utf8');
      ck('页面引用 '+jsName, html.includes(jsName), jsName);
    }
    await p.close();
  }
  await b.close();
  console.log('\n结果：通过 '+pass+' · 失败 '+fail);
  process.exit(fail?1:0);
})();
