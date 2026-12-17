/* Project demo clips: a muted, looping phone recording, first in the project's screens gallery.
   Used by the open project page (wow.js) and by the standalone pages (tools/build-pages.js).
   Plays only while it is on screen and the tab is visible; tap = pause / play.
   With „reduced motion” it never starts by itself: the poster and a play button are shown. */
(function () {
  "use strict";
  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches, io = null, boxes = [];

  function sync(b) {
    if (b.seen && b.want && !document.hidden) {
      var p = b.v.play();
      // refused (e.g. iPhone in low power mode): leave the play button up
      if (p && p.catch) p.catch(function (err) { if (err && err.name === "NotAllowedError") { b.want = false; sync(b); } });
    } else b.v.pause();
    b.box.classList.toggle("paused", !b.want);
  }
  function wire(root) {
    if (io) io.disconnect();
    boxes.forEach(function (b) { b.v.pause(); });
    boxes = [].map.call(root.querySelectorAll(".xv-demo"), function (box) {
      var b = { box: box, v: box.querySelector("video"), seen: false, want: !reduce && "IntersectionObserver" in window };
      b.v.muted = true;
      box.querySelector("button").addEventListener("click", function () { b.want = !b.want; b.seen = true; sync(b); });
      sync(b);
      return b;
    });
    if (!boxes.length || !("IntersectionObserver" in window)) return;
    io = new IntersectionObserver(function (en) {
      en.forEach(function (x) { boxes.forEach(function (b) { if (b.box === x.target) { b.seen = x.isIntersecting; sync(b); } }); });
    }, { threshold: .35 });
    boxes.forEach(function (b) { io.observe(b.box); });
  }
  document.addEventListener("visibilitychange", function () { boxes.forEach(sync); });
  window.Demo = { wire: wire };
  if (document.body && document.body.classList.contains("pp")) wire(document);
})();
