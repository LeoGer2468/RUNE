// Firebase: who is asking (ID token checks), which media their posts use, and
// single documents (for phone notifications).
// The Worker has no Firebase password of its own. It reads Firestore with the
// signed-in person's token, so firestore.rules still applies to every read.

import { httpError } from "./http.js";

const JWKS_URL = "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";
let jwksCache = { keys: null, expires: 0 };

// The local emulators are only ever used for a "demo-" project with
// DEV_EMULATOR set (in .dev.vars, which `wrangler deploy` never uploads).
const isEmulator = (env) => env.DEV_EMULATOR === "1" && env.PROJECT_ID.startsWith("demo-");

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

// Returns { uid, token, verified } for a valid Firebase ID token, or throws a 401.
export async function requireUser(request, env) {
  const signIn = () => httpError(401, "Please sign in again.");
  const auth = request.headers.get("authorization") || "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7) : "";
  const parts = token.split(".");
  if (parts.length !== 3) throw signIn();

  let header, payload;
  try {
    header = b64urlJSON(parts[0]);
    payload = b64urlJSON(parts[1]);
  } catch {
    throw signIn();
  }

  const project = env.PROJECT_ID;
  const now = Math.floor(Date.now() / 1000);
  const claimsOk =
    payload.aud === project &&
    payload.iss === `https://securetoken.google.com/${project}` &&
    typeof payload.sub === "string" && /^[A-Za-z0-9]{1,128}$/.test(payload.sub) &&
    payload.exp > now - 30 && payload.iat <= now + 30;
  if (!claimsOk) throw signIn();
  const user = { uid: payload.sub, token, verified: payload.email_verified === true };

  if (header.alg === "none") { // the emulator's unsigned tokens
    if (isEmulator(env)) return user;
    throw signIn();
  }

  if (header.alg !== "RS256" || !header.kid) throw signIn();
  const jwk = (await googleKeys()).find((k) => k.kid === header.kid);
  if (!jwk) throw signIn();
  const key = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  let valid = false;
  try {
    valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch { /* the signature isn't valid base64 */ }
  if (!valid) throw signIn();
  return user;
}

const firestoreHost = (env) => (isEmulator(env) ? "http://127.0.0.1:8080" : "https://firestore.googleapis.com");

// A Firestore REST value as a plain one. Timestamps become milliseconds.
function plainValue(v) {
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return Number(v.doubleValue);
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return Date.parse(v.timestampValue.replace(/(\.\d{3})\d+/, "$1"));
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(plainValue);
  if ("mapValue" in v) return plainFields(v.mapValue.fields);
  if ("referenceValue" in v) return v.referenceValue;
  return null; // bytes and geo points: nothing here uses them
}
const plainFields = (fields = {}) => Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, plainValue(v)]));

// Reads one document as the signed-in person, so firestore.rules decide what
// they may see. Returns null if it doesn't exist or they can't read it.
// path: segments the caller has already checked, e.g. "calls/<id>".
export async function getDocument(env, token, path) {
  const unsure = () => httpError(503, "Couldn't reach the database. Try again.", { retry: true });
  let res;
  try {
    res = await fetch(`${firestoreHost(env)}/v1/projects/${env.PROJECT_ID}/databases/(default)/documents/${path}`, {
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(10000)
    });
  } catch {
    throw unsure();
  }
  if (res.status === 403 || res.status === 404) return null;
  if (!res.ok) throw unsure();
  const doc = await res.json().catch(() => { throw unsure(); });
  return plainFields(doc.fields);
}

// Runs one query. Throws if Firestore can't give a complete answer, so callers
// never mistake "don't know" for "unused".
// filters: [field, op, value], all of which must hold. everywhere: look in every
// collection of that name, however deep.
async function runQuery(env, token, collectionId, fields, filters, everywhere = false) {
  try {
    const res = await fetch(`${firestoreHost(env)}/v1/projects/${env.PROJECT_ID}/databases/(default)/documents:runQuery`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        structuredQuery: {
          select: { fields: fields.map((fieldPath) => ({ fieldPath })) },
          from: [{ collectionId, allDescendants: everywhere }],
          where: { compositeFilter: { op: "AND", filters: filters.map(([fieldPath, op, value]) => ({ fieldFilter: { field: { fieldPath }, op, value } })) } }
        }
      })
    });
    if (!res.ok) throw new Error(`Firestore answered ${res.status}`);
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length || rows.some((r) => r.error || (!r.document && !r.readTime))) throw new Error("Unexpected Firestore answer");
    return rows.map((r) => r.document?.fields).filter(Boolean);
  } catch (e) {
    console.error("Couldn't check what uses these files", e.message);
    throw httpError(503, "Couldn't check what uses this file. Nothing was deleted.", { retry: true });
  }
}

// Of this person's asset ids, which are in use? That means in a post, in a post
// a moderator removed (which may still be put back), or in a message they sent.
export async function idsInUse(env, { uid, token }, ids) {
  const used = new Set();
  const add = (doc) => (doc.mediaIds?.arrayValue?.values || []).forEach((v) => used.add(v.stringValue));
  if (!ids.length) return used;
  const removed = await runQuery(env, token, "removedPosts", ["mediaIds", "status"], [["authorId", "EQUAL", { stringValue: uid }]]);
  removed.filter((d) => d.status?.stringValue !== "restored").forEach(add);
  for (let i = 0; i < ids.length; i += 30) { // array-contains-any takes up to 30 values
    const values = ids.slice(i, i + 30).map((stringValue) => ({ stringValue }));
    const any = ["mediaIds", "ARRAY_CONTAINS_ANY", { arrayValue: { values } }];
    // Only this person's own posts can hold their files, and the rules only answer for those
    // (other people's may be private).
    (await runQuery(env, token, "posts", ["mediaIds"], [["authorId", "EQUAL", { stringValue: uid }], any])).forEach(add);
    // authorId in communities, senderId in direct messages. The rules let people search their own.
    for (const field of ["authorId", "senderId"]) {
      (await runQuery(env, token, "messages", ["mediaIds"], [[field, "EQUAL", { stringValue: uid }], any], true)).forEach(add);
    }
  }
  return used;
}
