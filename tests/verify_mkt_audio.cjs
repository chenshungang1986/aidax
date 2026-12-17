/* 营销课配音验收：AUDIO 映射覆盖 64 单元 / 全部段（从 COURSE 动态取），文件齐全，署名一致 */
const fs = require('fs');
const path = require('path');
const ROOT = path.resolve(__dirname, '..');
const JS = path.join(ROOT, 'js/course_mkt_deep.v7.js');
const JSONF = path.join(ROOT, 'data/mkt_deep_audio_url.json');

const bad = [];
const src = fs.readFileSync(JS, 'utf8');
if (!/const TEACHER_NAME='陈婉君'/.test(src)) bad.push('TEACHER_NAME 不是陈婉君');

const mJ = src.match(/^const AUDIO = (\{.*\});$/m);
if (!mJ) bad.push('JS 找不到 AUDIO 常量');
const mapJs = mJ ? JSON.parse(mJ[1]) : {};
const mapFile = JSON.parse(fs.readFileSync(JSONF, 'utf8'));

const mC = src.match(/^const COURSE = (\{.*\});$/m);
const course = mC ? JSON.parse(mC[1]) : null;
if (!course) bad.push('JS 找不到 COURSE');

let units = 0, slides = 0, bytes = 0;
if (course) {
  for (const md of course.modules) {
    for (const u of md.units) {
      units++;
      const arr = mapFile[u.id] || [];
      if (arr.length !== u.vslides.length) bad.push(`${u.id} 音频${arr.length}段 vs 屏${u.vslides.length}`);
      if ((mapJs[u.id] || []).length !== arr.length) bad.push(`${u.id} JS映射与JSON不一致`);
      arr.forEach((f, i) => {
        slides++;
        const p = path.join(ROOT, f);
        if (!fs.existsSync(p)) bad.push(`${u.id}#${i} 缺文件 ${f}`);
        else bytes += fs.statSync(p).size;
      });
    }
  }
}
const expectSlides = course ? course.modules.reduce((a, m) => a + m.units.reduce((b, u) => b + u.vslides.length, 0), 0) : 0;
if (units !== 64) bad.push(`单元数 ${units} ≠ 64`);
if (slides !== expectSlides) bad.push(`分镜音频 ${slides} ≠ ${expectSlides}`);

console.log(`单元 ${units} / 音频 ${slides} 段 / 体积 ${(bytes / 1024 / 1024).toFixed(1)} MB / 问题 ${bad.length}`);
bad.slice(0, 10).forEach(x => console.log('  !! ' + x));
console.log(bad.length === 0 ? '✅ 配音映射验收通过' : '❌ 配音映射异常');
process.exit(bad.length ? 1 : 0);
