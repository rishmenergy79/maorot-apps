// הצבות וכניסה לפרויקט — חיבור לשרת (Supabase).
// The publishable key is public by design. What each user may see or change is
// decided on the server (sql/20261217_hatzavot.sql), not here.
(() => {
  const CFG = window.HZ_CONFIG || {
    url: "https://yajugfebxmehsiegoutp.supabase.co",
    key: "sb_publishable_ciuOALr09HjUe1MnIQn3OA_XV6bQiPc"
  };
  const BUCKET = "hatzavot", IDLE = [[60e3, 10e3], [300e3, 20e3], [1800e3, 60e3], [Infinity, 300e3]];
  // no request may hang for ever on a weak signal: a question waits 30 seconds, a file by its size (up to 15 minutes)
  async function tfetch(u, o = {}) {
    let n = o.body && (o.body.size || o.body.byteLength) || 0; if (o.body instanceof FormData) for (const v of o.body.values()) n += v.size || 0;
    const file = o.body && typeof o.body !== "string" || n > 1e5;
    const c = new AbortController(), t = setTimeout(() => c.abort(new DOMException("timeout", "TimeoutError")), file ? Math.min(900e3, 120e3 + n / 20) : 30e3), s = o.signal;
    if (s) { if (s.aborted) c.abort(s.reason); else s.addEventListener("abort", () => c.abort(s.reason), { once: true }); }
    try { const r = await fetch(u, { ...o, signal: c.signal }), b = await r.arrayBuffer(); // the answer itself may also stop half way
      return new Response([101, 204, 205, 304].includes(r.status) ? null : b, { status: r.status, statusText: r.statusText, headers: r.headers });
    } finally { clearTimeout(t); }
  }
  const sb = window.supabase.createClient(CFG.url, CFG.key, {
    global: { fetch: tfetch },
    auth: { storageKey: "hatzavot-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false }
  });
  const toEmail = l => { l = String(l || "").trim().toLowerCase(); return l.includes("@") ? l : l + "@hatzavot.invalid"; };
  const fail = e => { const m = String(e && e.message || e || ""), c = e && e.code;
    const x = new Error(m); x.code = c === "42501" || /not_allowed|must_change/.test(m) ? "permission_denied" : (c === "40001" || c === "PT409") ? "conflict" : "unavailable"; return x; };

  /* ---------- documents: a local copy, refreshed by "what changed since" ---------- */
  const docs = new Map(); let epoch = 0, seq = 0, loaded = false, timer = null, running = null, next = null, fails = 0, live = false, onDenied = null;
  const subs = new Set();
  const wrap = d => ({ id: d.id, exists: true, version: d.version, data: () => structuredClone(d.data) });
  function emit(colls) { for (const s of [...subs]) if (!colls || colls.has(s.coll)) s.run(); }
  // one question at a time. Whoever asks while one is on the way shares a single next one
  function pull() {
    if (!running) return run();
    if (!next) { const go = () => { next = null; return run(); }; next = running.then(go, go); }
    return next;
  }
  function run() {
    const p = running = ask().then(() => { fails = 0; flushErr(); }, e => { fails++; throw e; }).finally(() => { if (running === p) running = null; });
    return p;
  }
  async function ask() {
      const gen = epoch, a = ahead; ahead = null;
      const { data, error } = await (a && !seq && Date.now() - a.at < 15e3 ? a.p : sb.rpc("hz_changes", { p_since: seq }));
      if (gen !== epoch) return; // signed out meanwhile
      if (error) { const x = fail(error); if (x.code === "permission_denied" && live && onDenied) onDenied(/must_change/.test(x.message)); throw x; }
      const ch = new Set();
      for (const d of data.docs) { docs.set(d.path, d); ch.add(d.coll); }
      for (const p of data.gone) { if (docs.delete(p)) ch.add(p.slice(0, p.lastIndexOf("/"))); }
      seq = Math.max(seq, data.seq);
      const first = !loaded; loaded = true;
      if (first) emit(); else if (ch.size) emit(ch);
  }
  // asks often while someone is working, rarely when the screen is left open, never in the background
  // a computer whose browser could not reach its push service: the open app itself keeps asking, and shows the messages
  const OK_ = "hatzavot-push-open", openMode = () => { try { return !/Mobi|Android|iPhone|iPad/.test(navigator.userAgent) && localStorage.getItem(OK_) === "1" && Notification.permission === "granted"; } catch (_) { return false; } }, setOpen = v => { try { v ? localStorage.setItem(OK_, "1") : localStorage.removeItem(OK_); } catch (_) {} };
  let used = Date.now(), asked = 0;
  function loop() { clearTimeout(timer); if (!live || document.hidden && !openMode()) return; const idle = Date.now() - used;
    timer = setTimeout(async () => { await pull().catch(() => {}); asked = Date.now(); loop(); },
      // the server does not answer: ask less and less, up to once in 5 minutes
      document.hidden ? 60e3 : Math.min(300e3, IDLE.find(x => idle < x[0])[1] * 2 ** Math.min(fails, 5))); }
  const touch = () => { const t = Date.now(), away = t - used > 60e3; used = t; if (away && live && !document.hidden) { if (t - asked > 10e3) { asked = t; pull().catch(() => {}); } loop(); } };
  for (const ev of ["pointerdown", "keydown", "scroll"]) addEventListener(ev, touch, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => { if (document.hidden) { clearTimeout(timer); if (live && openMode()) loop(); return; } used = Date.now(); if (live) { pull().catch(() => {}); loop(); } });
  addEventListener("online", () => { fails = 0; if (live) { pull().catch(() => {}); loop(); } document.querySelectorAll("img[data-bsrc]:not([src])").forEach(fill); });
  if ("serviceWorker" in navigator) navigator.serviceWorker.addEventListener("message", e => { if (e.data && e.data.pull && live) pull().catch(() => {}); });
  // the first load starts together with the question "who am I"
  let ahead = null;
  function prefetch() { ahead = { at: Date.now(), p: Promise.resolve(sb.rpc("hz_changes", { p_since: 0 })).catch(e => ({ error: e })) }; }
  async function write(ops) {
    const { data, error } = await sb.rpc("hz_write", { p_ops: ops });
    if (error) throw fail(error);
    pull().catch(() => {});
    if (data && data[0] && data[0].push) users("push_flush").catch(() => {});
    return data;
  }
  const rid = () => [...crypto.getRandomValues(new Uint8Array(10))].map(b => (b % 36).toString(36)).join("");
  const listen = (coll, get, cb) => { const s = { coll, run: () => { if (loaded) try { cb(get()); } catch (e) { console.error(e); window.dispatchEvent(new ErrorEvent("error", { message: String(e && e.stack || e) })); } } }; subs.add(s); if (loaded) queueMicrotask(s.run); return () => subs.delete(s); };
  const META = { metadata: { fromCache: false } };
  const docRef = path => { const i = path.lastIndexOf("/"), coll = path.slice(0, i), id = path.slice(i + 1);
    const snap = () => { const d = docs.get(path); return d ? { ...wrap(d), ...META } : { id, exists: false, data: () => undefined, ...META }; };
    return { id, path, get: async () => snap(),
      set: data => write([{ op: "set", path, data }]), update: data => write([{ op: "update", path, data }]),
      append: data => write([{ op: "append", path, data }]), delete: () => write([{ op: "delete", path }]),
      onSnapshot: cb => listen(coll, snap, cb) }; };
  const collRef = (coll, order) => {
    const snap = () => { let a = [...docs.values()].filter(d => d.coll === coll);
      if (order) a = a.filter(d => d.data[order] != null).sort((x, y) => (+x.data[order] || 0) - (+y.data[order] || 0));
      return { docs: a.map(wrap), ...META }; };
    return { doc: id => docRef(coll + "/" + (id || rid())), add: async data => { const r = docRef(coll + "/" + rid()); await r.set(data); return r; },
      orderBy: f => collRef(coll, f), get: async () => snap(), onSnapshot: cb => listen(coll, snap, cb) }; };
  const db = { collection: c => collRef(c), doc: docRef };

  /* ---------- files: private bucket, opened with links that expire ---------- */
  const TTL = 3600, urls = new Map(); let want = new Set(), wantP = null;
  function url(id) {
    const u = urls.get(id); if (u && u.exp > Date.now()) return Promise.resolve(u.url);
    want.add(id);
    if (!wantP) wantP = new Promise(r => setTimeout(r, 30)).then(async () => {
      const ids = [...want]; want = new Set(); wantP = null; const out = {};
      for (let i = 0; i < ids.length; i += 100) {
        const { data } = await sb.storage.from(BUCKET).createSignedUrls(ids.slice(i, i + 100), TTL);
        for (const x of data || []) if (x.signedUrl) { out[x.path] = x.signedUrl; urls.set(x.path, { url: x.signedUrl, exp: Date.now() + (TTL - 600) * 1000 }); }
      }
      return out;
    });
    return wantP.then(o => o[id] || "");
  }
  // <img data-bsrc="id"> and <a data-bhref="id"> get a fresh link by themselves
  async function fill(el) {
    const s = el.getAttribute("data-bsrc"), h = el.getAttribute("data-bhref");
    if (s) { const u = await url(s); if (u && el.getAttribute("data-bsrc") === s && el.src !== u) el.src = u; }
    if (h) { const u = await url(h); if (u && el.getAttribute("data-bhref") === h) el.href = u; }
  }
  const SEL = "[data-bsrc],[data-bhref]";
  new MutationObserver(ms => { for (const m of ms) {
    if (m.type === "attributes") fill(m.target);
    else for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches(SEL)) fill(n); n.querySelectorAll(SEL).forEach(fill); } }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-bsrc", "data-bhref"] });
  setInterval(() => document.querySelectorAll("[data-bhref]").forEach(fill), 20 * 60000);

  // phone photos are 5-10 MB; 2400 px is plenty and uploads fast from a roof
  async function shrink(file, type) {
    if (!/^image\/(jpeg|png|webp)$/.test(type) || file.size < 1500000) return { body: file, type };
    try {
      const im = await createImageBitmap(file, { imageOrientation: "from-image" }), k = Math.min(1, 2400 / Math.max(im.width, im.height));
      const c = document.createElement("canvas"); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      const x = c.getContext("2d"); x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
      const b = await new Promise(r => c.toBlob(r, "image/jpeg", .85));
      return b && b.size < file.size ? { body: b, type: "image/jpeg" } : { body: file, type };
    } catch (_) { return { body: file, type }; }
  }
  async function putFile(id, body, type) {
    const { error } = await sb.storage.from(BUCKET).upload(id, body, { contentType: type, upsert: false, cacheControl: "31536000" });
    if (error) { const x = new Error(error.message); x.exists = /exist|duplicate/i.test(error.message); throw x; }
  }
  const assets = { async upload(file, o = {}) {
    const t = o.type || file.type || "application/octet-stream", s = await shrink(file, t), id = crypto.randomUUID().replace(/-/g, "");
    await putFile(id, s.body, s.type); return { id, sizeBytes: s.body.size, type: s.type }; } };

  /* ---------- session ---------- */
  async function users(action, data) {
    const { data: s } = await sb.auth.getSession(), t = s && s.session && s.session.access_token;
    const r = await tfetch(CFG.url + "/functions/v1/hatzavot-users", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.key, Authorization: "Bearer " + t }, body: JSON.stringify({ action, ...data }) });
    const j = await r.json().catch(() => ({})); if (!j.ok) throw new Error(j.error || "server_" + r.status); return j;
  }
  /* ---------- push on this device ---------- */
  const u8 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), c => c.charCodeAt(0));
  // "notifications on" is remembered on the device, so signing out and in again does not ask anew
  const PK = "hatzavot-push", keepPush = v => { try { localStorage.setItem(PK, v); } catch (_) {} }, wantPush = () => { try { return localStorage.getItem(PK) === "1"; } catch (_) { return false; } };
  // a service worker that never got ready left the button waiting for ever
  const ready = async () => { const w = navigator.serviceWorker; if (!await w.getRegistration()) await w.register("sw.js");
    return Promise.race([w.ready, new Promise((_, no) => setTimeout(() => { const e = new Error("sw not ready"); e.msg = "האפליקציה עוד לא סיימה להיטען. לסגור, לפתוח שוב ולנסות"; no(e); }, 12000))]); };
  const push = {
    ok: () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window,
    async current() { if (!this.ok()) return null; const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; },
    async on() {
      if (await Notification.requestPermission() !== "granted") return "denied";
      const { key } = await users("push_key"), r = await ready();
      let s = await r.pushManager.getSubscription();
      if (s && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey || []))) !== btoa(String.fromCharCode(...u8(key)))) { await s.unsubscribe(); s = null; }
      if (!s) try { s = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(key) }); }
        catch (e) { setOpen(1); if (!openMode()) { setOpen(0); throw e; } keepPush("1"); this.why = e; loop(); return "open"; } // tried again on every start
      const { error } = await sb.rpc("hz_push_save", { p: s.toJSON() }); if (error) throw fail(error);
      keepPush("1"); setOpen(0); return "on";
    },
    // on = allowed here, subscribed, and the server has just kept it
    async state() { if (!this.ok()) return "no"; if (Notification.permission === "denied") return "denied"; if (Notification.permission !== "granted") return "off";
      const s = await this.current().catch(() => null); if (!s) return openMode() ? "open" : "off"; const { error } = await sb.rpc("hz_push_save", { p: s.toJSON() }); return error ? "err" : "on"; },
    open: openMode,
    async show(title, body, c, tag) { const r = await navigator.serviceWorker.getRegistration(); if (r) await r.showNotification(title, { body, icon: "icons/icon-192.png", badge: "icons/badge-96.png", dir: "rtl", lang: "he", tag, data: { c: c || "" } }); },
    async off(signOut) { if (!signOut) { keepPush("0"); setOpen(0); } const s = await this.current(); if (s) { await sb.rpc("hz_push_drop", { p_endpoint: s.endpoint }); await s.unsubscribe(); } },
    // the phone may have been used by someone else before: make sure the device is registered to whoever is signed in
    async renew() { if (!this.ok() || Notification.permission !== "granted") return; const s = await this.current();
      if (s) { keepPush("1"); await sb.rpc("hz_push_save", { p: s.toJSON() }); } else if (wantPush()) await this.on(); },
    test: () => users("push_test")
  };
  /* ---------- fingerprint / face: locks the signed-in session on this device ---------- */
  const BK = "hatzavot-bio", rnd = n => crypto.getRandomValues(new Uint8Array(n)), b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const bio = {
    get() { try { return JSON.parse(localStorage.getItem(BK)); } catch (_) { return null; } },
    async ok() { try { return !!(window.PublicKeyCredential && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch (_) { return false; } },
    async on(me) {
      const c = await navigator.credentials.create({ publicKey: { challenge: rnd(32), rp: { id: location.hostname, name: "RayOps" }, user: { id: new TextEncoder().encode(me.id), name: me.login || me.name, displayName: me.name },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }], timeout: 60000, attestation: "none",
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "discouraged" } } });
      localStorage.setItem(BK, JSON.stringify({ uid: me.id, name: me.name, id: b64u(c.rawId) }));
    },
    async check() {
      const x = this.get(); if (!x) return false;
      const c = await navigator.credentials.get({ publicKey: { challenge: rnd(32), rpId: location.hostname, timeout: 60000, userVerification: "required", allowCredentials: [{ type: "public-key", id: u8(x.id), transports: ["internal"] }] } });
      return b64u(c.rawId) === x.id && !!(new Uint8Array(c.response.authenticatorData)[32] & 4); // bit 2 = the person was verified
    },
    off() { localStorage.removeItem(BK); }
  };
  /* ---------- faults: kept on the phone while there is no signal, sent with the next good answer ---------- */
  const EK = "hz_errq", errQ = () => { try { const a = JSON.parse(localStorage.getItem(EK)); return Array.isArray(a) ? a : []; } catch (_) { return []; } };
  let errBusy = false;
  async function flushErr() {
    if (errBusy) return; const q = errQ(); if (!q.length) return; errBusy = true;
    try { for (const x of q.slice(0, 10)) {
      const late = Date.now() - x.t > 60e3 ? " [" + new Date(x.t).toISOString().slice(0, 16) + "]" : "";
      const { error } = await sb.rpc("hz_log_error", { p_msg: (x.m + late).slice(0, 500), p_place: x.p, p_ver: x.v }); if (error) break;
      q.shift(); localStorage.setItem(EK, JSON.stringify(q));
    } } catch (_) {} finally { errBusy = false; }
  }
  function logError(msg, place, ver) {
    try { const q = errQ(); q.push({ t: Date.now(), m: String(msg || "").slice(0, 460), p: place || "", v: ver || "" }); localStorage.setItem(EK, JSON.stringify(q.slice(-20))); } catch (_) {}
    if (navigator.onLine !== false) flushErr();
  }
  // the tabs of the status workbook are kept apart from the documents: read only when needed, and only by the office
  const xrpc = async (n, p) => { const { data, error } = await sb.rpc("hz_xl_" + n, p); if (error) throw fail(error); return data; };
  const xl = { get: s => xrpc("get", { p_since: s || 0 }), edit: (id, c, was, v) => xrpc("edit", { p_id: id, p_col: c, p_was: was, p_val: v }), add: (t, v) => xrpc("add", { p_tab: t, p_vals: v }),
    del: (id, on) => xrpc("del", { p_id: id, p_on: on }), link: (id, c) => xrpc("link", { p_id: id, p_client: c }), solve: (id, c, ours) => xrpc("solve", { p_id: id, p_col: c, p_ours: ours }),
    move: id => xrpc("move", { p_id: id }), unmove: id => xrpc("unmove", { p_id: id }),
    history: t => xrpc("history", { p_tab: t }), editor: (u, on) => xrpc("editor", { p_user: u, p_on: !!on }),
    import: (t, title, cols, rows, gone, done) => xrpc("import", { p_tab: t, p_title: title, p_cols: cols, p_rows: rows, p_gone: gone, p_done: done }) };
  window.HZ = {
    xl, push, bio,
    db, assets, url, users, putFile, pull, prefetch, batch: write,
    bellUsers: async () => { const { data, error } = await sb.rpc("hz_bell_users"); if (error) throw fail(error); return Array.isArray(data) ? data : []; },
    async signIn(login, password) { const { error } = await sb.auth.signInWithPassword({ email: toEmail(login), password }); return error; },
    async signOut() { this.stop(); try { await push.off(true); } catch (_) {} try { await sb.auth.signOut({ scope: "local" }); } catch (_) {} },
    async hasSession() { const { data } = await sb.auth.getSession(); return !!(data && data.session); },
    async sessionUser() { const { data } = await sb.auth.getSession(); return data && data.session && data.session.user && data.session.user.id || null; },
    async me() { const { data, error } = await sb.rpc("hz_me"); if (error) throw fail(error); return data; },
    async names() { const { data } = await sb.rpc("hz_names"); return data || {}; },
    // a crash on this device is reported to the server (up to 30 an hour a person); the manager sees the last 50
    logError,
    async health() { const { data, error } = await sb.rpc("hz_health"); if (error) throw fail(error); return data; },
    async odState() { const { data, error } = await sb.rpc("hz_od_state"); if (error) throw fail(error); return data; },
    async docs(b) { const { data: s } = await sb.auth.getSession(), t = s && s.session && s.session.access_token;
      const r = await tfetch(CFG.url + "/functions/v1/rayops-docs", { method: "POST", headers: { "Content-Type": "application/json", apikey: CFG.key, Authorization: "Bearer " + t }, body: JSON.stringify(b) }); return r.json().catch(() => ({ ok: false, error: "server_" + r.status })); },
    async mailState() { const { data } = await sb.rpc("hz_mail_state"); return data; },
    async odLink() { const { data, error } = await sb.functions.invoke("onedrive-bridge", { body: { action: "link" } }); if (error) throw fail(error); return data; },
    async errorsRecent() { const { data, error } = await sb.rpc("hz_errors_recent"); if (error) throw fail(error); return data || []; },
    async setPassword(p) { const { error } = await sb.auth.updateUser({ password: p }); if (!error) await sb.rpc("hz_password_changed"); return error; },
    async start(denied) { onDenied = denied; live = true; loop(); await pull(); },
    stop() { live = false; clearTimeout(timer); docs.clear(); subs.clear(); urls.clear(); seq = 0; loaded = false; ahead = null; epoch++; fails = 0; }
  };
})();
