// שומר את מסך האפליקציה כדי שייפתח מיד גם בקליטה חלשה.
// נתונים וקבצים של לקוחות לא נשמרים כאן.
const CACHE = "hatzavot-85fb56ebdd";
const SHELL = ["index.html", "lib/supabase.js?v=cd6b2c2015", "config.js?v=0aa6f50b72", "backend.js?v=30c4ad0903", "app.js?v=8d51c3a82a", "logo.png", "icons/icon-192.png",
  "fonts/heebo-he.woff2", "fonts/heebo-la.woff2", "fonts/Futurism-Bold.woff2", "fonts/Futurism-Regular.woff2"];
self.addEventListener("install", e => { self.skipWaiting(); e.waitUntil(caches.open(CACHE).then(c => Promise.all(SHELL.map(u => c.add(new Request(u, { cache: "no-cache" })).catch(x => { if (/\.(html|js)/.test(u)) throw x; }))))); });
self.addEventListener("activate", e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith("hatzavot-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const keep = (key, r) => { if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(key, c)); } return r; };
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== location.origin) return;
  if (e.request.mode === "navigate" && !u.pathname.endsWith("/onedrive.html")) { // הדף נפתח מיד מהמכשיר. גרסה חדשה = קובץ זה משתנה, והדפדפן מוריד את כולה ביחד
    e.respondWith(caches.open(CACHE).then(c => c.match("index.html")).then(r => r || fetch(e.request))); return;
  }
  // לכל השאר יש מספר גרסה או שאינם משתנים: קודם מהמכשיר
  if (u.searchParams.has("v") || /\/(lib|fonts|icons)\/|logo\.png$/.test(u.pathname))
    e.respondWith(caches.open(CACHE).then(c => c.match(e.request)).then(r => r || fetch(e.request).then(n => keep(e.request, n))));
});
self.addEventListener("push", e => {
  let d = {}; try { d = e.data.json(); } catch (_) {}
  // an open screen refreshes at once
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => ws.forEach(w => w.postMessage({ pull: 1 }))));
  e.waitUntil(self.registration.showNotification(d.title || "RayOps", { body: d.body || "", icon: "icons/icon-192.png", badge: "icons/badge-96.png", dir: "rtl", lang: "he", tag: (d.c || "hz") + (d.title || ""), renotify: true, vibrate: [200, 100, 200], data: { c: d.c || "" } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close(); const c = e.notification.data && e.notification.data.c;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => x.url.startsWith(self.registration.scope));
    if (w) { w.postMessage({ open: c }); return w.focus(); }
    return self.clients.openWindow(self.registration.scope + (c ? "?c=" + encodeURIComponent(c) : ""));
  }));
});
