// hatzavot-bell — sends the push messages that the database queued by itself
// (the 24 hour reminders of the "operations note" bell), with nobody signed in.
//
// Called only by pg_cron (see supabase/migrations/20261227_hatzavot_bell.sql) with
// header x-hz-cron. The value is made in the database and kept in hz_config, which
// only the service role can read. Deploy with "Verify JWT" off: the header is the check.
// It takes no input. The push code is the same as in hatzavot-users.

import { createClient } from "npm:@supabase/supabase-js@2";

const URL_ = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const out = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

Deno.serve(async (req) => {
  const got = req.headers.get("x-hz-cron") ?? "";
  if (req.method !== "POST" || got.length < 32) return out(401, { ok: false });
  const db = createClient(URL_, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: c } = await db.from("hz_config").select("value").eq("key", "cron").maybeSingle();
  const want = String(c?.value ?? "");
  let diff = want.length ^ got.length;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ (want.charCodeAt(i) || 0);
  if (want.length < 32 || diff) return out(401, { ok: false });
  const { data, error } = await db.rpc("hz_push_claim");
  if (error) return out(500, { ok: false });
  return out(200, { ok: true, sent: await sendAll(db, data ?? []) });
});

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
