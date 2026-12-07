# String formats

Everything here is something a player can copy, share or keep: a permalink, a seed typed into a
dialog, a saved file, their preferences. A port is compatible when it reads and writes all of them
byte for byte. Examples come from `inventory/*.json`.

## Parameters

Each game encodes its `game_params` as a short string with `encode_params(params, full)` and reads it
back with `decode_params`. The format is private to each game, but always compact ASCII:

| Game | Brief (`full = false`) | Full (`full = true`) |
|---|---|---|
| Net | `5x5`, `5x5w` (wrapping) | `5x5`, `5x5w` |
| Solo | `3x3`, `3x3x` (X diagonals) | `3x3db` (basic), `3x3xdb`, `3x3di` (intermediate) |
| Mines | `9x9` | `9x9n10` (10 mines) |
| Unequal | `5`, `5a` (adjacent mode) | `5de` (easy), `5adk` (tricky) |

- **Brief** leaves out what only matters when *generating* (usually difficulty). It is what a game
  ID uses, because the description already fixes the puzzle.
- **Full** is needed with a random seed: the same seed at another difficulty is another puzzle.
- Every preset's both forms are listed in `inventory/<game>.json` under `presets`
  (`params`, `cparams`), and the defaults under `default_params` / `default_cparams`.
- `decode_params` must accept anything older versions wrote; unknown trailing characters are
  ignored, missing fields keep their defaults.

## Game ID: `params:desc`

A game ID describes one specific puzzle: brief parameters, a colon, and the game's description
string (its own format, made by `new_desc`, checked by `validate_desc`).

```
net     5x5:c57d18c9422db5c975992ccc8
solo    2x2:4f2_2f1
mines   9x9:3,0,mcf122b181f9221faea860
```

This is what the site's "Share this puzzle" link carries after the `#`, URL-encoded with `#`
escaped as `%23`, so the link opens the same puzzle in anyone's browser.

**Mines** is special: it doesn't place mines until the first click (so the first click is always
safe), and then *supersedes* its description (`midend_supersede_game_desc`). Its shareable ID only
becomes the real layout after the first move.

## Random seed: `params#seed`

Full parameters, a hash, and any string as the seed. The midend hashes the seed's bytes into the
random number generator (`random_new(seed, strlen(seed))`, SHA-1 based, see `random.c`) and runs
the generator. Random games the midend makes itself get a 15-digit decimal seed drawn from the
platform entropy.

```
net     5x5#stppc-conformance-0       ->  5x5:c57d18c9422db5c975992ccc8
```

Reproducing seeds exactly needs the generator to consume random numbers in exactly the same order;
the golden samples test this. One upstream quirk breaks it across C libraries: see "What conformance
already found" in [README.md](README.md) (Undead).

## Saved game

`midend_serialise` writes a sequence of records, each:

```
KEY     :<length>:<value>\n
```

`KEY` is padded with spaces to 8 characters; `<length>` is the byte length of `<value>` in decimal;
the value may contain anything (including newlines and colons), which is why it is length-prefixed.
Readers must skip unknown keys. Records, in order:

| Key | Value |
|---|---|
| `SAVEFILE` | `Simon Tatham's Portable Puzzle Collection` (magic; must be first) |
| `VERSION` | `1` |
| `GAME` | The game's `name` (`Net`, `Black Box`, …); loading checks it. |
| `PARAMS` | Full parameters. |
| `CPARAMS` | Full encoding of the *current* parameters (what the description was made for). |
| `SEED` or `HEXSEED` | The random seed, if the game came from one. `HEXSEED` when it isn't printable. |
| `DESC` | The game description. |
| `PRIVDESC` | Mines: the description before it was superseded. |
| `AUXINFO` | The generator's private solution hint, hex-encoded after `obfuscate_bitmap` (`misc.c`) so a save file doesn't give the answer away at a glance; loading reverses it. |
| `UI` | `encode_ui` output, if any (cursor position, view settings). |
| `TIME` | Elapsed time, for timed games. |
| `NSTATES` | Number of states in the undo chain, counting the initial one. |
| `STATEPOS` | Which state is current (1-based); states after it are redo history. |
| `MOVE` / `SOLVE` / `RESTART` | One per state after the first: the move string, and whether it was an ordinary move, the Solve result or a Restart. |

Example (Net, after Solve; from `inventory/net.json`):

```
SAVEFILE:41:Simon Tatham's Portable Puzzle Collection
VERSION :1:1
GAME    :3:Net
PARAMS  :3:5x5
CPARAMS :3:5x5
SEED    :19:stppc-conformance-0
DESC    :25:c57d18c9422db5c975992ccc8
AUXINFO :50:153204aab63288d832a3b4d1b43c938ada1f0617848e16315a
UI      :9:O0,0;C2,2
NSTATES :1:2
STATEPOS:1:2
SOLVE   :241:S;A0,0;L0,0;F1,0;L1,0;…
```

Move strings are each game's own language (Net: `A`/`C`/`F` rotate a tile, `L` lock, `S` marks a
solve). They must be replayed exactly by `execute_move`, so the move grammar is part of the save
format and has to be ported verbatim. The site autosaves this whole record to
`localStorage["stppc:save:<game>"]` after every move and offers it as a `.sav` download.

## Preferences

`midend_save_prefs` writes one line per preference, using the keywords from `get_prefs`
(lowercase letters and `-`):

```
one-key-shortcuts=true
unlocked-loops=true
```

Booleans are `true`/`false`, choices use the choice's keyword (`choicekws`), and strings are written
raw with a space after every embedded newline. The first item, `one-key-shortcuts`, belongs to the
midend and exists in every game; the rest come from the game (all listed with their keywords in
`inventory/<game>.json` under `prefs`). The site stores the text in
`localStorage["stppc:prefs:<game>"]`.

## Site-only records

Not part of the puzzles, but kept by the site, so worth preserving across an engine swap:

| Key | Value |
|---|---|
| `stppc:save:<game>` | The save file above. |
| `stppc:prefs:<game>` | The preferences text above. |
| `stppc:progress:<game>` | JSON `{updated, status, moved, preset}` for the library's Continue row. |
| `stppc:stats:<game>` | JSON `{solved, lastSolved, recent}`: puzzles solved without the Solve button. `recent` lists the latest 16 finished puzzles (solved, or filled in by Solve) as the FNV-1a 32-bit hash of the game ID (`params:desc`, as `midend_get_game_id` gives it) in 8 lower-case hex digits, newest first, so a puzzle that comes back solved (undo and redo, Restart, undoing a New game) isn't counted twice. |
| `stppc:accent` | The chosen accent colour name (all puzzles). |
| `stppc:accent:<game>` | An accent for this game only, if set. |
| `stppc:display` | JSON `{v: 2, contrast: "normal"\|"high", text: "1"\|"1.15"\|"1.3", board: "fill"\|"large"\|"standard", cvd: bool}`. Records without `v: 2` came from the first version, which stored every default; their `board` and `motion` are ignored. |
| `stppc:solve-noconfirm` | `"1"` once the player ticked "Don't ask again" on the Solve warning. |
| `stppc:colours:<game>` | JSON `{roleKey: "accent" \| "#rrggbb"}`, the player's colours; `roleKey` is the role's colour indices joined with commas. |
