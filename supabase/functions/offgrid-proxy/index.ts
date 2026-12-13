// offgrid-proxy — server for the Off Grid inspection form.
//
// Reports are kept in this Supabase project, with no Power Automate:
//   table  public.offgrid_reports   one row per report (service role only)
//   bucket offgrid-reports          the report file (PDF, or HTML fallback)
// Mail goes out from the company Gmail when secret GMAIL_APP_PASSWORD is set,
// otherwise through Resend (secret RESEND_API_KEY). Optional secrets:
//   OFFGRID_FROM_EMAIL       sender address (default onboarding@resend.dev,
//                            which Resend only delivers to its account owner
//                            until a domain is verified)
//   OFFGRID_RECIPIENTS       ';'-separated report recipients (server decides, the
//                            client cannot choose where mail goes)
//   OFFGRID_CC               ';'-separated copy recipients (default pv@)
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
//   submit: { "report": { subject, filename, project, date, inspector, verdict,
//             pdf (base64, preferred) | html } } -> { id, mail: "sent"|"failed" }
//             The report is saved even when the mail fails.
//   list:   -> { data: [{ id, date, project, inspector, verdict, fileName,
//             fileId, url (signed, 1 hour), mail_status, created_at }] }
//   delete: { "id": uuid } (admin only) -> removes the row and its file
// Response: JSON { ok: boolean, ... }.

import { createClient } from "npm:@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer@6.9.16";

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
// Copy of every report (Nadav asked on 2026-12-13).
const CC = Deno.env.get("OFFGRID_CC") ?? "pv@menergy.co.il";

const MAX_BODY_BYTES = 30 * 1024 * 1024; // reports carry base64 photos
const MAIL_TIMEOUT_MS = 60_000;
const BUCKET = "offgrid-reports";
const RESEND_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FROM_EMAIL = Deno.env.get("OFFGRID_FROM_EMAIL") ?? "onboarding@resend.dev";
// Preferred sender: the company Gmail, over SMTP port 465 (Supabase blocks 25/587).
// Secret GMAIL_APP_PASSWORD is a Google app password for that account.
const GMAIL_USER = Deno.env.get("OFFGRID_GMAIL_USER") ?? "rishmenergy79@gmail.com";
const GMAIL_PASS = (Deno.env.get("GMAIL_APP_PASSWORD") ?? "").replace(/\s+/g, "");
const SENDER_NAME = "דוחות Off Grid מאורות";
// Larger files go as a 7-day download link instead of an attachment.
const MAX_ATTACH_BYTES = 15 * 1024 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

function escHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] as string));
}

// Sends the report by Resend. Returns null on success, or a short error.
async function sendMail(opts: {
  subject: string;
  html: string;
  attachment?: { filename: string; content: string };
}): Promise<string | null> {
  const to = RECIPIENTS.split(/[;,]/).map((x) => x.trim()).filter((x) => EMAIL_RE.test(x));
  if (!to.length) return "no_recipients";
  const cc = CC.split(/[;,]/).map((x) => x.trim()).filter((x) => EMAIL_RE.test(x));
  if (GMAIL_PASS) {
    try {
      const transport = nodemailer.createTransport({
        host: "smtp.gmail.com",
        port: 465,
        secure: true,
        auth: { user: GMAIL_USER, pass: GMAIL_PASS },
        connectionTimeout: 20_000,
        socketTimeout: MAIL_TIMEOUT_MS,
      });
      await transport.sendMail({
        from: { name: SENDER_NAME, address: GMAIL_USER },
        to,
        cc: cc.length ? cc : undefined,
        subject: opts.subject,
        html: opts.html,
        attachments: opts.attachment
          ? [{ filename: opts.attachment.filename, content: opts.attachment.content, encoding: "base64" }]
          : undefined,
      });
      return null;
    } catch (e) {
      return "gmail: " + String((e as Error)?.message ?? e).slice(0, 300);
    }
  }
  if (!RESEND_KEY) return "no_mail_sender";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: `${SENDER_NAME} <${FROM_EMAIL}>`,
      to,
      cc: cc.length ? cc : undefined,
      subject: opts.subject,
      html: opts.html,
      attachments: opts.attachment ? [opts.attachment] : undefined,
    }),
    signal: AbortSignal.timeout(MAIL_TIMEOUT_MS),
  });
  if (res.ok) return null;
  const t = await res.text().catch(() => "");
  return `resend_${res.status}: ${t.slice(0, 300)}`;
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
        if (!SERVICE_KEY) return json(req, 500, { ok: false, error: "not_configured" });
        const r = (body.report ?? {}) as Record<string, unknown>;
        const pdfB64 = typeof r.pdf === "string" ? r.pdf.replace(/^data:[^,]*,/, "") : "";
        const html = typeof r.html === "string" ? r.html : "";
        if (typeof r !== "object" || (!pdfB64 && !html)) {
          return json(req, 400, { ok: false, error: "bad_report" });
        }
        const admin = adminClient();
        const id = crypto.randomUUID();
        const isPdf = !!pdfB64;
        let bytes: Uint8Array;
        try {
          bytes = isPdf ? b64ToBytes(pdfB64) : new TextEncoder().encode(html);
        } catch {
          return json(req, 400, { ok: false, error: "bad_report" });
        }
        const ext = isPdf ? "pdf" : "html";
        const contentType = isPdf ? "application/pdf" : "text/html; charset=utf-8";
        const path = `${new Date().toISOString().slice(0, 7)}/${id}.${ext}`;
        let fileName = str(r.filename, 200).replace(/[\\/:*?"<>|]+/g, " ").trim() ||
          "דוח בדיקות Off Grid";
        fileName = fileName.replace(/\.(pdf|html)$/i, "") + "." + ext;

        const up = await admin.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false });
        if (up.error) {
          log(false, { step: "upload", error: up.error.message });
          return json(req, 500, { ok: false, error: "save_failed" });
        }
        const row = {
          id,
          subject: str(r.subject, 300),
          project: str(r.project, 300),
          report_date: str(r.date, 40),
          inspector: str(r.inspector, 200),
          verdict: str(r.verdict, 200),
          file_name: fileName,
          storage_path: path,
          file_type: ext,
          sent_by: user.id,
          sent_by_email: user.email ?? "",
          mail_status: "pending",
        };
        const ins = await admin.from("offgrid_reports").insert(row);
        if (ins.error) {
          await admin.storage.from(BUCKET).remove([path]);
          log(false, { step: "insert", error: ins.error.message });
          return json(req, 500, { ok: false, error: "save_failed" });
        }

        // Mail: attach the file, or a 7-day link if it is large.
        const line = (k: string, v: string) =>
          `<tr><td style="padding:2px 10px;color:#555">${k}</td><td style="padding:2px 10px"><b>${escHtml(v || "—")}</b></td></tr>`;
        let extra = "";
        let attachment: { filename: string; content: string } | undefined;
        if (bytes.byteLength <= MAX_ATTACH_BYTES) {
          attachment = { filename: fileName, content: isPdf ? pdfB64 : bytesToB64(bytes) };
        } else {
          const sig = await admin.storage.from(BUCKET).createSignedUrl(path, 7 * 24 * 3600);
          if (sig.data?.signedUrl) {
            extra = `<p>הקובץ גדול מדי לצירוף. להורדה (7 ימים): <a href="${escHtml(sig.data.signedUrl)}">${escHtml(fileName)}</a></p>`;
          }
        }
        const mailHtml = `<div dir="rtl" style="font-family:Arial,sans-serif">
<p>שלום,</p><p>מצורף דוח בדיקות Off Grid.</p>
<table>${line("פרויקט", row.project)}${line("תאריך", row.report_date)}${line("בודק", row.inspector)}${line("מסקנה", row.verdict)}</table>
${extra}<p style="color:#888;font-size:12px">נשלח אוטומטית מטופס Off Grid של מאורות.</p></div>`;
        let mailErr: string | null;
        try {
          mailErr = await sendMail({ subject: row.subject || fileName, html: mailHtml, attachment });
        } catch (e) {
          mailErr = "mail_exception: " + String(e).slice(0, 200);
        }
        await admin.from("offgrid_reports").update({
          mail_status: mailErr ? "failed" : "sent",
          mail_error: mailErr,
        }).eq("id", id);
        log(!mailErr, { id, mail: mailErr ? "failed" : "sent", ...(mailErr ? { mail_error: mailErr } : {}) });
        // When the mail fails the form opens a manual mail; give it a 7-day link to the saved file.
        let link = "";
        if (mailErr) {
          const sig = await admin.storage.from(BUCKET).createSignedUrl(path, 7 * 24 * 3600);
          link = sig.data?.signedUrl ?? "";
        }
        return json(req, 200, { ok: true, id, mail: mailErr ? "failed" : "sent", ...(link ? { link } : {}) });
      }

      case "list": {
        if (!SERVICE_KEY) return json(req, 500, { ok: false, error: "not_configured" });
        const admin = adminClient();
        const q = await admin.from("offgrid_reports")
          .select("id, created_at, project, report_date, inspector, verdict, file_name, storage_path, mail_status")
          .order("created_at", { ascending: false })
          .limit(500);
        if (q.error) {
          log(false, { step: "list", error: q.error.message });
          return json(req, 500, { ok: false, error: "list_failed" });
        }
        const rows = q.data ?? [];
        const urls: Record<string, string> = {};
        if (rows.length) {
          const s = await admin.storage.from(BUCKET)
            .createSignedUrls(rows.map((x) => x.storage_path), 3600);
          for (const it of s.data ?? []) if (it.path && it.signedUrl) urls[it.path] = it.signedUrl;
        }
        const data = rows.map((x) => ({
          id: x.id,
          date: x.report_date,
          project: x.project,
          inspector: x.inspector,
          verdict: x.verdict,
          fileName: x.file_name,
          fileId: x.storage_path,
          url: urls[x.storage_path] ?? "",
          mail_status: x.mail_status,
          created_at: x.created_at,
        }));
        return json(req, 200, { ok: true, data });
      }

      case "delete": {
        if (!isAdmin) {
          log(false, { reason: "not_admin" });
          return json(req, 403, { ok: false, error: "admin_only" });
        }
        if (!SERVICE_KEY) return json(req, 500, { ok: false, error: "not_configured" });
        const id = str(body.id, 64);
        if (!UUID_RE.test(id)) return json(req, 400, { ok: false, error: "missing_id" });
        const admin = adminClient();
        const got = await admin.from("offgrid_reports").select("storage_path").eq("id", id).maybeSingle();
        if (got.error) return json(req, 500, { ok: false, error: "delete_failed" });
        if (!got.data) return json(req, 404, { ok: false, error: "not_found" });
        await admin.storage.from(BUCKET).remove([got.data.storage_path]);
        const del = await admin.from("offgrid_reports").delete().eq("id", id);
        log(!del.error, { id });
        if (del.error) return json(req, 500, { ok: false, error: "delete_failed" });
        return json(req, 200, { ok: true });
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
    return json(req, timeout ? 504 : 500, {
      ok: false,
      error: timeout ? "timeout" : "server_error",
    });
  }
});
