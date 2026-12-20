import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { initPush, pushState, syncQuiet, forgetDevice, forgetAccount, resyncDevice, announce } from "../push-client.js";

const SITE = "https://runeonline.web.app";
const BASE = "https://worker.example";
const KEY = "test-public-key"; // pushState only checks that one is set

/* ─── Stubbed browser ─────────────────────────────────────────────────── */

function define(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function memStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k)
  };
}

// A push subscription, or null for none. `calls` collects what happened to it.
function fakeSub(endpoint, calls) {
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: { p256dh: "p-key", auth: "a-key" } }),
    unsubscribe: async () => { calls.push(["unsubscribe", endpoint]); return true; }
  };
}

let fetches, events;
function browser({ origin = SITE, ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130", standalone = false, sub = null, permission = "granted", storage = {}, fetchImpl } = {}) {
  fetches = [];
  events = [];
  const subscription = sub && fakeSub(sub, events);
  define("location", { origin, hostname: new URL(origin).hostname });
  define("localStorage", memStorage(storage));
  define("matchMedia", (q) => ({ matches: q === "(display-mode: standalone)" && standalone }));
  define("PushManager", function PushManager() {});
  define("Notification", { permission, requestPermission: async () => permission });
  define("navigator", {
    userAgent: ua,
    maxTouchPoints: 0,
    serviceWorker: {
      getRegistration: async () => ({ pushManager: { getSubscription: async () => subscription } })
    }
  });
  define("fetch", fetchImpl || (async (url, init = {}) => {
    fetches.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  }));
  initPush({ getToken: async () => "token-1", base: BASE, vapidKey: KEY, origin: SITE });
}

beforeEach(() => browser());

/* ─── pushState ───────────────────────────────────────────────────────── */

test("pushState says other-host off the push site", async () => {
  browser({ origin: "https://rune-a1cac.web.app", sub: "https://fcm.googleapis.com/fcm/send/abc" });
  assert.equal(await pushState(), "other-host");
});

test("pushState says ios-install on an iPhone browser tab", async () => {
  browser({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1" });
  assert.equal(await pushState(), "ios-install");
  // Opened from the Home Screen, it is an ordinary push-capable app.
  browser({ ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", standalone: true });
  assert.equal(await pushState(), "off");
});

test("pushState says unsupported with no key, and makes no network calls", async () => {
  browser();
  initPush({ getToken: async () => "token-1", base: BASE, vapidKey: "", origin: SITE });
  assert.equal(await pushState(), "unsupported");
  assert.equal(fetches.length, 0);
});

test("pushState says blocked, on and off", async () => {
  browser({ permission: "denied" });
  assert.equal(await pushState(), "blocked");
  browser({ sub: "https://fcm.googleapis.com/fcm/send/abc" });
  assert.equal(await pushState(), "on");
  browser();
  assert.equal(await pushState(), "off");
});

/* ─── syncQuiet ───────────────────────────────────────────────────────── */

test("syncQuiet sends only on change", async () => {
  browser({ sub: "https://fcm.googleapis.com/fcm/send/abc" });
  await syncQuiet(["bbbbbbbbbbbbbbbbbbbbbbbbbbbb", "aaaaaaaaaaaaaaaaaaaaaaaaaaaa"]);
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbb"]); // same list, other order
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].method, "PUT");
  assert.equal(fetches[0].url, `${BASE}/push/settings`);
  assert.equal(fetches[0].auth, "Bearer token-1");
  assert.deepEqual(fetches[0].body, { quiet: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbb"] });
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"]);
  assert.equal(fetches.length, 2);
  assert.deepEqual(fetches[1].body, { quiet: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"] });
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"], true); // forced
  assert.equal(fetches.length, 3);
});

test("syncQuiet sends nothing while push is off", async () => {
  browser();
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"], true);
  assert.equal(fetches.length, 0);
});

/* ─── forgetDevice ────────────────────────────────────────────────────── */

test("forgetDevice unsubscribes even when the worker is unreachable", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({
    sub: endpoint,
    storage: { "rune-push-endpoint": endpoint, "rune-push-quiet": "hash" },
    fetchImpl: async () => { throw new TypeError("Failed to fetch"); }
  });
  await forgetDevice(); // must not throw
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
  assert.equal(localStorage.getItem("rune-push-quiet"), null);
});

test("forgetDevice tells the worker first, then unsubscribes", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({ sub: endpoint, storage: { "rune-push-endpoint": endpoint } });
  await forgetDevice();
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].method, "DELETE");
  assert.equal(fetches[0].url, `${BASE}/push/devices`);
  assert.deepEqual(fetches[0].body, { endpoint });
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
});

test("forgetDevice gives up on a worker that never answers", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({ sub: endpoint, fetchImpl: () => new Promise(() => {}) });
  const started = Date.now();
  await forgetDevice();
  assert.ok(Date.now() - started < 4000);
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
});

test("forgetAccount drops every device at the worker, then unsubscribes here", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({ sub: endpoint, storage: { "rune-push-endpoint": endpoint } });
  await forgetAccount();
  assert.deepEqual(fetches.map((f) => [f.method, f.url]), [["DELETE", `${BASE}/push/all`]]);
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
});

/* ─── resyncDevice ────────────────────────────────────────────────────── */

test("resyncDevice re-registers a changed endpoint", async () => {
  browser({ sub: "new", storage: { "rune-push-endpoint": "old" } });
  await resyncDevice();
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].method, "POST");
  assert.equal(fetches[0].url, `${BASE}/push/devices`);
  assert.deepEqual(fetches[0].body, { endpoint: "new", keys: { p256dh: "p-key", auth: "a-key" } });
  assert.equal(localStorage.getItem("rune-push-endpoint"), "new");
  await resyncDevice(); // now it matches
  assert.equal(fetches.length, 1);
});

/* ─── sw.js, run in a sandbox with a fake service worker scope ────────── */

const SW_SOURCE = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

function serviceWorker({ ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130", windows = [], showing = [] } = {}) {
  const handlers = {}, shown = [], opened = [];
  const self = {
    navigator: { userAgent: ua },
    location: { origin: SITE },
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => opened.push(url) },
    registration: {
      getNotifications: async ({ tag }) => showing.filter((n) => n.tag === tag),
      showNotification: async (title, options) => shown.push({ title, ...options }),
      pushManager: { getSubscription: async () => null, subscribe: async () => ({}) }
    }
  };
  vm.runInNewContext(SW_SOURCE, { self, URL, String });
  const fire = async (type, event) => {
    let done;
    handlers[type]({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  const push = (payload) => fire("push", { data: { json: () => payload } });
  return { handlers, shown, opened, fire, push };
}

const PAYLOAD = { title: "Sam", body: "hi", url: `${SITE}/#/dms/sam`, tag: "chat:c1", id: "message:m1" };

test("sw shows a push, with its url and id kept for the tap", async () => {
  const sw = serviceWorker();
  await sw.push(PAYLOAD);
  assert.equal(sw.shown.length, 1);
  assert.deepEqual(
    { title: sw.shown[0].title, body: sw.shown[0].body, tag: sw.shown[0].tag, renotify: sw.shown[0].renotify, icon: sw.shown[0].icon, data: { ...sw.shown[0].data } },
    { title: "Sam", body: "hi", tag: "chat:c1", renotify: true, icon: "/icon.svg", data: { url: `${SITE}/#/dms/sam`, id: "message:m1" } }
  );
  assert.equal(typeof sw.handlers.fetch, "undefined"); // caches nothing
});

test("sw shows nothing while RUNE is open and in front, except on Safari", async () => {
  const windows = [{ focused: true, visibilityState: "visible" }];
  const chrome = serviceWorker({ windows });
  await chrome.push(PAYLOAD);
  assert.equal(chrome.shown.length, 0);
  const safari = serviceWorker({ windows, ua: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1" });
  await safari.push(PAYLOAD);
  assert.equal(safari.shown.length, 1);
});

test("sw doesn't alert again for a replayed push", async () => {
  const sw = serviceWorker({ showing: [{ tag: "chat:c1", data: { id: "message:m1" } }] });
  await sw.push(PAYLOAD);
  assert.equal(sw.shown.length, 1);
  assert.equal(sw.shown[0].renotify, false); // replaced silently
  await sw.push({ ...PAYLOAD, id: "message:m2" }); // a newer message in the chat does alert
  assert.equal(sw.shown[1].renotify, true);
});

test("sw opens only RUNE's own pages from a tap", async () => {
  const sw = serviceWorker();
  const tap = (url) => sw.fire("notificationclick", { notification: { data: { url }, close: () => {} } });
  await tap(`${SITE}/#/dms/sam`);
  await tap("https://evil.example/");
  assert.deepEqual(sw.opened, [`${SITE}/#/dms/sam`, `${SITE}/`]);
});

/* --- announce ----------------------------------------------------------- */

const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
const pushes = () => fetches.filter((f) => f.url === `${BASE}/push`);

test("a burst of messages gives one call now and one trailing", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    for (let i = 1; i <= 10; i++) {
      announce({ kind: "message", cid: "c1", mid: `m${i}` });
      mock.timers.tick(500);
    }
    await flush();
    assert.equal(pushes().length, 1);
    assert.deepEqual(pushes()[0].body, { kind: "message", cid: "c1", mid: "m1" });
    assert.equal(pushes()[0].method, "POST");
    assert.equal(pushes()[0].auth, "Bearer token-1");
    mock.timers.tick(20000);
    await flush();
    assert.equal(pushes().length, 2);
    assert.deepEqual(pushes()[1].body, { kind: "message", cid: "c1", mid: "m10" });
    mock.timers.tick(60000);
    await flush();
    assert.equal(pushes().length, 2);
  } finally {
    mock.timers.reset();
  }
});

test("different chats aren't throttled together", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    announce({ kind: "message", cid: "d1", mid: "a" });
    announce({ kind: "message", cid: "d2", mid: "b" });
    await flush();
    assert.deepEqual(pushes().map((f) => f.body.cid), ["d1", "d2"]);
  } finally {
    mock.timers.reset();
  }
});

test("notices, invites and calls are never throttled", async () => {
  announce({ kind: "notice", nid: "n1" });
  announce({ kind: "notice", nid: "n2" });
  announce({ kind: "notice", nid: "n3" });
  announce({ kind: "invite", id: "c_u" });
  announce({ kind: "call", id: "call1" });
  await flush();
  assert.equal(pushes().length, 5);
  assert.deepEqual(pushes()[3].body, { kind: "invite", id: "c_u" });
});

test("announce swallows errors", async () => {
  const unhandled = [];
  const on = (e) => unhandled.push(e);
  process.on("unhandledRejection", on);
  browser({ fetchImpl: async () => { throw new Error("offline"); } });
  assert.doesNotThrow(() => announce({ kind: "notice", nid: "n1" }));
  initPush({ getToken: async () => { throw new Error("signed out"); }, base: BASE, vapidKey: KEY, origin: SITE });
  assert.doesNotThrow(() => announce({ kind: "call", id: "x" }));
  initPush({ getToken: null, base: "", vapidKey: "", origin: SITE });
  assert.doesNotThrow(() => announce({ kind: "invite", id: "y" }));
  assert.doesNotThrow(() => announce(null));
  await flush();
  await new Promise((r) => setImmediate(r));
  process.off("unhandledRejection", on);
  assert.deepEqual(unhandled, []);
});

test("signing out drops a held trailing message", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"] });
  try {
    announce({ kind: "message", cid: "s1", mid: "a" });
    announce({ kind: "message", cid: "s1", mid: "b" });
    await flush();
    assert.equal(pushes().length, 1);
    await forgetDevice();
    mock.timers.tick(30000);
    await flush();
    assert.equal(pushes().filter((f) => f.body.cid === "s1").length, 1);
  } finally {
    mock.timers.reset();
  }
});
