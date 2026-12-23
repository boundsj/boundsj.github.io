/* Apply light or dark before paint. Migrate legacy choices and follow the system
   when there is no recognized preference. Share this state with the header. */
(function () {
  "use strict";
  var key = "bounds-crt";
  var root = document.documentElement;
  function normalize(mode) {
    if (mode === "paper") return "light";
    if (mode === "crt" || mode === "green" || mode === "amber" || mode === "arcade") return "dark";
    return mode === "light" || mode === "dark" ? mode : null;
  }
  function read() {
    var saved = null;
    try {
      saved = localStorage.getItem(key);
      var mode = normalize(saved);
      if (mode && mode !== saved) localStorage.setItem(key, mode);
      return mode;
    } catch (e) { return normalize(saved); }
  }
  function mq(q) { try { return !!(window.matchMedia && window.matchMedia(q).matches); } catch (e) { return false; } }
  function system() { return mq("(prefers-color-scheme: dark)") ? "dark" : "light"; }
  function apply(mode) {
    root.classList.toggle("crt", mode === "dark");
    root.dataset.theme = mode;
  }
  window.boundsTheme = { key: key, read: read, system: system, apply: apply };
  apply(read() || system());
})();
