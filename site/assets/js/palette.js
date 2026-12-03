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
  /* Themes. "normal" follows the Elpideus desktop palette; "high" is   */
  /* the high-contrast option: a black board, white ink, brighter and   */
  /* more saturated colours, deeper bevels.                              */

  var NEUTRAL_C = 0.03;             /* below this chroma a colour is grey */
  var FILL_L = 0.82;                /* chromatic colours lighter than this are fills */

  var THEMES = {
    normal: {
      surface: lchOf("#1c1c1c"),    /* the board stage */
      ink: lchOf("#e6e6e6"),        /* what black ink becomes */
      deep: lchOf("#0a0a0a").L,     /* what pure white becomes */
      darkGamma: 0.85,
      lightSide: "below",           /* lighter-than-background greys go darker */
      ink_L: [0.71, 0.15], ink_C: [0.55, 0.05, 0.14],
      tint_L: [0.36, 0.05], tint_C: [0.45, 0.025, 0.07],
      tile_L: [0.6, 0.25], tile_C: [0.6, 0.05, 0.15],
      bevel: 0.075, bevelFloor: 0.06
    },
    high: {
      surface: lchOf("#000000"),
      ink: lchOf("#ffffff"),
      deep: 0.27,                   /* white fills: dark grey, clear of the black board */
      darkGamma: 0.75,
      darkFloor: 0.36,              /* faint greys (crossed-out edges, grids) stay clearly visible */
      lightSide: "above",
      ink_L: [0.82, 0.1], ink_C: [0.8, 0.08, 0.2],
      tint_L: [0.43, 0.05], tint_C: [0.6, 0.04, 0.1],
      tile_L: [0.66, 0.26], tile_C: [0.8, 0.08, 0.2],
      bevel: 0.14, bevelFloor: 0,
      /* On a near-black base a shadow can't be darker, so raised tiles
       * get a light outline instead: highlight and shadow both lighter. */
      outlineBevel: [0.56, 0.32]
    }
  };

  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }

  function mapNeutral(T, c, bgL) {
    var L;
    if (c.L <= bgL) {
      var t = Math.pow((bgL - c.L) / bgL, T.darkGamma);
      var lo = T.darkFloor !== undefined && t > 0.001 ? T.darkFloor : T.surface.L;
      L = lo + (T.ink.L - lo) * t;
    } else {
      var u = Math.pow((c.L - bgL) / Math.max(1e-6, 1 - bgL), 0.8);
      L = T.surface.L + (T.deep - T.surface.L) * u;
    }
    return lchToHex(L, c.C, c.h);
  }
  function mapInk(T, c) {
    var t = clamp((FILL_L - c.L) / FILL_L, 0, 1);
    return lchToHex(T.ink_L[0] + T.ink_L[1] * t,
                    clamp(c.C * T.ink_C[0], T.ink_C[1], T.ink_C[2]), c.h);
  }
  function mapTint(T, c) {
    var u = clamp((c.L - FILL_L) / (1 - FILL_L), 0, 1);
    return lchToHex(T.tint_L[0] - T.tint_L[1] * u,
                    clamp(c.C * T.tint_C[0], T.tint_C[1], T.tint_C[2]), c.h);
  }
  function mapTile(T, c) {
    var L = T.tile_L[0] + T.tile_L[1] * clamp((c.L - 0.42) / 0.56, 0, 1);
    return lchToHex(L, clamp(c.C * T.tile_C[0], T.tile_C[1], T.tile_C[2]), c.h);
  }
  function mapAuto(T, c, bgL) {
    if (c.C < NEUTRAL_C) return mapNeutral(T, c, bgL);
    return c.L >= FILL_L ? mapTint(T, c) : mapInk(T, c);
  }
  function shift(T, hex, dL) {
    var c = lchOf(hex);
    if (T.outlineBevel && c.L < 0.15)
      return lchToHex(dL > 0 ? T.outlineBevel[0] : T.outlineBevel[1], c.C, c.h);
    return lchToHex(Math.max(T.bevelFloor, c.L + dL), c.C, c.h);
  }
  /* Hand-tuned colours, pushed apart for high contrast. */
  function boost(hex) {
    var c = lchOf(hex);
    var L = c.L < 0.5 ? c.L + 0.08 : Math.min(1, c.L + 0.1);
    return lchToHex(L, c.C * 1.25, c.h);
  }

  /* Colour-blind friendly pieces: the Okabe-Ito set (distinct for the
   * common colour vision deficiencies), with its blue and green lifted
   * for a dark board, then three neutrals for games with more pieces. */
  var CVD_PIECES = ["#56b4e9", "#e69f00", "#1aae82", "#f0e442", "#3b8fd6",
                    "#e8743a", "#cc79a7", "#9a9a9a", "#e6e6e6", "#a6761d"];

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
    /* Loopy, Palisade: undecided edges are yellow lines; in high
     * contrast they must read as lines, not fade into dark tints. */
    loopy: { fixed: { 2: "#66652a", 6: "#3d3d3d" },
             high: { fixed: { 2: "#e3dd6a", 6: "#5c5c5c" } } },
    palisade: { fixed: { 3: "#66652a", 4: "#3d3d3d" },
                high: { fixed: { 3: "#e3dd6a", 4: "#5c5c5c" } } },
    map: { classes: classes(range(2, 5), "tile"), cvdOrder: [1, 0, 3, 6] },
    /* Mines, high contrast: opened squares black, covered ones raised grey. */
    mines: { roles: [[0, 20, 21]], high: { fixed: { 1: "#000000" } } },
    mosaic: { classes: { 1: "tint" } },
    /* Net and Netslide: unpowered wire dim, powered wire bright cyan. */
    net: { fixed: { 3: "#8a8a8a", 5: "#87d3d6" } },
    netslide: { fixed: { 3: "#8a8a8a", 5: "#87d3d6" } },
    samegame: { classes: classes(range(1, 9), "tile") },
    signpost: { classes: classes(range(12, 75), "tint") },
    twiddle: { roles: [[0, 3, 5]] },
    /* Untangle: index 0 is the dead space outside the square area. */
    untangle: { background: 1, high: { fixed: { 0: "#1f1f1f" } } }
  };

  /*
   * opts.contrast  "normal" (default) or "high"
   * opts.cvd       true: colour-blind friendly piece colours
   * opts.custom    {index: "#rrggbb"}: the player's own colours, last word
   */
  function mapPalette(hexes, roles, game, opts) {
    opts = opts || {};
    var T = THEMES[opts.contrast === "high" ? "high" : "normal"];
    var high = T === THEMES.high;
    var ov = OVERRIDES[game] || {};
    if (high && ov.high) {
      var merged = {};
      Object.keys(ov).forEach(function (k) { merged[k] = ov[k]; });
      merged.fixed = {};
      Object.keys(ov.fixed || {}).forEach(function (k) { merged.fixed[k] = ov.fixed[k]; });
      Object.keys(ov.high.fixed || {}).forEach(function (k) { merged.fixed[k] = ov.high.fixed[k]; });
      merged.classes = {};
      Object.keys(ov.classes || {}).forEach(function (k) { merged.classes[k] = ov.classes[k]; });
      Object.keys(ov.high.classes || {}).forEach(function (k) { merged.classes[k] = ov.high.classes[k]; });
      ov = merged;
    }
    var lch = hexes.map(lchOf);
    var bg = ov.background !== undefined ? ov.background : 0;
    var bgL = lch[bg].L;
    var allRoles = (roles || []).concat(ov.roles || []);
    var cls = ov.classes || {};
    var fixed = {};
    var highFixed = (high && ov.high && ov.high.fixed) || {};
    Object.keys(ov.fixed || {}).forEach(function (i) {
      fixed[i] = high && !highFixed[i] ? boost(ov.fixed[i]) : ov.fixed[i];
    });
    if (opts.cvd) {
      var order = ov.cvdOrder || CVD_PIECES.map(function (_, i) { return i; });
      Object.keys(cls).filter(function (i) { return cls[i] === "tile"; })
        .map(Number).sort(function (a, b) { return a - b; })
        .forEach(function (idx, n) {
          var pick = CVD_PIECES[order[n % order.length]];
          fixed[idx] = high ? boost(pick) : pick;
        });
    }
    var custom = opts.custom || {};
    Object.keys(custom).forEach(function (i) { fixed[i] = custom[i]; });
    var bevel = {};
    allRoles.forEach(function (r) {
      if (r[1] >= 0) bevel[r[1]] = true;
      if (r[2] >= 0) bevel[r[2]] = true;
    });

    var surfaceL = T.surface.L;
    var out = hexes.map(function (hex, i) {
      if (fixed[i]) return fixed[i];
      if (i === bg) return lchToHex(surfaceL, T.surface.C, T.surface.h);
      if (bevel[i]) return null;              /* filled in below */
      var c = lch[i];
      switch (cls[i]) {
        case "neutral": return mapNeutral(T, c, bgL);
        case "ink": return mapInk(T, c);
        case "tint": return mapTint(T, c);
        case "tile": return mapTile(T, c);
        default: return mapAuto(T, c, bgL);
      }
    });

    allRoles.forEach(function (r) {
      var base = out[r[0]];
      if (r[1] >= 0 && !fixed[r[1]]) out[r[1]] = shift(T, base, T.bevel);
      if (r[2] >= 0 && !fixed[r[2]]) out[r[2]] = shift(T, base, -T.bevel);
    });
    return out.map(function (c, i) {
      return c || mapAuto(T, lch[i], bgL);
    });
  }

  /* Which games have coloured pieces the colour-blind option changes. */
  function hasPieces(game) {
    var cls = (OVERRIDES[game] || {}).classes || {};
    return Object.keys(cls).some(function (i) { return cls[i] === "tile"; });
  }

  window.STPPCPalette = {
    map: mapPalette,
    hasPieces: hasPieces,
    cvdPieces: CVD_PIECES,
    overrides: OVERRIDES,
    lchOf: lchOf,
    lchToHex: lchToHex
  };
})();
