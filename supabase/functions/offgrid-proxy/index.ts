// offgrid-proxy — server-side gate in front of the Off Grid inspection form's
// Power Automate flows.
//
// The signed Power Automate URLs used to live in the public pages
// (off-grid/index.html, off-grid/reports_log.html). They now live only in
// these Edge Function secrets:
//   OFFGRID_SUBMIT_URL   POST flow that turns the report into a PDF and mails it
//   OFFGRID_LIST_URL     GET  flow that returns the report log (JSON array)
//   OFFGRID_DELETE_URL   GET  flow that deletes one report (&id=...&fileId=...)
// Optional:
//   OFFGRID_RECIPIENTS       ';'-separated report recipients (server decides, the
//                            client cannot choose where mail goes)
//   OFFGRID_ALLOWED_ORIGINS  ','-separated browser origins allowed by CORS
//
// Every call needs a valid Supabase user session (Authorization: Bearer <jwt>)
// and the user must be listed in public.offgrid_users. "delete" also needs
// offgrid_users.is_admin = true.
//
// User management ("users_*" actions) is for the owner only
// (offgrid_users.is_owner = true). It uses the service role key, which Supabase
// puts in every Edge Function's environment. The project has no mail server,
// so invitations are not emailed: the function returns a one-time join link
// (Supabase invite or recovery link) and the owner sends it himself.
//   users_list                          -> { users: [...] }
//   users_add     { email, name, is_admin } -> { user_id, link, existing }
//   users_link    { user_id }           -> { link }   (new join / reset link)
//   users_set_admin { user_id, is_admin }
//   users_remove  { user_id }           (removes from the allowlist only; the
//                                        sign-in account is shared with other
//                                        apps in this project and is kept)
// Optional: OFFGRID_APP_URL, where join links land (default below). It must
// be in Auth > URL Configuration > Redirect URLs.
//
// Request:  POST { "action": "whoami" | "submit" | "list" | "delete" | "users_*", ... }
//   submit: { "report": { subject, filename, project, date, inspector, verdict, html } }
//   delete: { "id": string, "fileId": string }
// Response: JSON { ok: boolean, ... }. Upstream (Power Automate) success keeps
// its 2xx status; upstream failure is returned as 502 with "upstream_status".

import { createClient } from "npm:@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const APP_URL = Deno.env.get("OFFGRID_APP_URL") ??
  "https://rishmenergy79.github.io/maorot-apps/off-grid/";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ALLOWED_ORIGINS = (Deno.env.get("OFFGRID_ALLOWED_ORIGINS") ??
  "https://rishmenergy79.github.io")
  .split(",").map((s) => s.trim()).filter(Boolean);

// Same three addresses the form has always used.
const RECIPIENTS = Deno.env.get("OFFGRID_RECIPIENTS") ??
  "dror@menergy.co.il;eng@menergy.co.il;Tiful@menergy.co.il";

const MAX_BODY_BYTES = 30 * 1024 * 1024; // reports carry base64 photos
const SUBMIT_TIMEOUT_MS = 120_000;
const OTHER_TIMEOUT_MS = 30_000;

function corsHeaders(req: Request): Headers {
  const h = new Headers({ "Vary": "Origin" });
  const origin = req.headers.get("Origin") ?? "";
  if (ALLOWED_ORIGINS.includes(origin)) {
    h.set("Access-Control-Allow-Origin", origin);
    h.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    h.set(
      "Access-Control-Allow-Headers",
      "authorization, apikey, content-type, x-client-info",
    );
    h.set("Access-Control-Max-Age", "86400");
  }
  return h;
}

function json(req: Request, status: number, body: unknown): Response {
  const h = corsHeaders(req);
  h.set("Content-Type", "application/json; charset=utf-8");
  h.set("Cache-Control", "no-store");
  return new Response(JSON.stringify(body), { status, headers: h });
}

// A 2xx from the flow is passed through, except 204/205 which cannot carry
// the JSON body the page reads.
function okStatus(s: number): number {
  return s === 204 || s === 205 ? 200 : s;
}

function str(v: unknown, max: number): string {
  return String(v ?? "").slice(0, max);
}

// Service-role client, used only by the owner's user-management actions.
function adminClient() {
  return createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

// A one-time link that lets the person set their own password.
// New address: invite link (creates the sign-in account). Existing account:
// password-reset link. Nothing is emailed.
async function joinLink(
  admin: ReturnType<typeof adminClient>,
  email: string,
): Promise<{ link: string; userId: string; existing: boolean }> {
  const inv = await admin.auth.admin.generateLink({
    type: "invite",
    email,
    options: { redirectTo: APP_URL },
  });
  if (!inv.error && inv.data?.properties?.action_link && inv.data.user) {
    return { link: inv.data.properties.action_link, userId: inv.data.user.id, existing: false };
  }
  const rec = await admin.auth.admin.generateLink({
    type: "recovery",
    email,
    options: { redirectTo: APP_URL },
  });
  if (rec.error || !rec.data?.properties?.action_link || !rec.data.user) {
    throw new Error("link_failed: " + (rec.error?.message ?? inv.error?.message ?? "unknown"));
  }
  return { link: rec.data.properties.action_link, userId: rec.data.user.id, existing: true };
}

async function upstream(
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<{ status: number; ok: boolean; text: string }> {
  const res = await fetch(url, {
    ...init,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text().catch(() => "");
  return { status: res.status, ok: res.ok, text };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  const origin = req.headers.get("Origin");
  if (origin && !ALLOWED_ORIGINS.includes(origin)) {
    return json(req, 403, { ok: false, error: "origin_not_allowed" });
  }
  if (req.method !== "POST") {
    return json(req, 405, { ok: false, error: "method_not_allowed" });
  }
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    return json(req, 500, { ok: false, error: "not_configured" });
  }

  // ---- 1. Who is calling? (real server-side check of the session) ----
  const authHeader = req.headers.get("Authorization") ?? "";
  const m = authHeader.match(/^Bearer\s+(\S+)$/i);
  if (!m) return json(req, 401, { ok: false, error: "not_signed_in" });

  const supa = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userErr } = await supa.auth.getUser(m[1]);
  const user = userData?.user;
  if (userErr || !user) {
    return json(req, 401, { ok: false, error: "not_signed_in" });
  }

  // ---- 2. Is this user on the Off Grid allowlist? ----
  // Read with the caller's own token: RLS on offgrid_users lets a user see
  // only their own row, so no service-role key is needed here.
  const { data: member, error: memberErr } = await supa
    .from("offgrid_users")
    .select("is_admin, is_owner, display_name")
    .eq("user_id", user.id)
    .maybeSingle();
  if (memberErr) {
    console.error("offgrid_users lookup failed", memberErr.message);
    return json(req, 500, { ok: false, error: "allowlist_unavailable" });
  }
  if (!member) return json(req, 403, { ok: false, error: "not_allowed" });
  const isAdmin = member.is_admin === true;
  const isOwner = member.is_owner === true;

  // ---- 3. Parse the request ----
  const len = Number(req.headers.get("Content-Length") ?? "0");
  if (len > MAX_BODY_BYTES) {
    return json(req, 413, { ok: false, error: "too_large" });
  }
  let body: Record<string, unknown>;
  try {
    const raw = await req.text();
    if (raw.length > MAX_BODY_BYTES) {
      return json(req, 413, { ok: false, error: "too_large" });
    }
    body = JSON.parse(raw);
    if (!body || typeof body !== "object") throw new Error("not an object");
  } catch {
    return json(req, 400, { ok: false, error: "bad_request" });
  }
  const action = String(body.action ?? "");
  const log = (ok: boolean, extra: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ fn: "offgrid-proxy", action, user: user.id, ok, ...extra }));

  try {
    switch (action) {
      case "whoami": {
        return json(req, 200, {
          ok: true,
          email: user.email ?? "",
          display_name: member.display_name ?? "",
          is_admin: isAdmin,
          is_owner: isOwner,
        });
      }

      case "submit": {
        const url = Deno.env.get("OFFGRID_SUBMIT_URL");
        if (!url) return json(req, 500, { ok: false, error: "not_configured" });
        const r = (body.report ?? {}) as Record<string, unknown>;
        if (typeof r !== "object" || typeof r.html !== "string" || !r.html) {
          return json(req, 400, { ok: false, error: "bad_report" });
        }
        // Only known fields go to the flow. Recipients are decided here,
        // never by the browser.
        const payload = {
          subject: str(r.subject, 300),
          filename: str(r.filename, 300),
          recipients: RECIPIENTS,
          project: str(r.project, 300),
          date: str(r.date, 40),
          inspector: str(r.inspector, 200),
          verdict: str(r.verdict, 200),
          html: r.html,
        };
        const up = await upstream(url, {
          method: "POST",
          // Same content type the page used to send directly, so the flow's
          // trigger keeps working unchanged.
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: JSON.stringify(payload),
        }, SUBMIT_TIMEOUT_MS);
        log(up.ok, { upstream_status: up.status, ...(up.ok ? {} : { upstream_body: up.text.slice(0, 400) }) });
        if (!up.ok) {
          return json(req, 502, { ok: false, error: "upstream_failed", upstream_status: up.status });
        }
        return json(req, okStatus(up.status), { ok: true, upstream_status: up.status });
      }

      case "list": {
        const url = Deno.env.get("OFFGRID_LIST_URL");
        if (!url) return json(req, 500, { ok: false, error: "not_configured" });
        const up = await upstream(url, { method: "GET" }, OTHER_TIMEOUT_MS);
        if (!up.ok) {
          log(false, { upstream_status: up.status, upstream_body: up.text.slice(0, 400) });
          return json(req, 502, { ok: false, error: "upstream_failed", upstream_status: up.status });
        }
        let data: unknown;
        try {
          data = up.text ? JSON.parse(up.text) : [];
        } catch {
          return json(req, 502, { ok: false, error: "upstream_bad_json", upstream_status: up.status });
        }
        return json(req, okStatus(up.status), { ok: true, data });
      }

      case "delete": {
        if (!isAdmin) {
          log(false, { reason: "not_admin" });
          return json(req, 403, { ok: false, error: "admin_only" });
        }
        const url = Deno.env.get("OFFGRID_DELETE_URL");
        if (!url) return json(req, 500, { ok: false, error: "not_configured" });
        const id = str(body.id, 512);
        const fileId = str(body.fileId, 1024);
        if (!id) return json(req, 400, { ok: false, error: "missing_id" });
        // Same query shape the page used to build.
        const target = url + "&id=" + encodeURIComponent(id) +
          "&fileId=" + encodeURIComponent(fileId);
        const up = await upstream(target, { method: "GET" }, OTHER_TIMEOUT_MS);
        log(up.ok, { upstream_status: up.status, id, ...(up.ok ? {} : { upstream_body: up.text.slice(0, 400) }) });
        if (!up.ok) {
          return json(req, 502, { ok: false, error: "upstream_failed", upstream_status: up.status });
        }
        return json(req, okStatus(up.status), { ok: true, upstream_status: up.status });
      }

      case "users_list":
      case "users_add":
      case "users_link":
      case "users_set_admin":
      case "users_remove": {
        if (!isOwner) {
          log(false, { reason: "not_owner" });
          return json(req, 403, { ok: false, error: "owner_only" });
        }
        if (!SERVICE_KEY) return json(req, 500, { ok: false, error: "not_configured" });
        const admin = adminClient();

        if (action === "users_list") {
          const { data: rows, error } = await admin
            .from("offgrid_users")
            .select("user_id, email, display_name, is_admin, is_owner, created_at")
            .order("created_at", { ascending: true });
          if (error) throw new Error("list_failed: " + error.message);
          const users = [];
          for (const r of rows ?? []) {
            const { data: u } = await admin.auth.admin.getUserById(r.user_id);
            users.push({
              ...r,
              joined: !!u?.user?.last_sign_in_at,
              last_sign_in_at: u?.user?.last_sign_in_at ?? null,
            });
          }
          return json(req, 200, { ok: true, users });
        }

        if (action === "users_add") {
          const email = str(body.email, 200).trim().toLowerCase();
          const name = str(body.name, 100).trim();
          if (!EMAIL_RE.test(email)) return json(req, 400, { ok: false, error: "bad_email" });
          if (!name) return json(req, 400, { ok: false, error: "missing_name" });
          const { link, userId, existing } = await joinLink(admin, email);
          const { data: prev } = await admin
            .from("offgrid_users").select("is_owner").eq("user_id", userId).maybeSingle();
          const row = {
            user_id: userId,
            email,
            display_name: name,
            // the owner always keeps delete rights
            is_admin: prev?.is_owner === true ? true : body.is_admin === true,
          };
          const { error } = await admin.from("offgrid_users").upsert(row, { onConflict: "user_id" });
          if (error) throw new Error("save_failed: " + error.message);
          log(true, { target: userId, existing });
          return json(req, 200, { ok: true, user_id: userId, link, existing });
        }

        const targetId = str(body.user_id, 64);
        const { data: target } = await admin
          .from("offgrid_users").select("user_id, email, is_owner").eq("user_id", targetId).maybeSingle();
        if (!target) return json(req, 404, { ok: false, error: "no_such_user" });

        if (action === "users_link") {
          const { link } = await joinLink(admin, String(target.email ?? ""));
          log(true, { target: targetId });
          return json(req, 200, { ok: true, link });
        }

        if (target.is_owner === true) {
          return json(req, 400, { ok: false, error: "owner_locked" });
        }

        if (action === "users_set_admin") {
          const { error } = await admin.from("offgrid_users")
            .update({ is_admin: body.is_admin === true }).eq("user_id", targetId);
          if (error) throw new Error("save_failed: " + error.message);
          log(true, { target: targetId, is_admin: body.is_admin === true });
          return json(req, 200, { ok: true });
        }

        // users_remove
        const { error } = await admin.from("offgrid_users").delete().eq("user_id", targetId);
        if (error) throw new Error("remove_failed: " + error.message);
        log(true, { target: targetId, removed: true });
        return json(req, 200, { ok: true });
      }

      default:
        return json(req, 400, { ok: false, error: "unknown_action" });
    }
  } catch (e) {
    const timeout = e instanceof DOMException && e.name === "TimeoutError";
    console.error("offgrid-proxy error", action, timeout ? "timeout" : String(e));
    if (!timeout && action.startsWith("users_")) {
      return json(req, 500, { ok: false, error: "users_failed" });
    }
    return json(req, timeout ? 504 : 502, {
      ok: false,
      error: timeout ? "upstream_timeout" : "upstream_unreachable",
    });
  }
});
