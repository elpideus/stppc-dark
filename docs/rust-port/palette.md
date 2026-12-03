# The dark palette

Code: `site/assets/js/palette.js` (`STPPCPalette.map`). It runs once per page load, on the colour
list the game returns from `colours()`.

## Why not invert

Every game picks its colours for a light grey background: the stock 0.9 grey, or 0.833 when the
game builds bevels with `game_mkhighlight`. Inverting the canvas would:

- turn raised tiles (Mines, Fifteen, Unruly) into sunken ones, because the highlight edge becomes the
  dark one;
- push mid-tone inks, such as red error marks or Mines' blue 1 and green 2, into muddy mid-greys
  that barely stand out on a dark board;
- make light tinted fills (Light Up's lit cells, Tents' grass) nearly black, so their hue is lost.

## How it maps

Each colour is converted to OKLCH and mapped by role:

| Role | Which colours | Becomes |
|---|---|---|
| background | index 0 (or the game's own, see `background`) | the board surface `#1c1c1c` |
| neutral | chroma < 0.03 | lightness inverted around the background: black ink → `#e6e6e6`, white → about `#0a0a0a`, greys in between keep their relative contrast |
| ink | chromatic, OKLCH L < 0.82 | the pastel band of the desktop accents: L 0.71–0.86 (darker sources lighter), chroma ×0.55 within 0.05–0.14, hue kept |
| tint | chromatic, L ≥ 0.82 | a dark tint just above the surface: L 0.31–0.36, chroma ×0.45 within 0.025–0.07, hue kept, so the now-light ink stays readable on it |
| tile | listed per game | one pastel band for a set of coloured pieces: L 0.60–0.85 keeping relative lightness, chroma ×0.6 within 0.05–0.15 |
| bevel | highlight/lowlight of a base colour | the mapped base ±0.075 OKLCH lightness, so raised stays raised |

Bevel roles come from the game itself: the STPPC patch records every
`game_mkhighlight_specific(bg, hl, ll)` call (`stppc_hl_roles`), and the front end gets them through
`js_palette_done`. Games that make bevels by hand are listed in the overrides. Colours that leave
the sRGB gamut keep their hue and lightness and lose chroma until they fit.

## Per-game overrides

Indices are the game's colour enum (names in `inventory/<game>.json`, `colour_names`).

| Game | Override | Why |
|---|---|---|
| Black Box | cover `#2b2b2b`, locked `#383838` | The cover is `bg*0.5`; inverted it became a glaring light panel. |
| Dominosa | domino `#393939`, clash `#5c2b2e`, domino text `#ebebeb` | Black dominoes with white text read better as raised dark tiles than as white slabs. |
| Flip | unlit `#2b2b2b`, lit `#dedede` | The goal is to *light* everything, so lit must stay the light one. |
| Flood, Guess, Same Game, Map | their piece colours as `tile` | A set of colours that must stay distinct and equally weighted. |
| Inertia | gem as `ink` | Gems are what you collect; as a tint they faded into the floor. |
| Light Up | wall `#3a3a3a`, bulb `#f2d391`, lit `#3a3224` | Walls and bulb outlines share one colour, wall numbers and bulbs another; raised grey walls with warm yellow bulbs read as "light". |
| Mines | bevel roles `[0, 20, 21]` | Builds its highlight and shadow by hand. |
| Mosaic | unmarked as `tint` | A fill under clue numbers. |
| Net, Netslide | wire `#8a8a8a`, powered `#87d3d6` | Powered wires are the bright ones in the dark. |
| Signpost | region colours 12–75 as `tint` | Region fills under black numbers. |
| Twiddle | bevel roles `[0, 3, 5]` | Its "gentle" highlight pair is made by hand. |
| Untangle | background index 1 | Index 0 is the area outside the playing square. |

Games where the theme swaps black and white in a way the rules mention (Pearl, Galaxies, Pattern,
Light Up and others) say so in their in-game help: see `"dark"` in `site/games.json`.

## Reviewing changes

`node scripts/capture.mjs` renders every game in its upstream icon position with the real build and
writes a contact sheet to `.cache/capture/contact.png`; review it after any change to the mapping.
A Rust front end, or a native one, can reuse this table and algorithm as they are.
