// Builds one real page per visible project, so a project link shared on WhatsApp / LinkedIn shows its own title, text and picture,
// and Google can find each project:
//   proiecte/<slug>/index.html     (Romanian)
//   proiecte/<slug>/en/index.html  (English)
//   assets/og/<slug>.jpg           (1200×630 preview picture, made from the project cover; needs Playwright)
//   sitemap.xml                    (home page + all project pages)
// Usage, from the repo root: node tools/build-pages.js   (no server needed)
// Runs by itself on GitHub after every content change (.github/workflows/cv.yml).
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SITE = 'https://husanudaniel.ro';
const read = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));

const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
// same rules as CV.merge in site/shared.js: English overrides, lists of objects matched by position
function merge(base, over) {
  const out = JSON.parse(JSON.stringify(base || {}));
  Object.keys(over || {}).forEach(k => {
    const b = out[k], o = over[k];
    if (Array.isArray(o) && Array.isArray(b) && o.every(isObj)) out[k] = b.map((x, i) => (isObj(x) && o[i] ? Object.assign({}, x, o[i]) : x));
    else if (isObj(o) && isObj(b)) out[k] = Object.assign({}, b, o);
    else out[k] = o;
  });
  return out;
}
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const slug = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const paras = t => String(t || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean);
const P = t => paras(t).map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
const host = u => String(u || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
const abs = u => (!u ? '' : /^https?:\/\//.test(u) ? u : SITE + '/' + String(u).replace(/^\//, ''));
const safe = u => (/^(https?:|mailto:|tel:|\/|[\w.-]+\/)/i.test(String(u || '').trim()) ? String(u).trim() : '');
// same as wow.js: „Problema: …” paragraphs become numbered chapters
function chapters(text) {
  const intro = [], secs = [];
  paras(text).forEach(par => {
    const m = par.match(/^([^:\n]{2,32}):\s+([\s\S]+)$/);
    if (m && !/https?$/i.test(m[1])) secs.push({ h: m[1], t: m[2].charAt(0).toUpperCase() + m[2].slice(1) });
    else if (secs.length) secs[secs.length - 1].t += '\n\n' + par;
    else intro.push(par);
  });
  return { intro, secs };
}

const T = {
  ro: { kicker: 'Studiu de caz', open: 'Deschide site-ul', all: 'Toate proiectele', next: 'Proiectul următor', screens: 'Capturi de ecran', screen: 'captura', demo: 'demo animat', demoBtn: 'Pornește sau oprește demo-ul',
    back: 'Înapoi la site', other: 'English', cv: 'Descarcă CV', portfolio: 'Portofoliu (PDF)', contact: 'Scrie-mi', onsite: 'Vezi pe site' },
  en: { kicker: 'Case study', open: 'Open website', all: 'All projects', next: 'Next project', screens: 'Screenshots', screen: 'screenshot', demo: 'animated demo', demoBtn: 'Play or pause the demo',
    back: 'Back to the site', other: 'Română', cv: 'Download CV', portfolio: 'Portfolio (PDF)', contact: 'Email me', onsite: 'See it on the site' }
};
const ARROW = '<svg viewBox="0 0 24 24"><path d="M7 17 17 7M9 7h8v8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const RIGHT = '<svg viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const LEFT = '<svg viewBox="0 0 24 24"><path d="m15 6-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// same markup as demo() in wow.js; site/demo.js plays it
function demo(pr, t, up) {
  if (!pr.demo) return '';
  const poster = /(^|\/)[a-z][\w-]*-demo\.mp4$/i.test(pr.demo) ? pr.demo.replace(/mp4$/i, 'webp') : (pr.gallery || [])[0] || '';
  const at = u => esc(/^https?:\/\//.test(u) ? u : up + u);
  return `<div class="xv-demo"><video src="${at(pr.demo)}"${poster ? ` poster="${at(poster)}"` : ''} muted loop playsinline preload="none" aria-label="${esc(pr.title + ' – ' + t.demo)}"></video><button type="button" aria-label="${t.demoBtn}"><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></i></button></div>`;
}

function page(c, list, i, lang, hasOg) {
  const t = T[lang], pr = list[i], s = slug(pr.title), p = c.profile || {};
  const url = SITE + '/proiecte/' + s + '/' + (lang === 'en' ? 'en/' : '');
  const alt = SITE + '/proiecte/' + s + '/' + (lang === 'en' ? '' : 'en/');
  const up = lang === 'en' ? '../../../' : '../../';
  const nx = list.length > 1 ? list[(i + 1) % list.length] : null;
  const imgs = [pr.image].concat(pr.gallery || []).filter(Boolean);
  const ch = chapters(pr.details || '');
  const desc = String(pr.description || '').replace(/\s+/g, ' ').trim();
  const ogImg = hasOg ? SITE + '/assets/og/' + s + '.jpg' : abs(pr.image) || SITE + '/assets/og-image.png';
  const title = pr.title + ' – ' + t.kicker + ' · ' + (p.name || '');
  const ld = { '@context': 'https://schema.org', '@type': 'CreativeWork', name: pr.title, headline: pr.title, description: desc, inLanguage: lang, url,
    image: ogImg, keywords: (pr.tags || []).join(', '), author: { '@type': 'Person', name: p.name, url: SITE + '/' } };
  if (pr.link) ld.sameAs = pr.link;
  return `<!doctype html>
<html lang="${lang}" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self'; form-action 'self'">
<title>${esc(title)}</title>
<meta name="description" content="${esc(desc)}">
<link rel="canonical" href="${url}">
<link rel="alternate" hreflang="${lang}" href="${url}">
<link rel="alternate" hreflang="${lang === 'en' ? 'ro' : 'en'}" href="${alt}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="${esc(p.name)}">
<meta property="og:title" content="${esc(pr.title + ' – ' + t.kicker)}">
<meta property="og:description" content="${esc(desc)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${ogImg}">
${hasOg ? '<meta property="og:image:width" content="1200">\n<meta property="og:image:height" content="630">\n' : ''}<meta property="og:locale" content="${lang === 'en' ? 'en_GB' : 'ro_RO'}">
<meta name="twitter:card" content="summary_large_image">
<meta name="theme-color" content="#efe9e1">
<link rel="icon" type="image/png" href="${up}assets/favicon.png">
<link rel="apple-touch-icon" href="${up}assets/apple-touch-icon.png">
<link rel="preload" href="${up}site/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${up}site/fonts.css">
<script src="${up}site/theme.js"></script>
<link rel="stylesheet" href="${up}site/glass.css">
<link rel="stylesheet" href="${up}site/wow.css">
<link rel="stylesheet" href="${up}site/plus.css">
<script type="application/ld+json">${JSON.stringify(ld).replace(/</g, '\\u003c')}</script>
</head>
<body class="pp">
<div class="blobs" aria-hidden="true"></div>
<div class="pp-wrap">
<header class="glass live bar"><a class="me" href="${up}${lang === 'en' ? '?lang=en' : ''}"><img src="${up}${esc(p.photo)}" alt="">${esc(p.name)}</a>
<div class="right"><a class="theme-btn lang-btn" href="${lang === 'en' ? '../' : 'en/'}" hreflang="${lang === 'en' ? 'ro' : 'en'}" aria-label="${t.other}"><span>${lang === 'en' ? 'RO' : 'EN'}</span></a></div></header>
<main class="glass pp-card">
<div class="xv-hero">${imgs[0] ? `<img src="${up}${esc(imgs[0])}" alt="${esc(pr.title)}" fetchpriority="high">` : ''}</div>
<article class="xv-body cs">
<a class="pp-back" href="${up}${lang === 'en' ? '?lang=en' : ''}#proiecte">${LEFT}${t.all}</a>
<div class="kicker">${t.kicker}${pr.link ? ' · ' + esc(host(pr.link)) : ''}</div>
<h1>${esc(pr.title)}</h1>
${desc ? `<p class="cs-lead">${esc(desc)}</p>` : ''}
${(pr.tags || []).length ? '<div class="chips">' + pr.tags.map(x => '<span>' + esc(x) + '</span>').join('') + '</div>' : ''}
<div class="cs-acts">${pr.link && safe(pr.link) ? `<a class="btn accent" href="${esc(safe(pr.link))}" target="_blank" rel="noopener">${t.open} ${ARROW}</a>` : ''}<a class="btn" href="${up}${lang === 'en' ? '?lang=en' : ''}#proiect/${s}">${t.onsite}</a></div>
${ch.intro.length ? '<div class="cs-intro">' + P(ch.intro.join('\n\n')) + '</div>' : ''}
${ch.secs.map((x, k) => `<section class="cs-sec"><span class="cs-n">${String(k + 1).padStart(2, '0')}</span><div><h2>${esc(x.h)}</h2>${P(x.t)}</div></section>`).join('\n')}
</article>
${imgs.length > 1 || pr.demo ? `<div class="cs-galhead"><span>${t.screens}</span><small>${Math.max(0, imgs.length - 1) + (pr.demo ? 1 : 0)} →</small></div>
<div class="xv-gal">${demo(pr, t, up)}${imgs.slice(1).map((im, k) => `<img src="${up}${esc(im)}" alt="${esc(pr.title + ' – ' + t.screen + ' ' + (k + 1))}" loading="lazy">`).join('')}</div>` : ''}
${nx ? `<div class="xv-body"><a class="cs-next" href="../${lang === 'en' ? '../' + slug(nx.title) + '/en/' : slug(nx.title) + '/'}"><span class="cs-thumb">${nx.image ? `<img src="${up}${esc(nx.image)}" alt="" loading="lazy">` : '<b>' + esc(nx.title.charAt(0)) + '</b>'}</span><span class="cs-nt"><small>${t.next}</small><b>${esc(nx.title)}</b></span><span class="cs-arrow">${RIGHT}</span></a></div>` : ''}
</main>
<footer class="foot"><span>© ${new Date().getFullYear()} ${esc(p.name)}</span><a href="${up}${lang === 'en' ? '?lang=en' : ''}#contact">${t.contact}</a></footer>
</div>
${pr.demo ? `<script src="${up}site/demo.js"></script>\n` : ''}</body>
</html>
`;
}

function sitemap(slugs) {
  const u = (loc, ro, en) => `  <url>\n    <loc>${loc}</loc>\n    <xhtml:link rel="alternate" hreflang="ro" href="${ro}"/>\n    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>\n    <changefreq>monthly</changefreq>\n  </url>`;
  const rows = [u(SITE + '/', SITE + '/', SITE + '/?lang=en'), u(SITE + '/?lang=en', SITE + '/', SITE + '/?lang=en')];
  slugs.forEach(s => { const ro = `${SITE}/proiecte/${s}/`, en = `${SITE}/proiecte/${s}/en/`; rows.push(u(ro, ro, en), u(en, ro, en)); });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${rows.join('\n')}\n</urlset>\n`;
}

// 1200×630 JPEG cut from the top of the project cover (what WhatsApp, LinkedIn & co. show)
async function ogImages(list, executablePath) {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('playwright missing: preview pictures skipped'); return new Set(); }
  const done = new Set(), dir = path.join(ROOT, 'assets', 'og');
  fs.mkdirSync(dir, { recursive: true });
  const browser = await chromium.launch(executablePath ? { executablePath } : {});
  const pg = await browser.newPage();
  for (const pr of list) {
    const f = pr.image && path.join(ROOT, pr.image);
    if (!f || !fs.existsSync(f)) continue;
    const type = /\.png$/i.test(f) ? 'png' : /\.jpe?g$/i.test(f) ? 'jpeg' : 'webp';
    const b64 = await pg.evaluate(async src => {
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'); c.width = 1200; c.height = 630;
      const x = c.getContext('2d'), k = Math.max(1200 / img.width, 630 / img.height), w = img.width * k, h = img.height * k;
      x.fillStyle = '#1a1714'; x.fillRect(0, 0, 1200, 630);
      x.drawImage(img, (1200 - w) / 2, 0, w, h); // keep the top (titles live there)
      return c.toDataURL('image/jpeg', 0.86).split(',')[1];
    }, `data:image/${type};base64,` + fs.readFileSync(f).toString('base64'));
    fs.writeFileSync(path.join(dir, slug(pr.title) + '.jpg'), Buffer.from(b64, 'base64'));
    done.add(slug(pr.title));
  }
  await browser.close();
  // pictures of projects that no longer exist
  fs.readdirSync(dir).forEach(f => { if (/\.jpg$/.test(f) && !done.has(f.replace(/\.jpg$/, ''))) fs.unlinkSync(path.join(dir, f)); });
  return done;
}

async function build({ executablePath } = {}) {
  const base = read('content.json'), en = merge(base, read('content.en.json'));
  const vis = c => (c.projects || []).filter(pr => pr && pr.hidden !== true && pr.title);
  const ro = vis(base), eng = vis(en);
  const og = await ogImages(ro, executablePath);
  const out = path.join(ROOT, 'proiecte');
  fs.rmSync(out, { recursive: true, force: true });
  ro.forEach((pr, i) => {
    const d = path.join(out, slug(pr.title));
    fs.mkdirSync(path.join(d, 'en'), { recursive: true });
    fs.writeFileSync(path.join(d, 'index.html'), page(base, ro, i, 'ro', og.has(slug(pr.title))));
    // the English page keeps the Romanian address (slug), so both languages point at each other
    const e = Object.assign({}, eng[i], { title: eng[i].title || pr.title });
    const engList = eng.map((x, k) => Object.assign({}, x, { title: ro[k].title }));
    engList[i] = Object.assign(e, { title: ro[i].title });
    fs.writeFileSync(path.join(d, 'en', 'index.html'), page(en, engList, i, 'en', og.has(slug(pr.title))));
  });
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), sitemap(ro.map(pr => slug(pr.title))));
  console.log('pages:', ro.map(pr => 'proiecte/' + slug(pr.title) + '/').join(' '), '| og:', og.size);
}

if (require.main === module) build({ executablePath: process.env.CHROMIUM_PATH }).catch(e => { console.error(e); process.exit(1); });
module.exports = build;
