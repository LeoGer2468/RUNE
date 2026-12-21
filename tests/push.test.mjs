import { test } from "node:test";
import assert from "node:assert/strict";
import nodeCrypto from "node:crypto";
import { routePush, deliver, DEFAULT_TYPES } from "../worker/src/push.js";
import { getDocument } from "../worker/src/firebase.js";
import worker from "../worker/src/index.js";
import { b64url } from "../worker/src/webpush.js";

const subtle = globalThis.crypto.subtle;
const NOW = 1_800_000_000_000;
const SITE = "https://runeonline.web.app";

const vapid = await (async () => {
  const pair = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await subtle.exportKey("jwk", pair.privateKey);
  const raw = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
  return { VAPID_PUBLIC: b64url(raw), VAPID_PRIVATE: jwk.d, VAPID_SUBJECT: SITE };
})();

/* ─── Fakes ───────────────────────────────────────────────────────────── */

function memKV(init = {}) {
  const m = new Map(Object.entries(init).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    writes: 0,
    async get(k, type) {
      const v = m.get(k);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    },
    async put(k, v) {
      this.writes++;
      m.set(k, v);
    },
    async delete(k) {
      this.writes++;
      m.delete(k);
    },
    read(k) {
      const v = m.get(k);
      return v === undefined ? undefined : JSON.parse(v);
    },
  };
}

// Device keys, so payloads can be decrypted the way a browser would.
const secrets = new Map();
function device(name, added = 1, host = "https://fcm.googleapis.com/fcm/send/") {
  const ua = nodeCrypto.createECDH("prime256v1");
  ua.generateKeys();
  const auth = nodeCrypto.randomBytes(16);
  const endpoint = host + name;
  secrets.set(endpoint, { ua, auth });
  return { endpoint, p256dh: b64url(ua.getPublicKey()), auth: b64url(auth), added };
}

const hkdf = (salt, ikm, info, len) => Buffer.from(nodeCrypto.hkdfSync("sha256", ikm, salt, info, len));
function decrypt(endpoint, body) {
  const { ua, auth } = secrets.get(endpoint);
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const asPublic = buf.subarray(21, 86);
  const record = buf.subarray(86);
  const ikm = hkdf(auth, ua.computeSecret(asPublic), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const decipher = nodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(record.subarray(record.length - 16));
  const plain = Buffer.concat([decipher.update(record.subarray(0, record.length - 16)), decipher.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString());
}

function world({ docs = {}, records = {}, statusFor = {}, env: extra = {} } = {}) {
  const kv = memKV(Object.fromEntries(Object.entries(records).map(([uid, r]) => [`push:${uid}`, r])));
  const env = { PUSH: kv, PROJECT_ID: "demo-rune", ...vapid, ...extra };
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, headers: new Headers(init.headers) });
    return { status: statusFor[url] ?? 201 };
  };
  const seen = new Set();
  const deps = {
    fetch,
    now: () => NOW,
    seen: { has: async (k) => seen.has(k), add: async (k) => void seen.add(k) },
    getDocument: async (_env, token, path) => {
      assert.equal(token, "tok");
      return Object.hasOwn(docs, path) ? structuredClone(docs[path]) : null;
    },
    log: () => {},
  };
  return { env, kv, deps, calls, payload: (i = 0) => decrypt(calls[i].url, calls[i].init.body) };
}

const SAM = { uid: "sam", token: "tok", verified: true };
const USERS = { "users/sam": { displayName: "Sam", username: "sam" } };
const ZERO = { sent: 0, skipped: 0, removed: 0 };
const rec = (devices, more = {}) => ({ devices, quiet: [], ...more });

const chat = (msg = {}, conv = {}) => ({
  ...USERS,
  "conversations/c1/messages/m1": { senderId: "sam", body: "are you on tonight?", createdAt: NOW - 5000, ...msg },
  "conversations/c1": { members: ["bo", "sam"], ...conv },
});
const MSG = { kind: "message", cid: "c1", mid: "m1" };

/* ─── deliver ─────────────────────────────────────────────────────────── */

test("sends a message to the other member", async () => {
  const w = world({ docs: chat(), records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), { sent: 1, skipped: 0, removed: 0 });
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.payload(), { title: "Sam", body: "are you on tonight?", url: `${SITE}/#/dms/sam`, tag: "chat:c1", id: "message:m1" });
  assert.equal(w.calls[0].headers.get("ttl"), "86400");
  assert.equal(w.calls[0].headers.get("urgency"), "high");
});

test("refuses a message the caller didn't send", async () => {
  const w = world({ docs: chat({ senderId: "bo" }), records: { bo: rec([device("bo1")]), sam: rec([device("sam1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), ZERO);
  assert.equal(w.calls.length, 0);
});

test("refuses a message older than 120 seconds", async () => {
  const w = world({ docs: chat({ createdAt: NOW - 121000 }), records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), ZERO);
  assert.equal(w.calls.length, 0);
});

test("refuses a message that can't be read", async () => {
  const w = world({ docs: USERS, records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), ZERO);
  assert.equal(w.calls.length, 0);
});

test("sends each event once", async () => {
  const w = world({ docs: chat(), records: { bo: rec([device("bo1")]) } });
  assert.equal((await deliver(MSG, w.env, SAM, w.deps)).sent, 1);
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), ZERO);
  assert.equal(w.calls.length, 1);
});

test("a refused event isn't marked as sent", async () => {
  const w = world({ docs: chat({ createdAt: NOW - 121000 }), records: { bo: rec([device("bo1")]) } });
  await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(await w.deps.seen.has("message:c1/m1"), false);
});

test("message request pushes as Requests without text", async () => {
  const w = world({ docs: chat({}, { pending: "bo" }), records: { bo: rec([device("bo1")]) } });
  assert.equal((await deliver(MSG, w.env, SAM, w.deps)).sent, 1);
  assert.equal(w.payload().body, "Sam wants to message you");
  assert.equal(w.payload().title, "Sam");

  const off = world({ docs: chat({}, { pending: "bo" }), records: { bo: rec([device("bo1")], { types: { requests: false } }) } });
  assert.deepEqual(await deliver(MSG, off.env, SAM, off.deps), { sent: 0, skipped: 1, removed: 0 });
  assert.equal(off.calls.length, 0);
});

test("showText off hides the message", async () => {
  const w = world({ docs: chat(), records: { bo: rec([device("bo1")], { showText: false }) } });
  await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(w.payload().body, "New message from Sam");
});

test("a photo with no words says so", async () => {
  const w = world({ docs: chat({ body: "", media: [{ type: "image", id: "x" }] }), records: { bo: rec([device("bo1")]) } });
  await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(w.payload().body, "sent a photo");
});

test("long messages are cut to about 120 characters", async () => {
  const w = world({ docs: chat({ body: "a".repeat(300) }), records: { bo: rec([device("bo1")]) } });
  await deliver(MSG, w.env, SAM, w.deps);
  assert.ok(w.payload().body.length <= 121, w.payload().body.length);
  assert.ok(w.payload().body.startsWith("a".repeat(100)));
});

test("skips a quiet sender in a group", async () => {
  const docs = chat({}, { group: true, name: "Weekend plans", members: ["sam", "bo", "cy"] });
  const w = world({ docs, records: { bo: rec([device("bo1")], { quiet: ["sam"] }), cy: rec([device("cy1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), { sent: 1, skipped: 1, removed: 0 });
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, "https://fcm.googleapis.com/fcm/send/cy1");
  assert.deepEqual(w.payload(), { title: "Sam in Weekend plans", body: "are you on tonight?", url: `${SITE}/#/dms/+c1`, tag: "chat:c1", id: "message:m1" });
});

test("a device that can't be encrypted for doesn't stop the others", async () => {
  const docs = chat({}, { group: true, name: "G", members: ["sam", "bo", "cy"] });
  const broken = { ...device("bo1"), p256dh: "garbage!!" };
  const w = world({ docs, records: { bo: rec([broken]), cy: rec([device("cy1")]) } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), { sent: 1, skipped: 0, removed: 0 });
  assert.equal(w.calls.length, 1);
  assert.equal(w.calls[0].url, "https://fcm.googleapis.com/fcm/send/cy1");
  assert.equal(w.kv.read("push:bo").devices.length, 1); // kept
});

test("likes are off by default", async () => {
  const docs = { ...USERS, "notifications/n1": { type: "like", actorId: "sam", recipientId: "bo", postId: "p1", createdAt: NOW - 1000 } };
  const w = world({ docs, records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver({ kind: "notice", nid: "n1" }, w.env, SAM, w.deps), { sent: 0, skipped: 1, removed: 0 });
  assert.equal(w.calls.length, 0);
  assert.equal(DEFAULT_TYPES.likes, false);
});

test("notice url and text", async () => {
  const docs = { ...USERS, "notifications/n1": { type: "comment", actorId: "sam", recipientId: "bo", postId: "p1", createdAt: NOW - 1000 } };
  const w = world({ docs, records: { bo: rec([device("bo1")]) } });
  assert.equal((await deliver({ kind: "notice", nid: "n1" }, w.env, SAM, w.deps)).sent, 1);
  assert.deepEqual(w.payload(), { title: "Sam", body: "Sam wrote back", url: `${SITE}/#/p/p1`, tag: "notice:comment", id: "notice:n1" });
  assert.equal(w.calls[0].headers.get("urgency"), "normal");
  assert.equal(w.calls[0].headers.get("ttl"), "86400");
});

test("notice links for people, friends and rooms", async () => {
  const cases = [
    [{ type: "follow" }, "/#/u/sam"],
    [{ type: "friend_request" }, "/#/friends"],
    [{ type: "room", communityId: "k1", roomId: "r1" }, "/#/communities/k1/r1"],
  ];
  for (const [n, url] of cases) {
    const docs = { ...USERS, "notifications/n1": { actorId: "sam", recipientId: "bo", createdAt: NOW - 1000, ...n } };
    const w = world({ docs, records: { bo: rec([device("bo1")]) } });
    await deliver({ kind: "notice", nid: "n1" }, w.env, SAM, w.deps);
    assert.equal(w.payload().url, SITE + url, n.type);
  }
});

test("refuses a notice from someone else", async () => {
  const docs = { ...USERS, "notifications/n1": { type: "comment", actorId: "bo", recipientId: "cy", postId: "p1", createdAt: NOW - 1000 } };
  const w = world({ docs, records: { cy: rec([device("cy1")]) } });
  assert.deepEqual(await deliver({ kind: "notice", nid: "n1" }, w.env, SAM, w.deps), ZERO);
  assert.equal(w.calls.length, 0);
});

test("group invite pushes under Messages", async () => {
  const docs = { ...USERS, "groupInvites/c1_bo": { cid: "c1", from: "sam", to: "bo", name: "G", createdAt: NOW - 1000 } };
  const w = world({ docs, records: { bo: rec([device("bo1")]) } });
  assert.equal((await deliver({ kind: "invite", id: "c1_bo" }, w.env, SAM, w.deps)).sent, 1);
  assert.deepEqual(w.payload(), { title: "Sam", body: "Sam invited you to a group", url: `${SITE}/#/dms`, tag: "invite:c1_bo", id: "invite:c1_bo" });

  const off = world({ docs, records: { bo: rec([device("bo1")], { types: { messages: false } }) } });
  await deliver({ kind: "invite", id: "c1_bo" }, off.env, SAM, off.deps);
  assert.equal(off.calls.length, 0);
});

test("call pushes with ttl 45 and only while ringing", async () => {
  const call = (c) => ({ ...USERS, "calls/k1": { caller: "sam", callee: "bo", members: ["sam", "bo"], status: "ringing", video: false, createdAt: NOW - 10000, ...c } });
  const w = world({ docs: call(), records: { bo: rec([device("bo1")]) } });
  assert.equal((await deliver({ kind: "call", id: "k1" }, w.env, SAM, w.deps)).sent, 1);
  assert.equal(w.calls[0].headers.get("ttl"), "45");
  assert.equal(w.calls[0].headers.get("urgency"), "high");
  assert.deepEqual(w.payload(), { title: "Sam is calling you", body: "", url: `${SITE}/#/dms/sam`, tag: "call:k1", id: "call:k1" });

  const video = world({ docs: call({ video: true }), records: { bo: rec([device("bo1")]) } });
  await deliver({ kind: "call", id: "k1" }, video.env, SAM, video.deps);
  assert.equal(video.payload().title, "Sam is video calling you");

  const ended = world({ docs: call({ status: "ended" }), records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver({ kind: "call", id: "k1" }, ended.env, SAM, ended.deps), ZERO);
  assert.equal(ended.calls.length, 0);

  const old = world({ docs: call({ createdAt: NOW - 46000 }), records: { bo: rec([device("bo1")]) } });
  assert.deepEqual(await deliver({ kind: "call", id: "k1" }, old.env, SAM, old.deps), ZERO);
  assert.equal(old.calls.length, 0);
});

test("drops dead devices", async () => {
  const live = device("bo1", 1), dead = device("bo2", 2);
  const w = world({ docs: chat(), records: { bo: rec([live, dead]) }, statusFor: { [dead.endpoint]: 410 } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), { sent: 1, skipped: 0, removed: 1 });
  assert.deepEqual(w.kv.read("push:bo").devices.map((d) => d.endpoint), [live.endpoint]);
  assert.equal(w.kv.writes, 1);
});

test("removes the whole record when its last device is dead", async () => {
  const dead = device("bo1");
  const w = world({ docs: chat(), records: { bo: rec([dead], { quiet: ["cy"] }) }, statusFor: { [dead.endpoint]: 410 } });
  assert.deepEqual(await deliver(MSG, w.env, SAM, w.deps), { sent: 0, skipped: 0, removed: 1 });
  assert.equal(w.kv.read("push:bo"), undefined);
  assert.equal(w.kv.writes, 1);
});

test("a normal send writes nothing to KV", async () => {
  const w = world({ docs: chat(), records: { bo: rec([device("bo1")]) } });
  await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(w.kv.writes, 0);
});

test("caps a big group at 42 sends", async () => {
  const members = ["sam", ...Array.from({ length: 20 }, (_, i) => `m${i}`)];
  const records = {};
  const newest = [];
  for (const m of members.slice(1)) {
    const devices = [1, 2, 3, 4, 5].map((n) => device(`${m}d${n}`, n));
    newest.push(devices[4].endpoint);
    records[m] = rec(devices);
  }
  const w = world({ docs: chat({}, { group: true, name: "Big", members }), records });
  const result = await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(w.calls.length, 42);
  assert.equal(result.sent, 42);
  const sentTo = new Set(w.calls.map((c) => c.url));
  for (const e of newest) assert.ok(sentTo.has(e), e);
});

// A group of 20 others with 5 devices each: far more than one event can reach.
function bigGroup() {
  const members = ["sam", ...Array.from({ length: 20 }, (_, i) => `m${i}`)];
  const records = Object.fromEntries(members.slice(1).map((m) => [m, rec([1, 2, 3, 4, 5].map((n) => device(`${m}d${n}`, n)))]));
  return world({ docs: chat({}, { group: true, name: "Big", members }), records });
}

test("sends in batches of 6, newest devices first, each batch after the last", async () => {
  const w = bigGroup();
  const order = [];
  let open = 0, most = 0;
  w.deps.fetch = async (url) => {
    order.push(url);
    most = Math.max(most, ++open);
    // Later ones in a batch answer first, so a batch that isn't awaited would show.
    await new Promise((r) => setTimeout(r, 6 - (order.length % 6)));
    open--;
    return { status: 201 };
  };
  assert.equal((await deliver(MSG, w.env, SAM, w.deps)).sent, 42);
  assert.equal(most, 6);
  // How recent each device is: everyone's newest (5) goes out before anyone's next (4).
  // Within a batch, whichever is encrypted first goes first.
  const added = order.map((url) => Number(url.slice(-1)));
  const batches = Array.from({ length: 7 }, (_, i) => added.slice(i * 6, i * 6 + 6).sort((a, b) => b - a));
  assert.deepEqual(batches.flat(), [...Array(20).fill(5), ...Array(20).fill(4), 3, 3]);
});

test("a failing send doesn't stop later batches", async () => {
  const w = bigGroup();
  let calls = 0;
  w.deps.fetch = async () => {
    if (++calls <= 6) throw new Error("network down");
    return { status: calls === 8 ? 500 : 201 };
  };
  assert.equal((await deliver(MSG, w.env, SAM, w.deps)).sent, 42 - 7);
  assert.equal(calls, 42);
});

test("hashes the topic once per event", async (t) => {
  const w = bigGroup();
  const digest = t.mock.method(subtle, "digest");
  await deliver(MSG, w.env, SAM, w.deps);
  assert.equal(digest.mock.callCount(), 1);
  const topics = new Set(w.calls.map((c) => c.headers.get("topic")));
  assert.deepEqual([...topics], [nodeCrypto.createHash("sha256").update("chat:c1").digest("base64url").slice(0, 32)]);
});

/* ─── routes ──────────────────────────────────────────────────────────── */

const req = (method, path, body) =>
  new Request(`https://rune-media.example${path}`, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const ctx = () => {
  const waiting = [];
  return { waiting, waitUntil: (p) => waiting.push(p) };
};

test("POST /push answers 202 and sends in the background", async () => {
  const w = world({ docs: chat(), records: { bo: rec([device("bo1")]) } });
  const c = ctx();
  const res = await routePush(req("POST", "/push", MSG), w.env, c, SAM, w.deps);
  assert.equal(res.status, 202);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(c.waiting.length, 1);
  await Promise.all(c.waiting);
  assert.equal(w.calls.length, 1);
});

test("POST /push refuses bad events", async () => {
  const w = world();
  for (const body of [{ kind: "message", cid: "c/1", mid: "m1" }, { kind: "message", cid: "c1" }, { kind: "spam", id: "x" }, { kind: "notice", nid: "a".repeat(201) }, "nope"]) {
    const c = ctx();
    const res = await routePush(req("POST", "/push", body), w.env, c, SAM, w.deps);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(c.waiting.length, 0);
  }
});

test("push routes answer 503 until push is set up", async () => {
  for (const env of [{ PROJECT_ID: "demo-rune", ...vapid }, { PROJECT_ID: "demo-rune", ...vapid, PUSH: memKV(), VAPID_PRIVATE: "" }]) {
    const res = await routePush(req("GET", "/push/settings"), env, ctx(), SAM);
    assert.equal(res.status, 503);
    assert.equal((await res.json()).error, "Phone notifications aren't set up yet.");
  }
});

test("unknown push routes are not found", async () => {
  const w = world();
  assert.equal((await routePush(req("GET", "/push/nope"), w.env, ctx(), SAM, w.deps)).status, 404);
  assert.equal((await routePush(req("GET", "/push"), w.env, ctx(), SAM, w.deps)).status, 404);
});

const sub = (d) => ({ endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } });

test("adds a device", async () => {
  const w = world();
  const d = device("me1");
  const res = await routePush(req("POST", "/push/devices", { ...sub(d), expirationTime: null }), w.env, ctx(), SAM, w.deps);
  assert.equal(res.status, 201);
  assert.deepEqual(w.kv.read("push:sam").devices, [{ endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, added: NOW }]);

  // The same endpoint again replaces it.
  await routePush(req("POST", "/push/devices", sub(d)), w.env, ctx(), SAM, w.deps);
  assert.equal(w.kv.read("push:sam").devices.length, 1);
});

test("a device can bring its choices and quiet list, in one write", async () => {
  const w = world();
  const d = device("me1");
  const res = await routePush(req("POST", "/push/devices", { ...sub(d), types: { likes: true }, showText: false, quiet: ["bo", "bo"] }), w.env, ctx(), SAM, w.deps);
  assert.equal(res.status, 201);
  assert.equal(w.kv.writes, 1);
  assert.deepEqual(w.kv.read("push:sam"), { devices: [{ endpoint: d.endpoint, p256dh: d.p256dh, auth: d.auth, added: NOW }], types: { likes: true }, showText: false, quiet: ["bo"] });
});

test("choices already stored win over a device's; its quiet list replaces the stored one", async () => {
  const w = world({ records: { sam: rec([device("me1")], { types: { likes: false }, showText: false, quiet: ["old"] }) } });
  await routePush(req("POST", "/push/devices", { ...sub(device("me2")), types: { likes: true, follows: false }, showText: true, quiet: ["bo"] }), w.env, ctx(), SAM, w.deps);
  const got = w.kv.read("push:sam");
  assert.equal(got.showText, false);
  assert.deepEqual(got.types, { likes: false, follows: false }); // follows was never stored, so the device's stands
  assert.deepEqual(got.quiet, ["bo"]);
  assert.equal(got.devices.length, 2);
  assert.equal(w.kv.writes, 1);
});

test("a device's bad choices are refused as PUT refuses them", async () => {
  const w = world();
  for (const extra of [{ types: { spam: true } }, { types: { likes: "yes" } }, { types: [] }, { showText: "no" }, { quiet: "abc" }, { quiet: ["a/b"] }, { quiet: Array.from({ length: 2001 }, (_, i) => `u${i}`) }]) {
    const post = await routePush(req("POST", "/push/devices", { ...sub(device("x")), ...extra }), w.env, ctx(), SAM, w.deps);
    const put = await routePush(req("PUT", "/push/settings", extra), w.env, ctx(), SAM, w.deps);
    assert.equal(post.status, 400, JSON.stringify(extra).slice(0, 40));
    assert.deepEqual([post.status, await post.json()], [put.status, await put.json()]);
  }
  assert.equal(w.kv.writes, 0);
});

test("accepts each push service", async () => {
  const w = world();
  for (const host of ["https://updates.push.services.mozilla.com/wpush/v2/", "https://web.push.apple.com/", "https://wns2-par02p.notify.windows.com/w/?token="]) {
    const res = await routePush(req("POST", "/push/devices", sub(device("x", 1, host))), w.env, ctx(), SAM, w.deps);
    assert.equal(res.status, 201, host);
  }
});

test("refuses a non-push endpoint", async () => {
  const w = world({ records: { sam: rec([device("me1")]) } });
  const before = JSON.stringify(w.kv.read("push:sam"));
  const good = device("x");
  for (const endpoint of ["https://evil.example/x", "http://fcm.googleapis.com/fcm/send/x", "https://fcm.googleapis.com.evil.example/x", "https://push.apple.com.evil.example/x", "https://fcm.googleapis.com@evil.example/x"]) {
    const res = await routePush(req("POST", "/push/devices", { ...sub(good), endpoint }), w.env, ctx(), SAM, w.deps);
    assert.equal(res.status, 400, endpoint);
    assert.equal(typeof (await res.json()).error, "string");
  }
  assert.equal(JSON.stringify(w.kv.read("push:sam")), before);
  assert.equal(w.kv.writes, 0);
});

test("refuses bad device keys", async () => {
  const w = world();
  const d = device("x");
  const bad = [
    { ...sub(d), keys: { p256dh: b64url(new Uint8Array(65)), auth: d.auth } }, // doesn't start with 0x04
    { ...sub(d), keys: { p256dh: d.p256dh.slice(0, 20), auth: d.auth } },
    { ...sub(d), keys: { p256dh: d.p256dh, auth: b64url(new Uint8Array(8)) } },
    { ...sub(d), keys: { p256dh: d.p256dh, auth: "***" } },
    { endpoint: d.endpoint },
  ];
  for (const body of bad) assert.equal((await routePush(req("POST", "/push/devices", body), w.env, ctx(), SAM, w.deps)).status, 400, JSON.stringify(body.keys));
  assert.equal(w.kv.writes, 0);
});

test("keeps at most 5 devices", async () => {
  const old = [1, 2, 3, 4, 5].map((n) => device(`me${n}`, n));
  const w = world({ records: { sam: rec(old) } });
  const sixth = device("me6");
  assert.equal((await routePush(req("POST", "/push/devices", sub(sixth)), w.env, ctx(), SAM, w.deps)).status, 201);
  const kept = w.kv.read("push:sam").devices.map((d) => d.endpoint);
  assert.equal(kept.length, 5);
  assert.ok(!kept.includes(old[0].endpoint));
  assert.ok(kept.includes(sixth.endpoint));
});

test("removes a device, and the whole record with the last one", async () => {
  const a = device("me1", 1), b = device("me2", 2);
  const w = world({ records: { sam: rec([a, b], { quiet: ["x"] }) } });
  assert.equal((await routePush(req("DELETE", "/push/devices", { endpoint: a.endpoint }), w.env, ctx(), SAM, w.deps)).status, 200);
  assert.deepEqual(w.kv.read("push:sam").devices.map((d) => d.endpoint), [b.endpoint]);
  await routePush(req("DELETE", "/push/devices", { endpoint: b.endpoint }), w.env, ctx(), SAM, w.deps);
  assert.equal(w.kv.read("push:sam"), undefined);
  // Nothing to remove: no write.
  const writes = w.kv.writes;
  assert.equal((await routePush(req("DELETE", "/push/devices", { endpoint: b.endpoint }), w.env, ctx(), SAM, w.deps)).status, 200);
  assert.equal(w.kv.writes, writes);
});

test("DELETE /push/all forgets everything", async () => {
  const w = world({ records: { sam: rec([device("me1")]), bo: rec([device("bo1")]) } });
  assert.equal((await routePush(req("DELETE", "/push/all"), w.env, ctx(), SAM, w.deps)).status, 200);
  assert.equal(w.kv.read("push:sam"), undefined);
  assert.ok(w.kv.read("push:bo"));
});

test("settings round trip", async () => {
  const w = world({ records: { sam: rec([device("me1")]) } });
  const res = await routePush(req("PUT", "/push/settings", { types: { likes: true }, showText: false, quiet: ["abc"] }), w.env, ctx(), SAM, w.deps);
  assert.equal(res.status, 200);
  const expected = { types: { ...DEFAULT_TYPES, likes: true }, showText: false };
  assert.deepEqual(await res.json(), expected);
  const got = await routePush(req("GET", "/push/settings"), w.env, ctx(), SAM, w.deps);
  assert.deepEqual(await got.json(), expected);
  assert.deepEqual(w.kv.read("push:sam").quiet, ["abc"]);
  assert.equal(w.kv.read("push:sam").devices.length, 1);
});

test("settings default when there's no record", async () => {
  const w = world();
  const res = await routePush(req("GET", "/push/settings"), w.env, ctx(), SAM, w.deps);
  assert.deepEqual(await res.json(), { types: DEFAULT_TYPES, showText: true, saved: false }); // so a device keeps what it remembers
});

test("unchanged settings aren't written again", async () => {
  const w = world({ records: { sam: rec([device("me1")], { quiet: ["abc"] }) } });
  await routePush(req("PUT", "/push/settings", { quiet: ["abc"] }), w.env, ctx(), SAM, w.deps);
  assert.equal(w.kv.writes, 0);
});

test("a quiet list alone writes nothing for someone with no record", async () => {
  const w = world();
  const res = await routePush(req("PUT", "/push/settings", { quiet: ["abc"] }), w.env, ctx(), SAM, w.deps);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { types: DEFAULT_TYPES, showText: true });
  assert.equal(w.kv.writes, 0);
  // It's still checked.
  assert.equal((await routePush(req("PUT", "/push/settings", { quiet: "abc" }), w.env, ctx(), SAM, w.deps)).status, 400);
});

test("rejects bad quiet lists", async () => {
  const w = world({ records: { sam: rec([device("me1")]) } });
  const ids = Array.from({ length: 2001 }, (_, i) => `u${i}`);
  for (const quiet of [ids, ["ok", "a/b"], "abc", [5]]) {
    const res = await routePush(req("PUT", "/push/settings", { quiet }), w.env, ctx(), SAM, w.deps);
    assert.equal(res.status, 400);
  }
  assert.equal(w.kv.writes, 0);
});

test("rejects bad types and showText", async () => {
  const w = world({ records: { sam: rec([device("me1")]) } });
  for (const body of [{ types: { spam: true } }, { types: { likes: "yes" } }, { types: [] }, { showText: "no" }]) {
    assert.equal((await routePush(req("PUT", "/push/settings", body), w.env, ctx(), SAM, w.deps)).status, 400, JSON.stringify(body));
  }
  assert.equal(w.kv.writes, 0);
});

/* ─── index.js routing ────────────────────────────────────────────────── */

// The emulator's unsigned tokens are accepted for a demo- project with DEV_EMULATOR set.
function emulatorToken(uid) {
  const part = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${part({ alg: "none" })}.${part({ aud: "demo-rune", iss: "https://securetoken.google.com/demo-rune", sub: uid, iat: now, exp: now + 3600 })}.`;
}

test("push is routed before the media storage check", async () => {
  const base = { PROJECT_ID: "demo-rune", DEV_EMULATOR: "1" }; // no Cloudinary settings
  const call = (env) =>
    worker.fetch(new Request("https://rune-media.example/push/settings", { headers: { authorization: `Bearer ${emulatorToken("sam")}` } }), env, ctx());
  const off = await call(base);
  assert.equal(off.status, 503);
  assert.equal((await off.json()).error, "Phone notifications aren't set up yet.");
  const on = await call({ ...base, ...vapid, PUSH: memKV() });
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { types: DEFAULT_TYPES, showText: true, saved: false });
});

/* ─── getDocument ─────────────────────────────────────────────────────── */

async function withFetch(fake, fn) {
  const real = globalThis.fetch;
  globalThis.fetch = fake;
  try {
    return await fn();
  } finally {
    globalThis.fetch = real;
  }
}

test("getDocument reads plain values with the caller's token", async () => {
  const seen = [];
  const doc = {
    name: "projects/p/databases/(default)/documents/calls/k1",
    fields: {
      s: { stringValue: "hi" },
      i: { integerValue: "42" },
      f: { doubleValue: 1.5 },
      b: { booleanValue: true },
      n: { nullValue: null },
      t: { timestampValue: "2026-12-20T10:00:00.123456Z" },
      a: { arrayValue: { values: [{ stringValue: "x" }, { integerValue: "1" }] } },
      e: { arrayValue: {} },
      m: { mapValue: { fields: { k: { booleanValue: false } } } },
    },
  };
  const got = await withFetch(async (url, init) => {
    seen.push({ url, auth: new Headers(init.headers).get("authorization") });
    return new Response(JSON.stringify(doc), { status: 200 });
  }, () => getDocument({ PROJECT_ID: "rune-x" }, "tok", "calls/k1"));
  assert.deepEqual(got, { s: "hi", i: 42, f: 1.5, b: true, n: null, t: Date.UTC(2026, 11, 20, 10, 0, 0, 123), a: ["x", 1], e: [], m: { k: false } });
  assert.equal(seen[0].url, "https://firestore.googleapis.com/v1/projects/rune-x/databases/(default)/documents/calls/k1");
  assert.equal(seen[0].auth, "Bearer tok");
});

test("getDocument uses the emulator only for a demo project", async () => {
  const urls = [];
  await withFetch(async (url) => {
    urls.push(url);
    return new Response("{}", { status: 200 });
  }, () => getDocument({ PROJECT_ID: "demo-rune", DEV_EMULATOR: "1" }, "tok", "users/sam"));
  assert.ok(urls[0].startsWith("http://127.0.0.1:8080/v1/projects/demo-rune/"), urls[0]);
});

test("getDocument gives null for 403 and 404, and a 503 otherwise", async () => {
  for (const status of [403, 404]) {
    const got = await withFetch(async () => new Response("{}", { status }), () => getDocument({ PROJECT_ID: "p" }, "tok", "calls/k1"));
    assert.equal(got, null);
  }
  for (const fake of [async () => new Response("{}", { status: 500 }), async () => { throw new Error("down"); }]) {
    await assert.rejects(
      withFetch(fake, () => getDocument({ PROJECT_ID: "p" }, "tok", "calls/k1")),
      (e) => e.status === 503 && e.retry === true
    );
  }
});
