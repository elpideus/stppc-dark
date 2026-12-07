/*
 * game.js: the page shell around one puzzle engine.
 *
 * Defines window.STPPC, the object the engine glue (frontend/pre.js and
 * frontend/lib.js) talks to, then loads the engine script. Everything
 * the player sees outside the canvas lives here: the bar, the presets
 * menu, dialogs, autosave, the solved toast, the keypad and help.
 *
 * Per-game data comes from window.STPPC_GAME, written by build-site.mjs.
 */
(function () {
  "use strict";

  var App = window.STPPCApp;
  var G = window.STPPC_GAME;
  var root = document.documentElement;
  var $ = function (sel) { return document.querySelector(sel); };
  var icon = App.icon, el = App.el;

  var engine = null;
  var canvas = null;
  var fit = $("#board-fit");
  var stage = $("#stage");
  var statusEl = $("#status");

  var SAVE_KEY = "save:" + G.id;
  var MAX_TILE_CSS = G.maxTile || 76;    /* cap tile growth on huge screens */

  var state = {
    ready: false,
    canUndo: false,
    canRedo: false,
    lastStatus: 0,
    usedSolve: false,
    desc: null,
    otherDesc: null,       /* the puzzle we were on before this one */
    seed: null,
    restoreFrom: null,
    fromLink: false,
    quietErrors: false,
    mark: false
  };

  /* ---------------------------------------------------------------- */
  /* Presets menu model (filled by the engine through lib.js).        */

  var presets = {
    menus: [[]],
    selected: -1,
    enabled: true,
    add: function (menuid, name, value) {
      presets.menus[menuid].push({ kind: value < 0 ? "custom" : "preset", name: name, value: value });
    },
    addSubmenu: function (menuid, name) {
      var id = presets.menus.length;
      presets.menus.push([]);
      presets.menus[menuid].push({ kind: "submenu", name: name, menu: id });
      return id;
    },
    select: function (n) {
      presets.selected = Number(n);
      updatePresetLabel();
    },
    disable: function () {
      presets.enabled = false;
      $("#preset-btn").hidden = true;
    },
    find: function (value) {
      var found = null;
      (function walk(menu, prefix) {
        presets.menus[menu].forEach(function (item) {
          if (found) return;
          if (item.kind === "submenu") walk(item.menu, item.name);
          else if (item.value === value) found = { item: item, group: prefix };
        });
      })(0, null);
      return found;
    }
  };

  function prettyPreset(name) {
    return name.replace(/(\d)x(\d)/g, "$1×$2");
  }
  function presetLabel() {
    if (presets.selected < 0) return "Custom";
    var f = presets.find(presets.selected);
    if (!f) return "Custom";
    return prettyPreset((f.group ? f.group + " · " : "") + f.item.name);
  }
  function updatePresetLabel() {
    var b = $("#preset-btn span");
    if (b) b.textContent = presetLabel();
  }

  function buildPresetMenu() {
    var menu = $("#preset-menu");
    menu.innerHTML = "";
    function addItem(item, parent) {
      var checked = item.kind !== "custom" ? item.value === presets.selected : presets.selected < 0;
      var b = el("button", {
        class: "menu-item", type: "button", role: "menuitemradio",
        "aria-checked": checked ? "true" : "false"
      }, '<svg class="tick" aria-hidden="true" viewBox="0 0 20 20">' +
        (checked ? '<path d="M5 10.5l3.2 3.2L15 7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' : "") +
        "</svg>");
      b.appendChild(el("span", { text: item.kind === "custom" ? "Custom…" : prettyPreset(item.name) }));
      b.addEventListener("click", function () {
        presets.selected = item.kind === "custom" ? -1 : item.value;
        dialog.purpose = "newgame";
        rememberForUndoNew();
        viaUi(function () { engine.command(2); });
        if (item.kind !== "custom") offerBringBack();
      });
      parent.appendChild(b);
    }
    (function walk(menuId, depth) {
      presets.menus[menuId].forEach(function (item) {
        if (item.kind === "submenu") {
          menu.appendChild(el("div", { class: "menu-group", role: "presentation", text: item.name }));
          walk(item.menu, depth + 1);
        } else {
          if (item.kind === "custom" && depth === 0 && menu.childElementCount)
            menu.appendChild(el("div", { class: "menu-sep", role: "separator" }));
          addItem(item, menu);
        }
      });
    })(0, 0);
  }

  /* ---------------------------------------------------------------- */
  /* Engine dialogs (Custom..., Game ID, Random seed, Preferences).   */

  var dialog = {
    node: $("#engine-dialog"),
    controls: [],
    purpose: "newgame",      /* "newgame" or "prefs" */
    cancelled: false,
    begin: function (title) {
      var d = dialog.node;
      dialog.cancelled = false;
      dialog.controls = [];
      d.innerHTML = "";
      var form = el("form", { class: "sheet-body", method: "dialog", novalidate: true });
      form.appendChild(el("h2", { text: title }));
      dialog.form = form;
      dialog.error = el("div", { class: "sheet-error", role: "alert" });
      d.appendChild(form);
    },
    string: function (index, title, value) {
      var long = value.length > 40 || /game id|seed/i.test(title);
      var label = el("label", { class: "field" });
      label.appendChild(el("span", { text: title }));
      var input = long ? el("textarea", { class: "input", rows: 3, spellcheck: "false" })
                       : el("input", { class: "input", type: "text", spellcheck: "false",
                                       autocomplete: "off", inputmode: /^\d+$/.test(value) ? "numeric" : null });
      input.value = value;
      label.appendChild(input);
      dialog.form.appendChild(label);
      dialog.controls.push(function () { engine.dialogString(index, input.value.trim()); });
    },
    choices: function (index, title, items, selected) {
      var label = el("label", { class: "field" });
      label.appendChild(el("span", { text: title }));
      var select = el("select", { class: "select" });
      items.forEach(function (name, i) {
        var o = el("option", { value: String(i), text: name });
        if (i === selected) o.selected = true;
        select.appendChild(o);
      });
      label.appendChild(select);
      dialog.form.appendChild(label);
      dialog.controls.push(function () { engine.dialogInt(index, Number(select.value)); });
    },
    boolean: function (index, title, value) {
      var label = el("label", { class: "switch-row" });
      label.appendChild(el("span", { text: title }));
      var input = el("input", { class: "switch", type: "checkbox", role: "switch" });
      input.checked = value;
      label.appendChild(input);
      dialog.form.appendChild(label);
      dialog.controls.push(function () { engine.dialogInt(index, input.checked ? 1 : 0); });
    },
    launch: function () {
      var form = dialog.form;
      form.appendChild(dialog.error);
      var actions = el("div", { class: "sheet-actions" });
      var cancel = el("button", { class: "btn btn-tonal", type: "button", text: "Cancel" });
      var ok = el("button", { class: "btn btn-accent", type: "submit", text: "OK" });
      actions.appendChild(cancel);
      actions.appendChild(ok);
      form.appendChild(actions);
      cancel.addEventListener("click", function () {
        dialog.cancelled = true;
        engine.command(4);
      });
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        dialog.error.textContent = "";
        dialog.controls.forEach(function (f) { f(); });
        if (dialog.purpose === "newgame" && !previousGame) rememberForUndoNew();
        viaUi(function () { engine.command(3); });
      });
      dialog.node.showModal();
      var first = form.querySelector("input, select, textarea");
      if (first) { first.focus(); if (first.select) first.select(); }
    },
    close: function () {
      if (dialog.node.open) dialog.node.close();
      if (dialog.purpose === "newgame") {
        if (dialog.cancelled) previousGame = null;
        else offerBringBack();
      }
      focusBoard();
    },
    isOpen: function () { return dialog.node.open; }
  };
  dialog.node.addEventListener("cancel", function (ev) {
    ev.preventDefault();
    dialog.cancelled = true;
    if (engine) engine.command(4);
  });

  /* ---------------------------------------------------------------- */
  /* Autosave and restore.                                            */

  function parseSave(text) {
    /* Save files are "KEY     :len:value\n" records (see midend.c). */
    var out = {}, pos = 0;
    while (pos < text.length) {
      var colon = text.indexOf(":", pos);
      if (colon < 0) break;
      var key = text.slice(pos, colon).trim();
      var colon2 = text.indexOf(":", colon + 1);
      if (colon2 < 0) break;
      var len = parseInt(text.slice(colon + 1, colon2), 10);
      if (!(len >= 0)) break;
      var value = text.substr(colon2 + 1, len);
      if (!(key in out)) out[key] = value;
      pos = colon2 + 1 + len;
      if (text[pos] === "\n") pos++;
    }
    return out;
  }

  /* Where a puzzle's undo chain stands, from its save file: pos is 1
   * before the first move, total counts the redoable moves too, desc is
   * the puzzle's description. Use this, not canUndo, to ask "has the
   * player made moves here?": right after New canUndo is true as well,
   * because Undo can bring the previous puzzle back. */
  function chainOf(text) {
    var rec = parseSave(text);
    var pos = parseInt(rec.STATEPOS, 10) || 1;
    return { pos: pos, total: Math.max(pos, parseInt(rec.NSTATES, 10) || 1),
             desc: rec.DESC || "" };
  }
  function undoChain() { return chainOf(engine.saveText()); }

  var saveTimer = 0;
  function scheduleSave() {
    if (!state.ready) return;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 120);
  }
  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = 0;
    if (!state.ready || !engine) return;
    var text;
    try { text = engine.saveText(); } catch (e) { return; }
    App.store.set(SAVE_KEY, text);
    App.setProgress(G.id, {
      updated: Date.now(),
      status: state.lastStatus,
      moved: chainOf(text).pos > 1,
      preset: presetLabel()
    });
  }
  window.addEventListener("pagehide", saveNow);
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") saveNow();
  });

  /* A safety net for New game: keep the previous game for a moment. */
  var previousGame = null;
  function rememberForUndoNew() {
    previousGame = null;
    if (!state.ready || state.lastStatus !== 0) return;
    var text = engine.saveText();
    if (chainOf(text).pos > 1) previousGame = text;
  }
  function offerBringBack() {
    if (!previousGame) return;
    var saved = previousGame;
    previousGame = null;
    App.toast("Started a new puzzle", {
      mark: false,
      duration: 5200,
      action: { label: "Bring back", run: function () {
        viaUi(function () { engine.loadText(saved); });
        state.lastStatus = engine.status();
        scheduleSave();
        focusBoard();
      } }
    });
  }

  /* ---------------------------------------------------------------- */
  /* Commands.                                                         */

  /* Engine calls the shell makes on purpose; a game-ID change outside
   * these came from the keyboard (N, Ctrl+N) or a superseded desc. */
  function viaUi(f) {
    state.uiChange = true;
    try { f(); } finally { state.uiChange = false; }
  }

  var CMD = { gameid: 0, seed: 1, ok: 3, cancel: 4, newgame: 5, restart: 6,
              undo: 7, redo: 8, solve: 9, prefs: 10 };

  function run(name) {
    if (!engine || dialog.isOpen()) return;
    App.hideTip();
    switch (name) {
      case "new":
        rememberForUndoNew();
        viaUi(function () { engine.command(CMD.newgame); });
        offerBringBack();
        break;
      case "restart": restartFromStart(); break;
      case "undo": engine.command(CMD.undo); break;
      case "redo": engine.command(CMD.redo); break;
      case "solve": confirmSolve(); break;
      case "gameid": dialog.purpose = "newgame"; previousGame = null; engine.command(CMD.gameid); break;
      case "seed": dialog.purpose = "newgame"; previousGame = null; engine.command(CMD.seed); break;
      case "prefs": dialog.purpose = "prefs"; engine.command(CMD.prefs); break;
      case "link": copyLink(); break;
      case "text": copyText(); break;
      case "save": saveFile(); break;
      case "load": loadFile(); break;
      case "help": openHelp(); break;
      case "install": App.install(G.name); break;
      case "mark": toggleMark(); break;
      case "display": openDisplay(); break;
    }
  }

  document.addEventListener("click", function (ev) {
    var b = ev.target.closest("[data-cmd]");
    if (b && !b.disabled) run(b.getAttribute("data-cmd"));
  });

  /* Restart = back to the position before the first move in this
   * puzzle. (Upstream's Restart rebuilds the game from its description,
   * which in Mines includes the first click.) Done as undos, so Undo
   * brings it back. */
  function restartFromStart() {
    var steps = undoChain().pos - 1;
    if (steps < 1) { App.toast("Already at the start", { mark: false }); return; }
    var desc = state.desc;
    viaUi(function () {
      for (var i = 0; i < steps; i++) engine.command(CMD.undo);
    });
    App.toast(G.id === "mines" ? "Back to the start. Mines stay where they are, so pick your first square with care."
                               : "Back to the start", {
      mark: false, duration: 5200,
      action: { label: "Undo", run: function () {
        if (state.desc !== desc) return;          /* another puzzle by now */
        var c = undoChain(), n = Math.min(steps, c.total - c.pos);
        viaUi(function () {
          for (var i = 0; i < n; i++) engine.command(CMD.redo);
        });
        focusBoard();
      } }
    });
  }

  /* Solving fills in the answer, so ask first (unless told not to). */
  function confirmSolve() {
    function solve() {
      state.usedSolve = true;
      engine.command(CMD.solve);
    }
    if (App.store.get("solve-noconfirm", "") === "1") { solve(); return; }
    var d = el("dialog", { class: "sheet", "aria-labelledby": "solve-title" });
    d.innerHTML = '<div class="sheet-body"><h2 id="solve-title">Show the solution?</h2>' +
      '<p style="color:var(--fg-dim)">The puzzle will be filled in for you, and it won\'t count as one you solved. ' +
      'You can undo it afterwards.</p>' +
      '<label class="switch-row" style="margin-top:14px"><span>Don\'t ask again</span>' +
      '<input class="switch" type="checkbox" role="switch"></label>' +
      '<div class="sheet-actions"><button class="btn btn-tonal" type="button" data-act="cancel">Keep playing</button>' +
      '<button class="btn btn-accent" type="button" data-act="solve">' + icon("solve") + 'Show solution</button></div></div>';
    d.addEventListener("click", function (ev) {
      var b = ev.target.closest("[data-act]");
      if (ev.target === d) { d.close(); return; }
      if (!b) return;
      if (b.dataset.act === "solve") {
        if (d.querySelector(".switch").checked) App.store.set("solve-noconfirm", "1");
        d.close();
        solve();
      } else d.close();
    });
    d.addEventListener("close", function () { setTimeout(function () { d.remove(); }, 250); focusBoard(); });
    document.body.appendChild(d);
    d.showModal();
    d.querySelector("[data-act=cancel]").focus();
  }

  function copyLink() {
    if (!state.desc) return;
    var url = location.origin + location.pathname + "#" +
      encodeURI(state.desc).replace(/#/g, "%23");
    var share = navigator.share && matchMedia("(pointer: coarse)").matches;
    if (share) {
      navigator.share({ title: G.name + " puzzle", text: "Try this " + G.name + " puzzle", url: url })
        .catch(function () {});
      return;
    }
    navigator.clipboard.writeText(url).then(function () {
      App.toast("Link to this puzzle copied");
    }, function () {
      App.toast("Couldn't copy the link", { error: true });
    });
  }
  function copyText() {
    var text = engine.textFormat();
    if (!text) { App.toast("This puzzle can't be shown as text right now", { error: true }); return; }
    navigator.clipboard.writeText(text).then(function () {
      App.toast("Puzzle copied as text");
    });
  }
  function saveFile() {
    var blob = new Blob([engine.saveText()], { type: "application/octet-stream" });
    var a = el("a", { href: URL.createObjectURL(blob), download: G.id + ".sav" });
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }
  function loadFile() {
    var input = el("input", { type: "file", accept: ".sav,.txt,application/octet-stream,text/plain" });
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file) return;
      file.text().then(function (text) {
        rememberForUndoNew();
        viaUi(function () { engine.loadText(text); });
        state.usedSolve = false;
        state.lastStatus = engine.status();
        scheduleSave();
        focusBoard();
      });
    });
    input.click();
  }

  /* Touch: a "mark" toggle makes taps act as right-clicks. */
  function toggleMark() {
    state.mark = !state.mark;
    document.querySelectorAll("[data-cmd='mark']").forEach(function (b) {
      b.setAttribute("aria-pressed", state.mark ? "true" : "false");
    });
  }

  /* ---------------------------------------------------------------- */
  /* Display settings: theme, accessibility and this game's colours.  */

  var lastRaw = null, lastRoles = [];
  function paletteOptions(withCustom) {
    var d = App.display();
    var opts = { contrast: d.contrast, cvd: !!d.cvd, custom: {} };
    if (withCustom) {
      var mine = App.gameColours(G.id);
      var accent = App.accentHex();
      (G.colourRoles || []).forEach(function (role) {
        var v = mine[role.key];
        if (!v) return;
        role.indices.forEach(function (i) { opts.custom[i] = v === "accent" ? accent : v; });
      });
    }
    return opts;
  }
  function defaultColour(index) {
    if (!lastRaw) return "#888888";
    return window.STPPCPalette.map(lastRaw, lastRoles, G.id, paletteOptions(false))[index];
  }
  function openDisplay() {
    App.openDisplay({ game: { id: G.id, name: G.name, colourRoles: G.colourRoles,
                              defaultColour: defaultColour },
                      onClose: focusBoard });
  }
  App.onDisplayChange(function (patch) {
    if (!engine || !state.ready) return;
    if ("contrast" in patch || "cvd" in patch || "colours" in patch || "accent" in patch)
      engine.repaint();
    else if ("board" in patch || "text" in patch)
      requestRescale();
  });

  /* ---------------------------------------------------------------- */
  /* Help sheet.                                                      */

  if (App.isMac) document.querySelectorAll("kbd[data-key]").forEach(function (k) {
    k.textContent = App.keyLabel(k.textContent);
  });

  function openHelp() {
    var d = $("#help-dialog");
    d.showModal();
    d.querySelector(".sheet-body").scrollTop = 0;
  }
  $("#help-dialog").addEventListener("click", function (ev) {
    if (ev.target === ev.currentTarget || ev.target.closest("[data-close]"))
      ev.currentTarget.close();
  });
  $("#help-dialog").addEventListener("close", focusBoard);

  /* ---------------------------------------------------------------- */
  /* Keypad for number games on touch screens.                        */

  function buildKeypad() {
    var pad = $("#keypad");
    if (!pad || !G.flags.numpad) return;
    var keys = engine.requestKeys();
    pad.innerHTML = "";
    keys.forEach(function (k) {
      var key = k.button === 8 || k.button === 127 ? "Backspace"
        : (k.button >= 32 && k.button < 127 ? String.fromCharCode(k.button) : null);
      if (!key) return;
      var b = el("button", { class: "btn", type: "button",
        "aria-label": key === "Backspace" ? "Clear" : k.label });
      b.innerHTML = key === "Backspace" ? icon("erase") : App.escapeHtml(k.label);
      b.addEventListener("pointerdown", function (ev) { ev.preventDefault(); });
      b.addEventListener("click", function () {
        engine.key(0, key, "", 0, 0, 0);
        focusBoard();
      });
      pad.appendChild(b);
    });
    var n = pad.childElementCount;
    pad.style.setProperty("--cols", n <= 6 ? n : Math.ceil(n / Math.ceil(n / 8)));
    pad.hidden = n === 0;
  }

  /* ---------------------------------------------------------------- */
  /* Keyboard and clipboard.                                          */

  document.addEventListener("keydown", function (ev) {
    if (!engine || !state.ready || dialog.isOpen() || $("#help-dialog").open) return;
    var t = ev.target;
    if (t.closest && t.closest("input, select, textarea, [contenteditable], .menu")) return;
    if ((t.tagName === "BUTTON" || t.tagName === "A") && (ev.key === "Enter" || ev.key === " ")) return;
    var mod = ev.ctrlKey || ev.metaKey;
    if (mod && !ev.altKey) {
      var k = ev.key.toLowerCase();
      if (k === "z" && !ev.shiftKey) { ev.preventDefault(); run("undo"); return; }
      if (k === "y" || (k === "z" && ev.shiftKey)) { ev.preventDefault(); run("redo"); return; }
      if (ev.metaKey) return;
    }
    if (ev.key === "F1") { ev.preventDefault(); openHelp(); return; }
    if (saveTimer) saveNow();          /* so "Bring back" has the latest state */
    if (engine.key(ev.keyCode, ev.key, ev.char || "", ev.location,
                   ev.shiftKey ? 1 : 0, ev.ctrlKey ? 1 : 0))
      ev.preventDefault();
  });

  document.addEventListener("copy", function (ev) {
    if (!engine || !window.getSelection().isCollapsed) return;
    var t = ev.target;
    if (t.closest && t.closest("input, textarea, dialog")) return;
    var text = engine.textFormat();
    if (!text) return;
    ev.clipboardData.setData("text/plain", text);
    ev.preventDefault();
    App.toast("Puzzle copied as text");
  });

  /* ---------------------------------------------------------------- */
  /* Sizing.                                                          */

  var rescaleQueued = false;
  function requestRescale() {
    if (rescaleQueued || !engine) return;
    rescaleQueued = true;
    requestAnimationFrame(function () {
      rescaleQueued = false;
      engine.rescale();
    });
  }
  if (window.ResizeObserver) new ResizeObserver(requestRescale).observe(fit);
  else window.addEventListener("resize", requestRescale);

  function focusBoard() {
    if (canvas && !dialog.isOpen()) canvas.focus({ preventScroll: true });
  }

  /* ---------------------------------------------------------------- */
  /* Solved / lost.                                                    */

  function checkStatus() {
    var s = engine.status();
    if (!state.ready) { state.lastStatus = s; return; }
    if (s === state.lastStatus) return;
    var was = state.lastStatus;
    state.lastStatus = s;
    if (s > 0 && was === 0) {
      /* A puzzle counts once, however often it comes back solved (undo
       * and redo, Restart, undoing a New game); one Solve filled in
       * never counts. */
      var st = App.addSolve(G.id, state.desc, !state.usedSolve);
      if (state.usedSolve) return;
      App.toast(!st.counted ? "Solved again" :
        st.solved === 1 ? "Solved. Your first " + G.name + "!" :
        "Solved · " + st.solved + " " + G.name + " puzzles so far", {
        duration: 6000,
        action: { label: "New puzzle", run: function () { run("new"); } }
      });
    } else if (s < 0 && was === 0) {
      App.toast("Not this time", {
        error: true, duration: 6000,
        action: { label: state.canUndo ? "Undo" : "New puzzle", run: function () {
          run(state.canUndo ? "undo" : "new");
        } }
      });
    }
  }

  /* ---------------------------------------------------------------- */
  /* The object the engine glue calls.                                 */

  window.STPPC = {
    game: G,
    presets: presets,
    dialog: dialog,
    monoFontFamily: '"Noto Sans Mono", ui-monospace, monospace',

    initialArgument: function () {
      if (location.hash.length > 1) {
        state.fromLink = true;
        try { return decodeURIComponent(location.hash); } catch (e) { return location.hash; }
      }
      var saved = App.store.get(SAVE_KEY, null);
      if (saved) {
        var rec = parseSave(saved);
        state.restoreFrom = saved;
        state.quietErrors = true;
        if (rec.CPARAMS && rec.DESC) return "#" + rec.CPARAMS + ":" + rec.DESC;
      }
      return "";
    },
    locateFile: function (path) {
      return path.endsWith(".wasm") ? G.engine.wasm : path;
    },
    attachEngine: function (api, canvasEl) {
      engine = api;
      canvas = canvasEl;
    },
    engineReady: function () {
      if (state.restoreFrom) {
        try {
          state.quietErrors = true;
          engine.loadText(state.restoreFrom);
        } catch (e) {
          console.warn("could not restore saved game", e);
        }
        state.quietErrors = false;
        if (engine.status() !== 0) engine.command(CMD.newgame);
      }
      state.quietErrors = false;
      if (state.fromLink)
        history.replaceState(null, "", location.pathname + location.search);
      state.lastStatus = engine.status();
      state.ready = true;
      root.classList.add("is-ready");
      buildKeypad();
      updatePresetLabel();
      requestRescale();
      saveNow();
      focusBoard();
      /* Keep this game playable offline from now on. */
      App.swMessage({ type: "cache-game", game: G.id }).catch(function () {});
    },
    engineError: function (message) {
      if (state.quietErrors) { console.warn("engine:", message); return; }
      if (dialog.isOpen()) { dialog.error.textContent = message; return; }
      App.toast(message, { error: true, duration: 5000 });
    },
    engineCrashed: function (what) {
      var loader = $(".loader");
      if (loader) loader.remove();
      $("#stage").appendChild(el("p", { class: "stage-status", text:
        "This puzzle couldn't start (" + what + "). Try reloading the page." }));
    },
    setCanSolve: function (can) {
      document.querySelectorAll("[data-cmd='solve']").forEach(function (b) { b.hidden = !can; });
    },
    mapPalette: function (raw, roles) {
      lastRaw = raw.slice();
      lastRoles = roles;
      return window.STPPCPalette.map(raw, roles, G.id, paletteOptions(true));
    },
    onIds: function (desc, seed) {
      var firstIds = state.desc === null, oldDesc = state.desc;
      if (state.ready && !firstIds && desc !== oldDesc && !state.uiChange &&
          desc !== state.otherDesc && state.lastStatus === 0) {
        /* Maybe a new game from the keyboard: the last autosave is the
         * old one, worth offering back if it had moves. Not new games:
         * Undo at the start of a puzzle bringing back the one New
         * replaced, and Redo returning (desc is the one we just left);
         * Mines placing its mines on the first click (no moves yet). */
        var old = App.store.get(SAVE_KEY, null), c = old && chainOf(old);
        if (c && c.pos > 1 && c.desc === oldDesc.slice(oldDesc.indexOf(":") + 1)) {
          previousGame = old;
          setTimeout(offerBringBack, 0);
        }
      }
      if (desc !== oldDesc) state.otherDesc = oldDesc;
      state.desc = desc;
      state.seed = seed;
      state.usedSolve = false;
      if (!firstIds && state.ready) buildKeypad();
    },
    onMove: function (canUndo, canRedo) {
      state.canUndo = canUndo;
      state.canRedo = canRedo;
      document.querySelectorAll("[data-cmd='undo']").forEach(function (b) { b.disabled = !canUndo; });
      document.querySelectorAll("[data-cmd='redo']").forEach(function (b) { b.disabled = !canRedo; });
      if (engine) checkStatus();
      scheduleSave();
    },
    setStatus: function (text) {
      statusEl.textContent = text || "";
    },
    stageSize: function () {
      return { w: fit.clientWidth, h: fit.clientHeight };
    },
    /* The canvas covers the whole stage; fx/fy/fw/fh is the fitting box
     * inside it (CSS px, relative to the stage). */
    canvasArea: function () {
      var st = stage.getBoundingClientRect(), f = fit.getBoundingClientRect();
      var cs = getComputedStyle(fit);
      var pl = parseFloat(cs.paddingLeft) || 0, pt = parseFloat(cs.paddingTop) || 0;
      return { w: stage.clientWidth, h: stage.clientHeight,
               fx: f.left - st.left + pl, fy: f.top - st.top + pt,
               fw: fit.clientWidth - pl - (parseFloat(cs.paddingRight) || 0),
               fh: fit.clientHeight - pt - (parseFloat(cs.paddingBottom) || 0) };
    },
    /* The engine caps tiles at this size (CSS px; 0 = fill the stage).
     * On a big monitor a 5x5 grid shouldn't grow 250px tiles. */
    maxTileCss: function () {
      var board = App.display().board;
      if (board === "fill") return 0;
      return board === "large" ? Math.round(MAX_TILE_CSS * 1.55) : MAX_TILE_CSS;
    },
    onCanvasSize: function () {},
    requestRescale: requestRescale,
    focusBoard: focusBoard,
    savePrefs: function (text) { App.store.set("prefs:" + G.id, text); },
    loadPrefs: function () { return App.store.get("prefs:" + G.id, null); },
    touchButton: function () { return state.mark ? 2 : 0; },
    longPressEnabled: function () { return !!G.flags.rbutton; },
    onLongPress: function (x, y) {
      if (navigator.vibrate) navigator.vibrate(8);
      var ring = el("span", { class: "press-ring" });
      ring.style.left = x + "px";
      ring.style.top = y + "px";
      document.body.appendChild(ring);
      setTimeout(function () { ring.remove(); }, 500);
    }
  };

  /* ---------------------------------------------------------------- */
  /* Menus, install button, and start-up.                              */

  App.bindMenu($("#preset-btn"), $("#preset-menu"), { beforeOpen: buildPresetMenu });
  App.bindMenu($("#more-btn"), $("#more-menu"), { align: "end", beforeOpen: function () {
    var install = $("#more-menu [data-cmd='install']");
    if (install) install.hidden = !App.canInstall() || App.isStandalone;
    var link = $("#more-menu [data-cmd='link']");
    if (link) link.disabled = !state.desc;
  } });

  function syncInstall(can) {
    var b = $("#install-btn");
    if (b) b.hidden = !(can && !App.isStandalone);
  }
  App.onInstallChange(syncInstall);
  syncInstall(App.canInstall() && !App.isIOS);

  window.addEventListener("hashchange", function () {
    if (location.hash.length > 1) location.reload();
  });

  /* Start the engine once the board font is ready, so the first frame
   * is drawn with it (canvas text can't reflow later). */
  var fontsReady = document.fonts && document.fonts.load
    ? Promise.race([
        Promise.all([document.fonts.load('500 16px "Noto Sans"'),
                     document.fonts.load('700 16px "Noto Sans"')]),
        new Promise(function (r) { setTimeout(r, 1500); })
      ])
    : Promise.resolve();
  fontsReady.then(function () {
    var s = document.createElement("script");
    s.src = G.engine.js;
    s.async = true;
    s.onerror = function () { window.STPPC.engineCrashed("download failed"); };
    document.body.appendChild(s);
  });
})();
