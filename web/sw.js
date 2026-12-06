/* Offline support: card art is cached after first view; the page and card data refresh from the
   server when it's reachable and fall back to the cached copy when it isn't. API calls are never cached.
   Paths are relative to the worker's scope so the app also works from a sub-path (GitHub Pages). */
const VERSION = "hdl-v5";
const SHELL = ["./", "index.html", "styles.css", "cloud.js", "app.js", "data.js", "sim.js", "sim.css", "manifest.webmanifest", "icons/icon-192.png"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin || url.pathname.includes("/api/")) return;
  if (url.pathname.includes("/sprites/") || url.pathname.includes("/icons/")) {
    e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return res;
    })));
    return;
  }
  e.respondWith(fetch(e.request).then(res => {
    const copy = res.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return res;
  }).catch(() => caches.match(e.request).then(hit => hit || caches.match(new URL("index.html", self.registration.scope)))));
});
