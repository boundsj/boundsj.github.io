/* The header owns the whole flight path, so even on a phone Santa never
   crosses the text, a photo or the game. Snow falls behind the page. */
(function () {
  "use strict";

  var flake = '<path d="M12 2v20M3.34 7l17.32 10M3.34 17 20.66 7"/>' +
    [0, 60, 120, 180, 240, 300].map(function (a) {
      return '<path transform="rotate(' + a + ' 12 12)" d="m9 4 3 3 3-3"/>';
    }).join("");
  var hat = '<path d="M4 16Q7 2 14 5q5 2 6 7l-5-2 2 5M4 16l13-1a2 2 0 0 1 0 5L4 21a2.5 2.5 0 0 1 0-5Z"/><circle cx="20" cy="14" r="2"/>';

  function option(name, icon) {
    return '<button type="button" aria-pressed="false" title="' + name + '" aria-label="' + name + '">' +
      '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      icon + '</svg></button>';
  }

  // Each span of wire is a quadratic curve. The sockets follow its tangent.
  function strand() {
    var colors = ["#ffba59", "#ff7666", "#ffda8a", "#79d7bc", "#ffb455", "#ffe1a2"];
    var bulbs = colors.map(function (color, i) {
      var t = (i + 0.5) / colors.length;
      return '<i style="left:' + (t * 264) + 'px;top:' + (1 + 44 * t * (1 - t)) +
        'px;transform:rotate(' + (10 - 20 * t) + 'deg);color:' + color + ';animation-delay:-' + (i * 1.7) + 's"></i>';
    });
    return '<span><svg width="264" height="16" aria-hidden="true"><path d="M0 1Q132 23 264 1" fill="none" stroke="#546661"/></svg>' +
      bulbs.join("") + '</span>';
  }

  // Stepped boughs and small banks of snow, drawn on a two-pixel grid.
  function evergreen() {
    var lamps = [[32,17],[28,22],[36,24],[25,29],[33,30],[40,32],[22,37],[29,39],[37,38],[44,41]];
    return `<svg viewBox="0 0 64 54" width="128" height="108" aria-hidden="true">
      <g shape-rendering="crispEdges">
        <path fill="#7a9ba8" d="M2 49h6v-1h8v-2h10v1h12v-2h10v2h8v1h6v2H52v1H14v-1H2z"/>
        <path fill="#d4e7eb" d="M5 48h8v-2h9v-1h20v1h9v1h7v2H38v1H18v-1H5z"/>
        <path fill="#885942" d="M29 40h6v8h-6z"/>
        <path fill="#23584f" d="M32 11l6 13h-3l8 10h-5l11 10H15l11-10h-5l8-10h-3z"/>
        <path fill="#367d69" d="M31 12h2v4h2v3h2v2h2v2H25v-2h2v-2h2v-3h2zM27 24h9v2h2v2h3v3h2v2H21v-2h2v-3h2v-2h2zM24 35h15v2h3v2h3v2h3v2H16v-2h3v-2h3v-2h2z"/>
        <path fill="#9fcfc1" d="M30 15h4v3h-4zM27 19h3v2h-3zM35 20h3v2h-3zM23 29h4v2h-4zM36 27h3v2h-3zM19 40h5v2h-5zM24 38h3v2h-3zM41 38h3v2h-3z"/>
        <path fill="#c35551" d="M39 43h7v5h-7z"/><path fill="#ffda80" d="M42 42h1v6h-1zM38 44h9v1h-9z"/>
      </g>
      <path class="holiday-star" fill="#ffdc89" d="m32 3 1.3 4.4L38 9l-4.7 1.4L32 15l-1.3-4.6L26 9l4.7-1.6z"/>
      ${lamps.map(function (p, i) {
        return `<circle cx="${p[0]}" cy="${p[1]}" r="1" fill="${i % 3 === 1 ? "#ff8470" : "#ffe4a2"}"/>`;
      }).join("")}
      <path class="holiday-stars" fill="#fff1c8" d="m15 16 1 3 3 1-3 1-1 3-1-3-3-1 3-1zM48 9l1 2 2 1-2 1-1 2-1-2-2-1 2-1zM53 29l1 3 3 1-3 1-1 3-1-3-3-1 3-1zM11 35h2v2h-2zM21 10h1v1h-1zM44 22h1v1h-1z"/>
    </svg>`;
  }

  var sleigh = `<svg viewBox="0 0 134 32" width="134" height="32" aria-hidden="true">
    <g fill="#ffda8a" class="holiday-trail">
      <path d="m24 17 1 3 3 1-3 1-1 3-1-3-3-1 3-1zM10 25h2v2h-2zM2 19h1v1H2zM32 13h2v2h-2zM17 15h2v2h-2zM31 26h2v2h-2z"/>
    </g>
    <path fill="#9a6343" d="M39 20Q36 8 45 10l-2-4 8 2-3 3q5 2 4 9z"/>
    <path fill="#dc574d" d="M49 21q-1-10 9-9l7 9zM51 9l-4-4q12-4 13 4z"/>
    <circle fill="#efb689" cx="56" cy="11" r="5"/>
    <path fill="#fff0db" d="M50 8h11v2H50zM54 12l9 1-2 5q-7 0-7-6z"/>
    <circle fill="#fff0db" cx="47" cy="5" r="2"/>
    <path fill="#be413b" d="M36 15q17 8 34 2l-5 8H43z"/>
    <g fill="none" stroke="#ffcb77" stroke-width="1.5">
      <path d="M36 15q17 8 34 2M38 28h30q6 0 6-5M48 25v3m15-3v3"/>
      <path stroke-width=".8" d="M62 16q21 12 35-3 11 11 26-2"/>
    </g>
    <g id="holiday-deer" stroke="#d99c65" stroke-linecap="round" stroke-linejoin="round">
      <path fill="none" stroke-width="2" d="m85 17-5 4-4-1m15-3 4 4 5-1M84 15l-4-2"/>
      <path fill="#d99c65" d="M84 14h8l3-6 6 3-4 2-4 5H83z"/>
      <path fill="none" d="m96 9-4-3-1-3m3 4 1-4"/>
      <path stroke="#d54a42" stroke-width="2" d="m94 12 3 2"/>
    </g>
    <use href="#holiday-deer" x="27" y="-2"/>
    <circle cx="128" cy="9" r="1.7" fill="#ff7564"/>
  </svg>`;

  function snowfall() {
    var flakes = "";
    var count = Math.min(100, Math.ceil(window.innerWidth / 11));
    for (var i = 0; i < count; i++) {
      var size = 1 + Math.random() * 2;
      flakes += '<i style="left:' + (Math.random() * 100) + '%;width:' + size + 'px;--still-y:' +
        (Math.random() * 100) + '%;opacity:' + (size / 6) + ';animation-duration:' + (30 / size) +
        's;animation-delay:-' + (Math.random() * 30) + 's"></i>';
    }
    return flakes;
  }

  window.boundsHoliday = function () {
    var header = document.querySelector(".kc-header");
    var tools = document.createElement("span");
    tools.className = "holiday-tools";
    tools.innerHTML = option("Toggle snow", flake) + option("Toggle Santa’s sleigh", hat);
    header.querySelector(".kc-identity").appendChild(tools);

    var sky = document.createElement("div");
    sky.className = "holiday-sky";
    sky.setAttribute("aria-hidden", "true");
    header.appendChild(sky);
    var lights = document.createElement("div");
    lights.className = "holiday-lights";
    sky.appendChild(lights);
    var resize = new ResizeObserver(function () {
      var spans = Math.ceil(sky.clientWidth / 264);
      if (lights.childElementCount !== spans) lights.innerHTML = strand().repeat(spans);
    });
    resize.observe(sky);

    var tree = document.createElement("button");
    tree.type = "button";
    tree.className = "holiday-tree";
    tree.setAttribute("aria-label", "Toggle stars around the Christmas tree");
    tree.setAttribute("aria-pressed", "false");
    tree.innerHTML = evergreen();
    tree.onclick = function () {
      tree.setAttribute("aria-pressed", String(tree.getAttribute("aria-pressed") !== "true"));
    };
    document.querySelector(".kc-footer").prepend(tree);

    // One finite animation per effect owns its lifetime, including still mode.
    // Pause its clock along with CSS motion while the tab is hidden.
    var reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    var active = new Map();
    function stop(button) {
      var effect = active.get(button);
      if (!effect) return;
      effect.clock.cancel();
      effect.layer.remove();
      active.delete(button);
      button.setAttribute("aria-pressed", "false");
    }
    function toggle(button, parent, name, markup) {
      if (active.has(button)) return stop(button);
      var layer = document.createElement("div");
      layer.className = name;
      layer.setAttribute("aria-hidden", "true");
      layer.innerHTML = markup;
      parent.appendChild(layer);
      var clock = layer.animate(reduced.matches ? [{ opacity: 1 }, { opacity: 1 }] :
        [{ opacity: 0 }, { opacity: 1, offset: .05 }, { opacity: 1, offset: .95 }, { opacity: 0 }], 36000);
      active.set(button, { layer: layer, clock: clock });
      clock.onfinish = function () { stop(button); };
      button.setAttribute("aria-pressed", "true");
    }
    var snow = tools.firstChild, santa = tools.lastChild;
    snow.onclick = function () { toggle(snow, document.body, "holiday-snow", active.has(snow) ? "" : snowfall()); };
    santa.onclick = function () { toggle(santa, sky, "holiday-flight", sleigh); };

    function visibility() {
      document.documentElement.toggleAttribute("data-holiday-paused", document.hidden);
      active.forEach(function (effect) {
        if (document.hidden) effect.clock.pause();
        else effect.clock.play();
      });
    }
    visibility();
    document.addEventListener("visibilitychange", visibility);
    return function () {
      document.removeEventListener("visibilitychange", visibility);
      document.documentElement.removeAttribute("data-holiday-paused");
      resize.disconnect();
      stop(snow);
      stop(santa);
      tools.remove();
      sky.remove();
      tree.remove();
    };
  };
  document.currentScript.remove();
})();
