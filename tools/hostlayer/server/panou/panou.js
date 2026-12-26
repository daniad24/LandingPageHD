/* Panou husanudaniel.ro – the foundation: sign-in (passkey, password + code), "Ține-mă minte", the shell, the account.
   Talks only to /panou/?a=… (same origin); no secret ever reaches the page. */
(function () {
  "use strict";

  var S = { csrf: "", user: "", idle: 1800, remember: false, totp: false, tab: "acasa", lastActive: Date.now() };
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
    "github-unreachable": "GitHub nu răspunde acum. Încearcă din nou peste un minut.", "github-denied": "GitHub a refuzat tokenul (expirat sau fără drepturi pe repo).",
    "github-error": "GitHub a răspuns cu o eroare.", "github-config": "Configurarea GitHub de pe server nu e validă.", "bad-token": "Tokenul nu e bun: nu poate scrie în repo-ul site-ului sau are altă formă.",
    "totp-expired": "Configurarea a expirat. Pornește din nou.", "server-error": "Eroare pe server. Încearcă din nou.", "not-found": "Nu există.",
    "https-required": "Panoul merge doar prin HTTPS.", "passkey-failed": "Passkey-ul n-a fost acceptat.", "passkey-expired": "A durat prea mult. Încearcă din nou.",
    "passkey-exists": "Passkey-ul acesta e deja adăugat.", "no-passkey": "Nu ai niciun passkey.", "too-many": "Prea multe passkey-uri."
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
    if (left <= 0) { api("logout"); loggedOut("Ai fost deconectat după 30 de minute fără activitate."); return; }
    if (left < 60000 && !warn) {
      document.body.appendChild(h("div", { id: "idle-warn", class: "idle card", role: "alert" },
        h("p", { text: "Te deconectez în curând, pentru că nu ai mai folosit panoul." }),
        h("button", { class: "btn primary", type: "button", onclick: function () { S.lastActive = Date.now(); api("me"); this.parentNode.remove(); } }, "Rămân conectat")));
    } else if (left >= 60000 && warn) warn.remove();
  }, 5000);

  /* ------------------------------------------------------------ sign in */
  function loggedOut(text) {
    S.csrf = "";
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
    S.csrf = j.csrf; S.user = j.user; S.idle = j.idle || 1800; S.remember = !!j.remember; S.totp = !!j.totp; S.passkeys = j.passkeys || 0; S.lastActive = Date.now();
    shell();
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
    ["cont", "Cont", "M12 12a5 5 0 1 0-5-5 5 5 0 0 0 5 5zm0 2c-4 0-8 2-8 5v2h16v-2c0-3-4-5-8-5z"]];
  var main;

  function shell() {
    document.title = "Panou – husanudaniel.ro";
    var nav = h("nav", { class: "tabs", "aria-label": "Secțiuni" });
    TABS.forEach(function (t) {
      nav.appendChild(h("button", { type: "button", class: "tab", "data-tab": t[0], "aria-current": S.tab === t[0] ? "page" : null,
        onclick: function () { go(t[0]); } }, icon(t[2]), h("span", { text: t[1] })));
    });
    var top = h("header", { class: "top" }, h("div", { class: "bar card" },
      h("a", { class: "brand", href: "/", target: "_blank", rel: "noopener" }, "husanudaniel.ro"),
      h("span", { class: "muted who", text: S.user }),
      h("button", { class: "icon-btn", type: "button", "aria-label": "Schimbă tema (luminoasă / întunecată)", onclick: toggleTheme }, icon("M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z")),
      h("button", { class: "btn small-btn", type: "button", onclick: function () { api("logout").then(function () { loggedOut("Ai ieșit din panou."); }); } }, "Ieși")));
    main = h("main", { id: "main", class: "wrap", tabindex: "-1" });
    clear(app);
    add(app, [top, nav, main]);
    go(S.tab, true);
  }

  function go(tab, first) {
    S.tab = tab;
    document.querySelectorAll(".tab").forEach(function (b) { if (b.getAttribute("data-tab") === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    clear(main);
    ({ acasa: homeTab, cont: accountTab })[tab]();
    if (!first) { main.focus({ preventScroll: true }); window.scrollTo(0, 0); }
  }

  function homeTab() {
    main.appendChild(h("h1", { class: "page-t", text: "Bună, " + S.user }));
    var cards = [];
    if (hasPasskeys && !S.passkeys) cards.push(h("section", { class: "card pad" }, h("h2", { text: "Adaugă un passkey" }),
      h("p", { text: "Cu un passkey intri cu Face ID, amprenta sau PIN-ul telefonului, fără parolă. Parola rămâne de rezervă." }),
      h("button", { type: "button", class: "btn primary", onclick: function () { addPasskey().then(function (ok) { if (ok) go("acasa"); }); } }, "Adaugă passkey")));
    cards.push(h("section", { class: "card pad" }, h("h2", { text: "Panoul e pregătit" }),
      h("p", { class: "muted", text: "Secțiunile pentru conținut, mesaje și restul vin în pașii următori. Contul și securitatea sunt în „Cont”." })));
    add(main, cards);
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
      add(box, [passkeysCard(j), passwordCard(j), devicesCard(j), tokensCard(), loginsCard(j)]);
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
        confirmBox("Ieși de peste tot?", "Se închid toate sesiunile, inclusiv aceasta, și se uită toate dispozitivele. Passkey-urile rămân.", "Ieși de peste tot", true).then(function (ok) {
          if (ok) api("logout-all").then(function (r) { if (!r.ok) return toast(msg(r), true); S.remember = false; loggedOut("Ai ieșit de peste tot."); });
        });
      } }, "Ieși de peste tot"));
  }

  function tokensCard() {
    var c = h("section", { class: "card pad" }, h("h2", { text: "Legături cu alte servicii" }),
      h("p", { class: "muted small", text: "Tokenurile stau doar pe server. Nu se afișează niciodată; le poți doar înlocui." }));
    var status = h("p", { class: "small", "aria-live": "polite" });
    function replace(kind, label) {
      var id = uid(), inp = h("input", { id: id, type: "password", autocomplete: "off", spellcheck: "false" });
      dialog("Token nou: " + label, [h("label", { for: id, text: "Lipește tokenul" }), inp,
        kind === "github" ? h("p", { class: "small muted", text: "Fine-grained, doar pentru repo-ul LandingPageHD: Contents (citire și scriere), Actions (citire). Îl verific înainte să-l păstrez." }) : null],
        [{ label: "Anulează", value: null }, { label: "Înlocuiește", value: true, primary: true }]).then(function (v) {
        if (!v || !inp.value.trim()) return;
        secure("token-set", { kind: kind, token: inp.value.trim() }).then(function (r) {
          if (!r.ok) { if (r.code !== "cancelled") toast(msg(r), true); return; }
          toast("Tokenul a fost înlocuit.");
        });
      });
    }
    add(c, [h("div", { class: "row-btns" },
      h("button", { type: "button", class: "btn small-btn", onclick: function () {
        status.textContent = "Verific…";
        api("github-check").then(function (r) { status.textContent = r.ok ? "GitHub: merge (main la " + r.head + ")." : msg(r); });
      } }, "Verifică GitHub"),
      h("button", { type: "button", class: "btn small-btn", onclick: function () { replace("github", "GitHub"); } }, "Înlocuiește tokenul GitHub"),
      h("button", { type: "button", class: "btn small-btn", onclick: function () { replace("goatcounter", "GoatCounter"); } }, "Înlocuiește tokenul GoatCounter")), status]);
    return c;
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
