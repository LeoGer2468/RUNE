import { test, beforeEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { initPush, pushState, turnOnPush, turnOffPush, loadPushSettings, savePushSettings, syncQuiet, forgetDevice, forgetAccount, resyncDevice, announce } from "../push-client.js";
import { routePush } from "../worker/src/push.js";

const SITE = "https://runeonline.web.app";
const BASE = "https://worker.example";
const KEY = "dGVzdC1rZXk"; // any base64url will do: the fake browser never uses it
const ENDPOINT = "https://fcm.googleapis.com/fcm/send/abc";
const ME = "uid-me", THEM = "uid-them";
const owned = (endpoint, uid = ME) => JSON.stringify({ uid, endpoint });
const storedOwner = () => JSON.parse(localStorage.getItem("rune-push-endpoint"));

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

// A push subscription. `events` collects what happened to it.
const b64url = (bytes) => Buffer.from(bytes).toString("base64url");
const KEYS = { p256dh: b64url([4, ...new Array(64).fill(1)]), auth: b64url(new Array(16).fill(2)) };
function fakeSub(endpoint) {
  return {
    endpoint,
    toJSON: () => ({ endpoint, keys: KEYS }),
    unsubscribe: async () => {
      events.push(["unsubscribe", endpoint]);
      if (current?.endpoint === endpoint) current = null;
      return true;
    }
  };
}

let fetches, events, current; // current: this browser's push subscription, or null
function browser({ origin = SITE, ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130", standalone = false, sub = null, permission = "granted", storage = {}, fetchImpl, lookup, uid = ME } = {}) {
  fetches = [];
  events = [];
  current = sub && fakeSub(sub);
  let made = 0;
  const reg = {
    pushManager: {
      getSubscription: lookup || (async () => current),
      subscribe: async () => {
        current = fakeSub(`https://fcm.googleapis.com/fcm/send/fresh${++made}`);
        events.push(["subscribe", current.endpoint]);
        return current;
      }
    }
  };
  define("location", { origin, hostname: new URL(origin).hostname });
  define("localStorage", memStorage(storage));
  define("matchMedia", (q) => ({ matches: q === "(display-mode: standalone)" && standalone }));
  define("PushManager", function PushManager() {});
  define("Notification", { permission, requestPermission: async () => permission });
  define("navigator", {
    userAgent: ua,
    maxTouchPoints: 0,
    serviceWorker: { getRegistration: async () => reg, register: async () => reg, ready: Promise.resolve(reg) }
  });
  define("fetch", async (url, init = {}) => {
    fetches.push({ url, method: init.method, body: init.body ? JSON.parse(init.body) : undefined, auth: init.headers?.Authorization });
    if (fetchImpl) return fetchImpl(url, init);
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  });
  signIn(uid);
}
const signIn = (uid) => initPush({ getToken: async () => "token-1", getUid: () => uid, base: BASE, vapidKey: KEY, origin: SITE });
const offline = async () => { throw new TypeError("Failed to fetch"); };

// The real worker routes behind fetch, with its KV in memory.
function workerFetch(kv) {
  const env = {
    VAPID_PRIVATE: "set",
    PUSH: {
      get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null),
      put: async (k, v) => { kv.writes = (kv.writes || 0) + 1; kv.set(k, v); },
      delete: async (k) => void kv.delete(k)
    }
  };
  return (url, init) => routePush(new Request(url, init), env, { waitUntil: () => {} }, { uid: ME, token: "t" });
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
  initPush({ getToken: async () => "token-1", getUid: () => ME, base: BASE, vapidKey: "", origin: SITE });
  assert.equal(await pushState(), "unsupported");
  assert.equal(fetches.length, 0);
});

test("pushState says blocked, on and off", async () => {
  browser({ permission: "denied" });
  assert.equal(await pushState(), "blocked");
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": owned(ENDPOINT) } });
  assert.equal(await pushState(), "on");
  browser();
  assert.equal(await pushState(), "off");
});

test("pushState says off for a subscription that isn't this person's", async () => {
  for (const storage of [{ "rune-push-endpoint": owned(ENDPOINT, THEM) }, {}, { "rune-push-endpoint": "not json" }]) {
    browser({ sub: ENDPOINT, storage });
    assert.equal(await pushState(), "off");
  }
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": "{}" }, uid: null }); // nobody signed in
  assert.equal(await pushState(), "off");
});

/* ─── syncQuiet ───────────────────────────────────────────────────────── */

test("syncQuiet sends only on change", async () => {
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": owned(ENDPOINT) } });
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

test("syncQuiet sends nothing while push is off, unless forced", async () => {
  browser();
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"]);
  assert.equal(fetches.length, 0);
  await syncQuiet(["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"], true); // a mute made here still has to reach the phone
  assert.deepEqual(fetches.map((f) => [f.method, f.url, f.body]), [["PUT", `${BASE}/push/settings`, { quiet: ["aaaaaaaaaaaaaaaaaaaaaaaaaaaa"] }]]);
});

test("a forced syncQuiet sends from an address or browser without push", async () => {
  browser({ origin: "https://rune-a1cac.web.app" });
  await syncQuiet(["a"], true);
  assert.equal(fetches.length, 1);
});

test("a mute made before push was on is saved once it's turned on", async () => {
  const kv = new Map();
  browser({ fetchImpl: workerFetch(kv) });
  await syncQuiet(["bo"], true);
  assert.equal(kv.size, 0); // no record yet, so nothing is kept
  await turnOnPush(["bo"]);
  const rec = JSON.parse(kv.get(`push:${ME}`));
  assert.deepEqual(rec.quiet, ["bo"]);
  assert.equal(rec.devices.length, 1);
});

test("turning on makes one write, with the quiet list in it", async () => {
  const kv = new Map();
  browser({ fetchImpl: workerFetch(kv) });
  await turnOnPush(["cy", "bo", "bo"]);
  assert.equal(kv.writes, 1);
  assert.deepEqual(JSON.parse(kv.get(`push:${ME}`)).quiet, ["bo", "cy"]);
  await syncQuiet(["bo", "cy"]); // already sent
  assert.deepEqual(fetches.map((f) => f.method), ["POST"]);
});

/* ─── Remembered choices ──────────────────────────────────────────────── */

const REPLACED = "https://fcm.googleapis.com/fcm/send/replaced";
const saved = (kv) => JSON.parse(kv.get(`push:${ME}`));

// Push on, message text hidden, then the worker drops the record with its last device.
async function hiddenThenDropped() {
  const kv = new Map();
  browser({ fetchImpl: workerFetch(kv) });
  await turnOnPush(["bo"]);
  await savePushSettings({ showText: false });
  assert.equal(saved(kv).showText, false);
  kv.clear();
  return kv;
}

test("hidden message text stays hidden when a replaced address registers again", async () => {
  const kv = await hiddenThenDropped();
  current = fakeSub(REPLACED);
  kv.writes = 0;
  await resyncDevice(["bo"]);
  assert.equal(kv.writes, 1);
  assert.equal(saved(kv).showText, false);
  assert.deepEqual(saved(kv).quiet, ["bo"]);
  assert.deepEqual(saved(kv).devices.map((d) => d.endpoint), [REPLACED]);
  const before = fetches.length;
  await syncQuiet(["bo"]); // already sent
  assert.equal(fetches.length, before);
});

test("opening Settings with no record kept doesn't bring message text back", async () => {
  const kv = await hiddenThenDropped();
  assert.equal((await loadPushSettings()).showText, false); // not the worker's default
  await savePushSettings({ types: { likes: true } });
  assert.equal(saved(kv).showText, false);
  assert.equal(saved(kv).types.likes, true);
  assert.equal((await loadPushSettings()).showText, false);
  current = fakeSub(REPLACED);
  await resyncDevice(["bo"]);
  assert.equal(saved(kv).showText, false);
});

test("a choice saved with a record kept sends only what changed", async () => {
  browser({ fetchImpl: workerFetch(new Map()) });
  await turnOnPush([]);
  await loadPushSettings();
  await savePushSettings({ types: { likes: true } });
  assert.deepEqual(fetches.at(-1).body, { types: { likes: true } });
});

test("remembered choices go on sign-out, account deletion and turning push off", async () => {
  for (const leave of [forgetDevice, forgetAccount, turnOffPush]) {
    await hiddenThenDropped();
    assert.equal(JSON.parse(localStorage.getItem("rune-push-choices")).showText, false);
    await leave();
    assert.equal(localStorage.getItem("rune-push-choices"), null, leave.name);
  }
});

test("choices that load after a sign-out aren't remembered", async () => {
  let answer;
  browser({
    sub: ENDPOINT,
    storage: { "rune-push-endpoint": owned(ENDPOINT) },
    fetchImpl: (url, init) => (init.method === "GET" ? new Promise((r) => (answer = r)) : new Response("{}"))
  });
  const loading = loadPushSettings();
  await flush();
  await forgetDevice();
  answer(new Response(JSON.stringify({ types: {}, showText: false })));
  await loading;
  assert.equal(localStorage.getItem("rune-push-choices"), null);
});

test("someone else's remembered choices, or broken ones, are never sent", async () => {
  for (const choices of [JSON.stringify({ uid: THEM, types: { likes: true }, showText: false }), "not json", JSON.stringify({ uid: ME, types: "x", showText: 1 })]) {
    browser({ sub: REPLACED, storage: { "rune-push-endpoint": owned(ENDPOINT), "rune-push-choices": choices } });
    await resyncDevice(["bo"]);
    assert.deepEqual(fetches[0].body, { endpoint: REPLACED, keys: KEYS, quiet: ["bo"] });
  }
});

test("a failed turn-on keeps the remembered choices for the next try", async () => {
  const kv = await hiddenThenDropped();
  current = null; // the browser dropped the subscription
  const online = globalThis.fetch;
  define("fetch", offline);
  await assert.rejects(turnOnPush(["bo"]), /out of reach/);
  define("fetch", online);
  await turnOnPush(["bo"]);
  assert.equal(saved(kv).showText, false);
});

/* ─── Turning on and off ──────────────────────────────────────────────── */

test("turnOnPush subscribes, registers the device and remembers whose it is", async () => {
  browser();
  await turnOnPush();
  assert.deepEqual(events.map((e) => e[0]), ["subscribe"]);
  assert.deepEqual(fetches.map((f) => [f.method, f.url, f.body]), [["POST", `${BASE}/push/devices`, { endpoint: current.endpoint, keys: KEYS }]]);
  assert.deepEqual(storedOwner(), { uid: ME, endpoint: current.endpoint });
});

test("turnOnPush keeps this person's own subscription", async () => {
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": owned(ENDPOINT) } });
  await turnOnPush();
  assert.deepEqual(events, []);
  assert.equal(fetches[0].body.endpoint, ENDPOINT);
});

test("turnOnPush replaces a subscription someone else left", async () => {
  for (const storage of [{ "rune-push-endpoint": owned(ENDPOINT, THEM) }, {}, { "rune-push-endpoint": "not json" }]) {
    browser({ sub: ENDPOINT, storage });
    await turnOnPush();
    assert.deepEqual(events, [["unsubscribe", ENDPOINT], ["subscribe", current.endpoint]]);
    assert.equal(fetches.length, 1);
    assert.notEqual(fetches[0].body.endpoint, ENDPOINT);
    assert.deepEqual(storedOwner(), { uid: ME, endpoint: current.endpoint });
  }
});

test("turnOnPush without permission subscribes to nothing", async () => {
  for (const permission of ["denied", "default"]) {
    browser({ permission });
    await assert.rejects(turnOnPush(), /blocked for RUNE|needs your OK/);
    assert.deepEqual([events, fetches], [[], []]);
  }
});

test("turnOnPush leaves nothing half on when the worker is unreachable", async () => {
  browser({ fetchImpl: offline });
  await assert.rejects(turnOnPush(), /out of reach/);
  assert.deepEqual(events.map((e) => e[0]), ["subscribe", "unsubscribe"]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
  assert.equal(await pushState(), "off");
});

test("turnOffPush works with the worker unreachable", async (t) => {
  t.mock.method(console, "warn", () => {});
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": owned(ENDPOINT), "rune-push-quiet": "hash" }, fetchImpl: offline });
  await turnOffPush();
  assert.equal(fetches[0].method, "DELETE"); // it did try
  assert.deepEqual(events, [["unsubscribe", ENDPOINT]]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
  assert.equal(localStorage.getItem("rune-push-quiet"), null);
  assert.equal(await pushState(), "off");
});

test("turnOffPush gives up on a worker that never answers", async (t) => {
  t.mock.method(console, "warn", () => {});
  browser({ sub: ENDPOINT, storage: { "rune-push-endpoint": owned(ENDPOINT) }, fetchImpl: () => new Promise(() => {}) });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const done = turnOffPush();
    await flush();
    mock.timers.tick(3000);
    await done;
  } finally {
    mock.timers.reset();
  }
  assert.equal(await pushState(), "off");
});

/* ─── forgetDevice ────────────────────────────────────────────────────── */

test("forgetDevice unsubscribes even when the worker is unreachable", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({
    sub: endpoint,
    storage: { "rune-push-endpoint": owned(endpoint), "rune-push-quiet": "hash" },
    fetchImpl: offline
  });
  await forgetDevice(); // must not throw
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
  assert.equal(localStorage.getItem("rune-push-quiet"), null);
});

test("forgetDevice tells the worker first, then unsubscribes", async () => {
  const endpoint = "https://fcm.googleapis.com/fcm/send/abc";
  browser({ sub: endpoint, storage: { "rune-push-endpoint": owned(endpoint) } });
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
  browser({ sub: endpoint, storage: { "rune-push-endpoint": owned(endpoint) } });
  await forgetAccount();
  assert.deepEqual(fetches.map((f) => [f.method, f.url]), [["DELETE", `${BASE}/push/all`]]);
  assert.deepEqual(events, [["unsubscribe", endpoint]]);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
});

// The browser takes longer than the cap to say what its subscription is.
async function slowForget(meanwhile = async () => {}) {
  let answer;
  let first = true;
  browser({
    sub: ENDPOINT,
    storage: { "rune-push-endpoint": owned(ENDPOINT) },
    lookup: () => (first ? ((first = false), new Promise((resolve) => (answer = resolve))) : Promise.resolve(current))
  });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const done = forgetDevice();
    await flush();
    mock.timers.tick(3000);
    await done;
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(events, []);
  assert.equal(localStorage.getItem("rune-push-endpoint"), null);
  await meanwhile();
  events = [];
  answer(current);
  await flush();
}

test("forgetDevice still unsubscribes when the lookup outlives the wait", async () => {
  await slowForget();
  assert.deepEqual(events, [["unsubscribe", ENDPOINT]]);
});

test("a late unsubscribe leaves the next person's subscription alone", async () => {
  await slowForget(async () => {
    signIn(THEM);
    await turnOnPush();
  });
  assert.deepEqual(events, []);
  assert.equal(await pushState(), "on");
  assert.deepEqual(storedOwner(), { uid: THEM, endpoint: current.endpoint });
});

test("a sign-out still waiting on the worker leaves the next person's subscription alone", async () => {
  let hang = true;
  browser({
    sub: ENDPOINT,
    storage: { "rune-push-endpoint": owned(ENDPOINT) },
    fetchImpl: async () => (hang ? new Promise(() => {}) : new Response("{}", { status: 201 }))
  });
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const done = forgetDevice();
    await flush();
    hang = false;
    signIn(THEM);
    await turnOnPush();
    mock.timers.tick(3000);
    await done;
  } finally {
    mock.timers.reset();
  }
  assert.deepEqual(events, [["unsubscribe", ENDPOINT], ["subscribe", current.endpoint]]);
  assert.deepEqual(storedOwner(), { uid: THEM, endpoint: current.endpoint });
});

/* ─── resyncDevice ────────────────────────────────────────────────────── */

test("resyncDevice re-registers this person's changed endpoint", async () => {
  browser({ sub: "new", storage: { "rune-push-endpoint": owned("old"), "rune-push-quiet": "hash" } });
  await resyncDevice(["bo"]);
  assert.equal(fetches.length, 1);
  assert.equal(fetches[0].method, "POST");
  assert.equal(fetches[0].url, `${BASE}/push/devices`);
  assert.deepEqual(fetches[0].body, { endpoint: "new", keys: KEYS, quiet: ["bo"] });
  assert.deepEqual(storedOwner(), { uid: ME, endpoint: "new" });
  await syncQuiet(["bo"]); // went with the device
  await resyncDevice(["bo"]); // now it matches
  assert.equal(fetches.length, 1);
  assert.deepEqual(events, []);
});

test("resyncDevice drops a subscription someone else left, and never registers it", async () => {
  for (const storage of [{ "rune-push-endpoint": owned(ENDPOINT, THEM) }, {}, { "rune-push-endpoint": ENDPOINT }]) {
    browser({ sub: ENDPOINT, storage: { ...storage, "rune-push-quiet": "hash" } });
    await resyncDevice();
    assert.equal(fetches.length, 0);
    assert.deepEqual(events, [["unsubscribe", ENDPOINT]]);
    assert.equal(localStorage.getItem("rune-push-endpoint"), null);
    assert.equal(localStorage.getItem("rune-push-quiet"), null);
    assert.equal(current, null);
  }
});

/* ─── sw.js, run in a sandbox with a fake service worker scope ────────── */

const SW_SOURCE = readFileSync(new URL("../sw.js", import.meta.url), "utf8");

function serviceWorker({ ua = "Mozilla/5.0 (Windows NT 10.0) Chrome/130", windows = [], showing = [] } = {}) {
  const handlers = {}, shown = [], opened = [], subscribed = [];
  const self = {
    navigator: { userAgent: ua },
    location: { origin: SITE },
    addEventListener: (type, fn) => (handlers[type] = fn),
    skipWaiting: () => {},
    clients: { claim: async () => {}, matchAll: async () => windows, openWindow: async (url) => opened.push(url) },
    registration: {
      getNotifications: async ({ tag }) => showing.filter((n) => n.tag === tag),
      showNotification: async (title, options) => shown.push({ title, ...options }),
      pushManager: { getSubscription: async () => null, subscribe: async (o) => subscribed.push(o) }
    }
  };
  vm.runInNewContext(SW_SOURCE, { self, URL, String });
  const fire = async (type, event) => {
    let done;
    handlers[type]({ ...event, waitUntil: (p) => (done = p) });
    await done;
  };
  const push = (payload) => fire("push", { data: { json: () => payload } });
  return { handlers, shown, opened, subscribed, fire, push };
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

test("sw replaces a subscription the browser dropped, with the same key", async () => {
  const sw = serviceWorker();
  await sw.fire("pushsubscriptionchange", { oldSubscription: { options: { applicationServerKey: "k" } } });
  assert.deepEqual(sw.subscribed.map((o) => ({ ...o })), [{ userVisibleOnly: true, applicationServerKey: "k" }]);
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
