import { test } from "node:test";
import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import { b64url, fromB64url, encryptPayload, vapidHeaders, sendPush, pushTopic } from "../worker/src/webpush.js";

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();

// RFC 8291, Section 5 and Appendix A.
const RFC = {
  plaintext: "When I grow up, I want to be a watermelon",
  auth_secret: "BTBZMqHH6r4Tts7J_aSIgg",
  ua_public: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcx" + "aOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
  as_private: "yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw",
  as_public: "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIg" + "Dll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8",
  salt: "DGv6ra1nlYgDCS1FRnbzlw",
  body:
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27ml" +
    "mlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPT" +
    "pK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
};

test("encrypts the RFC 8291 example exactly", async () => {
  const out = await encryptPayload(enc.encode(RFC.plaintext), RFC.ua_public, RFC.auth_secret, {
    salt: fromB64url(RFC.salt),
    localPrivate: RFC.as_private,
    localPublic: RFC.as_public,
  });
  assert.equal(b64url(out), RFC.body);
});

function hkdf(salt, ikm, info, len) {
  return Buffer.from(nodeCrypto.hkdfSync("sha256", ikm, salt, info, len));
}

test("decrypts its own output", async () => {
  const ua = nodeCrypto.createECDH("prime256v1");
  ua.generateKeys();
  const uaPublic = ua.getPublicKey();
  const auth = nodeCrypto.randomBytes(16);
  const text = '{"hi":1}';

  const body = Buffer.from(await encryptPayload(enc.encode(text), b64url(uaPublic), b64url(auth)));

  const salt = body.subarray(0, 16);
  assert.equal(body.readUInt32BE(16), 4096);
  assert.equal(body[20], 65);
  const asPublic = body.subarray(21, 86);
  const record = body.subarray(86);

  const ecdh = ua.computeSecret(asPublic);
  const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
  const ikm = hkdf(auth, ecdh, keyInfo, 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);

  const decipher = nodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);

  assert.equal(plain[plain.length - 1], 0x02);
  assert.equal(plain.subarray(0, plain.length - 1).toString(), text);
});

async function makeVapidEnv() {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", pair.privateKey);
  const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  return {
    pub: pair.publicKey,
    env: { VAPID_PUBLIC: b64url(raw), VAPID_PRIVATE: jwk.d, VAPID_SUBJECT: "https://runeonline.web.app" },
  };
}

test("vapid JWT verifies and carries the right claims", async () => {
  const { pub, env } = await makeVapidEnv();
  const { authorization } = await vapidHeaders("https://fcm.googleapis.com/fcm/send/abc", env, 1000);
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(authorization);
  assert.ok(m, authorization);
  const [, jwt, k] = m;
  assert.equal(k, env.VAPID_PUBLIC);

  const [h, c, s] = jwt.split(".");
  const dec = new TextDecoder();
  assert.deepEqual(JSON.parse(dec.decode(fromB64url(h))), { typ: "JWT", alg: "ES256" });
  assert.deepEqual(JSON.parse(dec.decode(fromB64url(c))), {
    aud: "https://fcm.googleapis.com",
    exp: 44200,
    sub: "https://runeonline.web.app",
  });
  const sig = fromB64url(s);
  assert.equal(sig.length, 64);
  const ok = await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, sig, enc.encode(`${h}.${c}`));
  assert.equal(ok, true);
});

test("sendPush posts the right headers", async () => {
  const { env } = await makeVapidEnv();
  const ua = nodeCrypto.createECDH("prime256v1");
  ua.generateKeys();
  const device = {
    endpoint: "https://fcm.googleapis.com/fcm/send/abc",
    p256dh: b64url(ua.getPublicKey()),
    auth: b64url(nodeCrypto.randomBytes(16)),
  };
  const opts = { ttl: 45, urgency: "high", topic: await pushTopic("call:abc123") };

  const calls = [];
  const status = await sendPush(env, device, { title: "Sam" }, opts, async (url, init) => {
    calls.push({ url, init });
    return { status: 201 };
  });
  assert.equal(status, 201);
  assert.equal(calls.length, 1);
  const { url, init } = calls[0];
  assert.equal(url, device.endpoint);
  assert.equal(init.method, "POST");
  const headers = new Headers(init.headers);
  assert.equal(headers.get("content-encoding"), "aes128gcm");
  assert.equal(headers.get("content-type"), "application/octet-stream");
  assert.equal(headers.get("ttl"), "45");
  assert.equal(headers.get("urgency"), "high");
  const topic = headers.get("topic");
  assert.ok(topic && topic.length <= 32 && /^[A-Za-z0-9_-]+$/.test(topic), topic);
  assert.match(headers.get("authorization"), /^vapid t=.+, k=.+$/);
  assert.ok(init.body instanceof Uint8Array && init.body.length > 86);

  const failed = await sendPush(env, device, { title: "Sam" }, opts, async () => {
    throw new Error("network down");
  });
  assert.equal(failed, 0);
});

test("vapid JWT is reused until under an hour of it is left", async () => {
  const { env } = await makeVapidEnv();
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  const first = await vapidHeaders(endpoint, env, 1000);
  assert.deepEqual(await vapidHeaders("https://fcm.googleapis.com/fcm/send/other", env, 1100), first);
  // Another push service gets its own.
  assert.notDeepEqual(await vapidHeaders("https://updates.push.services.mozilla.com/wpush/v2/x", env, 1100), first);
  // exp is 44200; at 41000 only 3200 s are left.
  const later = await vapidHeaders(endpoint, env, 41000);
  assert.notDeepEqual(later, first);
  const claims = JSON.parse(new TextDecoder().decode(fromB64url(/^vapid t=[^.]+\.([^.]+)\./.exec(later.authorization)[1])));
  assert.equal(claims.exp, 41000 + 43200);
  // A new key pair never gets the old one's JWT.
  const { env: other } = await makeVapidEnv();
  assert.notDeepEqual(await vapidHeaders(endpoint, other, 41000), later);
});
