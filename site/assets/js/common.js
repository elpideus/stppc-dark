/*
 * common.js: helpers shared by the library and the game pages.
 * Exposes window.STPPCApp.
 */
(function () {
  "use strict";

  var root = document.documentElement;
  var BASE = root.dataset.base || "./";       /* site root, relative to page */

  /* ---------------------------------------------------------------- */
  /* Storage (every call guarded: private modes can throw).           */

  var store = {
    get: function (key, fallback) {
      try {
        var v = localStorage.getItem("stppc:" + key);
        return v === null ? fallback : v;
      } catch (e) { return fallback; }
    },
    set: function (key, value) {
      try { localStorage.setItem("stppc:" + key, value); return true; }
      catch (e) { return false; }
    },
    remove: function (key) {
      try { localStorage.removeItem("stppc:" + key); } catch (e) {}
    },
    json: function (key, fallback) {
      try { return JSON.parse(store.get(key, null)) || fallback; }
      catch (e) { return fallback; }
    },
    setJson: function (key, value) { return store.set(key, JSON.stringify(value)); }
  };

  /* ---------------------------------------------------------------- */
  /* Icons from the inline sprite.                                     */

  function icon(name, extraClass) {
    return '<svg class="icon' + (extraClass ? " " + extraClass : "") +
      '" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  }

  function el(tag, attrs, html) {
    var node = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === "class") node.className = attrs[k];
      else if (k === "text") node.textContent = attrs[k];
      else if (attrs[k] !== undefined && attrs[k] !== null && attrs[k] !== false)
        node.setAttribute(k, attrs[k] === true ? "" : attrs[k]);
    });
    if (html !== undefined) node.innerHTML = html;
    return node;
  }

  /* ---------------------------------------------------------------- */
  /* Toasts.                                                           */

  var toastHost = null;
  function toast(message, opts) {
    opts = opts || {};
    if (!toastHost) {
      toastHost = el("div", { class: "toasts", role: "status", "aria-live": "polite" });
      document.body.appendChild(toastHost);
    }
    var t = el("div", { class: "toast" + (opts.error ? " is-error" : "") });
    if (opts.mark !== false)
      t.appendChild(el("span", { class: "toast-mark" }, icon(opts.error ? "alert" : "check")));
    t.appendChild(el("span", { text: message }));
    if (opts.action) {
      var b = el("button", { class: "btn btn-accent", type: "button", text: opts.action.label });
      b.addEventListener("click", function () { dismiss(); opts.action.run(); });
      t.appendChild(b);
    }
    toastHost.appendChild(t);
    var timer = setTimeout(dismiss, opts.duration || 3600);
    function dismiss() {
      clearTimeout(timer);
      if (t.dataset.leaving !== undefined) return;
      t.dataset.leaving = "";
      setTimeout(function () { t.remove(); }, 180);
    }
    if (toastHost.children.length > 2) {
      var first = toastHost.firstElementChild;
      first.dataset.leaving = "";
      setTimeout(function () { first.remove(); }, 180);
    }
    return { dismiss: dismiss, node: t };
  }

  /* ---------------------------------------------------------------- */
  /* Tooltips: delay the first one, then show neighbours instantly.    */

  var tip = null, tipTimer = 0, tipWarmUntil = 0, tipFor = null;
  var isMac = /Mac|iPhone|iPad/.test(navigator.platform || "") ||
    /Mac OS X/.test(navigator.userAgent);
  /* "Ctrl+Shift+Z" -> "⇧⌘Z" on a Mac. */
  function keyLabel(k) {
    if (!isMac) return k;
    return k.replace(/Ctrl\+Shift\+/g, "\u21e7\u2318").replace(/Ctrl\+/g, "\u2318");
  }
  function showTip(target) {
    var text = target.getAttribute("data-tip");
    if (!text) return;
    if (!tip) { tip = el("div", { class: "tip", role: "tooltip" }); document.body.appendChild(tip); }
    var kbd = target.getAttribute("data-kbd");
    var alt = target.getAttribute("data-kbd-alt");
    tip.innerHTML = "";
    tip.appendChild(document.createTextNode(text));
    if (kbd) tip.appendChild(el("kbd", { text: keyLabel(kbd) }));
    if (alt) tip.appendChild(el("span", { class: "tip-alt", text: "or " + keyLabel(alt) }));
    var warm = Date.now() < tipWarmUntil;
    if (warm) tip.dataset.instant = ""; else delete tip.dataset.instant;
    var r = target.getBoundingClientRect();
    tip.style.left = "0px"; tip.style.top = "0px";
    var tr = tip.getBoundingClientRect();
    var x = Math.min(window.innerWidth - tr.width - 8, Math.max(8, r.left + r.width / 2 - tr.width / 2));
    var y = r.bottom + 8;
    if (y + tr.height > window.innerHeight - 8) y = r.top - tr.height - 8;
    tip.style.left = x + "px"; tip.style.top = y + "px";
    tip.dataset.open = "";
    tipFor = target;
  }
  function hideTip() {
    clearTimeout(tipTimer);
    if (tip && tip.dataset.open !== undefined) {
      delete tip.dataset.open;
      tipWarmUntil = Date.now() + 500;
    }
    tipFor = null;
  }
  if (window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
    document.addEventListener("pointerover", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-tip]");
      if (!t || t === tipFor) return;
      clearTimeout(tipTimer);
      if (Date.now() < tipWarmUntil || (tip && tip.dataset.open !== undefined)) showTip(t);
      else tipTimer = setTimeout(function () { showTip(t); }, 450);
    });
    document.addEventListener("pointerout", function (ev) {
      var t = ev.target.closest && ev.target.closest("[data-tip]");
      if (t && !t.contains(ev.relatedTarget)) hideTip();
    });
    document.addEventListener("pointerdown", hideTip, true);
    window.addEventListener("scroll", hideTip, true);
  }

  /* ---------------------------------------------------------------- */
  /* Menus: popover elements anchored to the button that opens them.  */

  var popoverOK = typeof HTMLElement.prototype.showPopover === "function";
  function bindMenu(button, menu, opts) {
    opts = opts || {};
    menu.setAttribute("popover", "");
    menu.setAttribute("role", "menu");
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    function place() {
      var r = button.getBoundingClientRect();
      var mw = menu.offsetWidth, mh = menu.offsetHeight;
      var alignRight = opts.align === "end" || r.left + mw > window.innerWidth - 8;
      var x = alignRight ? r.right - mw : r.left;
      x = Math.max(8, Math.min(x, window.innerWidth - mw - 8));
      var below = r.bottom + 6;
      var up = below + mh > window.innerHeight - 8 && r.top - mh - 6 > 8;
      var y = up ? r.top - mh - 6 : below;
      menu.style.left = x + "px";
      menu.style.top = Math.max(8, y) + "px";
      menu.style.setProperty("--origin", (up ? "bottom " : "top ") + (alignRight ? "right" : "left"));
    }
    function open() {
      if (opts.beforeOpen) opts.beforeOpen();
      if (popoverOK) menu.showPopover(); else menu.style.display = "block";
      place();
      button.setAttribute("aria-expanded", "true");
      var first = menu.querySelector("[aria-checked='true']") ||
        menu.querySelector(".menu-item:not(:disabled)");
      if (first) first.focus({ preventScroll: false });
    }
    function close() {
      if (popoverOK) { try { menu.hidePopover(); } catch (e) {} }
      else menu.style.display = "";
    }
    button.addEventListener("click", function () {
      if (menu.matches(":popover-open")) close(); else open();
    });
    menu.addEventListener("toggle", function (ev) {
      if (ev.newState === "closed") {
        button.setAttribute("aria-expanded", "false");
        if (opts.onClose) opts.onClose();
      }
    });
    menu.addEventListener("keydown", function (ev) {
      var items = Array.prototype.slice.call(menu.querySelectorAll(".menu-item:not(:disabled)"));
      var i = items.indexOf(document.activeElement);
      if (ev.key === "ArrowDown" || ev.key === "ArrowUp") {
        ev.preventDefault();
        var n = items.length;
        var next = ev.key === "ArrowDown" ? (i + 1) % n : (i - 1 + n) % n;
        if (items[next]) items[next].focus();
      } else if (ev.key === "Home" || ev.key === "End") {
        ev.preventDefault();
        (ev.key === "Home" ? items[0] : items[items.length - 1]).focus();
      } else if (ev.key === "Tab") {
        close();
      }
    });
    menu.addEventListener("click", function (ev) {
      if (ev.target.closest(".menu-item")) close();
    });
    window.addEventListener("resize", function () { if (menu.matches(":popover-open")) place(); });
    return { open: open, close: close };
  }

  /* ---------------------------------------------------------------- */
  /* Install (PWA).                                                    */

  var deferredPrompt = null;
  var installListeners = [];
  var isStandalone = window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  window.addEventListener("beforeinstallprompt", function (ev) {
    ev.preventDefault();
    deferredPrompt = ev;
    installListeners.forEach(function (f) { f(true); });
  });
  window.addEventListener("appinstalled", function () {
    deferredPrompt = null;
    installListeners.forEach(function (f) { f(false); });
    toast("Installed. You'll find it with your other apps.");
  });
  function canInstall() { return !!deferredPrompt || (isIOS && !isStandalone); }
  function install(name) {
    if (deferredPrompt) {
      var p = deferredPrompt;
      deferredPrompt = null;
      p.prompt();
      return p.userChoice.then(function () {
        installListeners.forEach(function (f) { f(false); });
      });
    }
    if (isIOS) showIOSInstallHelp(name);
    return Promise.resolve();
  }
  function showIOSInstallHelp(name) {
    var d = el("dialog", { class: "sheet" });
    d.innerHTML = '<div class="sheet-body"><h2>Add ' + escapeHtml(name) + ' to your Home Screen</h2>' +
      '<p class="dim" style="color:var(--fg-dim)">In Safari, tap the Share button ' + icon("share") +
      ' and choose <strong>Add to Home Screen</strong>. It then opens full screen, works offline ' +
      'and keeps your game where you left it.</p>' +
      '<div class="sheet-actions"><button class="btn btn-accent" type="button">Done</button></div></div>';
    d.querySelector("p .icon").style.cssText = "display:inline;vertical-align:-4px;width:18px;height:18px";
    d.querySelector("button").addEventListener("click", function () { d.close(); });
    d.addEventListener("close", function () { setTimeout(function () { d.remove(); }, 250); });
    document.body.appendChild(d);
    d.showModal();
  }
  function onInstallChange(f) { installListeners.push(f); }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  /* ---------------------------------------------------------------- */
  /* Service worker: offline play.                                     */

  var swReady = null;
  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    swReady = navigator.serviceWorker.register(BASE + "sw.js", { scope: BASE })
      .then(function (reg) {
        return navigator.serviceWorker.ready.then(function () { return reg; });
      })
      .catch(function (err) { console.warn("service worker:", err); return null; });
  }
  function swMessage(msg) {
    if (!swReady) return Promise.reject(new Error("Offline mode needs a newer browser."));
    return swReady.then(function (reg) {
      if (!reg || !reg.active) throw new Error("Offline mode is not ready yet.");
      return new Promise(function (resolve, reject) {
        var ch = new MessageChannel();
        ch.port1.onmessage = function (ev) {
          if (ev.data && ev.data.error) reject(new Error(ev.data.error));
          else resolve(ev.data);
        };
        reg.active.postMessage(msg, [ch.port2]);
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* Per-game progress records, shared with the library.               */

  function progress(game) { return store.json("progress:" + game, null); }
  function setProgress(game, rec) { store.setJson("progress:" + game, rec); }
  function stats(game) { return store.json("stats:" + game, { solved: 0 }); }
  /* A solved puzzle counts once: undo and redo, Restart and undoing a
   * New game can all bring one back. `id` is its game ID; `count` false
   * (Solve filled it in) only remembers it, so it can't count later
   * either. The stats keep short hashes of the latest finished IDs.
   * Returns the stats, with `counted` true if this solve was added. */
  var RECENT_SOLVES = 16;
  function idHash(id) {
    var h = 0x811c9dc5;                    /* FNV-1a, 32 bits */
    for (var i = 0; i < id.length; i++) {
      h ^= id.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ("0000000" + h.toString(16)).slice(-8);
  }
  function addSolve(game, id, count) {
    var s = stats(game);
    var recent = Array.isArray(s.recent) ? s.recent : [];
    var key = id ? idHash(id) : null;
    var counted = count !== false && !(key && recent.indexOf(key) >= 0);
    if (counted) {
      s.solved = (s.solved || 0) + 1;
      s.lastSolved = Date.now();
    }
    if (key) {
      recent = recent.filter(function (k) { return k !== key; });
      recent.unshift(key);
      s.recent = recent.slice(0, RECENT_SOLVES);
    }
    store.setJson("stats:" + game, s);
    s.counted = counted;
    return s;
  }

  function relTime(ts) {
    var d = (Date.now() - ts) / 1000;
    if (d < 60) return "just now";
    if (d < 3600) return Math.round(d / 60) + " min ago";
    if (d < 86400) return Math.round(d / 3600) + " h ago";
    var days = Math.round(d / 86400);
    return days === 1 ? "yesterday" : days + " days ago";
  }

  /* ---------------------------------------------------------------- */
  /* Display and accessibility settings, shared by every page.        */

  var ACCENTS = [
    { id: "pink", name: "Pink", hex: "#e6a5d9" }, { id: "mint", name: "Mint", hex: "#8fd9a8" },
    { id: "blue", name: "Blue", hex: "#8ab8f2" }, { id: "purple", name: "Purple", hex: "#c3a3f0" },
    { id: "yellow", name: "Yellow", hex: "#f2cf87" }, { id: "red", name: "Red", hex: "#f2898b" },
    { id: "cyan", name: "Cyan", hex: "#87d3d6" }
  ];
  var DISPLAY_DEFAULTS = { contrast: "normal", text: "1", board: "fill", cvd: false };
  var DISPLAY_VERSION = 2;
  var displayListeners = [];

  function display() {
    var d = store.json("display", {});
    /* Version 1 stored every default, including the old "standard" board
     * size; drop that so the new default (fill the screen) applies. */
    if (d.v !== DISPLAY_VERSION) { delete d.board; delete d.motion; }
    var out = {};
    Object.keys(DISPLAY_DEFAULTS).forEach(function (k) {
      out[k] = d[k] !== undefined ? d[k] : DISPLAY_DEFAULTS[k];
    });
    return out;
  }
  function applyDisplay() {
    var d = display();
    root.dataset.contrast = d.contrast;
    root.style.setProperty("--ts", d.text);
    var game = root.dataset.game;
    root.dataset.accent = (game && store.get("accent:" + game, "")) ||
      store.get("accent", "") || "pink";
  }
  function setDisplay(patch) {
    var d = display();
    Object.keys(patch).forEach(function (k) { d[k] = patch[k]; });
    d.v = DISPLAY_VERSION;
    store.setJson("display", d);
    applyDisplay();
    displayListeners.forEach(function (f) { f(patch); });
  }
  function onDisplayChange(f) { displayListeners.push(f); }
  function setAccent(id, game) {
    if (game) { if (id) store.set("accent:" + game, id); else store.remove("accent:" + game); }
    else store.set("accent", id);
    applyDisplay();
    displayListeners.forEach(function (f) { f({ accent: id }); });
  }
  function accentHex() {
    return getComputedStyle(root).getPropertyValue("--accent").trim() || "#e6a5d9";
  }
  /* A game's own colours: {roleKey: "accent" | "#rrggbb"}. */
  function gameColours(game) { return store.json("colours:" + game, {}); }
  function setGameColour(game, key, value) {
    var c = gameColours(game);
    if (value) c[key] = value; else delete c[key];
    if (Object.keys(c).length) store.setJson("colours:" + game, c);
    else store.remove("colours:" + game);
    displayListeners.forEach(function (f) { f({ colours: key }); });
  }

  /* The Display sheet. opts.game: {id, name, colourRoles, defaultColour(index)} */
  function openDisplay(opts) {
    opts = opts || {};
    var game = opts.game || null;
    var d = el("dialog", { class: "sheet display-sheet", "aria-labelledby": "display-title" });
    var body = el("div", { class: "sheet-body" });
    d.appendChild(body);
    body.appendChild(el("h2", { id: "display-title", text: "Display" }));

    function section(title, note) {
      var sec = el("section", { class: "display-section" });
      sec.appendChild(el("h3", { text: title }));
      if (note) sec.appendChild(el("p", { class: "display-note", text: note }));
      body.appendChild(sec);
      return sec;
    }
    function swatchRow(label, items, current, onPick, extra) {
      var row = el("div", { class: "swatch-row" });
      if (label) row.appendChild(el("span", { class: "swatch-label", text: label }));
      var group = el("div", { class: "accents", role: "radiogroup", "aria-label": label || "Colour" });
      items.forEach(function (it) {
        var b = el("button", { class: "accent-swatch" + (it.cls ? " " + it.cls : ""), type: "button",
          role: "radio", "aria-label": it.name, "data-tip": it.name,
          "aria-checked": it.value === current ? "true" : "false" });
        b.style.setProperty("--swatch", it.hex);
        if (it.icon) b.innerHTML = icon(it.icon);
        b.addEventListener("click", function () {
          group.querySelectorAll(".accent-swatch").forEach(function (x) {
            x.setAttribute("aria-checked", x === b ? "true" : "false");
          });
          onPick(it.value);
        });
        group.appendChild(b);
      });
      if (extra) group.appendChild(extra);
      row.appendChild(group);
      return row;
    }
    function segmented(label, choices, current, onPick) {
      var row = el("div", { class: "field-row" });
      row.appendChild(el("span", { class: "swatch-label", text: label }));
      var seg = el("div", { class: "segmented", role: "radiogroup", "aria-label": label });
      choices.forEach(function (c) {
        var b = el("button", { type: "button", role: "radio", text: c.name,
          "aria-checked": c.value === current ? "true" : "false" });
        b.addEventListener("click", function () {
          seg.querySelectorAll("button").forEach(function (x) {
            x.setAttribute("aria-checked", x === b ? "true" : "false");
          });
          onPick(c.value);
        });
        seg.appendChild(b);
      });
      row.appendChild(seg);
      return row;
    }
    function toggle(label, note, checked, onChange) {
      var lab = el("label", { class: "switch-row" });
      var txt = el("span", { class: "switch-text" });
      txt.appendChild(el("span", { text: label }));
      if (note) txt.appendChild(el("small", { text: note }));
      lab.appendChild(txt);
      var input = el("input", { class: "switch", type: "checkbox", role: "switch" });
      input.checked = checked;
      input.addEventListener("change", function () { onChange(input.checked); });
      lab.appendChild(input);
      return lab;
    }

    var dsp = display();
    var accentItems = ACCENTS.map(function (a) { return { name: a.name, value: a.id, hex: a.hex }; });

    var acc = section("Accent colour");
    acc.appendChild(swatchRow(game ? "All puzzles" : null, accentItems, store.get("accent", "") || "pink",
      function (v) { setAccent(v, null); }));
    if (game) {
      acc.appendChild(swatchRow("Only " + game.name,
        [{ name: "Same as all puzzles", value: "", hex: "transparent", cls: "is-same", icon: "link" }].concat(accentItems),
        store.get("accent:" + game.id, ""), function (v) { setAccent(v, game.id); }));
    }

    var a11y = section("Accessibility");
    a11y.appendChild(toggle("High contrast", "A black board, white lines and brighter colours, with outlined controls.",
      dsp.contrast === "high", function (on) { setDisplay({ contrast: on ? "high" : "normal" }); }));
    a11y.appendChild(segmented("Text size", [{ name: "Default", value: "1" }, { name: "Large", value: "1.15" },
      { name: "Larger", value: "1.3" }], dsp.text, function (v) { setDisplay({ text: v }); }));
    a11y.appendChild(segmented("Board size", [{ name: "Fill the screen", value: "fill" },
      { name: "Large", value: "large" }, { name: "Compact", value: "standard" }], dsp.board,
      function (v) { setDisplay({ board: v }); }));
    a11y.appendChild(toggle("Colour-blind friendly pieces",
      "Flood, Same Game, Guess and Map use colours that stay apart with colour blindness.",
      !!dsp.cvd, function (on) { setDisplay({ cvd: on }); }));

    if (game && game.colourRoles && game.colourRoles.length) {
      var gc = section(game.name + " colours", "Pick a colour for each part of the board. Accent follows your accent colour.");
      var mine = gameColours(game.id);
      var palette = [{ name: "Accent", value: "accent", hex: "var(--accent)", cls: "is-accent" }]
        .concat(ACCENTS.map(function (a) { return { name: a.name, value: a.hex, hex: a.hex }; }))
        .concat([{ name: "White", value: "#f2f2f2", hex: "#f2f2f2" }]);
      game.colourRoles.forEach(function (role) {
        var key = role.key;
        var current = mine[key] || "";
        var items = [{ name: "Default", value: "", hex: game.defaultColour(role.indices[0]), cls: "is-default" }]
          .concat(palette);
        var picker = el("label", { class: "accent-swatch is-custom", "data-tip": "Any colour" });
        var input = el("input", { type: "color", "aria-label": "Any colour for " + role.name,
          value: /^#/.test(current) ? current : game.defaultColour(role.indices[0]) });
        picker.innerHTML = icon("plus");
        picker.appendChild(input);
        var isCustom = /^#/.test(current) && !palette.some(function (p) { return p.value === current; });
        if (isCustom) { picker.style.setProperty("--swatch", current); picker.setAttribute("aria-checked", "true"); }
        var row = swatchRow(role.name, items, isCustom ? null : current, function (v) {
          picker.removeAttribute("aria-checked");
          setGameColour(game.id, key, v);
        }, picker);
        input.addEventListener("input", function () {
          row.querySelectorAll(".accent-swatch").forEach(function (x) { x.setAttribute("aria-checked", "false"); });
          picker.setAttribute("aria-checked", "true");
          picker.style.setProperty("--swatch", input.value);
          setGameColour(game.id, key, input.value);
        });
        gc.appendChild(row);
      });
      var reset = el("button", { class: "btn btn-tonal", type: "button", text: "Reset " + game.name + " colours" });
      reset.addEventListener("click", function () {
        game.colourRoles.forEach(function (r) { setGameColour(game.id, r.key, ""); });
        d.close();
        openDisplay(opts);
      });
      gc.appendChild(el("div", { class: "display-reset" })).appendChild(reset);
    }

    var actions = el("div", { class: "sheet-actions" });
    var done = el("button", { class: "btn btn-accent", type: "button", text: "Done" });
    done.addEventListener("click", function () { d.close(); });
    actions.appendChild(done);
    body.appendChild(actions);
    d.addEventListener("click", function (ev) { if (ev.target === d) d.close(); });
    d.addEventListener("close", function () {
      hideTip();
      setTimeout(function () { d.remove(); }, 250);
      if (opts.onClose) opts.onClose();
    });
    document.body.appendChild(d);
    d.showModal();
    done.focus({ preventScroll: true });
    body.scrollTop = 0;
  }

  window.STPPCApp = {
    base: BASE,
    store: store,
    icon: icon,
    el: el,
    escapeHtml: escapeHtml,
    toast: toast,
    bindMenu: bindMenu,
    hideTip: hideTip,
    canInstall: canInstall,
    install: install,
    onInstallChange: onInstallChange,
    isStandalone: isStandalone,
    isIOS: isIOS,
    swMessage: swMessage,
    progress: progress,
    setProgress: setProgress,
    stats: stats,
    addSolve: addSolve,
    relTime: relTime,
    accents: ACCENTS,
    display: display,
    setDisplay: setDisplay,
    onDisplayChange: onDisplayChange,
    setAccent: setAccent,
    accentHex: accentHex,
    gameColours: gameColours,
    openDisplay: openDisplay,
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    keyLabel: keyLabel,
    isMac: isMac
  };
})();
