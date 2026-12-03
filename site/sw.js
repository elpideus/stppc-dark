/*
 * STPPC-Dark service worker (template: build-site.mjs fills in the
 * version and file lists).
 *
 * - Pages (navigations): network first, falling back to the cache, so
 *   updates arrive as soon as you're online and play works offline.
 * - Everything else: cache first. Shipped files carry a content hash
 *   (?v=...), so a cached copy is never stale.
 * - Each game page asks us to cache its own files on its first visit,
 *   so a game you have opened (or installed) keeps working offline.
 * - On update, games that were available offline are fetched again for
 *   the new version, so they stay available offline.
 */
"use strict";

var VERSION = "__VERSION__";
var CACHE = "stppc-" + VERSION;
var SHELL = __SHELL__;
var GAMES = __GAMES__;

var scope = self.registration.scope;
function abs(rel) { return new URL(rel, scope).href; }

self.addEventListener("install", function (ev) {
  ev.waitUntil(caches.open(CACHE).then(function (c) {
    return c.addAll(SHELL.map(abs));
  }).then(function () { return self.skipWaiting(); }));
});

function offlineGamesIn(cache) {
  return cache.keys().then(function (reqs) {
    var urls = new Set(reqs.map(function (r) { return r.url; }));
    return Object.keys(GAMES).filter(function (g) {
      return urls.has(abs(g + "/"));
    });
  });
}

function cacheGame(cache, game) {
  var files = GAMES[game];
  if (!files) return Promise.reject(new Error("unknown game " + game));
  return Promise.all(files.map(function (f) {
    var url = abs(f);
    return cache.match(url).then(function (hit) {
      if (hit && f.indexOf("?v=") >= 0) return;
      return fetch(url, { cache: "no-cache" }).then(function (res) {
        if (res.ok) return cache.put(url, res);
        throw new Error("could not fetch " + f);
      });
    });
  }));
}

self.addEventListener("activate", function (ev) {
  ev.waitUntil((async function () {
    var names = await caches.keys();
    var old = names.filter(function (n) { return n.indexOf("stppc-") === 0 && n !== CACHE; });
    var cache = await caches.open(CACHE);
    for (var i = 0; i < old.length; i++) {
      var oc = await caches.open(old[i]);
      var keep = await offlineGamesIn(oc);
      for (var j = 0; j < keep.length; j++) {
        try { await cacheGame(cache, keep[j]); } catch (e) { /* stays online-only */ }
      }
      await caches.delete(old[i]);
    }
    await self.clients.claim();
  })());
});

function timeout(ms) {
  return new Promise(function (_, reject) {
    setTimeout(function () { reject(new Error("timeout")); }, ms);
  });
}

self.addEventListener("fetch", function (ev) {
  var req = ev.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);
  if (url.origin !== location.origin || !req.url.startsWith(scope)) return;

  if (req.mode === "navigate") {
    /* The page URL without query or hash is the cache key. */
    var key = url.origin + url.pathname;
    if (key.endsWith("/index.html")) key = key.slice(0, -"index.html".length);
    ev.respondWith((async function () {
      var cache = await caches.open(CACHE);
      try {
        var res = await Promise.race([fetch(req), timeout(4000)]);
        if (res.ok) cache.put(key, res.clone());
        return res;
      } catch (e) {
        return (await cache.match(key)) || (await cache.match(abs("./"))) ||
          new Response("Offline, and this page isn't saved yet.", {
            status: 503, headers: { "Content-Type": "text/plain" } });
      }
    })());
    return;
  }

  ev.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var hit = await cache.match(req);
    if (hit) return hit;
    var res = await fetch(req);
    if (res.ok && res.type === "basic") cache.put(req, res.clone());
    return res;
  })());
});

self.addEventListener("message", function (ev) {
  var port = ev.ports && ev.ports[0];
  var msg = ev.data || {};
  var reply = function (data) { if (port) port.postMessage(data); };
  var job;
  if (msg.type === "cache-game") {
    job = caches.open(CACHE).then(function (c) { return cacheGame(c, msg.game); })
      .then(function () { return { ok: true }; });
  } else if (msg.type === "cache-all") {
    job = caches.open(CACHE).then(function (c) {
      return Promise.all(Object.keys(GAMES).map(function (g) { return cacheGame(c, g); }));
    }).then(function () { return { ok: true }; });
  } else if (msg.type === "status") {
    job = caches.open(CACHE).then(offlineGamesIn).then(function (list) {
      return { version: VERSION, offline: list, all: list.length === Object.keys(GAMES).length };
    });
  } else {
    return;
  }
  ev.waitUntil(job.then(reply, function (err) { reply({ error: String(err && err.message || err) }); }));
});
