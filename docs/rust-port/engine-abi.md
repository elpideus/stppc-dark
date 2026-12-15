# Engine ABI

The contract between the site and one puzzle engine. Today the engine is upstream's C compiled by
Emscripten (`emcc.c` plus our patch); a Rust engine must offer the same **exports** and call the same
**imports**, and then the page shell (`site/assets/js/game.js`) needs no change at all.

Sources of truth: `patches/0001-stppc-dark-hooks.patch` (C side), `frontend/pre.js` (exports as
the shell sees them) and `frontend/lib.js` (imports).

## Loading

1. The game page defines `window.STPPC_GAME` (metadata) and `window.STPPC` (the shell API).
2. Once fonts are ready, the shell injects `<game>.js?v=<hash>`. That script (Emscripten output with
   `frontend/pre.js` prefixed) asks `STPPC.locateFile()` where the `.wasm` is, instantiates it and
   runs `main(argc, argv)` with `argv[1] = STPPC.initialArgument()`.
3. `argv[1]` is `""` for a random game, or `"#"` followed by a game ID or random seed
   (see [formats.md](formats.md)). An invalid one is reported through `js_error_box` and a random
   game starts instead.
4. `main` calls `js_init_puzzle` first, builds the midend, the presets and the palette, draws, and
   calls `js_post_init` last. It returns; from then on everything is event-driven.

A Rust engine can use any loader, as long as `STPPC.attachEngine(api, canvas)` is called with an
object shaped like the one in `pre.js` before the first state notification, and
`STPPC.engineReady()` after the first game is set up.

## Exports (shell → engine)

Exported C functions (`emscripten.cmake`'s list, plus ours marked ★) and the JS wrapper the shell
actually uses:

| C export | `api.` wrapper | Meaning |
|---|---|---|
| `mousedown(x, y, button)` → bool | `mousedown` | Logical pixel coordinates. `button`: 0 left, 1 middle, 2 right. Returns whether the game used it. |
| `mouseup(x, y, button)` → bool | `mouseup` | Same codes. |
| `mousemove(x, y, buttons)` → bool | `mousemove` | Only while a button is down. `buttons` bit 1<<button: 2 = middle drag, 4 = right drag, otherwise left drag. |
| `key(keycode, key, chr, location, shift, ctrl)` → bool | `key` | DOM `KeyboardEvent` fields; `emcc.c` maps them to puzzle key codes (arrows → `CURSOR_*`, Enter, Space, Backspace/Delete → 127, Home/End/PgUp/PgDn → numeric-keypad diagonals, Shift+Ctrl+Z → redo). True means "handled", so the page cancels the browser default. |
| `command(n)` | `command` | Numbered commands, below. |
| `timer_callback(dt)` | (internal) | Called every animation frame while the timer is active, with seconds since the last frame. |
| `get_save_file()` → char\* / `free_save_file(p)` | `saveText()` | Whole save file as text. |
| `load_game()` | `loadText(text)` | Reads a save file through `js_savefile_read`. Errors go to `js_error_box`. |
| `get_text_format()` → char\* / `free_text_format(p)` | `textFormat()` | The puzzle as text, or NULL. |
| `dlg_return_sval(i, s)`, `dlg_return_ival(i, v)` | `dialogString`, `dialogInt` | Return dialog control values before `command(3)`. |
| `resize_puzzle(w, h)`, `restore_puzzle_size()` | (unused) | Upstream's drag-to-resize handle. |
| `rescale_puzzle()` | `rescale()` | Re-fit the puzzle to `js_canvas_get_preferred_size` and redraw. |
| `prefs_load_callback(me, prefs)` | (internal) | Feeds stored preferences in during `js_load_prefs`. |
| ★ `get_game_status()` → int | `status()` | `midend_status`: >0 solved, <0 lost, 0 in progress. |
| ★ `get_request_keys()` → char\* | `requestKeys()` | Lines of `"<button code>\t<label>"` from `midend_request_keys`; free with `free_save_file`. Drives the phone keypad. |
| ★ `get_tilesize()` → int | `tilesize()` | `midend_tilesize` after the last resize, in logical pixels. |
| `malloc`, `free`, `main` | | |

`api.feScale()` returns the current front-end scale (integer device pixels per logical pixel).
`api.repaint()` maps the palette again through `STPPC.mapPalette` (after a theme, accessibility or
colour change) and forces a full redraw; it touches no game state.

### `command(n)`

| n | Meaning |
|---|---|
| 0 | Open the "game ID" dialog (`CFG_DESC`). |
| 1 | Open the "random seed" dialog (`CFG_SEED`). |
| 2 | The preset selection changed: read `js_get_selected_preset()`; −1 means Custom…, which opens `CFG_SETTINGS`. |
| 3 | Dialog OK: validate and apply. On error the dialog stays open and `js_error_box` says why. |
| 4 | Dialog Cancel. |
| 5 | New game. |
| 6 | Restart (an undoable move back to the start). |
| 7 | Undo. |
| 8 | Redo. |
| 9 | Solve (stored as a `SOLVE` record; errors through `js_error_box`). |
| 10 | Open the preferences dialog (`CFG_PREFS`). |

## Imports (engine → shell)

Implemented in `frontend/lib.js`; most forward to `window.STPPC`.

| Import | Shell hook | Meaning |
|---|---|---|
| `js_init_puzzle()`, `js_post_init()` | `attachEngine`, `engineReady` | Start and end of `main`. |
| `js_error_box(msg)` | `engineError` | Shown inline in an open dialog, else as a toast. |
| `js_debug(msg)` | console | Development only. |
| `js_add_preset(menuid, name, value)` | `presets.add` | `value` −1 is Custom…. Menu 0 is the root. |
| `js_add_preset_submenu(menuid, name)` → id | `presets.addSubmenu` | Returns the new submenu's id. |
| `js_get_selected_preset()` → int | `presets.selected` | |
| `js_select_preset(n)` | `presets.select` | The engine tells the shell which preset matches the current parameters (−1: none). |
| `js_remove_type_dropdown()` | `presets.disable` | The game has neither presets nor Custom…. |
| `js_remove_solve_button()` | `setCanSolve(false)` | |
| `js_default_colour(float *rgb)` | – | Leaves the 0.9 grey that `frontend_default_colour` set. |
| `js_set_colour(i, "#rrggbb")` | – | Raw palette, collected in `raw_colours`. |
| ★ `js_palette_done(n, roles, nroles)` | `mapPalette(raw, roles)` | After the last colour: `roles` is an int array of `[background, highlight, lowlight]` triples recorded by `game_mkhighlight_specific`. The shell returns the dark palette used for drawing. |
| `js_get_date_64(unsigned *p)` | – | Two 32-bit words of seed entropy (we use `crypto.getRandomValues`). |
| `js_update_permalinks(desc, seed)` | `onIds` | New game ID / random seed (seed may be NULL). |
| `js_enable_undo_redo(undo, redo)` | `onMove` | Called after **every** input, command and load. The shell autosaves and checks `status()` here. |
| `js_update_key_labels(l, c)` | – | KaiOS soft keys; ignored. |
| `js_activate_timer()`, `js_deactivate_timer()` | – | Start/stop calling `timer_callback` each frame. |
| `js_canvas_*` drawing calls | – | See below. |
| `js_canvas_status_bar(dr, text)`, `js_canvas_remove_statusbar()` | `setStatus` | |
| `js_canvas_get_preferred_size(int *w, int *h)` → bool | `stageSize` | Space available, in device pixels. Always returns true ("the user chose this size"), so the midend fits the puzzle to it. |
| `js_canvas_set_size(w, h, fe_scale)` | `onCanvasSize`, `canvasArea` | The puzzle's device-pixel size and the integer scale to draw with. The canvas itself is made as big as the whole stage (`canvasArea`), with the puzzle centred in the fitting box; the space around it is painted in colour 0, as other front ends fill their window. |
| `js_get_device_pixel_ratio()` → double | – | |
| ★ `js_get_max_tilesize()` → int | `maxTileCss()` | The largest tile the shell wants, in device pixels (0: no limit). `resize()` fits the puzzle, and if the tile came out bigger, fits again in a box scaled down by the same ratio. |
| `js_dialog_init(title)`, `js_dialog_string(i, title, value)`, `js_dialog_choices(i, title, choices, selected)`, `js_dialog_boolean(i, title, value)`, `js_dialog_launch()`, `js_dialog_cleanup()` | `dialog.*` | Dialog protocol, below. |
| `js_focus_canvas()` | `focusBoard` | |
| `js_savefile_read(buf, len)` → bool | – | Pulls the next `len` bytes of the save being loaded. |
| `js_save_prefs(text)`, `js_load_prefs(me)` | `savePrefs`, `loadPrefs` | Stored in `localStorage["stppc:prefs:<game>"]`. |

### Dialog protocol

1. `js_dialog_init(title)`, then one call per control, each with its index `i`.
   `choices` arrive as a list (upstream encodes them as `":A:B:C"`, the first character being the
   separator).
2. `js_dialog_launch()`: the shell shows a modal dialog.
3. OK: the shell calls `dialogString(i, value)` / `dialogInt(i, value)` for every control, then
   `command(3)`. If the values are invalid, `js_error_box` arrives and the dialog stays open.
   Otherwise the engine applies them (new game, or new preferences) and calls `js_dialog_cleanup()`.
4. Cancel or Escape: `command(4)`, then `js_dialog_cleanup()`.

### Drawing

`js_canvas_start_draw`, `js_canvas_draw_rect(x, y, w, h, colour)`,
`js_canvas_draw_line(x1, y1, x2, y2, width, colour)`, `js_canvas_draw_poly(points, n, fill, outline)`
(`points` is an int array `x0, y0, x1, y1, …`; `fill` may be −1),
`js_canvas_draw_circle(x, y, r, fill, outline)`,
`js_canvas_draw_text(x, y, halign, colour, size, monospaced, text)` (halign 0 left, 1 centre,
2 right; baseline at `y`), `js_canvas_find_font_midpoint(size, monospaced)` → baseline offset for
vertically centred text, `js_canvas_clip(x, y, w, h)`, `js_canvas_unclip()`,
`js_canvas_draw_update(x, y, w, h)`, `js_canvas_end_draw()`, and blitters
`js_canvas_new_blitter(bl, w, h)`, `js_canvas_free_blitter(bl)`,
`js_canvas_blitter_save(bl, x, y)`, `js_canvas_blitter_load(bl, x, y)`. A blitter load also
marks the whole restored area as changed: Guess reports less than it restores, which would leave
a trail behind a dragged peg.

Coordinates are logical pixels; `lib.js` applies `fe_scale` and the puzzle's offset inside the
full-stage canvas (`puzzle_ox`, `puzzle_oy`), and pointer events have the offset taken off again. Lines and polygons are offset by half a
pixel so integer coordinates hit pixel centres, and `draw_line` also fills both end pixels, as the
back ends expect. A Rust engine can keep calling these JS functions (through `wasm-bindgen` or
Emscripten imports), or draw itself and only report the changed rectangle; either is invisible to
the shell.

## Sizing

The shell gives the engine the size of the stage (`stageSize`), in CSS pixels, which `lib.js`
converts to device pixels. The midend picks the largest tile size that fits. Inside the same
`resize()` call, the engine then asks `js_get_max_tilesize()` and, if the tile is bigger, fits again
in a proportionally smaller box. Doing this in the engine means every path that resizes (new game,
preset change, loading a save, window or zoom changes) gets the cap in one pass. An earlier version
capped from JavaScript in two passes and kept the limit between calls, which made a 15×12 Palisade
opened after a 5×5 one far too small; don't reintroduce shell-side size state.

The cap comes from the Display setting "Board size": none (Fill the screen, the default), 118 CSS
px per tile (Large), or 76 (Compact, or `STPPC_GAME.maxTile`). Resizes come from a `ResizeObserver`
on the stage and from device-pixel-ratio changes.
