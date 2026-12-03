# How the collection is put together

The authoritative reference is upstream's own developer guide, `devel.but` in the source tree
(6,300 lines of Halibut markup; readable as plain text, or rendered at
<https://www.chiark.greenend.org.uk/~sgtatham/puzzles/devel/>). This page is the short version, with
the parts a port has to get exactly right called out.

## Three layers

```
 ┌────────────────────────────┐   pointer, keys, buttons     ┌──────────────────────────┐
 │ Front end (per platform)   │ ───────────────────────────▶ │ Midend (midend.c, shared)│
 │ here: frontend/*.js +      │ ◀─────────────────────────── │ undo chain, params, IDs, │
 │ site/assets/js/game.js     │   draw calls, status, menus  │ saves, timing            │
 └────────────────────────────┘                              └───────────┬──────────────┘
                                                                         │ struct game (vtable)
                                                              ┌──────────▼──────────────┐
                                                              │ Back end (one per game) │
                                                              │ net.c, solo.c, …        │
                                                              └─────────────────────────┘
```

- **Back end**: one C file per game. It knows the rules, generates puzzles, interprets input, draws.
  It holds no global state; everything lives in four structures it defines itself.
- **Midend**: the same for every game. It owns the list of states (undo/redo), turns parameter
  strings, descriptions and seeds into games, runs animations and completion flashes, serialises
  saves and preferences, and calls the back end through `struct game`.
- **Front end**: one per platform (GTK, Windows, macOS, Android, and the web front end here). It
  provides drawing primitives, a timer and dialogs, and forwards input to the midend.

## The four back-end structures

| Structure | Lifetime | Holds | Rust |
|---|---|---|---|
| `game_params` | Chosen by the player (presets, Custom…) | Size, difficulty, variant flags. Encoded as a short string. | `type Params: Clone + PartialEq` |
| `game_state` | One per position in the undo chain; **immutable** once made | The board. `execute_move` returns a *new* state. | `type State: Clone` (often `Rc`-shared parts) |
| `game_ui` | One per game, mutable | Things that aren't part of the position: cursor, drag in progress, highlighted cell, preferences. | `type Ui` |
| `game_drawstate` | One per canvas | What is currently on screen, for incremental redraw, and the tile size. | `type DrawState` |

The split matters: undo and redo just move along the list of immutable states, and redrawing only
compares the old and new state with what the draw state says is on screen.

## `struct game`, field by field

From `puzzles.h`. "Midend calls" says when it is used.

| Field | Midend calls it | Notes for a port |
|---|---|---|
| `name`, `winhelp_topic`, `htmlhelp_topic` | Display, help links, save-file `GAME` record | Save files are rejected if `GAME` doesn't match `name`. |
| `default_params` | At start | |
| `fetch_preset` / `preset_menu` | Building the Type menu | Either a flat list or a tree (Loopy, Mines, and the midend for the others). |
| `decode_params`, `encode_params(full)` | Every ID, save, preset match | `full = false` drops generation-only fields (difficulty). A game ID uses the brief form; a seed needs the full one. See [formats.md](formats.md). |
| `free_params`, `dup_params` | Everywhere | `Clone`/`Drop`. |
| `can_configure`, `configure`, `custom_params` | Custom… dialog | Returns a `config_item` list: strings, choices, booleans. |
| `validate_params(full)` | Before generating or loading | Error strings are shown to the player verbatim. |
| `new_desc(params, rs, &aux, interactive)` | New game | The generator. Draws from `random_state` **in a fixed order**: any change changes every seed's puzzle. `aux` is a private solution hint used by `solve`. |
| `validate_desc` | Loading an ID or save | |
| `new_game(me, params, desc)` | After a description is fixed | |
| `set_public_desc` | Mines only (see `midend_supersede_game_desc`) | Mines invents its layout on the first click. |
| `dup_game`, `free_game` | Undo chain | |
| `can_solve`, `solve(orig, curr, aux, &error)` | Solve | Returns a *move string* the midend then executes, stored as a `SOLVE` record. |
| `can_format_as_text_ever`, `can_format_as_text_now`, `text_format` | Copy as text | |
| `get_prefs`, `set_prefs` | Preferences dialog | Items carry keywords (`kw`) used in the prefs file. |
| `new_ui`, `free_ui`, `encode_ui`, `decode_ui` | New game, saves | `encode_ui` is the save file's `UI` record. |
| `request_keys` | Keyboardless front ends | The keypad on phones here. |
| `changed_state` | After every move, undo, redo | Lets the UI follow the state (for example, move a cursor off a filled square). |
| `current_key_label` | Soft-key labels | KaiOS; unused here. |
| `interpret_move(state, ui, ds, x, y, button)` | Every input event | Returns a move string, `MOVE_UI_UPDATE` (UI changed, no new state), `MOVE_NO_EFFECT` or `MOVE_UNUSED`. Pure with respect to `state`. |
| `execute_move(state, move)` | After `interpret_move`, on load, on redo of a saved game | Returns a new state or NULL for an invalid move. Moves must replay exactly: save files are lists of them. |
| `preferred_tilesize`, `compute_size`, `set_size` | Sizing | The midend searches tile sizes to fit the space it is given. |
| `colours(fe, &n)` | Once at start | Computed against `frontend_default_colour`; see [palette.md](palette.md). |
| `new_drawstate`, `free_drawstate`, `redraw(dr, ds, old, new, dir, ui, anim_time, flash_time)` | Drawing | `old` is non-NULL during an animation; `dir` is +1 forward, −1 for undo. |
| `anim_length`, `flash_length` | After each move | Durations in seconds; the midend runs the timer. Flash = the completion flash. |
| `get_cursor_location` | Accessibility, scrolling | |
| `status` | After each move | >0 solved, <0 lost (Mines, Inertia), 0 in progress. |
| `can_print`, `can_print_in_colour`, `print_size`, `print` | Printing | Not used by the web build; skip in a first port. |
| `wants_statusbar` | Layout | |
| `is_timed`, `timing_state` | Status-bar timer | Mines and a few others. |
| `flags` | Input handling | `BUTTON_BEATS(a,b)` bits (which button wins when both are down), `SOLVE_ANIMATES`, `REQUIRE_RBUTTON`, `REQUIRE_NUMPAD`, `STYLUS_SUPPORT`. The inventory decodes them. |

## Life of a move

1. The front end gets a pointer or key event and calls `midend_process_key(me, x, y, button)`.
2. The midend handles its own keys first: `n`/`N` new game, `u`/`U`/Ctrl+Z undo, `r`/`R`/Ctrl+R/
   Ctrl+Y redo, `q` quit (the first three only with the *one-key shortcuts* preference on, which is
   the default), and synthesises drag and release events consistently.
3. Otherwise it calls `interpret_move`. A move string goes to `execute_move`, the new state is
   appended (anything past the current position is dropped), `changed_state` runs, and the
   animation and flash lengths are asked for.
4. The midend starts the front end's timer if anything animates, and calls `redraw` once per frame
   with the elapsed animation time until it is done.
5. The front end is told the undo/redo state changed (here: `js_enable_undo_redo`, which is also
   where the site autosaves and checks `status`).

## Drawing API

Back ends draw only through `drawing.c`, which forwards to the front end's `drawing_api`. All
coordinates are integers in the back end's pixel space; colours are palette indices.

| Call | Meaning |
|---|---|
| `draw_rect(x, y, w, h, colour)` | Filled rectangle. |
| `draw_line(x1, y1, x2, y2, colour)` | One-pixel line **including both end pixels**. |
| `draw_thick_line(thickness, x1, y1, x2, y2, colour)` | Float coordinates. |
| `draw_polygon(points, n, fill, outline)` | `fill` may be −1 (outline only). |
| `draw_circle(cx, cy, r, fill, outline)` | |
| `draw_text(x, y, fonttype, fontsize, align, colour, text)` | `FONT_FIXED`/`FONT_VARIABLE`; `ALIGN_VCENTRE` centres between baseline and cap height, which the web front end measures by rendering test text. |
| `clip`, `unclip` | One clip rectangle at a time. |
| `draw_update(x, y, w, h)` | Marks an area as changed; the front end copies only changed areas to the screen. |
| `start_draw`, `end_draw` | Bracket every redraw. |
| `blitter_new/free/save/load` | Save and restore a rectangle of pixels (dragged pieces). |
| `status_bar(text)` | |

The web front end implements these on a 2D canvas with an off-screen buffer (see
`frontend/lib.js`), with an integer front-end scale for high-DPI screens so that one-pixel lines stay
crisp.
