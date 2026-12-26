/* Panou husanudaniel.ro – the admin on the server. Talks only to /panou/?a=… (same origin); no secret ever reaches the page. */
(function () {
  "use strict";

  /* ------------------------------------------------------------ state + small helpers */
  var S = { csrf: "", user: "", idle: 1800, totp: false, ro: null, en: null, base: null, head: null, dirty: false,
    tab: "panou", unread: 0, open: {}, lastActive: Date.now(), watch: null };
  var app = document.getElementById("app");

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
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function uid() { return "f" + Math.random().toString(36).slice(2, 9); }
  function fmtWait(s) { return s < 60 ? s + " s" : Math.ceil(s / 60) + " min"; }
  function fmtDate(t) {
    var d = typeof t === "number" ? new Date(t * 1000) : new Date(t);
    return isNaN(d) ? "" : d.toLocaleString("ro-RO", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }
  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }

  var MSG = {
    "bad-login": "Utilizator sau parolă greșită.", "bad-code": "Cod greșit sau deja folosit.", "bad-password": "Parola actuală nu e corectă.",
    "weak-password": "Parola nouă trebuie să aibă cel puțin 14 caractere.", "csrf": "Sesiunea nu mai e validă. Reîncarcă pagina.",
    "origin": "Cererea a fost refuzată.", "login": "Te rog să te autentifici din nou.", "not-configured": "Panoul nu e configurat încă pe server (lipsește private/panou.json).",
    "no-sqlite": "Serverului îi lipsește SQLite (pdo_sqlite).", "github-unreachable": "GitHub nu răspunde acum. Încearcă din nou peste un minut.",
    "github-denied": "GitHub a refuzat tokenul (expirat sau fără drepturi pe repo). Trebuie refăcută configurarea.",
    "github-error": "GitHub a răspuns cu o eroare. Încearcă din nou.", "github-config": "Configurarea GitHub de pe server nu e validă.",
    "path-not-allowed": "Fișierul nu e permis.", "bad-content": "Conținutul nu are forma așteptată. Nimic nu a fost salvat.",
    "misaligned": "Listele în engleză nu se mai potrivesc cu cele în română. Nimic nu a fost salvat.", "too-large": "Prea mare.",
    "too-long": "Un text e prea lung.", "totp-expired": "Configurarea a expirat. Pornește din nou.", "server-error": "Eroare pe server. Încearcă din nou.",
    "not-found": "Nu există.", "https-required": "Panoul merge doar prin HTTPS."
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
        if (r.status === 401 && j.code === "login" && S.csrf) loggedOut("Sesiunea a expirat. Te rog să te autentifici din nou.");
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
        foot.appendChild(h("button", { class: "btn" + (b.primary ? " primary" : "") + (b.danger ? " danger" : ""), type: "button",
          onclick: function () { d.close(); resolve(b.value); } }, b.label));
      });
      add(d, [h("h2", { id: "dlg-t", text: title }), h("div", { class: "dlg-body" }, body), foot]);
      d.addEventListener("cancel", function () { resolve(null); });
      // closed from code (a choice in the body): the buttons resolved first, so this only settles the rest
      d.addEventListener("close", function () { resolve(null); setTimeout(function () { d.remove(); }, 50); });
      document.body.appendChild(d); d.showModal();
      var first = foot.querySelector(".primary") || foot.querySelector("button"); if (first) first.focus();
    });
  }
  function confirmBox(title, text, yes, danger) {
    return dialog(title, h("p", { text: text }), [{ label: "Anulează", value: false }, { label: yes, value: true, primary: !danger, danger: danger }]);
  }

  /* ------------------------------------------------------------ theme (same as the site: saved choice, else the device) */
  function toggleTheme() {
    var next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    try { localStorage.setItem("theme", next); } catch (e) {}
    var m = document.querySelector('meta[name="theme-color"]'); if (m) m.setAttribute("content", next === "dark" ? "#13100e" : "#efe9e1");
  }

  /* ------------------------------------------------------------ idle logout */
  ["pointerdown", "keydown", "input", "scroll"].forEach(function (ev) {
    window.addEventListener(ev, function () { S.lastActive = Date.now(); }, { passive: true, capture: true });
  });
  setInterval(function () {
    if (!S.csrf) return;
    var left = S.idle * 1000 - (Date.now() - S.lastActive);
    var warn = document.getElementById("idle-warn");
    if (left <= 0) { api("logout"); loggedOut("Ai fost deconectat după " + Math.round(S.idle / 60) + " de minute fără activitate."); return; }
    if (left < 60000 && !warn) {
      document.body.appendChild(h("div", { id: "idle-warn", class: "idle card", role: "alert" },
        h("p", { text: "Te deconectez în curând, pentru că nu ai mai folosit panoul." }),
        h("button", { class: "btn primary", type: "button", onclick: function () { S.lastActive = Date.now(); api("me"); this.parentNode.remove(); } }, "Rămân conectat")));
    } else if (left >= 60000 && warn) warn.remove();
  }, 5000);
  window.addEventListener("beforeunload", function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ""; } });

  /* ------------------------------------------------------------ login */
  function loggedOut(text) {
    S.csrf = ""; S.ro = null; S.dirty = false; stopWatch();
    var w = document.getElementById("idle-warn"); if (w) w.remove();
    login(text);
  }

  function login(note) {
    document.title = "Autentificare – Panou";
    var err = h("p", { class: "err", role: "alert", id: "login-err" }, note || "");
    var user = h("input", { id: "lu", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false" });
    var pass = h("input", { id: "lp", name: "password", type: "password", autocomplete: "current-password", required: true });
    var rem = h("input", { id: "lr", type: "checkbox" });
    var btn = h("button", { class: "btn primary wide", type: "submit" }, "Intră");
    var form = h("form", { class: "card login", novalidate: true, "aria-describedby": "login-err", onsubmit: function (e) {
      e.preventDefault();
      if (!user.value.trim() || !pass.value) { err.textContent = "Completează utilizatorul și parola."; return; }
      btn.disabled = true; err.textContent = "";
      api("login", { user: user.value.trim(), pass: pass.value, remember: rem.checked }).then(function (j) {
        btn.disabled = false; pass.value = "";
        if (j.ok && j.need === "code") return codeStep(rem.checked);
        if (!j.ok) { err.textContent = msg(j); pass.focus(); return; }
        enter(j);
      });
    } },
      h("h1", { text: "Panou" }), h("p", { class: "muted", text: "husanudaniel.ro" }),
      h("label", { for: "lu" }, "Utilizator"), user,
      h("label", { for: "lp" }, "Parolă"), pass,
      h("label", { class: "check", for: "lr" }, rem, h("span", { text: "Ține minte acest dispozitiv 30 de zile (fără cod din aplicație)" })),
      btn, err);
    clear(app).appendChild(h("main", { id: "main", class: "center" }, form));
    user.focus();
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
          if (j.code === "login") { login("Timpul pentru cod a expirat. Autentifică-te din nou."); return; }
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
    S.csrf = j.csrf; S.user = j.user; S.idle = j.idle || 1800; S.totp = !!j.totp; S.unread = j.unread || 0; S.lastActive = Date.now();
    shell();
  }

  /* ------------------------------------------------------------ app shell */
  /* Istoric has no tab of its own (five fit one hand on a phone): it opens from Panou and from Conținut */
  var TABS = [["panou", "Panou", "M4 4h7v9H4zm9 0h7v5h-7zM4 15h7v5H4zm9-4h7v9h-7z"],
    ["continut", "Conținut", "M4 5h16v2H4zm0 6h16v2H4zm0 6h10v2H4z"],
    ["mesaje", "Mesaje", "M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zm8 7 8-5H4z"],
    ["fisiere", "Fișiere", "M4 4h10l6 6v10H4zm9 1v6h6M7 17l3-4 2 3 2-2 3 3z"],
    ["cont", "Cont", "M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4 0-8 2-8 5v2h16v-2c0-3-4-5-8-5z"]];
  var main;

  function icon(d) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("aria-hidden", "true");
    var p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.appendChild(p); return s;
  }

  function shell() {
    document.title = "Panou – husanudaniel.ro";
    var nav = h("nav", { class: "tabs", "aria-label": "Secțiuni" });
    TABS.forEach(function (t) {
      nav.appendChild(h("button", { type: "button", class: "tab", "data-tab": t[0], "aria-current": S.tab === t[0] ? "page" : null,
        onclick: function () { go(t[0]); } }, icon(t[2]), h("span", { text: t[1] }), t[0] === "mesaje" ? h("span", { class: "dot", id: "unread", "aria-label": "" }) : null));
    });
    var top = h("header", { class: "top" }, h("div", { class: "bar card" },
      h("a", { class: "brand", href: "/", target: "_blank", rel: "noopener" }, "husanudaniel.ro"),
      h("span", { class: "muted who", text: S.user }),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Schimbă tema (luminoasă / întunecată)", onclick: toggleTheme }, icon("M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z")),
      h("button", { class: "btn small-btn", type: "button", onclick: function () {
        (S.dirty ? confirmBox("Ieși din panou?", "Ai modificări nesalvate. Dacă ieși acum, se pierd.", "Ieși", true) : Promise.resolve(true)).then(function (ok) {
          if (!ok) return; S.dirty = false; api("logout").then(function () { loggedOut("Te-ai deconectat."); });
        });
      } }, "Ieși")));
    main = h("main", { id: "main", class: "wrap", tabindex: "-1" });
    clear(app);
    add(app, [top, nav, main]);
    go(S.tab, true);
    setUnread(S.unread);
  }

  function setUnread(n) {
    S.unread = n;
    var d = document.getElementById("unread"); if (!d) return;
    d.textContent = n > 9 ? "9+" : n ? String(n) : ""; d.hidden = !n;
    d.setAttribute("aria-label", n ? n + (n === 1 ? " mesaj necitit" : " mesaje necitite") : "");
  }

  function go(tab, first) {
    S.tab = tab;
    var cur = tab === "istoric" ? "continut" : tab;
    document.querySelectorAll(".tab").forEach(function (b) { if (b.getAttribute("data-tab") === cur) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    clear(main);
    ({ panou: dashTab, continut: contentTab, mesaje: messagesTab, fisiere: filesTab, istoric: historyTab, cont: accountTab })[tab]();
    if (!first) { main.focus({ preventScroll: true }); window.scrollTo(0, 0); }   // a screen reader hears the new page
  }

  /* ------------------------------------------------------------ content: schema (labels in Romanian; 4th item = translated) */
  var SECTIONS = [
    { k: "profile", label: "Profil și carte de vizită", type: "obj", fields: [
      ["name", "Nume", "t"], ["title", "Titlu / funcție", "t", 1], ["headline", "Titlu mare (prima secțiune)", "t", 1],
      ["tagline", "Descriere scurtă", "ta", 1], ["location", "Locație", "t", 1], ["availability", "Disponibilitate (gol = nu apare)", "t", 1],
      ["photo", "Poză de profil", "img"], ["email", "Email", "email"], ["formEmail", "Email pentru formularul de contact (gol = emailul de mai sus)", "email"],
      ["phone", "Telefon", "tel"], ["whatsapp", "WhatsApp (doar cifre, cu prefixul țării)", "t"], ["website", "Website", "url"], ["cvFile", "CV (PDF)", "pdf"]] },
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

  function changed() { S.dirty = true; updateSaveBar(); }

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
    var p = String(v).replace(/^\//, "");
    if (/^assets\/uploads\/[a-z0-9][a-z0-9_-]*\.(webp|jpg|png|mp4|pdf)$/.test(p)) return "/panou/?a=file&path=" + encodeURIComponent(p);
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
      h("button", { type: "button", class: "btn small-btn", onclick: function () { go("istoric"); } }, "Istoric")));
    var holder = h("div", { class: "sections" }, h("p", { class: "muted", text: "Se încarcă din GitHub…" }));
    main.appendChild(holder);
    (S.ro ? Promise.resolve({ ok: true, cached: true }) : api("content")).then(function (j) {
      if (!j.ok) { clear(holder).appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      if (!j.cached) loadData(j);
      drawContent(holder);
    });
  }

  function loadData(j) {
    S.ro = JSON.parse(j.ro); S.en = JSON.parse(j.en || "{}");
    S.base = j.sha; S.head = j.head; S.dirty = false;
  }

  function drawContent(holder) {
    clear(holder);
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
        h("button", { type: "button", class: "btn", onclick: preview }, "Previzualizează"),
        h("button", { type: "button", class: "btn primary", disabled: !S.dirty, onclick: function () { save(false); } }, "Salvează și publică"))]);
  }

  function texts() { return { ro: JSON.stringify(S.ro, null, 2) + "\n", en: JSON.stringify(S.en, null, 2) + "\n" }; }

  function save(overwrite) {
    var t = texts();
    var btn = saveBar && saveBar.querySelector(".primary"); if (btn) btn.disabled = true;
    api("save", { ro: t.ro, en: t.en, base: S.base }).then(function (j) {
      if (j.ok && j.code === "nochange") { S.dirty = false; updateSaveBar(); toast("Nu era nimic de salvat."); return; }
      if (j.ok) {
        S.dirty = false; S.base = j.base; updateSaveBar();
        toast("Salvat. Se publică…");
        watch(j.sha);
        return;
      }
      if (btn) btn.disabled = false;
      if (j.code === "conflict") return conflict(j);
      toast(msg(j), true);
    });
  }

  var LABELS = {}; SECTIONS.forEach(function (s) { LABELS[s.k] = s.label; });
  function conflict(j) {
    var ul = h("ul", { class: "changes" });
    (j.conflict || []).forEach(function (c) {
      (c.changes || []).forEach(function (x) {
        var d = LABELS[x.section] || x.section;
        var more = x.changed ? " – " + (x.changed.length ? x.changed.length + " " + (x.changed.length === 1 ? "element modificat" : "elemente modificate") : "") +
          (x.before !== x.after ? (x.changed.length ? ", " : "") + "de la " + x.before + " la " + x.after + " elemente" : "") : "";
        ul.appendChild(h("li", { text: d + " (" + (c.file === "en" ? "engleză" : "română") + ")" + more }));
      });
    });
    if (!ul.children.length) ul.appendChild(h("li", { text: "fișierul a fost salvat din nou (fără diferențe de conținut)" }));
    dialog("Între timp, conținutul a fost modificat în altă parte",
      [h("p", { text: "Nu am salvat nimic, ca să nu se piardă modificările celuilalt. S-a schimbat:" }), ul,
        h("p", { class: "muted small", text: "Poți încărca versiunea nouă (pierzi ce ai schimbat aici) sau poți salva peste ea ce ai scris tu (se pierde ce s-a schimbat acolo)." })],
      [{ label: "Anulează", value: null }, { label: "Încarcă versiunea nouă", value: "reload" }, { label: "Salvează peste", value: "over", danger: true }]).then(function (v) {
      if (v === "reload") { loadData({ ro: j.current.ro, en: j.current.en, sha: j.current.sha, head: j.head }); go("continut"); toast("Am încărcat versiunea nouă."); }
      else if (v === "over") { S.base = j.current.sha; save(true); }
      else updateSaveBar();
    });
  }

  /* saved → publishing → live, read from the site's version.txt through the server */
  function stopWatch() { if (S.watch) { clearTimeout(S.watch.t); S.watch = null; } var p = document.getElementById("pub"); if (p) p.remove(); }
  function watch(sha) {
    stopWatch();
    var pill = h("div", { id: "pub", class: "pub card", role: "status", "aria-live": "polite" });
    document.body.appendChild(pill);
    var started = Date.now();
    S.watch = { sha: sha };
    function show(state, extra) {
      clear(pill); pill.className = "pub card " + state;
      var steps = [["saved", "Salvat"], ["publishing", "Se publică"], ["live", "Online"]];
      var idx = state === "live" ? 2 : state === "failed" ? 1 : state === "publishing" ? 1 : 0;
      var ol = h("ol", { class: "steps" });
      steps.forEach(function (s, i) { ol.appendChild(h("li", { class: i < idx || state === "live" ? "done" : i === idx ? "now" : "", text: s[1] })); });
      add(pill, [ol, extra || null, h("button", { type: "button", class: "icon-btn", "aria-label": "Închide", onclick: stopWatch }, "✕")]);
    }
    show("saved");
    function tick() {
      api("status", { sha: sha }).then(function (j) {
        if (!S.watch || S.watch.sha !== sha) return;
        if (j.ok && j.state === "live") { show("live", h("p", { class: "small", text: "Modificările sunt pe site." })); S.watch.t = setTimeout(stopWatch, 15000); return; }
        if (j.ok && j.state === "failed") {
          show("failed", h("p", { class: "small" }, "Publicarea a eșuat (" + (j.workflow || "GitHub") + "). Salvarea e păstrată în GitHub. ",
            j.url ? h("a", { href: j.url, target: "_blank", rel: "noopener" }, "Vezi detalii") : null));
          return;
        }
        if (Date.now() - started > 15 * 60 * 1000) { show("failed", h("p", { class: "small", text: "Publicarea durează neobișnuit de mult. Verifică din nou mai târziu, din Istoric." })); return; }
        show("publishing", h("p", { class: "small muted", text: "De obicei durează 1–3 minute." }));
        S.watch.t = setTimeout(tick, 6000);
      });
    }
    S.watch.t = setTimeout(tick, 4000);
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
    main.appendChild(h("p", { class: "muted small", text: "Ultimele versiuni ale conținutului (română + engleză). Revenirea face o salvare nouă; nimic nu se pierde." }));
    var box = h("div", { class: "card list" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    api("history").then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      var ul = h("ul", { class: "rows" });
      j.versions.forEach(function (v, i) {
        ul.appendChild(h("li", { class: "row" },
          h("div", {}, h("strong", { text: fmtDate(v.date) }), i === 0 ? h("span", { class: "badge accent", text: "cea mai nouă" }) : null,
            h("p", { class: "small muted", text: v.message + (v.author ? " · " + v.author : "") })),
          i === 0 ? null : h("button", { type: "button", class: "btn small-btn", onclick: function () {
            if (S.dirty) { toast("Salvează sau renunță întâi la modificările din Conținut.", true); return; }
            confirmBox("Revii la versiunea din " + fmtDate(v.date) + "?", "Conținutul (română și engleză) devine cel de atunci, printr-o salvare nouă. Poți reveni oricând.", "Revino").then(function (ok) {
              if (!ok) return;
              api("restore", { sha: v.sha, date: v.date }).then(function (r) {
                if (!r.ok) { toast(msg(r), true); return; }
                if (r.code === "nochange") { toast("Conținutul era deja acesta."); return; }
                S.ro = null; toast("Am revenit. Se publică…"); watch(r.sha); go("istoric");
              });
            });
          } }, "Revino la aceasta")));
      });
      box.appendChild(ul);
    });
  }

  /* ------------------------------------------------------------ account */
  function accountTab() {
    main.appendChild(h("h1", { class: "page-t", text: "Cont" }));
    var box = h("div", {}, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(box);
    api("account").then(function (j) {
      clear(box);
      if (!j.ok) { box.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      S.totp = j.totp;
      add(box, [twoFactorCard(j), devicesCard(j), passwordCard(), loginsCard(j)]);
    });
  }

  function passField(label, ac) { var id = uid(); return [h("label", { for: id, text: label }), h("input", { id: id, type: "password", autocomplete: ac })]; }

  function askPassword(title, text) {
    var f = passField("Parola actuală", "current-password");
    return dialog(title, [h("p", { text: text }), f[0], f[1]], [{ label: "Anulează", value: null }, { label: "Continuă", value: "go", primary: true }])
      .then(function (v) { return v ? f[1].value : null; });
  }

  function showCodes(codes) {
    var ol = h("ol", { class: "codes" }, codes.map(function (c) { return h("li", { text: c }); }));
    return dialog("Coduri de rezervă", [h("p", { text: "Notează-le acum, într-un loc sigur (de exemplu managerul de parole). Fiecare merge o singură dată, dacă nu ai telefonul. Nu le mai poți vedea după ce închizi." }), ol],
      [{ label: "Le-am notat", value: true, primary: true }]);
  }

  function twoFactorCard(j) {
    var c = h("section", { class: "card pad" }, h("h2", { text: "Cod din aplicație (autentificare în doi pași)" }));
    if (j.totp) {
      add(c, [h("p", { text: "Pornit. La autentificare se cere și codul din aplicație (sau un cod de rezervă). Coduri de rezervă rămase: " + j.recovery_left + "." }),
        h("div", { class: "row-btns" },
          h("button", { type: "button", class: "btn", onclick: function () {
            askPassword("Coduri de rezervă noi", "Codurile vechi nu vor mai merge.").then(function (p) {
              if (p == null) return;
              api("recovery-new", { pass: p }).then(function (r) { if (!r.ok) return toast(msg(r), true); showCodes(r.recovery).then(function () { go("cont"); }); });
            });
          } }, "Coduri de rezervă noi"),
          h("button", { type: "button", class: "btn danger", onclick: function () {
            askPassword("Oprești codul din aplicație?", "Contul va fi protejat doar de parolă.").then(function (p) {
              if (p == null) return;
              api("totp-disable", { pass: p }).then(function (r) { if (!r.ok) return toast(msg(r), true); toast("Oprit."); go("cont"); });
            });
          } }, "Oprește"))]);
      return c;
    }
    add(c, [h("p", { text: "Oprit. Recomandat: pe lângă parolă, la autentificare se cere un cod de 6 cifre dintr-o aplicație (Google Authenticator, Microsoft Authenticator, 1Password, Apple Parole)." }),
      h("button", { type: "button", class: "btn primary", onclick: function () {
        api("totp-begin").then(function (r) {
          if (!r.ok) return toast(msg(r), true);
          var qrBox = h("div", { class: "qr", role: "img", "aria-label": "Cod QR pentru aplicația de autentificare" });
          try { var q = window.qrcode(0, "M"); q.addData(r.uri); q.make(); qrBox.appendChild(h("img", { src: q.createDataURL(5, 8), alt: "" })); } catch (e) {}
          var id = uid(), inp = h("input", { id: id, inputmode: "numeric", autocomplete: "one-time-code", maxlength: "6" });
          var err = h("p", { class: "err", role: "alert" });
          var body = [h("p", { text: "1. Scanează codul QR cu aplicația (sau scrie cheia de mai jos)." }), qrBox,
            h("p", { class: "small" }, "Cheie: ", h("code", { class: "secret", text: r.secret.replace(/(.{4})/g, "$1 ").trim() })),
            h("p", { text: "2. Scrie codul de 6 cifre afișat de aplicație." }), h("label", { for: id, text: "Cod" }), inp, err];
          var d = dialog("Pornește codul din aplicație", body, [{ label: "Anulează", value: null }, { label: "Confirmă", value: "ok", primary: true }]);
          d.then(function (v) {
            if (!v) return;
            api("totp-enable", { code: inp.value }).then(function (x) {
              if (!x.ok) { toast(msg(x), true); return; }
              S.totp = true; showCodes(x.recovery).then(function () { go("cont"); });
            });
          });
        });
      } }, "Pornește")]);
    return c;
  }

  function devicesCard(j) {
    var c = h("section", { class: "card pad" }, h("h2", { text: "Dispozitive ținute minte" }),
      h("p", { class: "muted small", text: "Pe acestea nu se cere codul din aplicație, 30 de zile. Dacă pierzi un telefon, scoate-l de aici." }));
    var ul = h("ul", { class: "rows" });
    if (!j.devices.length) ul.appendChild(h("li", { class: "muted", text: "Niciunul." }));
    j.devices.forEach(function (d) {
      ul.appendChild(h("li", { class: "row" }, h("div", {}, h("strong", { text: d.name }), d.current ? h("span", { class: "badge accent", text: "acesta" }) : null,
        h("p", { class: "small muted", text: "ținut minte din " + fmtDate(d.created) + " · folosit " + fmtDate(d.used) })),
        h("button", { type: "button", class: "btn small-btn danger", onclick: function () {
          api("device-revoke", { id: d.id }).then(function (r) { if (!r.ok) return toast(msg(r), true); toast("Scos."); go("cont"); });
        } }, "Uită-l")));
    });
    add(c, [ul, h("p", { class: "small muted", text: "Sesiuni deschise acum: " + j.sessions + "." }),
      j.sessions > 1 ? h("button", { type: "button", class: "btn small-btn", onclick: function () {
        api("logout-others").then(function (r) { if (!r.ok) return toast(msg(r), true); toast("Celelalte sesiuni au fost închise."); go("cont"); });
      } }, "Închide celelalte sesiuni") : null]);
    return c;
  }

  function passwordCard() {
    var a = passField("Parola actuală", "current-password"), b = passField("Parola nouă (minim 14 caractere)", "new-password"), c2 = passField("Parola nouă, încă o dată", "new-password");
    var err = h("p", { class: "err", role: "alert" });
    return h("section", { class: "card pad" }, h("h2", { text: "Schimbă parola" }),
      h("form", { novalidate: true, onsubmit: function (e) {
        e.preventDefault(); err.textContent = "";
        if (b[1].value.length < 14) { err.textContent = MSG["weak-password"]; return; }
        if (b[1].value !== c2[1].value) { err.textContent = "Parolele noi nu se potrivesc."; return; }
        api("password", { pass: a[1].value, new: b[1].value }).then(function (r) {
          if (!r.ok) { err.textContent = msg(r); return; }
          [a[1], b[1], c2[1]].forEach(function (x) { x.value = ""; }); toast("Parola a fost schimbată. Celelalte sesiuni și dispozitivele ținute minte au fost închise.");
        });
      } }, a, b, c2, h("button", { class: "btn primary", type: "submit" }, "Schimbă parola"), err),
      h("p", { class: "small muted", text: "Ai uitat parola? Pe calculator: python3 tools/hostlayer/panou-setup.py --password-only, apoi urci fișierul în husanudaniel/private/." }));
  }

  function loginsCard(j) {
    var RES = { ok: "intrat", fail: "parolă greșită", "bad-code": "cod greșit", wait: "blocat temporar", "password-ok": "parolă corectă, aștepta codul" };
    var ul = h("ul", { class: "rows" });
    j.logins.forEach(function (l) {
      ul.appendChild(h("li", { class: "row" + (l.result === "ok" ? "" : " bad") }, h("div", {},
        h("strong", { text: fmtDate(l.at) }), h("span", { class: "badge" + (l.result === "ok" ? " accent" : " warn"), text: RES[l.result] || l.result }),
        h("p", { class: "small muted", text: l.device + " · IP " + l.ip }))));
    });
    return h("section", { class: "card pad" }, h("h2", { text: "Ultimele autentificări" }), ul);
  }


  /* ------------------------------------------------------------ uploads (the server checks the real content; images become WebP) */
  var ACCEPT = { img: "image/jpeg,image/png,image/webp,image/gif", mp4: "video/mp4", pdf: "application/pdf", any: "image/jpeg,image/png,image/webp,image/gif,video/mp4,application/pdf" };
  var UPMSG = { "bad-file": "Fișierul nu e o imagine, un clip MP4 sau un PDF adevărat.", "too-large": "Fișierul e prea mare (imagini până la 20 MB, clipuri 25 MB, PDF 15 MB).", "no-gd": "Serverului îi lipsește prelucrarea imaginilor (GD)." };
  function fmtSize(n) { return n >= 1048576 ? (n / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(n / 1024)) + " KB"; }

  function sendFile(blob, name, posterFor) {
    var hd = { "X-CSRF": S.csrf, "X-Name": encodeURIComponent(name || "fisier"), "Content-Type": blob.type || "application/octet-stream" };
    if (posterFor) hd["X-Poster-For"] = posterFor;
    return fetch("/panou/?a=upload", { method: "POST", credentials: "same-origin", headers: hd, body: blob }).then(function (r) {
      return r.json().catch(function () { return { ok: false, code: "http-" + r.status }; });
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

  function uploadButton(type, multiple, done, label) {
    var id = uid();
    var inp = h("input", { id: id, type: "file", class: "sr", accept: ACCEPT[type] || ACCEPT.any, multiple: multiple || null, tabindex: "-1" });
    var btn = h("button", { type: "button", class: "btn small-btn", onclick: function () { inp.click(); } }, label || "Încarcă");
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
            h("span", { class: "small muted", text: fmtSize(f.size) + (f.live ? "" : " · încă nepublicat") }),
            f.used.length ? h("ul", { class: "used small" }, f.used.map(function (u) { return h("li", { text: u }); }))
              : h("span", { class: "badge warn", text: "nefolosit" })),
          h("div", { class: "row-btns" },
            h("a", { class: "btn small-btn", href: fileSrc(f.path), target: "_blank", rel: "noopener" }, "Deschide"),
            h("button", { type: "button", class: "btn small-btn danger", disabled: f.used.length ? true : null,
              title: f.used.length ? "E folosit: scoate-l întâi din conținut" : null, onclick: function () {
                confirmBox("Ștergi " + name + "?", "Fișierul dispare din site la următoarea publicare. Poți reveni din istoricul GitHub, nu din panou.", "Șterge", true).then(function (ok) {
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
      seg.appendChild(h("button", { type: "button", "aria-pressed": box === x[0] ? "true" : "false", onclick: function () { S.box = x[0]; go("mesaje"); } }, x[1]));
    });
    main.appendChild(seg);
    var list = h("div", { class: "msgs" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(list);
    api("messages", { box: box }).then(function (j) {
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
          if (det.open && m.status === "new") { m.status = "read"; det.classList.remove("new"); api("message-set", { id: m.id, status: "read" }).then(function (r) { if (r.ok) setUnread(r.unread); }); }
        });
        add(det, [h("summary", {}, h("span", { class: "sum-t" }, h("strong", { text: m.name }), h("span", { class: "muted small", text: fmtDate(m.at) + " · " + m.body.slice(0, 80) })),
          h("span", { class: "badges" }, isNew ? h("span", { class: "badge accent", text: "nou" }) : null)),
          h("div", { class: "item-body" },
            h("p", { class: "small" }, h("a", { href: "mailto:" + encodeURIComponent(m.email).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("Re: mesajul de pe husanudaniel.ro") }, m.email),
              " · pagina în " + (m.lang === "en" ? "engleză" : "română") + (m.mailed ? "" : " · nu a plecat pe email")),
            h("p", { class: "msg-body", text: m.body }),
            h("div", { class: "row-btns" },
              h("a", { class: "btn small-btn primary", href: "mailto:" + encodeURIComponent(m.email).replace(/%40/g, "@") + "?subject=" + encodeURIComponent("Re: mesajul de pe husanudaniel.ro") }, "Răspunde"),
              m.status === "archived" ? h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "read" }, "Mutat înapoi."); } }, "Mută la Primite")
                : h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "archived" }, "Arhivat."); } }, "Arhivează"),
              m.status !== "archived" ? h("button", { type: "button", class: "btn small-btn", onclick: function () { act("message-set", { id: m.id, status: "new" }); } }, "Marchează necitit") : null,
              h("button", { type: "button", class: "btn small-btn danger", onclick: function () {
                confirmBox("Ștergi mesajul de la " + m.name + "?", "Se șterge definitiv din panou (emailul primit rămâne în căsuța ta).", "Șterge", true).then(function (ok) { if (ok) act("message-delete", { id: m.id }, "Șters."); });
              } }, "Șterge")))]);
        list.appendChild(det);
      });
    });
  }

  /* ------------------------------------------------------------ Panou: the first page */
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

  function dashTab() {
    main.appendChild(h("h1", { class: "page-t", text: "Bună, " + S.user }));
    var grid = h("div", { class: "dash" }, h("p", { class: "muted", text: "Se încarcă…" }));
    main.appendChild(grid);
    Promise.all([api("dash"), S.ro ? Promise.resolve({ ok: true, cached: true }) : api("content")]).then(function (res) {
      var j = res[0], c = res[1];
      clear(grid);
      if (!j.ok) { grid.appendChild(h("p", { class: "err", role: "alert", text: msg(j) })); return; }
      if (c.ok && !c.cached) loadData(c);
      setUnread(j.unread);
      var v = j.visits || {};
      var visits = h("section", { class: "card pad tile" }, h("h2", { text: "Vizite" }));
      if (v.ok) {
        add(visits, [h("div", { class: "nums" },
          h("p", {}, h("strong", { text: String(v.today) }), h("span", { class: "small muted", text: "azi" })),
          h("p", {}, h("strong", { text: String(v.week) }), h("span", { class: "small muted", text: "7 zile" })),
          h("p", {}, h("strong", { text: String(v.month) }), h("span", { class: "small muted", text: "30 de zile" }))),
          v.days && v.days.length ? spark(v.days) : null,
          v.top && v.top.length ? h("ol", { class: "top small" }, v.top.map(function (t) { return h("li", {}, h("span", { text: t.path === "/" ? "Pagina principală" : t.path }), h("b", { text: String(t.count) })); })) : null,
          h("p", { class: "small muted", text: "De la GoatCounter" + (v.stale ? " (date mai vechi: nu răspunde acum)" : "") + ". Vizitatorii cu blocare de reclame nu sunt numărați." })]);
      } else visits.appendChild(h("p", { class: "muted", text: "Statisticile nu sunt disponibile acum (lipsește tokenul GoatCounter sau serviciul nu răspunde)." }));
      var mail = h("section", { class: "card pad tile" }, h("h2", { text: "Mesaje" }),
        h("p", { class: "big" }, h("strong", { text: String(j.unread) }), " ", j.unread === 1 ? "necitit" : "necitite"),
        h("button", { type: "button", class: "btn small-btn", onclick: function () { go("mesaje"); } }, "Deschide Mesaje"));
      var P = j.publish || {};
      var pub = h("section", { class: "card pad tile" }, h("h2", { text: "Ultima publicare" }),
        h("p", {}, h("span", { class: "badge " + (P.state === "live" ? "accent" : "warn"), text: P.state === "live" ? "site-ul e la zi" : "se publică sau așteaptă" })),
        h("p", { class: "small", text: fmtDate(P.date) + " · " + String(P.message || "").split("\n")[0] }),
        h("button", { type: "button", class: "btn small-btn", onclick: function () { go("istoric"); } }, "Istoric"));
      var todo = (j.todo || []).slice();
      var miss = S.ro ? missingCount() : 0;
      if (miss) todo.push({ id: "tr", text: miss + (miss === 1 ? " text nu are traducere în engleză." : " texte nu au traducere în engleză."), go: "" });
      var fix = h("section", { class: "card pad tile wide" }, h("h2", { text: "De corectat" }));
      if (!todo.length) fix.appendChild(h("p", { class: "muted", text: "Nimic. Totul arată bine." }));
      else fix.appendChild(h("ul", { class: "todo" }, todo.map(function (t) {
        return h("li", {}, h("span", { text: t.text }), h("button", { type: "button", class: "btn small-btn", onclick: function () {
          if (t.go) S.open["sec:" + t.go] = true;
          go("continut");
        } }, "Rezolvă"));
      })));
      add(grid, [fix, visits, mail, pub]);
    });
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
