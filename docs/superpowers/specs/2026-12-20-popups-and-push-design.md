# Popups and phone notifications: design

Date: 2026-12-20. Approved in conversation ("yes") on the design below.

## Intent

People miss messages and notifications when RUNE is in another tab or their phone is in a pocket. Today RUNE only plays a chime and bumps the red counter while it's open, and does nothing once it's closed.

Two parts:

1. **Popups:** while RUNE is open, anything new (a message, a notification, a request) slides in as a small card for 3 seconds.
2. **Phone notifications (push):** when RUNE is closed or in the background, the phone (or computer) shows a system notification.

## Goals

- Never miss a message from someone you talk to.
- Popups read in a glance and get out of the way.
- Push respects everything RUNE already respects: blocks, mutes, and the chat you're already reading.
- Push costs nothing (free tiers only) and can't be used to spam someone.

## Non-goals

- No email or SMS.
- No push for every community room message. Room mentions (the `room` notice) do push; ordinary chatter doesn't.
- No offline caching of the site. The service worker is for push only.
- No change to how notifications are stored or shown on the Notifications page.

## Anti-goals (it fails even if it works)

- A phone buzzing for every like, or many times for one burst of messages.
- A push from someone you blocked or muted.
- A signed-out phone still getting someone's messages.
- A popup that steals focus, covers the message box, or vanishes before a screen-reader user hears it.
- Any part of this using up the shared free allowance that media uploads depend on.

## What exists today (facts the design leans on)

- `startGlobalListeners()` in app.js watches notifications, conversations, group invites, and follow and friend requests. It calls `chime()` where something new arrives, skipping hidden people (`isHidden` = blocked or muted) and the chat on screen (`watching(cid)`).
- Notification sentences come from `SAID` and `PERSONAL`, and links from the `link` logic in `renderNotifications`. Popups and pushes reuse this wording.
- Notification types: like, comment, follow, mention, quote, room, friend_request, friend, follow_request, follow_ok.
- Notifications are written by the actor's browser. Rules let only the recipient read them today.
- Messages: `conversations/{cid}/messages/{mid}`. Members can read them. One-to-one messages from a blocked person are refused by the rules.
- The `rune-media` Cloudflare Worker already verifies Firebase ID tokens (`requireUser`) and can read Firestore over REST **as the calling user** (no service account).
- `toast()` is a one-line status popover. It stays as it is; popups are a separate element.
- The CSP already allows `worker-src 'self'` and `connect-src` to the worker.
- The Sounds setting is stored on the device (`localStorage`, "rune-sounds").

## Approaches considered

1. **Firebase Cloud Messaging with Cloud Functions triggers.** Pushes would be sent when a document is written, which is the most reliable. Rejected: Cloud Functions need the paid Blaze plan and a card.
2. **The sender's browser asks the existing worker to send the push, and the worker checks it (chosen).** Free. The worker re-reads the message or notice with the sender's own token, so it can't be faked. Cost: a push is lost if the sender's tab closes in the instant between saving and calling. That's rare and accepted.
3. **A separate worker on a new Cloudflare account.** Gives total isolation, but the user hasn't asked for that here. Push volume is small with the throttle below. Rejected for now; it can move later without changing the browser side.

## Design

### Popups (in the app)

- **Where:** a card slides in at the top right on screens 768 px or wider, and across the top on phones, below the top bar. It never covers the message box.
- **What it shows:** the person's picture and name, then a line:
  - a message: "Sam: are you on tonight?" (first ~80 characters; "sent a photo" or "sent a video" when there's no text);
  - a group message: "Sam in Weekend plans: …";
  - a notification: the `SAID` sentence, e.g. "Sam wrote back";
  - a request or invite: "Sam asked to be your friend" / "Sam invited you to a group".
- **Timing:** it stays 3 seconds, then slides out. The timer pauses while the pointer is over it or it holds keyboard focus, and restarts at 3 s when that ends.
- **Tapping it** opens the same place the Notifications page link goes (the chat, the post, the profile, Friends or the room). There's also an × to close it.
- **Stacking:** at most 3 at once. A fourth replaces the oldest. Two messages from the same chat update one card and restart its timer instead of stacking.
- **When not shown:** the same cases where the chime is skipped (hidden people, the chat on screen with the window focused). A notification popup is also skipped while the Notifications page is open, and nothing pops up for the first load of existing items.
- **Accessibility:** a polite live region announces "New message from Sam: …". The card never takes focus by itself. Reduced motion turns the slide into a plain show and hide. Contrast at least 4.5:1 in light and dark. The × button is at least 44 px.
- **Setting:** Settings gets "Popups", on by default, stored on this device like Sounds.

### Phone notifications (push)

**Turning it on (Settings → Notifications section):**

- A "Phone notifications" switch.
  - Turning it on asks the browser for permission, registers `/sw.js`, subscribes with the public VAPID key, and sends the subscription to the worker.
  - Turning it off unsubscribes and tells the worker to forget this device.
- **iPhone/iPad not opened from the Home Screen:** the switch is replaced by short steps (Share → Add to Home Screen → open RUNE from there → turn this on). Apple only allows web push for Home Screen apps.
- **Browsers without push, or permission blocked:** a plain sentence saying so and how to allow it. No dead switch.
- **Per-type switches**, shown once push is on:

  | Switch | Covers | Default |
  | --- | --- | --- |
  | Messages | messages, group invites | on |
  | Replies and mentions | comment, mention, quote, room | on |
  | Requests | friend_request, follow_request | on |
  | Follows | follow, follow_ok, friend | on |
  | Likes | like | off |

- **"Show message text"**, on by default. Off means a push says only "New message from Sam".
- These settings are per account, applied on every device that has push on. They're stored with the subscriptions in the worker (below), not in Firestore.

**What a push looks like:**

- **Title:** the person's display name (for a group, "Sam in Weekend plans").
- **Body:** the message text (first ~120 characters) or the `SAID` sentence. Icon: RUNE's icon.
- **Grouping:** one notification per chat or per notice type. A newer message replaces the older one on the device instead of piling up.
- **Tapping it** opens or focuses RUNE at the same link as the popup.

**When RUNE is already open and focused**, the service worker shows nothing (the popup covers it). Exception: on iPhone/iPad it always shows, because Safari cancels push for sites that receive a push without showing a notification. iOS itself hides banners for the app in front.

**Sending (who calls what):**

1. After a message or notice is saved, the sender's browser calls the worker without waiting on it:
   - `POST /push` with `{ kind: "message", cid, mid }`;
   - `{ kind: "notice", nid }`;
   - or `{ kind: "invite", id }`.
   
   The call carries the sender's ID token. A failed call is ignored, and sending the message never waits for it.
2. **The worker checks the event is real, using the sender's token:**
   - **Message:** it reads the message. The sender must be the caller, and it must be under 2 minutes old. It then reads the conversation for the members and group name. Recipients = members except the sender.
   - **Notice:** it reads the notification. The actor must be the caller, and it must be under 2 minutes old. Recipient = `recipientId`. *Rules change:* notifications become readable by their actor as well as their recipient. The actor already knows what they did, so nothing new is revealed.
   - **Invite:** it reads the group invite. It must be from the caller and under 2 minutes old.
3. For each recipient, the worker looks up their stored push record and skips the push if:
   - there's no record;
   - the type is switched off;
   - the sender is on the recipient's quiet list (blocked or muted).
4. It reads the sender's public profile for their name, then sends an encrypted Web Push (VAPID + aes128gcm) to each of the recipient's devices. A device that answers 404 or 410 is removed from the record.

**Throttle and abuse:**

- **The sender's browser** calls `/push` at most once per chat every 20 seconds. Within that window, the next call is held and sent at the end of it with the latest message, so a burst becomes about one push. It's lost only if the tab closes first. Notices aren't throttled by the browser: each notice is a separate event, and the rules already rate-limit them.
- **The worker** sends each message or notice id at most once, marked in the Cloudflare Cache API for 10 minutes. A repeated call for the same id does nothing. Together with the 2-minute age check and Firestore's existing write limits, nobody can trigger more pushes than real messages.
- **Expected load:** one worker request per message or notice sent, at RUNE's current size a few hundred a day. That's well under the 100,000 a day the media worker shares. *Not* stored in KV per push, because KV allows only 1,000 free writes a day.

**Storage in the worker (Cloudflare Workers KV, free tier):**

- One key per person, `push:<uid>`, holding: `{ devices: [{ endpoint, keys: { p256dh, auth }, added }], types: {...}, showText: true, quiet: [uids] }`. At most 10 devices; the oldest is dropped.
- **KV writes happen only** when a device is added or removed, a setting changes, the quiet list changes, or a dead device is cleaned up. That's well under 1,000 a day at RUNE's size.
- **Quiet list:** the browser sends its blocked and muted ids when push is on and they change. It keeps a hash of the last list sent in `localStorage`, so it only writes on a change.
- **Worker routes**, all needing the caller's ID token and only ever touching the caller's own record:
  - `GET /push/settings`
  - `PUT /push/settings` (types, showText, quiet)
  - `POST /push/devices` (add this device)
  - `DELETE /push/devices` (remove this device by endpoint)
  - `DELETE /push/all` (used by account deletion)

**Signing out and account deletion:**

- **Signing out** removes this device from the worker and unsubscribes before the Firebase sign-out. If that call fails, sign-out still happens, the subscription is unsubscribed locally, and the dead endpoint is cleaned up the next time a push to it fails.
- **Account deletion** calls `DELETE /push/all` before deleting the account.

**Keys:**

- A VAPID key pair (P-256). The public key goes in config.js (it's public).
- The private key goes into the worker's secret store with `wrangler secret put VAPID_PRIVATE`, piped in without ever being printed or committed. `VAPID_SUBJECT` is a public worker var pointing at the site URL, not an email.

**Service worker (`/sw.js` at the site root):**

- It handles `push`, `notificationclick` and `pushsubscriptionchange` (re-subscribe and send the new device to the worker when the old one expires).
- It caches nothing.
- Hosting serves it with `Cache-Control: no-cache` so updates reach people.

### Copy and pages

- The Settings → Notifications section holds Popups, Phone notifications and the per-type switches. Sounds stays where it is.
- **Privacy page:** a line saying that if you turn on phone notifications, your device's push address and your notification choices (including who you've blocked or muted, so they never push you) are kept by RUNE's notification service. They're removed when you turn it off, sign out on that device, or delete your account. Message text passes through your browser maker's push service, encrypted.
- An Updates entry and a README section (setting up the VAPID key and the KV namespace).

## Testing

- **Web Push encryption:** a unit test against the RFC 8291 test vector, and a round-trip decrypt test.
- **VAPID JWT:** the signature verifies with the public key, and the claims are right.
- **Worker `/push` checks**, tested with a fake Firestore: wrong caller, an event too old, a repeated id, a type switched off, a quiet sender, and a dead endpoint removed.
- **Rules:** the actor can read their own notice; others still can't.
- **Popups,** in the emulator copy: appear for a message from another account; don't appear for a muted person or the open chat; 3 s timing and pausing on hover; stacking and the same-chat merge; phone and desktop sizes; light and dark.
- **Push end to end:** on the user's own phone after deploy. Automation can't receive real pushes, and this is stated in the report.

## Decided by the user

- Popups for 3 seconds.
- Push for messages, replies, mentions and requests by default; likes off. Each type is switchable, with an option to hide message text.
- iPhone users are walked through Add to Home Screen.
- No push while RUNE is open and in front of you (with the iOS exception above).
- The design as a whole ("yes").

## Settled after the builder check (my calls)

- **Message requests:** a first message waiting as a request (`conversation.pending` is the recipient) pushes under the **Requests** switch, not Messages. The wording is "Sam wants to message you", with **no message text**, since it comes from someone you haven't accepted. The popup does the same.
- **Group fan-out:** the free plan allows 50 outside requests per worker call. The worker spends at most 45 on pushes, after its Firestore reads. It sends to each recipient's newest device first, then second devices if budget is left, and so on. Anything beyond that is dropped and logged. Sending runs in `ctx.waitUntil` so the sender's call returns at once. Devices per person are capped at 5, not 10.
- **One site address:** push works on `https://runeonline.web.app` only (subscriptions belong to one address). The other hosting addresses show "Phone notifications work at runeonline.web.app" in place of the switch. `VAPID_SUBJECT` = `https://runeonline.web.app`. Click links use that address.
- **Quiet list freshness:** besides the change-hash check on load, blocking or muting someone sends the new list at once. The record is per account, so a block made on any device covers all of them. People who blocked *you* can't reach you through RUNE's rules for one-to-one messages, invites and notices, and the worker doesn't add more.
- **Dedupe of repeated ids:** like → unlike → like within 10 minutes pushes once. That's intended.
- **Setup and deploy:** at deploy time, with the user's yes, I create the KV namespace, generate the VAPID pair (the private key piped straight into `wrangler secret put`, never printed), deploy the worker, then the rules, then hosting. Without that yes, the code and README are finished and nothing outside the repo changes.
- **Rules change:** notifications get `allow read` for `resource.data.actorId == uid()` as well.

## Calls (decided by the user: "Yes, include calls")

- **Who sends it:** when someone starts a call, their browser calls `POST /push` with `{ kind: "call", id }`.
- **What the worker checks:** it reads `calls/{id}` with the caller's token. The caller must be the person calling, the status must be `ringing`, and the call must be under 45 seconds old.
- **Who gets it:** only the callee.
- **The push:** title "Sam is calling you" ("Sam is video calling you" for video). No body text.
- **Switch:** it falls under **Messages**, and respects the quiet list.
- **Not delivered late:** the push is sent with a time-to-live of 45 seconds, so a phone that was offline never gets it after the call stopped ringing.
- **On the device:** it's grouped by call id. Tapping it opens RUNE, where the ringing call shows if it's still within the 45 seconds. Otherwise the chat with that person opens.
- **No popup:** none for calls inside RUNE, because the existing ringing call screen already covers it.
- **iPhone, RUNE open:** the iOS always-show rule applies as for other pushes.

## Builder's calls (marked as mine)

- The 20-second browser throttle, the 2-minute age limit, and the 10-minute dedupe.
- KV for subscriptions; the Cache API for dedupe.
- 10 devices per person.
- Popups stacking at most 3, with the same-chat merge.
- The type groupings in the table.
- Follows on by default (the user listed "follows" among the pushed types).
- The iOS always-show exception.
