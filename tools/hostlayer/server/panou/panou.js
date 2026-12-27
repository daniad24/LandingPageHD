/* Panou husanudaniel.ro – the foundation: sign-in (passkey, password + code), "Ține-mă minte", the shell, the account.
   Talks only to /panou/?a=… (same origin); no secret ever reaches the page. */
(function () {
  "use strict";

  var S = { csrf: "", user: "", idle: 1800, remember: false, totp: false, tab: "acasa", lastActive: Date.now(), ro: null, en: null, base: "", dirty: false, open: {}, media: null, site: {} };
  var app = document.getElementById("app");
  var hasPasskeys = !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.get);

  /* ------------------------------------------------------------ small helpers */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "text") el.textContent = v;
      else if (k === "class") el.className = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else if (k === "value") el.value = v;
      else if (k === "checked") el.checked = !!v;
      else el.setAttribute(k, v === true ? "" : v);
    });
    for (var i = 2; i < arguments.length; i++) add(el, arguments[i]);
    return el;
  }
  function add(el, kid) {
    if (kid == null || kid === false) return;
    if (Array.isArray(kid)) kid.forEach(function (k) { add(el, k); });
    else el.appendChild(typeof kid === "string" ? document.createTextNode(kid) : kid);
  }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function uid() { return "f" + Math.random().toString(36).slice(2, 9); }
  function fmtWait(s) { return s < 60 ? s + " s" : Math.ceil(s / 60) + " min"; }
  function fmtDate(t) {
    var d = typeof t === "number" ? new Date(t * 1000) : new Date(t);
    return isNaN(d) ? "" : d.toLocaleString("ro-RO", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function icon(d) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.appendChild(p); return s;
  }

  var MSG = {
    "bad-login": "Utilizator sau parolă greșită.", "bad-code": "Cod greșit sau deja folosit.", "bad-password": "Parola nu e corectă.",
    "bad-login-code": "Parola sau codul nu e corect.", "weak-password": "Parola nouă trebuie să aibă cel puțin 14 caractere.",
    "csrf": "Sesiunea nu mai e validă. Reîncarcă pagina.", "origin": "Cererea a fost refuzată.", "login": "Te rog să intri din nou.",
    "not-configured": "Panoul nu e configurat încă pe server (lipsește private/panou.json).", "no-sqlite": "Serverului îi lipsește SQLite (pdo_sqlite).",
    "bad-token": "Tokenul nu are forma potrivită.",
    "totp-expired": "Configurarea a expirat. Pornește din nou.", "server-error": "Eroare pe server. Încearcă din nou.", "not-found": "Nu există.",
    "https-required": "Panoul merge doar prin HTTPS.", "passkey-failed": "Passkey-ul n-a fost acceptat.", "passkey-expired": "A durat prea mult. Încearcă din nou.",
    "passkey-exists": "Passkey-ul acesta e deja adăugat.", "no-passkey": "Nu ai niciun passkey.", "too-many": "Prea multe passkey-uri.",
    "busy": "Site-ul tocmai se actualizează. Încearcă din nou peste câteva secunde.", "write-failed": "Serverul n-a putut scrie fișierul. Încearcă din nou.",
    "receiver-old": "Pe server e încă receptorul vechi, care ar suprascrie ce salvezi. Trebuie urcat întâi cel nou (public/_deploy/index.php).",
    "bad-content": "Conținutul nu are forma potrivită. Nu am salvat nimic.", "misaligned": "Lista în engleză e mai lungă decât cea în română. Nu am salvat nimic.",
    "too-long": "Un text e prea lung.", "too-large": "E prea mare.", "moved": "Conținutul s-a schimbat între timp. Uită-te din nou.", "network": "Nu am ajuns la server. Verifică internetul.",
    "too-many-links": "Ai deja 50 de linkuri nefolosite. Închide din ele.",
    "push-missing": "Serverul nu are ce îi trebuie pentru notificări.",
    "push-background": "Notificările sunt oprite pe acest server: nu poate trimite în fundal, deci ar întârzia mesajele vizitatorilor.",
    "push-address": "Adresa de notificare dată de browser nu e bună.",
    "push-many": "Ai deja 10 dispozitive cu notificări. Oprește unul.",
    "push-gone": "Dispozitivul nu mai primește notificări și l-am scos din listă. Pornește-le din nou pe el.",
    "push-failed": "Notificarea nu a putut fi trimisă. Încearcă mai târziu.",
    "no-content": "Nu pot citi conținutul de pe server.", "no-zip": "Serverului îi lipsește ZIP."
  };
  function msg(j) {
    if (j && j.code === "wait") return "Prea multe încercări. Mai încearcă peste " + fmtWait(j.retry || 60) + ".";
    return (j && MSG[j.code]) || "Ceva n-a mers (" + ((j && j.code) || "rețea") + ").";
  }

  function api(a, body) {
    return fetch("/panou/?a=" + encodeURIComponent(a), {
      method: "POST", credentials: "same-origin", cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CSRF": S.csrf || "" }, body: JSON.stringify(body || {})
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, code: "http-" + r.status }; }).then(function (j) {
        j.status = r.status;
        if (r.status === 401 && j.code === "login" && S.csrf) loggedOut("Sesiunea a expirat. Te rog să intri din nou.");
        return j;
      });
    }, function () { return { ok: false, code: "network" }; });
  }

  var toastEl;
  function toast(text, bad) {
    if (!toastEl) { toastEl = h("div", { class: "toast", role: "status", "aria-live": "polite" }); document.body.appendChild(toastEl); }
    toastEl.textContent = text; toastEl.classList.toggle("bad", !!bad); toastEl.classList.add("show");
    clearTimeout(toastEl._t); toastEl._t = setTimeout(function () { toastEl.classList.remove("show"); }, bad ? 6000 : 3000);
  }

  /* modal dialog; resolves with the value of the button pressed (or null) */
  function dialog(title, body, buttons) {
    return new Promise(function (resolve) {
      var d = h("dialog", { class: "dlg card", "aria-labelledby": "dlg-t" });
      var foot = h("div", { class: "dlg-foot" });
      (buttons || [{ label: "Închide", value: null }]).forEach(function (b) {
        foot.appendChild(h("button", { class: "btn" + (b.primary ? " primary" : "") + (b.danger ? " danger" : ""), type: b.submit ? "submit" : "button",
          onclick: function (e) { if (b.check && !b.check()) { e.preventDefault(); return; } d.close(); resolve(b.value); } }, b.label));
      });
      add(d, [h("h2", { id: "dlg-t", text: title }), h("form", { class: "dlg-body", method: "dialog", onsubmit: function (e) { e.preventDefault(); var p = foot.querySelector(".primary"); if (p) p.click(); } }, body), foot]);
      d.addEventListener("cancel", function () { resolve(null); });
      d.addEventListener("close", function () { resolve(null); setTimeout(function () { d.remove(); }, 50); });
      document.body.appendChild(d); d.showModal();
      var first = d.querySelector("input") || foot.querySelector(".primary") || foot.querySelector("button"); if (first) first.focus();
    });
  }
  function confirmBox(title, text, yes, danger) {
    return dialog(title, h("p", { text: text }), [{ label: "Anulează", value: false }, { label: yes, value: true, primary: !danger, danger: danger }]);
  }

  /* ------------------------------------------------------------ passkeys in the browser (base64url ↔ bytes) */
  function toBuf(s) {
    s = s.replace(/-/g, "+").replace(/_/g, "/"); while (s.length % 4) s += "=";
    var b = atob(s), a = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a.buffer;
  }
  function toB64u(buf) {
    var a = new Uint8Array(buf), s = ""; for (var i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function getOpts(o) {
    return { publicKey: { challenge: toBuf(o.challenge), rpId: o.rpId, timeout: o.timeout, userVerification: o.userVerification,
      allowCredentials: (o.allowCredentials || []).map(function (c) { return { type: "public-key", id: toBuf(c.id) }; }) } };
  }
  function assertion(c) {
    return { id: toB64u(c.rawId), clientDataJSON: toB64u(c.response.clientDataJSON), authenticatorData: toB64u(c.response.authenticatorData),
      signature: toB64u(c.response.signature), userHandle: c.response.userHandle ? toB64u(c.response.userHandle) : "" };
  }
  function passkeyError(e) {
    if (e && e.name === "NotAllowedError") return "Anulat sau a expirat. Încearcă din nou.";
    if (e && e.name === "InvalidStateError") return MSG["passkey-exists"];
    if (e && e.name === "SecurityError") return "Passkey-urile merg doar pe adresa husanudaniel.ro.";
    return "Passkey-ul nu a mers pe acest dispozitiv.";
  }

  /* ------------------------------------------------------------ theme (same as the site) */
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", next === "dark" ? "#13100e" : "#efe9e1");
  }

  /* ------------------------------------------------------------ 30 minutes idle (not on a remembered device) */
  ["pointerdown", "keydown", "input", "scroll"].forEach(function (ev) {
    window.addEventListener(ev, function () { S.lastActive = Date.now(); }, { passive: true, capture: true });
  });
  setInterval(function () {
    if (!S.csrf || S.remember) return;
    var left = S.idle * 1000 - (Date.now() - S.lastActive);
    var warn = document.getElementById("idle-warn");
    if (left <= 0) { api("logout", { idle: true }); loggedOut("Ai fost deconectat după 30 de minute fără activitate."); return; }
    if (left < 60000 && !warn) {
      document.body.appendChild(h("div", { id: "idle-warn", class: "idle card", role: "alert" },
        h("p", { text: "Te deconectez în curând, pentru că nu ai mai folosit panoul." }),
        h("button", { class: "btn primary", type: "button", onclick: function () { S.lastActive = Date.now(); api("me"); this.parentNode.remove(); } }, "Rămân conectat")));
    } else if (left >= 60000 && warn) warn.remove();
  }, 5000);

  /* ------------------------------------------------------------ sign in */
  function loggedOut(text) {
    writeDraft();
    S.csrf = ""; S.ro = S.en = S.media = null; S.dirty = false;
    document.querySelectorAll("dialog").forEach(function (d) { if (d.open) d.close(); });
    var w = document.getElementById("idle-warn"); if (w) w.remove();
    login(text);
  }

  function login(note) {
    document.title = "Intră – Panou";
    var err = h("p", { class: "err", role: "alert", id: "login-err" }, note || "");
    var remId = uid(), rem = h("input", { id: remId, type: "checkbox" });
    var remember = h("label", { class: "check", for: remId }, rem, h("span", {}, h("strong", { text: "Ține-mă minte" }), h("br"),
      h("span", { class: "small muted", text: "Rămâi conectat 30 de zile pe acest dispozitiv. Bifează doar pe telefonul sau calculatorul tău." })));
    var pk = hasPasskeys ? h("button", { class: "btn primary wide", type: "button", onclick: function () {
      pk.disabled = true; err.textContent = "";
      api("passkey-login-begin").then(function (j) {
        if (!j.ok) throw j;
        return navigator.credentials.get(getOpts(j.options));
      }).then(function (c) {
        var body = assertion(c); body.remember = rem.checked;
        return api("passkey-login", body);
      }).then(function (j) {
        pk.disabled = false;
        if (!j.ok) { err.textContent = msg(j); return; }
        enter(j);
      }).catch(function (e) { pk.disabled = false; err.textContent = e && e.code ? msg(e) : passkeyError(e); });
    } }, icon("M12.65 10A6 6 0 1 0 12.65 14H17v4h4v-4h2v-4zM7 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"), "Intră cu passkey") : null;

    var user = h("input", { id: "lu", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false" });
    var pass = h("input", { id: "lp", name: "password", type: "password", autocomplete: "current-password", required: true });
    var btn = h("button", { class: "btn wide" + (hasPasskeys ? "" : " primary"), type: "submit" }, "Intră cu parola");
    var pwForm = h("form", { class: "pw", novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      if (!user.value.trim() || !pass.value) { err.textContent = "Completează utilizatorul și parola."; return; }
      btn.disabled = true; err.textContent = "";
      api("login", { user: user.value.trim(), pass: pass.value, remember: rem.checked }).then(function (j) {
        btn.disabled = false; pass.value = "";
        if (j.ok && j.need === "code") return codeStep();
        if (!j.ok) { err.textContent = msg(j); pass.focus(); return; }
        enter(j);
      });
    } }, h("label", { for: "lu" }, "Utilizator"), user, h("label", { for: "lp" }, "Parolă"), pass, btn);
    var box = h("div", { class: "card login", "aria-describedby": "login-err" },
      h("h1", { text: "Panou" }), h("p", { class: "muted", text: "husanudaniel.ro" }),
      pk, remember,
      hasPasskeys ? h("details", { class: "alt" }, h("summary", {}, "Intră cu parola"), pwForm) : pwForm,
      err);
    clear(app).appendChild(h("main", { id: "main", class: "center" }, box));
    (pk || user).focus();
  }

  function codeStep() {
    var err = h("p", { class: "err", role: "alert" });
    var code = h("input", { id: "lc", inputmode: "numeric", autocomplete: "one-time-code", maxlength: "20", required: true });
    var btn = h("button", { class: "btn primary wide", type: "submit" }, "Confirmă");
    var form = h("form", { class: "card login", novalidate: true, onsubmit: function (e) {
      e.preventDefault();
      if (!code.value.trim()) return;
      btn.disabled = true; err.textContent = "";
      api("login-code", { code: code.value }).then(function (j) {
        btn.disabled = false;
        if (!j.ok) {
          if (j.code === "login") { login("Timpul pentru cod a expirat. Intră din nou."); return; }
          err.textContent = msg(j); code.select(); return;
        }
        enter(j);
      });
    } },
      h("h1", { text: "Cod de confirmare" }),
      h("p", { class: "muted", text: "Scrie codul de 6 cifre din aplicația de autentificare. Dacă nu ai telefonul, folosește un cod de rezervă (xxxx-xxxx-xxxx)." }),
      h("label", { for: "lc" }, "Cod"), code, btn, err,
      h("button", { class: "linkish", type: "button", onclick: function () { api("logout"); login(); } }, "Înapoi"));
    clear(app).appendChild(h("main", { id: "main", class: "center" }, form));
    code.focus();
  }

  function enter(j) {
    S.csrf = j.csrf; S.user = j.user; S.idle = j.idle || 1800; S.remember = !!j.remember; S.totp = !!j.totp; S.passkeys = j.passkeys || 0; S.site = j.site || {}; S.unread = j.unread || 0; S.lastActive = Date.now();
    shell(); keepPush();
  }

  /* ------------------------------------------------------------ confirm again before a sensitive action, then do it */
  function secure(a, body) {
    return api(a, body).then(function (j) {
      if (j.ok || j.code !== "reauth") return j;
      return reauth().then(function (ok) { return ok ? api(a, body) : { ok: false, code: "cancelled" }; });
    });
  }

  function reauth() {
    var err = h("p", { class: "err", role: "alert" });
    var pid = uid(), cid = uid();
    var pass = h("input", { id: pid, type: "password", autocomplete: "current-password" });
    var code = S.totp ? h("input", { id: cid, inputmode: "numeric", autocomplete: "one-time-code", maxlength: "20" }) : null;
    var done = false, dlg;
    var body = [h("p", { text: "Pentru schimbarea asta, confirmă că ești tu." }),
      S.passkeys && hasPasskeys ? h("button", { type: "button", class: "btn primary wide", onclick: function () {
        err.textContent = "";
        api("reauth-passkey-begin").then(function (j) { if (!j.ok) throw j; return navigator.credentials.get(getOpts(j.options)); })
          .then(function (c) { return api("reauth-passkey", assertion(c)); })
          .then(function (j) { if (!j.ok) { err.textContent = msg(j); return; } done = true; dlg.close(); })
          .catch(function (e) { err.textContent = e && e.code ? msg(e) : passkeyError(e); });
      } }, "Confirmă cu passkey") : null,
      S.passkeys && hasPasskeys ? h("p", { class: "small muted or", text: "sau cu parola" }) : null,
      h("label", { for: pid, text: "Parola" }), pass,
      code ? h("label", { for: cid, text: "Codul din aplicație (sau un cod de rezervă)" }) : null, code, err];
    var p = dialog("Confirmă că ești tu", body, [{ label: "Anulează", value: null }, { label: "Confirmă cu parola", value: "pw", primary: true, check: function () {
      if (!pass.value) { err.textContent = "Scrie parola."; return false; }
      api("reauth-password", { pass: pass.value, code: code ? code.value : "" }).then(function (j) {
        if (!j.ok) { err.textContent = msg(j); pass.select(); return; }
        done = true; dlg.close();
      });
      return false;
    } }]);
    dlg = document.querySelector("dialog[open]");
    return p.then(function () { return done; });
  }

  /* ------------------------------------------------------------ shell: top bar, navigation (bottom on the phone), pages */
  var TABS = [["acasa", "Acasă", "M12 3 3 10v11h6v-6h6v6h6V10z"],
    ["continut", "Conținut", "M4 17.2V20h2.8L17.5 9.3l-2.8-2.8zM19.7 7.1a1 1 0 0 0 0-1.4l-1.4-1.4a1 1 0 0 0-1.4 0l-1.3 1.3 2.8 2.8z"],
    ["fisiere", "Fișiere", "M4 5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zm2 13h12l-4-5.5-3 4-2-2.5z"],
    ["mesaje", "Mesaje", "M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zm8 9 8-5V6l-8 5-8-5v2z"],
    ["cont", "Cont", "M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4 0-8 2-8 5v2h16v-2c0-3-4-5-8-5z"]];
  var main;

  function shell() {
    document.title = "Panou – husanudaniel.ro";
    var nav = h("nav", { class: "tabs", "aria-label": "Secțiuni" });
    TABS.forEach(function (t) {
      nav.appendChild(h("button", { type: "button", class: "tab", "data-tab": t[0], "aria-current": S.tab === t[0] ? "page" : null,
        onclick: function () { go(t[0]); } }, icon(t[2]), h("span", { text: t[1] }), t[0] === "mesaje" ? h("span", { class: "dot", id: "unread", hidden: true }) : null));
    });
    var top = h("header", { class: "top" }, h("div", { class: "bar card" },
      h("a", { class: "brand", href: "/", target: "_blank", rel: "noopener" }, "husanudaniel.ro"),
      h("span", { class: "muted who", text: S.user }),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Schimbă tema (luminoasă / întunecată)", onclick: toggleTheme }, icon("M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z")),
      h("button", { class: "btn small-btn", type: "button", onclick: function () { api("logout").then(function () { loggedOut("Ai ieșit din panou."); }); } }, "Ieși")));
    main = h("main", { id: "main", class: "wrap", tabindex: "-1" });
    clear(app);
    add(app, [top, nav, S.site.test ? h("p", { class: "testline", role: "note" }, h("strong", { text: "Adresa de test. " }), "Ce schimbi aici nu e încă pe husanudaniel.ro.") : null, main]);
    setUnread(S.unread);
    go(S.tab, true);
  }

  function go(tab, first) {
    S.tab = tab;
    document.querySelectorAll(".tab").forEach(function (b) { if (b.getAttribute("data-tab") === (tab === "istoric" || tab === "recomandari" ? "continut" : tab)) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    clear(main);
    ({ acasa: homeTab, continut: contentTab, istoric: historyTab, fisiere: filesTab, mesaje: messagesTab, recomandari: recTab, cont: accountTab })[tab]();
    if (!first) { main.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  }

  function setUnread(n) {
    S.unread = n;
    var d = document.getElementById("unread"); if (!d) return;
    d.hidden = !n; d.textContent = n > 99 ? "99+" : String(n); d.setAttribute("aria-label", n + (n === 1 ? " mesaj necitit" : " mesaje necitite"));
  }

  function spark(days) {
    var max = Math.max.apply(null, days.concat([1]));
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 " + days.length * 6 + " 40"); svg.setAttribute("class", "spark"); svg.setAttribute("aria-hidden", "true"); svg.setAttribute("preserveAspectRatio", "none");
    days.forEach(function (d, i) {
      var r = document.createElementNS("http://www.w3.org/2000/svg", "rect"), hh = Math.max(1, Math.round(d / max * 38));
      r.setAttribute("x", i * 6); r.setAttribute("y", 40 - hh); r.setAttribute("width", 4); r.setAttribute("height", hh); r.setAttribute("rx", 1.5);
      svg.appendChild(r);
    });
    return svg;
  }

  function homeTab() {
    main.appendChild(h("h1", { class: "page-t", text: "Bună, " + S.user }));
    if (hasPasskeys && !S.passkeys) main.appendChild(h("section", { class: "card pad" }, h("h2", { text: "Adaugă un passkey" }),
      h("p", { text: "Cu un passkey intri cu Face ID, amprenta sau PIN-ul telefonului, fără parolă. Parola rămâne de rezervă." }),
      h("button", { type: "button", class: "btn primary", onclick: function () { addPasskey().then(function (ok) { if (ok) go("acasa"); }); } }, "Adaugă passkey")));
    var mail = h("section", { class: "card pad" }, h("h2", { text: "Mesaje" }), h("p", { class: "muted", text: "Se încarcă…" }));
    var site = h("section", { class: "card pad" }, h("h2", { text: "Site-ul" }),
      readDraft() ? h("p", { class: "note-in", text: "Ai modificări nesalvate în „Conținut”." }) : null,
      h("p", { class: "muted", text: pdfLine() }),
      h("div", { class: "row-btns" }, h("button", { type: "button", class: "btn primary", onclick: function () { go("continut"); } }, "Editează conținutul"),
        h("a", { class: "btn", href: "/", target: "_blank", rel: "noopener" }, "Vezi site-ul")));
    var visits = h("section", { class: "card pad" }, h("h2", { text: "Vizite" }), h("p", { class: "muted", text: "Se încarcă…" }));
    var fix = h("section", { class: "card pad wide", hidden: true }, h("h2", { text: "De corectat" }));
    main.appendChild(h("div", { class: "dash" }, mail, visits, site, fix));

    Promise.all([api("dash"), S.ro ? { ok: true, cached: true } : api("content")]).then(function (res) {
      var j = res[0], c = res[1];
      if (!S.csrf) return;
      mail.lastChild.remove();
      if (!j.ok) { mail.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      setUnread(j.unread);
      add(mail, [h("p", { class: "big" }, h("strong", { text: String(j.unread) }), " ", j.unread === 1 ? "necitit" : "necitite"),
        j.failed ? h("p", { class: "small warn-t", text: (j.failed === 1 ? "Un mesaj a ajuns" : j.failed + " mesaje au ajuns") + " doar aici: anunțul pe email nu a plecat." }) : null,
        j.stored >= j.max * 0.8 ? h("p", { class: "small warn-t", text: j.stored >= j.max ? "Cutia e plină (" + j.max + " de mesaje): formularul nu mai primește nimic. Șterge din mesajele vechi." : "Cutia e aproape plină: " + j.stored + " din " + j.max + " de mesaje." }) : null,
        h("button", { type: "button", class: "btn", onclick: function () { S.box = "inbox"; S.page = 0; go("mesaje"); } }, "Deschide mesajele")]);
      var todo = (j.todo || []).slice(), miss = 0;
      if (c.ok) {
        var keep = [S.ro, S.en];
        if (!c.cached) { S.ro = JSON.parse(c.ro); S.en = JSON.parse(c.en); }
        miss = missingCount(); S.ro = keep[0]; S.en = keep[1];   // only counted: Conținut loads its own copy, with the kept edits
      }
      if (miss) todo.push({ text: miss + (miss === 1 ? " text nu are traducere în engleză." : " texte nu au traducere în engleză."), go: "" });
      if (j.waiting) todo.unshift({ text: j.waiting === 1 ? "O recomandare așteaptă aprobarea ta." : j.waiting + " recomandări așteaptă aprobarea ta.", go: "@recomandari", btn: "Vezi" });
      if (!todo.length) return;
      fix.hidden = false;
      fix.appendChild(h("ul", { class: "todo" }, todo.map(function (t) {
        return h("li", {}, h("span", { text: t.text }), h("button", { type: "button", class: "btn small-btn", onclick: function () {
          if (t.go.charAt(0) === "@") return go(t.go.slice(1));
          if (t.go) S.open["sec:" + t.go] = true;
          go("continut");
        } }, t.btn || "Rezolvă"));
      })));
    });
    api("visits").then(function (v) {
      visits.lastChild.remove();
      if (v.state === "no-token") { visits.appendChild(h("p", { class: "muted", text: "Pune tokenul GoatCounter în „Cont” ca să vezi aici vizitele." })); return; }
      if (!v.ok || v.state === "failed") { visits.appendChild(h("p", { class: "muted", text: "GoatCounter nu răspunde acum. Încearcă din nou peste câteva minute." })); return; }
      add(visits, [h("div", { class: "nums" }, [[v.today, "azi"], [v.week, "7 zile"], [v.month, "30 de zile"]].map(function (x) {
        return h("p", {}, h("strong", { text: String(x[0]) }), h("span", { class: "small muted", text: x[1] }));
      })), spark(v.days),
        v.top.length ? h("ol", { class: "toplist small" }, v.top.map(function (t) { return h("li", {}, h("span", { text: t.path === "/" ? "Pagina principală" : t.path }), h("b", { text: String(t.count) })); })) : null,
        h("p", { class: "small muted", text: (v.state === "old" ? "Cifre din " + fmtDate(v.at) + ": GoatCounter nu răspunde acum. " : "") + "Vizitatorii cu blocare de reclame nu sunt numărați." })]);
    });
  }

  /* ------------------------------------------------------------ content: schema (labels in Romanian; 4th item = translated) */
  var SECTIONS = [
    { k: "profile", label: "Profil și carte de vizită", type: "obj", fields: [
      ["name", "Nume", "t"], ["title", "Titlu / funcție", "t", 1], ["headline", "Titlu mare (prima secțiune)", "t", 1],
      ["tagline", "Descriere scurtă", "ta", 1], ["location", "Locație", "t", 1], ["availability", "Disponibilitate (gol = nu apare)", "t", 1],
      ["photo", "Poză de profil", "img"], ["email", "Email", "email"], ["formEmail", "Email pentru formularul de contact (gol = emailul de mai sus)", "email"],
      ["phone", "Telefon", "tel"], ["whatsapp", "WhatsApp (doar cifre, cu prefixul țării)", "t"], ["website", "Website", "url"], ["europass", "CV Europass", "europass"]] },
    { k: "about", label: "Despre mine", type: "str", field: ["about", "Text", "ta", 1] },
    { k: "stats", label: "Cifre", type: "list", title: "value", sub: "label", fields: [["value", "Valoare", "t", 1], ["label", "Etichetă", "t", 1]], tpl: { value: "", label: "" } },
    { k: "experience", label: "Experiență", type: "list", hide: true, title: "role", sub: "company", fields: [
      ["role", "Funcție", "t", 1], ["company", "Companie", "t"], ["period", "Perioadă", "t", 1], ["description", "Descriere (un rând = un punct)", "ta", 1],
      ["domain", "Site-ul firmei (pentru logo automat)", "url"], ["logo", "Logo (opțional)", "img"]],
      tpl: { role: "", company: "", period: "", description: "", domain: "", logo: "" } },
    { k: "education", label: "Educație", type: "list", hide: true, title: "title", sub: "institution", fields: [
      ["title", "Titlu", "t", 1], ["institution", "Instituție", "t", 1], ["period", "Perioadă", "t", 1], ["domain", "Site-ul instituției (pentru logo)", "url"], ["logo", "Logo (opțional)", "img"]],
      tpl: { title: "", institution: "", period: "", domain: "", logo: "" } },
    { k: "skills", label: "Competențe", type: "list", title: "group", fields: [["group", "Categorie", "t", 1], ["items", "Elemente (câte unul pe rând)", "lines", 1]], tpl: { group: "", items: [] } },
    { k: "projects", label: "Proiecte", type: "list", project: true, hide: true, title: "title", fields: [
      ["title", "Nume", "t"], ["description", "Descriere scurtă (pe card)", "ta", 1],
      ["details", "Studiu de caz. Un paragraf care începe cu „Problema:”, „Ce am construit:” sau „Rezultat:” devine capitol", "ta", 1],
      ["tags", "Etichete (câte una pe rând)", "lines", 1], ["link", "Link (aplicație / site)", "url"], ["image", "Copertă", "img"],
      ["gallery", "Galerie de capturi", "gallery"], ["demo", "Clip demo (MP4 de telefon, fără sunet, ideal sub 600 KB)", "mp4"]],
      tpl: { title: "Proiect nou", description: "", details: "", tags: [], link: "", image: "", gallery: [], demo: "", hidden: true, featured: false } },
    { k: "approach", label: "Cum abordez o problemă", type: "approach" },
    { k: "testimonials", label: "Recomandări", type: "list", hide: true, title: "name", sub: "company", fields: [
      ["quote", "Citat", "ta", 1], ["name", "Nume", "t"], ["role", "Funcție", "t", 1], ["company", "Companie", "t"], ["photo", "Poză (opțional)", "img"]],
      tpl: { quote: "", name: "", role: "", company: "", photo: "" } },
    { k: "social", label: "Rețele sociale", type: "list", title: "label", sub: "url", fields: [["label", "Etichetă", "t"], ["url", "Link", "url"]], tpl: { label: "", url: "" } },
    { k: "footer", label: "Text subsol", type: "str", field: ["footer", "Text", "t", 1] },
    { k: "analytics", label: "Statistici vizitatori", type: "obj", fields: [["goatcounter", "Cod GoatCounter (gol = oprit)", "t"]] }
  ];
  var STEP_FIELDS = [["title", "Titlu", "t", 1], ["text", "Text", "ta", 1], ["example", "Exemplu din proiecte", "ta", 1]];

  /* English side: objects in content.en.json, created only when something is written */
  function enObj(k) { if (!isObj(S.en[k])) S.en[k] = {}; return S.en[k]; }
  function enList(k, len) {
    if (!Array.isArray(S.en[k])) S.en[k] = [];
    var a = S.en[k];
    while (a.length < len) a.push({});
    for (var i = 0; i < a.length; i++) if (!isObj(a[i])) a[i] = {};
    return a;
  }
  function roList(k) { if (!Array.isArray(S.ro[k])) S.ro[k] = []; return S.ro[k]; }
  function approachRo() { if (!isObj(S.ro.approach)) S.ro.approach = { hidden: true, title: "", intro: "", steps: [] }; if (!Array.isArray(S.ro.approach.steps)) S.ro.approach.steps = []; return S.ro.approach; }
  function approachEn() {
    var a = enObj("approach"); if (!Array.isArray(a.steps)) a.steps = [];
    var n = approachRo().steps.length; while (a.steps.length < n) a.steps.push({});
    return a;
  }

  function empty(v) { return v == null || (typeof v === "string" ? !v.trim() : Array.isArray(v) ? !v.length : false); }
  function missingIn(roO, enO, fields) {
    var n = 0;
    fields.forEach(function (f) { if (f[3] && !empty(roO && roO[f[0]]) && empty(enO && enO[f[0]])) n++; });
    return n;
  }
  function missingCount() {
    if (!S.ro) return 0;
    var n = 0;
    SECTIONS.forEach(function (sec) {
      if (sec.type === "obj") n += missingIn(S.ro[sec.k], S.en[sec.k], sec.fields);
      else if (sec.type === "str") n += missingIn(S.ro, S.en, [sec.field]);
      else if (sec.type === "list") roList(sec.k).forEach(function (it, i) { n += missingIn(it, (S.en[sec.k] || [])[i], sec.fields); });
      else if (sec.type === "approach") {
        var a = approachRo(), e = S.en.approach || {};
        n += missingIn(a, e, [["title", "", "t", 1], ["intro", "", "ta", 1]]);
        a.steps.forEach(function (st, i) { n += missingIn(st, (e.steps || [])[i], STEP_FIELDS); });
      }
    });
    return n;
  }

  function changed() { S.dirty = true; keepDraft(); updateSaveBar(); }

  /* unsaved edits stay on this device if the page closes; they carry the version they started from */
  var DRAFT = "panou-draft", draftT;
  function writeDraft() {
    clearTimeout(draftT);
    if (!S.dirty || !S.ro) return;
    try { localStorage.setItem(DRAFT, JSON.stringify({ base: S.base, ro: S.ro, en: S.en, at: Date.now() })); } catch (e) {}
  }
  function keepDraft() { clearTimeout(draftT); draftT = setTimeout(writeDraft, 400); }
  function dropDraft() { clearTimeout(draftT); try { localStorage.removeItem(DRAFT); } catch (e) {} }
  function readDraft() {
    try { var d = JSON.parse(localStorage.getItem(DRAFT)); return d && isObj(d.ro) && isObj(d.en) && typeof d.base === "string" ? d : null; } catch (e) { return null; }
  }
  window.addEventListener("pagehide", writeDraft);
  document.addEventListener("visibilitychange", function () { if (document.hidden) writeDraft(); });

  /* ------------------------------------------------------------ content: field widgets */
  function control(type, value, id, onChange, lang) {
    var el;
    if (type === "ta") {
      el = h("textarea", { id: id, rows: "3", lang: lang });
      el.value = value == null ? "" : String(value);
      var grow = function () { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight + 2, 520) + "px"; };
      el.addEventListener("input", function () { grow(); onChange(el.value); });
      requestAnimationFrame(grow);
      return el;
    }
    if (type === "lines") {
      el = h("textarea", { id: id, rows: "3", lang: lang });
      el.value = Array.isArray(value) ? value.join("\n") : "";
      el.addEventListener("input", function () { onChange(el.value.split("\n").map(function (s) { return s.trim(); }).filter(Boolean)); });
      return el;
    }
    el = h("input", { id: id, lang: lang, type: type === "email" ? "email" : type === "url" ? "url" : type === "tel" ? "tel" : "text",
      autocomplete: "off", spellcheck: type === "t" || type === "ta" ? "true" : "false" });
    el.value = value == null ? "" : String(value);
    el.addEventListener("input", function () { onChange(el.value); });
    return el;
  }

  function fileSrc(v) {
    v = String(v).trim();
    return /^(https?:)?\/\//i.test(v) || v.charAt(0) === "/" ? v : "/" + v;
  }
  function mediaPreview(type, value) {
    var v = String(value || "");
    if (!v || /^(javascript|data):/i.test(v)) return null;
    var src = fileSrc(v);
    if (type === "img") return h("img", { class: "thumb", src: src, alt: "", loading: "lazy" });
    if (type === "mp4") return h("img", { class: "thumb", src: fileSrc(v.replace(/\.mp4$/i, ".webp")), alt: "Primul cadru al clipului", loading: "lazy" });
    if (type === "pdf") return h("a", { class: "small", href: src, target: "_blank", rel: "noopener" }, "Deschide PDF-ul");
    return null;
  }

  /* one field: translated ones get Română + English side by side, with a mark when English is missing */
  function field(f, roO, getEn) {
    var key = f[0], label = f[1], type = f[2], tr = f[3];
    var wrap = h("div", { class: "field" + (tr ? " tr" : "") });
    var lid = uid();
    if (type === "gallery") return galleryField(f, roO);
    if (type === "europass") return europassField(f, roO, getEn);
    if (!tr) {
      var isFile = type === "img" || type === "mp4" || type === "pdf";
      var prev = h("div", { class: "prev" }, mediaPreview(type, roO[key]));
      var c = control(type, roO[key], lid, function (v) {
        roO[key] = v; changed();
        if (isFile) { clear(prev); add(prev, mediaPreview(type, v)); }
      }, "ro");
      function setFile(p) { roO[key] = p; c.value = p; changed(); clear(prev); add(prev, mediaPreview(type, p)); }
      add(wrap, [h("label", { for: lid, text: label }), c, isFile ? h("div", { class: "pick" }, prev, h("div", { class: "row-btns" },
        uploadButton(type, false, function (r) { setFile(r[0].path); }),
        h("button", { type: "button", class: "btn small-btn", onclick: function () { pickFile(type).then(function (p) { if (p) setFile(p); }); } }, "Alege din fișiere"),
        roO[key] ? h("button", { type: "button", class: "btn small-btn", onclick: function () { setFile(""); this.remove(); } }, "Scoate") : null)) : null]);
      return wrap;
    }
    var eid = uid(), flag = h("span", { class: "miss", text: "lipsește traducerea" });
    function mark() {
      var en = getEn(false);
      flag.hidden = !(!empty(roO[key]) && empty(en && en[key]));
    }
    var cRo = control(type, roO[key], lid, function (v) { roO[key] = v; mark(); changed(); }, "ro");
    var cEn = control(type, (getEn(false) || {})[key], eid, function (v) {
      var en = getEn(true);
      if (empty(v)) delete en[key]; else en[key] = v;
      mark(); changed();
    }, "en");
    mark();
    add(wrap, [h("p", { class: "flabel", text: label }),
      h("div", { class: "pair" },
        h("div", {}, h("label", { for: lid, class: "lang" }, h("abbr", { title: "Română" }, "RO")), cRo),
        h("div", {}, h("label", { for: eid, class: "lang" }, h("abbr", { title: "English" }, "EN"), " ", flag), cEn))]);
    return wrap;
  }

  /* The Europass PDF, one per language. An uploaded file is public at once, even before saving: the reminder comes first. */
  function europassField(f, roO, getEn) {
    var key = f[0], box = h("div", { class: "field eu" }, h("p", { class: "flabel", text: f[1] }),
      h("p", { class: "small muted" }, "Opțional. Îl faci pe ", h("a", { href: "https://europass.europa.eu/ro", target: "_blank", rel: "noopener noreferrer" }, "site-ul oficial Europass"),
        " și încarci aici PDF-ul. Cu el, butonul „Descarcă CV” de pe site arată două variante: CV-ul tău (recomandat) și Europass. Fără el, descarcă direct CV-ul tău."));
    [["Română", function () { return roO; }], ["Engleză", getEn]].forEach(function (l) {
      var line = h("div", { class: "eu-line" }), note = "";
      function set(p) {
        var o = l[1](true);
        if (p) o[key] = p; else delete o[key];
        note = p ? "" : "Dispare din buton după „Salvează”. PDF-ul rămâne public până îl ștergi din „Fișiere”.";
        changed(); draw();
      }
      function draw() {
        var cur = (l[1](false) || {})[key];
        clear(line);
        add(line, [h("div", {}, h("strong", { text: l[0] }), " ", cur ? h("a", { class: "small", href: fileSrc(cur), target: "_blank", rel: "noopener" }, String(cur).split("/").pop()) : h("span", { class: "small muted", text: "niciun fișier" })),
          h("div", { class: "row-btns" },
            uploadButton("pdf", false, function (r) { set(r[0].path); }, cur ? "Înlocuiește" : "Încarcă", europassReminder),
            cur ? h("button", { type: "button", class: "btn small-btn", "aria-label": "Scoate fișierul Europass, " + l[0], onclick: function () { set(""); } }, "Scoate") : null),
          note ? h("p", { class: "small muted eu-note", role: "status", text: note }) : null]);
      }
      draw(); box.appendChild(line);
    });
    return box;
  }
  function europassReminder() {
    return dialog("Înainte să încarci", [h("p", { text: "Fișierul devine public imediat ce îl încarci: oricine îl poate descărca. Deschide PDF-ul și verifică să nu conțină:" }),
      h("ul", { class: "changes" }, ["data nașterii", "adresa de acasă", "naționalitatea", "telefonul privat"].map(function (x) { return h("li", { text: x }); })),
      h("p", { class: "small muted", text: "Dacă apar, scoate-le pe site-ul Europass și descarcă din nou PDF-ul." })],
      [{ label: "Anulează", value: false }, { label: "Am verificat, aleg PDF-ul", value: true, primary: true }]);
  }

  function galleryField(f, roO) {
    var key = f[0];
    if (!Array.isArray(roO[key])) roO[key] = [];
    var list = roO[key];
    var wrap = h("div", { class: "field" }, h("p", { class: "flabel", text: f[1] }));
    var grid = h("ol", { class: "gal" });
    function draw() {
      clear(grid);
      list.forEach(function (p, i) {
        grid.appendChild(h("li", { class: "gal-item" }, mediaPreview("img", p) || h("span", { class: "thumb" }),
          h("span", { class: "small muted gal-name", text: String(p).split("/").pop() }),
          h("div", { class: "row-btns" },
            h("button", { type: "button", class: "icon-btn", "aria-label": "Mută mai devreme: " + p, disabled: i === 0, onclick: function () { list.splice(i - 1, 0, list.splice(i, 1)[0]); changed(); draw(); } }, "←"),
            h("button", { type: "button", class: "icon-btn", "aria-label": "Mută mai târziu: " + p, disabled: i === list.length - 1, onclick: function () { list.splice(i + 1, 0, list.splice(i, 1)[0]); changed(); draw(); } }, "→"),
            h("button", { type: "button", class: "icon-btn", "aria-label": "Scoate din galerie: " + p, onclick: function () { list.splice(i, 1); changed(); draw(); } }, "✕"))));
      });
      if (!list.length) grid.appendChild(h("li", { class: "muted small", text: "Nicio captură încă." }));
    }
    draw();
    add(wrap, [grid, h("div", { class: "row-btns" },
      uploadButton("img", true, function (r) { r.forEach(function (x) { list.push(x.path); }); changed(); draw(); }, "Încarcă capturi"),
      h("button", { type: "button", class: "btn small-btn", onclick: function () { pickFile("img").then(function (p) { if (p) { list.push(p); changed(); draw(); } }); } }, "Alege din fișiere"))]);
    return wrap;
  }

  /* ------------------------------------------------------------ content: lists (order, hide, featured, add, delete) keep RO + EN aligned */
  function listOps(k, getRo, getEn, redraw) {
    return {
      move: function (i, j) {
        var ro = getRo(), en = getEn();
        if (j < 0 || j >= ro.length || i === j) return;
        ro.splice(j, 0, ro.splice(i, 1)[0]);
        en.splice(j, 0, en.splice(i, 1)[0]);
        changed(); redraw(j);
      },
      add: function (tpl) {
        var ro = getRo(), en = getEn();
        ro.push(JSON.parse(JSON.stringify(tpl))); en.push({});
        changed(); redraw(ro.length - 1, true);
      },
      remove: function (i, name) {
        confirmBox("Ștergi „" + (name || "elementul") + "”?", "Se șterge și traducerea lui în engleză. Poți reveni oricând din Istoric, după salvare.", "Șterge", true).then(function (ok) {
          if (!ok) return;
          getRo().splice(i, 1); getEn().splice(i, 1);
          changed(); redraw(Math.max(0, i - 1));
        });
      }
    };
  }

  function listSection(sec, body) {
    var k = sec.k;
    function getRo() { return roList(k); }
    function getEn() { return enList(k, roList(k).length); }
    var host = h("div", { class: "items" });
    var ops = listOps(k, getRo, getEn, draw);
    var dragFrom = null;
    function draw(focusIndex, openIt) {
      var ro = getRo(); getEn();
      clear(host);
      ro.forEach(function (it, i) {
        var en = function (create) { var a = getEn(); return a[i] || (create ? (a[i] = {}) : null); };
        var name = String(it[sec.title] || "").trim() || "(fără nume)";
        var miss = missingIn(it, getEn()[i], sec.fields);
        var openKey = k + ":" + i;
        var det = h("details", { class: "item card" + (it.hidden === true ? " is-hidden" : ""), open: !!S.open[openKey] || (openIt && i === focusIndex) });
        det.addEventListener("toggle", function () { S.open[openKey] = det.open; });
        var handle = h("span", { class: "drag", "aria-hidden": "true", title: "Trage pentru a muta", draggable: "true" }, "⠿");
        handle.addEventListener("dragstart", function (e) { dragFrom = i; det.classList.add("dragging"); e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); e.dataTransfer.setDragImage(det, 20, 20); });
        handle.addEventListener("dragend", function () { det.classList.remove("dragging"); dragFrom = null; });
        det.addEventListener("dragover", function (e) { if (dragFrom !== null) { e.preventDefault(); det.classList.add("drop"); } });
        det.addEventListener("dragleave", function () { det.classList.remove("drop"); });
        det.addEventListener("drop", function (e) { e.preventDefault(); det.classList.remove("drop"); var f = dragFrom; dragFrom = null; if (f !== null) ops.move(f, i); });
        var badges = h("span", { class: "badges" },
          it.hidden === true ? h("span", { class: "badge", text: "ascuns" }) : null,
          sec.project && it.featured === true ? h("span", { class: "badge accent", text: "în față" }) : null,
          miss ? h("span", { class: "badge warn", text: miss + " fără traducere" }) : null);
        var thumb = sec.project ? (mediaPreview("img", it.image || (Array.isArray(it.gallery) && it.gallery[0])) || h("span", { class: "thumb" })) : null;
        var sum = h("summary", {}, handle, thumb,
          h("span", { class: "sum-t" }, h("strong", { text: name }), sec.sub && it[sec.sub] ? h("span", { class: "muted small", text: String(it[sec.sub]) }) : null), badges);
        var tools = h("div", { class: "row-btns tools" },
          h("button", { type: "button", class: "btn small-btn", "aria-label": "Mută mai sus: " + name, disabled: i === 0, onclick: function () { ops.move(i, i - 1); } }, "↑ Sus"),
          h("button", { type: "button", class: "btn small-btn", "aria-label": "Mută mai jos: " + name, disabled: i === ro.length - 1, onclick: function () { ops.move(i, i + 1); } }, "↓ Jos"),
          sec.hide ? h("button", { type: "button", class: "btn small-btn", "aria-pressed": it.hidden === true ? "true" : "false", onclick: function () {
            if (it.hidden === true) delete it.hidden; else it.hidden = true;
            if (it.hidden && it.featured) it.featured = false;
            changed(); draw(i);
          } }, it.hidden === true ? "Arată pe site" : "Ascunde de pe site") : null,
          sec.project ? h("button", { type: "button", class: "btn small-btn", "aria-pressed": it.featured === true ? "true" : "false", onclick: function () {
            var on = it.featured !== true;
            ro.forEach(function (p) { p.featured = false; });
            it.featured = on; if (on && it.hidden === true) delete it.hidden;
            changed(); draw(i);
          } }, it.featured === true ? "Nu mai e în față" : "Pune în față") : null,
          h("button", { type: "button", class: "btn small-btn danger", onclick: function () { ops.remove(i, name); } }, "Șterge"));
        var fields = h("div", { class: "fields" });
        sec.fields.forEach(function (f) { fields.appendChild(field(f, it, en)); });
        if (sec.project) fields.appendChild(h("p", { class: "small muted", text: "Primul cadru al clipului (poster) e imaginea .webp cu același nume ca clipul." }));
        add(det, [sum, h("div", { class: "item-body" }, tools, fields)]);
        host.appendChild(det);
      });
      if (!ro.length) host.appendChild(h("p", { class: "muted", text: "Nimic încă." }));
      if (focusIndex != null && host.children[focusIndex]) { var s = host.children[focusIndex].querySelector("summary"); if (s) s.focus(); }
    }
    draw();
    add(body, [host, h("button", { type: "button", class: "btn", onclick: function () { ops.add(sec.tpl); } }, "+ Adaugă")]);
  }

  function approachSection(body) {
    var a = approachRo();
    var hidden = h("input", { type: "checkbox", id: uid(), checked: a.hidden === true });
    hidden.addEventListener("change", function () { if (hidden.checked) a.hidden = true; else a.hidden = false; changed(); });
    add(body, h("label", { class: "check", for: hidden.id }, hidden, h("span", { text: "Ascunsă (se vede doar pe husanudaniel.ro/?preview)" })));
    var enA = function (create) { return create ? approachEn() : S.en.approach || null; };
    body.appendChild(field(["title", "Titlu", "t", 1], a, enA));
    body.appendChild(field(["intro", "Introducere", "ta", 1], a, enA));
    var host = h("div", { class: "items" });
    var ops = listOps("approach", function () { return approachRo().steps; }, function () { return approachEn().steps; }, draw);
    function draw(focusIndex, openIt) {
      clear(host);
      a.steps.forEach(function (st, i) {
        var en = function () { return approachEn().steps[i]; };
        var openKey = "approach:" + i;
        var det = h("details", { class: "item card", open: !!S.open[openKey] || (openIt && i === focusIndex) });
        det.addEventListener("toggle", function () { S.open[openKey] = det.open; });
        var miss = missingIn(st, (S.en.approach && S.en.approach.steps || [])[i], STEP_FIELDS);
        add(det, [h("summary", {}, h("span", { class: "sum-t" }, h("strong", { text: "Pasul " + (i + 1) + ": " + (st.title || "") })),
          h("span", { class: "badges" }, miss ? h("span", { class: "badge warn", text: miss + " fără traducere" }) : null)),
          h("div", { class: "item-body" },
            h("div", { class: "row-btns tools" },
              h("button", { type: "button", class: "btn small-btn", disabled: i === 0, "aria-label": "Mută mai sus pasul " + (i + 1), onclick: function () { ops.move(i, i - 1); } }, "↑ Sus"),
              h("button", { type: "button", class: "btn small-btn", disabled: i === a.steps.length - 1, "aria-label": "Mută mai jos pasul " + (i + 1), onclick: function () { ops.move(i, i + 1); } }, "↓ Jos"),
              h("button", { type: "button", class: "btn small-btn danger", onclick: function () { ops.remove(i, "Pasul " + (i + 1)); } }, "Șterge")),
            h("div", { class: "fields" }, STEP_FIELDS.map(function (f) { return field(f, st, en); })))]);
        host.appendChild(det);
      });
    }
    draw();
    add(body, [h("p", { class: "flabel", text: "Pași" }), host, h("button", { type: "button", class: "btn", onclick: function () { ops.add({ title: "", text: "", example: "" }); } }, "+ Adaugă pas")]);
  }

  /* ------------------------------------------------------------ content tab */
  var saveBar;
  function contentTab() {
    main.appendChild(h("div", { class: "page-head" }, h("h1", { class: "page-t", text: "Conținut" }),
      h("div", { class: "row-btns" }, h("button", { type: "button", class: "btn small-btn", onclick: function () { go("recomandari"); } }, "Recomandări"),
        h("button", { type: "button", class: "btn small-btn", onclick: function () { go("istoric"); } }, "Istoric"))));
    var holder = h("div", { class: "sections" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(holder);
    (S.ro ? Promise.resolve({ ok: true, cached: true }) : api("content")).then(function (j) {
      if (!j.ok) { clear(holder).appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      if (!j.cached) {
        loadData(j);
        var d = readDraft();
        if (d) { S.ro = d.ro; S.en = d.en; S.base = d.base; S.dirty = true; S.restored = d.at; }
      }
      drawContent(holder);
    });
  }

  function loadData(j) {
    S.ro = JSON.parse(j.ro); S.en = JSON.parse(j.en); S.base = j.version; S.dirty = false; S.restored = 0;
    if (j.site) S.site = j.site;
  }

  function discard() {
    confirmBox("Renunți la modificările nesalvate?", "Rămâne ce e acum pe site.", "Renunță", true).then(function (ok) {
      if (!ok) return;
      dropDraft(); S.ro = null; S.dirty = false; S.restored = 0; go("continut");
    });
  }

  function place() { return (S.site || {}).test ? "adresa de test" : "site"; }

  function pdfLine() {
    var p = (S.site || {}).pdf || {};
    var from = p.built ? " Ultima refacere: " + fmtDate(p.built) + "." : "";
    if (p.current) return "PDF-urile (CV, portofoliu) și paginile proiectelor sunt la zi." + from;
    if (p.follows) return "PDF-urile (CV, portofoliu) și paginile proiectelor sunt încă din versiunea dinainte. Se refac singure, de obicei în cel mult două ore." + from;
    return "PDF-urile (CV, portofoliu) și paginile proiectelor nu urmează încă ce salvezi aici; vor începe la mutarea site-ului." + from;
  }

  function drawContent(holder) {
    clear(holder);
    if (S.restored) holder.appendChild(h("div", { class: "note card", role: "status" },
      h("p", { text: "Am păstrat modificările nesalvate din " + fmtDate(S.restored / 1000) + "." }),
      h("button", { type: "button", class: "btn small-btn", onclick: discard }, "Renunță la ele")));
    holder.appendChild(h("p", { class: "muted small", id: "pdf-line", text: pdfLine() }));
    holder.appendChild(h("p", { class: "muted small", text: "Fiecare text are două câmpuri: română (RO) și engleză (EN). Ordinea, ascunderea și ștergerea se aplică în ambele limbi deodată." }));
    SECTIONS.forEach(function (sec) {
      var det = h("details", { class: "section card", open: !!S.open["sec:" + sec.k] });
      det.addEventListener("toggle", function () { S.open["sec:" + sec.k] = det.open; });
      var body = h("div", { class: "sec-body" });
      add(det, [h("summary", {}, h("h2", { text: sec.label })), body]);
      if (sec.type === "obj") {
        if (!isObj(S.ro[sec.k])) S.ro[sec.k] = {};
        var roO = S.ro[sec.k];
        sec.fields.forEach(function (f) { body.appendChild(field(f, roO, function (create) { return create ? enObj(sec.k) : (isObj(S.en[sec.k]) ? S.en[sec.k] : null); })); });
      } else if (sec.type === "str") {
        body.appendChild(field(sec.field, S.ro, function () { return S.en; }));
      } else if (sec.type === "list") listSection(sec, body);
      else if (sec.type === "approach") approachSection(body);
      holder.appendChild(det);
    });
    saveBar = h("div", { class: "savebar card", role: "region", "aria-label": "Salvare" });
    holder.appendChild(saveBar);
    updateSaveBar();
  }

  function updateSaveBar() {
    if (!saveBar || !document.body.contains(saveBar)) return;
    clear(saveBar);
    var miss = missingCount();
    add(saveBar, [h("p", { class: "sb-text", "aria-live": "polite" },
      h("strong", { text: S.dirty ? "Modificări nesalvate" : "Totul e salvat" }),
      miss ? h("span", { class: "muted small", text: " · " + miss + " " + (miss === 1 ? "text fără traducere" : "texte fără traducere") }) : null),
      h("div", { class: "row-btns" },
        S.dirty ? h("button", { type: "button", class: "btn", onclick: discard }, "Renunță") : null,
        h("button", { type: "button", class: "btn", onclick: preview }, "Previzualizează"),
        h("button", { type: "button", class: "btn primary", disabled: !S.dirty, onclick: function () { save(false); } }, "Salvează"))]);
  }

  function texts() { return { ro: JSON.stringify(S.ro, null, 2) + "\n", en: JSON.stringify(S.en, null, 2) + "\n" }; }

  function save() {
    if (S.saving) return;
    var t = texts(); S.saving = true;
    var btn = saveBar && saveBar.querySelector(".primary"); if (btn) btn.disabled = true;
    api("content-save", { ro: t.ro, en: t.en, base: S.base }).then(function (j) {
      S.saving = false;
      if (j.ok) {
        var now = texts();   // what was typed while the save was on its way stays unsaved
        S.base = j.version; S.dirty = now.ro !== t.ro || now.en !== t.en; S.restored = 0;
        if (j.site) S.site = j.site;
        if (S.dirty) writeDraft(); else dropDraft();
        var n = document.querySelector(".note"); if (n) n.remove();
        var l = document.getElementById("pdf-line"); if (l) l.textContent = pdfLine();
        updateSaveBar(); toast(j.code === "nochange" ? "Nu era nimic de salvat." : "Salvat. E deja pe " + place() + ".");
        return;
      }
      writeDraft();
      if (j.code === "conflict") return conflict(j);
      updateSaveBar(); if (S.csrf) toast(msg(j), true);
    });
  }

  var LABELS = {}; SECTIONS.forEach(function (s) { LABELS[s.k] = s.label; });
  function conflict(j) {
    var ul = h("ul", { class: "changes" }), c = j.changes || {};
    [["ro", "română"], ["en", "engleză"]].forEach(function (l) {
      (c[l[0]] || []).forEach(function (x) {
        var more = [];
        if (x.changed) more.push(x.changed + (x.changed === 1 ? " element modificat" : " elemente modificate"));
        if (x.before !== x.after) more.push("de la " + x.before + " la " + x.after + " elemente");
        ul.appendChild(h("li", { text: (LABELS[x.section] || x.section) + " (" + l[1] + ")" + (more.length ? " – " + more.join(", ") : "") }));
      });
    });
    if (!ul.children.length) ul.appendChild(h("li", { text: c.known ? "doar felul în care e scris fișierul" : "nu mai știu ce anume, versiunea de la care ai pornit nu e în istoric" }));
    dialog("Între timp, conținutul a fost modificat în altă parte",
      [h("p", { text: "Nu am salvat nimic, ca să nu se piardă modificările celuilalt. S-a schimbat:" }), ul,
        h("p", { class: "muted small", text: "Poți încărca versiunea nouă (pierzi ce ai schimbat aici) sau poți salva peste ea ce ai scris tu. Cealaltă versiune rămâne în Istoric." })],
      [{ label: "Anulează", value: null }, { label: "Încarcă versiunea nouă", value: "reload" }, { label: "Salvează peste", value: "over", danger: true }]).then(function (v) {
      if (v === "reload") { dropDraft(); loadData(j.current); go("continut"); toast("Am încărcat versiunea nouă."); }
      else if (v === "over") { S.base = j.current.version; save(); }
      else updateSaveBar();
    });
  }

  /* ------------------------------------------------------------ preview: the real site in a frame, fed with the unsaved data */
  function preview() {
    var opt = { w: matchMedia("(max-width: 700px)").matches ? 390 : 1360, lang: "ro", theme: document.documentElement.getAttribute("data-theme") || "light" };
    var frame = h("iframe", { class: "pv-frame", title: "Previzualizare site" });
    var stage = h("div", { class: "pv-stage" }, frame);
    var bar = h("div", { class: "pv-bar", role: "toolbar", "aria-label": "Opțiuni previzualizare" });
    var d = h("dialog", { class: "pv", "aria-label": "Previzualizare" }, bar, stage);
    function seg(name, items, key) {
      return h("div", { class: "seg", role: "group", "aria-label": name }, items.map(function (it) {
        return h("button", { type: "button", "aria-pressed": opt[key] === it[0] ? "true" : "false", onclick: function () { opt[key] = it[0]; draw(); } }, it[1]);
      }));
    }
    function fit() {
      var avail = stage.clientWidth - 16, sc = Math.min(1, avail / opt.w);
      frame.style.width = opt.w + "px"; frame.style.height = Math.round((stage.clientHeight - 16) / sc) + "px";
      frame.style.transform = "scale(" + sc + ")";
    }
    function draw() {
      clear(bar);
      add(bar, [seg("Lățime", [[390, "Telefon"], [1360, "Calculator"]], "w"), seg("Limba", [["ro", "RO"], ["en", "EN"]], "lang"),
        seg("Temă", [["light", "Luminos"], ["dark", "Întunecat"]], "theme"),
        h("span", { class: "muted small pv-note", text: S.dirty ? "cu modificările nesalvate" : "versiunea salvată" }),
        h("button", { type: "button", class: "btn small-btn", onclick: function () { d.close(); } }, "Închide")]);
      frame.src = "/?panou-preview&lang=" + opt.lang + "&theme=" + opt.theme + "&t=" + Date.now();
      requestAnimationFrame(fit);
    }
    function onMsg(e) {
      if (e.origin !== location.origin || e.source !== frame.contentWindow || !e.data || e.data.type !== "panou-ready") return;
      var t = texts();
      frame.contentWindow.postMessage({ type: "panou-data", ro: JSON.parse(t.ro), en: JSON.parse(t.en) }, location.origin);
    }
    window.addEventListener("message", onMsg);
    window.addEventListener("resize", fit);
    d.addEventListener("close", function () { window.removeEventListener("message", onMsg); window.removeEventListener("resize", fit); d.remove(); });
    document.body.appendChild(d); d.showModal(); draw();
  }

  /* ------------------------------------------------------------ history */
  function historyTab() {
    main.appendChild(h("div", { class: "page-head" }, h("h1", { class: "page-t", text: "Istoric" }),
      h("button", { type: "button", class: "btn small-btn", onclick: function () { go("continut"); } }, "← Conținut")));
    main.appendChild(h("p", { class: "muted small", text: "Versiunile conținutului (română + engleză). Revenirea face o salvare nouă; nimic nu se pierde." }));
    var box = h("div", { class: "card list" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    api("history").then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      if (!j.versions.length) { box.appendChild(h("p", { class: "muted", text: "Istoricul începe la prima salvare din panou." })); return; }
      var cur = j.versions.filter(function (v) { return v.version === j.current; })[0];
      box.appendChild(h("ul", { class: "rows" }, j.versions.map(function (v) {
        return h("li", { class: "row" },
          h("div", {}, h("strong", { text: fmtDate(v.at) }), v === cur ? h("span", { class: "badge accent", text: "pe site acum" }) : null, h("p", { class: "small muted", text: v.note })),
          v.version === j.current ? null : h("button", { type: "button", class: "btn small-btn", "aria-label": "Revino la versiunea din " + fmtDate(v.at), onclick: function () {
            if (S.dirty || readDraft()) { toast("Salvează sau renunță întâi la modificările din Conținut.", true); return; }
            confirmBox("Revii la versiunea din " + fmtDate(v.at) + "?", "Conținutul (română și engleză) devine cel de atunci, imediat. Poți reveni oricând.", "Revino").then(function (ok) {
              if (!ok) return;
              api("restore", { id: v.id, base: j.current }).then(function (r) {
                if (!r.ok) { toast(msg(r), true); if (r.code === "moved") go("istoric"); return; }
                S.ro = null; S.media = null; go("istoric");
                if (r.missing.length) toast("Am revenit, dar lipsesc fișiere șterse demult: " + r.missing.join(", "), true); else toast("Am revenit. E deja pe " + place() + ".");
              });
            });
          } }, "Revino la aceasta"));
      })));
    });
  }

  /* ------------------------------------------------------------ uploads (the server checks the real content; images become WebP) */
  var ACCEPT = { img: "image/jpeg,image/png,image/webp,image/gif", mp4: "video/mp4", pdf: "application/pdf", any: "image/jpeg,image/png,image/webp,image/gif,video/mp4,application/pdf" };
  var UPMSG = { "bad-file": "Fișierul nu e o imagine, un clip MP4 sau un PDF adevărat.", "too-large": "Fișierul e prea mare (imagini până la 20 MB, clipuri 25 MB, PDF 15 MB).", "no-gd": "Serverului îi lipsește prelucrarea imaginilor (GD)." };
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }

  function sendFile(blob, name, posterFor) {
    var hd = { "X-CSRF": S.csrf, "X-Name": encodeURIComponent(name || "fisier"), "Content-Type": blob.type || "application/octet-stream" };
    if (posterFor) hd["X-Poster-For"] = posterFor;
    return fetch("/panou/?a=upload", { method: "POST", credentials: "same-origin", headers: hd, body: blob }).then(function (r) {
      return r.json().catch(function () { return { ok: false, code: "http-" + r.status }; }).then(function (j) {
        if (r.status === 401 && j.code === "login" && S.csrf) loggedOut("Sesiunea a expirat. Te rog să intri din nou.");
        return j;
      });
    }, function () { return { ok: false, code: "network" }; });
  }

  /* the first frame of a clip, as the site's poster (clip.mp4 → clip.webp); drawn here, re-encoded by the server */
  function posterOf(file) {
    return new Promise(function (resolve) {
      var url = URL.createObjectURL(file), v = document.createElement("video"), done = false;
      function end(b) { if (done) return; done = true; URL.revokeObjectURL(url); resolve(b); }
      v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
      v.addEventListener("loadeddata", function () { try { v.currentTime = 0.05; } catch (e) { end(null); } });
      v.addEventListener("seeked", function () {
        var c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
        try { c.getContext("2d").drawImage(v, 0, 0); c.toBlob(function (b) { end(b); }, "image/webp", 0.85); } catch (e) { end(null); }
      });
      v.addEventListener("error", function () { end(null); });
      setTimeout(function () { end(null); }, 15000);
    });
  }

  function uploadFiles(files) {
    var out = [], list = [].slice.call(files);
    function next(i) {
      if (i >= list.length) return Promise.resolve(out);
      var f = list[i];
      toast("Se încarcă " + (list.length > 1 ? (i + 1) + " din " + list.length + ": " : "") + f.name + "…");
      return sendFile(f, f.name).then(function (r) {
        if (!r.ok) { toast(f.name + ": " + (UPMSG[r.code] || msg(r)), true); return next(i + 1); }
        out.push(r);
        if (r.kind !== "video") return next(i + 1);
        if (r.heavy) toast("Clipul are " + fmtSize(r.size) + ". Pe site, ideal e sub 600 KB.", true);
        return posterOf(f).then(function (b) {
          if (!b) { toast("Nu am putut face primul cadru al clipului. Încarcă-l separat, cu același nume (.webp).", true); return; }
          return sendFile(b, "poster", r.path).then(function (p) { if (!p.ok) toast("Primul cadru: " + (UPMSG[p.code] || msg(p)), true); });
        }).then(function () { return next(i + 1); });
      });
    }
    return next(0).then(function (r) { if (r.length) toast(r.length === 1 ? "Încărcat." : "Încărcate: " + r.length + "."); return r; });
  }

  /* first: optional question before the file is chosen; resolves to true to go on */
  function uploadButton(type, multiple, done, label, first) {
    var id = uid();
    var inp = h("input", { id: id, type: "file", class: "sr", accept: ACCEPT[type] || ACCEPT.any, multiple: multiple || null, tabindex: "-1" });
    var btn = h("button", { type: "button", class: "btn small-btn", onclick: function () { if (first) first().then(function (ok) { if (ok) inp.click(); }); else inp.click(); } }, label || "Încarcă");
    inp.addEventListener("change", function () {
      if (!inp.files.length) return;
      btn.disabled = true;
      uploadFiles(inp.files).then(function (r) { btn.disabled = false; inp.value = ""; if (r.length) { S.media = null; done(r); } });
    });
    return h("span", {}, inp, btn);
  }

  function kindOf(p) { return /\.mp4$/.test(p) ? "mp4" : /\.pdf$/.test(p) ? "pdf" : "img"; }

  function loadMedia(force) {
    if (S.media && !force) return Promise.resolve({ ok: true, files: S.media });
    return api("media").then(function (j) { if (j.ok) S.media = j.files; return j; });
  }

  /* choose an existing upload of the right kind */
  function pickFile(type) {
    return loadMedia().then(function (j) {
      if (!j.ok) { toast(msg(j), true); return null; }
      var files = j.files.filter(function (f) { return kindOf(f.path) === type && !(type === "img" && /\.webp$/.test(f.path) && j.files.some(function (v) { return v.path === f.path.replace(/\.webp$/, ".mp4"); })); });
      var chosen = null, d;
      var grid = h("ul", { class: "lib pickgrid" }, files.map(function (f) {
        return h("li", {}, h("button", { type: "button", class: "lib-item", onclick: function () { chosen = f.path; d.close(); } },
          type === "pdf" ? h("span", { class: "thumb pdf", text: "PDF" }) : mediaPreview(type, f.path),
          h("span", { class: "small gal-name", text: f.path.split("/").pop() })));
      }));
      if (!files.length) grid.appendChild(h("li", { class: "muted", text: "Niciun fișier de acest fel. Folosește „Încarcă”." }));
      var p = dialog("Alege un fișier", grid, [{ label: "Anulează", value: null }]);
      d = document.querySelector("dialog[open]"); d.classList.add("wide-dlg");
      return p.then(function () { return chosen; });
    });
  }

  /* ------------------------------------------------------------ Fișiere: the library */
  function filesTab() {
    var filter = S.fileFilter || "all";
    var head = h("div", { class: "page-head" }, h("h1", { class: "page-t", text: "Fișiere" }),
      uploadButton("any", true, function () { go("fisiere"); }, "Încarcă"));
    main.appendChild(head);
    main.appendChild(h("p", { class: "muted small", text: "Imaginile se micșorează și se salvează ca WebP. La un clip MP4 se face singur și primul cadru. Un fișier se poate șterge doar dacă nu e folosit nicăieri." }));
    var seg = h("div", { class: "seg", role: "group", "aria-label": "Arată" });
    [["all", "Toate"], ["img", "Imagini"], ["mp4", "Clipuri"], ["pdf", "PDF"]].forEach(function (x) {
      seg.appendChild(h("button", { type: "button", "aria-pressed": filter === x[0] ? "true" : "false", onclick: function () { S.fileFilter = x[0]; go("fisiere"); } }, x[1]));
    });
    main.appendChild(seg);
    var box = h("div", {}, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    loadMedia(true).then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      var files = j.files.filter(function (f) { return filter === "all" || kindOf(f.path) === filter; });
      var total = j.files.reduce(function (a, f) { return a + f.size; }, 0);
      box.appendChild(h("p", { class: "small muted", text: j.files.length + " fișiere · " + fmtSize(total) }));
      var ul = h("ul", { class: "lib" });
      files.forEach(function (f) {
        var k = kindOf(f.path), name = f.path.split("/").pop();
        ul.appendChild(h("li", { class: "lib-card card" },
          k === "pdf" ? h("span", { class: "thumb pdf", text: "PDF" }) : mediaPreview(k, f.path),
          h("div", { class: "lib-info" }, h("strong", { class: "gal-name", text: name }),
            h("span", { class: "small muted", text: fmtSize(f.size) }),
            f.used.length ? h("ul", { class: "used small" }, f.used.map(function (u) { return h("li", { text: u }); }))
              : h("span", { class: "badge warn", text: "nefolosit" })),
          h("div", { class: "row-btns" },
            h("a", { class: "btn small-btn", href: fileSrc(f.path), target: "_blank", rel: "noopener" }, "Deschide"),
            h("button", { type: "button", class: "btn small-btn danger", disabled: f.used.length ? true : null,
              title: f.used.length ? "E folosit: scoate-l întâi din conținut" : null, onclick: function () {
                confirmBox("Ștergi " + name + "?", "Fișierul dispare de pe site. Dacă revii din Istoric la o versiune care îl folosea, se întoarce singur (timp de 90 de zile).", "Șterge", true).then(function (ok) {
                  if (!ok) return;
                  api("media-delete", { path: f.path }).then(function (r) {
                    if (!r.ok) { toast(r.code === "in-use" ? "E folosit în: " + (r.used || []).join(", ") : msg(r), true); return; }
                    S.media = null; toast("Șters."); go("fisiere");
                  });
                });
              } }, "Șterge"))));
      });
      if (!files.length) ul.appendChild(h("li", { class: "muted", text: "Nimic aici." }));
      box.appendChild(ul);
    });
  }

  /* ------------------------------------------------------------ Mesaje: what came through the site's form */
  function messagesTab() {
    var box = S.box || "inbox";
    main.appendChild(h("h1", { class: "page-t", text: "Mesaje" }));
    var seg = h("div", { class: "seg", role: "group", "aria-label": "Dosar" });
    [["inbox", "Primite"], ["archive", "Arhivă"]].forEach(function (x) {
      seg.appendChild(h("button", { type: "button", "aria-pressed": box === x[0] ? "true" : "false", onclick: function () { S.box = x[0]; S.page = 0; go("mesaje"); } }, x[1]));
    });
    main.appendChild(seg);
    var list = h("div", { class: "msgs" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(list);
    api("messages", { box: box, page: S.page || 0 }).then(function (j) {
      clear(list);
      if (!j.ok) { list.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      setUnread(j.unread);
      if (!j.messages.length) list.appendChild(h("p", { class: "muted", text: box === "archive" ? "Arhiva e goală." : "Niciun mesaj încă. Mesajele din formularul de pe site apar aici." }));
      j.messages.forEach(function (m) {
        var isNew = m.status === "new";
        var det = h("details", { class: "item card msg" + (isNew ? " new" : "") });
        var act = function (a, body, note) {
          return api(a, body).then(function (r) { if (!r.ok) { toast(msg(r), true); return; } setUnread(r.unread); if (note) toast(note); go("mesaje"); });
        };
        det.addEventListener("toggle", function () {
          if (det.open && m.status === "new") { m.status = "read"; det.classList.remove("new"); var nb = det.querySelector(".badge.accent"); if (nb) nb.remove(); api("message-set", { id: m.id, status: "read" }).then(function (r) { if (r.ok) setUnread(r.unread); }); }
        });
        add(det, [h("summary", {}, h("span", { class: "sum-t" }, h("strong", { text: m.name }), h("span", { class: "muted small", text: fmtDate(m.at) + " · " + m.body.slice(0, 80) })),
          h("span", { class: "badges" }, m.mailed ? null : h("span", { class: "badge warn", text: "fără email" }), isNew ? h("span", { class: "badge accent", text: "nou" }) : null)),
          h("div", { class: "item-body" },
            h("p", { class: "small" }, h("a", { href: "mailto:" + encodeURIComponent(m.email).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("Re: mesajul de pe husanudaniel.ro") }, m.email),
              " · pagina în " + (m.lang === "en" ? "engleză" : "română")),
            m.mailed ? null : h("p", { class: "small muted", text: "Anunțul pe email nu a plecat pentru acest mesaj. Îl ai doar aici." }),
            h("p", { class: "msg-body", text: m.body }),
            h("div", { class: "row-btns" },
              h("a", { class: "btn small-btn primary", href: "mailto:" + encodeURIComponent(m.email).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("Re: mesajul de pe husanudaniel.ro") }, "Răspunde"),
              m.status === "archived" ? h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "read" }, "Mutat înapoi."); } }, "Mută la Primite")
                : h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "archived" }, "Arhivat."); } }, "Arhivează"),
              m.status !== "archived" ? h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "new" }); } }, "Marchează necitit") : null,
              h("button", { type: "button", class: "btn small-btn danger", onclick: function () {
                confirmBox("Ștergi mesajul de la " + m.name + "?", m.mailed ? "Se șterge definitiv din panou. Emailul primit rămâne în căsuța ta." : "Se șterge definitiv. Acest mesaj nu a ajuns și pe email.", "Șterge", true).then(function (ok) { if (ok) act("message-delete", { id: m.id }, "Șters."); });
              } }, "Șterge")))]);
        list.appendChild(det);
      });
      if (S.page || j.more) list.appendChild(h("div", { class: "row-btns" },
        S.page ? h("button", { type: "button", class: "btn small-btn", onclick: function () { S.page--; go("mesaje"); } }, "← Mai noi") : null,
        j.more ? h("button", { type: "button", class: "btn small-btn", onclick: function () { S.page = (S.page || 0) + 1; go("mesaje"); } }, "Mai vechi →") : null));
    });
  }

  /* ------------------------------------------------------------ Recomandări: personal links, what clients wrote, approval */
  function recTab() {
    main.appendChild(h("div", { class: "page-head" }, h("h1", { class: "page-t", text: "Recomandări" }),
      h("button", { type: "button", class: "btn small-btn", onclick: function () { go("continut"); } }, "← Conținut")));
    main.appendChild(h("section", { class: "card pad" }, h("h2", { text: "Cere o recomandare" }),
      h("p", { class: "muted small", text: "Faci un link personal și îl trimiți clientului. Merge o singură dată. Ce scrie apare pe site doar după ce aprobi." }),
      h("button", { type: "button", class: "btn primary", onclick: newInvite }, "Fă un link")));
    var box = h("div", { class: "msgs" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    api("recommendations").then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      j.items.forEach(function (r) {
        var wait = r.status === "waiting";
        box.appendChild(h("section", { class: "card pad rec" },
          h("div", { class: "badges rec-b" }, h("span", { class: "badge " + (wait ? "warn" : "accent"), text: wait ? "în așteptare" : "pe site" }), h("span", { class: "badge", text: r.lang === "en" ? "scrisă în engleză" : "scrisă în română" })),
          h("p", { class: "msg-body", text: r.quote }),
          h("p", {}, h("strong", { text: r.name }), h("span", { class: "muted", text: [r.role, r.company].filter(Boolean).map(function (x) { return " · " + x; }).join("") })),
          h("details", { class: "small muted" }, h("summary", { text: "Acord dat la " + fmtDate(r.consent_at) }), h("p", { text: r.consent })),
          h("div", { class: "row-btns" },
            wait ? h("button", { type: "button", class: "btn small-btn primary", onclick: function () { approve(r); } }, "Aprobă") : null,
            h("button", { type: "button", class: "btn small-btn danger", onclick: function () { removeRec(r); } }, wait ? "Șterge" : "Scoate de pe site"))));
      });
      if (!j.items.length) box.appendChild(h("p", { class: "muted", text: "Nicio recomandare primită încă." }));
      if (j.invites.length) box.appendChild(h("section", { class: "card list" }, h("h2", { text: "Linkuri nefolosite" }), h("ul", { class: "rows" }, j.invites.map(function (i) {
        return h("li", { class: "row" }, h("div", {}, h("strong", { text: i.name || "Fără nume" }),
          h("p", { class: "small muted", text: (i.state === "expired" ? "a expirat pe " : "merge până pe ") + fmtDate(i.expires) + (i.lang === "en" ? " · în engleză" : "") })),
          h("button", { type: "button", class: "btn small-btn", "aria-label": "Închide linkul pentru " + (i.name || "fără nume"), onclick: function () {
            api("invite-revoke", { id: i.id }).then(function (r) { if (!r.ok) return toast(msg(r), true); toast("Linkul nu mai merge."); go("recomandari"); });
          } }, i.state === "expired" ? "Scoate din listă" : "Închide linkul"));
      }))));
    });
  }

  function newInvite() {
    var n = uid(), l = uid(), d = uid();
    var name = h("input", { id: n, maxlength: "80", autocomplete: "off" });
    var lang = h("select", { id: l }, h("option", { value: "ro", text: "Română" }), h("option", { value: "en", text: "Engleză" }));
    var days = h("select", { id: d }, h("option", { value: "7", text: "7 zile" }), h("option", { value: "30", selected: true, text: "30 de zile" }), h("option", { value: "90", text: "90 de zile" }));
    dialog("Link pentru o recomandare", [h("label", { for: n, text: "Numele clientului" }), name, h("p", { class: "small muted", text: "Apare gata scris pe pagină; clientul îl poate schimba." }),
      h("label", { for: l, text: "Limba paginii" }), lang, h("label", { for: d, text: "Cât timp merge" }), days],
      [{ label: "Anulează", value: null }, { label: "Fă linkul", value: "ok", primary: true }]).then(function (v) {
      if (v !== "ok") return;
      api("invite-new", { name: name.value, lang: lang.value, days: +days.value }).then(function (j) {
        if (!j.ok) return toast(msg(j), true);
        showLink(j).then(function () { go("recomandari"); });
      });
    });
  }

  function showLink(j) {
    // after "#": the browser never sends this part to any server
    var url = location.origin + "/recomandare/" + (j.lang === "en" ? "?lang=en" : "") + "#" + j.token;
    var text = j.lang === "en" ? "Hi! Could you write a few lines about working with me? It takes two minutes:" : "Salut! Îmi scrii, te rog, câteva rânduri despre cum a fost să lucrăm împreună? Durează două minute:";
    var box = h("input", { readonly: true, value: url, "aria-label": "Linkul", onfocus: function () { box.select(); } });
    return dialog("Linkul e gata", [h("p", { text: "Trimite-l doar clientului. Îl vezi o singură dată: dacă îl pierzi, îl închizi și faci altul." }), box,
      S.site.test ? h("p", { class: "small warn-t", text: "E un link de pe adresa de test: nu îl trimite unui client adevărat." }) : null,
      h("div", { class: "row-btns" },
        h("button", { type: "button", class: "btn primary", onclick: function () {
          (navigator.clipboard ? navigator.clipboard.writeText(url) : Promise.reject()).then(function () { toast("Link copiat."); }, function () { box.focus(); box.select(); toast("Copiază linkul selectat.", true); });
        } }, "Copiază"),
        navigator.share ? h("button", { type: "button", class: "btn", onclick: function () { navigator.share({ text: text + "\n" + url }).catch(function () {}); } }, "Trimite") : null)], [{ label: "Gata", value: null }]);
  }

  /* approval writes the content on the server: edits not saved yet on this device would then collide with it */
  function editsPending() {
    if (!S.dirty && !readDraft()) return false;
    toast("Salvează sau renunță întâi la modificările din Conținut.", true); return true;
  }
  function approve(r) {
    if (editsPending()) return;
    var ro = r.lang === "ro", to = ro ? "engleză" : "română", a = uid(), b = uid();
    var q2 = h("textarea", { id: a, rows: "5", maxlength: "800" }), r2 = h("input", { id: b, maxlength: "80" });
    dialog("Aprobi recomandarea?", [h("p", { text: "Apare imediat pe " + place() + ", cu textul de mai jos:" }), h("p", { class: "msg-body", text: r.quote }), h("p", { class: "small muted", text: [r.name, r.role, r.company].filter(Boolean).join(" · ") }),
      h("label", { for: a, text: "Traducerea în " + to + " (opțional)" }), q2,
      r.role ? h("label", { for: b, text: "Funcția în " + to + " (opțional)" }) : null, r.role ? r2 : null,
      h("p", { class: "small muted", text: "Fără traducere, textul apare la fel în ambele limbi." })],
      [{ label: "Anulează", value: null }, { label: "Aprobă", value: "ok", primary: true }]).then(function (v) {
      if (v !== "ok") return;
      api("recommendation-approve", { id: r.id, quote2: q2.value, role2: r2.value }).then(function (j) {
        if (!j.ok) return toast(msg(j), true);
        S.ro = null; toast("Aprobată. E deja pe " + place() + "."); go("recomandari");
      });
    });
  }
  function removeRec(r) {
    var on = r.status === "approved";
    if (on && editsPending()) return;
    confirmBox(on ? "Scoți recomandarea de la " + r.name + "?" : "Ștergi recomandarea de la " + r.name + "?",
      on ? "Dispare de pe " + place() + " și din listă. Versiunile vechi din Istoric o păstrează." : "Se șterge definitiv, cu tot cu acordul dat.", on ? "Scoate" : "Șterge", true).then(function (ok) {
      if (!ok) return;
      api("recommendation-delete", { id: r.id }).then(function (j) {
        if (!j.ok) return toast(msg(j), true);
        if (on) S.ro = null;
        toast(j.site === "not-found" ? "Am scos-o din listă, dar pe site textul a fost schimbat între timp. Verifică în Conținut, la Recomandări." : on ? "Am scos-o de pe " + place() + "." : "Ștearsă.", j.site === "not-found");
        go("recomandari");
      });
    });
  }

  /* ------------------------------------------------------------ backup: one zip, after confirming again */
  function download() {
    return fetch("/panou/?a=backup", { method: "POST", credentials: "same-origin", cache: "no-store", headers: { "Content-Type": "application/json", "X-CSRF": S.csrf }, body: "{}" })
      .then(function (r) {
        if (!/zip/.test(r.headers.get("Content-Type") || "")) return r.json().catch(function () { return { ok: false, code: "http-" + r.status }; });
        return r.blob().then(function (b) {
          var u = URL.createObjectURL(b), a = h("a", { href: u, download: "husanudaniel-copie-" + new Date().toISOString().slice(0, 10) + ".zip" });
          document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(u); }, 60000);
          return { ok: true };
        });
      }, function () { return { ok: false, code: "network" }; });
  }
  function backupCard() {
    var btn = h("button", { type: "button", class: "btn", onclick: function () {
      btn.disabled = true;
      download().then(function (j) { return j.code === "reauth" ? reauth().then(function (ok) { return ok ? download() : { ok: false, code: "cancelled" }; }) : j; }).then(function (j) {
        btn.disabled = false;
        if (j.ok) toast("Copia s-a descărcat."); else if (j.code !== "cancelled") toast(msg(j), true);
      });
    } }, "Descarcă o copie");
    return h("section", { class: "card pad" }, h("h2", { text: "Copie de siguranță" }),
      h("p", { class: "muted small", text: "Un fișier zip cu tot conținutul, istoricul, fișierele încărcate, mesajele și recomandările primite. Nu conține parole sau chei, dar are datele celor care ți-au scris: ține-l într-un loc sigur." }), btn);
  }

  /* ------------------------------------------------------------ account */
  function accountTab() {
    main.appendChild(h("h1", { class: "page-t", text: "Cont" }));
    var box = h("div", {}, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    api("account").then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      S.totp = j.totp; S.passkeys = j.passkey_list.length;
      add(box, [passkeysCard(j), passwordCard(j), appCard(), devicesCard(j), backupCard(), statsCard(), loginsCard(j)]);
    });
  }

  function addPasskey() {
    if (!hasPasskeys) { toast("Browserul acesta nu știe passkey-uri.", true); return Promise.resolve(false); }
    return secure("passkey-add-begin").then(function (j) {
      if (!j.ok) { if (j.code !== "cancelled") toast(msg(j), true); return false; }
      var o = j.options;
      return navigator.credentials.create({ publicKey: {
        challenge: toBuf(o.challenge), rp: o.rp, user: { id: toBuf(o.user.id), name: o.user.name, displayName: o.user.displayName },
        pubKeyCredParams: o.pubKeyCredParams, authenticatorSelection: o.authenticatorSelection, attestation: o.attestation, timeout: o.timeout,
        excludeCredentials: o.excludeCredentials.map(function (c) { return { type: "public-key", id: toBuf(c.id) }; }) } })
        .then(function (c) {
          var nid = uid(), name = h("input", { id: nid, value: j.name, maxlength: "60" });
          return dialog("Cum îl numești?", [h("p", { class: "muted small", text: "Ca să-l recunoști în listă (de exemplu „iPhone”)." }), h("label", { for: nid, text: "Nume" }), name],
            [{ label: "Salvează", value: true, primary: true }]).then(function () {
            return api("passkey-add", { clientDataJSON: toB64u(c.response.clientDataJSON), attestationObject: toB64u(c.response.attestationObject),
              transports: c.response.getTransports ? c.response.getTransports() : [], name: name.value || j.name });
          });
        })
        .then(function (r) {
          if (!r.ok) { toast(msg(r), true); return false; }
          S.passkeys++; toast("Passkey adăugat. Data viitoare intri cu el."); return true;
        }, function (e) { toast(passkeyError(e), true); return false; });
    });
  }

  function rows(list) { return h("ul", { class: "rows" }, list); }

  function passkeysCard(j) {
    var c = h("section", { class: "card pad" }, h("h2", { text: "Passkey-uri" }),
      h("p", { class: "muted small", text: "Intri cu Face ID, amprenta sau PIN-ul dispozitivului. Poți avea câte unul pe fiecare telefon sau calculator." }));
    var list = j.passkey_list.map(function (k) {
      return h("li", { class: "row" }, h("div", {}, h("strong", { text: k.name }),
        h("p", { class: "small muted", text: "adăugat " + fmtDate(k.created) + " · " + (k.used ? "folosit " + fmtDate(k.used) : "nefolosit încă") })),
        h("div", { class: "row-btns" },
          h("button", { type: "button", class: "btn small-btn", "aria-label": "Redenumește " + k.name, onclick: function () {
            var id = uid(), inp = h("input", { id: id, value: k.name, maxlength: "60" });
            dialog("Redenumește", [h("label", { for: id, text: "Nume" }), inp], [{ label: "Anulează", value: null }, { label: "Salvează", value: true, primary: true }]).then(function (v) {
              if (v) api("passkey-rename", { id: k.id, name: inp.value }).then(function (r) { if (!r.ok) toast(msg(r), true); go("cont"); });
            });
          } }, "Redenumește"),
          h("button", { type: "button", class: "btn small-btn danger", "aria-label": "Șterge " + k.name, onclick: function () {
            confirmBox("Ștergi passkey-ul „" + k.name + "”?", j.passkey_list.length === 1 ? "E singurul: după asta intri doar cu parola." : "De pe acel dispozitiv nu mai poți intra cu el.", "Șterge", true).then(function (ok) {
              if (ok) secure("passkey-remove", { id: k.id }).then(function (r) { if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; } toast("Șters."); go("cont"); });
            });
          } }, "Șterge")));
    });
    if (!list.length) list.push(h("li", { class: "muted", text: "Niciun passkey încă." }));
    add(c, [rows(list), hasPasskeys ? h("button", { type: "button", class: "btn primary", onclick: function () { addPasskey().then(function (ok) { if (ok) go("cont"); }); } }, "Adaugă passkey pe acest dispozitiv")
      : h("p", { class: "small muted", text: "Browserul acesta nu știe passkey-uri." })]);
    return c;
  }

  function showCodes(codes) {
    var ol = h("ol", { class: "codes" }, codes.map(function (c) { return h("li", { text: c }); }));
    return dialog("Coduri de rezervă", [h("p", { text: "Notează-le acum, într-un loc sigur (de exemplu managerul de parole). Fiecare merge o singură dată, în locul codului din aplicație. Nu le mai poți vedea după ce închizi." }), ol],
      [{ label: "Le-am notat", value: true, primary: true }]);
  }

  function passwordCard(j) {
    var a = uid(), b = uid();
    var p1 = h("input", { id: a, type: "password", autocomplete: "new-password" }), p2 = h("input", { id: b, type: "password", autocomplete: "new-password" });
    var err = h("p", { class: "err", role: "alert" });
    var c = h("section", { class: "card pad" }, h("h2", { text: "Parola (rezervă)" }),
      h("form", { novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.textContent = "";
        if (p1.value.length < 14) { err.textContent = MSG["weak-password"]; return; }
        if (p1.value !== p2.value) { err.textContent = "Parolele nu se potrivesc."; return; }
        secure("password", { new: p1.value }).then(function (r) {
          if (!r.ok) { if (r.code !== "cancelled") err.textContent = msg(r); return; }
          p1.value = p2.value = ""; S.remember = false; toast("Parola a fost schimbată. Celelalte sesiuni și dispozitivele ținute minte au fost închise.");
        });
      } }, h("label", { for: a, text: "Parola nouă (minim 14 caractere)" }), p1, h("label", { for: b, text: "Încă o dată" }), p2,
        h("button", { class: "btn", type: "submit" }, "Schimbă parola"), err),
      h("h3", { text: "Cod din aplicație" }));
    if (j.totp) {
      add(c, [h("p", { text: "Pornit: la intrarea cu parola se cere și codul de 6 cifre. Coduri de rezervă rămase: " + j.recovery_left + "." }),
        h("div", { class: "row-btns" },
          h("button", { type: "button", class: "btn small-btn", onclick: function () {
            secure("recovery-new").then(function (r) { if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; } showCodes(r.recovery).then(function () { go("cont"); }); });
          } }, "Coduri de rezervă noi"),
          h("button", { type: "button", class: "btn small-btn danger", onclick: function () {
            confirmBox("Oprești codul din aplicație?", "Intrarea cu parola nu va mai cere codul.", "Oprește", true).then(function (ok) {
              if (ok) secure("totp-disable").then(function (r) { if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; } S.totp = false; go("cont"); });
            });
          } }, "Oprește"))]);
    } else {
      add(c, [h("p", { class: "muted small", text: "Recomandat: pe lângă parolă se cere un cod de 6 cifre dintr-o aplicație (Google Authenticator, 1Password, Apple Parole)." }),
        h("button", { type: "button", class: "btn small-btn", onclick: function () {
          secure("totp-begin").then(function (r) {
            if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; }
            var qrBox = h("div", { class: "qr", role: "img", "aria-label": "Cod QR pentru aplicația de autentificare" });
            try { var q = window.qrcode(0, "M"); q.addData(r.uri); q.make(); qrBox.appendChild(h("img", { src: q.createDataURL(5, 8), alt: "" })); } catch (e) {}
            var id = uid(), inp = h("input", { id: id, inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6" });
            dialog("Pornește codul din aplicație", [h("p", { text: "1. Scanează codul QR cu aplicația (sau scrie cheia)." }), qrBox,
              h("p", { class: "small" }, "Cheie: ", h("code", { class: "secret", text: r.secret.replace(/(.{4})/g, "$1 ").trim() })),
              h("p", { text: "2. Scrie codul de 6 cifre afișat." }), h("label", { for: id, text: "Cod" }), inp],
              [{ label: "Anulează", value: null }, { label: "Confirmă", value: "ok", primary: true }]).then(function (v) {
              if (!v) return;
              secure("totp-enable", { code: inp.value }).then(function (x) {
                if (!x.ok) { if (x.code !== "cancelled") toast(msg(x), true); return; }
                S.totp = true; showCodes(x.recovery).then(function () { go("cont"); });
              });
            });
          });
        } }, "Pornește codul din aplicație")]);
    }
    add(c, h("p", { class: "small muted", text: "Ai uitat parola? Intră cu passkey-ul și schimb-o aici. Fără passkey, parola se resetează de pe calculator (panou-setup.py --password-only)." }));
    return c;
  }

  function devicesCard(j) {
    var list = j.devices.map(function (d) {
      return h("li", { class: "row" }, h("div", {}, h("strong", { text: d.name }), d.current ? h("span", { class: "badge accent", text: "acesta" }) : null,
        h("p", { class: "small muted", text: "ținut minte până la " + fmtDate(d.until) + " · folosit " + fmtDate(d.used) })),
        h("button", { type: "button", class: "btn small-btn danger", onclick: function () {
          api("device-revoke", { id: d.id }).then(function (r) { if (!r.ok) return toast(msg(r), true); if (d.current) S.remember = false; toast("Uitat."); go("cont"); });
        } }, "Uită-l"));
    });
    if (!list.length) list.push(h("li", { class: "muted", text: "Niciunul." }));
    return h("section", { class: "card pad" }, h("h2", { text: "„Ține-mă minte”" }),
      h("p", { class: "muted small", text: "Dispozitivele pe care rămâi conectat 30 de zile. Dacă pierzi unul, scoate-l de aici." }), rows(list),
      h("p", { class: "small muted", text: "Sesiuni deschise acum: " + j.sessions + "." }),
      h("button", { type: "button", class: "btn danger", onclick: function () {
        confirmBox("Ieși de peste tot?", "Se închid toate sesiunile, inclusiv aceasta, se uită toate dispozitivele și se opresc notificările. Passkey-urile rămân.", "Ieși de peste tot", true).then(function (ok) {
          if (ok) api("logout-all").then(function (r) { if (!r.ok) return toast(msg(r), true); S.remember = false; loggedOut("Ai ieșit de peste tot."); });
        });
      } }, "Ieși de peste tot"));
  }

  function statsCard() {
    return h("section", { class: "card pad" }, h("h2", { text: "Statistici" }),
      h("p", { class: "muted small", text: "Opțional: un token GoatCounter, pentru cifrele de vizite. Stă doar pe server și nu se afișează niciodată; îl poți doar înlocui." }),
      h("button", { type: "button", class: "btn small-btn", onclick: function () {
        var id = uid(), inp = h("input", { id: id, type: "password", autocomplete: "off", spellcheck: "false" });
        dialog("Token GoatCounter", [h("label", { for: id, text: "Lipește tokenul" }), inp],
          [{ label: "Anulează", value: null }, { label: "Salvează", value: true, primary: true }]).then(function (v) {
          if (!v || !inp.value.trim()) return;
          secure("token-set", { kind: "goatcounter", token: inp.value.trim() }).then(function (r) {
            if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; }
            toast("Tokenul a fost salvat.");
          });
        });
      } }, "Pune sau înlocuiește tokenul GoatCounter"));
  }

  function loginsCard(j) {
    var RES = { ok: "parolă", passkey: "passkey", device: "dispozitiv ținut minte", fail: "parolă greșită", "bad-code": "cod greșit", wait: "blocat temporar",
      "password-ok": "parolă corectă, aștepta codul", "passkey-fail": "passkey respins", "reauth-fail": "confirmare greșită", "device-token-reused": "cookie copiat: dispozitiv scos" };
    var good = { ok: 1, passkey: 1, device: 1, "password-ok": 1 };
    return h("section", { class: "card pad" }, h("h2", { text: "Ultimele intrări" }), rows(j.logins.map(function (l) {
      return h("li", { class: "row" + (good[l.result] ? "" : " bad") }, h("div", {},
        h("strong", { text: fmtDate(l.at) }), h("span", { class: "badge" + (good[l.result] ? " accent" : " warn"), text: RES[l.result] || l.result }),
        h("p", { class: "small muted", text: l.device + " · IP " + l.ip })));
    })));
  }

  /* ------------------------------------------------------------ the phone app: install, notifications (service worker: sw.js) */
  var canWork = "serviceWorker" in navigator && window.isSecureContext, installEvent = null;
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
  function isApp() { return navigator.standalone === true || window.matchMedia("(display-mode: standalone)").matches; }
  function canPush() { return canWork && "PushManager" in window && "Notification" in window; }
  function worker() { return navigator.serviceWorker.getRegistration("/panou/").then(function (r) { return r && r.active ? r : navigator.serviceWorker.ready; }); }
  if (canWork) {
    navigator.serviceWorker.register("/panou/sw.js", { scope: "/panou/", updateViaCache: "none" }).catch(function () {});
    navigator.serviceWorker.addEventListener("message", function (e) { if (e.data && e.data.go) openPage(e.data.go); });
  }
  window.addEventListener("beforeinstallprompt", function (e) { e.preventDefault(); installEvent = e; var b = document.getElementById("install"); if (b) b.hidden = false; });
  window.addEventListener("appinstalled", function () { installEvent = null; var b = document.getElementById("install"); if (b) b.hidden = true; });

  /* where a notification leads; an open dialog is finished first, and without a session the page waits for the sign-in */
  var LINKS = ["acasa", "mesaje", "recomandari", "cont"];
  function openPage(p) {
    if (LINKS.indexOf(p) < 0) return;
    S.tab = p;
    if (!S.csrf) return;
    var d = document.querySelector("dialog[open]");
    if (d) d.addEventListener("close", function () { setTimeout(function () { if (S.csrf) go(p); }, 60); }, { once: true }); else go(p);
  }
  function fromHash() { var p = location.hash.slice(1); if (p) { history.replaceState(null, "", location.pathname); openPage(p); } }
  window.addEventListener("hashchange", fromHash); fromHash();

  function currentSub() { return canPush() ? worker().then(function (r) { return r.pushManager.getSubscription(); }) : Promise.resolve(null); }
  function pushState() { return currentSub().catch(function () { return null; }).then(function (sub) { return api("push-state", { endpoint: sub ? sub.endpoint : "" }); }); }
  /* the permission has been given already */
  function subscribe(key) {
    return worker().then(function (r) {
      return r.pushManager.getSubscription().then(function (sub) {
        var same = sub && sub.options && sub.options.applicationServerKey && toB64u(sub.options.applicationServerKey) === key;
        return same ? sub : (sub ? sub.unsubscribe() : Promise.resolve()).then(function () {
          return r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: new Uint8Array(toBuf(key)) });
        });
      });
    }).then(function (sub) { return api("push-on", { endpoint: sub.endpoint, p256dh: toB64u(sub.getKey("p256dh")), auth: toB64u(sub.getKey("auth")) }); });
  }
  /* a browser may change a device's address by itself: put the new one in, only where Daniel had turned notifications on */
  function keepPush() {
    if (!canPush() || Notification.permission !== "granted") return;
    pushState().then(function (j) { if (j.ok && j.renew) return subscribe(j.key); }).catch(function () {});
  }

  function appCard() {
    var c = h("section", { class: "card pad", id: "app-card" }, h("h2", { text: "Aplicația pe telefon" })), box = h("div", {});
    if (isApp()) add(c, h("p", { class: "muted small", text: "Folosești panoul ca aplicație." }));
    else if (isIOS) add(c, iosSteps());
    else add(c, [h("p", { class: "muted small", text: "Panoul se poate instala ca aplicație, cu pictograma lui. Dacă nu vezi butonul, caută „Instalează” în meniul browserului." }),
      h("button", { type: "button", class: "btn small-btn", id: "install", hidden: !installEvent, onclick: function () { if (installEvent) { installEvent.prompt(); installEvent = null; this.hidden = true; } } }, "Instalează aplicația")]);
    add(c, [h("h3", { text: "Notificări" }), h("p", { class: "muted small", text: "Afli imediat când primești un mesaj sau o recomandare. Notificarea spune doar ce a venit, fără nume și fără text, pentru că apare și pe ecranul blocat." }), box]);
    box.appendChild(h("p", { class: "muted", text: "Se încarcă…" }));
    pushState().then(function (j) { drawPush(box, j); });
    return c;
  }
  function iosSteps() {
    return h("div", {}, h("p", { class: "small" }, "Pe iPhone, notificările merg doar din aplicația pusă pe ecranul principal (iOS 16.4 sau mai nou):"),
      h("ol", { class: "small howto" }, ["Deschide această pagină în Safari.", "Apasă Distribuie (pătratul cu săgeată), apoi „Adaugă pe ecranul principal”.",
        "Deschide „Panou” de pe ecranul principal și intră din nou în cont, cu „Ține-mă minte” bifat.", "Vino aici, la Cont, și pornește notificările."].map(function (t) { return h("li", { text: t }); })));
  }
  function drawPush(box, j) {
    clear(box);
    if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
    if (j.why) { box.appendChild(h("p", { class: "small warn-t", text: MSG[j.why] })); return; }
    var here = j.devices.filter(function (d) { return d.current; })[0];
    if (!canPush()) { if (!isIOS || isApp()) box.appendChild(h("p", { class: "small", text: isIOS ? "Notificările cer iOS 16.4 sau mai nou." : "Browserul acesta nu știe notificări." })); }
    else if (Notification.permission === "denied") box.appendChild(h("p", { class: "small warn-t", text: "Notificările sunt blocate pentru această adresă. Le poți permite din setările telefonului sau ale browserului, apoi revino aici." }));
    else if (!here) box.appendChild(h("button", { type: "button", class: "btn primary", onclick: function () {
      var b = this; b.disabled = true;
      Notification.requestPermission().then(function (p) {
        if (p !== "granted") { toast("Fără permisiune nu pot trimite notificări.", true); return null; }
        return subscribe(j.key);
      }).then(function (r) {
        if (r && !r.ok) toast(msg(r), true); else if (r) toast("Notificările sunt pornite pe acest dispozitiv.");
        return pushState().then(function (n) { drawPush(box, n); });
      }).catch(function () { b.disabled = false; toast("Notificările nu au pornit pe acest dispozitiv.", true); });
    } }, "Pornește notificările pe acest dispozitiv"));
    if (j.devices.length) box.appendChild(rows(j.devices.map(function (d) {
      return h("li", { class: "row" }, h("div", {}, h("strong", { text: d.name }), d.current ? h("span", { class: "badge accent", text: "acesta" }) : null,
        h("p", { class: "small muted", text: "pornite " + fmtDate(d.created) + (d.failed ? " · ultima trimitere nu a reușit" : d.sent ? " · ultima trimisă " + fmtDate(d.sent) : "") })),
        h("div", { class: "row-btns" },
          h("button", { type: "button", class: "btn small-btn", "aria-label": "Trimite o probă pe " + d.name, onclick: function () {
            var b = this; b.disabled = true;
            api("push-test", { id: d.id }).then(function (r) { toast(r.ok ? "Trimisă. Ar trebui să apară în câteva secunde." : msg(r), !r.ok); pushState().then(function (n) { drawPush(box, n); }); });
          } }, "Trimite o probă"),
          h("button", { type: "button", class: "btn small-btn danger", "aria-label": "Oprește notificările pe " + d.name, onclick: function () {
            api("push-off", { id: d.id }).then(function (r) {
              if (!r.ok) return toast(msg(r), true);
              return (d.current ? currentSub().then(function (s) { return s && s.unsubscribe(); }).catch(function () {}) : Promise.resolve())
                .then(function () { toast("Notificările sunt oprite pe " + d.name + "."); return pushState(); }).then(function (n) { drawPush(box, n); });
            });
          } }, "Oprește")));
    })));
  }

  /* ------------------------------------------------------------ start */
  api("me").then(function (j) {
    if (j.ok) return enter(j);
    if (j.code === "not-configured" || j.code === "no-sqlite" || j.code === "https-required") {
      clear(app).appendChild(h("main", { id: "main", class: "center" }, h("div", { class: "card login" }, h("h1", { text: "Panou" }), h("p", { class: "err", role: "alert", text: msg(j) }))));
      return;
    }
    login();
  });
})();
