/*
 * pre.js: STPPC-Dark's replacement for upstream emccpre.js.
 *
 * Prefixed to Emscripten's output with --pre-js, so it shares the
 * engine's scope. It owns the canvas, turns pointer and keyboard events
 * into engine calls, and hands the page shell (window.STPPC, from
 * site/assets/js/game.js) a small object with every engine *export* it
 * may call. That object is the other half of the engine ABI described
 * in docs/rust-port/engine-abi.md.
 *
 * The shell loads this engine script itself, after fonts and saved
 * state are ready, so everything here can assume window.STPPC exists.
 */

/* Double buffering: we draw on an off-screen canvas and copy changed
 * rectangles to the visible one in js_canvas_end_draw. */
var onscreen_canvas, offscreen_canvas, ctx;
var update_xmin, update_xmax, update_ymin, update_ymax;

/* Palette: the game's own colours and the dark ones we draw with. */
var raw_colours = [];
var palette_roles = [];
var colours = [];

/* Font-metric cache for js_canvas_find_font_midpoint. */
var midpoint_test_str = "ABCDEFGHIKLMNOPRSTUVWXYZ0123456789";
var midpoint_cache = [];

/* Animation timer. */
var timer, timer_reference, timer_callback;

/* Blitters, keyed by the C-side pointer. */
var blitters = new Map();

/* Callbacks into C, filled in by initPuzzle(). */
var command, dlg_return_sval, dlg_return_ival, prefs_load_callback;
var savefile_read_callback;

/* Front-end scale: integer device pixels per logical pixel. */
var fe_scale = 1;

/* The canvas covers the whole stage; the puzzle is drawn centred in it,
 * at this offset and size (device pixels). The space around it is
 * filled with colour 0, as other front ends fill their window. */
var puzzle_ox = 0, puzzle_oy = 0, puzzle_w = 0, puzzle_h = 0;
var margins_dirty = true;

var Module = {
    'arguments': [STPPC.initialArgument()],
    'locateFile': function(path) { return STPPC.locateFile(path); },
    'print': function(text) { console.log(text); },
    'printErr': function(text) { console.warn(text); },
    'onAbort': function(what) { STPPC.engineCrashed(String(what)); }
};

function canvas_set_font(context, size, monospaced) {
    var s = window.getComputedStyle(onscreen_canvas);
    context.font = size + "px " + (monospaced ? "monospace" : "sans-serif");
    context.font = s.fontStyle + " " + s.fontWeight + " " + size + "px " +
        (monospaced ? STPPC.monoFontFamily : s.fontFamily);
}

/* Map a pointer event to the puzzle's logical pixel coordinates. */
function canvas_coords(ev) {
    var r = onscreen_canvas.getBoundingClientRect();
    var dx = onscreen_canvas.width / r.width;     /* device px per CSS px */
    var dy = onscreen_canvas.height / r.height;
    return { x: Math.round(((ev.clientX - r.left) * dx - puzzle_ox) / fe_scale),
             y: Math.round(((ev.clientY - r.top) * dy - puzzle_oy) / fe_scale) };
}

function bind_pointer_input(api) {
    var canvas = onscreen_canvas;
    var active = null;
    var LONG_PRESS_MS = 420;
    var SLOP_PX = 9;

    function press(a, p) {
        a.down = true;
        a.last = p;
        api.mousedown(p.x, p.y, a.button);
    }

    canvas.addEventListener("contextmenu", function(ev) {
        ev.preventDefault();
    });

    canvas.addEventListener("pointerdown", function(ev) {
        if (active)                       /* second finger or button */
            return;
        if (ev.pointerType === "mouse" && ev.button > 2)
            return;
        STPPC.focusBoard();
        var p = canvas_coords(ev);
        try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
        ev.preventDefault();

        if (ev.pointerType === "touch") {
            /* Touch: wait to learn whether this is a tap, a drag or a
             * long press before telling the game anything. */
            var a = active = {
                id: ev.pointerId, touch: true, down: false,
                x0: ev.clientX, y0: ev.clientY, p0: p, last: p,
                button: STPPC.touchButton()
            };
            if (STPPC.longPressEnabled()) {
                a.timer = setTimeout(function() {
                    if (active !== a || a.down) return;
                    a.button = (a.button === 2) ? 0 : 2;
                    press(a, a.p0);
                    STPPC.onLongPress(a.x0, a.y0);
                }, LONG_PRESS_MS);
            }
            return;
        }

        /* Mouse and pen: as upstream, Shift = middle, Ctrl = right. */
        var logical = ev.button;
        if (ev.shiftKey) logical = 1;
        else if (ev.ctrlKey) logical = 2;
        active = { id: ev.pointerId, touch: false, down: false,
                   button: logical };
        press(active, p);
    });

    canvas.addEventListener("pointermove", function(ev) {
        if (!active || ev.pointerId !== active.id)
            return;
        var p = canvas_coords(ev);
        if (active.touch && !active.down) {
            var dx = ev.clientX - active.x0, dy = ev.clientY - active.y0;
            if (Math.sqrt(dx*dx + dy*dy) < SLOP_PX)
                return;
            clearTimeout(active.timer);
            press(active, active.p0);
        }
        if (p.x === active.last.x && p.y === active.last.y)
            return;
        active.last = p;
        api.mousemove(p.x, p.y, 1 << active.button);
        ev.preventDefault();
    });

    function finish(ev, cancelled) {
        if (!active || ev.pointerId !== active.id)
            return;
        var a = active;
        active = null;
        clearTimeout(a.timer);
        if (a.touch && !a.down) {
            if (cancelled) return;
            /* A tap: press and release where the finger landed. */
            api.mousedown(a.p0.x, a.p0.y, a.button);
            api.mouseup(a.p0.x, a.p0.y, a.button);
            return;
        }
        var p = cancelled ? a.last : canvas_coords(ev);
        api.mouseup(p.x, p.y, a.button);
    }
    canvas.addEventListener("pointerup", function(ev) { finish(ev, false); });
    canvas.addEventListener("pointercancel", function(ev) { finish(ev, true); });
}

/* Called from js_init_puzzle at the start of main(). */
function initPuzzle() {
    onscreen_canvas = document.getElementById("puzzlecanvas");
    offscreen_canvas = document.createElement("canvas");
    ctx = offscreen_canvas.getContext("2d", { alpha: false });

    var get_save_file = cwrap("get_save_file", "number", []);
    var free_save_file = cwrap("free_save_file", "void", ["number"]);
    var load_game = cwrap("load_game", "void", []);
    var get_text_format = cwrap("get_text_format", "number", []);
    var free_text_format = cwrap("free_text_format", "void", ["number"]);
    var get_request_keys = cwrap("get_request_keys", "number", []);

    command = cwrap("command", "void", ["number"]);
    dlg_return_sval = cwrap("dlg_return_sval", "void", ["number", "string"]);
    dlg_return_ival = cwrap("dlg_return_ival", "void", ["number", "number"]);
    timer_callback = cwrap("timer_callback", "void", ["number"]);
    prefs_load_callback = cwrap("prefs_load_callback", "void",
                                ["number", "number"]);

    var api = {
        kind: "c-emscripten",
        mousedown: cwrap("mousedown", "boolean",
                         ["number", "number", "number"]),
        mouseup: cwrap("mouseup", "boolean", ["number", "number", "number"]),
        mousemove: cwrap("mousemove", "boolean",
                         ["number", "number", "number"]),
        key: cwrap("key", "boolean", ["number", "string", "string",
                                      "number", "number", "number"]),
        /* Numbered commands, see command() in emcc.c. */
        command: function(n) { command(n); },
        dialogString: function(i, v) { dlg_return_sval(i, v); },
        dialogInt: function(i, v) { dlg_return_ival(i, v); },
        status: cwrap("get_game_status", "number", []),
        rescale: cwrap("rescale_puzzle", "void", []),
        tilesize: cwrap("get_tilesize", "number", []),
        /* Map the palette again (theme or colour settings changed) and
         * redraw everything. */
        repaint: function() {
            colours = STPPC.mapPalette(raw_colours, palette_roles);
            midpoint_cache = [];
            this.rescale();
        },
        feScale: function() { return fe_scale; },
        saveText: function() {
            var ptr = get_save_file();
            var text = UTF8ToString(ptr);
            free_save_file(ptr);
            return text;
        },
        /* Load a save file; returns false if the engine rejected it
         * (it then shows its own error through js_error_box). */
        loadText: function(text) {
            var bytes = new TextEncoder().encode(text);
            var pos = 0;
            savefile_read_callback = function(buf, len) {
                if (pos + len > bytes.length)
                    return false;
                writeArrayToMemory(bytes.subarray(pos, pos + len), buf);
                pos += len;
                return true;
            };
            try {
                load_game();
            } finally {
                savefile_read_callback = null;
            }
        },
        textFormat: function() {
            var ptr = get_text_format();
            if (!ptr) return null;
            var text = UTF8ToString(ptr);
            free_text_format(ptr);
            return text;
        },
        requestKeys: function() {
            var ptr = get_request_keys();
            var text = UTF8ToString(ptr);
            free_save_file(ptr);
            return text.split("\n").filter(Boolean).map(function(line) {
                var tab = line.indexOf("\t");
                return { button: +line.slice(0, tab),
                         label: line.slice(tab + 1) };
            });
        }
    };

    bind_pointer_input(api);
    STPPC.attachEngine(api, onscreen_canvas);
}

/* Called from js_post_init at the end of main(). */
function post_init() {
    var mql = null;
    var update_pixel_ratio = function() {
        if (mql !== null)
            mql.removeEventListener("change", update_pixel_ratio);
        mql = window.matchMedia("(resolution: " + window.devicePixelRatio +
                                "dppx)");
        mql.addEventListener("change", update_pixel_ratio);
        STPPC.requestRescale();
    };
    update_pixel_ratio();
    STPPC.engineReady();
}
