/* Sets the theme before the page paints: the saved choice, otherwise the device setting. */
(function () {
  var t = null;
  try { t = localStorage.getItem("theme"); } catch (e) {}
  // in the panel's preview the theme comes from the address (?panou-preview&theme=dark), without saving it
  var q = /[?&]panou-preview\b/.test(location.search) && (location.search.match(/[?&]theme=(light|dark)\b/) || [])[1];
  if (q) t = q;
  if (t !== "light" && t !== "dark") t = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", t);
})();
