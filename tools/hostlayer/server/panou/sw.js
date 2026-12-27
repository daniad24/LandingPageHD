/* Panou: the service worker of the phone app. Its scope is /panou/, so the public site never passes through it.
   It keeps NO cache at all: every file and answer comes from the server, so nothing private stays on the phone and a new
   version of the panel can never hide behind an old copy. It does two things: a plain page when there is no connection,
   and the notifications. A notification says only what kind of thing arrived, because it shows on the lock screen. */
"use strict";
var TEST = self.location.hostname !== "husanudaniel.ro";
var KINDS = {
  message: { title: "Mesaj nou", body: "Ai primit un mesaj prin formularul de contact.", page: "mesaje" },
  recommendation: { title: "Recomandare nouă", body: "O recomandare așteaptă aprobarea ta.", page: "recomandari" },
  test: { title: "Notificările merg", body: "Așa vei afla când primești ceva nou.", page: "cont" }
};
var OFFLINE = '<!doctype html><html lang="ro"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Fără conexiune – Panou</title><style>' +
  "body{margin:0;min-height:100vh;display:grid;place-items:center;font:500 17px/1.5 -apple-system,system-ui,sans-serif;background:#efe9e1;color:#1a1714;text-align:center}" +
  "main{padding:24px;max-width:340px}h1{font-size:24px;margin:0 0 8px}a{display:inline-block;margin-top:12px;padding:12px 22px;border-radius:999px;background:#c2410c;color:#fff;text-decoration:none;font-weight:700}" +
  "@media(prefers-color-scheme:dark){body{background:#13100e;color:#f5efe8}}</style></head><body><main><h1>Fără conexiune</h1><p>Panoul are nevoie de internet. Verifică semnalul și încearcă din nou.</p>" +
  '<a href="/panou/">Încearcă din nou</a></main></body></html>';

self.addEventListener("install", function () { self.skipWaiting(); });
self.addEventListener("activate", function (e) { e.waitUntil(self.clients.claim()); });

/* only opening the page; everything else (files, answers, messages) goes to the network as if there were no worker */
self.addEventListener("fetch", function (e) {
  if (e.request.mode !== "navigate" || e.request.method !== "GET") return;
  e.respondWith(fetch(e.request).catch(function () {
    return new Response(OFFLINE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'" } });
  }));
});

self.addEventListener("push", function (e) {
  var kind = "";
  try { kind = e.data.json().kind; } catch (err) {}
  var k = Object.prototype.hasOwnProperty.call(KINDS, kind) ? KINDS[kind] : { title: "Noutăți în panou", body: "Deschide panoul ca să vezi.", page: "acasa" };
  e.waitUntil(self.registration.showNotification(k.title, { body: k.body + (TEST ? " (adresa de test)" : ""), tag: "panou-" + k.page, renotify: true, lang: "ro",
    icon: "/panou/icons/icon-192.png", badge: "/panou/icons/badge-96.png", data: { page: k.page } }));
});

self.addEventListener("notificationclick", function (e) {
  e.notification.close();
  var page = (e.notification.data || {}).page || "acasa", url = "/panou/#" + page;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(function (list) {
    var c = list.filter(function (x) { return new URL(x.url).pathname === "/panou/"; })[0];
    if (!c) return self.clients.openWindow(url);
    c.postMessage({ go: page });
    return c.focus().catch(function () { return self.clients.openWindow(url); });
  }));
});
