/* Phone notifications (Web Push) on this device: turning them on and off,
   the choices kept by the media Worker, and forgetting the device on sign-out.
   /sw.js shows the notifications. Browser globals are read when each function
   runs, so the tests can stand in for them. */

const ENDPOINT_KEY = "rune-push-endpoint"; // {uid, endpoint}: the push address this device gave the worker, and for whom
const QUIET_KEY = "rune-push-quiet";       // SHA-256 of the blocked and muted list last sent
const CHOICES_KEY = "rune-push-choices";   // {uid, types, showText}: the choices last loaded or saved here
const MAX_QUIET = 2000;                    // the worker refuses a longer list
const GIVE_UP = 3000;                      // forgetting a device never waits longer on the worker

let opts = { getToken: null, getUid: null, base: "", vapidKey: "", origin: "" };

// getToken: () => Promise<Firebase ID token>; getUid: () => the signed-in person's id; base: the worker's URL;
// vapidKey: the public VAPID key ("" = push isn't set up); origin: the one site push works on.
export function initPush({ getToken, getUid, base, vapidKey, origin }) {
  opts = { getToken, getUid, base: String(base || "").replace(/\/+$/, ""), vapidKey: String(vapidKey || ""), origin: String(origin || "") };
}

/* ─── Small helpers ───────────────────────────────────────────────────── */

const nav = () => globalThis.navigator || {};
const stored = (k) => { try { return globalThis.localStorage.getItem(k); } catch { return null; } };
const store = (k, v) => { try { globalThis.localStorage.setItem(k, v); } catch { /* private window */ } };
const unstore = (k) => { try { globalThis.localStorage.removeItem(k); } catch { /* private window */ } };
// Whose subscription this device last registered: { uid, endpoint }, or null.
const owner = () => { try { return JSON.parse(stored(ENDPOINT_KEY)); } catch { return null; } };
const own = (uid, endpoint) => store(ENDPOINT_KEY, JSON.stringify({ uid, endpoint }));
const disown = () => { unstore(ENDPOINT_KEY); unstore(QUIET_KEY); };
const isMine = (uid) => !!uid && owner()?.uid === uid;

// The worker forgets a person's choices with their last device, so this device
// remembers them, and hidden message text can't come back by itself.
function remembered(uid) {
  try {
    const c = JSON.parse(stored(CHOICES_KEY));
    if (uid && c?.uid === uid && c.types && typeof c.types === "object" && typeof c.showText === "boolean") return { types: c.types, showText: c.showText };
  } catch { /* nothing usable kept */ }
  return null;
}
function remember(uid, { types, showText }) {
  if (isMine(uid)) store(CHOICES_KEY, JSON.stringify({ uid, types, showText })); // not after a sign-out
}
const plain = (message) => new Error(message);

// Resolves with the promise's value, or undefined once `ms` have passed.
const within = (ms, promise) => {
  let timer;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms)))]).finally(() => clearTimeout(timer));
};

const isIOS = () => {
  const n = nav(), ua = String(n.userAgent || "");
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && n.maxTouchPoints > 1);
};
const isStandalone = () => nav().standalone === true || !!globalThis.matchMedia?.("(display-mode: standalone)")?.matches;
const canPush = () => !!nav().serviceWorker && typeof globalThis.PushManager !== "undefined" && typeof globalThis.Notification !== "undefined";

async function currentSub() {
  const sw = nav().serviceWorker;
  if (!sw) return null;
  const reg = await sw.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

function keyBytes(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (b64url.length % 4)) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function sha256(text) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Talks to the worker as the signed-in person. Fails with a sentence to show.
async function call(method, path, body) {
  if (!opts.base || !opts.getToken) throw plain("Phone notifications aren't set up yet.");
  const token = await opts.getToken();
  let res;
  try {
    res = await fetch(`${opts.base}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { "Content-Type": "application/json" }) },
      ...(body && { body: JSON.stringify(body) })
    });
  } catch {
    throw plain("RUNE's notification service is out of reach. Check your connection and try again.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(plain(typeof data.error === "string" && data.error ? data.error : "That didn't go through. Try again."), { retry: data.retry });
  return data;
}

const quietList = (ids) => [...new Set(ids)].sort().slice(0, MAX_QUIET);
const quietHash = (list) => sha256(JSON.stringify(list));

// Gives the worker this device, with the remembered choices and the blocked and
// muted list in the same request, and notes whose it is.
async function register(sub, uid, ids) {
  const { endpoint, keys = {} } = sub.toJSON();
  const quiet = ids && quietList(ids);
  const hash = quiet && (await quietHash(quiet));
  await call("POST", "/push/devices", { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, ...remembered(uid), ...(quiet && { quiet }) });
  own(uid, endpoint);
  if (hash) store(QUIET_KEY, hash);
  else unstore(QUIET_KEY); // not sent: the next sign-in sends it
}

/* ─── State ───────────────────────────────────────────────────────────── */

// "other-host" | "unsupported" | "ios-install" | "blocked" | "on" | "off"
// "on" is for this person: a subscription someone else left here is "off".
export async function pushState() {
  const state = await deviceState();
  return state === "on" && !isMine(opts.getUid?.()) ? "off" : state;
}

// The same, whoever the subscription belongs to.
async function deviceState() {
  if (globalThis.location?.origin !== opts.origin) return "other-host";
  if (!opts.vapidKey) return "unsupported"; // not set up yet: nothing would arrive, so no steps and no switch
  if (isIOS() && !isStandalone()) return "ios-install"; // iOS offers push only to Home Screen apps
  if (!canPush()) return "unsupported";
  if (globalThis.Notification.permission === "denied") return "blocked";
  try {
    return (await currentSub()) ? "on" : "off";
  } catch {
    return "unsupported";
  }
}

/* ─── On and off ──────────────────────────────────────────────────────── */

// How many times push was turned on here. A clean-up that was still waiting
// when it changed leaves the subscription alone: it's the new one by then.
let turnOns = 0;

// ids: everyone blocked or muted, sent with the device.
export async function turnOnPush(ids) {
  if (globalThis.location?.origin !== opts.origin) throw plain("Phone notifications work at runeonline.web.app.");
  if (!opts.vapidKey || !canPush()) throw plain("This browser can't show phone notifications.");
  // Asked first, while the tap that turned it on still counts: Safari only asks inside one.
  const permission = await globalThis.Notification.requestPermission();
  if (permission === "denied") throw plain("Notifications are blocked for RUNE in this browser. Allow them in the browser's site settings, then come back.");
  if (permission !== "granted") throw plain("RUNE needs your OK to show notifications. Turn this on again and choose Allow.");
  const uid = opts.getUid?.();
  let sub;
  try {
    await nav().serviceWorker.register("/sw.js");
    const reg = await nav().serviceWorker.ready;
    turnOns++;
    sub = await reg.pushManager.getSubscription();
    if (sub && !isMine(uid)) { // left by someone else: their pushes go to that address
      await sub.unsubscribe();
      sub = null;
    }
    sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(opts.vapidKey) });
  } catch (e) {
    console.error(e);
    throw plain("This browser didn't set up phone notifications. Try again.");
  }
  try {
    await register(sub, uid, ids);
  } catch (e) {
    await sub.unsubscribe().catch(() => {}); // nothing half on
    disown();
    throw e;
  }
}

// Off here whatever the worker said: it drops a dead address at its next push.
export async function turnOffPush() {
  const sub = await currentSub();
  disown();
  unstore(CHOICES_KEY);
  if (sub) {
    try {
      await within(GIVE_UP, call("DELETE", "/push/devices", { endpoint: sub.endpoint }));
    } catch (e) {
      console.warn("The notification service wasn't told this device is off:", e.message);
    }
    try {
      await sub.unsubscribe();
    } catch {
      throw plain("This browser didn't turn phone notifications off. Try again.");
    }
  }
}

/* ─── Choices ─────────────────────────────────────────────────────────── */

let unsaved = false; // the worker had no choices at the last load, only the defaults

export async function loadPushSettings() {
  const uid = opts.getUid?.();
  const got = await call("GET", "/push/settings");
  const kept = got.saved === false ? remembered(uid) : null;
  unsaved = !!kept;
  if (kept) return kept;
  remember(uid, got);
  return got;
}

export async function savePushSettings(partial) {
  const uid = opts.getUid?.();
  const kept = unsaved ? remembered(uid) : null; // then all of them go, not only the one that changed
  const got = await call("PUT", "/push/settings", kept ? { ...kept, ...partial, types: { ...kept.types, ...partial.types } } : partial);
  unsaved = false;
  remember(uid, got);
  return got;
}

// The blocked and muted list, so they never push this person. Sent only when it
// changed since the last send from this device, and only while push is on here.
// Forced (someone was just blocked or muted), it's always sent: push may be on
// for this person's phone and not here. A failure is retried at the next change
// or sign-in.
export async function syncQuiet(ids, force = false) {
  try {
    if (!force && (await pushState()) !== "on") return;
    const list = quietList(ids);
    const hash = await quietHash(list);
    if (!force && stored(QUIET_KEY) === hash) return;
    await call("PUT", "/push/settings", { quiet: list });
    store(QUIET_KEY, hash);
  } catch (e) {
    console.warn("Blocked and muted list not sent:", e.message);
  }
}

// On each sign-in: a subscription the browser replaced (pushsubscriptionchange)
// has a new address, which the service worker couldn't send without a token.
// One that isn't this person's was left by whoever used this device before, and
// goes, so it can't bring them that person's notifications.
// ids: everyone blocked or muted, sent with the device.
export async function resyncDevice(ids) {
  try {
    const before = turnOns;
    if ((await deviceState()) !== "on") return;
    const sub = await currentSub();
    const uid = opts.getUid?.();
    if (!sub || !uid || turnOns !== before) return;
    if (!isMine(uid)) {
      disown();
      unstore(CHOICES_KEY);
      await sub.unsubscribe();
      return;
    }
    if (sub.endpoint !== owner().endpoint) await register(sub, uid, ids);
  } catch (e) {
    console.warn("This device's push address wasn't updated:", e.message);
  }
}

/* ─── Forgetting this device ──────────────────────────────────────────── */

// Unsubscribes here whatever the worker said, so a shared phone stops getting
// this account's pushes. The worker drops a dead address at its next push.
// The next person may sign in and turn push on before this is done, so what's
// stored goes first, and their subscription is never touched.
async function forgetHere(remote) {
  disown();
  unstore(CHOICES_KEY);
  const before = turnOns;
  const drop = async (sub) => {
    if (sub && turnOns === before && owner()?.endpoint !== sub.endpoint) await sub.unsubscribe();
  };
  const lookup = currentSub().catch(() => null); // null: no service worker here
  const sub = await within(GIVE_UP, lookup);
  if (sub === undefined) lookup.then(drop).catch(() => {}); // slow: still unsubscribed once it's known
  try {
    await within(GIVE_UP, remote(sub));
  } catch { /* out of reach: the local part still happens */ }
  try {
    await within(GIVE_UP, drop(sub));
  } catch { /* already gone */ }
}

// On sign-out. Never throws.
export function forgetDevice() {
  resetAnnounce();
  return forgetHere((sub) => (sub ? call("DELETE", "/push/devices", { endpoint: sub.endpoint }) : null));
}

// On account deletion, before the account goes: every device and choice. Never throws.
export function forgetAccount() {
  return forgetHere(() => call("DELETE", "/push/all"));
}

/* --- Announcing events -------------------------------------------------- */

const THROTTLE = 20000; // messages in one chat reach the worker at most this often
const chats = new Map(); // cid -> { last, timer, held }

function sendEvent(event) {
  try {
    // Quiet when push isn't set up or nobody is signed in: call() fails, and that is fine.
    call("POST", "/push", event).catch(() => {});
  } catch { /* never reaches the caller */ }
}

// Tells the worker something was just written, so it can push it to phones.
// Fire and forget: never throws, never waits. Messages in one chat go out at
// most once per 20 s, with a trailing call carrying the latest one.
export function announce(event) {
  try {
    if (!event || typeof event !== "object") return;
    if (event.kind !== "message") return sendEvent(event);
    const chat = chats.get(event.cid) || { last: -Infinity, timer: null, held: null };
    chats.set(event.cid, chat);
    const wait = chat.last + THROTTLE - Date.now();
    if (wait <= 0 && !chat.timer) {
      chat.last = Date.now();
      return sendEvent(event);
    }
    chat.held = event;
    if (chat.timer) return;
    chat.timer = setTimeout(() => {
      chat.timer = null;
      chat.last = Date.now();
      const latest = chat.held;
      chat.held = null;
      if (latest) sendEvent(latest);
    }, Math.max(wait, 0));
  } catch { /* never reaches the caller */ }
}

// Drops held trailing messages, so none goes out once someone has signed out.
function resetAnnounce() {
  for (const chat of chats.values()) clearTimeout(chat.timer);
  chats.clear();
}
