/* Experience timeline, hero name reveal and quick search (Ctrl+K / ⌘K). Needs shared.js (CV) and glass.js (GLASS).
   Called by app.js after every render. Only transform/opacity are animated. */
(function () {
  "use strict";
  var C = window.CV, G = window.GLASS, e = C.esc, L = G.L;
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  // husanudaniel.ro/?preview shows the parts that are still marked „hidden” (to look at them before publishing)
  var PREVIEW = /[?&]preview\b/.test(location.search);

  /* ---------- 1. Experience timeline: a line fills in as you scroll and lights up each step ---------- */
  function timeline(root, c, sig) {
    var ol = root.querySelector(".xp > ol"); if (!ol) return;
    var items = C.list(c.experience).concat(C.list(c.education));
    ol.classList.add("tl");
    var lis = [].slice.call(ol.children);
    lis.forEach(function (li, i) {
      var x = items[i] || {}, when = String(x.period || "").replace(/\s*[–-]\s*/, " – ");
      li.insertAdjacentHTML("afterbegin", '<span class="tl-when">' + e(when) + "</span>");
    });
    var fill = document.createElement("i"); fill.className = "tl-fill"; fill.setAttribute("aria-hidden", "true"); ol.appendChild(fill);
    if (reduce) { lis.forEach(function (li) { li.classList.add("lit"); }); return; }
    var on = false, q = false;
    function paint() {
      q = false;
      var r = ol.getBoundingClientRect(), mark = innerHeight * .62;
      var p = Math.max(0, Math.min(1, (mark - r.top - 26) / Math.max(1, r.height - 56)));
      // measure everything first, then change things (no forced re-layout in between)
      var tops = lis.map(function (li) { return li.getBoundingClientRect().top; });
      var t = "scaleY(" + p.toFixed(3) + ")"; if (fill._t !== t) { fill._t = t; fill.style.transform = t; }
      lis.forEach(function (li, i) { var on = tops[i] + 18 < mark; if (li._lit !== on) { li._lit = on; li.classList.toggle("lit", on); } });
    }
    function onScroll() { if (on && !q) { q = true; requestAnimationFrame(paint); } }
    var io = new IntersectionObserver(function (en) { on = en[0].isIntersecting; if (on) onScroll(); }, { rootMargin: "20% 0px" });
    io.observe(ol);
    addEventListener("scroll", onScroll, { passive: true, signal: sig });
    addEventListener("resize", onScroll, { passive: true, signal: sig });
    sig.addEventListener("abort", function () { io.disconnect(); });
    paint();
  }

  /* ---------- 2. Hero: the name rises letter by letter (first load only, not on a language switch) ---------- */
  function heroName(root) {
    var h = root.querySelector(".profile h1"); if (!h || reduce) return;
    var k = 0;
    function wrap(text) {
      return '<b class="line">' + text.split("").map(function (ch) { return '<b class="ch" style="--c:' + (k++) + '">' + e(ch) + "</b>"; }).join("") + "</b>";
    }
    var first = h.firstChild && h.firstChild.nodeType === 3 ? h.firstChild.textContent.replace(/\s+$/, "") : "", span = h.querySelector("span");
    if (!first) return;
    h.setAttribute("aria-label", h.textContent);
    var last = span ? span.textContent : "";
    h.innerHTML = wrap(first) + " " + (last ? "<span>" + wrap(last) + "</span>" : "");
    [].forEach.call(h.querySelectorAll(".line"), function (l) { l.setAttribute("aria-hidden", "true"); });
  }

  /* ---------- 3. Quick search: Ctrl+K / ⌘K or „/” ---------- */
  var cmd = null, opts = null, ctx = null;
  function norm(s) { return String(s || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase(); }
  function build() {
    if (cmd) return;
    var bg = document.createElement("div"); bg.className = "cmd-bg"; bg.hidden = true;
    var box = document.createElement("div"); box.className = "cmd"; box.hidden = true; box.setAttribute("role", "dialog"); box.setAttribute("aria-modal", "true");
    box.innerHTML = '<input type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="cmdList"><ul id="cmdList" role="listbox"></ul>' +
      '<div class="foot-k"><span><kbd>↑</kbd> <kbd>↓</kbd></span><span><kbd>Enter</kbd></span><span><kbd>Esc</kbd></span></div>';
    document.body.appendChild(bg); document.body.appendChild(box);
    cmd = { bg: bg, box: box, input: box.querySelector("input"), list: box.querySelector("ul"), sel: 0, shown: [] };
    bg.onclick = close;
    cmd.input.addEventListener("input", function () { cmd.sel = 0; paint(); });
    cmd.input.addEventListener("keydown", function (ev) {
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") { ev.preventDefault(); var n = cmd.shown.length; if (n) { cmd.sel = (cmd.sel + (ev.key === "ArrowDown" ? 1 : -1) + n) % n; mark(); } }
      else if (ev.key === "Enter") { ev.preventDefault(); run(cmd.shown[cmd.sel]); }
      else if (ev.key === "Escape") { ev.preventDefault(); close(); }
    });
    cmd.list.addEventListener("click", function (ev) { var li = ev.target.closest("li.o"); if (li) run(cmd.shown[+li.getAttribute("data-i")]); });
    cmd.list.addEventListener("pointermove", function (ev) { var li = ev.target.closest("li.o"); if (li && +li.getAttribute("data-i") !== cmd.sel) { cmd.sel = +li.getAttribute("data-i"); mark(); } });
  }
  function actions() {
    var c = ctx.c, p = c.profile || {}, list = [];
    function sec(id, label, ic) { if (document.getElementById(id)) list.push({ g: L("cmdSec"), t: label, ic: ic, run: function () { document.getElementById(id).scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" }); } }); }
    list.push({ g: L("cmdSec"), t: L("top"), ic: "↑", run: function () { scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" }); } });
    sec("despre", L("about"), "👋"); sec("proiecte", L("projects"), "✦"); sec("abordare", L("approach"), "◆"); sec("experienta", L("xpShort"), "◷"); sec("contact", L("contact"), "✉");
    C.list(c.projects).forEach(function (pr, i) { list.push({ g: L("cmdProj"), t: pr.title, sub: C.list(pr.tags)[0] || "", ic: "→", k: pr.description, run: function () { ctx.openProject(i); } }); });
    if (p.email) list.push({ g: L("cmdAct"), t: L("copyEmail"), sub: p.email, ic: "⧉", run: function () {
      if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(p.email).then(function () { C.toast(L("emailCopied")); }); else location.href = "mailto:" + p.email; } });
    if (p.email) list.push({ g: L("cmdAct"), t: L("write"), ic: "✉", run: function () { location.href = "mailto:" + p.email; } });
    if (ctx.cvUrl) list.push({ g: L("cmdAct"), t: L("cv"), sub: "PDF", ic: "⤓", run: function () { var a = document.createElement("a"); a.href = ctx.cvUrl; a.download = ""; document.body.appendChild(a); a.click(); a.remove(); } });
    if (ctx.euUrl) list.push({ g: L("cmdAct"), t: L("cvEu"), sub: "PDF", ic: "⤓", run: function () { var a = document.createElement("a"); a.href = ctx.euUrl; a.download = ""; a.setAttribute("data-eu", ""); document.body.appendChild(a); a.click(); a.remove(); } });
    if (ctx.pfUrl) list.push({ g: L("cmdAct"), t: L("portfolio"), sub: "PDF", ic: "▤", run: function () { var a = document.createElement("a"); a.href = ctx.pfUrl; a.download = ""; document.body.appendChild(a); a.click(); a.remove(); } });
    list.push({ g: L("cmdAct"), t: L("save"), ic: "☺", run: function () { click("vcf"); } });
    list.push({ g: L("cmdAct"), t: L("qrShow"), ic: "▦", run: function () { click("qr"); } });
    list.push({ g: L("cmdAct"), t: L("theme").replace(/\s*\(.*\)/, ""), sub: "☀︎ / ☾", ic: "◐", run: function () { click("theme"); } });
    list.push({ g: L("cmdAct"), t: L("lang"), sub: ctx.lang === "ro" ? "EN" : "RO", ic: "⇄", run: function () { click("lang"); } });
    return list;
  }
  function click(act) { var b = document.querySelector('#root [data-act="' + act + '"]'); if (b) b.click(); }
  function paint() {
    var q = norm(cmd.input.value).trim(), words = q.split(/\s+/).filter(Boolean);
    cmd.shown = opts.filter(function (o) { var hay = norm(o.t + " " + (o.sub || "") + " " + (o.k || "") + " " + o.g); return words.every(function (w) { return hay.indexOf(w) > -1; }); });
    var html = "", g = null;
    cmd.shown.forEach(function (o, i) {
      if (o.g !== g) { g = o.g; html += '<li class="h" role="presentation">' + e(g) + "</li>"; }
      html += '<li class="o" role="option" id="cmdO' + i + '" data-i="' + i + '"><span class="ic" aria-hidden="true">' + e(o.ic) + "</span>" + e(o.t) + (o.sub ? "<small>" + e(o.sub) + "</small>" : "") + "</li>";
    });
    cmd.list.innerHTML = html || '<li class="none">' + e(L("cmdNone")) + "</li>";
    mark();
  }
  function mark() {
    [].forEach.call(cmd.list.querySelectorAll("li.o"), function (li) {
      var on = +li.getAttribute("data-i") === cmd.sel; li.classList.toggle("sel", on); li.setAttribute("aria-selected", on);
      if (on) { cmd.input.setAttribute("aria-activedescendant", li.id); var r = li.getBoundingClientRect(), lr = cmd.list.getBoundingClientRect(); if (r.bottom > lr.bottom || r.top < lr.top) li.scrollIntoView({ block: "nearest" }); }
    });
  }
  var lastFocus = null;
  function open() {
    if (!ctx) return; build();
    if (!cmd.box.hidden) return;
    lastFocus = document.activeElement;
    opts = actions(); cmd.input.value = ""; cmd.input.placeholder = L("cmdPh"); cmd.input.setAttribute("aria-label", L("cmdOpen")); cmd.sel = 0; paint();
    cmd.bg.hidden = cmd.box.hidden = false;
    requestAnimationFrame(function () { cmd.bg.classList.add("on"); cmd.box.classList.add("on"); });
    cmd.input.focus();
  }
  function close() {
    if (!cmd || cmd.box.hidden) return;
    cmd.bg.classList.remove("on"); cmd.box.classList.remove("on");
    setTimeout(function () { cmd.bg.hidden = cmd.box.hidden = true; }, reduce ? 0 : 260);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function run(o) { if (!o) return; close(); setTimeout(o.run, 60); }
  var keysOn = false;
  function keys() {
    if (keysOn) return; keysOn = true;
    addEventListener("keydown", function (ev) {
      var typing = /^(INPUT|TEXTAREA|SELECT)$/.test((ev.target && ev.target.tagName) || "") || (ev.target && ev.target.isContentEditable);
      if ((ev.key === "k" || ev.key === "K") && (ev.metaKey || ev.ctrlKey)) { ev.preventDefault(); if (cmd && !cmd.box.hidden) close(); else open(); }
      else if (ev.key === "/" && !typing && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); open(); }
    });
  }
  function cmdButton(root) {
    var right = root.querySelector(".bar .right"); if (!right) return;
    var mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    right.insertAdjacentHTML("afterbegin", '<button class="cmd-btn" type="button" aria-label="' + e(L("cmdOpen")) + '" title="' + e(L("cmdOpen")) + '"><kbd>' + (mac ? "⌘" : "Ctrl") + "</kbd><kbd>K</kbd></button>");
    right.querySelector(".cmd-btn").onclick = open;
  }

  /* ---------- 4. „Cum abordez o problemă”: four steps that light up one after another ---------- */
  function approach(c) {
    var a = c.approach || {}, steps = C.list(a.steps).filter(function (x) { return x && x.title; });
    if (!steps.length || (a.hidden === true && !PREVIEW)) return "";
    return '<section class="glass t ap" id="abordare" data-in><p class="label"><b></b>' + e(L("approach")) + "</p>" +
      (a.hidden === true ? '<span class="pv-badge">' + e(L("previewOnly")) + "</span>" : "") +
      "<h2>" + e(a.title) + "</h2>" + (a.intro ? '<p class="ap-intro">' + e(a.intro) + "</p>" : "") +
      '<ol class="ap-steps"><i class="ap-line" aria-hidden="true"><i></i></i>' + steps.map(function (x, k) {
        return '<li style="--k:' + k + '"><span class="ap-n">' + String(k + 1).padStart(2, "0") + "</span><h3>" + e(x.title) + "</h3><p>" + e(x.text) + "</p>" +
          (x.example ? '<p class="ap-ex"><b>' + e(L("example")) + "</b>" + e(x.example) + "</p>" : "") + "</li>";
      }).join("") + "</ol></section>";
  }
  function approachMount(root, sig) {
    var s = root.querySelector(".ap"); if (!s) return;
    if (reduce || !("IntersectionObserver" in window)) { s.classList.add("ap-on"); return; }
    var io = new IntersectionObserver(function (en) { if (en[0].isIntersecting) { s.classList.add("ap-on"); io.disconnect(); } }, { threshold: .25 });
    io.observe(s); sig.addEventListener("abort", function () { io.disconnect(); });
  }

  /* ---------- 5. Easter egg: the „secret room” (type „daniel”, or tap the photo 5 times) ---------- */
  var eggOn = false;
  function eggStats() {
    var nav = (performance.getEntriesByType && performance.getEntriesByType("navigation")[0]) || {}, kb = nav.transferSize || 0;
    (performance.getEntriesByType ? performance.getEntriesByType("resource") : []).forEach(function (r) { kb += r.transferSize || 0; });
    return { kb: Math.max(1, Math.round(kb / 1024)), ms: Math.round(nav.domContentLoadedEventEnd || performance.now()) };
  }
  function egg() {
    if (eggOn || !ctx) return; eggOn = true;
    var c = ctx.c, st = eggStats(), en = ctx.lang === "en", n = C.list(c.projects).length, p = c.profile || {};
    var lines = en ? [
      "✓ 0 frameworks: hand-written HTML, CSS and JavaScript",
      st.kb ? "✓ " + st.kb + " KB downloaded · ready in " + st.ms + " ms" : "✓ ready in " + st.ms + " ms",
      "✓ self-hosted fonts, no ad cookies",
      "✓ animations at 60 fps (only transform and opacity)",
      "✓ " + n + " projects, 2 languages, 2 themes",
      "🎉 You found the secret room. Few people get here."
    ] : [
      "✓ 0 framework-uri: HTML, CSS și JavaScript scrise de mână",
      st.kb ? "✓ " + st.kb + " KB descărcați · gata în " + st.ms + " ms" : "✓ gata în " + st.ms + " ms",
      "✓ fonturi găzduite local, fără cookie-uri de reclamă",
      "✓ animații la 60 de cadre pe secundă (doar transform și opacity)",
      "✓ " + n + " proiecte, 2 limbi, 2 teme",
      "🎉 Ai găsit camera secretă. Puțini ajung aici."
    ];
    var el = document.createElement("div");
    el.className = "egg"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true");
    el.innerHTML = '<div class="egg-term"><div class="egg-bar"><i></i><i></i><i></i><span>~/husanudaniel.ro</span></div>' +
      '<pre><span class="egg-cmd">$ ' + (en ? "behind-the-scenes" : "culise") + "</span>\n" + lines.map(function (l, k) { return '<span class="egg-l" style="--k:' + k + '">' + e(l) + "</span>"; }).join("\n") + '<span class="egg-caret">▍</span></pre>' +
      '<div class="egg-acts">' + (p.email ? '<a class="btn accent" href="mailto:' + e(p.email) + "?subject=" + encodeURIComponent(en ? "I found the secret room 🕵️" : "Am găsit camera secretă 🕵️") + '">' + (en ? "Tell me you found it" : "Spune-mi că ai găsit-o") + "</a>" : "") +
      '<button class="btn" type="button" data-x>' + e(L("close")) + "</button></div></div>";
    document.body.appendChild(el);
    requestAnimationFrame(function () { requestAnimationFrame(function () { el.classList.add("in"); }); });
    if (window.WOW && WOW.confetti) WOW.confetti({ getBoundingClientRect: function () { return { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 }; } });
    if (window.MORE && MORE.track) MORE.track("easter-egg");
    function close() { el.classList.remove("in"); removeEventListener("keydown", key); setTimeout(function () { el.remove(); eggOn = false; }, 350); }
    function key(ev) { if (ev.key === "Escape") close(); }
    el.addEventListener("click", function (ev) { if (ev.target === el || ev.target.closest("[data-x]")) close(); });
    addEventListener("keydown", key);
  }
  var eggKeys = "", eggTaps = [];
  function eggWire(root) {
    if (!PREVIEW) return; // still being tried out: only on husanudaniel.ro/?preview
    var me = root.querySelector(".bar .me"); // the small portrait in the top bar (the phone opens projects)
    if (me) me.addEventListener("click", function () {
      var now = Date.now(); eggTaps = eggTaps.filter(function (t) { return now - t < 2500; }); eggTaps.push(now);
      if (eggTaps.length >= 5) { eggTaps = []; egg(); }
    });
    if (eggWire.done) return; eggWire.done = true;
    addEventListener("keydown", function (ev) {
      if (/^(INPUT|TEXTAREA)$/.test((ev.target && ev.target.tagName) || "") || ev.key.length !== 1) return;
      eggKeys = (eggKeys + ev.key.toLowerCase()).slice(-6);
      if (eggKeys === "daniel") { eggKeys = ""; egg(); }
    });
    setTimeout(function () { C.toast(ctx && ctx.lang === "en" ? "Preview: tap my photo in the top bar 5× or type „daniel”" : "Previzualizare: atinge de 5 ori poza mică de sus sau scrie „daniel”"); }, 2500);
  }

  window.PLUS = {
    approach: approach, preview: PREVIEW,
    mount: function (root, c, sig, o) {
      ctx = { c: c, lang: o.lang, cvUrl: o.cvUrl, euUrl: o.euUrl, pfUrl: o.pfUrl, openProject: o.openProject };
      timeline(root, c, sig); approachMount(root, sig);
      if (o.first) heroName(root);
      cmdButton(root); keys(); eggWire(root);
    },
    open: open
  };
})();
