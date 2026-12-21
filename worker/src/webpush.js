// Web Push: message encryption (RFC 8291, aes128gcm from RFC 8188) and VAPID
// (RFC 8292). WebCrypto only, so it runs the same on Workers and in Node.

const subtle = crypto.subtle;
const enc = new TextEncoder();
const RECORD_SIZE = 4096;

export function b64url(bytes) {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromB64url(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// A P-256 private key as a JWK: d, plus x and y from the 65-byte public point.
function privateJwk(privateB64, publicB64) {
  const pub = fromB64url(publicB64);
  return {
    kty: "EC",
    crv: "P-256",
    d: privateB64,
    x: b64url(pub.subarray(1, 33)),
    y: b64url(pub.subarray(33, 65)),
    ext: true,
  };
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  const bits = await subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, bytes * 8);
  return new Uint8Array(bits);
}

// Returns the whole aes128gcm body: header (salt, rs, idlen, our public key),
// then a single record holding the plaintext and the 0x02 delimiter.
export async function encryptPayload(plaintext, p256dh, auth, opts = {}) {
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  const salt = opts.salt || crypto.getRandomValues(new Uint8Array(16));

  let localPrivateKey, asPublic;
  if (opts.localPrivate && opts.localPublic) {
    localPrivateKey = await subtle.importKey("jwk", privateJwk(opts.localPrivate, opts.localPublic), { name: "ECDH", namedCurve: "P-256" }, false, ["deriveBits"]);
    asPublic = fromB64url(opts.localPublic);
  } else {
    const pair = await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
    localPrivateKey = pair.privateKey;
    asPublic = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  }

  const uaKey = await subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: uaKey }, localPrivateKey, 256));

  const keyInfo = concat(enc.encode("WebPush: info\0"), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const record = new Uint8Array(await subtle.encrypt({ name: "AES-GCM", iv: nonce }, aesKey, concat(plaintext, new Uint8Array([2]))));

  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, RECORD_SIZE);
  header[20] = asPublic.length;
  header.set(asPublic, 21);
  return concat(header, record);
}

// Free Workers get 10 ms of CPU per request, so the imported key and each push
// service's signed JWT are kept between requests while this copy stays warm.
const JWT_LIFE = 43200;  // 12 hours (push services allow up to 24)
const JWT_REUSE = 3600;  // sign a new one once less than an hour is left
let signingKey = { id: "", key: null };
const jwts = new Map();  // "<public>|<subject>|<audience>" -> { exp, authorization }

async function vapidKey(env) {
  const id = `${env.VAPID_PUBLIC}|${env.VAPID_PRIVATE}`;
  if (signingKey.id !== id) {
    const key = await subtle.importKey("jwk", privateJwk(env.VAPID_PRIVATE, env.VAPID_PUBLIC), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
    signingKey = { id, key };
  }
  return signingKey.key;
}

// Authorization header for one push service, signed with the VAPID key.
export async function vapidHeaders(endpoint, env, nowSec) {
  const aud = new URL(endpoint).origin;
  const cacheId = `${env.VAPID_PUBLIC}|${env.VAPID_SUBJECT}|${aud}`;
  const hit = jwts.get(cacheId);
  const left = hit ? hit.exp - nowSec : 0;
  if (left > JWT_REUSE && left <= JWT_LIFE) return { authorization: hit.authorization };

  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = nowSec + JWT_LIFE;
  const claims = b64url(enc.encode(JSON.stringify({ aud, exp, sub: env.VAPID_SUBJECT })));
  const unsigned = `${header}.${claims}`;
  // WebCrypto ECDSA signatures are already raw r||s (64 bytes), as JWS wants.
  const sig = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, await vapidKey(env), enc.encode(unsigned)));
  const authorization = `vapid t=${unsigned}.${b64url(sig)}, k=${env.VAPID_PUBLIC}`;
  if (jwts.size > 50) jwts.clear(); // only a handful of push services exist
  jwts.set(cacheId, { exp, authorization });
  return { authorization };
}

// The Topic header for a tag: a newer push with the same topic replaces one a
// phone hasn't fetched yet. At most 32 URL-safe characters.
export async function pushTopic(tag) {
  return b64url(new Uint8Array(await subtle.digest("SHA-256", enc.encode(tag)))).slice(0, 32);
}

const SEND_WAIT = 5000; // ms before a push service that doesn't answer is given up on

// Sends one push. opts.topic comes from pushTopic, made once per event.
// Returns the push service's HTTP status, or 0 on a network error or timeout.
// Throws (before any request) if the device keys or the VAPID settings are malformed.
export async function sendPush(env, device, payload, opts, fetchFn = fetch) {
  const body = await encryptPayload(enc.encode(JSON.stringify(payload)), device.p256dh, device.auth);
  const { authorization } = await vapidHeaders(device.endpoint, env, Math.floor(Date.now() / 1000));
  try {
    const res = await fetchFn(device.endpoint, {
      method: "POST",
      headers: {
        authorization,
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(opts.ttl),
        urgency: opts.urgency,
        topic: opts.topic,
      },
      body,
      signal: AbortSignal.timeout(SEND_WAIT),
    });
    return res.status;
  } catch {
    return 0;
  }
}
