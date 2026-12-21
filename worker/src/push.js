// Phone notifications (Web Push).
//
// After saving a message, notice, group invite or call, the sender's browser
// calls POST /push. Nothing in that call is trusted: the event is read back
// from Firestore with the sender's own token, and has to be theirs, recent,
// and not already sent. Then it goes to each recipient's devices.
//
// Devices and choices live in Workers KV, one key per person:
//   push:<uid> = { devices: [{ endpoint, p256dh, auth, added }], types, showText, quiet: [uid] }
// KV allows few free writes, so it's written only when one of those changes or a
// dead device is removed, never once per push.

import { json, httpError } from "./http.js";
import { getDocument } from "./firebase.js";
import { sendPush, pushTopic, fromB64url } from "./webpush.js";

export const DEFAULT_TYPES = { messages: true, replies: true, requests: true, follows: true, likes: false };

const SITE = "https://runeonline.web.app"; // push works on this address only
const MAX_AGE = 120000;  // an event older than 2 minutes isn't sent
const CALL_AGE = 45000;  // a call rings for 45 seconds
// The free plan allows 50 outside requests per Worker call. At worst one call
// spends 1 (Google's signing keys, in requireUser) + 3 (Firestore reads)
// + 2 (Cache API check and mark) + 42 pushes + 1 spare = 49.
const MAX_SENDS = 42;
const BATCH = 6; // sent at a time: Workers allows 6 open connections
const MAX_DEVICES = 5;
const MAX_QUIET = 2000;
const SEEN_SECONDS = 600;
const TEXT_CHARS = 120;

const ID_RE = /^[A-Za-z0-9_+-]{1,200}$/;
const UID_RE = /^[A-Za-z0-9]{1,128}$/;
const ENDPOINT_RE = /^https:\/\/(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)\//;

// A copy of SAID in app.js. The two must stay matched.
const SAID = {
  like: "liked your post",
  comment: "wrote back",
  follow: "started following you",
  mention: "mentioned you",
  quote: "quoted your post",
  room: "wrote to you",
  friend_request: "asked to be your friend",
  friend: "accepted your friend request",
  follow_request: "asked to follow you",
  follow_ok: "approved your follow request"
};
// Which switch in Settings covers each notice.
const NOTICE_TYPE = {
  comment: "replies", mention: "replies", quote: "replies", room: "replies",
  friend_request: "requests", follow_request: "requests",
  follow: "follows", follow_ok: "follows", friend: "follows",
  like: "likes"
};
const PERSONAL = ["follow", "friend", "follow_request", "follow_ok"]; // these link to the person

/* ─── Sent-once marks ─────────────────────────────────────────────────── */

// The Cache API is per data centre and may do nothing on some hostnames, so a
// short memory in this copy of the Worker backs it up.
const recent = new Map(); // key -> ms until which it counts as sent
const seenUrl = (key) => `https://push-seen.invalid/${key.replace(":", "/")}`;
const cacheSeen = {
  async has(key) {
    if ((recent.get(key) || 0) > Date.now()) return true;
    try {
      return Boolean(await caches.default.match(seenUrl(key)));
    } catch {
      return false;
    }
  },
  async add(key) {
    if (recent.size > 5000) recent.clear();
    recent.set(key, Date.now() + SEEN_SECONDS * 1000);
    try {
      await caches.default.put(seenUrl(key), new Response("1", { headers: { "cache-control": `max-age=${SEEN_SECONDS}` } }));
    } catch { /* the memory above still covers this copy */ }
  }
};

const defaults = () => ({ fetch: (...args) => fetch(...args), now: Date.now, seen: cacheSeen, getDocument, log: console.warn });

/* ─── Routes ──────────────────────────────────────────────────────────── */

export async function routePush(request, env, ctx, user, deps = {}) {
  try {
    if (!env.PUSH || !env.VAPID_PRIVATE) throw httpError(503, "Phone notifications aren't set up yet.");
    const d = { ...defaults(), ...deps };
    const { pathname } = new URL(request.url);
    switch (`${request.method} ${pathname}`) {
      case "POST /push": {
        const event = parseEvent(await readBody(request));
        ctx.waitUntil(deliver(event, env, user, d).catch((e) => console.error("Push not sent:", e.message)));
        return json({ ok: true }, 202);
      }
      case "GET /push/settings":
        return json(await loadSettings(env, user.uid));
      case "PUT /push/settings":
        return json(publicSettings(await saveSettings(env, user.uid, await readBody(request))));
      case "POST /push/devices":
        await addDevice(env, user.uid, await readBody(request), d.now());
        return json({ ok: true }, 201);
      case "DELETE /push/devices":
        await removeDevice(env, user.uid, await readBody(request));
        return json({ ok: true });
      case "DELETE /push/all":
        await env.PUSH.delete(recordKey(user.uid));
        return json({ ok: true });
    }
    return json({ error: "Not found" }, 404);
  } catch (e) {
    if (!e.status) throw e;
    return json({ error: e.message, retry: e.retry }, e.status);
  }
}

const bad = (message) => httpError(400, message);
const isObject = (v) => typeof v === "object" && v !== null && !Array.isArray(v);

async function readBody(request) {
  const text = await request.text();
  if (text.length > 300000) throw bad("That request is too large.");
  try {
    const body = JSON.parse(text);
    if (isObject(body)) return body;
  } catch { /* falls through */ }
  throw bad("That request wasn't understood.");
}

const EVENT_IDS = { message: ["cid", "mid"], notice: ["nid"], invite: ["id"], call: ["id"] };
function parseEvent(b) {
  if (typeof b.kind !== "string" || !Object.hasOwn(EVENT_IDS, b.kind)) throw bad("That isn't something RUNE sends notifications for.");
  const ids = EVENT_IDS[b.kind];
  if (!ids.every((k) => typeof b[k] === "string" && ID_RE.test(b[k]))) throw bad("That notification is missing its details.");
  return Object.fromEntries([["kind", b.kind], ...ids.map((k) => [k, b[k]])]);
}

/* ─── Stored record ───────────────────────────────────────────────────── */

const recordKey = (uid) => `push:${uid}`;
const getRecord = (env, uid) => env.PUSH.get(recordKey(uid), "json");
const putRecord = (env, uid, rec) => env.PUSH.put(recordKey(uid), JSON.stringify(rec));
// With no devices left, nothing about this person is kept.
const keepDevices = (env, uid, rec, devices) => (devices.length ? putRecord(env, uid, { ...rec, devices }) : env.PUSH.delete(recordKey(uid)));
const typesOf = (rec) => ({ ...DEFAULT_TYPES, ...(isObject(rec?.types) ? rec.types : {}) });
const publicSettings = (rec) => ({ types: typesOf(rec), showText: rec?.showText !== false });

// "saved: false" says these are only the defaults, so a device that remembers
// the person's own choices keeps those instead.
async function loadSettings(env, uid) {
  const rec = await getRecord(env, uid);
  return rec ? publicSettings(rec) : { ...publicSettings(rec), saved: false };
}

function checkChoices(b) {
  if (b.types !== undefined && (!isObject(b.types) || Object.entries(b.types).some(([k, v]) => !Object.hasOwn(DEFAULT_TYPES, k) || typeof v !== "boolean"))) {
    throw bad("Those notification choices aren't valid.");
  }
  if (b.showText !== undefined && typeof b.showText !== "boolean") throw bad("Those notification choices aren't valid.");
  if (b.quiet !== undefined && (!Array.isArray(b.quiet) || b.quiet.length > MAX_QUIET || !b.quiet.every((q) => typeof q === "string" && UID_RE.test(q)))) {
    throw bad("That list of blocked and muted people isn't valid.");
  }
}

async function saveSettings(env, uid, b) {
  checkChoices(b);
  const saved = await getRecord(env, uid);
  // A blocked and muted list means nothing without a device: the list is sent
  // again when push is turned on.
  if (!saved && b.types === undefined && b.showText === undefined) return null;
  const old = saved || { devices: [] };
  const rec = { ...old };
  if (b.types !== undefined) rec.types = { ...(isObject(old.types) ? old.types : {}), ...b.types };
  if (b.showText !== undefined) rec.showText = b.showText;
  if (b.quiet !== undefined) rec.quiet = [...new Set(b.quiet)];
  if (JSON.stringify(rec) !== JSON.stringify(old)) await putRecord(env, uid, rec);
  return rec;
}

function keyBytes(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]+={0,2}$/.test(s)) return null;
  try {
    return fromB64url(s.replace(/=+$/, ""));
  } catch {
    return null;
  }
}

// A device registering again brings the choices it remembers and the quiet list,
// because the record goes with the last device. All in one write.
async function addDevice(env, uid, b, now) {
  const { endpoint } = b;
  if (typeof endpoint !== "string" || endpoint.length > 2048 || !ENDPOINT_RE.test(endpoint)) throw bad("That isn't a push address RUNE can use.");
  const p256dh = keyBytes(b.keys?.p256dh), auth = keyBytes(b.keys?.auth);
  if (!p256dh || p256dh.length !== 65 || p256dh[0] !== 0x04 || !auth || auth.length !== 16) throw bad("That device's push keys aren't valid.");
  checkChoices(b);
  const rec = (await getRecord(env, uid)) || {};
  const devices = (Array.isArray(rec.devices) ? rec.devices : []).filter((x) => x.endpoint !== endpoint);
  const unpadded = (k) => k.replace(/=+$/, "");
  devices.push({ endpoint, p256dh: unpadded(b.keys.p256dh), auth: unpadded(b.keys.auth), added: now });
  devices.sort((x, y) => (x.added || 0) - (y.added || 0)); // oldest first
  const next = { ...rec, devices: devices.slice(-MAX_DEVICES) };
  // Choices already stored win: another device may have changed them since.
  if (b.types !== undefined) next.types = { ...b.types, ...(isObject(rec.types) ? rec.types : {}) };
  if (b.showText !== undefined && rec.showText === undefined) next.showText = b.showText;
  if (b.quiet !== undefined) next.quiet = [...new Set(b.quiet)];
  await putRecord(env, uid, next);
}

async function removeDevice(env, uid, b) {
  if (typeof b.endpoint !== "string") throw bad("Say which device to forget.");
  const rec = await getRecord(env, uid);
  if (!Array.isArray(rec?.devices)) return;
  const devices = rec.devices.filter((x) => x.endpoint !== b.endpoint);
  if (devices.length === rec.devices.length) return;
  await keepDevices(env, uid, rec, devices);
}

/* ─── Sending ─────────────────────────────────────────────────────────── */

const site = (path) => SITE + path;
const enc = encodeURIComponent;

function shortText(text) {
  const chars = Array.from(text.trim().replace(/\s+/g, " "));
  return chars.length > TEXT_CHARS ? `${chars.slice(0, TEXT_CHARS).join("").trimEnd()}…` : chars.join("");
}
function mediaWords(msg) {
  const type = Array.isArray(msg.media) ? msg.media[0]?.type : "";
  return type === "video" ? "sent a video" : type === "file" ? "sent a file" : "sent a photo";
}

function noticeUrl(n, username) {
  if (n.type === "friend_request") return "/#/friends";
  if (PERSONAL.includes(n.type)) return username ? `/#/u/${enc(username)}` : "/#/notifications";
  if (n.type === "room") return typeof n.communityId === "string" && typeof n.roomId === "string" ? `/#/communities/${enc(n.communityId)}/${enc(n.roomId)}` : "/#/notifications";
  return typeof n.postId === "string" ? `/#/p/${enc(n.postId)}` : "/#/notifications";
}

// Reads the event back and checks it. Returns what to send, or null to send nothing.
// recipients: [{ uid, type, payload(sender, showText) }]
async function check(event, env, user, d) {
  const read = (path) => d.getDocument(env, user.token, path);
  const fresh = (t, limit) => typeof t === "number" && d.now() - t <= limit;
  const { uid } = user;

  if (event.kind === "message") {
    const { cid, mid } = event;
    const msg = await read(`conversations/${cid}/messages/${mid}`);
    if (!msg || msg.senderId !== uid || !fresh(msg.createdAt, MAX_AGE)) return null;
    const conv = await read(`conversations/${cid}`);
    if (!conv || !Array.isArray(conv.members) || !conv.members.includes(uid)) return null;
    const group = conv.group === true;
    const groupName = typeof conv.name === "string" && conv.name ? conv.name : "a group";
    const text = typeof msg.body === "string" && msg.body.trim() ? shortText(msg.body) : mediaWords(msg);
    const recipients = conv.members.filter((m) => typeof m === "string" && m !== uid).map((m) => {
      const request = conv.pending === m;
      return {
        uid: m,
        type: request ? "requests" : "messages",
        payload: (s, showText) => ({
          title: group ? `${s.name} in ${groupName}` : s.name,
          body: request ? `${s.name} wants to message you` : showText ? text : `New message from ${s.name}`,
          url: site(group ? `/#/dms/+${cid}` : s.username ? `/#/dms/${enc(s.username)}` : "/#/dms"),
          tag: `chat:${cid}`
        })
      };
    });
    return { recipients, opts: { ttl: 86400, urgency: "high", topic: `chat:${cid}` } };
  }

  if (event.kind === "notice") {
    const n = await read(`notifications/${event.nid}`);
    if (!n || n.actorId !== uid || !fresh(n.createdAt, MAX_AGE) || !Object.hasOwn(SAID, n.type)) return null;
    if (typeof n.recipientId !== "string" || n.recipientId === uid) return null;
    const tag = `notice:${n.type}`;
    return {
      recipients: [{ uid: n.recipientId, type: NOTICE_TYPE[n.type], payload: (s) => ({ title: s.name, body: `${s.name} ${SAID[n.type]}`, url: site(noticeUrl(n, s.username)), tag }) }],
      opts: { ttl: 86400, urgency: "normal", topic: tag }
    };
  }

  if (event.kind === "invite") {
    const inv = await read(`groupInvites/${event.id}`);
    if (!inv || inv.from !== uid || !fresh(inv.createdAt, MAX_AGE) || typeof inv.to !== "string" || inv.to === uid) return null;
    const tag = `invite:${event.id}`;
    return {
      recipients: [{ uid: inv.to, type: "messages", payload: (s) => ({ title: s.name, body: `${s.name} invited you to a group`, url: site("/#/dms"), tag }) }],
      opts: { ttl: 86400, urgency: "normal", topic: tag }
    };
  }

  if (event.kind === "call") {
    const call = await read(`calls/${event.id}`);
    if (!call || call.caller !== uid || call.status !== "ringing" || !fresh(call.createdAt, CALL_AGE)) return null;
    if (typeof call.callee !== "string" || call.callee === uid) return null;
    const tag = `call:${event.id}`;
    return {
      recipients: [{
        uid: call.callee,
        type: "messages",
        payload: (s) => ({ title: `${s.name} is ${call.video === true ? "video " : ""}calling you`, body: "", url: site(s.username ? `/#/dms/${enc(s.username)}` : "/#/dms"), tag })
      }],
      // A phone that was offline never gets it after the call stopped ringing.
      opts: { ttl: 45, urgency: "high", topic: tag }
    };
  }
  return null;
}

const eventKey = (e) => `${e.kind}:${e.kind === "message" ? `${e.cid}/${e.mid}` : e.nid || e.id}`;

// The id the service worker uses to never show one event twice.
const payloadId = (e) => (e.kind === "message" ? `message:${e.mid}` : eventKey(e));

// Checks one event and sends it. Returns counts: pushes accepted by a push
// service, recipients skipped, and dead devices removed.
export async function deliver(event, env, user, deps = {}) {
  const d = { ...defaults(), ...deps };
  const none = { sent: 0, skipped: 0, removed: 0 };
  const key = eventKey(event);
  if (await d.seen.has(key)) return none;
  const job = await check(event, env, user, d);
  if (!job) return none;
  await d.seen.add(key);

  const profile = (await d.getDocument(env, user.token, `users/${user.uid}`)) || {};
  const username = typeof profile.username === "string" ? profile.username : "";
  const sender = { name: (typeof profile.displayName === "string" && profile.displayName) || username || "Someone", username };

  let skipped = 0;
  const records = await Promise.all(job.recipients.map((r) => getRecord(env, r.uid)));
  const plans = [];
  job.recipients.forEach((r, i) => {
    const rec = records[i];
    const devices = Array.isArray(rec?.devices) ? rec.devices : [];
    const quiet = Array.isArray(rec?.quiet) ? rec.quiet : [];
    if (!devices.length || !typesOf(rec)[r.type] || quiet.includes(user.uid)) {
      skipped++;
      return;
    }
    plans.push({
      uid: r.uid,
      payload: { ...r.payload(sender, rec.showText !== false), id: payloadId(event) },
      devices: [...devices].sort((a, b) => (b.added || 0) - (a.added || 0)) // newest first
    });
  });

  // Everyone's newest device first, then everyone's second-newest, and so on.
  const sends = [];
  for (let i = 0; sends.length < MAX_SENDS; i++) {
    const round = plans.filter((p) => i < p.devices.length);
    if (!round.length) break;
    for (const p of round.slice(0, MAX_SENDS - sends.length)) sends.push({ plan: p, device: p.devices[i] });
  }
  const left = plans.reduce((n, p) => n + p.devices.length, 0) - sends.length;
  if (left > 0) d.log(`Push: ${left} devices left out of ${key} (limit ${MAX_SENDS})`);

  // One batch after another, so if the free plan's CPU limit cuts this short,
  // only the devices at the end (the oldest) miss out.
  const opts = sends.length ? { ...job.opts, topic: await pushTopic(job.opts.topic) } : job.opts;
  const statuses = [];
  for (let i = 0; i < sends.length; i += BATCH) {
    statuses.push(...(await Promise.all(
      sends.slice(i, i + BATCH).map(async ({ plan, device }) => {
        try {
          return await sendPush(env, device, plan.payload, opts, d.fetch);
        } catch {
          return 0; // keys that can't be used: not sent, but kept
        }
      })
    )));
  }

  // A push service answering 404 or 410 means that device is gone for good.
  const dead = new Map(); // uid -> Set of endpoints
  sends.forEach(({ plan, device }, i) => {
    if (statuses[i] !== 404 && statuses[i] !== 410) return;
    if (!dead.has(plan.uid)) dead.set(plan.uid, new Set());
    dead.get(plan.uid).add(device.endpoint);
  });
  let removed = 0;
  for (const [uid, endpoints] of dead) {
    const rec = await getRecord(env, uid); // read again: it may have changed meanwhile
    if (!Array.isArray(rec?.devices)) continue;
    const devices = rec.devices.filter((x) => !endpoints.has(x.endpoint));
    if (devices.length === rec.devices.length) continue;
    removed += rec.devices.length - devices.length;
    await keepDevices(env, uid, rec, devices);
  }

  return { sent: statuses.filter((s) => s >= 200 && s < 300).length, skipped, removed };
}
