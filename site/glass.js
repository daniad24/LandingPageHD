/* Shared tiles + behaviour for the Bento „liquid glass” variants. Needs shared.js (window.CV). */
(function () {
  "use strict";
  var C = window.CV, I = C.I, e = C.esc;

  var DICT = {
    ro: { write: "Scrie-mi", call: "Sună", share: "Distribuie", save: "Salvează", cv: "Descarcă CV",
      cvMine: "CV-ul meu", cvBest: "Recomandat", cvEu: "CV Europass", cvEuSub: "Formatul standard european", cvEuOther: "Formatul standard european, în engleză", now: "Acum", about: "Despre",
      skills: "Competențe", projects: "Proiecte", xp: "Experiență & educație", xpShort: "Experiență", contact: "Contact",
      contactTitle: "Hai să ținem legătura.", profile: "Profil", open: "Deschide site-ul", saved: "Contact salvat ✓", copied: "Link copiat ✓",
      close: "Închide", theme: "Schimbă tema (luminoasă / întunecată)", lang: "Switch to English", swipe: "Glisează", tap: "Atinge pentru detalii",
      prev: "Proiectul anterior", next: "Proiectul următor", tilt: "Activează efectul 3D", tiltName: "Efect 3D", tiltOn: "pornit", tiltOff: "oprit", tiltDenied: "refuzat de telefon", inCity: "în București", website: "Site-ul firmei",
      bubHint: "Trage de bule sau atinge una ✦", introHint: "Atinge pentru a intra", project: "Proiectul", details: "Detalii", phone: "Proiectele mele pe telefon", openProj: "Deschide proiectul", showProj: "Arată proiectul",
      quotes: "Recomandări", formTitle: "Sau lasă-mi un mesaj", fName: "Numele tău", fEmail: "Emailul tău", fMsg: "Mesajul",
      fSend: "Trimite mesajul", fSending: "Se trimite…", fOk: "Mesaj trimis ✓ Îți răspund curând.", fErr: "Nu s-a putut trimite. Scrie-mi direct pe email.",
      fToServer: "Mesajul se păstrează pe serverul acestui site și îmi ajunge pe email.", fToMail: "Mesajul îmi ajunge pe email prin serviciul FormSubmit.",
      cardSave: "Salvează contactul", cardMore: "Vezi CV-ul complet", cardHi: "Mă bucur că ne-am cunoscut 👋", cardTap: "Atinge cardul ca să-l întorci", cardFlip: "Întoarce cartea de vizită", qrShow: "Arată codul QR", qrHint: "Scanează ca să deschizi pagina mea",
      caseStudy: "Studiu de caz", shareProject: "Distribuie", screens: "Capturi de ecran", demo: "demo animat", demoBtn: "Pornește sau oprește demo-ul", screen: "captura", nextProject: "Proiectul următor",
      cmdPh: "Caută sau sari la…", cmdOpen: "Căutare rapidă", cmdSec: "Secțiuni", cmdProj: "Proiecte", cmdAct: "Acțiuni", cmdNone: "Nimic găsit",
      copyEmail: "Copiază emailul", approach: "Cum lucrez", example: "Exemplu: ", previewOnly: "Previzualizare · nu e publică încă", portfolio: "Descarcă portofoliul", emailCopied: "Email copiat ✓", top: "Sus", cmdTip: "pentru căutare rapidă" },
    en: { write: "Email me", call: "Call", share: "Share", save: "Save contact", cv: "Download CV",
      cvMine: "My CV", cvBest: "Recommended", cvEu: "Europass CV", cvEuSub: "The European standard format", cvEuOther: "The European standard format, in Romanian", now: "Now", about: "About",
      skills: "Skills", projects: "Projects", xp: "Experience & education", xpShort: "Experience", contact: "Contact",
      contactTitle: "Let’s stay in touch.", profile: "Profile", open: "Open website", saved: "Contact saved ✓", copied: "Link copied ✓",
      close: "Close", theme: "Switch theme (light / dark)", lang: "Schimbă în română", swipe: "Swipe", tap: "Tap for details",
      prev: "Previous project", next: "Next project", tilt: "Enable 3D effect", tiltName: "3D effect", tiltOn: "on", tiltOff: "off", tiltDenied: "blocked by the phone", inCity: "in Bucharest", website: "Company website",
      bubHint: "Drag the bubbles or tap one ✦", introHint: "Tap to enter", project: "Project", details: "Details", phone: "My projects on a phone", openProj: "Open project", showProj: "Show project",
      quotes: "Recommendations", formTitle: "Or leave me a message", fName: "Your name", fEmail: "Your email", fMsg: "Message",
      fSend: "Send message", fSending: "Sending…", fOk: "Message sent ✓ I’ll get back to you soon.", fErr: "Couldn’t send it. Please email me directly.",
      fToServer: "Your message is stored on this site’s server and emailed to me.", fToMail: "Your message reaches me by email through the FormSubmit service.",
      cardSave: "Save contact", cardMore: "See the full CV", cardHi: "Nice to meet you 👋", cardTap: "Tap the card to flip it", cardFlip: "Flip the business card", qrShow: "Show QR code", qrHint: "Scan to open my page",
      caseStudy: "Case study", shareProject: "Share", screens: "Screenshots", demo: "animated demo", demoBtn: "Play or pause the demo", screen: "screenshot", nextProject: "Next project",
      cmdPh: "Search or jump to…", cmdOpen: "Quick search", cmdSec: "Sections", cmdProj: "Projects", cmdAct: "Actions", cmdNone: "Nothing found",
      copyEmail: "Copy e-mail", approach: "How I work", example: "Example: ", previewOnly: "Preview · not published yet", portfolio: "Download portfolio", emailCopied: "E-mail copied ✓", top: "Top", cmdTip: "for quick search" }
  };
  var lang = "ro";
  function L(k) { return (DICT[lang] && DICT[lang][k]) || DICT.ro[k] || k; }

  var CV_ICON = '<svg viewBox="0 0 24 24"><path d="M12 3v11m0 0-4-4m4 4 4-4M5 17v3h14v-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  function T(c) {
    var p = c.profile || {}, parts = String(p.name || "").split(" "), tel = C.tel(p), wa = C.wa(p);
    var t = {};
    t.profile = function (cls) {
      return '<section class="glass t profile ' + (cls || "") + '" data-in>' +
        (p.photo ? '<img class="pf-bg" src="' + e(C.asset(p.photo)) + '" alt="" aria-hidden="true" decoding="async">' : "") +
        (p.availability ? '<span class="status"><i></i>' + e(p.availability) + '</span>' : "") +
        '<h1 style="margin-top:18px">' + e(parts[0]) + ' <span>' + e(parts.slice(1).join(" ")) + '</span></h1>' +
        '<p class="role">' + e(p.title) + '</p>' + (p.headline ? '<p class="hl">' + e(p.headline) + '</p>' : "") + '<p class="tag">' + e(p.tagline) + '</p>' +
        '<div class="acts">' + (p.email ? '<a class="btn accent" href="mailto:' + e(p.email) + '">' + I.mail + L("write") + '</a>' : "") +
        (tel ? '<a class="btn" href="tel:' + e(tel) + '">' + I.phone + L("call") + '</a>' : "") +
        '<button class="btn" data-act="share">' + I.share + L("share") + '</button>' +
        '<button class="btn" data-act="vcf">' + I.contact + L("save") + '</button>' +
        // two versions → a small menu; without an Europass file the button downloads the CV directly
        (t.cvUrl && t.euUrl ? '<button class="btn" data-act="cv" aria-haspopup="menu" aria-expanded="false">' + CV_ICON + L("cv") + '<svg class="cv-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 10 5 5 5-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>'
          : t.cvUrl ? '<a class="btn" href="' + e(t.cvUrl) + '" download>' + CV_ICON + L("cv") + '</a>' : "") + '</div></section>';
    };
    t.photo = function (cls, inner) {
      // Phone showcase: one portrait screenshot per project, switched by showcase() below. Falls back to the photo.
      // data-i = the project's place in the visible list (the shots are re-sorted: featured first).
      var shots = C.list(c.projects).map(function (pr, k) { return { i: k, lead: pr.featured === true, name: pr.title, src: C.asset(C.list(pr.gallery)[0]) }; }).filter(function (s) { return s.src; });
      var lead = shots.filter(function (s) { return s.lead; })[0];
      if (lead) shots.sort(function (a, b) { return (b === lead) - (a === lead); });
      if (!inner && shots.length > 1) return '<section class="glass t photo showcase ' + (cls || "") + '" role="group" aria-label="' + L("phone") + '" data-in>' +
        '<button type="button" class="sc-ph" aria-label="' + e(L("openProj") + " " + shots[0].name) + '">' +
        shots.map(function (s, k) { return '<img src="' + e(s.src) + '" alt="" draggable="false" data-i="' + s.i + '" data-name="' + e(s.name) + '" decoding="async"' + (k ? ' loading="lazy"' : ' class="on" fetchpriority="high"') + '>'; }).join("") +
        '</button><div class="pillglass loc sc-cap"><span class="sc-go"><b>' + e(shots[0].name) + '</b>' + I.arrow + '</span><span class="sc-dots">' +
        shots.map(function (s, k) { return '<button type="button" aria-label="' + e(L("showProj") + " " + s.name) + '"' + (k ? "" : ' class="on" aria-current="true"') + "><i></i></button>"; }).join("") + '</span></div></section>';
      return '<section class="glass t photo ' + (cls || "") + '" data-in><img src="' + e(C.asset(p.photo)) + '" alt="' + e(p.name) + '" decoding="async" fetchpriority="high">' +
        (inner || (p.location ? '<span class="pillglass loc">' + I.pin + e(p.location) + '</span>' : "")) + '</section>';
    };
    t.now = function (cls) {
      var n = C.list(c.experience)[0]; if (!n) return "";
      return '<section class="glass t now ' + (cls || "") + '" data-in><p class="label"><b></b>' + L("now") + '</p><h3>' + e(n.role) + '</h3>' +
        '<div class="co"><span class="lg"><img src="' + e(C.logo(n)) + '" alt="" data-rm><em>' + e(C.initials(n.company)) + '</em></span>' +
        '<div><b>' + e(n.company) + '</b><small>' + e(n.period) + '</small></div></div></section>';
    };
    t.stat = function (i, cls) {
      var s = C.list(c.stats)[i]; if (!s) return "";
      return '<section class="glass t num ' + (cls || "") + '" data-in><strong data-count="' + e(s.value) + '">' + e(s.value) + '</strong><span>' + e(s.label) + '</span></section>';
    };
    t.statsRow = function (cls) {
      return '<section class="glass t statsrow ' + (cls || "") + '" data-in>' + C.list(c.stats).map(function (s) {
        return '<div class="num"><strong data-count="' + e(s.value) + '">' + e(s.value) + '</strong><span>' + e(s.label) + '</span></div>';
      }).join("") + '</section>';
    };
    t.social = function (i, cls) {
      var s = C.list(c.social)[i]; if (!s) return "";
      var ig = /instagram/i.test(s.url + s.label), handle = (String(s.url).match(/instagram\.com\/([^/?#]+)/i) || [])[1];
      return '<a class="glass t soc press ' + (ig ? "ig " : "li ") + (cls || "") + '" data-in href="' + e(C.safeUrl(s.url)) + '" target="_blank" rel="noopener"><span class="go">' + I.arrow + '</span>' +
        C.socialIcon(s) + '<div><b>' + e(s.label) + '</b><small>' + (handle ? "@" + e(handle) : L("profile")) + '</small></div></a>';
    };
    t.socials = function (cls) { return C.list(c.social).map(function (_, i) { return t.social(i, cls); }).join(""); };
    t.about = function (cls) {
      return c.about ? '<section class="glass t about ' + (cls || "") + '" id="despre" data-in><p class="label"><b></b>' + L("about") + '</p>' + C.paragraphs(c.about) + '</section>' : "";
    };
    t.project = function (i, cls) {
      var pr = C.list(c.projects)[i]; if (!pr) return "";
      var img = C.cover(pr);
      return '<section class="glass proj press ' + (cls || "") + '" data-in data-p="' + i + '"><span class="go">' + I.arrow + '</span>' +
        '<div class="img"><b>' + e(C.initials(pr.title)) + '</b>' + (img ? '<img src="' + e(img) + '" alt="' + e(pr.title) + '" loading="lazy" decoding="async" data-rm>' : "") + '</div>' +
        '<div class="body"><h3>' + e(pr.title) + '</h3><p>' + e(pr.description) + '</p><div class="chips">' +
        C.list(pr.tags).map(function (x) { return "<span>" + e(x) + "</span>"; }).join("") + '</div></div></section>';
    };
    t.projects = function (cls) { return C.list(c.projects).map(function (_, i) { return t.project(i, cls); }).join(""); };
    t.xp = function (cls) {
      var xs = C.list(c.experience).concat(C.list(c.education).map(function (d) { return { role: d.title, company: d.institution, period: d.period, domain: d.domain, logo: d.logo }; }));
      return '<section class="glass t xp ' + (cls || "") + '" id="experienta" data-in><p class="label"><b></b>' + L("xp") + '</p><ol>' + xs.map(function (x) {
        var d = C.lines(x.description);
        return '<li><span class="lg"><img src="' + e(C.logo(x)) + '" alt="" data-rm><em>' + e(C.initials(x.company)) + '</em></span><div>' +
          '<h4>' + e(x.role) + '</h4><div class="meta">' + e(x.company) + ' · ' + e(x.period) + '</div>' +
          (d.length ? '<ul>' + d.map(function (l) { return "<li>" + e(l) + "</li>"; }).join("") + '</ul>' : "") + '</div></li>';
      }).join("") + '</ol></section>';
    };
    t.skills = function (cls) {
      return '<section class="glass t skills ' + (cls || "") + '" data-in><p class="label"><b></b>' + L("skills") + '</p>' + C.list(c.skills).map(function (g) {
        return '<div class="grp"><h5>' + e(g.group) + '</h5><div class="chips">' + C.list(g.items).map(function (s) { return "<span>" + e(s) + "</span>"; }).join("") + '</div></div>';
      }).join("") + '</section>';
    };
    t.contact = function (cls, extra) {
      return '<section class="glass t contact ' + (cls || "") + '" id="contact" data-in><p class="label">' + L("contact") + '</p><h2>' + L("contactTitle") + '</h2>' +
        (extra ? '<div class="cwrap">' : "") + '<div class="rows">' +
        (p.email ? '<a href="mailto:' + e(p.email) + '">' + I.mail + e(p.email) + '<span>' + I.right + '</span></a>' : "") +
        (tel ? '<a href="tel:' + e(tel) + '">' + I.phone + e(p.phone) + '<span>' + I.right + '</span></a>' : "") +
        (wa ? '<a href="https://wa.me/' + e(wa) + '" target="_blank" rel="noopener">' + I.whatsapp + 'WhatsApp<span>' + I.right + '</span></a>' : "") +
        '</div>' + (extra ? extra + '</div>' : "") + '</section>';
    };
    t.bar = function () {
      return '<header class="glass live bar"><a class="me" href="#"><img src="' + e(C.asset(p.photo)) + '" alt="">' + e(p.name) + '</a>' +
        '<div class="right"><nav><a href="#proiecte">' + L("projects") + '</a><a href="#experienta">' + L("xpShort") + '</a><a class="cta" href="#contact">' + L("contact") + '</a></nav>' +
        '<button class="theme-btn lang-btn" data-act="lang" aria-label="' + L("lang") + '"><span>' + (lang === "ro" ? "EN" : "RO") + '</span></button>' +
        '<button class="theme-btn" data-act="theme" aria-label="' + L("theme") + '">' +
        '<svg class="moon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>' +
        '<svg class="sun" viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M12 1.5v3M12 19.5v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M1.5 12h3M19.5 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>' +
        '</button></div></header>';
    };
    t.foot = function (name) {
      return '<footer class="foot"><span>© ' + new Date().getFullYear() + ' ' + e(p.name) + '</span><span>' + e(name) + '</span>' +
        '<button class="foot-qr" type="button" data-act="qr">' + L("qrShow") + '</button></footer>';
    };
    return t;
  }

  function countUp(root) {
    var els = root.querySelectorAll("[data-count]");
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (x) {
        if (!x.isIntersecting) return; io.unobserve(x.target);
        var el = x.target, raw = el.getAttribute("data-count"), m = raw.match(/^(\D*)(\d+)(.*)$/); if (!m) return;
        var to = +m[2], t0 = null;
        (function step(ts) { if (t0 === null) t0 = ts; var k = Math.min(1, (ts - t0) / 1800), v = 1 - Math.pow(1 - k, 3);
          el.textContent = m[1] + Math.round(to * v) + m[3]; if (k < 1) requestAnimationFrame(step); })(performance.now());
      });
    }, { threshold: .6 });
    els.forEach(function (el) { el.textContent = el.getAttribute("data-count").replace(/\d+/, "0"); io.observe(el); });
  }

  // light follows a fine pointer over the hovered tile only (no work at all on touch screens)
  function specular() {
    if (!matchMedia("(hover: hover) and (pointer: fine)").matches) return;
    var el = null, rect = null, x = 0, y = 0, queued = false;
    function paint() { queued = false; if (el) { el.style.setProperty("--mx", (x - rect.left) + "px"); el.style.setProperty("--my", (y - rect.top) + "px"); } }
    addEventListener("pointermove", function (ev) {
      var g = ev.target.closest && ev.target.closest(".glass");
      if (g !== el) { el = g; rect = g ? g.getBoundingClientRect() : null; }
      if (!el) return;
      x = ev.clientX; y = ev.clientY;
      if (!queued) { queued = true; requestAnimationFrame(paint); }
    }, { passive: true });
    addEventListener("scroll", function () { el = null; }, { passive: true });
  }

  // Phone showcase in the hero: cross-fades the app screenshots (opacity only), pauses off-screen and in hidden tabs.
  // Tap = open that project, swipe / arrow keys / dots = change the screen; after that it waits 8 s before moving by itself again.
  var scTimer = 0, scSeen = null;
  function showcase(root) {
    clearTimeout(scTimer); if (scSeen) { scSeen.disconnect(); scSeen = null; }
    var box = root.querySelector(".showcase"); if (!box) return;
    var ph = box.querySelector(".sc-ph"), cap = box.querySelector(".sc-cap b"), dots = box.querySelector(".sc-dots"), i = 0, seen = true;
    var still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    function imgs() { return [].slice.call(ph.querySelectorAll("img")); }
    function show(n) {
      var l = imgs(); if (!l.length) return; i = (n + l.length) % l.length;
      l.forEach(function (x, k) { x.classList.toggle("on", k === i); });
      [].forEach.call(dots.children, function (d, k) { d.classList.toggle("on", k === i); if (k === i) d.setAttribute("aria-current", "true"); else d.removeAttribute("aria-current"); });
      cap.textContent = l[i].getAttribute("data-name");
      ph.setAttribute("aria-label", L("openProj") + " " + cap.textContent);
    }
    function plan(ms) {
      clearTimeout(scTimer); if (still) return;
      scTimer = setTimeout(function () {
        // also waits while its project is open and while someone is on it with the keyboard
        if (seen && !document.hidden && box.style.visibility !== "hidden" && !box.querySelector(":focus-visible") && imgs().length > 1) show(i + 1);
        plan(3000);
      }, ms);
    }
    function pick(n) { show(n); plan(8000); }
    function open(im) {
      if (!im) return; plan(8000);
      var k = +im.getAttribute("data-i");
      if (!window.GLASS.onShot) return sheetOpen(k);
      // „next project” inside the open page changes the phone too, so closing lands on the right screen
      window.GLASS.onShot(box, k, function (j) { imgs().forEach(function (x, m) { if (+x.getAttribute("data-i") === j) show(m); }); return box; });
    }
    // a landscape image (artwork, not a phone screen) does not belong in the phone: drop it together with its dot
    imgs().forEach(function (im) {
      function check() {
        if (!im.naturalWidth || im.naturalWidth < im.naturalHeight) return;
        var k = imgs().indexOf(im); if (k < 0) return;
        im.remove(); dots.children[k].remove(); dots.hidden = dots.children.length < 2; show(k < i ? i - 1 : i);
      }
      if (im.complete) check(); else im.addEventListener("load", check);
    });

    // horizontal drag = swipe; a vertical one stays with the page (touch-action: pan-y cancels the pointer for us)
    var x0 = null, y0 = 0, swiped = false, held = null;
    box.addEventListener("pointerdown", function (ev) {
      if (!ev.isPrimary || ev.button) return;
      swiped = false; x0 = ev.clientX; y0 = ev.clientY;
      held = imgs()[i]; // the screen that was touched, even if it changes by itself before the finger lifts
    });
    box.addEventListener("pointermove", function (ev) {
      if (x0 === null || swiped || !ev.isPrimary) return;
      var dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) { x0 = null; swiped = true; return; }
      if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.2) { x0 = null; swiped = true; pick(i + (dx < 0 ? 1 : -1)); }
    });
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { box.addEventListener(t, function () { x0 = null; }); });
    box.addEventListener("click", function (ev) {
      var key = !ev.detail; // Enter / Space / screen reader
      if (swiped && !key) return;
      var d = ev.target.closest(".sc-dots button");
      if (d) return pick([].indexOf.call(dots.children, d));
      if (ev.target.closest(".sc-ph, .sc-go")) open(key ? imgs()[i] : held || imgs()[i]);
    });
    box.addEventListener("keydown", function (ev) {
      var s = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0; if (!s || ev.altKey || ev.ctrlKey || ev.metaKey) return;
      ev.preventDefault(); pick(i + s);
      if (document.activeElement && document.activeElement.parentNode === dots) dots.children[i].focus();
    });
    if ("IntersectionObserver" in window) { scSeen = new IntersectionObserver(function (en) { seen = en[en.length - 1].isIntersecting; }); scSeen.observe(box); }
    plan(3000);
  }

  function reveal(root) {
    var els = root.querySelectorAll("[data-in]");
    if (!("IntersectionObserver" in window) || matchMedia("(prefers-reduced-motion: reduce)").matches) { els.forEach(function (x) { x.classList.add("in"); }); return; }
    var io = new IntersectionObserver(function (en) { en.forEach(function (x) { if (x.isIntersecting) { x.target.classList.add("in"); io.unobserve(x.target); } }); }, { rootMargin: "0px 0px -5% 0px", threshold: .05 });
    els.forEach(function (x, i) { x.style.setProperty("--i", i % 5); io.observe(x); });
  }

  function sheetFor(getC) {
    var bg = document.createElement("div"); bg.className = "sheet-bg";
    var sh = document.createElement("section"); sh.className = "sheet"; sh.setAttribute("role", "dialog"); sh.setAttribute("aria-modal", "true");
    sh.innerHTML = '<div class="grab"></div><button class="x" aria-label="' + L("close") + '">' + I.close + '</button><div class="sb"></div>';
    document.body.appendChild(bg); document.body.appendChild(sh);
    var body = sh.querySelector(".sb");
    function close() { sh.classList.remove("on"); bg.classList.remove("on"); }
    bg.onclick = close; sh.querySelector(".x").onclick = close;
    addEventListener("keydown", function (ev) { if (ev.key === "Escape") close(); });
    var y0 = null;
    sh.addEventListener("touchstart", function (ev) { y0 = sh.scrollTop <= 0 ? ev.touches[0].clientY : null; }, { passive: true });
    sh.addEventListener("touchend", function (ev) { if (y0 !== null && ev.changedTouches[0].clientY - y0 > 90) close(); y0 = null; });
    return function (i) {
      var pr = getC().projects[i];
      var imgs = [C.asset(pr.image)].concat(C.list(pr.gallery).map(C.asset)).filter(Boolean);
      if (!imgs.length && C.shot(pr.link)) imgs.push(C.shot(pr.link));
      body.innerHTML = (imgs.length ? '<div class="gal">' + imgs.map(function (s) { return '<img src="' + e(s) + '" alt="" data-rm>'; }).join("") + '</div>' : "") +
        '<h3>' + e(pr.title) + '</h3><div class="chips">' + C.list(pr.tags).map(function (x) { return "<span>" + e(x) + "</span>"; }).join("") + '</div>' +
        C.paragraphs(pr.details || pr.description) +
        (pr.link ? '<a class="btn accent" href="' + e(C.safeUrl(pr.link)) + '" target="_blank" rel="noopener">' + L("open") + ' ' + I.arrow + '</a>' : "");
      sh.scrollTop = 0; sh.classList.add("on"); bg.classList.add("on");
    };
  }

  // Wires everything once a variant has written its markup into `root`.
  var wired = { specular: false }, sheetOpen = null, current = null;
  /* ---------- the CV button's menu: my CV first (recommended), Europass second ---------- */
  var cvm = null;
  function closeCv(back) {
    if (!cvm) return;
    var m = cvm; cvm = null;
    m.off.abort(); m.el.remove(); m.btn.setAttribute("aria-expanded", "false");
    if (back) m.btn.focus({ preventScroll: true });
  }
  function cvMenu(btn) {
    if (cvm) return closeCv(true);
    var o = cvFiles, el = document.createElement("div"), off = new AbortController(), sig = { signal: off.signal };
    el.className = "cv-menu"; el.setAttribute("role", "menu"); el.setAttribute("aria-label", L("cv"));
    el.innerHTML = '<a role="menuitem" tabindex="-1" class="cv-main" href="' + e(o.cv) + '" download><span><b>' + L("cvMine") + '</b><small>PDF</small></span><em>' + L("cvBest") + "</em></a>" +
      '<a role="menuitem" tabindex="-1" class="cv-eu" data-eu href="' + e(o.eu) + '" download="Daniel-Husanu-Europass-' + (o.other ? (lang === "ro" ? "EN" : "RO") : lang.toUpperCase()) + '.pdf"><span><b>' + L("cvEu") + "</b><small>" + L(o.other ? "cvEuOther" : "cvEuSub") + " · PDF</small></span></a>";
    document.body.appendChild(el);
    var r = btn.getBoundingClientRect(), w = el.offsetWidth, hh = el.offsetHeight, up = r.bottom + 8 + hh > innerHeight - 8 && r.top - 8 - hh > 8;
    el.style.left = Math.max(8, Math.min(r.left, document.documentElement.clientWidth - w - 8)) + "px";
    el.style.top = (up ? r.top - 8 - hh : r.bottom + 8) + "px";
    cvm = { el: el, btn: btn, off: off };
    btn.setAttribute("aria-expanded", "true");
    var items = [].slice.call(el.querySelectorAll("a"));
    items[0].focus({ preventScroll: true });
    requestAnimationFrame(function () { el.classList.add("on"); });
    el.addEventListener("keydown", function (ev) {
      var i = items.indexOf(document.activeElement), k = ev.key;
      if (k === "ArrowDown") i = (i + 1) % items.length; else if (k === "ArrowUp") i = (i - 1 + items.length) % items.length;
      else if (k === "Home") i = 0; else if (k === "End") i = items.length - 1;
      else if (k === " ") { ev.preventDefault(); document.activeElement.click(); return; }
      else if (k === "Escape") { ev.preventDefault(); ev.stopPropagation(); closeCv(true); return; }
      else { if (k === "Tab") closeCv(true); return; }   // Tab goes on from the button, as in any menu
      ev.preventDefault(); items[i].focus();
    }, sig);
    el.addEventListener("click", function () { setTimeout(function () { closeCv(true); }, 0); }, sig);   // after the download has started
    document.addEventListener("pointerdown", function (ev) { if (!el.contains(ev.target) && !btn.contains(ev.target)) closeCv(false); }, sig);
    addEventListener("scroll", function () { closeCv(el.contains(document.activeElement)); }, { passive: true, signal: off.signal });
    addEventListener("resize", function () { closeCv(el.contains(document.activeElement)); }, sig);
  }
  var cvFiles = {};

  function wire(root, c) {
    current = c; closeCv(false);
    var p = c.profile || {};
    if (!sheetOpen) sheetOpen = sheetFor(function () { return current; });
    var open = sheetOpen;
    if (root._wired) { reveal(root); countUp(root); showcase(root); return open; }
    root._wired = true;
    root.addEventListener("click", function (ev) {
      p = current.profile || {};
      var a = ev.target.closest("[data-act]");
      if (a) {
        var act = a.getAttribute("data-act");
        if (act === "cv") cvMenu(a);
        else if (act === "share") C.share(p);
        else if (act === "theme") toggleTheme();
        else if (act === "qr") { if (window.MORE) window.MORE.showQR(); }
        else if (act === "lang") { if (window.GLASS.onLang) window.GLASS.onLang(lang === "ro" ? "en" : "ro"); }
        else { C.vcard(p); C.toast(L("saved")); if (window.GLASS.onSave) window.GLASS.onSave(a); }
        return;
      }
      var pj = ev.target.closest("[data-p]"); if (pj) open(+pj.getAttribute("data-p"));
    });
    reveal(root); countUp(root); showcase(root);
    if (!wired.specular) { wired.specular = true; specular(); }
    return open;
  }

  // Follows the phone's light/dark setting; a choice made with the button wins and is remembered.
  function applyTheme(t) {
    document.documentElement.setAttribute("data-theme", t);
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", t === "dark" ? "#13100e" : "#efe9e1");
  }
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    try { localStorage.setItem("theme", next); } catch (err) {}
    if (document.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) document.startViewTransition(function () { applyTheme(next); });
    else applyTheme(next);
  }
  applyTheme(document.documentElement.getAttribute("data-theme") || "light");
  var sys = matchMedia("(prefers-color-scheme: dark)");
  function followSystem(ev) {
    var saved = null; try { saved = localStorage.getItem("theme"); } catch (err) {}
    if (saved !== "light" && saved !== "dark") applyTheme(ev.matches ? "dark" : "light");
  }
  if (sys.addEventListener) sys.addEventListener("change", followSystem); else if (sys.addListener) sys.addListener(followSystem);

  window.GLASS = { setCv: function (o) { cvFiles = o; }, tiles: T, wire: wire, L: L, applyTheme: applyTheme, current: function () { return current; },
    setLang: function (l) { lang = l === "en" ? "en" : "ro"; document.documentElement.lang = lang; }, lang: function () { return lang; } };
  document.body.insertAdjacentHTML("afterbegin", '<div class="blobs" aria-hidden="true"><i></i><i></i><i></i><i></i></div>');
})();
