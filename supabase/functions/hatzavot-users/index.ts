// hatzavot-users — user management for "הצבות וכניסה לפרויקט".
//
// Only a manager (public.hz_users.role = 'manager', active) may call it. It uses the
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
  const { data: me } = await db.from("hz_users").select("role, active").eq("user_id", who.user.id).maybeSingle();
  if (!me || !me.active || me.role !== "manager") return bad("not_allowed", 403);

  let b: Record<string, unknown>;
  try { b = await req.json(); } catch { return bad("bad_request"); }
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
