/* RUNE's service worker. It only shows phone notifications (Web Push):
   it caches nothing and has no fetch handler, so every page comes from the network. */

// Safari (iPhone and iPad included) cancels push for a site that gets one
// without showing a notification, so there it always shows. iOS itself hides
// the banner for the app in front.
const UA = self.navigator.userAgent;
const SAFARI = /AppleWebKit/.test(UA) && !/Chrome|CriOS|Edg|OPR|Firefox|FxiOS/.test(UA);

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Only RUNE's own pages are opened from a notification.
function safeUrl(raw) {
  try {
    const url = new URL(String(raw || "/"), self.location.origin);
    if (url.origin === self.location.origin) return url.href;
  } catch { /* falls through */ }
  return self.location.origin + "/";
}

const text = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");

self.addEventListener("push", (event) => event.waitUntil(showPush(event)));

async function showPush(event) {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch { /* not JSON: shown with RUNE's name */ }
  const title = text(p.title, 200) || "RUNE";
  const body = text(p.body, 300);
  const tag = text(p.tag, 200) || undefined;
  const id = text(p.id, 200);
  const url = safeUrl(p.url);

  // RUNE open and in front: its own popup covers it.
  if (!SAFARI) {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (open.some((c) => c.focused && c.visibilityState === "visible")) return;
  }

  // The same event pushed twice (the worker's once-only mark is best effort):
  // the one already showing is replaced silently instead of alerting again.
  let again = false;
  if (tag && id) {
    const showing = await self.registration.getNotifications({ tag });
    again = showing.some((n) => n.data && n.data.id === id);
  }
  return self.registration.showNotification(title, {
    body,
    tag,
    renotify: !!tag && !again, // a newer message in the same chat alerts; a repeat doesn't
    icon: "/icon.svg",
    data: { url, id }
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = safeUrl(event.notification.data && event.notification.data.url);
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = open.find((c) => c.focused) || open[0];
    if (win) {
      try {
        const shown = await win.focus();
        await shown.navigate(url);
        return;
      } catch { /* a page this worker doesn't control can't be sent elsewhere */ }
    }
    await self.clients.openWindow(url);
  })());
});

// The browser replaced the subscription. Subscribe again with the same key; the
// page sends the new address to the worker at the next sign-in (resyncDevice),
// because the service worker has no sign-in token to send it with.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    if (event.newSubscription || (await self.registration.pushManager.getSubscription())) return;
    const key = event.oldSubscription && event.oldSubscription.options && event.oldSubscription.options.applicationServerKey;
    if (!key) return;
    await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  })());
});
