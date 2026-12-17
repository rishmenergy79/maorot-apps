// שומר את מסך האפליקציה כדי שייפתח מהר גם בקליטה חלשה.
// נתונים וקבצים של לקוחות לא נשמרים כאן.
const CACHE = "hatzavot-v2";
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
