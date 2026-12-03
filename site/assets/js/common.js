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
  function showTip(target) {
    var text = target.getAttribute("data-tip");
    if (!text) return;
    if (!tip) { tip = el("div", { class: "tip", role: "tooltip" }); document.body.appendChild(tip); }
    var kbd = target.getAttribute("data-kbd");
    tip.innerHTML = "";
    tip.appendChild(document.createTextNode(text));
    if (kbd) tip.appendChild(el("kbd", { text: kbd }));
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
  function addSolve(game) {
    var s = stats(game);
    s.solved = (s.solved || 0) + 1;
    s.lastSolved = Date.now();
    store.setJson("stats:" + game, s);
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
    reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches
  };
})();
