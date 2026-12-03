# STPPC Dark

**Simon Tatham's Portable Puzzle Collection, in the dark.** All 40 logic puzzles in a clean, modern
dark interface. Free, no ads or trackers, works offline, and every puzzle installs as its own app.

**Play: <https://elpideus.github.io/stppc-dark/>**

The puzzles are Simon Tatham's original C code, compiled to WebAssembly, so they generate, solve and
behave exactly like the originals. The interface, the dark palettes and the app features are new.

## What you get

- **The whole collection**: Black Box, Bridges, Cube, Dominosa, Fifteen, Filling, Flip, Flood,
  Galaxies, Guess, Inertia, Keen, Light Up, Loopy, Magnets, Map, Mines, Mosaic, Net, Netslide,
  Palisade, Pattern, Pearl, Pegs, Range, Rectangles, Same Game, Signpost, Singles, Sixteen, Slant,
  Solo, Tents, Towers, Tracks, Twiddle, Undead, Unequal, Unruly and Untangle.
- **A real dark theme.** Each game's palette is remapped colour by colour in OKLab: ink becomes
  soft pastels, light fills become dark tints, and raised tiles stay raised. It is not a CSS
  invert. Several games got hand-tuned exceptions (see
  [docs/rust-port/palette.md](docs/rust-port/palette.md)).
- **Install the library, or just one game.** The collection and each puzzle have their own web app
  manifest and scope, so you can put only Net on your phone's home screen if that's the one you like.
- **Offline.** A game you've opened keeps working without a connection. The library has a button to
  make all 40 available offline at once.
- **Picks up where you left off.** Every move is saved in your browser; the library shows what's in
  progress and what you've solved.
- **Touch friendly.** Tap, drag, and press-and-hold for right-click. Games that need right-click get
  a **Mark** toggle, and number puzzles get an on-screen keypad.
- **Accessibility and colours.** A Display sheet on every page: high contrast (black board, white
  lines, outlined controls), three text sizes, board size (fills the screen by default),
  and colour-blind friendly piece colours for Flood, Same Game, Guess and Map. Each game can have its
  own accent, and 37 games let you recolour the parts of the board that matter (powered wires in Net,
  bulbs in Light Up, your numbers in Solo…).
- **A visual guide.** Every game's help shows a new puzzle and its solution, drawn by the real engine,
  next to the rules and the controls.
- **Share a puzzle.** "Share this puzzle" gives a link that opens the exact same grid for a friend.
- Everything from the original: presets, custom sizes, game IDs, random seeds, preferences,
  undo/redo, solve, copy as text, and save and load `.sav` files compatible with the desktop versions.

## How it's built

```
upstream C (pinned commit) ─┬─ patches/            small hooks: palette roles, status, keypad, tile size
                            ├─ frontend/pre.js     our engine glue (replaces upstream emccpre.js)
                            └─ frontend/lib.js     our engine imports (replaces upstream emcclib.js)
                                       │  Emscripten
                                       ▼
                             <game>.js + <game>.wasm ×40
site/ (shell, styles, palettes, service worker) ──┐
docs/rust-port/inventory (per-game facts) ────────┼─ scripts/build-site.mjs ─▶ dist/ ─▶ GitHub Pages
site/media (thumbnails and icons) ────────────────┘
```

GitHub Actions (`.github/workflows/deploy.yml`) does the whole build on every push to `main` and
deploys `dist/` to GitHub Pages. Nothing built is committed except the thumbnails and icons.

### Build it yourself

Needs git, CMake, a C compiler, Python 3 and Node 22+. The Emscripten SDK is downloaded into
`.cache/emsdk`, so no root is needed.

```bash
scripts/build-wasm.sh
```

```bash
node scripts/build-site.mjs --base-path /
```

```bash
python3 -m http.server 8737 --directory dist
```

Then open <http://localhost:8737/>.

| Script | What it does |
|---|---|
| `scripts/fetch-upstream.sh` | Clone upstream at the commit in `upstream.env` and apply `patches/`. |
| `scripts/build-wasm.sh [game…]` | Compile the puzzles with our engine glue into `.cache/wasm/`. |
| `scripts/build-site.mjs` | Assemble `dist/`: library, 40 game pages, manifests, service worker. |
| `scripts/capture.mjs [game…]` | Render each game in headless Chromium and write its thumbnail and app icons to `site/media/`, plus a review sheet. |
| `scripts/capture.mjs --shots` | Desktop and phone screenshots for design review. |
| `scripts/capture.mjs --examples` | Render each game's guide pictures (a new puzzle and its solution) into `site/media/`. |
| `scripts/capture.mjs --check` | Ask Chromium whether every page is installable as an app. |
| `scripts/capture.mjs --conformance` | Regenerate the golden samples in the WebAssembly build and compare with native C. |
| `tools/inventory/run.sh` | Rebuild the porting map in `docs/rust-port/` from the C code. |

### Updating the puzzles

Set `UPSTREAM_COMMIT` in `upstream.env` to a newer upstream commit, then run
`tools/inventory/run.sh` and `node scripts/capture.mjs --conformance`, and review what changed
in `docs/rust-port/` before pushing.

## Towards a Rust version

The C build is the reference for now, but the long-term plan is to rewrite the games in Rust.
[docs/rust-port/](docs/rust-port/README.md) maps everything a port needs: the architecture and the
`game` vtable as a Rust trait, the exact engine ABI the site talks to, every save/ID/seed/preference
format, the shared modules each game links (from the linker), a machine-made inventory of every game,
and 329 golden samples (seed → puzzle → text → solution) a Rust engine must reproduce. The site can
then switch engines one game at a time.

## Credits and licences

- Puzzles: © 2004–2024 Simon Tatham and contributors, MIT licence
  ([licenses/puzzles-LICENCE.txt](licenses/puzzles-LICENCE.txt)).
  Original collection: <https://www.chiark.greenend.org.uk/~sgtatham/puzzles/>.
- This interface, the build scripts and the docs: MIT licence ([LICENSE](LICENSE)).
- Fonts: Noto Sans and Noto Sans Mono, SIL Open Font License 1.1
  ([site/assets/fonts/OFL.txt](site/assets/fonts/OFL.txt)).

STPPC Dark is an independent build; it isn't affiliated with or endorsed by Simon Tatham.
