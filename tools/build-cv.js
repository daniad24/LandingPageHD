// Regenerates assets/cv/Daniel-Husanu-CV-RO.pdf / -EN.pdf (from designs/cv/) and Daniel-Husanu-Portofoliu-RO.pdf / -Portfolio-EN.pdf
// (from designs/portfolio/). Both templates read content.json + content.en.json.
// Usage: from the repo root, start a static server (python3 -m http.server 8765), then: node tools/build-cv.js
// Needs Playwright (npm i -D playwright, or a global install).
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

// A blurred shadow (or a gradient to transparent) becomes a luminosity soft mask in the PDF, and iPhones draw it as a solid box.
function save(file, pdf) {
  const objects = pdf.toString('latin1').replace(/stream\r?\n[\s\S]*?endstream/g, '');
  const masks = (objects.match(/\/S\s*\/Luminosity\b/g) || []).length;
  if (masks) throw new Error(`${path.basename(file)}: ${masks} soft mask(s). Remove the blurred box-shadow / filter or the gradient to transparent from designs/: iPhones draw it as a solid box.`);
  fs.writeFileSync(file, pdf);
  console.log('wrote', path.relative(process.cwd(), file));
}

// Nothing may be cut: every line of text and every picture has to be inside its page and inside its column.
async function checkFit(page, file) {
  await page.emulateMedia({ media: 'print' });
  const bad = await page.evaluate(() => {
    const out = [], pages = [...document.querySelectorAll('.page, .pg')];
    pages.forEach((pg, i) => {
      const check = (el, rects, what) => {
        for (let box = el; box && pg.contains(box); box = box.parentElement) {
          if (box !== pg && !box.matches('aside, main, .l, .r, .vis, .txt')) continue;
          const b = box.getBoundingClientRect(), cs = getComputedStyle(box), pad = s => box === pg ? 0 : parseFloat(cs['padding' + s]);
          for (const r of rects) {
            const mm = Math.max(r.bottom - (b.bottom - pad('Bottom')), r.right - (b.right - pad('Right')), b.left - r.left, b.top - r.top) / (96 / 25.4);
            if (r.width && mm > .6) { out.push(`page ${i + 1}: "${what}" goes ${mm.toFixed(1)} mm outside`); return; }
          }
        }
      };
      const w = document.createTreeWalker(pg, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) {
        const t = w.currentNode.textContent.trim(), range = document.createRange();
        if (!t) continue;
        range.selectNodeContents(w.currentNode);
        check(w.currentNode.parentElement, [...range.getClientRects()], t.slice(0, 40));
      }
      pg.querySelectorAll('img').forEach(im => check(im.parentElement, [im.getBoundingClientRect()], 'picture'));
    });
    return out;
  });
  await page.emulateMedia({ media: null });
  if (bad.length) throw new Error(`${path.basename(file)}: ${bad.length} piece(s) cut off or over the edge.\n  ${bad.slice(0, 5).join('\n  ')}`);
}

async function build({ base = 'http://localhost:8765', setup, executablePath } = {}) {
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const ctx = await browser.newContext();
  if (setup) await setup(ctx);
  const page = await ctx.newPage();
  for (const lang of ['ro', 'en']) {
    await page.goto(`${base}/designs/cv/?lang=${lang}`);
    await page.waitForFunction(() => window.cvReady === true, null, { timeout: 20000 });
    const out = path.join(__dirname, '..', 'assets', 'cv', `Daniel-Husanu-CV-${lang.toUpperCase()}.pdf`);
    await checkFit(page, out);
    save(out, await page.pdf({ format: 'A4', printBackground: true, preferCSSPageSize: true }));
    await page.goto(`${base}/designs/portfolio/?lang=${lang}`);
    await page.waitForFunction(() => window.cvReady === true, null, { timeout: 30000 });
    const pf = path.join(__dirname, '..', 'assets', 'cv', lang === 'ro' ? 'Daniel-Husanu-Portofoliu-RO.pdf' : 'Daniel-Husanu-Portfolio-EN.pdf');
    await checkFit(page, pf);
    save(pf, await page.pdf({ width: '297mm', height: '210mm', printBackground: true, preferCSSPageSize: true }));
  }
  await browser.close();
}

if (require.main === module) build({ base: process.argv[2] }).catch(e => { console.error(e); process.exit(1); });
module.exports = build;
