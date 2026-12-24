/* Apply the saved choice or the local, date-sensitive default before paint. */
(function () {
  "use strict";
  var key = "bounds-crt";
  var root = document.documentElement;
  function normalize(mode) {
    if (mode === "paper") return "light";
    if (mode === "crt" || mode === "green" || mode === "amber" || mode === "arcade") return "dark";
    return mode === "light" || mode === "dark" || mode === "holiday" ? mode : null;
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
  var cutoff = new Date(2027, 0, 2).getTime();
  function system() { return mq("(prefers-color-scheme: dark)") ? "dark" : "light"; }
  function automatic() { return Date.now() < cutoff ? "holiday" : system(); }
  function apply(mode) {
    root.classList.toggle("crt", mode !== "light");
    root.dataset.theme = mode;
  }
  window.boundsTheme = { key: key, read: read, system: system, automatic: automatic, cutoff: cutoff, apply: apply };
  var mode = read() || automatic();
  apply(mode);
  if (mode === "holiday") {
    // Parser-inserted CSS blocks first paint. Both URLs are Hugo fingerprints.
    var assets = window.boundsHolidayAssets;
    document.write('<link id="holiday-css" rel="stylesheet" href="' + assets.css + '" integrity="' + assets.cssSri +
      '"><script defer src="' + assets.js + '" integrity="' + assets.jsSri + '"><\/script>');
  }
})();
