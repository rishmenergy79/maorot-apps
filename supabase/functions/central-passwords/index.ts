// central-passwords — one place to reset a password in any Maorot app.
//
// The SAME file is deployed to two projects:
//   yajugfebxmehsiegoutp (home)  RayOps, taom, Off Grid, tasks, maintenance, tofes, borer, ATA
//   gpbzqmcexkikozevnvob         SightX, Permito
// Deploy with "Verify JWT" OFF: the caller always holds a HOME session, which the
// second project's gateway cannot check. The check is done here, on every call:
//   1. the token is a live session in the home project,
//   2. it belongs to the owner's account (OWNER),
//   3. the owner typed the password in the last 30 minutes (a stolen or old app
//      session is not enough).
//   4. the numeric code was entered (a short-lived "pin" token, checked by the home project).
// No shared secret between the projects, and no password is stored, logged or returned.
//
// Before sign-in, home project only (tries are limited in the database):
//   { action: "pin_check", code }      -> { ok, setup, pin }   setup = first code, must choose a permanent one
//   { action: "pin_set", pin, code }   -> { ok, pin }
//   { action: "pin_ok", pin }          -> { ok }               used by the second project
// POST { action: "list", pin }                      -> { ok, users }
// POST { action: "reset", pin, app, id, password }  -> { ok, forced }  forced = must pick a personal password

import { createClient } from "npm:@supabase/supabase-js@2";
import { randomBytes, scrypt, createHash } from "node:crypto";
import { Buffer } from "node:buffer";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const HOME = Deno.env.get("CP_HOME_URL") ?? "https://yajugfebxmehsiegoutp.supabase.co";
const HOME_KEY = "sb_publishable_ciuOALr09HjUe1MnIQn3OA_XV6bQiPc"; // public by design
const HOME_FN = Deno.env.get("CP_HOME_FN") ?? HOME + "/functions/v1/central-passwords";
const ATA = Deno.env.get("CP_ATA_URL") ?? "https://ata-gamba.netlify.app/api";
const ORIGIN = Deno.env.get("CP_ORIGIN") ?? "https://rishmenergy79.github.io";
const OWNER = "pv@menergy.co.il";
const FRESH_MS = 30 * 60_000;
type Row = { app: string; id: string; uid: string | null; login: string; name: string | null; role: string; active: boolean };

const db = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });

function reply(req: Request, status: number, body: unknown): Response {
  const h: Record<string, string> = { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Origin" };
  if (req.headers.get("Origin") === ORIGIN) {
    h["Access-Control-Allow-Origin"] = ORIGIN;
    h["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    h["Access-Control-Allow-Headers"] = "authorization, apikey, content-type";
  }
  return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: h });
}

let ownerId = ""; // filled by gate(); there is only one owner

// "" when allowed, otherwise the reason
async function gate(token: string): Promise<string> {
  if (!token) return "not_signed_in";
  const r = await fetch(HOME + "/auth/v1/user", { headers: { apikey: HOME_KEY, Authorization: "Bearer " + token }, signal: AbortSignal.timeout(10_000) });
  if (!r.ok) return "not_signed_in";
  const u = await r.json();
  if (String(u.email ?? "").toLowerCase() !== OWNER || !u.email_confirmed_at) return "not_allowed";
  ownerId = u.id;
  // the token was verified by the call above, so its payload can be read
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString("utf8"));
    const at = Math.max(0, ...(p.amr ?? []).filter((a: { method: string }) => a.method === "password").map((a: { timestamp: number }) => a.timestamp));
    if (Date.now() - at * 1000 > FRESH_MS) return "stale";
  } catch { return "stale"; }
  return "";
}

async function pinOk(pin: string): Promise<boolean> {
  if (!/^[0-9a-f]{64}$/.test(pin)) return false;
  if (URL_ === HOME) return await rpc("cp_pin_ok", { p_token: pin }) === true;
  const r = await fetch(HOME_FN, { method: "POST", headers: { "Content-Type": "application/json", apikey: HOME_KEY },
    body: JSON.stringify({ action: "pin_ok", pin }), signal: AbortSignal.timeout(10_000) });
  return r.ok && (await r.json()).ok === true;
}

async function rpc(fn: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(fn + ": " + error.message);
  return data;
}

// the format the borer server writes (ha-borer/netlify/functions/api.js)
const borerHash = (pass: string) => new Promise<string>((res, rej) => {
  const salt = randomBytes(16);
  scrypt(pass, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) =>
    e ? rej(e) : res(["scrypt", 32768, 8, 1, salt.toString("base64"), k!.toString("base64")].join("$")));
});

// ATA's server is not in our repos. Its stored format is taken from the borer, which
// was derived from it, so the new password is proved by a real sign-in; if that
// fails the old one is put back and nothing has changed for the user.
async function resetAta(id: string, password: string) {
  const hash = createHash("sha256").update(id + ":" + password, "utf8").digest("hex");
  const old = await rpc("cp_set", { p_app: "ata", p_id: id, p_password: null, p_hash: hash });
  let ok = false;
  try {
    const r = await fetch(ATA + "/login", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ user: id, pass: password, teamCode: "" }), signal: AbortSignal.timeout(15_000) });
    ok = r.ok && !!(await r.json()).token;
  } catch { ok = false; }
  await rpc("cp_ata_finish", { p_id: id, p_ok: ok, p_old: old, p_new: hash });
  if (!ok) throw new Error("ata_check_failed");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return reply(req, 204, null);
  const bad = (status: number, error: string) => reply(req, status, { ok: false, error });
  if (req.method !== "POST") return bad(405, "method_not_allowed");
  try {
    let b: Record<string, unknown>;
    try { b = await req.json(); } catch { return bad(400, "bad_request"); }
    const pin = String(b.pin ?? "").slice(0, 64), code = String(b.code ?? "").slice(0, 20);
    if (URL_ === HOME && (b.action === "pin_check" || b.action === "pin_set")) {
      const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "?").trim().slice(0, 64);
      const x = b.action === "pin_check" ? await rpc("cp_pin_check", { p_pin: code, p_ip: ip }) : await rpc("cp_pin_set", { p_token: pin, p_new: code });
      return x.ok ? reply(req, 200, x) : bad(x.error === "pin_locked" ? 429 : 403, x.error);
    }
    if (!(await pinOk(pin))) return bad(401, "pin_expired");
    if (b.action === "pin_ok") return reply(req, 200, { ok: true });
    const why = await gate((req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, ""));
    if (why) return bad(why === "not_allowed" ? 403 : 401, why);
    const users = await rpc("cp_list") as Row[];
    if (b.action === "list") return reply(req, 200, { ok: true, users });
    if (b.action !== "reset") return bad(400, "bad_request");

    const password = String(b.password ?? "");
    if (password.length < 8 || password.length > 72) return bad(400, "weak_password");
    const t = users.find((u) => u.app === b.app && u.id === b.id);
    if (!t) return bad(404, "not_found");
    if (!t.active) return bad(400, "inactive");
    if (URL_ === HOME && t.uid === ownerId) return bad(400, "self");

    const log = (result: string) => db.from("cp_log").insert({ actor: OWNER, app: t.app, target: t.login, result });
    // no trace, no reset
    const { error: logErr } = await log("started");
    if (logErr) return bad(500, "log_failed");
    let forced = false;
    try {
      if (t.uid) {
        const { error } = await db.auth.admin.updateUserById(t.uid, { password });
        if (error) throw new Error("auth: " + error.message);
        // the password is already replaced here, so a failure below is reported apart
        try { forced = !!(await rpc("cp_after_auth", { p_uid: t.uid })); }
        catch (e) { console.error(e); await log("done, sign-out failed"); return reply(req, 200, { ok: true, forced: false, partial: true }); }
      } else if (t.app === "ata") { await resetAta(t.id, password); forced = true; }
      else await rpc("cp_set", { p_app: t.app, p_id: t.id, p_password: t.app === "borer" ? null : password, p_hash: t.app === "borer" ? await borerHash(password) : null });
    } catch (e) {
      console.error(e); await log("failed");
      return bad(500, (e as Error).message === "ata_check_failed" ? "ata_check_failed" : "reset_failed");
    }
    await log("done");
    return reply(req, 200, { ok: true, forced });
  } catch (e) { console.error(e); return bad(500, "server_error"); }
});
