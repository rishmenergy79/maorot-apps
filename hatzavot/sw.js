// שומר את מסך האפליקציה כדי שייפתח מהר גם בקליטה חלשה.
// נתונים וקבצים של לקוחות לא נשמרים כאן.
const CACHE = "hatzavot-v3";
const SHELL = ["./", "index.html", "backend.js", "config.js", "lib/supabase.js", "logo.png", "icons/icon-192.png"];
self.addEventListener("install", e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL))));
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  // תמיד הגרסה החדשה מהרשת; העותק השמור רק כשאין חיבור
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || Response.error())));
});
self.addEventListener("push", e => {
  let d = {}; try { d = e.data.json(); } catch (_) {}
  e.waitUntil(self.registration.showNotification(d.title || "הצבות וכניסה לפרויקט", { body: d.body || "", icon: "icons/icon-192.png", badge: "icons/icon-192.png", dir: "rtl", lang: "he", tag: (d.c || "hz") + (d.title || ""), renotify: true, vibrate: [200, 100, 200], data: { c: d.c || "" } }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close(); const c = e.notification.data && e.notification.data.c;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(ws => {
    const w = ws.find(x => x.url.startsWith(self.registration.scope));
    if (w) { w.postMessage({ open: c }); return w.focus(); }
    return self.clients.openWindow(self.registration.scope + (c ? "?c=" + encodeURIComponent(c) : ""));
  }));
});
