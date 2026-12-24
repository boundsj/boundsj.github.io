/* ============================================================================
   bounds.dev — theme.js
   Vanilla JS (no modules), first file in the deferred bundle:
     (a) Theme selection, saved preferences, seasonal assets and Mapbox styles.
     (b) Typed subtitle on the home page (respects prefers-reduced-motion).
     (c) Per-image dithering via window.ditherInit().
     (d) Lazy Mapbox: the library loads once, when a map nears the viewport;
         each map is created once and kept in an array for restyling.
   window.boundsTrack(name, params) is the one hook every module uses to report
   an interaction; analytics.js decides what (if anything) to do with it.
   ============================================================================ */
(function () {
  "use strict";

  var theme = window.boundsTheme;
  var maps = []; // module-scoped Mapbox map instances, for restyling on toggle.

  window.boundsTrack = function (name, params) {
    try {
      document.dispatchEvent(new CustomEvent("bounds:track", { detail: { name: name, params: params || {} } }));
    } catch (e) { /* ignore */ }
  };

  /* ---------- THEMES ---------- */
  function isCrt() {
    return document.documentElement.classList.contains("crt");
  }

  function applyMapStyles() {
    var dark = isCrt();
    for (var i = 0; i < maps.length; i++) {
      var entry = maps[i];
      if (!entry || !entry.map) continue;
      try {
        entry.map.setStyle(dark ? entry.darkStyle : entry.lightStyle);
      } catch (e) { /* ignore */ }
    }
  }

  // A failed link can still expose a sheet in Chrome. Check the applied CSS.
  function holidayReady() {
    return window.boundsHoliday &&
      getComputedStyle(document.documentElement).getPropertyValue("--holiday-ready").trim() === "1";
  }

  // A saved or automatic holiday has already requested both files in the head.
  // On first selection from another theme, wait for both before the wipe.
  var holidayLoad;
  function loadHoliday() {
    if (holidayLoad) return holidayLoad;
    if (holidayReady()) return Promise.resolve();
    var assets = window.boundsHolidayAssets;
    var link = document.createElement("link");
    link.id = "holiday-css";
    link.rel = "stylesheet";
    link.href = assets.css;
    link.integrity = assets.cssSri;
    var script = document.createElement("script");
    script.src = assets.js;
    script.integrity = assets.jsSri;
    function load(node) {
      return new Promise(function (resolve, reject) {
        node.onload = resolve;
        node.onerror = reject;
        document.head.appendChild(node);
      });
    }
    holidayLoad = Promise.all([load(link), window.boundsHoliday || load(script)]).then(function () {
      if (!holidayReady()) throw new Error("Holiday assets did not apply");
    }).catch(function (error) {
      link.remove();
      throw error;
    }).finally(function () {
      script.remove();
      holidayLoad = null;
    });
    return holidayLoad;
  }

  function initCrtToggle() {
    var buttons = document.querySelectorAll("[data-theme-mode]");
    var preference = theme.read();
    var manual = !!preference;
    var systemTheme = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    var selection = 0; // every press takes a number; only the latest press may apply
    var endHoliday, midnight, requested;

    function discardSheet() {
      var sheet = document.getElementById("holiday-css");
      if (sheet && !holidayLoad) sheet.remove();
    }
    function applyTheme(mode) {
      if (endHoliday) endHoliday();
      endHoliday = null;
      theme.apply(mode);
      if (mode === "holiday") endHoliday = window.boundsHoliday();
      else discardSheet();
      buttons.forEach(function (button) {
        button.setAttribute("aria-pressed", String(button.dataset.themeMode === mode));
      });
      applyMapStyles();
    }

    function followSystem() {
      if (manual || seasonal) return;
      var mode = theme.system();
      if (mode !== document.documentElement.dataset.theme) applyTheme(mode);
    }
    function stopCutoff() {
      if (!seasonal) return;
      seasonal = false;
      clearTimeout(midnight);
      document.removeEventListener("visibilitychange", scheduleCutoff);
      window.removeEventListener("pageshow", scheduleCutoff);
    }
    function scheduleCutoff() {
      // A sleeping laptop or a page restored from the back/forward cache may
      // have crossed midnight without advancing the original timer.
      clearTimeout(midnight);
      if (document.hidden) return;
      var remaining = theme.cutoff - Date.now();
      if (remaining > 0) midnight = setTimeout(scheduleCutoff, Math.min(remaining, 2147483647));
      else {
        stopCutoff();
        followSystem();
      }
    }
    var initial = preference || theme.automatic();
    if (initial === "holiday" && !holidayReady()) initial = manual ? "dark" : theme.system();
    var seasonal = !manual && initial === "holiday";
    applyTheme(initial);
    if (seasonal) {
      document.addEventListener("visibilitychange", scheduleCutoff);
      window.addEventListener("pageshow", scheduleCutoff);
      scheduleCutoff();
    }
    if (systemTheme) systemTheme.addEventListener("change", followSystem);

    buttons.forEach(function (button) {
      button.addEventListener("click", function () {
        var mode = button.dataset.themeMode;
        requested = mode;
        var from = document.documentElement.dataset.theme;
        var ticket = ++selection;
        manual = true;
        stopCutoff();
        if (mode === from) {
          if (mode !== "holiday") discardSheet();
        } else {
          // A view transition can defer the swap. Only the latest press may apply.
          var swap = function () {
            if (ticket !== selection) return;
            applyTheme(mode);
            window.boundsTrack("theme_change", { theme_from: from, theme_to: mode });
          };
          var start = function () {
            if (ticket !== selection) {
              if (requested !== "holiday") discardSheet();
              return;
            }
            if (window.boundsThemeTransition) window.boundsThemeTransition(button, swap);
            else swap();
          };
          if (mode === "holiday") loadHoliday().then(start, function () { /* keep the current theme */ });
          else start();
        }
        try {
          localStorage.setItem(theme.key, mode);
        } catch (e) { /* ignore */ }
      });
    });
  }

  /* ---------- TYPED SUBTITLE ---------- */
  function makeCursor() {
    var c = document.createElement("span");
    c.className = "kc-cursor";
    c.setAttribute("aria-hidden", "true");
    return c;
  }

  function initTypedSubtitle() {
    var el = document.querySelector(".kc-typeline[data-type-text]");
    if (!el) return;
    var text = el.getAttribute("data-type-text") || el.textContent || "";
    var reduce = false;
    try {
      reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch (e) { reduce = false; }

    if (reduce) {
      // Leave the text in place, just append a blinking cursor.
      el.appendChild(makeCursor());
      return;
    }

    el.textContent = "";
    var cursor = makeCursor();
    el.appendChild(cursor);
    var i = 0;
    function step() {
      if (i < text.length) {
        cursor.insertAdjacentText("beforebegin", text.charAt(i));
        i++;
        setTimeout(step, 42);
      }
    }
    setTimeout(step, 42);
  }

  /* ---------- DITHER ---------- */
  function initDither() {
    if (typeof window.ditherInit === "function") {
      try { window.ditherInit(); } catch (e) { /* ignore */ }
    }
  }

  /* ---------- MAPBOX (lazy) ---------- */
  function decodeEntities(str) {
    var ta = document.createElement("textarea");
    ta.innerHTML = str;
    return ta.value;
  }

  var mapboxReady = null; // one shared loader promise for every map on the page
  function loadMapbox() {
    if (mapboxReady) return mapboxReady;
    var cfg = window.boundsMapbox || {};
    mapboxReady = new Promise(function (resolve, reject) {
      if (window.mapboxgl) { resolve(window.mapboxgl); return; }
      if (!cfg.js) { reject(new Error("no mapbox config")); return; }
      if (cfg.css) {
        var link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = cfg.css;
        document.head.appendChild(link);
      }
      var script = document.createElement("script");
      script.src = cfg.js;
      script.async = true;
      script.onload = function () { window.mapboxgl ? resolve(window.mapboxgl) : reject(new Error("mapbox missing")); };
      script.onerror = function () { reject(new Error("mapbox failed to load")); };
      document.head.appendChild(script);
    });
    return mapboxReady;
  }

  function createMap(el) {
    if (el.dataset.mapReady) return;
    el.dataset.mapReady = "pending";
    var raw = el.getAttribute("data-mapbox");
    var opts;
    try {
      opts = JSON.parse(decodeEntities(raw || ""));
    } catch (e) {
      opts = null; // malformed JSON
    }
    if (!opts) { mapFailed(el); return; }

    var lng = parseFloat(opts.lng);
    var lat = parseFloat(opts.lat);
    var zoom = opts.zoom != null ? parseFloat(opts.zoom) : 10;
    var lightStyle = opts.lightStyle;
    var darkStyle = opts.darkStyle || opts.lightStyle;

    try {
      if (window.mapboxgl.supported && !window.mapboxgl.supported()) throw new Error("WebGL unavailable");
      window.mapboxgl.accessToken = window.boundsMapbox.accessToken;
      var map = new window.mapboxgl.Map({
        container: el.id,
        center: [lng, lat],
        zoom: zoom,
        minZoom: 0.2,
        style: isCrt() ? darkStyle : lightStyle, // resolved now, so a theme change before load is honored
        attributionControl: false
      });

      if (opts.marked) {
        new window.mapboxgl.Marker().setLngLat([lng, lat]).addTo(map);
      }
      if (opts.navigation) {
        map.addControl(new window.mapboxgl.NavigationControl(), "bottom-right");
      }
      if (opts.scale) {
        map.addControl(new window.mapboxgl.ScaleControl());
      }
      if (opts.fullscreen) {
        map.addControl(new window.mapboxgl.FullscreenControl());
      }

      maps.push({ map: map, lightStyle: lightStyle, darkStyle: darkStyle });
      el.dataset.mapReady = "1";
    } catch (e) {
      // Constructor failures (e.g. no WebGL) can leave partial Mapbox markup behind: clear it.
      el.innerHTML = "";
      el.className = el.className.split(/\s+/).filter(function (c) { return c && c.indexOf("mapboxgl") !== 0; }).join(" ");
      mapFailed(el);
    }
  }

  function mapFailed(el) {
    if (el.dataset.mapReady && el.dataset.mapReady !== "pending") return;
    el.dataset.mapReady = "failed";
    el.classList.add("mapbox--failed");
    el.setAttribute("aria-label", "Map of the photo location (unavailable)");
    var note = document.createElement("p");
    note.className = "mapbox__fallback";
    note.textContent = "Map unavailable.";
    el.appendChild(note);
  }

  function initMapbox() {
    var els = document.querySelectorAll(".mapbox[data-mapbox]");
    if (!els.length || !window.boundsMapbox) return;

    function start(el) {
      loadMapbox().then(function () { createMap(el); }, function () { mapFailed(el); });
    }

    if (!("IntersectionObserver" in window)) {
      els.forEach(start);
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        start(entry.target);
      });
    }, { rootMargin: "600px 0px" });
    els.forEach(function (el) { io.observe(el); });
  }

  /* ---------- BOOT ---------- */
  function boot() {
    initCrtToggle();
    initTypedSubtitle();
    initDither();
    initMapbox();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot);
  } else {
    boot();
  }
})();
