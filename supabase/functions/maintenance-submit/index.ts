// maintenance-submit — server-side path for the maintenance field app
// (maorot-apps/maintenance/index.html) to create reports and upload files.
//
// Replaces the old flow where the browser wrote straight to
//   POST /rest/v1/maintenance_reports            (anon key)
//   POST /storage/v1/object/maintenance-reports  (anon key)
// so that the anon INSERT rights can be revoked
// (see supabase/migrations/20261213_maintenance_lockdown.sql).
//
// Actions (POST JSON body, always with the app's login token):
//   { action: "prepare", token, mode: "new",  date, files: [names] }
//   { action: "prepare", token, mode: "edit", id, version, date, files: [names] }
//       -> { ok, id, base, uploads: [{ name, path, signedUrl }] }
//       The browser PUTs each file to its signedUrl.
//   { action: "restore", token, id }  brings the photos of an old report back before an edit
//   { action: "create", token, id, row }
//       -> { ok, id }   inserts the report row with the service role.
//
// Edits still go through the existing update-report function; only their file
// uploads come through "prepare" (mode "edit", office role only).
//
// ---------------------------------------------------------------------------
// ASSUMPTION ABOUT THE LOGIN TOKEN — READ BEFORE DEPLOYING
// The `auth` edge function that issues the token is NOT in this repo.
// From the client (index.html decodePayload/tokenAlive) the token looks like
//     <base64url(JSON payload)>.<signature>
// with payload.exp in MILLISECONDS. This function assumes the signature is
// HMAC-SHA256(secret, <base64url payload part>) encoded as base64url (hex is
// also accepted). Verified against the live `auth` function on 2026-12-13:
// it signs with SUPABASE_SERVICE_ROLE_KEY, which this function uses by default.
// If `auth` signs differently (other algorithm, signs the raw JSON, keeps a
// sessions table, etc.), replace verifyToken() below with the exact check used
// by list-reports / update-report. Until verifyToken() matches, every call is
// rejected with 401 (fails closed) — nothing is opened up.
// Claim names read: id|uid|sub, username|u, name|full_name, role, exp.
// ---------------------------------------------------------------------------
//
// Secrets: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by the
// platform. Set MAINT_TOKEN_SECRET yourself. Optional: ALLOWED_ORIGINS
// (comma-separated, e.g. "https://rishmenergy79.github.io"); default "*".
//
// Deploy: supabase functions deploy maintenance-submit --no-verify-jwt
// (the app sends the publishable key, not a JWT, to the gateway — same as the
// existing auth/list-reports/update-report functions).

import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const BUCKET = "maintenance-reports";
const TABLE = "maintenance_reports";
const MAX_BODY_BYTES = 3_000_000; // row JSON only; files go straight to storage
const MAX_FILES = 300;

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
// The live `auth` function signs its tokens with HMAC-SHA256 keyed by the
// service role key (checked in the dashboard on 2026-12-13), so that is the
// default. MAINT_TOKEN_SECRET is only an override if `auth` ever changes.
const TOKEN_SECRET = Deno.env.get("MAINT_TOKEN_SECRET") || SERVICE_KEY || "";
const ALLOWED_ORIGINS = (Deno.env.get("ALLOWED_ORIGINS") ?? "*")
  .split(",").map((s) => s.trim()).filter(Boolean);

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

// ---------- CORS / responses ----------
function cors(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allow = ALLOWED_ORIGINS.includes("*")
    ? "*"
    : (ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0] ?? "null");
  return {
    "Access-Control-Allow-Origin": allow,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
function json(req: Request, status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json" },
  });
}
class HttpError extends Error {
  constructor(public status: number, msg: string) { super(msg); }
}

// ---------- token verification (see ASSUMPTION above) ----------
type Claims = { id: string | null; username: string | null; name: string | null; role: string };

function b64urlToBytes(s: string): Uint8Array {
  let b = s.replace(/-/g, "+").replace(/_/g, "/");
  while (b.length % 4) b += "=";
  const bin = atob(b);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
function bytesToB64url(a: Uint8Array): string {
  let s = "";
  for (const x of a) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function bytesToHex(a: Uint8Array): string {
  return [...a].map((x) => x.toString(16).padStart(2, "0")).join("");
}
function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

async function verifyToken(token: unknown): Promise<Claims> {
  if (!TOKEN_SECRET) throw new HttpError(500, "server not configured (MAINT_TOKEN_SECRET)");
  if (typeof token !== "string" || token.length > 4096) throw new HttpError(401, "missing token");
  const parts = token.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) throw new HttpError(401, "bad token");
  const [payloadPart, sigPart] = parts;

  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(TOKEN_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"],
  );
  const mac = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payloadPart)),
  );
  const sig = sigPart.replace(/=+$/, "");
  if (!safeEqual(sig, bytesToB64url(mac)) && !safeEqual(sig.toLowerCase(), bytesToHex(mac))) {
    throw new HttpError(401, "bad token");
  }

  let p: Record<string, unknown>;
  try {
    p = JSON.parse(new TextDecoder().decode(b64urlToBytes(payloadPart)));
  } catch {
    throw new HttpError(401, "bad token");
  }
  let exp = Number(p.exp);
  if (!Number.isFinite(exp)) throw new HttpError(401, "bad token");
  if (exp < 1e12) exp *= 1000; // tolerate seconds
  if (exp <= Date.now()) throw new HttpError(401, "token expired");

  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : (typeof v === "number" ? String(v) : null));
  const role = str(p.role);
  if (role !== "inspector" && role !== "office") throw new HttpError(403, "role not allowed");
  return {
    id: str(p.id ?? p.uid ?? p.sub),
    username: str(p.username ?? p.u),
    name: str(p.name ?? p.full_name),
    role,
  };
}

// ---------- validation helpers ----------
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Existing ids may also be the old client fallback "<ms>-<n>"; the edit flow
// in index.html accepts [0-9a-fA-F-]{10,}.
const EXISTING_ID_RE = /^[0-9a-fA-F-]{10,64}$/;
const DATE_RE = /^(\d{4}-\d{2}-\d{2}|no-date)$/;
const PHOTO_NAME_RE = /^[A-Za-z0-9_-]{1,80}\.jpg$/;

function checkDate(d: unknown): string {
  const v = d == null || d === "" ? "no-date" : String(d);
  if (!DATE_RE.test(v)) throw new HttpError(400, "bad date");
  return v;
}
function checkFiles(files: unknown): string[] {
  if (!Array.isArray(files) || files.length === 0 || files.length > MAX_FILES) {
    throw new HttpError(400, "bad file list");
  }
  const seen = new Set<string>();
  for (const f of files) {
    if (typeof f !== "string" || !(f === "report.html" || PHOTO_NAME_RE.test(f)) || seen.has(f)) {
      throw new HttpError(400, "bad file name");
    }
    seen.add(f);
  }
  if (!seen.has("report.html")) throw new HttpError(400, "report.html missing");
  return [...seen];
}
function baseFor(date: string, id: string, version?: number): string {
  return "reports/" + date + "/" + id + (version ? "/v" + version : "");
}

// Columns the field app sends (index.html saveToCloud). Anything else is dropped.
const TEXT_COLS = [
  "inspection_date", "inspector", "portal_site", "pv_order", "client_name",
  "site_location", "waze_link", "waze_coords", "roof_access", "inspector_notes",
  "internal_notes", "inverter_type", "inverter_qty", "inverter_model", "panel_type",
  "panel_power", "panel_count", "fan_clean", "panel_clean", "broken_panels",
  "report_path", "app_version",
] as const;
const JSON_COLS = ["sections", "faults", "photos", "na_notes"] as const;
const INT_COLS = ["faults_count", "photos_count"] as const;

// Keep only http(s) links (drops javascript:, data: etc.). The pages that render
// the link additionally require a real waze.com host before making it clickable.
function safeHttpUrl(v: string | null): string | null {
  if (!v) return v;
  try {
    const u = new URL(v);
    if (u.protocol === "https:" || u.protocol === "http:") return v;
  } catch { /* fallthrough */ }
  return null;
}

function buildRow(raw: unknown, id: string, claims: Claims): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new HttpError(400, "bad row");
  const r = raw as Record<string, unknown>;
  const row: Record<string, unknown> = { id };
  for (const c of TEXT_COLS) {
    const v = r[c];
    if (v == null || v === "") { row[c] = null; continue; }
    if (typeof v !== "string" && typeof v !== "number") throw new HttpError(400, "bad field " + c);
    const s = String(v);
    if (s.length > 20000) throw new HttpError(400, "field too long " + c);
    row[c] = s;
  }
  for (const c of JSON_COLS) {
    const v = r[c];
    if (v != null && typeof v !== "object") throw new HttpError(400, "bad field " + c);
    row[c] = v ?? null;
  }
  for (const c of INT_COLS) {
    const n = Number(r[c] ?? 0);
    if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, "bad field " + c);
    row[c] = n;
  }
  row.waze_link = safeHttpUrl(row.waze_link as string | null);
  // Identity comes from the verified token, never from the browser.
  row.user_id = claims.id;
  row.user_name = claims.name ?? claims.username;
  if (claims.name) row.inspector = claims.name;
  return row;
}

function checkPaths(row: Record<string, unknown>, base: string) {
  if (row.report_path !== base + "/report.html") throw new HttpError(400, "bad report_path");
  const photos = row.photos;
  if (photos == null) return;
  if (typeof photos !== "object" || Array.isArray(photos)) throw new HttpError(400, "bad photos");
  for (const list of Object.values(photos as Record<string, unknown>)) {
    if (!Array.isArray(list)) throw new HttpError(400, "bad photos");
    for (const p of list) {
      const path = (p as Record<string, unknown>)?.path;
      if (typeof path !== "string" || !path.startsWith(base + "/") ||
          !PHOTO_NAME_RE.test(path.slice(base.length + 1))) {
        throw new HttpError(400, "bad photo path");
      }
    }
  }
}

// ---------- actions ----------
async function prepare(body: Record<string, unknown>, claims: Claims) {
  const date = checkDate(body.date);
  const files = checkFiles(body.files);
  let id: string, base: string, upsert = false;

  if (body.mode === "edit") {
    if (claims.role !== "office") throw new HttpError(403, "only office users can edit reports");
    id = String(body.id ?? "");
    if (!EXISTING_ID_RE.test(id)) throw new HttpError(400, "bad id");
    const version = Number(body.version);
    if (!Number.isInteger(version) || version < 2 || version > 9999) throw new HttpError(400, "bad version");
    const { data, error } = await admin.from(TABLE).select("id").eq("id", id).maybeSingle();
    if (error) throw new HttpError(500, "lookup failed");
    if (!data) throw new HttpError(404, "report not found");
    base = baseFor(date, id, version);
    upsert = true; // allows a retry of the same edit version
  } else if (body.mode === "new" || body.mode == null) {
    id = crypto.randomUUID();
    base = baseFor(date, id);
  } else {
    throw new HttpError(400, "bad mode");
  }

  const uploads = [];
  for (const name of files) {
    const path = base + "/" + name;
    const { data, error } = await admin.storage.from(BUCKET).createSignedUploadUrl(path, { upsert });
    if (error || !data) throw new HttpError(500, "could not sign upload");
    uploads.push({ name, path, signedUrl: data.signedUrl });
  }
  return { ok: true, id, base, uploads };
}

async function create(body: Record<string, unknown>, claims: Claims) {
  const id = String(body.id ?? "");
  if (!UUID_RE.test(id)) throw new HttpError(400, "bad id");
  const row = buildRow(body.row, id, claims);
  const base = baseFor(checkDate(row.inspection_date), id);
  checkPaths(row, base);

  // The report file must have been uploaded through a signed URL first.
  const { data: listed, error: lerr } = await admin.storage.from(BUCKET)
    .list(base, { limit: 5, search: "report.html" });
  if (lerr) throw new HttpError(500, "storage check failed");
  if (!(listed ?? []).some((o: { name: string }) => o.name === "report.html")) {
    throw new HttpError(400, "report file not uploaded");
  }

  const { error } = await admin.from(TABLE).insert(row);
  if (error) {
    if (error.code === "23505") throw new HttpError(409, "report already exists");
    console.error("insert failed", error.code, error.message);
    throw new HttpError(500, "insert failed");
  }
  return { ok: true, id };
}

// Photos of an old report are kept in OneDrive. Before an edit they are brought back to
// the storage, where list-reports signs links to them as always.
async function restore(body: Record<string, unknown>, claims: Claims) {
  if (claims.role !== "office") throw new HttpError(403, "only office users can edit reports");
  const id = String(body.id ?? "");
  if (!EXISTING_ID_RE.test(id)) throw new HttpError(400, "bad id");
  const { data, error } = await admin.from(TABLE).select("photos").eq("id", id).maybeSingle();
  if (error) throw new HttpError(500, "lookup failed");
  if (!data) throw new HttpError(404, "report not found");
  const names = Object.values((data.photos ?? {}) as Record<string, unknown>).flatMap((l) => Array.isArray(l) ? l : [])
    .map((p) => (p as Record<string, unknown>)?.path).filter((p) => typeof p === "string");
  if (!names.length) return { ok: true, left: 0 };
  const { data: c } = await admin.from("hz_config").select("value").eq("key", "cron").maybeSingle();
  const r = await fetch(SUPABASE_URL + "/functions/v1/onedrive-bridge", {
    method: "POST", headers: { "x-hz-cron": String(c?.value ?? ""), "Content-Type": "application/json" },
    body: JSON.stringify({ action: "restore", names }), signal: AbortSignal.timeout(90000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.ok) throw new HttpError(502, "archive not available");
  return { ok: true, restored: j.restored, left: j.left };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { ok: false, error: "method not allowed" });
  try {
    const len = Number(req.headers.get("content-length") ?? "0");
    if (len > MAX_BODY_BYTES) throw new HttpError(413, "body too large");
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) throw new HttpError(413, "body too large");
    let body: Record<string, unknown>;
    try { body = JSON.parse(text); } catch { throw new HttpError(400, "bad json"); }
    if (!body || typeof body !== "object") throw new HttpError(400, "bad json");

    const claims = await verifyToken(body.token);
    if (body.action === "prepare") return json(req, 200, await prepare(body, claims));
    if (body.action === "create") return json(req, 200, await create(body, claims));
    if (body.action === "restore") return json(req, 200, await restore(body, claims));
    throw new HttpError(400, "unknown action");
  } catch (e) {
    if (e instanceof HttpError) return json(req, e.status, { ok: false, error: e.message });
    console.error("unexpected", e);
    return json(req, 500, { ok: false, error: "server error" });
  }
});
