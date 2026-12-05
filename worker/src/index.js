// RUNE media Worker (Cloudflare Workers + R2).
//
//   PUT    /upload          store a photo or video for the signed-in user
//   GET    /media/<key>     serve a stored file (supports Range for video)
//   DELETE /media/<key>     delete one of your own files
//
// Uploads and deletes need a Firebase ID token ("Authorization: Bearer …"),
// verified here against Google's public keys, so only RUNE accounts can write
// and each person can only touch files under media/<their uid>/.

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

// What can be uploaded. Photos are re-encoded to JPEG in the browser before upload.
const TYPES = {
  "image/jpeg": { ext: "jpg", max: 8 * 1024 * 1024, magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  "video/mp4": { ext: "mp4", max: 50 * 1024 * 1024, magic: isFtyp },
  "video/quicktime": { ext: "mov", max: 50 * 1024 * 1024, magic: isFtyp },
  "video/webm": { ext: "webm", max: 50 * 1024 * 1024, magic: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3 }
};
const CONTENT_TYPE_BY_EXT = Object.fromEntries(Object.entries(TYPES).map(([t, v]) => [v.ext, t]));
const USER_QUOTA = 300 * 1024 * 1024; // total storage per person
const KEY_RE = /^media\/([A-Za-z0-9]{1,128})\/([a-f0-9]{32})\.(jpg|mp4|mov|webm)$/;

function isFtyp(b) {
  return b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70; // "ftyp"
}

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    try {
      const url = new URL(request.url);
      let res;
      if (url.pathname === "/upload" && request.method === "PUT") res = await upload(request, env);
      else if (url.pathname.startsWith("/media/") && (request.method === "GET" || request.method === "HEAD")) res = await serve(request, env, url);
      else if (url.pathname.startsWith("/media/") && request.method === "DELETE") res = await remove(request, env, url);
      else res = json({ error: "Not found" }, 404);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      const status = e.status || 500;
      if (status === 500) console.error(e);
      return json({ error: status === 500 ? "Server error" : e.message }, status, cors);
    }
  }
};

/* ─── Routes ──────────────────────────────────────────────────────────── */

async function upload(request, env) {
  const uid = await requireUser(request, env);
  const type = (request.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  const spec = TYPES[type];
  if (!spec) throw httpError(415, "Only JPEG photos and MP4, MOV or WebM videos can be uploaded.");
  const size = Number(request.headers.get("content-length"));
  if (!size) throw httpError(411, "The upload is missing its size.");
  if (size > spec.max) throw httpError(413, `That file is too large (limit ${spec.max / 1024 / 1024} MB).`);

  if ((await usedBytes(env, uid)) + size > USER_QUOTA) {
    throw httpError(413, "You've used all your media storage. Delete some posts with photos or clips to free up space.");
  }

  const key = `media/${uid}/${crypto.randomUUID().replaceAll("-", "")}.${spec.ext}`;
  await env.BUCKET.put(key, request.body, { httpMetadata: { contentType: type } });

  // Check the file really is what it claims to be; remove it if not.
  const head = await env.BUCKET.get(key, { range: { offset: 0, length: 16 } });
  const bytes = new Uint8Array(head ? await head.arrayBuffer() : []);
  if (!spec.magic(bytes)) {
    await env.BUCKET.delete(key);
    throw httpError(415, "That file doesn't look like a valid photo or video.");
  }
  return json({ key }, 201);
}

async function serve(request, env, url) {
  const key = decodeURIComponent(url.pathname.slice(1));
  const m = KEY_RE.exec(key);
  if (!m) return json({ error: "Not found" }, 404);

  const object = await env.BUCKET.get(key, { range: request.headers, onlyIf: request.headers });
  if (!object) return json({ error: "Not found" }, 404);

  const headers = new Headers();
  headers.set("content-type", CONTENT_TYPE_BY_EXT[m[3]]); // never trust stored metadata for this
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "public, max-age=31536000, immutable");
  headers.set("accept-ranges", "bytes");
  headers.set("x-content-type-options", "nosniff");
  headers.set("content-security-policy", "default-src 'none'; sandbox");
  headers.set("cross-origin-resource-policy", "cross-origin");

  if (!("body" in object)) return new Response(null, { status: 304, headers }); // matched If-None-Match
  const body = request.method === "HEAD" ? null : object.body;
  if (object.range && request.headers.has("range")) {
    const r = object.range;
    const offset = "suffix" in r ? object.size - r.suffix : r.offset ?? 0;
    const length = "suffix" in r ? r.suffix : r.length ?? object.size - offset;
    headers.set("content-range", `bytes ${offset}-${offset + length - 1}/${object.size}`);
    headers.set("content-length", String(length));
    return new Response(body, { status: 206, headers });
  }
  headers.set("content-length", String(object.size));
  return new Response(body, { status: 200, headers });
}

async function remove(request, env, url) {
  const uid = await requireUser(request, env);
  const key = decodeURIComponent(url.pathname.slice(1));
  const m = KEY_RE.exec(key);
  if (!m) return json({ error: "Not found" }, 404);
  if (m[1] !== uid) throw httpError(403, "You can only delete your own files.");
  await env.BUCKET.delete(key);
  return new Response(null, { status: 204 });
}

/* ─── Helpers ─────────────────────────────────────────────────────────── */

async function usedBytes(env, uid) {
  let total = 0;
  let cursor;
  do {
    const page = await env.BUCKET.list({ prefix: `media/${uid}/`, cursor, limit: 1000 });
    for (const o of page.objects) total += o.size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return total;
}

function corsHeaders(request, env) {
  const origin = request.headers.get("origin");
  const allowed = (env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
  const headers = {
    "access-control-allow-methods": "GET, HEAD, PUT, DELETE, OPTIONS",
    "access-control-allow-headers": "authorization, content-type, range",
    "access-control-expose-headers": "content-length, content-range",
    "access-control-max-age": "86400",
    vary: "origin"
  };
  if (origin && allowed.includes(origin)) headers["access-control-allow-origin"] = origin;
  return headers;
}

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...extra } });

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

/* ─── Firebase ID token verification ──────────────────────────────────── */

let jwksCache = { keys: null, expires: 0 };

async function googleKeys() {
  if (jwksCache.keys && Date.now() < jwksCache.expires) return jwksCache.keys;
  const res = await fetch(JWKS_URL);
  if (!res.ok) throw new Error("Couldn't fetch Google signing keys");
  const { keys } = await res.json();
  const maxAge = Number(/max-age=(\d+)/.exec(res.headers.get("cache-control") || "")?.[1] || 3600);
  jwksCache = { keys, expires: Date.now() + maxAge * 1000 };
  return keys;
}

const b64urlBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJSON = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function requireUser(request, env) {
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 3) throw httpError(401, "Please sign in again.");

  let header, payload;
  try {
    header = b64urlJSON(parts[0]);
    payload = b64urlJSON(parts[1]);
  } catch {
    throw httpError(401, "Please sign in again.");
  }

  const project = env.PROJECT_ID;
  const now = Math.floor(Date.now() / 1000);
  const claimsOk =
    payload.aud === project &&
    payload.iss === `https://securetoken.google.com/${project}` &&
    typeof payload.sub === "string" && payload.sub.length > 0 && payload.sub.length <= 128 &&
    payload.exp > now - 30 && payload.iat <= now + 30;
  if (!claimsOk) throw httpError(401, "Please sign in again.");

  // The local Firebase emulator issues unsigned tokens. Accept them only for
  // a "demo-" project and only when DEV_EMULATOR is set (in .dev.vars, which
  // `wrangler deploy` never uploads).
  if (header.alg === "none") {
    if (env.DEV_EMULATOR === "1" && project.startsWith("demo-")) return payload.sub;
    throw httpError(401, "Please sign in again.");
  }

  if (header.alg !== "RS256" || !header.kid) throw httpError(401, "Please sign in again.");
  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw httpError(401, "Please sign in again.");
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
  );
  if (!valid) throw httpError(401, "Please sign in again.");
  return payload.sub;
}
