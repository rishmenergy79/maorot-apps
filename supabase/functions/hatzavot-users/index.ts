// hatzavot-users — user management for "הצבות וכניסה לפרויקט".
//
// Managing users is for a manager only (public.hz_users.role = 'manager', active).
// Any active user may use the push actions:
// The office may also ring Nadav about an installation's operations note:
//   ops_bell { install, added } -> { mail, push }   mail goes only to settings/main.nadavEmail
//   Sender: the company Gmail (secret GMAIL_APP_PASSWORD), otherwise Resend (RESEND_API_KEY).
//   push_key -> { key }   push_flush (sends what is waiting)   push_test (to himself)
// It uses the
// service role key, which Supabase puts in every Edge Function's environment.
//
// POST { action, ... } with Authorization: Bearer <session>
//   list                                          -> { users }
//   add          { login, name, role, contractor, password }
//   update       { user_id, name, role, contractor, active }
//   set_password { user_id, password, shared_ok }
//   remove       { user_id }   takes the person off this app; the account stays
// A login without "@" is a user name, kept as <name>@hatzavot.invalid, so field
// staff and contractors do not need a mailbox.
// Accounts in this project are shared with the other Maorot apps: changing the
// password of an account that this app did not create needs shared_ok = true.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ORIGINS = (Deno.env.get("HATZAVOT_ALLOWED_ORIGINS") ?? "https://rishmenergy79.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);
const ROLES = ["manager", "office", "viewer", "field", "contractor"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function headers(req: Request): Headers {
  const h = new Headers({ "Vary": "Origin", "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  const o = req.headers.get("Origin") ?? "";
  if (ORIGINS.includes(o)) {
    h.set("Access-Control-Allow-Origin", o);
    h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    h.set("Access-Control-Allow-Headers", "authorization, apikey, content-type, x-client-info");
  }
  return h;
}
const out = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: headers(req) });
const toEmail = (login: string) => login.includes("@") ? login : `${login}@hatzavot.invalid`;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: headers(req) });
  const bad = (error: string, status = 400) => out(req, status, { ok: false, error });
  if (req.method !== "POST") return bad("method_not_allowed", 405);
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!token) return bad("not_signed_in", 401);
  const auth = createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: who, error: whoErr } = await auth.auth.getUser(token);
  if (whoErr || !who?.user) return bad("not_signed_in", 401);
  const db = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: me } = await db.from("hz_users").select("role, active, display_name").eq("user_id", who.user.id).maybeSingle();
  if (!me || !me.active) return bad("not_allowed", 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return bad("bad_request"); }
  if (b.action === "push_key") return out(req, 200, { ok: true, key: (await vapid(db)).pub });
  if (b.action === "push_flush") {
    const { data, error } = await db.rpc("hz_push_claim");
    if (error) return bad("db", 500);
    return out(req, 200, { ok: true, sent: await sendAll(db, data ?? []) });
  }
  if (b.action === "push_test") {
    const { data } = await db.from("hz_push_subs").select("*").eq("user_id", who.user.id);
    const msgs = (data ?? []).map((x: Msg) => ({ ...x, title: "הצבות וכניסה לפרויקט", body: "ההתראות במכשיר הזה פועלות", client_id: null }));
    return out(req, 200, { ok: true, sent: await sendAll(db, msgs) });
  }
  if (b.action === "ops_bell") {
    if (me.role !== "manager" && me.role !== "office") return bad("not_allowed", 403);
    return await opsBell(db, req, String(me.display_name ?? ""), String(b.install ?? ""), String(b.added ?? "").trim().slice(0, 2000));
  }
  if (me.role !== "manager") return bad("not_allowed", 403);
  const s = (k: string, max: number) => String(b[k] ?? "").trim().slice(0, max);
  const role = s("role", 20), name = s("name", 80), contractor = s("contractor", 80);
  const password = String(b.password ?? "");
  const id = s("user_id", 40);
  if (b.action !== "list" && b.action !== "add" && !UUID.test(id)) return bad("bad_request");

  if (b.action === "list") {
    const { data, error } = await db.from("hz_users").select("*").order("created_at");
    return error ? bad("db", 500) : out(req, 200, { ok: true, users: data });
  }

  if (b.action === "add") {
    const login = s("login", 120).toLowerCase();
    if (!/^[a-z0-9][a-z0-9._-]{1,40}$/.test(login) && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(login)) return bad("bad_login");
    if (!ROLES.includes(role) || !name || (role === "contractor" && !contractor)) return bad("bad_request");
    const email = toEmail(login);
    // an account that already exists in the project is used as it is, with its own password
    let uid = "", existing = false;
    if (password.length < 8) {
      // without a password we can only attach an account that already exists
      uid = await findUser(db, email);
      if (!uid) return bad("weak_password");
      existing = true;
    } else {
      const c = await db.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { name } });
      if (c.data?.user) uid = c.data.user.id;
      else {
        uid = await findUser(db, email);
        if (!uid) return bad("create_failed: " + (c.error?.message ?? ""), 400);
        existing = true;
      }
    }
    const { data: had } = await db.from("hz_users").select("user_id").eq("user_id", uid).maybeSingle();
    if (had) return bad("already_exists");
    const ins = await db.from("hz_users").insert({ user_id: uid, login, display_name: name, role, contractor, created_here: !existing, must_change: !existing });
    if (ins.error) return bad("db", 500);
    return out(req, 200, { ok: true, user_id: uid, existing });
  }

  // a manager cannot lock himself out
  const self = id === who.user.id;
  if (b.action === "update") {
    const active = b.active !== false;
    if (!ROLES.includes(role) || !name || (role === "contractor" && !contractor)) return bad("bad_request");
    if (self && (role !== "manager" || !active)) return bad("self");
    const { error } = await db.from("hz_users").update({ display_name: name, role, contractor, active }).eq("user_id", id);
    return error ? bad("db", 500) : out(req, 200, { ok: true });
  }
  if (b.action === "remove") {
    if (self) return bad("self");
    const { error } = await db.from("hz_users").delete().eq("user_id", id);
    return error ? bad("db", 500) : out(req, 200, { ok: true });
  }
  if (b.action === "set_password") {
    if (password.length < 8) return bad("weak_password");
    const { data: u } = await db.from("hz_users").select("created_here").eq("user_id", id).maybeSingle();
    if (!u) return bad("not_found", 404);
    if (!u.created_here && b.shared_ok !== true) return bad("shared_account");
    const { error } = await db.auth.admin.updateUserById(id, { password });
    if (error) return bad("password_failed: " + error.message);
    if (!self) await db.from("hz_users").update({ must_change: true }).eq("user_id", id);
    return out(req, 200, { ok: true });
  }
  return bad("bad_request");
});

async function findUser(db: ReturnType<typeof createClient>, email: string): Promise<string> {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 200 });
    if (error || !data) return "";
    const u = data.users.find((x) => (x.email ?? "").toLowerCase() === email);
    if (u) return u.id;
    if (data.users.length < 200) return "";
  }
  return "";
}

// ---------------------------------------------------------------- bell: operations note to Nadav
const BELL_TO = Deno.env.get("HATZAVOT_BELL_TO") ?? "rishmenergy79@gmail.com";
const GMAIL_USER = Deno.env.get("OFFGRID_GMAIL_USER") ?? "rishmenergy79@gmail.com";
const APP = "https://rishmenergy79.github.io/maorot-apps/hatzavot/";
const ST: Record<string, string> = { planned: "מתוכנן", ready: "מוכנות כספית / הוזמן ציוד", approved: "מאושרת לביצוע",
  inprogress: "בתהליך התקנה", done: "התקנה הסתיימה", nofunding: "אין מימון" };
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const line = (s: unknown) => String(s ?? "").replace(/[\r\n]+/g, " ").trim();

async function sendMail(to: string, subject: string, html: string): Promise<boolean> {
  const name = "אפליקציית הצבות – מאורות", pass = (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s+/g, "");
  try {
    if (pass) {
      const { default: nodemailer } = await import("npm:nodemailer@6.9.16");
      await nodemailer.createTransport({ host: "smtp.gmail.com", port: 465, secure: true, auth: { user: GMAIL_USER, pass },
        connectionTimeout: 15000, socketTimeout: 30000 }).sendMail({ from: { name, address: GMAIL_USER }, to, subject, html });
      return true;
    }
    const key = Deno.env.get("RESEND_API_KEY");
    if (!key) { console.error("ops_bell: no mail sender"); return false; }
    const res = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(30000),
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: `${name} <${Deno.env.get("OFFGRID_FROM_EMAIL") ?? "onboarding@resend.dev"}>`, to: [to], subject, html }) });
    if (!res.ok) console.error("ops_bell mail", res.status, (await res.text()).slice(0, 300));
    return res.ok;
  } catch (e) { console.error("ops_bell mail", String(e).slice(0, 300)); return false; }
}

async function opsBell(db: ReturnType<typeof createClient>, req: Request, by: string, id: string, added: string): Promise<Response> {
  const bad = (error: string, status = 400) => out(req, status, { ok: false, error });
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(id) || !added) return bad("bad_request");
  const { data: d } = await db.from("hz_docs").select("data, deleted").eq("path", "installs/" + id).maybeSingle();
  if (!d || d.deleted) return bad("not_found", 404);
  const { data: s } = await db.from("hz_docs").select("data").eq("path", "settings/main").maybeSingle();
  const i = d.data ?? {}, cfg = String(s?.data?.nadavEmail ?? "").trim();
  const to = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(cfg) ? cfg : BELL_TO;
  const date = /^\d{4}-\d\d-\d\d$/.test(i.date ?? "") ? i.date.split("-").reverse().join(".") : "לא נקבע";
  const link = APP + (i.clientId ? "?c=" + encodeURIComponent(i.clientId) : "");
  const row = (k: string, v: unknown) => `<tr><td style="padding:3px 0 3px 14px;color:#64748b">${k}</td><td style="padding:3px 0"><b>${esc(v || "—")}</b></td></tr>`;
  const html = `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px;color:#14213d;text-align:right">
<h2 style="margin:0 0 10px;font-size:19px">הערת תפעול – ${esc(i.name)}</h2>
<div style="background:#fff7e6;border-right:5px solid #f7941d;padding:10px 14px;white-space:pre-wrap;font-size:16px">${esc(added)}</div>
<table style="margin:12px 0;border-collapse:collapse">${row("שלח", by)}${row("סטטוס", ST[i.status] ?? ST.planned)}${row("תאריך התקנה", date)}${row("מתקין", i.installer)}</table>
<p style="margin:0 0 4px;color:#64748b">ההערה המלאה:</p><div style="white-space:pre-wrap">${esc(i.opsNotes)}</div>
<p style="margin-top:16px"><a href="${esc(link)}">פתיחת האפליקציה</a></p></div>`;
  const push = async () => {
    const { data: u } = await db.from("hz_users").select("user_id").eq("active", true).eq("role", "manager").like("display_name", "נדב%");
    if (!u?.length) return 0;
    const { data: subs } = await db.from("hz_push_subs").select("*").in("user_id", u.map((x) => x.user_id));
    return await sendAll(db, (subs ?? []).map((x: Msg) => ({ ...x, title: "הערת תפעול – " + line(i.name).slice(0, 80), body: line(added).slice(0, 180), client_id: i.clientId ?? null })));
  };
  const [mail, pushed] = await Promise.all([sendMail(to, "הערת תפעול – " + line(i.name).slice(0, 120), html), push().catch(() => 0)]);
  return out(req, 200, { ok: true, mail, push: pushed });
}

// ---------------------------------------------------------------- web push
// Standard Web Push (RFC 8291 / 8292) with WebCrypto, no library. The key pair is
// made here on first use and kept in hz_config, which only the service role can read.
type Msg = { endpoint: string; p256dh: string; auth: string; title: string; body: string; client_id: string | null };
const PUSH_HOSTS = (Deno.env.get("HATZAVOT_PUSH_HOSTS") ??
  "fcm.googleapis.com,push.services.mozilla.com,notify.windows.com,push.apple.com").split(",");
const enc = new TextEncoder();
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const cat = (...a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const hmac = async (key: Uint8Array, data: Uint8Array) =>
  new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));

async function vapid(db: ReturnType<typeof createClient>): Promise<{ pub: string; jwk: JsonWebKey }> {
  const read = async () => (await db.from("hz_config").select("value").eq("key", "vapid").maybeSingle()).data?.value;
  const had = await read();
  if (had) return had;
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const value = { pub: b64(new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey))), jwk: await crypto.subtle.exportKey("jwk", k.privateKey) };
  await db.from("hz_config").insert({ key: "vapid", value }); // a parallel first call loses here and reads the winner's key
  return (await read()) ?? value;
}

async function encrypt(text: string, p256dh: string, auth: string): Promise<Uint8Array> {
  const ua = unb64(p256dh), salt = crypto.getRandomValues(new Uint8Array(16));
  const eph = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]) as CryptoKeyPair;
  const as = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const peer = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: peer }, eph.privateKey, 256));
  const one = new Uint8Array([1]);
  const ikm = await hmac(await hmac(unb64(auth), shared), cat(enc.encode("WebPush: info\0"), ua, as, one));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, cat(enc.encode("Content-Encoding: aes128gcm\0"), one))).slice(0, 16);
  const nonce = (await hmac(prk, cat(enc.encode("Content-Encoding: nonce\0"), one))).slice(0, 12);
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, cat(enc.encode(text), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, as.length]), as, ct);
}

async function sendAll(db: ReturnType<typeof createClient>, msgs: Msg[]): Promise<number> {
  if (!msgs.length) return 0;
  const v = await vapid(db);
  const sign = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const res = await Promise.all(msgs.map(async (m) => {
    try {
      const u = new URL(m.endpoint);
      if (!PUSH_HOSTS.some((h) => u.host === h || u.host.endsWith("." + h))) return false; // only real push services
      const head = b64(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" }))) + "." +
        b64(enc.encode(JSON.stringify({ aud: u.origin, exp: Math.floor(Date.now() / 1000) + 43200, sub: "mailto:pv@menergy.co.il" })));
      const sig = b64(new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, sign, enc.encode(head))));
      const body = await encrypt(JSON.stringify({ title: m.title, body: m.body, c: m.client_id }), m.p256dh, m.auth);
      const r = await fetch(m.endpoint, { method: "POST", body, signal: AbortSignal.timeout(10000),
        headers: { "Content-Type": "application/octet-stream", "Content-Encoding": "aes128gcm", TTL: "86400", Urgency: "high", Authorization: `vapid t=${head}.${sig}, k=${v.pub}` } });
      if (r.status === 404 || r.status === 410) await db.from("hz_push_subs").delete().eq("endpoint", m.endpoint);
      return r.ok;
    } catch { return false; }
  }));
  return res.filter(Boolean).length;
}
