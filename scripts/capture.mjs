#!/usr/bin/env node
/*
 * capture.mjs: render every game in the real dark build and save its
 * library thumbnail and app icons into site/media/<game>/.
 *
 * Each game is opened in headless Chromium with upstream's own icon
 * save file (icons/<game>.sav, a half-solved position) restored from
 * localStorage, exactly as a returning player would see it. The canvas
 * is then read back and composed into:
 *   thumb.png (+ thumb.json with its size)    library card picture
 *   icon-512.png, icon-192.png, icon-180.png  "any" app icons
 *   icon-maskable-512.png                     Android adaptive icon
 *   icon-32.png                               favicon (cropped like upstream's small icons)
 * plus site/media/_site/ icons from the STPPC mark, and a contact sheet
 * at .cache/capture/contact.png for reviewing all palettes at once.
 *
 * Needs: dist/ built (scripts/build-site.mjs), Chromium or Chrome.
 * Usage: node scripts/capture.mjs [game ...]
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const UP = path.join(ROOT, ".cache/upstream");
const MEDIA = path.join(ROOT, "site/media");
const OUT = path.join(ROOT, ".cache/capture");
const argv = process.argv.slice(2);
const SHOTS = argv.includes("--shots");
const CHECK = argv.includes("--check");
const CONFORM = argv.includes("--conformance");
const EXAMPLES = argv.includes("--examples");
/* --display '{"contrast":"high"}' applies Display settings for --shots. */
const DISPLAY = argv.includes("--display") ? argv[argv.indexOf("--display") + 1] : null;
const only = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--display");

const games = JSON.parse(fs.readFileSync(path.join(ROOT, "site/games.json"), "utf8"));
const ids = Object.keys(games.games).sort().filter((g) => !only.length || only.includes(g));

/* Upstream's crop for its small icons: "<full WxH> <crop wxh+x+y>". */
const cmake = fs.readFileSync(path.join(UP, "icons/icons.cmake"), "utf8");
const crops = {};
for (const m of cmake.matchAll(/set\((\w+)_crop (\d+)x(\d+) (\d+)x(\d+)\+(\d+)\+(\d+)/g)) {
  crops[m[1]] = { W: +m[2], H: +m[3], w: +m[4], h: +m[5], x: +m[6], y: +m[7] };
}

/* ------------------------------------------------------------------ */
/* A throwaway static server for dist/.                                 */

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css",
  ".wasm": "application/wasm", ".json": "application/json", ".webmanifest": "application/manifest+json",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname);
  if (p.endsWith("/")) p += "index.html";
  const file = path.join(DIST, p);
  if (!file.startsWith(DIST) || !fs.existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "Content-Type": TYPES[path.extname(file)] || "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const ORIGIN = `http://127.0.0.1:${server.address().port}`;

/* ------------------------------------------------------------------ */
/* Chromium over the DevTools protocol.                                 */

const chrome = ["chromium", "google-chrome-stable", "google-chrome", "chrome"]
  .find((c) => { try { return !!fs.statSync(`/usr/bin/${c}`); } catch { return false; } });
if (!chrome) throw new Error("Chromium or Chrome is needed");
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "stppc-capture-"));
const proc = spawn(`/usr/bin/${chrome}`, ["--headless=new", "--remote-debugging-port=0",
  `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
  "--hide-scrollbars", "--mute-audio", "--disable-gpu", "about:blank"], { stdio: ["ignore", "ignore", "pipe"] });
const wsUrl = await new Promise((resolve, reject) => {
  let buf = "";
  proc.stderr.on("data", (d) => {
    buf += d;
    const m = /DevTools listening on (ws:\/\/\S+)/.exec(buf);
    if (m) resolve(m[1]);
  });
  proc.on("exit", () => reject(new Error("chromium exited: " + buf)));
});

const ws = new WebSocket(wsUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let nextId = 1;
const pending = new Map();
ws.addEventListener("message", (ev) => {
  const msg = JSON.parse(ev.data);
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(msg.error.message)); else resolve(msg.result);
  }
});
function send(method, params = {}, sessionId) {
  const id = nextId++;
  ws.send(JSON.stringify({ id, method, params, sessionId }));
  return new Promise((resolve, reject) => pending.set(id, { resolve, reject }));
}
async function shutdown(code) {
  try { ws.close(); } catch {}
  proc.kill();
  await new Promise((r) => { if (proc.exitCode !== null) r(); else proc.once("exit", r); });
  server.close();
  fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  if (code !== undefined) process.exit(code);
}
const { targetId } = await send("Target.createTarget", { url: "about:blank" });
const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
const page = (m, p) => send(m, p, sessionId);
await page("Page.enable");
await page("Runtime.enable");
await page("Emulation.setDeviceMetricsOverride", { width: 1100, height: 860, deviceScaleFactor: 2, mobile: false });

async function evaluate(expression) {
  const r = await page("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function goto(url) {
  await page("Page.navigate", { url });
  for (let i = 0; i < 200; i++) {
    await new Promise((r) => setTimeout(r, 50));
    try {
      if (await evaluate("document.readyState === 'complete'")) return;
    } catch { /* navigating */ }
  }
  throw new Error("timeout loading " + url);
}
async function until(expression, ms = 15000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if (await evaluate(expression)) return; } catch { /* page not ready */ }
    await new Promise((r) => setTimeout(r, 60));
  }
  throw new Error("timeout waiting for " + expression);
}
const saveDataUrl = (file, dataUrl) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(dataUrl.split(",")[1], "base64"));
};

/* Composition, run inside the page: icons and thumbnails from a canvas. */
const COMPOSE = String.raw`
/* The canvas covers the whole stage; cut out just the puzzle. */
window.__puzzleCanvas = function () {
  var cv = document.getElementById('puzzlecanvas');
  var c = document.createElement('canvas');
  c.width = puzzle_w; c.height = puzzle_h;
  c.getContext('2d').drawImage(cv, puzzle_ox, puzzle_oy, puzzle_w, puzzle_h, 0, 0, puzzle_w, puzzle_h);
  return c;
};
window.__webp = function (src, max) {
  var f = Math.min(1, max / Math.max(src.width, src.height));
  var c = document.createElement('canvas');
  c.width = Math.round(src.width * f); c.height = Math.round(src.height * f);
  var g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return { url: c.toDataURL('image/webp', 0.9), w: c.width, h: c.height };
};
window.__compose = function (src, opts) {
  function out(w, h, draw) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; draw(g); return c.toDataURL('image/png');
  }
  function rounded(g, x, y, w, h, r) {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r);
    g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  }
  function icon(size, mask, crop) {
    return out(size, size, function (g) {
      var sx = 0, sy = 0, sw = src.width, sh = src.height;
      if (crop) { sx = crop.x; sy = crop.y; sw = crop.w; sh = crop.h; }
      if (mask) { g.fillStyle = '#1c1c1c'; g.fillRect(0, 0, size, size); }
      else { g.fillStyle = '#1c1c1c'; rounded(g, 0, 0, size, size, size * 0.22); g.fill(); g.save(); g.clip(); }
      var box = size * (mask ? 0.62 : (crop ? 0.92 : 0.82));
      var f = Math.min(box / sw, box / sh);
      var w = sw * f, h = sh * f;
      g.drawImage(src, sx, sy, sw, sh, (size - w) / 2, (size - h) / 2, w, h);
      if (!mask) g.restore();
    });
  }
  var thumbMax = 640, f = Math.min(1, thumbMax / Math.max(src.width, src.height));
  var tw = Math.round(src.width * f), th = Math.round(src.height * f);
  return {
    thumb: out(tw, th, function (g) { g.drawImage(src, 0, 0, tw, th); }), tw: tw, th: th,
    i512: icon(512, false), i192: icon(192, false), i180: icon(180, false),
    m512: icon(512, true), i32: icon(32, false, opts.crop)
  };
};`;

if (CONFORM) {
  /* Regenerate every golden sample (docs/rust-port/inventory) in the
   * WebAssembly build and compare with the native C output. */
  let pass = 0, fail = 0;
  const failures = [];
  for (const id of ids) {
    const inv = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/rust-port/inventory", id + ".json"), "utf8"));
    for (const sample of inv.samples) {
      if (!sample.random_seed_id) continue;
      await goto(`${ORIGIN}/404.html`);
      await evaluate("localStorage.clear(); true");
      await goto(`${ORIGIN}/${id}/#${sample.random_seed_id}`);
      await until("document.documentElement.classList.contains('is-ready')", 60000);
      const got = await evaluate(`(function () {
        var lines = (localStorage.getItem('stppc:save:${id}') || '').split(String.fromCharCode(10));
        function f(k) {
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i];
            if (line.slice(0, 8).trim() === k) {
              var a = line.indexOf(':'), b = line.indexOf(':', a + 1);
              return line.slice(b + 1);
            }
          }
          return null;
        }
        return f('CPARAMS') + ':' + f('DESC');
      })()`);
      /* Compare the description: the save keeps full params ("6dx"),
       * a game ID the short form ("6"). */
      const desc = (x) => x.slice(x.indexOf(":") + 1);
      if (desc(got) === desc(sample.game_id)) pass++;
      else { fail++; failures.push(`${id} ${sample.random_seed_id}: native ${sample.game_id.slice(0, 60)} wasm ${got.slice(0, 60)}`); }
    }
    process.stderr.write(`${id} `);
  }
  process.stderr.write("\n");
  failures.forEach((f) => console.log("MISMATCH " + f));
  console.log(`conformance: ${pass} samples match, ${fail} differ`);
  if (!only.length) {
    fs.writeFileSync(path.join(ROOT, "docs/rust-port/conformance.json"), JSON.stringify({
      note: "Golden samples (native C, x86-64 glibc) regenerated in the WebAssembly build (Emscripten, wasm32 musl).",
      samples: pass + fail, match: pass, differ: fail, mismatches: failures,
    }, null, 1) + "\n");
  }
  await shutdown(fail ? 1 : 0);
}

if (EXAMPLES) {
  /* Guide pictures: each game's default puzzle and its solution, drawn
   * by the real engine. Mines starts covered, so it uses its icon save. */
  const fromSave = new Set(["mines"]);
  for (const id of ids) {
    const inv = JSON.parse(fs.readFileSync(path.join(ROOT, "docs/rust-port/inventory", id + ".json"), "utf8"));
    await goto(`${ORIGIN}/404.html`);
    const sav = fromSave.has(id) ? fs.readFileSync(path.join(UP, "icons", id + ".sav"), "utf8") : null;
    await evaluate(`localStorage.clear(); localStorage.setItem("stppc:solve-noconfirm", "1"); ${sav ? `localStorage.setItem('stppc:save:${id}', ${JSON.stringify(sav)});` : ""} true`);
    await goto(`${ORIGIN}/${id}/${sav ? "" : "#" + inv.default_params + "#stppc-guide"}`);
    await until("document.documentElement.classList.contains('is-ready')", 60000);
    await new Promise((r) => setTimeout(r, 500));
    await evaluate(COMPOSE);
    const dir = path.join(MEDIA, id);
    const start = await evaluate("window.__webp(window.__puzzleCanvas(), 560)");
    saveDataUrl(path.join(dir, "example.webp"), start.url);
    let solved = null;
    if (inv.can_solve) {
      await evaluate("command(9); true");
      await new Promise((r) => setTimeout(r, 2500));
      solved = await evaluate("window.__webp(window.__puzzleCanvas(), 560)");
      saveDataUrl(path.join(dir, "example-solved.webp"), solved.url);
    }
    fs.writeFileSync(path.join(dir, "examples.json"), JSON.stringify({
      w: start.w, h: start.h, solved: !!solved, inProgress: !!sav,
    }) + "\n");
    process.stderr.write(`${id} `);
  }
  process.stderr.write("\n");
  await shutdown(0);
}

if (CHECK) {
  /* Ask Chrome whether every page is installable as its own app. */
  let bad = 0;
  for (const p of ["", ...ids]) {
    await goto(`${ORIGIN}/${p ? p + "/" : ""}`);
    await new Promise((r) => setTimeout(r, 300));
    const m = await page("Page.getAppManifest");
    const inst = await page("Page.getInstallabilityErrors");
    const parsed = m.data ? JSON.parse(m.data) : {};
    const errs = (inst.installabilityErrors || []).map((e) => e.errorId);
    if (errs.length || (m.errors || []).length) bad++;
    console.log(`${(p || "library").padEnd(10)} id=${parsed.id} scope=${parsed.scope} ${errs.length ? "NOT installable: " + errs.join(",") : "installable"}${(m.errors || []).length ? " manifest errors: " + JSON.stringify(m.errors) : ""}`);
  }
  console.log(bad ? `${bad} pages have problems` : "every page is installable");
  await shutdown(bad ? 1 : 0);
}

if (SHOTS) {
  /* Page screenshots for design review: .cache/capture/shots/. */
  const dir = path.join(OUT, "shots");
  fs.mkdirSync(dir, { recursive: true });
  const pages = only.length ? only : ["", "net", "solo", "mines"];
  const sizes = { desktop: [1440, 900, 1], phone: [390, 844, 3] };
  for (const [label, [w, h, dpr]] of Object.entries(sizes)) {
    await page("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: dpr, mobile: label === "phone" });
    await page("Emulation.setTouchEmulationEnabled", { enabled: label === "phone", maxTouchPoints: 5 });
    await page("Emulation.setEmulatedMedia", { features: [{ name: "pointer", value: label === "phone" ? "coarse" : "fine" }, { name: "hover", value: label === "phone" ? "none" : "hover" }] });
    for (const spec of pages) {
      /* "net:help" opens the help sheet first; "net:more", "net:presets" a menu. */
      const [p, action] = spec.split(":");
      if (DISPLAY) {
        await goto(`${ORIGIN}/404.html`);
        await evaluate(`localStorage.setItem("stppc:display", ${JSON.stringify(DISPLAY)}); true`);
      }
      await goto(`${ORIGIN}/${p ? p + "/" : ""}`);
      if (p) await until("document.documentElement.classList.contains('is-ready')");
      const open = { help: "[data-cmd=help]", more: "#more-btn", presets: "#preset-btn", accent: "#appearance-btn",
        display: p ? "#more-menu [data-cmd=display]" : "#appearance-btn" }[action];
      if (open) await evaluate(`document.querySelector(${JSON.stringify(open)}).click(); true`);
      await new Promise((r) => setTimeout(r, 900));
      const full = !p;
      const shot = await page("Page.captureScreenshot", { format: "jpeg", quality: 82, captureBeyondViewport: full,
        ...(full ? { clip: { x: 0, y: 0, width: w, height: await evaluate("document.documentElement.scrollHeight"), scale: label === "phone" ? 0.5 : 0.6 } } : {}) });
      const tag = DISPLAY ? "-" + Object.values(JSON.parse(DISPLAY)).join("-") : "";
      const file = path.join(dir, `${(p || "library") + (action ? "-" + action : "")}${tag}-${label}.jpg`);
      fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
      console.log(file);
    }
  }
  await shutdown(0);
}

const sheet = [];
for (const id of ids) {
  const savFile = path.join(UP, "icons", id + ".sav");
  const sav = fs.existsSync(savFile) ? fs.readFileSync(savFile, "utf8") : null;
  await goto(`${ORIGIN}/404.html`);
  await evaluate(`localStorage.clear(); ${sav ? `localStorage.setItem('stppc:save:${id}', ${JSON.stringify(sav)});` : ""} ${DISPLAY ? `localStorage.setItem('stppc:display', ${JSON.stringify(DISPLAY)});` : ""} true`);
  await goto(`${ORIGIN}/${id}/`);
  await until("document.documentElement.classList.contains('is-ready')");
  await new Promise((r) => setTimeout(r, 400));          /* let any animation settle */
  await evaluate(COMPOSE);
  const c = crops[id];
  const result = await evaluate(`(function () {
    var cv = window.__puzzleCanvas();
    var crop = ${c ? JSON.stringify(c) : "null"};
    if (crop) {
      var fx = cv.width / crop.W, fy = cv.height / crop.H;
      crop = { x: crop.x * fx, y: crop.y * fy, w: crop.w * fx, h: crop.h * fy };
    }
    return window.__compose(cv, { crop: crop });
  })()`);
  sheet.push({ id, thumb: result.thumb });
  process.stderr.write(`${id} `);
  /* With --display the run is a review only: leave the shipped media alone. */
  if (DISPLAY) continue;
  const dir = path.join(MEDIA, id);
  saveDataUrl(path.join(dir, "thumb.png"), result.thumb);
  fs.writeFileSync(path.join(dir, "thumb.json"), JSON.stringify({ w: result.tw, h: result.th }) + "\n");
  saveDataUrl(path.join(dir, "icon-512.png"), result.i512);
  saveDataUrl(path.join(dir, "icon-192.png"), result.i192);
  saveDataUrl(path.join(dir, "icon-180.png"), result.i180);
  saveDataUrl(path.join(dir, "icon-maskable-512.png"), result.m512);
  saveDataUrl(path.join(dir, "icon-32.png"), result.i32);
}
process.stderr.write("\n");

/* Site icons from the mark. */
if (!only.length && !DISPLAY) {
  await goto(`${ORIGIN}/404.html`);
  const mark = fs.readFileSync(path.join(DIST, "media/_site/mark.svg"), "utf8");
  const icons = await evaluate(`(async function () {
    var img = new Image();
    img.src = 'data:image/svg+xml;base64,' + btoa(${JSON.stringify(mark)});
    await img.decode();
    function draw(size, mask) {
      var c = document.createElement('canvas'); c.width = c.height = size;
      var g = c.getContext('2d');
      if (mask) {
        g.fillStyle = '#171717'; g.fillRect(0, 0, size, size);
        var s = size * 0.72; g.drawImage(img, (size - s) / 2, (size - s) / 2, s, s);
      } else g.drawImage(img, 0, 0, size, size);
      return c.toDataURL('image/png');
    }
    return { 32: draw(32), 180: draw(180), 192: draw(192), 512: draw(512), m: draw(512, true) };
  })()`);
  for (const s of [32, 180, 192, 512]) saveDataUrl(path.join(MEDIA, "_site", `icon-${s}.png`), icons[s]);
  saveDataUrl(path.join(MEDIA, "_site", "icon-maskable-512.png"), icons.m);
}

/* Contact sheet for review. */
fs.mkdirSync(OUT, { recursive: true });
const html = `<!doctype html><body style="margin:0;background:#171717;font:600 13px sans-serif;color:#aaa">
<div style="display:grid;grid-template-columns:repeat(8,1fr);gap:8px;padding:8px">${sheet.map((s) =>
  `<figure style="margin:0;background:#1c1c1c;border-radius:8px;padding:6px"><img src="${s.thumb}" style="width:100%;height:150px;object-fit:contain"><figcaption>${s.id}</figcaption></figure>`).join("")}</div></body>`;
const sheetName = DISPLAY ? "contact-" + Object.values(JSON.parse(DISPLAY)).join("-") : "contact";
fs.writeFileSync(path.join(OUT, sheetName + ".html"), html);
await page("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
await goto(`file://${path.join(OUT, sheetName + ".html")}`);
const shot = await page("Page.captureScreenshot", { format: "png", captureBeyondViewport: true });
fs.writeFileSync(path.join(OUT, sheetName + ".png"), Buffer.from(shot.data, "base64"));
console.log(`captured ${sheet.length} games; contact sheet: ${path.join(OUT, sheetName + ".png")}`);

await shutdown();
