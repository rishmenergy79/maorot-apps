// onedrive-bridge — copies the files of the Maorot apps from Supabase Storage to
// the OneDrive of pv@menergy.co.il, with nobody signed in.
//
// Sign-in is OAuth 2.0 (authorization code + PKCE, delegated): PV approves once in
// a browser. Files.ReadWrite.AppFolder: only the app's own folder ("Apps/Maorot Files
// Bridge"), never PV's other files. Mail.Send: to send, not to read. Mail goes out only for
// the documents that rayops-docs put in hz_mail_queue.
//
//   POST {action:"link"}   a manager of RayOps; -> { url } good for one hour, one use
//   GET  ?go=<ticket>      sends the browser to Microsoft
//   GET  ?code=&state=     Microsoft's answer; keeps the refresh token, encrypted
//   POST x-hz-cron         pg_cron; sends waiting mail and copies one batch. {action:"mail"} = mail only
//
//   {action:"restore", names}  brings archived photos of a maintenance report back to the storage
//   {action:"purge", limit}    by hand only: removes old photo files whose copy in OneDrive was just checked again
//
// The regular run only ADDS copies.
// Deploy with "Verify JWT" off: every way in is checked here.
// Secret that Nadav sets himself in the dashboard: ONEDRIVE_CLIENT_SECRET.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const SECRET = (Deno.env.get("ONEDRIVE_CLIENT_SECRET") ?? "").trim();
const CLIENT = "d4d4408d-37f1-4397-b478-9a77819cb2e0"; // not secret
const TENANT = "9ba4263a-dca0-4fee-9814-2848345ecd30"; // not secret
const OWNER = "pv@menergy.co.il";
const SELF = `${URL_}/functions/v1/onedrive-bridge`;
const PAGE = "https://rishmenergy79.github.io/maorot-apps/hatzavot/onedrive.html";
const ORIGIN = "https://rishmenergy79.github.io";
const LOGIN = `https://login.microsoftonline.com/${TENANT}/oauth2/v2.0`;
const GRAPH = "https://graph.microsoft.com/v1.0";
const SCOPE = "Files.ReadWrite.AppFolder User.Read offline_access"; // the copies ask only for this, so they go on also when mail was not approved
const MAIL = "Mail.Send User.Read offline_access";
const HOUR = 3600_000;

const enc = new TextEncoder();
const b64 = (u: Uint8Array) => { let s = ""; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
const b64u = (u: Uint8Array) => b64(u).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const rnd = (n: number) => b64u(crypto.getRandomValues(new Uint8Array(n)));
const same = (a: string, b: string) => { let d = a.length ^ b.length; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i) || 0); return !d; };
const go = (url: string) => new Response(null, { status: 302, headers: { Location: url, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
const page = (r: string) => go(`${PAGE}#${r}`);
const cors = { "Access-Control-Allow-Origin": ORIGIN, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", Vary: "Origin" };
const out = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

// deno-lint-ignore no-explicit-any
type Db = any;
const cfg = {
  get: async (db: Db, key: string) => (await db.from("hz_config").select("value").eq("key", key).maybeSingle()).data?.value,
  set: async (db: Db, key: string, value: unknown) => { const { error } = await db.from("hz_config").upsert({ key, value }); if (error) throw new Error("db"); },
};

// the refresh token is kept encrypted with a key made from the client secret, so a
// copy of the database alone does not open the drive
async function aes() {
  const base = await crypto.subtle.importKey("raw", enc.encode(SECRET), "HKDF", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("maorot-onedrive"), info: enc.encode("refresh") }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}
async function seal(t: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return { iv: b64(iv), ct: b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aes(), enc.encode(t)))) };
}
const open = async (v: { iv: string; ct: string }) =>
  new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(v.iv) }, await aes(), unb64(v.ct)));

// Microsoft's file checksum. Byte i lands on bit (i*11)%160, so byte i and byte i+160
// meet in the same place and can be folded first.
export function quickXor(d: Uint8Array): string {
  const f = new Uint8Array(160), r = new Uint8Array(20);
  for (let i = 0, k = 0; i < d.length; i++) { f[k] ^= d[i]; if (++k === 160) k = 0; }
  for (let i = 0; i < 160; i++) {
    const bit = (i * 11) % 160, at = bit >> 3, sh = bit & 7, v = f[i] << sh;
    r[at] ^= v & 255; r[(at + 1) % 20] ^= v >> 8;
  }
  let n = d.length;
  for (let i = 12; i < 20; i++) { r[i] ^= n % 256; n = Math.floor(n / 256); }
  return b64(r);
}

const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "application/pdf": ".pdf" };
export function target(bucket: string, name: string, mime: string): string {
  const parts = name.split("/").map((p) => p.replace(/[\u0000-\u001f"*:<>?\\|#%]/g, "_").replace(/^[\s~]+|[\s.]+$/g, "_").slice(-120) || "_");
  if (EXT[mime] && !/\.[A-Za-z0-9]{2,5}$/.test(parts[parts.length - 1])) parts[parts.length - 1] += EXT[mime];
  let h = 0; for (const c of name) h = (Math.imul(h, 31) + c.charCodeAt(0)) >>> 0;
  const clean = parts.join("/"); // a name that had to change gets a tag, so two names cannot meet
  const plain = clean === name || clean === name + (EXT[mime] ?? "");
  if (!plain) parts[parts.length - 1] = h.toString(36) + "-" + parts[parts.length - 1];
  return [bucket, ...parts].map(encodeURIComponent).join("/");
}

async function token(form: Record<string, string>) {
  const r = await fetch(`${LOGIN}/token`, { method: "POST", signal: AbortSignal.timeout(20000),
    body: new URLSearchParams({ client_id: CLIENT, client_secret: SECRET, scope: SCOPE, ...form }) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, j };
}

async function trouble(db: Db, why: string) {
  await cfg.set(db, "od_status", { ok: false, why, at: Date.now() });
  await db.rpc("hz_od_alert", { p_why: why });
}

async function sendMail(db: Db) {
  if (!SECRET) return { sent: 0 };
  const kept = await cfg.get(db, "od_token");
  const { count } = await db.from("hz_mail_queue").select("id", { count: "exact", head: true }).is("sent_at", null);
  if (!count) return { sent: 0 };
  if (!kept?.mail) return { sent: 0, mail: "need_consent" };
  const { data: list } = await db.rpc("hz_mail_claim");
  if (!list?.length) return { sent: 0 };
  let sent = 0, at = "", why = "";
  try { const t = await token({ grant_type: "refresh_token", refresh_token: await open(kept), scope: MAIL }); if (t.ok) at = t.j.access_token; else why = "token:" + (t.j.error ?? t.status); } catch { why = "token"; }
  for (const m of list) {
    let err = why;
    if (at) try {
      const attachments = [];
      for (const f of m.files) {
        const got = await db.storage.from("hatzavot").download(f.id); if (got.error) throw new Error("read");
        attachments.push({ "@odata.type": "#microsoft.graph.fileAttachment", name: f.name, contentType: f.type, contentBytes: b64(new Uint8Array(await got.data.arrayBuffer())) });
      }
      const r = await fetch(`${GRAPH}/me/sendMail`, { method: "POST", headers: { Authorization: `Bearer ${at}`, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ message: { subject: m.subject, body: { contentType: "HTML", content: `<div dir="rtl" style="font-family:Arial,sans-serif;font-size:15px">${m.body.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>` }, toRecipients: m.rcpt.map((address: string) => ({ emailAddress: { address } })), ccRecipients: (m.cc ?? []).map((address: string) => ({ emailAddress: { address } })), attachments } }) });
      if (r.status !== 202) throw new Error("http_" + r.status);
    } catch (e) { err = String((e as Error)?.message ?? e).slice(0, 60); }
    await db.rpc("hz_mail_done", { p_id: m.id, p_err: err || null }); if (!err) sent++;
  }
  return { sent };
}

async function copyBatch(db: Db) {
  if (!SECRET) return { skipped: "no_secret" };
  const kept = await cfg.get(db, "od_token");
  if (!kept) return { skipped: "not_connected" };
  const { data: list, error } = await db.rpc("hz_od_claim");
  if (error) throw new Error("claim");
  if (!list?.length) return { copied: 0 };
  let copied = 0, failed = 0;
  try {
    let refresh = "";
    try { refresh = await open(kept); } catch { await trouble(db, "reconnect"); return { stopped: "reconnect" }; }
    const t = await token({ grant_type: "refresh_token", refresh_token: refresh });
    if (!t.ok) {
      // only a clear "no" means disconnected; a busy or broken service is tried again next time
      if (t.status === 400 || t.status === 401) await trouble(db, t.j.error === "invalid_client" ? "secret" : "reconnect");
      return { stopped: t.j.error ?? "token" };
    }
    if (t.j.refresh_token) await cfg.set(db, "od_token", { ...kept, ...(await seal(t.j.refresh_token)) });
    const auth = { Authorization: `Bearer ${t.j.access_token}` }, end = Date.now() + 90_000;
    for (const f of list) {
      if (Date.now() > end) break;
      let err = "";
      const done: Record<string, unknown> = {};
      try {
        const got = await db.storage.from(f.bucket).download(f.name);
        if (got.error) throw new Error("read");
        const bytes = new Uint8Array(await got.data.arrayBuffer());
        if (bytes.length !== Number(f.size)) throw new Error("size_source");
        const r = await fetch(`${GRAPH}/me/drive/special/approot:/${target(f.bucket, f.name, f.mime ?? "")}:/content?@microsoft.graph.conflictBehavior=replace`, {
          method: "PUT", headers: { ...auth, "Content-Type": f.mime || "application/octet-stream" }, body: bytes, signal: AbortSignal.timeout(60000) });
        if (r.status === 429 || r.status === 503) break; // asked to slow down: the rest waits for the next run
        if (r.status === 507) { await trouble(db, "full"); break; }
        if (!r.ok) throw new Error("http_" + r.status);
        let item = await r.json();
        if (!item.file?.hashes?.quickXorHash) {
          const g = await fetch(`${GRAPH}/me/drive/items/${item.id}?$select=id,size,file`, { headers: auth, signal: AbortSignal.timeout(20000) });
          if (g.ok) item = await g.json();
        }
        const want = quickXor(bytes);
        if (item.size !== bytes.length || item.file?.hashes?.quickXorHash !== want) throw new Error("verify");
        done.item = item.id; done.hash = want;
      } catch (e) { err = String((e as Error)?.message ?? e).slice(0, 60); }
      const { error: e2 } = await db.rpc("hz_od_done", { p_bucket: f.bucket, p_name: f.name, p_etag: f.etag, p_size: f.size, p_item: done.item ?? null, p_hash: done.hash ?? null, p_err: err || null });
      if (e2) throw new Error("done");
      if (err) failed++; else copied++;
    }
    if (copied) await cfg.set(db, "od_status", { ok: true, at: Date.now() });
    return { copied, failed };
  } finally { await db.rpc("hz_od_release"); }
}

async function access(db: Db) {
  const kept = await cfg.get(db, "od_token"); if (!kept || !SECRET) throw new Error("not_connected");
  const t = await token({ grant_type: "refresh_token", refresh_token: await open(kept) }); if (!t.ok) throw new Error("token");
  return { Authorization: `Bearer ${t.j.access_token}` };
}
const OLD = "maintenance-reports";

async function restore(db: Db, names: unknown) {
  const ask = (Array.isArray(names) ? names : []).filter((n) => typeof n === "string" && /^reports\/[A-Za-z0-9\/_.\-]+\.jpg$/.test(n)).slice(0, 400);
  const { data: list, error } = await db.rpc("hz_od_archived", { p_names: ask });
  if (error) throw new Error("list");
  if (!list?.length) return { restored: 0, left: 0 };
  const auth = await access(db), q = list.slice(), end = Date.now() + 45_000; let ok = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (q.length && Date.now() < end) {
      const f = q.shift();
      try {
        const g = await fetch(`${GRAPH}/me/drive/items/${encodeURIComponent(f.item)}/content`, { headers: auth, signal: AbortSignal.timeout(30000) });
        if (!g.ok) continue;
        const b = new Uint8Array(await g.arrayBuffer());
        if (b.length !== Number(f.size) || quickXor(b) !== f.hash) continue;
        const { error: e } = await db.storage.from(OLD).upload(f.name, b, { contentType: "image/jpeg", upsert: true });
        if (!e) ok++;
      } catch { /* counted as left */ }
    }
  }));
  return { restored: ok, left: list.length - ok };
}

async function purge(db: Db, limit: number) {
  const { data: list, error } = await db.rpc("hz_od_purgeable", { p_limit: Math.max(1, Math.min(400, limit || 1)) });
  if (error) throw new Error("list");
  if (!list?.length) return { removed: 0 };
  const auth = await access(db), good: string[] = [];
  for (let i = 0; i < list.length; i += 20) { // the copy is looked at again, now, before anything is removed
    const part = list.slice(i, i + 20);
    const r = await fetch(`${GRAPH}/$batch`, { method: "POST", headers: { ...auth, "Content-Type": "application/json" }, signal: AbortSignal.timeout(30000),
      body: JSON.stringify({ requests: part.map((f: { item: string }, n: number) => ({ id: String(n), method: "GET", url: `/me/drive/items/${f.item}?$select=id,size,file,deleted` })) }) });
    if (!r.ok) break;
    for (const a of (await r.json()).responses ?? []) {
      const f = part[Number(a.id)], b = a.body;
      if (a.status === 200 && f && !b.deleted && b.id === f.item && Number(b.size) === Number(f.size) && b.file?.hashes?.quickXorHash === f.hash) good.push(f.name);
    }
  }
  let removed = 0;
  for (let i = 0; i < good.length; i += 100) {
    const part = good.slice(i, i + 100), { error: e } = await db.storage.from(OLD).remove(part);
    if (e) break;
    removed += (await db.rpc("hz_od_freed", { p_names: part })).data ?? 0;
  }
  return { checked: list.length, good: good.length, removed };
}

export async function handle(req: Request): Promise<Response> {
  const db: Db = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });

  if (req.method === "GET") {
    const q = new URL(req.url).searchParams;
    if (q.get("go")) {
      const s = await cfg.get(db, "od_state");
      if (!s?.id || !same(s.id, q.get("go")!) || s.used || Date.now() - s.at > HOUR) return page("expired");
      const challenge = b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s.verifier))));
      return go(`${LOGIN}/authorize?` + new URLSearchParams({ client_id: CLIENT, response_type: "code", redirect_uri: SELF, response_mode: "query",
        scope: SCOPE + " Mail.Send", state: s.id, code_challenge: challenge, code_challenge_method: "S256", login_hint: OWNER }));
    }
    const s = await cfg.get(db, "od_state");
    if (!q.get("state") || !s?.id || !same(s.id, q.get("state")!) || s.used || Date.now() - s.at > HOUR) return page("expired");
    if (q.get("error")) return page(/consent|AADSTS90094|AADSTS65001/.test(q.get("error") + " " + q.get("error_description")) ? "consent" : "declined");
    if (!q.get("code")) return page("error");
    await cfg.set(db, "od_state", { ...s, used: true });
    const t = await token({ grant_type: "authorization_code", code: q.get("code")!, redirect_uri: SELF, code_verifier: s.verifier, scope: SCOPE + " Mail.Send" });
    if (!t.ok || !t.j.refresh_token) return page(t.j.error === "invalid_client" ? "secret" : "error");
    const auth = { Authorization: `Bearer ${t.j.access_token}` };
    const who = await fetch(`${GRAPH}/me?$select=userPrincipalName`, { headers: auth, signal: AbortSignal.timeout(20000) }).then((r) => r.json()).catch(() => ({}));
    if (String(who.userPrincipalName ?? "").toLowerCase() !== OWNER) return page("wrong");
    const root = await fetch(`${GRAPH}/me/drive/special/approot`, { headers: auth, signal: AbortSignal.timeout(20000) });
    if (!root.ok) return page("folder");
    await cfg.set(db, "od_token", { ...(await seal(t.j.refresh_token)), by: OWNER, at: Date.now(), mail: /Mail\.Send/i.test(String(t.j.scope ?? "")) });
    await cfg.set(db, "od_status", { ok: true, at: Date.now() });
    return page("ok");
  }

  if (req.method !== "POST") return out(405, { ok: false });
  const cron = req.headers.get("x-hz-cron");
  if (cron) {
    const want = String((await cfg.get(db, "cron")) ?? "");
    if (want.length < 32 || !same(want, cron)) return out(401, { ok: false });
    const job = await req.json().catch(() => ({}));
    try {
      if (job.action === "restore") return out(200, { ok: true, ...(await restore(db, job.names)) });
      if (job.action === "purge") return out(200, { ok: true, ...(await purge(db, Number(job.limit))) });
    } catch (e) { return out(500, { ok: false, error: String((e as Error)?.message).slice(0, 40) }); }
    let mail = {}; try { mail = await sendMail(db); } catch { /* the copies do not wait for the mail */ }
    if (job.action === "mail") return out(200, { ok: true, ...mail });
    try { return out(200, { ok: true, ...mail, ...(await copyBatch(db)) }); } catch (e) { return out(500, { ok: false, error: String((e as Error)?.message).slice(0, 40) }); }
  }
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = jwt ? await createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(jwt) : { data: null };
  if (!who?.user) return out(401, { ok: false, error: "not_signed_in" });
  const { data: me } = await db.from("hz_users").select("role, active, must_change").eq("user_id", who.user.id).maybeSingle();
  if (!me?.active || me.must_change || me.role !== "manager") return out(403, { ok: false, error: "not_allowed" });
  const b = await req.json().catch(() => ({}));
  if (b.action !== "link") return out(400, { ok: false, error: "bad_request" });
  if (!SECRET) return out(200, { ok: false, error: "no_secret" });
  const id = rnd(32);
  await cfg.set(db, "od_state", { id, verifier: rnd(48), at: Date.now() });
  return out(200, { ok: true, url: `${SELF}?go=${id}` });
}

Deno.serve(handle);
