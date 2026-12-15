/*
 * lib.js: STPPC-Dark's replacement for upstream emcclib.js.
 *
 * Every function here is an *import* of the puzzle engine: C code in
 * emcc.c calls it. The set of names and signatures is the engine ABI
 * documented in docs/rust-port/engine-abi.md; a future Rust engine has
 * to provide the same exports and call these same imports (or the
 * same STPPC shell hooks they forward to).
 *
 * Drawing primitives are kept identical to upstream so that pixels
 * match the reference front end. Everything that touches the page
 * (menus, dialogs, status, colours) is forwarded to the shell object
 * window.STPPC, defined in site/assets/js/game.js.
 *
 * Globals such as ctx, onscreen_canvas and colours live in pre.js.
 */

addToLibrary({
    /* ------------------------------------------------------------------
     * Lifecycle.
     */
    js_init_puzzle: function() {
        initPuzzle();
    },
    js_post_init: function() {
        post_init();
    },
    js_debug__deps: ['$UTF8ToString'],
    js_debug: function(ptr) {
        console.log(UTF8ToString(ptr));
    },
    js_error_box__deps: ['$UTF8ToString'],
    js_error_box: function(ptr) {
        STPPC.engineError(UTF8ToString(ptr));
    },

    /* ------------------------------------------------------------------
     * Menus: presets and capabilities.
     */
    js_remove_type_dropdown: function() {
        STPPC.presets.disable();
    },
    js_remove_solve_button: function() {
        STPPC.setCanSolve(false);
    },
    js_add_preset__deps: ['$UTF8ToString'],
    js_add_preset: function(menuid, ptr, value) {
        STPPC.presets.add(menuid, UTF8ToString(ptr), value);
    },
    js_add_preset_submenu__deps: ['$UTF8ToString'],
    js_add_preset_submenu: function(menuid, ptr) {
        return STPPC.presets.addSubmenu(menuid, UTF8ToString(ptr));
    },
    js_get_selected_preset: function() {
        return STPPC.presets.selected;
    },
    js_select_preset: function(n) {
        STPPC.presets.select(n);
    },

    /* ------------------------------------------------------------------
     * Colours. The game computes its palette against the stock light
     * grey (0.9) background; the shell then maps the whole palette to
     * the dark theme in one go (site/assets/js/palette.js).
     */
    js_default_colour: function(output) {
        /* Leave the 0.9 grey set by frontend_default_colour(). */
    },
    js_set_colour__deps: ['$UTF8ToString'],
    js_set_colour: function(colour_number, colour_string) {
        raw_colours[colour_number] = UTF8ToString(colour_string);
    },
    js_palette_done__deps: ['$getValue'],
    js_palette_done: function(ncolours, roles_ptr, nroles) {
        var roles = [];
        for (var i = 0; i < nroles; i++)
            roles.push([getValue(roles_ptr + 12*i, 'i32'),
                        getValue(roles_ptr + 12*i + 4, 'i32'),
                        getValue(roles_ptr + 12*i + 8, 'i32')]);
        raw_colours.length = ncolours;
        palette_roles = roles;
        colours = STPPC.mapPalette(raw_colours, roles);
    },

    /* ------------------------------------------------------------------
     * Random seed: two 32-bit words. Upstream uses the date; we use the
     * browser's CSPRNG so two friends opening the page in the same
     * millisecond still get different puzzles.
     */
    js_get_date_64__deps: ['$setValue'],
    js_get_date_64: function(ptr) {
        var words = new Uint32Array(2);
        crypto.getRandomValues(words);
        setValue(ptr, words[0] | 0, 'i32');
        setValue(ptr + 4, words[1] | 0, 'i32');
    },

    /* ------------------------------------------------------------------
     * State notifications.
     */
    js_update_permalinks__deps: ['$UTF8ToString'],
    js_update_permalinks: function(desc, seed) {
        STPPC.onIds(UTF8ToString(desc), seed ? UTF8ToString(seed) : null);
    },
    js_enable_undo_redo: function(undo, redo) {
        STPPC.onMove(undo != 0, redo != 0);
    },
    js_update_key_labels: function(lsk_ptr, csk_ptr) {
        /* Soft-key labels are a KaiOS feature; not used here. */
    },

    /* ------------------------------------------------------------------
     * Timer: drive timer_callback() once per animation frame.
     */
    js_activate_timer: function() {
        timer_reference = performance.now();
        var frame = function(now) {
            timer = window.requestAnimationFrame(frame);
            timer_callback((now - timer_reference) / 1000.0);
            timer_reference = now;
        };
        timer = window.requestAnimationFrame(frame);
    },
    js_deactivate_timer: function() {
        window.cancelAnimationFrame(timer);
    },

    /* ------------------------------------------------------------------
     * Drawing API, unchanged from upstream except where noted.
     */
    js_canvas_start_draw: function(dr) {
        update_xmin = update_xmax = update_ymin = update_ymax = undefined;
    },
    js_canvas_draw_update: function(dr, x, y, w, h) {
        x = x * fe_scale + puzzle_ox; y = y * fe_scale + puzzle_oy;
        w *= fe_scale; h *= fe_scale;
        if (update_xmin === undefined || update_xmin > x) update_xmin = x;
        if (update_ymin === undefined || update_ymin > y) update_ymin = y;
        if (update_xmax === undefined || update_xmax < x+w) update_xmax = x+w;
        if (update_ymax === undefined || update_ymax < y+h) update_ymax = y+h;
    },
    js_canvas_end_draw: function(dr) {
        var onscreen_ctx = onscreen_canvas.getContext('2d', { alpha: false });
        if (margins_dirty && colours.length) {
            /* After a resize or repaint: paint the space around the
             * puzzle in colour 0 on both canvases. (The redraw after a
             * resize always covers the whole puzzle.) */
            margins_dirty = false;
            var cw = onscreen_canvas.width, ch = onscreen_canvas.height;
            [ctx, onscreen_ctx].forEach(function(c) {
                c.save();
                c.resetTransform();
                c.fillStyle = colours[0];
                c.fillRect(0, 0, cw, puzzle_oy);
                c.fillRect(0, puzzle_oy + puzzle_h, cw, ch - puzzle_oy - puzzle_h);
                c.fillRect(0, puzzle_oy, puzzle_ox, puzzle_h);
                c.fillRect(puzzle_ox + puzzle_w, puzzle_oy, cw - puzzle_ox - puzzle_w, puzzle_h);
                c.restore();
            });
        }
        if (update_xmin !== undefined) {
            onscreen_ctx.drawImage(offscreen_canvas,
                                   update_xmin, update_ymin,
                                   update_xmax - update_xmin,
                                   update_ymax - update_ymin,
                                   update_xmin, update_ymin,
                                   update_xmax - update_xmin,
                                   update_ymax - update_ymin);
        }
    },
    js_canvas_draw_rect: function(dr, x, y, w, h, colour) {
        ctx.fillStyle = colours[colour];
        ctx.fillRect(x, y, w, h);
    },
    js_canvas_clip: function(dr, x, y, w, h) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, w, h);
        ctx.clip();
    },
    js_canvas_unclip: function(dr) {
        ctx.restore();
    },
    js_canvas_draw_line: function(x1, y1, x2, y2, width, colour) {
        colour = colours[colour];
        ctx.beginPath();
        ctx.moveTo(x1 + 0.5, y1 + 0.5);
        ctx.lineTo(x2 + 0.5, y2 + 0.5);
        ctx.lineWidth = width;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = colour;
        ctx.stroke();
        ctx.fillStyle = colour;
        ctx.fillRect(x1, y1, 1, 1);
        ctx.fillRect(x2, y2, 1, 1);
    },
    js_canvas_draw_poly__deps: ['$getValue'],
    js_canvas_draw_poly: function(dr, pointptr, npoints, fill, outline) {
        ctx.beginPath();
        ctx.moveTo(getValue(pointptr  , 'i32') + 0.5,
                   getValue(pointptr+4, 'i32') + 0.5);
        for (var i = 1; i < npoints; i++)
            ctx.lineTo(getValue(pointptr+8*i  , 'i32') + 0.5,
                       getValue(pointptr+8*i+4, 'i32') + 0.5);
        ctx.closePath();
        if (fill >= 0) {
            ctx.fillStyle = colours[fill];
            ctx.fill();
        }
        ctx.lineWidth = '1';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = colours[outline];
        ctx.stroke();
    },
    js_canvas_draw_circle: function(dr, x, y, r, fill, outline) {
        ctx.beginPath();
        ctx.arc(x + 0.5, y + 0.5, r, 0, 2*Math.PI);
        if (fill >= 0) {
            ctx.fillStyle = colours[fill];
            ctx.fill();
        }
        ctx.lineWidth = '1';
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.strokeStyle = colours[outline];
        ctx.stroke();
    },
    js_canvas_find_font_midpoint: function(height, monospaced) {
        if (height == 0)
            return 0;
        var ctx1 = onscreen_canvas.getContext('2d', { alpha: false });
        canvas_set_font(ctx1, height, monospaced);
        if (midpoint_cache[ctx1.font] !== undefined)
            return midpoint_cache[ctx1.font];
        var width = (ctx1.measureText(midpoint_test_str).width + 1) | 0;
        var measure_canvas = document.createElement('canvas');
        var ctx2 = measure_canvas.getContext('2d', { alpha: false,
                                                    willReadFrequently: true });
        ctx2.canvas.width = width;
        ctx2.canvas.height = 2*height;
        ctx2.fillStyle = "#000000";
        ctx2.fillRect(0, 0, width, 2*height);
        var baseline = (1.5*height) | 0;
        ctx2.fillStyle = "#ffffff";
        canvas_set_font(ctx2, height, monospaced);
        ctx2.fillText(midpoint_test_str, 0, baseline);
        var pixels = ctx2.getImageData(0, 0, width, 2*height).data;
        var ymin = 2*height, ymax = -1;
        for (var y = 0; y < 2*height; y++) {
            for (var x = 0; x < width; x++) {
                if (pixels[4*(y*width+x)] != 0) {
                    if (ymin > y) ymin = y;
                    if (ymax < y) ymax = y;
                    break;
                }
            }
        }
        var ret = (baseline - (ymin + ymax) / 2) | 0;
        midpoint_cache[ctx1.font] = ret;
        return ret;
    },
    js_canvas_draw_text__deps: ['$UTF8ToString'],
    js_canvas_draw_text: function(x, y, halign, colour, fontsize, monospaced,
                                  text) {
        canvas_set_font(ctx, fontsize, monospaced);
        ctx.fillStyle = colours[colour];
        ctx.textAlign = (halign == 0 ? 'left' :
                         halign == 1 ? 'center' : 'right');
        ctx.textBaseline = 'alphabetic';
        ctx.fillText(UTF8ToString(text), x, y);
    },
    js_canvas_new_blitter: function(bl, w, h) {
        w *= fe_scale; h *= fe_scale;
        var new_blitter = document.createElement("canvas");
        new_blitter.width = w;
        new_blitter.height = h;
        blitters.set(bl, new_blitter);
    },
    js_canvas_free_blitter: function(bl) {
        blitters.delete(bl);
    },
    js_canvas_blitter_save: function(dr, bl, x, y) {
        var blitter_ctx = blitters.get(bl).getContext('2d', { alpha: false });
        x = x * fe_scale + puzzle_ox; y = y * fe_scale + puzzle_oy;
        blitter_ctx.drawImage(offscreen_canvas, -x, -y);
    },
    js_canvas_blitter_load: function(dr, bl, x, y) {
        var blitter = blitters.get(bl);
        ctx.save();
        ctx.resetTransform();
        x = x * fe_scale + puzzle_ox; y = y * fe_scale + puzzle_oy;
        ctx.drawImage(blitter, x, y);
        ctx.restore();
        /* Copy all we restored to the screen. Guess only reports a peg
         * sized update here, two pixels short of its blitter, which
         * left a trail behind a dragged peg. */
        if (update_xmin === undefined || update_xmin > x) update_xmin = x;
        if (update_ymin === undefined || update_ymin > y) update_ymin = y;
        if (update_xmax === undefined || update_xmax < x + blitter.width)
            update_xmax = x + blitter.width;
        if (update_ymax === undefined || update_ymax < y + blitter.height)
            update_ymax = y + blitter.height;
    },

    /* ------------------------------------------------------------------
     * Status bar.
     */
    js_canvas_remove_statusbar: function() {
        STPPC.setStatus(null);
    },
    js_canvas_status_bar__deps: ['$UTF8ToString'],
    js_canvas_status_bar: function(dr, ptr) {
        STPPC.setStatus(UTF8ToString(ptr));
    },

    /* ------------------------------------------------------------------
     * Canvas sizing. The puzzle always fits the stage element the shell
     * gives it (see STPPC.stageSize), in device pixels.
     */
    js_canvas_get_preferred_size__deps: ['$setValue'],
    js_canvas_get_preferred_size: function(wp, hp) {
        var size = STPPC.stageSize();
        var dpr = window.devicePixelRatio || 1;
        setValue(wp, Math.max(16, Math.floor(size.w * dpr)), 'i32');
        setValue(hp, Math.max(16, Math.floor(size.h * dpr)), 'i32');
        return true;
    },
    js_canvas_set_size: function(w, h, new_fe_scale) {
        /* w, h: the puzzle's size. The canvas itself covers the whole
         * stage (STPPC.canvasArea) and the puzzle is centred in it. */
        var dpr = window.devicePixelRatio || 1;
        var area = STPPC.canvasArea();
        var cw = Math.max(w, Math.round(area.w * dpr));
        var ch = Math.max(h, Math.round(area.h * dpr));
        onscreen_canvas.width = cw;
        offscreen_canvas.width = cw;
        onscreen_canvas.height = ch;
        offscreen_canvas.height = ch;
        onscreen_canvas.style.width = cw / dpr + "px";
        onscreen_canvas.style.height = ch / dpr + "px";
        /* Centre it in the padded fitting box (area.fx/fy/fw/fh), which
         * leaves room for the status line, not in the whole stage. */
        puzzle_ox = Math.min(cw - w, Math.max(0,
            Math.floor(area.fx * dpr + (area.fw * dpr - w) / 2)));
        puzzle_oy = Math.min(ch - h, Math.max(0,
            Math.floor(area.fy * dpr + (area.fh * dpr - h) / 2)));
        puzzle_w = w;
        puzzle_h = h;
        margins_dirty = true;
        fe_scale = new_fe_scale;
        ctx.setTransform(fe_scale, 0, 0, fe_scale, puzzle_ox, puzzle_oy);
        STPPC.onCanvasSize(w / dpr, h / dpr);
    },
    js_get_device_pixel_ratio: function() {
        return window.devicePixelRatio || 1;
    },
    /* Largest tile, in device pixels, the shell wants (0: no limit). */
    js_get_max_tilesize: function() {
        return Math.round(STPPC.maxTileCss() * (window.devicePixelRatio || 1));
    },

    /* ------------------------------------------------------------------
     * Configuration dialogs (Custom..., game ID, seed, preferences).
     * The shell builds the actual <dialog>; we only describe controls.
     */
    js_dialog_init__deps: ['$UTF8ToString'],
    js_dialog_init: function(titletext) {
        STPPC.dialog.begin(UTF8ToString(titletext));
    },
    js_dialog_string__deps: ['$UTF8ToString'],
    js_dialog_string: function(index, title, initialtext) {
        STPPC.dialog.string(index, UTF8ToString(title),
                            UTF8ToString(initialtext));
    },
    js_dialog_choices__deps: ['$UTF8ToString'],
    js_dialog_choices: function(index, title, choicelist, initvalue) {
        var choicestr = UTF8ToString(choicelist);
        STPPC.dialog.choices(index, UTF8ToString(title),
                             choicestr.slice(1).split(choicestr[0]),
                             initvalue);
    },
    js_dialog_boolean__deps: ['$UTF8ToString'],
    js_dialog_boolean: function(index, title, initvalue) {
        STPPC.dialog.boolean(index, UTF8ToString(title), initvalue != 0);
    },
    js_dialog_launch: function() {
        STPPC.dialog.launch();
    },
    js_dialog_cleanup: function() {
        STPPC.dialog.close();
    },
    js_focus_canvas: function() {
        STPPC.focusBoard();
    },

    /* ------------------------------------------------------------------
     * Save files and preferences.
     */
    js_savefile_read: function(buf, len) {
        return savefile_read_callback(buf, len);
    },
    js_save_prefs__deps: ['$UTF8ToString'],
    js_save_prefs: function(buf) {
        STPPC.savePrefs(UTF8ToString(buf));
    },
    js_load_prefs__deps: ['$lengthBytesUTF8', '$stringToUTF8', 'malloc', 'free'],
    js_load_prefs: function(me) {
        var prefsdata = STPPC.loadPrefs();
        if (prefsdata !== undefined && prefsdata !== null) {
            var lenbytes = lengthBytesUTF8(prefsdata) + 1;
            var dest = _malloc(lenbytes);
            if (dest != 0) {
                stringToUTF8(prefsdata, dest, lenbytes);
                prefs_load_callback(me, dest);
                _free(dest);
            }
        }
    }
});
