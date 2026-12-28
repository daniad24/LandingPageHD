/* Visitor-facing extras: NFC business-card mode, recommendations, contact form and privacy-friendly stats (GoatCounter).
   Needs shared.js (CV) and glass.js (GLASS). */
(function () {
  "use strict";
  var C = window.CV, G = window.GLASS, I = C.I, e = C.esc, L = function (k) { return G.L(k); };

  /* ---------- where the visitor came from: ?ref=inel | linkedin | instagram | qr ---------- */
  var SOURCES = { inel: "Inel NFC", nfc: "Inel NFC", linkedin: "LinkedIn", li: "LinkedIn", instagram: "Instagram", ig: "Instagram", qr: "Cod QR", cv: "CV (PDF)" };
  var params = new URLSearchParams(location.search);
  var ref = (params.get("ref") || params.get("utm_source") || "").toLowerCase();
  var source = SOURCES[ref] || (ref ? ref : "");
  var sourceKey = ref ? (ref === "nfc" ? "inel" : ref === "li" ? "linkedin" : ref === "ig" ? "instagram" : ref.replace(/[^a-z0-9-]/g, "").slice(0, 24) || "alt") : "";
  var cardMode = params.has("card") || ref === "inel" || ref === "nfc";
  // keep the address bar clean (the language choice is the only parameter worth keeping)
  if (ref || params.has("card")) {
    var keep = params.get("lang");
    history.replaceState(history.state, "", location.pathname + "?" + [keep ? "lang=" + keep : "", params.has("gcdebug") ? "gcdebug=1" : ""].filter(Boolean).join("&") + location.hash);
  }

  /* ---------- stats ---------- */
  var gcQueue = [], gcReady = false;
  // ?gcdebug=1 shows on screen what the counter is doing (for testing on a phone, no console needed)
  var dbgBox = null;
  function dbg(msg) {
    if (!params.has("gcdebug")) return;
    if (!dbgBox) {
      dbgBox = document.createElement("pre");
      dbgBox.style.cssText = "position:fixed;left:8px;right:8px;bottom:8px;z-index:300;max-height:46vh;overflow:auto;margin:0;padding:10px 12px;border-radius:14px;background:rgba(0,0,0,.88);color:#9f9;font:11px/1.45 ui-monospace,monospace;white-space:pre-wrap;word-break:break-all";
      document.body.appendChild(dbgBox);
    }
    dbgBox.textContent += msg + "\n";
  }
  function skip() { try { return localStorage.getItem("skipgc") === "t"; } catch (err) { return false; } }
  function stats(code) {
    code = String(code || "").trim().toLowerCase();
    dbg("code: " + (code || "(none)") + " · host: " + location.hostname);
    if (!/^[a-z0-9-]{2,50}$/.test(code)) return dbg("STOP: no valid GoatCounter code in content.json");
    if (skip()) return dbg("STOP: this browser is marked \"don't count me\" (skipgc=t). Clear this site's data in the browser to be counted again.");
    if (/^(localhost|127\.)/.test(location.hostname)) return dbg("STOP: local address");
    if (window.CV && window.CV.panouPreview) return dbg("STOP: preview in the panel");
    window.goatcounter = { no_onload: true, allow_local: false };
    var s = document.createElement("script");
    s.async = true; s.src = "https://gc.zgo.at/count.js";
    s.setAttribute("data-goatcounter", "https://" + code + ".goatcounter.com/count");
    s.onerror = function () { dbg("count.js FAILED to load from gc.zgo.at → blocked by the browser or an app (adblock / tracking protection)"); };
    s.onload = function () {
      gcReady = true;
      dbg("count.js loaded");
      try {
        var why = window.goatcounter.filter && window.goatcounter.filter();
        dbg("filter: " + (why || "ok, will count"));
        dbg("url: " + String(window.goatcounter.url({ path: location.pathname })).slice(0, 110) + "…");
        fetch("https://" + code + ".goatcounter.com/count", { mode: "no-cors" }).then(function () { dbg("endpoint reachable: yes"); }, function () { dbg("endpoint reachable: NO (goatcounter.com is blocked here)"); });
      } catch (err) { dbg("debug error: " + err.message); }
      window.goatcounter.count({ path: location.pathname, referrer: document.referrer, title: document.title });
      if (sourceKey) window.goatcounter.count({ path: "src-" + sourceKey, title: source, event: true });
      gcQueue.forEach(function (full) { window.goatcounter.count({ path: full, title: full, event: true }); }); gcQueue = [];
    };
    document.head.appendChild(s);
  }
  // events show up in GoatCounter as "click-…" (taps) and "src-…" (where the visit came from)
  function track(name, prefix) {
    var full = (prefix || "click-") + name;
    if (!gcReady) { if (gcQueue.length < 20) gcQueue.push(full); return; }
    try { window.goatcounter.count({ path: full, title: name, event: true }); } catch (err) {}
  }
  // what visitors tap: save contact, WhatsApp, call, email, CV, projects
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest && ev.target.closest("a, [data-act]");
    if (!a) return;
    var act = a.getAttribute("data-act"), h = a.getAttribute("href") || "";
    if (act === "vcf") track("salveaza-contact");
    else if (act === "share") track("distribuie");
    else if (/^tel:/.test(h)) track("suna");
    else if (/^mailto:/.test(h)) track("email");
    else if (/wa\.me/.test(h)) track("whatsapp");
    else if (a.hasAttribute("data-eu")) track("cv-europass");
    else if (/portof|portfolio/i.test(h)) track("portofoliu-pdf");
    else if (/\.pdf$/i.test(h)) track("cv-pdf");
    else if (/instagram\.com/.test(h)) track("instagram");
    else if (/linkedin\.com/.test(h)) track("linkedin");
    else if (/^https?:/.test(h) && a.closest(".xv")) track("proiect-" + h.replace(/^https?:\/\//, "").replace(/\/.*$/, ""));
  }, true);

  /* ---------- QR code of the site, full screen (for showing your phone to someone) ---------- */
  var QR_ICON = '<svg viewBox="0 0 24 24"><path d="M3 3h8v8H3zm2 2v4h4V5zm8-2h8v8h-8zm2 2v4h4V5zM3 13h8v8H3zm2 2v4h4v-4zm8-2h3v3h-3zm5 0h3v3h-3zm-5 5h3v3h-3zm5 0h3v3h-3zm-2.5-2.5h2v2h-2z"/></svg>';
  function loadQR() {
    if (window.qrcode) return Promise.resolve();
    return new Promise(function (ok, no) {
      var s = document.createElement("script"); s.src = C.base + "site/qr.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s);
    });
  }
  function showQR(url) {
    url = url || "https://husanudaniel.ro/qr";
    loadQR().then(function () {
      var q = window.qrcode(0, "M"); q.addData(url); q.make();
      var el = document.createElement("div");
      el.className = "qrv"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", L("qrShow"));
      el.innerHTML = '<div class="qrv-card">' + q.createSvgTag({ cellSize: 8, margin: 2, scalable: true }) +
        "<p>" + e(L("qrHint")) + "</p><small>" + e(url.replace(/^https?:\/\//, "")) + '</small><button class="btn" type="button">' + e(L("close")) + "</button></div>";
      document.body.appendChild(el);
      requestAnimationFrame(function () { el.classList.add("in"); });
      function close() { el.classList.remove("in"); removeEventListener("keydown", key); setTimeout(function () { el.remove(); }, 300); }
      function key(ev) { if (ev.key === "Escape") close(); }
      el.addEventListener("click", close); addEventListener("keydown", key);
      track("qr-afisat");
    }).catch(function () {});
  }

  /* ---------- 1. Business-card mode (the NFC ring opens /inel): a real card is „handed over”, tilts and flips ---------- */
  var NFC_ICON = '<svg viewBox="0 0 24 24"><path d="M8.5 6.5a8 8 0 0 1 0 11M12 4a11.5 11.5 0 0 1 0 16M5 9a4.2 4.2 0 0 1 0 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  function card(c) {
    var p = c.profile || {}, tel = C.tel(p), wa = C.wa(p), parts = String(p.name || "").split(" ");
    var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    var socials = C.list(c.social).map(function (s) {
      return '<a class="cm-soc" href="' + e(C.safeUrl(s.url)) + '" target="_blank" rel="noopener" aria-label="' + e(s.label) + '">' + C.socialIcon(s) + "</a>";
    }).join("");
    var site = String(p.website || "husanudaniel.ro").replace(/^https?:\/\//, "").replace(/\/$/, "");
    var el = document.createElement("div");
    el.className = "cm"; el.setAttribute("role", "dialog"); el.setAttribute("aria-modal", "true"); el.setAttribute("aria-label", p.name || "");
    el.innerHTML = '<div class="cm-wrap">' +
      '<p class="cm-hi">' + L("cardHi") + "</p>" +
      '<div class="bc" role="button" tabindex="0" aria-label="' + e(L("cardFlip")) + '"><div class="bc-in">' +
        '<div class="bc-face bc-front"><i class="bc-glow"></i><i class="bc-sheen"></i>' +
          '<div class="bc-top"><span class="bc-ph"><img src="' + e(C.asset(p.photo)) + '" alt=""></span><span class="bc-nfc" aria-hidden="true">' + NFC_ICON + "</span></div>" +
          '<div class="bc-name"><b>' + e(parts[0]) + "</b> " + e(parts.slice(1).join(" ")) + '</div><div class="bc-role">' + e(p.title) + "</div>" +
          '<div class="bc-bot"><span>' + e(site) + "</span><span>" + e(p.location || "") + "</span></div></div>" +
        '<div class="bc-face bc-back"><i class="bc-sheen"></i><div class="bc-qr" aria-hidden="true"></div>' +
          '<div class="bc-info"><b>' + e(p.name) + "</b>" + (p.email ? "<span>" + e(p.email) + "</span>" : "") + (p.phone ? "<span>" + e(p.phone) + "</span>" : "") +
          "<span>" + e(site) + "</span><small>" + e(L("qrHint")) + "</small></div></div>" +
      "</div></div>" +
      '<p class="bc-hint">' + e(L("cardTap")) + "</p>" +
      '<div class="cm-acts">' +
      '<button class="btn accent cm-save" data-act="vcf">' + I.contact + L("cardSave") + "</button>" +
      '<div class="cm-grid">' +
        (wa ? '<a class="btn" href="https://wa.me/' + e(wa) + '" target="_blank" rel="noopener">' + I.whatsapp + "WhatsApp</a>" : "") +
        (tel ? '<a class="btn" href="tel:' + e(tel) + '">' + I.phone + L("call") + "</a>" : "") +
        (p.email ? '<a class="btn" href="mailto:' + e(p.email) + '">' + I.mail + "Email</a>" : "") +
        '<button class="btn" data-act="share">' + I.share + L("share") + "</button>" +
      "</div>" +
      '<div class="cm-socs">' + socials + '<button class="cm-soc" type="button" data-act="qr" aria-label="' + e(L("qrShow")) + '">' + QR_ICON + "</button></div>" +
      '<button class="cm-more" type="button">' + L("cardMore") + ' <span aria-hidden="true">↓</span></button>' +
      "</div></div>";
    document.body.appendChild(el);
    document.documentElement.classList.add("cm-on");
    requestAnimationFrame(function () { requestAnimationFrame(function () { el.classList.add("in"); }); });
    loadQR().then(function () {
      var q = window.qrcode(0, "M"); q.addData("https://husanudaniel.ro/qr"); q.make();
      el.querySelector(".bc-qr").innerHTML = q.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
    }).catch(function () {});

    // tilt follows the finger / mouse; a tap flips the card
    var bc = el.querySelector(".bc"), inner = el.querySelector(".bc-in"), sheens = el.querySelectorAll(".bc-sheen");
    var flipped = false, tx = 0, ty = 0, cx = 0, cy = 0, raf = 0, down = null, moved = 0;
    function paint() {
      raf = 0;
      cx += (tx - cx) * .16; cy += (ty - cy) * .16;
      inner.style.transform = "rotateY(" + ((flipped ? 180 : 0) + cx * 14).toFixed(2) + "deg) rotateX(" + (-cy * 12).toFixed(2) + "deg)";
      sheens.forEach(function (s) { s.style.transform = "translate3d(" + (cx * 30).toFixed(1) + "%," + (cy * 30).toFixed(1) + "%,0)"; });
      if (Math.abs(tx - cx) > .002 || Math.abs(ty - cy) > .002) raf = requestAnimationFrame(paint);
    }
    function kick() { if (!raf && !reduce) raf = requestAnimationFrame(paint); }
    function aim(ev) {
      var r = bc.getBoundingClientRect();
      tx = Math.max(-1, Math.min(1, (ev.clientX - r.left) / r.width * 2 - 1)); ty = Math.max(-1, Math.min(1, (ev.clientY - r.top) / r.height * 2 - 1)); kick();
    }
    bc.addEventListener("pointermove", function (ev) { if (ev.pointerType === "mouse" || down) { if (down) moved += Math.abs(ev.movementX || 0) + Math.abs(ev.movementY || 0); aim(ev); } });
    bc.addEventListener("pointerdown", function (ev) { down = { x: ev.clientX, y: ev.clientY }; moved = 0; aim(ev); });
    function release() { down = null; tx = ty = 0; kick(); }
    bc.addEventListener("pointerleave", release); bc.addEventListener("pointercancel", release);
    function flip() {
      flipped = !flipped; bc.classList.toggle("flip", flipped);
      if (reduce) inner.style.transform = flipped ? "rotateY(180deg)" : ""; else { inner.classList.add("turn"); setTimeout(function () { inner.classList.remove("turn"); }, 750); kick(); }
      track(flipped ? "card-intors" : "card-fata");
    }
    bc.addEventListener("pointerup", function (ev) { var far = down && Math.abs(ev.clientX - down.x) + Math.abs(ev.clientY - down.y) > 12; release(); if (!far) flip(); });
    bc.addEventListener("keydown", function (ev) { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); flip(); } });
    // the phone's own tilt (Android gives it without asking) gently moves the card too
    function orient(ev) { if (down || ev.gamma == null) return; tx = Math.max(-1, Math.min(1, ev.gamma / 25)); ty = Math.max(-1, Math.min(1, (ev.beta - 45) / 30)); kick(); }
    var still = false; try { still = localStorage.getItem("tilt") === "off"; } catch (err) {} // the 3D effect was turned off in the footer
    if (!reduce && !still && !(window.DeviceOrientationEvent && typeof DeviceOrientationEvent.requestPermission === "function")) addEventListener("deviceorientation", orient, { passive: true });

    el.addEventListener("click", function (ev) {
      var a = ev.target.closest("[data-act]");
      if (a) {
        var act = a.getAttribute("data-act"), prof = (G.current && G.current().profile) || p;
        if (act === "vcf") { C.vcard(prof); C.toast(L("saved")); if (G.onSave) G.onSave(a); }
        else if (act === "share") C.share(prof);
        else if (act === "qr") showQR();
        return;
      }
      if (ev.target.closest(".cm-more")) close();
    });
    function close() {
      removeEventListener("deviceorientation", orient);
      el.classList.remove("in"); el.classList.add("out");
      document.documentElement.classList.remove("cm-on");
      setTimeout(function () { el.remove(); }, 600);
    }
    return { close: close };
  }

  /* ---------- 5. Recommendations ---------- */
  function quotes(c) {
    var qs = C.list(c.testimonials).filter(function (q) { return q && q.quote; });
    if (!qs.length) return "";
    return '<section class="glass t quotes" id="recomandari" data-in><p class="label"><b></b>' + L("quotes") + '</p><div class="q-track">' +
      qs.map(function (q) {
        var who = [q.role, q.company].filter(Boolean).join(" · ");
        return '<figure class="q"><blockquote>' + e(q.quote) + '</blockquote><figcaption><span class="q-av">' +
          (q.photo ? '<img src="' + e(C.asset(q.photo)) + '" alt="">' : e(C.initials(q.name))) + "</span><span><b>" + e(q.name) + "</b>" +
          (who ? "<small>" + e(who) + "</small>" : "") + "</span></figcaption></figure>";
      }).join("") + "</div></section>";
  }

  /* ---------- 8. Contact form. On the hosting build.sh adds <meta name="contact-form" content="server"> and the panel
     receives it (/panou/: saved, then e-mailed); on GitHub Pages FormSubmit delivers it to the profile e-mail ---------- */
  var toServer = !!document.querySelector('meta[name="contact-form"][content="server"]');
  function form() {
    return '<form class="cform" novalidate><p class="cf-title">' + L("formTitle") + "</p>" +
      '<input type="text" name="_honey" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<label><span>' + L("fName") + '</span><input name="name" required maxlength="80" autocomplete="name"></label>' +
      '<label><span>' + L("fEmail") + '</span><input name="email" type="email" required maxlength="120" autocomplete="email"></label>' +
      '<label class="wide"><span>' + L("fMsg") + '</span><textarea name="message" required maxlength="3000" rows="4"></textarea></label>' +
      '<p class="cf-where">' + L(toServer ? "fToServer" : "fToMail") + "</p>" +
      '<button class="btn accent" type="submit">' + I.mail + L("fSend") + '</button><p class="cf-note" role="status" aria-live="polite"></p></form>';
  }
  function wireForm(root, c) {
    var f = root.querySelector(".cform"); if (!f) return;
    var p = c.profile || {}, note = f.querySelector(".cf-note"), btn = f.querySelector("button"), shown = Date.now();
    function v(n) { return f.elements.namedItem(n).value.trim(); }
    f.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (v("_honey")) return; // a bot filled the hidden field
      var bad = [].filter.call(f.querySelectorAll("[required]"), function (x) { return !x.value.trim() || (x.type === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.value.trim())); });
      f.querySelectorAll(".bad").forEach(function (x) { x.classList.remove("bad"); });
      if (bad.length) { bad.forEach(function (x) { x.closest("label").classList.add("bad"); }); bad[0].focus(); return; }
      var to = String(p.formEmail || p.email || "").trim();
      if (!to && !toServer) { note.textContent = L("fErr"); return; }
      btn.disabled = true; btn.lastChild.textContent = L("fSending"); note.textContent = "";
      (toServer ? viaServer() : viaFormSubmit(to))
        .then(function () {
          f.reset(); note.textContent = L("fOk"); f.classList.add("sent"); track("formular-trimis");
          if (window.WOW) window.WOW.confetti(btn);
        })
        .catch(function () { f.classList.remove("sent"); note.innerHTML = e(L("fErr")) + (p.email ? ' <a href="mailto:' + e(p.email) + '">' + e(p.email) + "</a>" : ""); })
        .then(function () { btn.disabled = false; btn.lastChild.textContent = L("fSend"); });
    });
    function viaServer() {
      return fetch("/panou/?a=contact", {
        method: "POST", credentials: "omit", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: v("name"), email: v("email"), message: v("message"), lang: document.documentElement.lang === "en" ? "en" : "ro",
          _honey: v("_honey"), t: Date.now() - shown })
      }).then(function (r) { return r.json(); }).then(function (j) { if (!j || j.ok !== true) throw new Error("fail"); });
    }
    function viaFormSubmit(to) {
      return fetch("https://formsubmit.co/ajax/" + encodeURIComponent(to), {
        method: "POST", headers: { "Content-Type": "application/json", "Accept": "application/json" },
        body: JSON.stringify({ name: v("name"), email: v("email"), message: v("message"),
          _subject: "Mesaj nou de pe husanudaniel.ro – " + v("name"), _replyto: v("email"), _template: "table", _captcha: "false" })
      }).then(function (r) { return r.json().then(function (j) { if (!r.ok || String(j.success) === "false") throw new Error(j.message || "fail"); }); });
    }
  }

  window.MORE = { showQR: showQR, qrIcon: QR_ICON, cardMode: cardMode, source: source, card: card, quotes: quotes, form: form, wireForm: wireForm, stats: stats, track: track };
})();
