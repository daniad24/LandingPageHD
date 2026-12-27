// Writes assets/cv/build.json: which content the PDFs and project pages were made from, so the panel (/panou/) can say
// honestly whether they are up to date. Run after build-cv.js and build-pages.js. Nothing is written when nothing changed.
//   content = first 16 hex of sha256(content.json + "\0" + content.en.json), the same as content_version() in the panel
//   source  = "server" when the content comes from the hosting (repository variable CONTENT_FROM_SERVER = 1), else "repo"
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'assets', 'cv', 'build.json');
const read = f => fs.readFileSync(path.join(ROOT, f));
const content = crypto.createHash('sha256').update(Buffer.concat([read('content.json'), Buffer.from([0]), read('content.en.json')])).digest('hex').slice(0, 16);
const source = process.env.CONTENT_FROM_SERVER === '1' ? 'server' : 'repo';

let old = {};
try { old = JSON.parse(fs.readFileSync(OUT, 'utf8')); } catch (e) { /* first time */ }
if (old.content === content && old.source === source) console.log('build.json: unchanged');
else {
  fs.writeFileSync(OUT, JSON.stringify({ content, source, time: new Date().toISOString().replace(/\.\d+Z$/, 'Z') }) + '\n');
  console.log('build.json:', content, source);
}
