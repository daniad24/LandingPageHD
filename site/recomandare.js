/* /recomandare/#<token>: the page a client gets from Daniel. The token is after "#", so the browser never sends it with a
   request (no log, no Referer) and no statistics run here. Opening only asks the panel what the link is for; only sending
   uses it up. The preview is drawn by the same code as the site's own section (MORE.quotes). */
(function () {
  "use strict";
  var C = window.CV, e = C.esc, G = window.GLASS, root = document.getElementById("rc");
  var T = {
    ro: { title: "O recomandare pentru Daniel", hi: "Salut", intro: "Scrie în câteva rânduri cum a fost să lucrăm împreună. Textul apare pe site doar după ce îl aprob.",
      quote: "Recomandarea ta", name: "Numele tău", role: "Funcția", company: "Firma", opt: "opțional", preview: "Exact așa va apărea pe site:",
      remove: "Te poți răzgândi oricând: scrie-mi și o scot de pe site", send: "Trimite recomandarea", sending: "Se trimite…",
      needText: "Scrie textul recomandării.", needName: "Scrie-ți numele.", needOk: "Bifează acordul ca s-o pot publica.",
      thanks: "Mulțumesc!", got: "Recomandarea a ajuns la mine. O public după ce o citesc.", once: "Linkul s-a închis: nu mai poate fi folosit.",
      unknown: "Linkul nu e bun sau e incomplet. Deschide-l din nou din mesajul primit.", used: "Linkul a fost deja folosit. Dacă vrei să schimbi ceva, scrie-mi.",
      expired: "Linkul a expirat. Cere-mi unul nou.", revoked: "Linkul a fost închis. Cere-mi unul nou.", here: "Pagina nu merge acum. Încearcă mai târziu sau scrie-mi.",
      fail: "Nu s-a trimis. Textul e încă aici, încearcă din nou.", sample: "Textul tău apare aici.", sampleName: "Numele tău", site: "Vezi site-ul" },
    en: { title: "A recommendation for Daniel", hi: "Hi", intro: "Write a few lines about what it was like to work together. It appears on the site only after I approve it.",
      quote: "Your recommendation", name: "Your name", role: "Your role", company: "Company", opt: "optional", preview: "This is exactly how it will look on the site:",
      remove: "You can change your mind at any time: write to me and I will take it off the site", send: "Send the recommendation", sending: "Sending…",
      needText: "Please write your recommendation.", needName: "Please write your name.", needOk: "Please tick the box so I can publish it.",
      thanks: "Thank you!", got: "I have received your recommendation. I will publish it after reading it.", once: "The link is now closed and cannot be used again.",
      unknown: "This link is wrong or incomplete. Please open it again from the message you got.", used: "This link has already been used. If you want to change something, write to me.",
      expired: "This link has expired. Ask me for a new one.", revoked: "This link has been closed. Ask me for a new one.", here: "This page is not working right now. Try again later or write to me.",
      fail: "It was not sent. Your text is still here, please try again.", sample: "Your text appears here.", sampleName: "Your name", site: "See the site" }
  };
  var lang = /[?&]lang=en\b/.test(location.search) ? "en" : "ro", mail = "", token = "";
  function L(k) { return T[lang][k]; }
  function setLang(l) { lang = l === "en" ? "en" : "ro"; G.setLang(lang); document.title = lang === "en" ? "A recommendation for Daniel Husanu" : "O recomandare pentru Daniel Husanu"; }
  function mailLink() { return mail ? ' <a href="mailto:' + e(mail) + '">' + e(mail) + "</a>" : ""; }
  function api(a, body) {
    return fetch("/panou/?a=" + a, { method: "POST", credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store",
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then(function (r) { return r.json(); });
  }
  function say(title, text, extra) {
    root.innerHTML = '<section class="glass rc-box" role="status"><h1 tabindex="-1">' + e(title) + "</h1><p>" + e(text) + "</p>" + (extra || "") +
      '<p><a class="btn" style="text-decoration:none" href="/' + (lang === "en" ? "?lang=en" : "") + '">' + e(L("site")) + "</a></p></section>";
    root.querySelector("h1").focus();
  }
  function clean(s) { return s.replace(/\s+/g, " ").trim(); }

  function form(inv) {
    function field(n, max, extra) { return '<label class="f"><span>' + e(L(n)) + (extra ? " <small>(" + e(L("opt")) + ")</small>" : "") + '</span><input name="' + n + '" maxlength="' + max + '"' + (n === "name" ? ' autocomplete="name"' : n === "company" ? ' autocomplete="organization"' : ' autocomplete="organization-title"') + "></label>"; }
    root.innerHTML = '<section class="glass rc-box"><h1>' + e(L("title")) + "</h1><p>" + e((inv.name ? L("hi") + ", " + inv.name + "! " : "") + L("intro")) + "</p>" +
      '<form novalidate><label class="f"><span>' + e(L("quote")) + '</span><textarea name="quote" rows="6" maxlength="800"></textarea></label>' +
      field("name", 80) + '<div class="two">' + field("role", 80, 1) + field("company", 80, 1) + "</div></form></section>" +
      '<p class="soft" style="margin:6px 6px 0">' + e(L("preview")) + '</p><div id="pv" aria-live="off"></div>' +
      '<section class="glass rc-box"><label class="ok"><input type="checkbox" name="consent"><span>' + e(inv.consent) + "</span></label>" +
      '<p class="soft" style="margin-top:12px">' + e(L("remove")) + (mail ? ":" + mailLink() : "") + ".</p>" +
      '<p class="err" role="alert"></p><button type="button" class="btn accent" id="go">' + e(L("send")) + "</button></section>";
    var f = root.querySelector("form"), ok = root.querySelector("[name=consent]"), err = root.querySelector(".err"), btn = document.getElementById("go"), pv = document.getElementById("pv");
    f.elements.namedItem("name").value = inv.name;
    function v(n) { return clean(f.elements.namedItem(n).value); }
    function draw() {
      pv.innerHTML = window.MORE.quotes({ testimonials: [{ quote: v("quote") || L("sample"), name: v("name") || L("sampleName"), role: v("role"), company: v("company") }] })
        .replace(" data-in", "").replace(' id="recomandari"', "");
    }
    f.addEventListener("input", draw); draw();
    f.addEventListener("submit", function (ev) { ev.preventDefault(); });
    btn.addEventListener("click", function () {
      err.textContent = "";
      if (!v("quote")) { err.textContent = L("needText"); f.elements.namedItem("quote").focus(); return; }
      if (!v("name")) { err.textContent = L("needName"); f.elements.namedItem("name").focus(); return; }
      if (!ok.checked) { err.textContent = L("needOk"); ok.focus(); return; }
      btn.disabled = true; btn.textContent = L("sending");
      api("recommend-send", { token: token, quote: v("quote"), name: v("name"), role: v("role"), company: v("company"), consent: inv.consent }).then(function (j) {
        if (j.ok) return say(L("thanks"), L("got") + " " + L("once"), '<p class="soft">' + e(L("remove")) + (mail ? ":" + mailLink() : "") + ".</p>");
        if (T[lang][j.code]) return say(L("title"), L(j.code), mailLink() ? "<p>" + mailLink() + "</p>" : "");
        throw new Error(j.code);
      }).catch(function () { err.textContent = L("fail"); btn.disabled = false; btn.textContent = L("send"); });
    });
  }

  function open() {
    token = location.hash.slice(1); setLang(lang);
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return say(L("title"), L("unknown"));
    api("recommend-open", { token: token }).then(function (j) {
      mail = j.mail || ""; if (j.lang) setLang(j.lang);
      if (j.ok) form(j); else say(L("title"), T[lang][j.code] ? L(j.code) : L("here"), mailLink() ? "<p>" + mailLink() + "</p>" : "");
    }).catch(function () { say(L("title"), L("here")); });
  }
  window.addEventListener("hashchange", open);
  open();
})();
