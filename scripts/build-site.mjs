#!/usr/bin/env node
/*
 * build-site.mjs: assemble the static site in dist/.
 *
 * Inputs
 *   .cache/upstream/CMakeLists.txt     display names, descriptions, objectives
 *   .cache/upstream/html/<game>.html   short instructions (first line: title)
 *   .cache/wasm/<game>.{js,wasm}       engines from scripts/build-wasm.sh
 *   docs/rust-port/inventory/*.json    flags (right button, numpad, solve)
 *   site/games.json                    our categories and dark-theme notes
 *   site/assets/, site/media/          shared assets, thumbnails and icons
 *
 * Output layout (all links relative, so it works under any base path):
 *   dist/index.html, manifest.webmanifest, sw.js, assets/, media/
 *   dist/<game>/index.html, manifest.webmanifest, <game>.js, <game>.wasm
 *
 * Usage: node scripts/build-site.mjs [--repo https://github.com/you/repo]
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const UP = path.join(ROOT, ".cache/upstream");
const WASM = path.join(ROOT, ".cache/wasm");
const INV = path.join(ROOT, "docs/rust-port/inventory");
const SITE = path.join(ROOT, "site");
const DIST = path.join(ROOT, "dist");

const args = process.argv.slice(2);
const argVal = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const REPO = argVal("--repo", process.env.STPPC_REPO || "https://github.com/elpideus/stppc-dark");
const BASE_PATH = argVal("--base-path", process.env.STPPC_BASE_PATH || "/stppc-dark/");
const MANUAL = "https://www.chiark.greenend.org.uk/~sgtatham/puzzles/doc/";
const ORIGINAL = "https://www.chiark.greenend.org.uk/~sgtatham/puzzles/";
const DEFAULT_ACCENT = "pink";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */

const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const hashOf = (buf) => createHash("sha256").update(buf).digest("hex").slice(0, 10);
const read = (p) => fs.readFileSync(p);
function write(rel, data) {
  const p = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
  return p;
}
function copyTree(src, dst) {
  for (const ent of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, ent.name), d = path.join(dst, ent.name);
    if (ent.isDirectory()) { fs.mkdirSync(d, { recursive: true }); copyTree(s, d); }
    else fs.copyFileSync(s, d);
  }
}

/* Every shipped file gets a content hash; links carry it as ?v=. */
const versions = new Map();              /* dist-relative path -> hash */
function versioned(rel) {
  if (!versions.has(rel)) versions.set(rel, hashOf(read(path.join(DIST, rel))));
  return `${rel}?v=${versions.get(rel)}`;
}

/* ------------------------------------------------------------------ */
/* Game metadata                                                        */

function upstreamPuzzles() {
  const cm = fs.readFileSync(path.join(UP, "CMakeLists.txt"), "utf8")
    .replace(/\\\n/g, "").replace(/#[^\n]*/g, "");
  const out = {};
  const block = /puzzle\((\w+)([^)]*)\)/g;
  const field = (body, k) => { const m = new RegExp(k + '\\s+"([^"]*)"').exec(body); return m ? m[1] : null; };
  let m;
  while ((m = block.exec(cm))) {
    const name = field(m[2], "DISPLAYNAME");
    if (!name) continue;
    out[m[1]] = { name, description: field(m[2], "DESCRIPTION"),
      objective: field(m[2], "OBJECTIVE").replace(/\s+/g, " ").trim() };
  }
  return out;
}

function instructions(id, fixes = []) {
  const file = path.join(UP, "html", id + ".html");
  if (!fs.existsSync(file)) return { docname: id, html: "" };
  let text = fs.readFileSync(file, "utf8");
  /* Corrections to upstream's text (site/games.json "helpFixes"). */
  for (const [from, to] of fixes) {
    const re = new RegExp(from.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
    if (!re.test(text)) throw new Error(`${id}: help fix not found: ${from}`);
    text = text.replace(re, to);
  }
  const lines = text.split("\n");
  let title = lines.shift();
  let docname = id;
  let m;
  while ((m = /^([^:=]+)(=([^:]+))?:/.exec(title))) {
    if (m[1] === "docname") docname = m[3];
    title = title.slice(m[0].length);
  }
  /* Upstream fragments use bare <p> separators; make them proper. */
  const body = lines.join("\n").trim();
  const paras = body.split(/<p>\s*/i).map((s) => s.trim()).filter(Boolean)
    .map((s) => `<p>${s.replace(/<\/p>\s*$/i, "")}</p>`);
  return { docname, html: paras.join("\n") };
}

const meta = JSON.parse(fs.readFileSync(path.join(SITE, "games.json"), "utf8"));
const up = upstreamPuzzles();
const ids = Object.keys(meta.games).sort();
const games = ids.map((id) => {
  const inv = JSON.parse(fs.readFileSync(path.join(INV, id + ".json"), "utf8"));
  const u = up[id];
  if (!u) throw new Error(`no upstream metadata for ${id}`);
  const ins = instructions(id, meta.games[id].helpFixes || []);
  return {
    id, ...u, ...meta.games[id],
    docname: ins.docname, helpHtml: ins.html,
    flags: { rbutton: inv.flags.REQUIRE_RBUTTON, numpad: inv.flags.REQUIRE_NUMPAD },
    canSolve: inv.can_solve,
    canText: inv.can_format_as_text_ever,
    colourRoles: (meta.games[id].colours || []).map((role) => {
      const indices = role.colours.map((name) => {
        const i = inv.colour_names.indexOf(name);
        if (i < 0) throw new Error(`${id}: no colour named ${name}`);
        return i;
      });
      return { key: indices.join(","), name: role.name, indices };
    }),
  };
});

/* ------------------------------------------------------------------ */
/* Icons                                                                */

const ICONS = {
  back: '<path d="M12.5 4.5 7 10l5.5 5.5"/>',
  chevron: '<path d="M6 8l4 4 4-4"/>',
  plus: '<path d="M10 4.5v11M4.5 10h11"/>',
  restart: '<path d="M4.6 10a5.4 5.4 0 1 0 1.7-3.9"/><path d="M4.2 3.4v3.2h3.2"/>',
  undo: '<path d="M7.5 4.8 4 8.3l3.5 3.5"/><path d="M4.3 8.3h7.2a4.1 4.1 0 0 1 0 8.2H9"/>',
  redo: '<path d="M12.5 4.8 16 8.3l-3.5 3.5"/><path d="M15.7 8.3H8.5a4.1 4.1 0 0 0 0 8.2H11"/>',
  solve: '<path d="M7.6 14.4h4.8M8.3 16.9h3.4"/><path d="M10 3a5 5 0 0 0-3 9c.6.5 1 1.2 1 2.1h4c0-.9.4-1.6 1-2.1a5 5 0 0 0-3-9z"/>',
  help: '<circle cx="10" cy="10" r="7.4"/><path d="M7.9 7.9a2.2 2.2 0 0 1 4.3.8c0 1.5-2.2 1.8-2.2 3.2"/><path d="M10 14.3v.01" stroke-width="2.2"/>',
  more: '<path d="M4.8 10h.01M10 10h.01M15.2 10h.01" stroke-width="2.6"/>',
  sliders: '<path d="M4 6.5h6.5M14.5 6.5H16M4 13.5h1.5M9.5 13.5H16"/><circle cx="12.5" cy="6.5" r="2"/><circle cx="7.5" cy="13.5" r="2"/>',
  link: '<path d="M8.6 11.4l2.8-2.8"/><path d="M9.2 6.1l1.1-1.1a3.2 3.2 0 0 1 4.6 4.6l-1.1 1.1M10.8 13.9l-1.1 1.1a3.2 3.2 0 0 1-4.6-4.6l1.1-1.1"/>',
  share: '<path d="M10 3.2v9.3M6.9 6.3 10 3.2l3.1 3.1M6.5 9.3H5.4v7.3h9.2V9.3h-1.1"/>',
  download: '<path d="M10 3.5v9M6.5 9 10 12.5 13.5 9M4.5 16.2h11"/>',
  upload: '<path d="M10 12.5v-9M6.5 7 10 3.5 13.5 7M4.5 16.2h11"/>',
  copy: '<rect x="7" y="7" width="8.5" height="8.5" rx="1.6"/><path d="M13 7V5.6A1.1 1.1 0 0 0 11.9 4.5H5.6A1.1 1.1 0 0 0 4.5 5.6v6.3A1.1 1.1 0 0 0 5.6 13H7"/>',
  text: '<path d="M4.5 5.5h11M4.5 10h11M4.5 14.5h7"/>',
  install: '<path d="M10 3v8.5M7 8.5l3 3 3-3"/><path d="M4.8 12.5v2.4A1.6 1.6 0 0 0 6.4 16.5h7.2a1.6 1.6 0 0 0 1.6-1.6v-2.4"/>',
  check: '<path d="M5 10.5l3.2 3.2L15 7"/>',
  close: '<path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/>',
  flag: '<path d="M5.5 17V3.5"/><path d="M5.5 4.2h8.2l-1.9 3.2 1.9 3.3H5.5"/>',
  search: '<circle cx="8.8" cy="8.8" r="5.6"/><path d="M13 13l3.8 3.8"/>',
  offline: '<path d="M6 15.5h8.3a3.3 3.3 0 0 0 .4-6.6A4.6 4.6 0 0 0 5.8 8a3.8 3.8 0 0 0 .2 7.5z"/><path d="M7.9 11.7l1.6 1.6 3-3"/>',
  palette: '<path d="M10 17.4a7.4 7.4 0 1 1 7.4-7.4c0 1.9-1.4 3-3.1 3h-1.6a1.6 1.6 0 0 0-1.2 2.7c.6.7.2 1.7-1.5 1.7z"/><path d="M6.6 9.2h.01M8.8 6.4h.01M12.3 6.6h.01" stroke-width="2.2"/>',
  alert: '<path d="M8.7 3.6 2.9 14a1.5 1.5 0 0 0 1.3 2.2h11.6a1.5 1.5 0 0 0 1.3-2.2L11.3 3.6a1.5 1.5 0 0 0-2.6 0z"/><path d="M10 7.2v4"/><path d="M10 14h.01" stroke-width="2.2"/>',
  erase: '<path d="M7.6 5h7.9A1.5 1.5 0 0 1 17 6.5v7a1.5 1.5 0 0 1-1.5 1.5H7.6L3 10z"/><path d="M9.6 8l4 4M13.6 8l-4 4"/>',
  external: '<path d="M11.5 4.5h4v4M15.5 4.5l-6 6"/><path d="M8.2 5H5.6A1.1 1.1 0 0 0 4.5 6.1v8.3a1.1 1.1 0 0 0 1.1 1.1h8.3a1.1 1.1 0 0 0 1.1-1.1v-2.6"/>',
  book: '<path d="M4.5 15.4V4.9A1.9 1.9 0 0 1 6.4 3h9.1v11.5H6.3a1.8 1.8 0 0 0-1.8 1.8v0A1.7 1.7 0 0 0 6.2 18h9.3"/>',
  hash: '<path d="M8.2 3.5 6.7 16.5M13.3 3.5l-1.5 13M4 7.6h12.4M3.6 12.4H16"/>',
  dice: '<rect x="4" y="4" width="12" height="12" rx="2.4"/><path d="M7.5 7.5h.01M12.5 12.5h.01M10 10h.01M12.5 7.5h.01M7.5 12.5h.01" stroke-width="2.2"/>',
};
const sprite = `<svg xmlns="http://www.w3.org/2000/svg" style="display:none">${
  Object.entries(ICONS).map(([k, v]) => `<symbol id="i-${k}" viewBox="0 0 20 20">${v}</symbol>`).join("")}</svg>`;
const ic = (name, cls = "") => `<svg class="icon${cls ? " " + cls : ""}" aria-hidden="true"><use href="#i-${name}"/></svg>`;

/* The STPPC mark: a Light Up bulb lighting its row and column. */
function markSvg(accent = "#e6a5d9", size = 64, padding = 0) {
  const s = 64, cell = 13.2, gap = 3.2, inset = (s - (3 * cell + 2 * gap)) / 2;
  const cells = [];
  for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const x = inset + c * (cell + gap), y = inset + r * (cell + gap);
    const lit = r === 1 || c === 1;
    const fill = r === 1 && c === 1 ? accent : lit ? "#3a3236" : "#262626";
    cells.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${cell}" height="${cell}" rx="3.2" fill="${fill}"/>`);
  }
  const scale = (size - 2 * padding) / s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size} ${size}" width="${size}" height="${size}">` +
    `<rect width="${size}" height="${size}" rx="${padding ? 0 : size * 0.22}" fill="#171717"/>` +
    `<g transform="translate(${padding} ${padding}) scale(${scale})">${cells.join("")}</g></svg>`;
}

/* ------------------------------------------------------------------ */
/* Media: thumbnails and app icons (made by scripts/capture.mjs).       */

function mediaFor(id) {
  const dir = path.join(SITE, "media", id);
  const has = (f) => fs.existsSync(path.join(dir, f));
  return {
    thumb: has("thumb.png") ? `media/${id}/thumb.png` : null,
    icons: has("icon-512.png"),
    size: has("thumb.json") ? JSON.parse(fs.readFileSync(path.join(dir, "thumb.json"), "utf8")) : null,
  };
}

/* ------------------------------------------------------------------ */
/* Page fragments                                                      */

function head({ title, description, base, manifest, icon32, icon180, extra = "", game = "" }) {
  return `<!doctype html>
<html lang="en" data-base="${base}" data-accent="${DEFAULT_ACCENT}"${game ? ` data-game="${game}"` : ""}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#171717">
<meta name="color-scheme" content="dark">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<link rel="manifest" href="${manifest}">
<link rel="icon" href="${icon32}" sizes="32x32" type="image/png">
<link rel="apple-touch-icon" href="${icon180}">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black">
<link rel="preload" href="${base}assets/fonts/noto-sans-medium.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="${base}assets/fonts/noto-sans-bold.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${base}${versioned("assets/css/app.css")}">
<script>try{var r=document.documentElement,g=r.dataset.game,a=(g&&localStorage.getItem("stppc:accent:"+g))||localStorage.getItem("stppc:accent");if(a)r.dataset.accent=a;var d=JSON.parse(localStorage.getItem("stppc:display")||"{}");if(d.contrast)r.dataset.contrast=d.contrast;if(d.text)r.style.setProperty("--ts",d.text)}catch(e){}</script>
${extra}</head>`;
}

function gamePage(g) {
  const base = "../";
  const media = mediaFor(g.id);
  const iconDir = media.icons ? `media/${g.id}/` : "media/_site/";
  const engine = {
    js: `${g.id}.js?v=${versions.get(`${g.id}/${g.id}.js`)}`,
    wasm: `${g.id}.wasm?v=${versions.get(`${g.id}/${g.id}.wasm`)}`,
  };
  const data = {
    id: g.id, name: g.name, objective: g.objective, category: g.category,
    flags: g.flags, canSolve: g.canSolve, engine,
    manual: `${MANUAL}${g.docname}.html#${g.docname}`,
    maxTile: g.maxTile,
    colourRoles: g.colourRoles,
  };
  const touchTips = g.flags.rbutton
    ? "<p>Tap for a left click. Press and hold for a right click, or switch on <strong>Mark</strong> in the bottom bar so every tap acts as a right click.</p>"
    : "<p>Tap for a left click; drag where the game needs it.</p>";
  const darkNote = g.dark ? `<h3>In the dark theme</h3><p>${esc(g.dark)}</p>` : "";
  const exJson = path.join(SITE, "media", g.id, "examples.json");
  let figures = "";
  if (fs.existsSync(exJson)) {
    const ex = JSON.parse(fs.readFileSync(exJson, "utf8"));
    const fig = (file, alt, cap) => `<figure><img src="${base}${versioned(`media/${g.id}/${file}`)}" alt="${esc(alt)}" width="${ex.w}" height="${ex.h}" loading="lazy" decoding="async"><figcaption>${esc(cap)}</figcaption></figure>`;
    figures = `<div class="help-figures">${
      fig("example.webp", ex.inProgress ? `A ${g.name} game in progress` : `A new ${g.name} puzzle`, ex.inProgress ? "A game in progress" : "A new puzzle")}${
      ex.solved ? fig("example-solved.webp", `The same ${g.name} puzzle, solved`, "Solved") : ""}</div>`;
  }
  const touchbar = `
    <div class="touchbar">
      <button class="btn" type="button" data-cmd="undo" disabled>${ic("undo")}<span>Undo</span></button>
      <button class="btn" type="button" data-cmd="redo" disabled>${ic("redo")}<span>Redo</span></button>
      <button class="btn" type="button" data-cmd="new">${ic("plus")}<span>New</span></button>
      ${g.flags.rbutton ? `<button class="btn" type="button" data-cmd="mark" aria-pressed="false">${ic("flag")}<span>Mark</span></button>` : ""}
      <button class="btn" type="button" data-cmd="help">${ic("help")}<span>Help</span></button>
    </div>`;
  return `${head({
    title: `${g.name} · STPPC Dark`,
    description: `${g.objective} Play ${g.name} from Simon Tatham's Portable Puzzle Collection in a dark theme, free and offline.`,
    base, manifest: "manifest.webmanifest",
    icon32: base + versioned(iconDir + "icon-32.png"), icon180: base + versioned(iconDir + "icon-180.png"),
    game: g.id,
    extra: `<script>window.STPPC_GAME=${JSON.stringify(data)};</script>
<script defer src="${base}${versioned("assets/js/palette.js")}"></script>
<script defer src="${base}${versioned("assets/js/common.js")}"></script>
<script defer src="${base}${versioned("assets/js/game.js")}"></script>
`,
  })}
<body class="game-page" style="--vt-board: board; --vt-title: title">
${sprite}
<header class="bar">
  <a class="btn bar-back rise" href="${base}" data-tip="All puzzles" style="--i:0">${ic("back")}<span>Puzzles</span></a>
  <div class="bar-title rise" style="--i:1">
    <h1>${esc(g.name)}</h1>
    <button class="btn preset-btn" id="preset-btn" type="button" data-tip="Puzzle size and difficulty"><span>&nbsp;</span>${ic("chevron")}</button>
  </div>
  <nav class="bar-actions rise" aria-label="Game controls" style="--i:2">
    <button class="btn wide-only" id="install-btn" type="button" data-cmd="install" hidden data-tip="Install ${esc(g.name)} as an app">${ic("install")}<span>Install</span></button>
    <button class="btn wide-only" type="button" data-cmd="restart" data-tip="Restart this puzzle">${ic("restart")}<span>Restart</span></button>
    <button class="btn wide-only" type="button" data-cmd="new" data-tip="New puzzle" data-kbd="N">${ic("plus")}<span>New</span></button>
    <span class="divider wide-only"></span>
    <button class="btn icon-only wide-only" type="button" data-cmd="undo" data-tip="Undo" data-kbd="Ctrl+Z" data-kbd-alt="U" aria-label="Undo" aria-keyshortcuts="Control+Z" disabled>${ic("undo")}</button>
    <button class="btn icon-only wide-only" type="button" data-cmd="redo" data-tip="Redo" data-kbd="Ctrl+Shift+Z" data-kbd-alt="Ctrl+Y, R" aria-label="Redo" aria-keyshortcuts="Control+Shift+Z Control+Y" disabled>${ic("redo")}</button>
    ${g.canSolve ? `<button class="btn icon-only wide-only" type="button" data-cmd="solve" data-tip="Show the solution" aria-label="Solve">${ic("solve")}</button>` : ""}
    <button class="btn icon-only wide-only" type="button" data-cmd="display" data-tip="Display and colours" aria-label="Display and colours">${ic("palette")}</button>
    <button class="btn icon-only wide-only" type="button" data-cmd="help" data-tip="How to play" data-kbd="F1" aria-label="How to play">${ic("help")}</button>
    <button class="btn icon-only" id="more-btn" type="button" data-tip="More" aria-label="More">${ic("more")}</button>
  </nav>
</header>
<main class="stage rise" id="stage" style="--i:3">
  <canvas id="puzzlecanvas" tabindex="0" aria-label="${esc(g.name)} puzzle board. ${esc(g.objective)}"></canvas>
  <div class="board" aria-hidden="true"><div class="board-fit" id="board-fit"></div></div>
  <div class="loader" aria-hidden="true"></div>
  <p class="stage-status" id="status" aria-live="polite"></p>
</main>
<footer class="dock">
  ${g.flags.numpad ? '<div class="keypad touch-only" id="keypad" hidden></div>' : ""}
  ${touchbar}
</footer>

<div class="menu" id="preset-menu" aria-label="Puzzle type"></div>
<div class="menu" id="more-menu" aria-label="More">
  <button class="menu-item" type="button" data-cmd="restart">${ic("restart")}Restart this puzzle</button>
  ${g.canSolve ? `<button class="menu-item" type="button" data-cmd="solve">${ic("solve")}Show the solution</button>` : ""}
  <div class="menu-sep" role="separator"></div>
  <button class="menu-item" type="button" data-cmd="link">${ic("link")}Share this puzzle</button>
  ${g.canText ? `<button class="menu-item" type="button" data-cmd="text">${ic("text")}Copy as text</button>` : ""}
  <button class="menu-item" type="button" data-cmd="gameid">${ic("hash")}Enter a game ID…</button>
  <button class="menu-item" type="button" data-cmd="seed">${ic("dice")}Enter a random seed…</button>
  <div class="menu-sep" role="separator"></div>
  <button class="menu-item" type="button" data-cmd="save">${ic("download")}Save to a file</button>
  <button class="menu-item" type="button" data-cmd="load">${ic("upload")}Open a saved file…</button>
  <button class="menu-item" type="button" data-cmd="prefs">${ic("sliders")}Preferences…</button>
  <button class="menu-item" type="button" data-cmd="display">${ic("palette")}Display and colours…</button>
  <div class="menu-sep" role="separator"></div>
  <button class="menu-item" type="button" data-cmd="install" hidden>${ic("install")}Install ${esc(g.name)} as an app</button>
  <button class="menu-item" type="button" data-cmd="help">${ic("help")}How to play<span class="menu-hint">F1</span></button>
</div>

<dialog class="sheet" id="engine-dialog" aria-label="Settings"></dialog>
<dialog class="sheet help" id="help-dialog" aria-labelledby="help-title">
  <div class="sheet-body">
    <h2 id="help-title">How to play ${esc(g.name)}</h2>
    <p class="dim">${esc(g.objective)}</p>
    ${figures}
    ${g.helpHtml}
    ${darkNote}
    <h3>On a touch screen</h3>
    ${touchTips}
    <h3>Keyboard</h3>
    <div class="kbds">
      <span><kbd data-key>Ctrl+Z</kbd> <span class="dim">or</span> <kbd>U</kbd></span><span>Undo</span>
      <span><kbd data-key>Ctrl+Shift+Z</kbd> <span class="dim">or</span> <kbd data-key>Ctrl+Y</kbd> <span class="dim">or</span> <kbd>R</kbd></span><span>Redo</span>
      <span><kbd>N</kbd></span><span>New puzzle</span>
      <span><kbd data-key>Ctrl+C</kbd></span><span>Copy the puzzle as text, where the game supports it</span>
      <span><kbd>Arrows</kbd></span><span>Move the cursor, where the game has one</span>
      <span><kbd>F1</kbd></span><span>This guide</span>
    </div>
    <p style="margin-top:18px"><a href="${data.manual}" target="_blank" rel="noopener">Read the full ${esc(g.name)} manual</a></p>
    <div class="sheet-actions"><button class="btn btn-accent" type="button" data-close>Got it</button></div>
  </div>
</dialog>
</body>
</html>
`;
}

function libraryPage() {
  const base = "./";
  const counts = Object.fromEntries(meta.categories.map((c) => [c.id, 0]));
  games.forEach((g) => counts[g.category]++);
  const cards = games.map((g, i) => {
    const m = mediaFor(g.id);
    const img = m.thumb
      ? `<img src="${versioned(m.thumb)}" alt="" loading="${i < 12 ? "eager" : "lazy"}" decoding="async"${m.size ? ` width="${m.size.w}" height="${m.size.h}"` : ""}>`
      : `<img src="media/_fallback/thumb.svg" alt="" loading="lazy">`;
    return `<li data-game="${g.id}" data-category="${g.category}" data-search="${esc(
      [g.name, g.description, g.objective, g.category].join(" ").toLowerCase())}">
  <a class="card rise" href="${g.id}/" style="--i:${Math.min(i, 16)}">
    <div class="card-thumb">${img}</div>
    <div class="card-badges"></div>
    <div class="card-body"><h3>${esc(g.name)}</h3><p>${esc(g.objective)}</p></div>
  </a>
</li>`;
  }).join("\n");
  const filters = [`<button class="filter" type="button" data-filter="all" aria-pressed="true">All<span>${games.length}</span></button>`]
    .concat(meta.categories.map((c) =>
      `<button class="filter" type="button" data-filter="${c.id}" aria-pressed="false">${esc(c.label)}<span>${counts[c.id]}</span></button>`))
    .join("");
  return `${head({
    title: "STPPC Dark · Simon Tatham's Portable Puzzle Collection",
    description: "All 40 of Simon Tatham's logic puzzles in a clean dark theme. Free, no ads, works offline, and every puzzle installs as its own app.",
    base, manifest: "manifest.webmanifest",
    icon32: versioned("media/_site/icon-32.png"), icon180: versioned("media/_site/icon-180.png"),
    extra: `<script defer src="${versioned("assets/js/common.js")}"></script>
<script defer src="${versioned("assets/js/library.js")}"></script>
`,
  })}
<body>
${sprite}
<div class="library">
  <header class="topbar" id="topbar">
    <a class="brand" href="./">${markSvg().replace("<svg ", '<svg class="brand-mark" aria-hidden="true" ')}STPPC Dark <span>Puzzles</span></a>
    <div class="topbar-actions">
      <label class="search">${ic("search")}<span class="visually-hidden">Find a puzzle</span>
        <input id="search" type="search" placeholder="Find a puzzle" autocomplete="off" spellcheck="false"><kbd>/</kbd></label>
      <button class="btn" id="install-btn" type="button" hidden data-tip="Install the whole collection as an app">${ic("install")}<span>Install</span></button>
      <button class="btn icon-only" id="appearance-btn" type="button" data-tip="Display and accessibility" aria-label="Display and accessibility">${ic("palette")}</button>
    </div>
  </header>

  <section class="intro" aria-labelledby="intro-title">
    <div>
      <h1 id="intro-title" class="rise" style="--i:0">Simon Tatham's Puzzles</h1>
      <p class="rise" style="--i:1">The <strong>Portable Puzzle Collection</strong>: 40 logic puzzles, each one generated fresh and always solvable by reasoning alone. Redrawn here for the dark. Free, no ads, plays offline, and every puzzle installs as its own app.</p>
    </div>
    <dl class="intro-facts rise" style="--i:2">
      <div><dt>puzzles</dt><dd>40</dd></div>
      <div><dt>ads or trackers</dt><dd>0</dd></div>
      <div><dt>fresh grids</dt><dd>∞</dd></div>
    </dl>
  </section>

  <section class="continue" id="continue" hidden aria-labelledby="continue-title">
    <div class="section-head"><h2 id="continue-title">Continue</h2></div>
    <div class="continue-row" id="continue-row"></div>
  </section>

  <section aria-labelledby="all-title">
    <div class="section-head">
      <h2 id="all-title">All puzzles</h2>
    </div>
    <div class="filters" id="filters" role="group" aria-label="Filter by kind"><span class="filter-pill" aria-hidden="true"></span>${filters}</div>
    <ul class="grid" id="grid">
${cards}
    </ul>
    <p class="empty-search" id="empty-search" hidden>No puzzle matches that. Try a word from its goal, like “loop” or “numbers”.</p>
  </section>

  <footer class="footer">
    <div>
      <p>Puzzles by Simon Tatham and contributors, released under the <a href="LICENCE-puzzles.txt">MIT licence</a>. This dark edition compiles the original C code to WebAssembly and gives it a new interface; the puzzles themselves are unchanged.</p>
      <p><a href="${ORIGINAL}" target="_blank" rel="noopener">The original collection</a> · <a href="${REPO}" target="_blank" rel="noopener">Source on GitHub</a></p>
    </div>
    <div class="footer-actions">
      <button class="btn btn-tonal" id="offline-btn" type="button">${ic("offline")}<span>Make every puzzle available offline</span></button>
    </div>
    <div class="footer-wordmark" aria-hidden="true">STPPC Dark</div>
  </footer>
</div>

</body>
</html>
`;
}

/* ------------------------------------------------------------------ */
/* Manifests and service worker                                        */

function manifest({ id, name, shortName, description, icons }) {
  return JSON.stringify({
    id, name, short_name: shortName, description,
    start_url: "./?source=pwa", scope: "./",
    display: "standalone", orientation: "any",
    background_color: "#171717", theme_color: "#171717",
    categories: ["games", "entertainment"],
    icons,
  }, null, 2);
}
/* dir is dist-relative ("media/net/"), up the path from the manifest to dist. */
function iconSet(dir, up = "") {
  return [
    { src: `${up}${versioned(dir + "icon-192.png")}`, sizes: "192x192", type: "image/png", purpose: "any" },
    { src: `${up}${versioned(dir + "icon-512.png")}`, sizes: "512x512", type: "image/png", purpose: "any" },
    { src: `${up}${versioned(dir + "icon-maskable-512.png")}`, sizes: "512x512", type: "image/png", purpose: "maskable" },
  ];
}

/* ------------------------------------------------------------------ */
/* Build                                                                */

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
copyTree(path.join(SITE, "assets"), path.join(DIST, "assets"));
fs.mkdirSync(path.join(DIST, "media"), { recursive: true });
if (fs.existsSync(path.join(SITE, "media"))) copyTree(path.join(SITE, "media"), path.join(DIST, "media"));

/* Fallback media until scripts/capture.mjs has run. */
if (!fs.existsSync(path.join(DIST, "media/_fallback/thumb.svg"))) {
  write("media/_fallback/thumb.svg", markSvg("#6e6e6e", 120, 24));
}
write("media/_site/mark.svg", markSvg());

for (const g of games) {
  for (const ext of ["js", "wasm"]) {
    const src = path.join(WASM, `${g.id}.${ext}`);
    if (!fs.existsSync(src)) throw new Error(`missing ${src}; run scripts/build-wasm.sh`);
    write(`${g.id}/${g.id}.${ext}`, read(src));
    versioned(`${g.id}/${g.id}.${ext}`);
  }
}

for (const g of games) {
  const media = mediaFor(g.id);
  write(`${g.id}/index.html`, gamePage(g));
  write(`${g.id}/manifest.webmanifest`, manifest({
    id: `stppc-dark/${g.id}`,
    name: `${g.name} · STPPC Dark`, shortName: g.name,
    description: g.objective,
    icons: iconSet(media.icons ? `media/${g.id}/` : "media/_site/", "../"),
  }));
}
write("index.html", libraryPage());
write("manifest.webmanifest", manifest({
  id: "stppc-dark", name: "STPPC Dark", shortName: "Puzzles",
  description: "Simon Tatham's Portable Puzzle Collection, in the dark.",
  icons: iconSet("media/_site/"),
}));
write(".nojekyll", "");
/* GitHub Pages serves 404.html for a missing path at any depth, so it
 * links with absolute paths under the site's base path. */
write("404.html", `${head({ title: "Not found · STPPC Dark", description: "Page not found",
  base: BASE_PATH, manifest: `${BASE_PATH}manifest.webmanifest`,
  icon32: `${BASE_PATH}media/_site/icon-32.png`, icon180: `${BASE_PATH}media/_site/icon-180.png` })}
<body><div class="library"><section class="intro"><div><h1>Nothing here</h1><p>That page isn't part of the collection. <a href="${BASE_PATH}">See all 40 puzzles</a>.</p></div></section></div></body></html>`);
fs.copyFileSync(path.join(ROOT, "licenses/puzzles-LICENCE.txt"), path.join(DIST, "LICENCE-puzzles.txt"));
fs.copyFileSync(path.join(ROOT, "LICENSE"), path.join(DIST, "LICENSE.txt"));

/* Service worker: precache the shell, and know every game's files. */
const shell = ["./", "manifest.webmanifest",
  versioned("assets/css/app.css"), versioned("assets/js/common.js"),
  versioned("assets/js/library.js"), versioned("assets/js/palette.js"),
  versioned("assets/js/game.js"),
  "assets/fonts/noto-sans-regular.woff2", "assets/fonts/noto-sans-medium.woff2",
  "assets/fonts/noto-sans-bold.woff2", "assets/fonts/noto-sans-mono-regular.woff2",
  versioned("media/_site/icon-192.png"), versioned("media/_site/icon-32.png")];
const gameFiles = Object.fromEntries(games.map((g) => {
  const m = mediaFor(g.id);
  const files = [`${g.id}/`, `${g.id}/manifest.webmanifest`,
    `${g.id}/${g.id}.js?v=${versions.get(`${g.id}/${g.id}.js`)}`,
    `${g.id}/${g.id}.wasm?v=${versions.get(`${g.id}/${g.id}.wasm`)}`];
  if (m.icons) files.push(versioned(`media/${g.id}/icon-192.png`), versioned(`media/${g.id}/icon-32.png`));
  if (m.thumb) files.push(versioned(m.thumb));
  return [g.id, files];
}));
const swSrc = fs.readFileSync(path.join(SITE, "sw.js"), "utf8");
const buildVersion = hashOf(Buffer.from(JSON.stringify([shell, gameFiles, [...versions]])));
write("sw.js", swSrc
  .replace("__VERSION__", buildVersion)
  .replace("__SHELL__", JSON.stringify(shell))
  .replace("__GAMES__", JSON.stringify(gameFiles)));

console.log(`built ${games.length} games into dist/ (version ${buildVersion})`);
