/*
 * library.js: the collection page. Filters, search, the Continue row,
 * per-game badges, accent colour, install and offline-all.
 */
(function () {
  "use strict";

  var App = window.STPPCApp;
  var $ = function (s) { return document.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(document.querySelectorAll(s)); };
  var items = $$("#grid > li");
  var root = document.documentElement;

  /* ---------------------------------------------------------------- */
  /* Badges and the Continue row, from what each game page saved.     */

  var inProgress = [];
  items.forEach(function (li) {
    var id = li.dataset.game;
    var badges = li.querySelector(".card-badges");
    var prog = App.progress(id);
    var stats = App.stats(id);
    badges.innerHTML = "";
    if (prog && prog.status === 0 && prog.moved) {
      inProgress.push({ id: id, li: li, prog: prog });
      badges.appendChild(App.el("span", { class: "badge" }, '<span class="dot"></span>In progress'));
    }
    if (stats.solved > 0) {
      badges.appendChild(App.el("span", { class: "badge solved",
        "aria-label": "Solved " + stats.solved + " times" },
        App.icon("check") + (stats.solved > 1 ? stats.solved : "")));
    }
  });

  if (inProgress.length) {
    inProgress.sort(function (a, b) { return b.prog.updated - a.prog.updated; });
    var row = $("#continue-row");
    inProgress.slice(0, 8).forEach(function (p, i) {
      var name = p.li.querySelector("h3").textContent;
      var img = p.li.querySelector("img");
      var a = App.el("a", { class: "continue-card rise", href: p.id + "/", style: "--i:" + i });
      a.appendChild(App.el("img", { src: img.getAttribute("src"), alt: "" }));
      var txt = App.el("div");
      txt.appendChild(App.el("strong", { text: name }));
      txt.appendChild(App.el("span", { text: (p.prog.preset ? p.prog.preset + " · " : "") +
        App.relTime(p.prog.updated) }));
      a.appendChild(txt);
      row.appendChild(a);
    });
    $("#continue").hidden = false;
  }

  /* ---------------------------------------------------------------- */
  /* Filters and search.                                               */

  var filter = "all";
  var query = "";
  var pill = $(".filter-pill");
  var buttons = $$(".filter");

  function movePill(animate) {
    var on = buttons.filter(function (b) { return b.getAttribute("aria-pressed") === "true"; })[0];
    if (!on || !pill) return;
    if (!animate) pill.style.transition = "none";
    pill.style.width = on.offsetWidth + "px";
    pill.style.transform = "translateX(" + on.offsetLeft + "px)";
    if (!animate) { pill.offsetWidth; pill.style.transition = ""; }
  }

  function apply() {
    var shown = 0;
    var words = query.split(/\s+/).filter(Boolean);
    items.forEach(function (li) {
      var okCat = filter === "all" || li.dataset.category === filter;
      var hay = li.dataset.search;
      var okQ = words.every(function (w) { return hay.indexOf(w) >= 0; });
      li.hidden = !(okCat && okQ);
      if (!li.hidden) shown++;
    });
    $("#empty-search").hidden = shown > 0;
  }

  buttons.forEach(function (b) {
    b.addEventListener("click", function () {
      buttons.forEach(function (x) { x.setAttribute("aria-pressed", x === b ? "true" : "false"); });
      filter = b.dataset.filter;
      movePill(true);
      apply();
    });
  });
  movePill(false);
  window.addEventListener("resize", function () { movePill(false); });
  if (document.fonts) document.fonts.ready.then(function () { movePill(false); });

  var search = $("#search");
  search.addEventListener("input", function () {
    query = search.value.trim().toLowerCase();
    apply();
  });
  search.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") { search.value = ""; query = ""; apply(); search.blur(); }
    if (ev.key === "Enter") {
      var first = items.filter(function (li) { return !li.hidden; })[0];
      if (first) first.querySelector("a").click();
    }
  });
  document.addEventListener("keydown", function (ev) {
    if (ev.key === "/" && document.activeElement !== search && !ev.ctrlKey && !ev.metaKey) {
      ev.preventDefault();
      search.focus();
    }
  });

  /* ---------------------------------------------------------------- */
  /* Top bar tone once the page scrolls.                               */

  var bar = $("#topbar");
  var onScroll = function () {
    if (window.scrollY > 8) bar.dataset.scrolled = ""; else delete bar.dataset.scrolled;
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---------------------------------------------------------------- */
  /* Accent colour.                                                    */

  App.bindMenu($("#appearance-btn"), $("#appearance-menu"), { align: "end" });
  function syncSwatches() {
    var current = root.dataset.accent;
    $$(".accent-swatch").forEach(function (s) {
      s.setAttribute("aria-checked", s.dataset.accent === current ? "true" : "false");
    });
  }
  $$(".accent-swatch").forEach(function (s) {
    s.addEventListener("click", function (ev) {
      ev.stopPropagation();
      root.dataset.accent = s.dataset.accent;
      App.store.set("accent", s.dataset.accent);
      syncSwatches();
      movePill(false);
    });
  });
  syncSwatches();

  /* ---------------------------------------------------------------- */
  /* Install and offline.                                              */

  var installBtn = $("#install-btn");
  function syncInstall(can) { installBtn.hidden = !(can && !App.isStandalone && !App.isIOS); }
  App.onInstallChange(syncInstall);
  syncInstall(App.canInstall());
  installBtn.addEventListener("click", function () { App.install("STPPC Dark"); });

  var offlineBtn = $("#offline-btn");
  function offlineDone() {
    offlineBtn.innerHTML = App.icon("offline") + "<span>Every puzzle works offline</span>";
    offlineBtn.disabled = true;
  }
  App.swMessage({ type: "status" }).then(function (st) {
    if (st && st.all) offlineDone();
  }, function () {});
  offlineBtn.addEventListener("click", function () {
    offlineBtn.disabled = true;
    offlineBtn.querySelector("span").textContent = "Saving puzzles for offline play…";
    App.swMessage({ type: "cache-all" }).then(function () {
      offlineDone();
      App.toast("All 40 puzzles now work offline");
    }, function (err) {
      offlineBtn.disabled = false;
      offlineBtn.querySelector("span").textContent = "Make every puzzle available offline";
      App.toast(err.message || "Couldn't save the puzzles for offline play", { error: true });
    });
  });

  /* Remember which card was opened, so a view transition can morph its
   * thumbnail into the game's board (and back). */
  document.addEventListener("click", function (ev) {
    var a = ev.target.closest(".card, .continue-card");
    if (!a) return;
    $$(".card-thumb, .card h3").forEach(function (n) { n.style.viewTransitionName = ""; });
    var card = a.classList.contains("card") ? a : null;
    if (card) {
      card.querySelector(".card-thumb").style.viewTransitionName = "board";
      card.querySelector("h3").style.viewTransitionName = "title";
    }
  });
  window.addEventListener("pagereveal", function () {
    var ref = document.referrer.match(/\/([a-z]+)\/(?:index\.html)?(?:[?#].*)?$/);
    if (!ref) return;
    var li = $('#grid > li[data-game="' + ref[1] + '"]');
    if (!li) return;
    li.querySelector(".card-thumb").style.viewTransitionName = "board";
    li.querySelector("h3").style.viewTransitionName = "title";
    setTimeout(function () {
      li.querySelector(".card-thumb").style.viewTransitionName = "";
      li.querySelector("h3").style.viewTransitionName = "";
    }, 600);
  });
})();
