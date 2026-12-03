/*
 * inventory.c: dump everything the front end (and a future port) needs
 * to know about one puzzle back end, as JSON on stdout.
 *
 * It is linked against exactly one game (the `thegame` symbol), the
 * upstream core library and nullfe.c, the same way upstream links its
 * stand-alone solvers. Build and run it through tools/inventory/run.sh.
 *
 * Output:
 *   - the static `struct game` facts (flags, booleans, tile size)
 *   - default parameters and the preset menu tree, with encoded params
 *   - the Custom... configuration items and the user preferences
 *   - the colour palette as the game computes it for the stock light
 *     background (0.9 grey), plus the bevel roles recorded by the
 *     STPPC hook in game_mkhighlight_specific()
 *   - the keys a keyboardless front end should offer
 *   - golden conformance samples: for every preset, a fixed random seed
 *     is turned into a game description, the text rendering of the
 *     initial and solved states, and (for the first preset) the whole
 *     save file. A port that reproduces these bit for bit can open
 *     every permalink, seed and save file the C build ever produced.
 *
 * Usage: inventory [--samples N]
 */

#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "puzzles.h"

extern const game thegame;

/* nullfe.c is compiled with frontend_default_colour renamed away, so
 * that the palette matches what the web front end sees by default. */
void frontend_default_colour(frontend *fe, float *output)
{
    output[0] = output[1] = output[2] = 0.9F;
}

/* A do-nothing drawing API: nullfe.c's draw_* stubs ignore it, but some
 * games (e.g. Untangle, whose Solve animates) need the midend to own a
 * drawing before it will redraw. */
static const drawing_api null_api;

/* ---------------------------------------------------------------------- */
/* Tiny JSON writer. */

static void jstr(const char *s)
{
    if (!s) { fputs("null", stdout); return; }
    putchar('"');
    for (; *s; s++) {
        unsigned char c = (unsigned char)*s;
        switch (c) {
          case '"': fputs("\\\"", stdout); break;
          case '\\': fputs("\\\\", stdout); break;
          case '\n': fputs("\\n", stdout); break;
          case '\r': fputs("\\r", stdout); break;
          case '\t': fputs("\\t", stdout); break;
          default:
            if (c < 0x20) printf("\\u%04x", c);
            else putchar(c);
        }
    }
    putchar('"');
}

static void jbool(bool b) { fputs(b ? "true" : "false", stdout); }

/* ---------------------------------------------------------------------- */

struct savebuf { char *buf; size_t len, size; };

static void save_write(void *ctx, const void *data, int len)
{
    struct savebuf *sb = (struct savebuf *)ctx;
    if (sb->len + len + 1 > sb->size) {
        sb->size = (sb->len + len + 1) * 2;
        sb->buf = sresize(sb->buf, sb->size, char);
    }
    memcpy(sb->buf + sb->len, data, len);
    sb->len += len;
    sb->buf[sb->len] = '\0';
}

static void dump_config(config_item *cfg)
{
    int i;
    putchar('[');
    for (i = 0; cfg[i].type != C_END; i++) {
        if (i) putchar(',');
        fputs("{\"name\":", stdout); jstr(cfg[i].name);
        fputs(",\"kw\":", stdout); jstr(cfg[i].kw);
        switch (cfg[i].type) {
          case C_STRING:
            fputs(",\"type\":\"string\",\"value\":", stdout);
            jstr(cfg[i].u.string.sval);
            break;
          case C_BOOLEAN:
            fputs(",\"type\":\"boolean\",\"value\":", stdout);
            jbool(cfg[i].u.boolean.bval);
            break;
          case C_CHOICES: {
            const char *names = cfg[i].u.choices.choicenames;
            char sep = names[0];
            const char *p = names + 1;
            bool first = true;
            fputs(",\"type\":\"choices\",\"choices\":[", stdout);
            while (*p) {
                const char *q = strchr(p, sep);
                size_t n = q ? (size_t)(q - p) : strlen(p);
                char *tmp = snewn(n + 1, char);
                memcpy(tmp, p, n); tmp[n] = '\0';
                if (!first) putchar(',');
                jstr(tmp); sfree(tmp); first = false;
                p += n; if (*p) p++;
            }
            printf("],\"value\":%d", cfg[i].u.choices.selected);
            if (cfg[i].u.choices.choicekws) {
                fputs(",\"choicekws\":", stdout);
                jstr(cfg[i].u.choices.choicekws);
            }
            break;
          }
        }
        putchar('}');
    }
    putchar(']');
}

/* Flattened list of presets, in menu order, for the samples. */
static game_params *flat_params[256];
static char *flat_titles[256];
static int nflat = 0;

static void dump_menu(struct preset_menu *menu, const char *prefix)
{
    int i;
    putchar('[');
    for (i = 0; i < menu->n_entries; i++) {
        struct preset_menu_entry *e = &menu->entries[i];
        if (i) putchar(',');
        fputs("{\"title\":", stdout); jstr(e->title);
        printf(",\"id\":%d", e->id);
        if (e->params) {
            char *full = thegame.encode_params(e->params, true);
            char *brief = thegame.encode_params(e->params, false);
            fputs(",\"params\":", stdout); jstr(full);
            fputs(",\"cparams\":", stdout); jstr(brief);
            sfree(full); sfree(brief);
            if (nflat < 256) {
                char *t = snewn(strlen(prefix) + strlen(e->title) + 4, char);
                sprintf(t, "%s%s", prefix, e->title);
                flat_titles[nflat] = t;
                flat_params[nflat++] = e->params;
            }
        } else {
            char *sub = snewn(strlen(prefix) + strlen(e->title) + 4, char);
            sprintf(sub, "%s%s / ", prefix, e->title);
            fputs(",\"submenu\":", stdout);
            dump_menu(e->submenu, sub);
            sfree(sub);
        }
        putchar('}');
    }
    putchar(']');
}

static void sample(midend *me, game_params *params, const char *title,
                   int index, bool with_save)
{
    char seed[64], *encoded, *id, *seedid, *text;
    const char *err;
    clock_t t0, t1;

    sprintf(seed, "stppc-conformance-%d", index);
    encoded = thegame.encode_params(params, true);

    fputs("{\"preset\":", stdout); jstr(title);
    fputs(",\"params\":", stdout); jstr(encoded);
    fputs(",\"seed\":", stdout); jstr(seed);

    {
        char *gid = snewn(strlen(encoded) + strlen(seed) + 2, char);
        sprintf(gid, "%s#%s", encoded, seed);
        err = midend_game_id(me, gid);
        sfree(gid);
    }
    if (err) {
        fputs(",\"error\":", stdout); jstr(err); putchar('}');
        sfree(encoded);
        return;
    }

    t0 = clock();
    midend_new_game(me);
    t1 = clock();
    printf(",\"generate_ms\":%.1f", 1000.0 * (t1 - t0) / CLOCKS_PER_SEC);

    seedid = midend_get_random_seed(me);
    id = midend_get_game_id(me);
    fputs(",\"random_seed_id\":", stdout); jstr(seedid);
    fputs(",\"game_id\":", stdout); jstr(id);
    sfree(seedid); sfree(id);

    if (thegame.can_format_as_text_ever && midend_can_format_as_text_now(me)) {
        text = midend_text_format(me);
        fputs(",\"text\":", stdout); jstr(text);
        sfree(text);
    }

    {
        int w = 4096, h = 4096;
        midend_size(me, &w, &h, false, 1.0);
        printf(",\"size_at_preferred_tilesize\":[%d,%d]", w, h);
    }

    if (thegame.can_solve) {
        err = midend_solve(me);
        if (err) {
            fputs(",\"solve_error\":", stdout); jstr(err);
        } else {
            printf(",\"status_after_solve\":%d", midend_status(me));
            if (thegame.can_format_as_text_ever &&
                midend_can_format_as_text_now(me)) {
                text = midend_text_format(me);
                fputs(",\"solved_text\":", stdout); jstr(text);
                sfree(text);
            }
        }
    }

    if (with_save) {
        struct savebuf sb = { NULL, 0, 0 };
        midend_serialise(me, save_write, &sb);
        fputs(",\"save\":", stdout); jstr(sb.buf);
        sfree(sb.buf);
    }

    putchar('}');
    sfree(encoded);
}

int main(int argc, char **argv)
{
    midend *me;
    float *colours;
    int ncolours, i, id_limit, nkeys, max_samples = 1000;
    struct preset_menu *menu;
    game_params *defparams;
    config_item *cfg;
    char *title, *s;
    key_label *keys;

    for (i = 1; i < argc; i++)
        if (!strcmp(argv[i], "--samples") && i + 1 < argc)
            max_samples = atoi(argv[++i]);

    me = midend_new(NULL, &thegame, &null_api, NULL);

    fputs("{\"name\":", stdout); jstr(thegame.name);
    fputs(",\"htmlhelp_topic\":", stdout); jstr(thegame.htmlhelp_topic);
    fputs(",\"winhelp_topic\":", stdout); jstr(thegame.winhelp_topic);
    fputs(",\"can_configure\":", stdout); jbool(thegame.can_configure);
    fputs(",\"can_solve\":", stdout); jbool(thegame.can_solve);
    fputs(",\"can_format_as_text_ever\":", stdout);
    jbool(thegame.can_format_as_text_ever);
    fputs(",\"can_print\":", stdout); jbool(thegame.can_print);
    fputs(",\"can_print_in_colour\":", stdout);
    jbool(thegame.can_print_in_colour);
    fputs(",\"wants_statusbar\":", stdout); jbool(thegame.wants_statusbar);
    fputs(",\"is_timed\":", stdout); jbool(thegame.is_timed);
    fputs(",\"has_get_prefs\":", stdout); jbool(thegame.get_prefs != NULL);
    fputs(",\"has_request_keys\":", stdout);
    jbool(thegame.request_keys != NULL);
    fputs(",\"has_cursor_location\":", stdout);
    jbool(thegame.get_cursor_location != NULL);
    printf(",\"preferred_tilesize\":%d", thegame.preferred_tilesize);
    printf(",\"flags\":{\"raw\":%d", thegame.flags);
    fputs(",\"SOLVE_ANIMATES\":", stdout);
    jbool(thegame.flags & SOLVE_ANIMATES);
    fputs(",\"REQUIRE_RBUTTON\":", stdout);
    jbool(thegame.flags & REQUIRE_RBUTTON);
    fputs(",\"REQUIRE_NUMPAD\":", stdout);
    jbool(thegame.flags & REQUIRE_NUMPAD);
    fputs(",\"STYLUS_SUPPORT\":", stdout);
    jbool(thegame.flags & STYLUS_SUPPORT);
    printf(",\"button_beats_bits\":%d}", thegame.flags & 0x1FF);

    defparams = thegame.default_params();
    s = thegame.encode_params(defparams, true);
    fputs(",\"default_params\":", stdout); jstr(s); sfree(s);
    s = thegame.encode_params(defparams, false);
    fputs(",\"default_cparams\":", stdout); jstr(s); sfree(s);

    menu = midend_get_presets(me, &id_limit);
    printf(",\"preset_id_limit\":%d,\"presets\":", id_limit);
    dump_menu(menu, "");

    if (thegame.can_configure) {
        cfg = midend_get_config(me, CFG_SETTINGS, &title);
        fputs(",\"settings_title\":", stdout); jstr(title);
        fputs(",\"settings\":", stdout); dump_config(cfg);
        free_cfg(cfg); sfree(title);
    }

    cfg = midend_get_config(me, CFG_PREFS, &title);
    fputs(",\"prefs\":", stdout); dump_config(cfg);
    free_cfg(cfg); sfree(title);

    /* Palette, with the bevel roles recorded by the STPPC hook. */
    midend_new_game(me);
    stppc_hl_nroles = 0;
    colours = midend_colours(me, &ncolours);
    printf(",\"ncolours\":%d,\"colours\":[", ncolours);
    for (i = 0; i < ncolours; i++) {
        printf("%s\"#%02x%02x%02x\"", i ? "," : "",
               (unsigned)(0.5F + 255 * colours[i*3+0]),
               (unsigned)(0.5F + 255 * colours[i*3+1]),
               (unsigned)(0.5F + 255 * colours[i*3+2]));
    }
    fputs("],\"highlight_roles\":[", stdout);
    for (i = 0; i < stppc_hl_nroles; i++)
        printf("%s[%d,%d,%d]", i ? "," : "", stppc_hl_roles[i*3],
               stppc_hl_roles[i*3+1], stppc_hl_roles[i*3+2]);
    putchar(']');
    sfree(colours);

    keys = midend_request_keys(me, &nkeys);
    fputs(",\"request_keys_default\":[", stdout);
    for (i = 0; i < nkeys; i++) {
        printf("%s{\"button\":%d,\"label\":", i ? "," : "", keys[i].button);
        jstr(keys[i].label); putchar('}');
    }
    putchar(']');
    if (keys) free_keys(keys, nkeys);

    fputs(",\"samples\":[", stdout);
    for (i = 0; i < nflat && i < max_samples; i++) {
        if (i) putchar(',');
        sample(me, flat_params[i], flat_titles[i], i, i == 0);
        fflush(stdout);
    }
    fputs("]}\n", stdout);

    midend_free(me);
    return 0;
}
