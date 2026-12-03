/*
 * palette.js: map a puzzle's palette to the STPPC-Dark theme.
 *
 * Every game computes its colours for a light grey background (0.9
 * grey, or 0.833 when it builds bevels with game_mkhighlight). Simply
 * inverting the page would turn bevels inside out and push mid-tone
 * inks (red errors, blue numbers) into a muddy dark. So the palette is
 * mapped colour by colour in OKLab, by role:
 *
 *   neutral  greys: lightness inverted around the background, so black
 *            ink becomes the light text colour and white becomes deeper
 *            than the board surface.
 *   ink      chromatic colours darker than a light fill (numbers, lines,
 *            errors, markers): moved into the pastel band of the desktop
 *            accents (OKLCH L ~0.72-0.86, moderate chroma), hue kept.
 *   tint     very light chromatic fills (lit cells, grass, region
 *            backgrounds): become dark tints just above the surface, so
 *            the now-light ink stays readable on top of them.
 *   tile     a game's set of coloured pieces (Flood, Same Game, Guess,
 *            Map): one consistent pastel band, relative lightness kept.
 *   bevel    highlight/shadow of a base colour (recorded by the
 *            STPPC_MAX_HL_ROLES hook in game_mkhighlight_specific, or
 *            listed below for games that build bevels by hand): kept as
 *            lighter/darker than their *mapped* base, so raised tiles
 *            still look raised.
 *
 * Per-game exceptions live in OVERRIDES, keyed by the game's file name.
 * The same table is documented in docs/rust-port/palette.md.
 */
(function () {
  "use strict";

  /* ---------------------------------------------------------------- */
  /* Colour maths: sRGB <-> OKLab (Björn Ottosson's matrices).        */

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  function toLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }
  function toGamma(c) {
    return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  }
  function rgbToOklab(rgb) {
    var r = toLinear(rgb[0]), g = toLinear(rgb[1]), b = toLinear(rgb[2]);
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
    ];
  }
  function oklabToLinear(lab) {
    var l = lab[0] + 0.3963377774 * lab[1] + 0.2158037573 * lab[2];
    var m = lab[0] - 0.1055613458 * lab[1] - 0.0638541728 * lab[2];
    var s = lab[0] - 0.0894841775 * lab[1] - 1.291485548 * lab[2];
    l = l * l * l; m = m * m * m; s = s * s * s;
    return [
      4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
      -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
      -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
    ];
  }
  function toLch(rgb) {
    var lab = rgbToOklab(rgb);
    return { L: lab[0], C: Math.hypot(lab[1], lab[2]),
             h: Math.atan2(lab[2], lab[1]) };
  }
  /* OKLCH -> hex, reducing chroma until the colour fits in sRGB. */
  function lchToHex(L, C, h) {
    L = Math.min(1, Math.max(0, L));
    var lo = 0, hi = C, rgb;
    function attempt(c) {
      return oklabToLinear([L, c * Math.cos(h), c * Math.sin(h)]);
    }
    function inGamut(v) {
      return v.every(function (x) { return x >= -1e-4 && x <= 1 + 1e-4; });
    }
    rgb = attempt(C);
    if (!inGamut(rgb)) {
      for (var i = 0; i < 24; i++) {
        var mid = (lo + hi) / 2;
        if (inGamut(attempt(mid))) lo = mid; else hi = mid;
      }
      rgb = attempt(lo);
    }
    return "#" + rgb.map(function (v) {
      var c = Math.round(toGamma(Math.min(1, Math.max(0, v))) * 255);
      return (c < 16 ? "0" : "") + c.toString(16);
    }).join("");
  }
  function lchOf(hex) { return toLch(hexToRgb(hex)); }

  /* ---------------------------------------------------------------- */
  /* Theme anchors (from the Elpideus palette).                       */

  var SURFACE = lchOf("#1c1c1c");   /* the board stage */
  var INK = lchOf("#e6e6e6");       /* what black ink becomes */
  var DEEP = lchOf("#0a0a0a");      /* what pure white becomes */
  var NEUTRAL_C = 0.03;             /* below this chroma a colour is grey */
  var FILL_L = 0.82;                /* chromatic colours lighter than this are fills */
  var BEVEL = 0.075;                /* lightness step of bevel highlights/shadows */

  function mapNeutral(c, bgL) {
    var L;
    if (c.L <= bgL) {
      var t = (bgL - c.L) / bgL;
      L = SURFACE.L + (INK.L - SURFACE.L) * Math.pow(t, 0.85);
    } else {
      var u = (c.L - bgL) / Math.max(1e-6, 1 - bgL);
      L = SURFACE.L - (SURFACE.L - DEEP.L) * Math.pow(u, 0.8);
    }
    return lchToHex(L, c.C, c.h);
  }
  function mapInk(c) {
    var t = Math.max(0, Math.min(1, (FILL_L - c.L) / FILL_L));
    var L = 0.71 + 0.15 * t;
    var C = Math.max(0.05, Math.min(0.14, c.C * 0.55));
    return lchToHex(L, C, c.h);
  }
  function mapTint(c) {
    var u = Math.max(0, Math.min(1, (c.L - FILL_L) / (1 - FILL_L)));
    var L = 0.36 - 0.05 * u;
    var C = Math.max(0.025, Math.min(0.07, c.C * 0.45));
    return lchToHex(L, C, c.h);
  }
  function mapTile(c) {
    var L = 0.6 + 0.25 * Math.max(0, Math.min(1, (c.L - 0.42) / 0.56));
    var C = Math.max(0.05, Math.min(0.15, c.C * 0.6));
    return lchToHex(L, C, c.h);
  }
  function mapAuto(c, bgL) {
    if (c.C < NEUTRAL_C) return mapNeutral(c, bgL);
    return c.L >= FILL_L ? mapTint(c) : mapInk(c);
  }
  function shift(hex, dL) {
    var c = lchOf(hex);
    return lchToHex(Math.max(0.06, c.L + dL), c.C, c.h);
  }

  /* ---------------------------------------------------------------- */
  /* Per-game exceptions. Indices refer to the game's own colour enum  */
  /* (see docs/rust-port/inventory/<game>.json, "colour_names").       */
  /*   background: index of the board background (default 0)          */
  /*   roles:      extra [base, highlight, lowlight] bevel triples     */
  /*   classes:    {index: "neutral"|"ink"|"tint"|"tile"}              */
  /*   fixed:      {index: "#rrggbb"} final colours, used as is        */

  function range(a, b) {
    var r = [];
    for (var i = a; i <= b; i++) r.push(i);
    return r;
  }
  function classes(list, cls) {
    var o = {};
    list.forEach(function (i) { o[i] = cls; });
    return o;
  }

  var OVERRIDES = {
    /* Black Box: the cover is bg*0.5 grey; on dark it is a raised panel. */
    blackbox: { fixed: { 1: "#2b2b2b", 2: "#383838" } },
    /* Dominosa: black dominoes with white text become raised tiles. */
    dominosa: { fixed: { 2: "#393939", 3: "#5c2b2e", 4: "#ebebeb" } },
    /* Flip: "lit" squares stay the light ones. */
    flip: { fixed: { 1: "#2b2b2b", 2: "#dedede" } },
    flood: { classes: classes(range(2, 11), "tile") },
    guess: { classes: classes(range(6, 15), "tile") },
    /* Inertia: gems are what you collect; keep them bright. */
    inertia: { classes: { 7: "ink" } },
    /* Light Up: walls become raised grey; bulbs (and the wall numbers,
     * which share their colour) glow warm yellow. */
    lightup: { fixed: { 2: "#3a3a3a", 3: "#f2d391", 4: "#3a3224" } },
    map: { classes: classes(range(2, 5), "tile") },
    mines: { roles: [[0, 20, 21]] },
    mosaic: { classes: { 1: "tint" } },
    /* Net and Netslide: unpowered wire dim, powered wire bright cyan. */
    net: { fixed: { 3: "#8a8a8a", 5: "#87d3d6" } },
    netslide: { fixed: { 3: "#8a8a8a", 5: "#87d3d6" } },
    samegame: { classes: classes(range(1, 9), "tile") },
    signpost: { classes: classes(range(12, 75), "tint") },
    twiddle: { roles: [[0, 3, 5]] },
    untangle: { background: 1 }
  };

  function mapPalette(hexes, roles, game) {
    var ov = OVERRIDES[game] || {};
    var lch = hexes.map(lchOf);
    var bg = ov.background !== undefined ? ov.background : 0;
    var bgL = lch[bg].L;
    var allRoles = (roles || []).concat(ov.roles || []);
    var cls = ov.classes || {};
    var fixed = ov.fixed || {};
    var bevel = {};
    allRoles.forEach(function (r) {
      if (r[1] >= 0) bevel[r[1]] = true;
      if (r[2] >= 0) bevel[r[2]] = true;
    });

    var out = hexes.map(function (hex, i) {
      if (fixed[i]) return fixed[i];
      if (i === bg) return lchToHex(SURFACE.L, SURFACE.C, SURFACE.h);
      if (bevel[i]) return null;              /* filled in below */
      var c = lch[i];
      switch (cls[i]) {
        case "neutral": return mapNeutral(c, bgL);
        case "ink": return mapInk(c);
        case "tint": return mapTint(c);
        case "tile": return mapTile(c);
        default: return mapAuto(c, bgL);
      }
    });

    allRoles.forEach(function (r) {
      var base = out[r[0]];
      if (r[1] >= 0 && !fixed[r[1]]) out[r[1]] = shift(base, BEVEL);
      if (r[2] >= 0 && !fixed[r[2]]) out[r[2]] = shift(base, -BEVEL);
    });
    return out.map(function (c, i) {
      return c || mapAuto(lch[i], bgL);
    });
  }

  window.STPPCPalette = {
    map: mapPalette,
    overrides: OVERRIDES,
    lchOf: lchOf,
    lchToHex: lchToHex
  };
})();
