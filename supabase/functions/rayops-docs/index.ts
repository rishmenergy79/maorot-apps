// rayops-docs — the four signed documents that Hagai issues for an order of his.
//
// The signed pages themselves are kept in a private bucket that no signed-in user can read
// (hatzavot-tpl), and are never sent to a phone. What leaves here is only a finished document.
// Who may issue: Hagai alone (hz_docs_who), and only for an order that is linked to him (hz_docs_linked).
// The engineer allowed it in writing for orders he carried out and checked; his words are kept in hz_config
// (key docs_consent), not here.
// Therefore his three documents need the mark "eyal", and it is kept with the document.
//
//   check  { client }                              what is in the file and what is missing
//   issue  { client, kinds, vals, eyal, seen }     all or nothing; then a message and a mail to Natali and Anna
//   get    { client, file }                        a link, good for five minutes
//   tpl    { name, b64 }                           a manager puts a template or the font in its place
// Deploy with "Verify JWT" off: the session is checked here.

import { createClient } from "npm:@supabase/supabase-js@2";
import { PDFDocument, rgb } from "npm:pdf-lib@1.17.1";
import fontkit from "npm:@pdf-lib/fontkit@1.1.1";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "", ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "", SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const cors = { "Access-Control-Allow-Origin": "https://rishmenergy79.github.io", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", Vary: "Origin" };
const out = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const TPL = "hatzavot-tpl", FILES = "hatzavot";

// ---------------------------------------------------------------- the documents
// Each template is a picture of the signed page (no text of an earlier client inside). x is in points from
// the left, y is the base line from the top; r = the text ends at x (Hebrew), c = centred, w = the room there is.
type F = { x: number; y: number; s: number; w: number; a?: "r" | "c"; k: string };
export const DOCS: Record<string, { label: string; eyal: boolean; need: string[]; f: F[] }> = {
  con: { label: "אישור קונסטרוקטור", eyal: false, need: ["name", "address", "seen"], f: [
    { k: "address", x: 472, y: 160, s: 11, w: 330 }, { k: "name", x: 453, y: 173.3, s: 11, w: 310 }, { k: "seen", x: 384, y: 186.3, s: 11, w: 90 }, { k: "until", x: 220, y: 435, s: 11, w: 90 }] },
  elec: { label: "הצהרת חשמלאי מבצע", eyal: true, need: ["name", "address", "kw"], f: [
    { k: "address", x: 302, y: 164, s: 12, w: 240 }, { k: "kwt", x: 460, y: 192, s: 12, w: 86 }, { k: "name", x: 331, y: 192, s: 12, w: 270 }, { k: "date", x: 402, y: 418, s: 12, w: 80, a: "c" }] },
  eng: { label: "הצהרת מהנדס חשמל", eyal: true, need: ["name", "address", "kw"], f: [
    { k: "date", x: 136, y: 96, s: 11, w: 80 }, { k: "name", x: 461, y: 162, s: 12, w: 320 }, { k: "address", x: 470, y: 175.5, s: 11, w: 330 },
    { k: "kw", x: 171.5, y: 216, s: 12, w: 26, a: "c" }, { k: "zero", x: 529, y: 237, s: 12, w: 300 }, { k: "kw", x: 194.6, y: 257.5, s: 12, w: 26, a: "c" }] },
  insp: { label: "טופס הגשת מתקן לבדיקה", eyal: true, need: ["name", "city", "pvRef", "contractNo", "ownerId", "meterNumber", "connection"], f: [
    { k: "city", x: 511, y: 128, s: 12, w: 100, a: "c" }, { k: "street", x: 393, y: 128, s: 12, w: 126, a: "c" }, { k: "num", x: 297, y: 128, s: 12, w: 58, a: "c" }, { k: "name", x: 209, y: 128, s: 12, w: 108, a: "c" },
    { k: "pvRef", x: 93, y: 134, s: 12, w: 110, a: "c" }, { k: "ownerId", x: 511, y: 185, s: 12, w: 100, a: "c" }, { k: "contractNo", x: 251, y: 185, s: 12, w: 140, a: "c" },
    { k: "home", x: 470.5, y: 239.5, s: 13, w: 14, a: "c" }, { k: "use", x: 142, y: 239, s: 11, w: 100 },
    { k: "connection", x: 378, y: 355, s: 11, w: 72, a: "c" }, { k: "meterNumber", x: 197, y: 379, s: 11, w: 66, a: "c" },
    { k: "date", x: 265, y: 500.5, s: 10, w: 84, a: "c" }, { k: "date", x: 265, y: 579.5, s: 10, w: 84, a: "c" }, { k: "date", x: 265, y: 658.5, s: 10, w: 84, a: "c" }] },
};
// address -> town, street, number. "דקל 179" is a town only when the list of towns says so, therefore the person checks it on the screen
export function splitAddr(a: string): { city: string; street: string; num: string } {
  const t = String(a ?? "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim(), p = t.split(",").map((x) => x.trim()).filter(Boolean);
  let street = "", city = t, num = "";
  if (p.length > 1) { const i = p.findIndex((x) => /\d/.test(x)); if (i >= 0) { street = p[i]; city = p.filter((_, j) => j !== i).join(" "); } else { city = p[p.length - 1]; street = p.slice(0, -1).join(" "); } }
  else { const m = t.match(/^(.*\S)\s+(\d+[א-ת]?)\s+(\D+)$/); if (m) { street = m[1] + " " + m[2]; city = m[3]; } else { const n = t.match(/^(\D+?)\s+(\d+[א-ת]?)$/); if (n) { city = n[1]; num = n[2]; } } }
  const m = street.match(/^(.*?)\s*(\d+[א-ת]?)$/); if (m) { street = m[1]; num = m[2]; }
  return { city: city.trim(), street: street.trim(), num };
}
// what is written right to left: Hebrew runs, and numbers or Latin that keep their own direction
const runs = (t: string) => t.match(/[0-9A-Za-z][0-9A-Za-z.,:\/\-+]*[0-9A-Za-z]|[0-9A-Za-z]|[^0-9A-Za-z]+/g) ?? [];
const flip: Record<string, string> = { "(": ")", ")": "(", "[": "]", "]": "[" };
const vis = (s: string) => /[0-9A-Za-z]/.test(s) ? s : [...s].reverse().map((c) => flip[c] ?? c).join("");
export async function make(kind: string, v: Record<string, string>, png: Uint8Array, font: Uint8Array): Promise<Uint8Array> {
  const d = DOCS[kind], pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
  const f = await pdf.embedFont(font, { subset: true, features: { rlig: false, liga: false } }), im = await pdf.embedPng(png), W = 595.32, H = 841.92, pg = pdf.addPage([W, H]);
  pg.drawImage(im, { x: 0, y: 0, width: W, height: H });
  pdf.setTitle(d.label); pdf.setCreator("RayOps");
  // glyph by glyph, so that the direction is only ours
  const wid = (s: string, z: number) => [...s].reduce((n, c) => n + f.widthOfTextAtSize(c, z), 0);
  for (const q of d.f) {
    const t = String(v[q.k] ?? "").trim(); if (!t) continue;
    let z = q.s; const s = runs(t).reverse().map(vis).join(""); while (z > 6.5 && wid(s, z) > q.w) z -= .25;
    if (wid(s, z) > q.w) throw new Error("long:" + q.k);
    let x = q.a === "c" ? q.x - wid(s, z) / 2 : q.x - wid(s, z);
    for (const c of s) { pg.drawText(c, { x, y: H - q.y, size: z, font: f, color: rgb(.05, .1, .35) }); x += f.widthOfTextAtSize(c, z); }
  }
  return await pdf.save();
}

// ---------------------------------------------------------------- what the documents need
// deno-lint-ignore no-explicit-any
type Any = any;
const str = (x: unknown) => String(x ?? "").replace(/\s+/g, " ").trim();
const day = (ms: number, addYear = 0) => { const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(ms).split("-").map(Number); const d = new Date(Date.UTC(p[0] + addYear, p[1] - 1, p[2])); return `${d.getUTCDate()}.${d.getUTCMonth() + 1}.${d.getUTCFullYear()}`; };
export const FIELDS: Record<string, [string, RegExp]> = {
  address: ["כתובת", /^.{2,90}$/], kw: ["הספק ממירים (קו״ט)", /^\d{1,4}(\.\d{1,3})?$/], city: ["עיר / יישוב", /^\D{2,40}$/], street: ["רחוב", /^.{0,50}$/], num: ["מספר בית", /^[0-9א-ת\/ ]{0,8}$/],
  pvRef: ["מספר הזמנה בחח״י", /^\d{6,12}$/], contractNo: ["מספר חוזה", /^\d{6,12}$/], ownerId: ["ת״ז / ח״פ של הלקוח", /^\d{8,9}$/], meterNumber: ["מספר מונה", /^[0-9A-Za-z\-]{4,20}$/], connection: ["גודל חיבור", /^\d[xX*×]\d{1,4}$/] };
export function values(r: Any): Record<string, string> {
  const ac = str(r.acKw), zero = /הזרמה\s*0|0\s*הזרמה|ללא הזרמה/.test(ac), one = (v: unknown, re: RegExp) => { const m = str(v).match(re); return m && m.length === 1 ? m[0] : ""; }, s = str(r.structure), home = /^בית/.test(s);
  return { name: str(r.name), address: str(r.address), ...splitAddr(str(r.address)), kw: zero ? "" : one(ac, /\d+(?:\.\d+)?/g), zero: zero ? "היברידי ללא הזרמה לרשת 0" : "",
    pvRef: one(r.pvRef, /\d{6,12}/g), contractNo: one(r.contractNo, /\d{6,12}/g), ownerId: one(r.ownerId, /\d{8,9}/g), meterNumber: str(r.meterNumber), connection: str(r.connection).replace(/\s/g, ""), home: home ? "X" : "", use: home ? "" : s.slice(0, 24) };
}
const bad = (k: string, v: string) => FIELDS[k] ? !FIELDS[k][1].test(v) : !v;

export async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method !== "POST") return out(405, { ok: false });
  const db: Any = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: who } = jwt ? await createClient(URL_, ANON, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(jwt) : { data: null };
  if (!who?.user) return out(401, { ok: false, error: "not_signed_in" });
  const uid = who.user.id, b: Any = await req.json().catch(() => ({}));

  if (b.action === "tpl") {
    const { data: me } = await db.from("hz_users").select("role, active, must_change").eq("user_id", uid).maybeSingle();
    if (!me?.active || me.must_change || me.role !== "manager") return out(403, { ok: false, error: "not_allowed" });
    if (!/^(con|elec|eng|insp)\.png$|^font\.ttf$/.test(String(b.name))) return out(400, { ok: false, error: "bad_request" });
    const bytes = Uint8Array.from(atob(String(b.b64)), (c) => c.charCodeAt(0));
    if (bytes.length > 2_000_000) return out(400, { ok: false, error: "big" });
    const { error } = await db.storage.from(TPL).upload(b.name, bytes, { upsert: true, contentType: b.name === "font.ttf" ? "font/ttf" : "image/png" });
    return out(error ? 500 : 200, { ok: !error, size: bytes.length });
  }

  const client = String(b.client ?? "");
  if (!/^[A-Za-z0-9_@.-]{1,120}$/.test(client)) return out(400, { ok: false, error: "bad_request" });
  const { data: may } = await db.rpc("hz_docs_may", { p_user: uid, p_client: client });
  if (may !== "ok") return out(may === "not_linked" ? 200 : 403, { ok: false, error: may || "not_allowed" });
  const { data: doc } = await db.from("hz_docs").select("data").eq("path", "clients/" + client).maybeSingle();
  const r: Any = doc?.data; if (!r) return out(404, { ok: false, error: "not_found" });

  if (b.action === "get") {
    const f = (r.issuedDocs ?? []).find((x: Any) => x?.file?.id === b.file); if (!f) return out(404, { ok: false, error: "not_found" });
    const { data } = await db.storage.from(FILES).createSignedUrl(f.file.id, 300); return out(data ? 200 : 500, { ok: !!data, url: data?.signedUrl });
  }
  const v = values(r);
  if (b.action === "check") {
    const docs = Object.entries(DOCS).map(([k, d]) => ({ kind: k, label: d.label, eyal: d.eyal, missing: d.need.filter((x) => x !== "seen" && bad(x, v[x] ?? "")) }));
    return out(200, { ok: true, docs, name: v.name, fields: Object.fromEntries(Object.entries(FIELDS).map(([k, [l]]) => [k, { label: l, v: k === "ownerId" ? "" : v[k], have: !bad(k, v[k] ?? "") && !!v[k] }])), zero: !!v.zero,
      issued: (r.issuedDocs ?? []).map((x: Any) => ({ kind: x.kind, label: x.label, at: x.at, file: x.file?.id })) });
  }
  if (b.action !== "issue") return out(400, { ok: false, error: "bad_request" });

  const kinds: string[] = [...new Set((Array.isArray(b.kinds) ? b.kinds : []).map(String))].filter((k) => DOCS[k]) as string[];
  if (!kinds.length) return out(400, { ok: false, error: "none" });
  if (kinds.some((k) => DOCS[k].eyal) && b.eyal !== true) return out(400, { ok: false, error: "eyal" });
  const t = Date.now(), fill: Record<string, string> = {};
  for (const [k, x] of Object.entries(b.vals ?? {})) if (FIELDS[k]) { const y = str(x); if (y || k === "street" || k === "num") { if (k in v && y !== v[k]) fill[k] = y; v[k] = y; } }
  if (kinds.includes("con")) {
    const m = String(b.seen ?? "").match(/^(\d{4})-(\d\d)-(\d\d)$/), at = m ? Date.parse(b.seen + "T10:00:00Z") : NaN;
    if (!m || isNaN(at) || at > t + 86400e3 || at < t - 366 * 86400e3) return out(400, { ok: false, error: "seen" });
    v.seen = `${+m[3]}.${+m[2]}.${m[1]}`;
  }
  Object.assign(v, { date: day(t), until: day(t, 1), kwt: v.kw + " קילוואט" });
  const miss = [...new Set(kinds.flatMap((k) => DOCS[k].need.filter((x) => bad(x, v[x] ?? ""))))];
  if (miss.length) return out(200, { ok: false, error: "missing", missing: miss });

  const read = async (n: string) => { const { data, error } = await db.storage.from(TPL).download(n); if (error) throw new Error("tpl:" + n); return new Uint8Array(await data.arrayBuffer()); };
  const made: Any[] = [];
  try {
    const font = await read("font.ttf");
    for (const k of kinds) made.push({ k, bytes: await make(k, v, await read(k + ".png"), font) }); // all are ready before any is kept
    for (const m of made) {
      m.id = crypto.randomUUID().replace(/-/g, "");
      const { error } = await db.storage.from(FILES).upload(m.id, m.bytes, { contentType: "application/pdf", upsert: false, cacheControl: "31536000" });
      if (error) throw new Error("upload");
    }
    const so = str(r.soNumber), clean = (x: string) => x.replace(/[^0-9A-Za-zא-ת _.\-]/g, "").slice(0, 60);
    const docs = made.map((m) => ({ kind: m.k, label: DOCS[m.k].label, file: { id: m.id, name: `${DOCS[m.k].label} - ${clean(v.name)}${so ? " - " + so : ""}.pdf`, type: "application/pdf", sizeBytes: m.bytes.length }, ...(DOCS[m.k].eyal ? { eyal: true } : { seen: v.seen }) }));
    const { ownerId: _id, ...log } = fill;
    const { data: n, error } = await db.rpc("hz_docs_issued", { p_client: client, p_user: uid, p_docs: docs, p_changed: { ...log, ...(_id ? { ownerId: "הוקלד" } : {}) }, p_owner: fill.ownerId && !str(r.ownerId) ? fill.ownerId : null });
    if (error) throw new Error("save");
    // the mail goes out now; if it does not, the queue is tried again every five minutes
    let mail = "wait";
    try { const { data: c } = await db.from("hz_config").select("value").eq("key", "cron").maybeSingle();
      const x = await fetch(`${URL_}/functions/v1/onedrive-bridge`, { method: "POST", headers: { "x-hz-cron": String(c?.value ?? ""), "Content-Type": "application/json" }, body: '{"action":"mail"}', signal: AbortSignal.timeout(25000) }).then((q) => q.json()); if (x.sent > 0) mail = "sent"; } catch { /* the queue */ }
    return out(200, { ok: true, n, mail, docs: docs.map((d) => ({ label: d.label, file: d.file.id })) });
  } catch (e) {
    const ids = made.map((m) => m.id).filter(Boolean); if (ids.length) { const { data: now } = await db.from("hz_docs").select("data").eq("path", "clients/" + client).maybeSingle(); if (!JSON.stringify(now?.data?.issuedDocs ?? []).includes(ids[0])) await db.storage.from(FILES).remove(ids); }
    const m = String((e as Error)?.message ?? e); return out(m.startsWith("long:") ? 200 : 500, { ok: false, error: m.startsWith("long:") ? "long" : "failed", field: m.slice(5, 20) });
  }
}

Deno.serve(handle);
