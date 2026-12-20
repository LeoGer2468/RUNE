# Popups and Phone Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While RUNE is open, new messages, notifications, requests and invites slide in as 3-second popups. When it's closed, they arrive as phone (Web Push) notifications. Incoming calls push too.

**Architecture:** Popups hook into the existing live listeners in `startGlobalListeners()` (app.js), where the chime already fires.

For push, the sender's browser calls the existing `rune-media` Cloudflare Worker after saving (`POST /push`). The worker re-reads the message, notice, invite or call from Firestore **with the sender's own token** to prove it's real. It then sends encrypted Web Push (VAPID + aes128gcm, written on WebCrypto, no library) to the recipients' devices.

Devices and push choices live in Workers KV under `push:<uid>`. A root `/sw.js` shows the notifications.

**Tech Stack:** Vanilla JS ES modules, Firebase JS SDK 13.4.0 (gstatic), Firestore rules, a Cloudflare Worker with KV and the Cache API, Web Push (RFC 8291 / RFC 8292), Node 24 `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-20-popups-and-push-design.md`. Read it. The spec wins over this plan where they differ.

## Global Constraints

- **Popups:**
  - stay **3 seconds**; the timer pauses while hovered or focused, and restarts at 3 s;
  - at most **3** on screen, a 4th replaces the oldest;
  - two messages from one chat update one card;
  - polite live region, never take focus;
  - reduced motion means no slide;
  - contrast ≥ 4.5:1 in light and dark, × button ≥ 44 px;
  - the "Popups" setting is on by default and stored on the device under `localStorage` key `rune-popups` (`"off"` = off).
- **Popup text:**
  - message: `Sam: <first ~80 chars>`;
  - group: `Sam in <group name>: …`;
  - media only: `sent a photo` / `sent a video` / `sent a file`;
  - request: `Sam wants to message you` (no text);
  - invite: `Sam invited you to a group`;
  - notice: the `SAID` sentence (`Sam wrote back`).
- **Popups are skipped** exactly where the chime is skipped (`isHidden`, `watching(cid)`). Notice popups are also skipped while the Notifications page is open. Nothing pops up for items present at first load.
- **Push types and defaults:** `messages` (messages, group invites, calls) on; `replies` (comment, mention, quote, room) on; `requests` (friend_request, follow_request, message requests) on; `follows` (follow, follow_ok, friend) on; `likes` (like) off. `showText` defaults to on.
- **Push site:** push works only on `https://runeonline.web.app`. The other hosting addresses show `Phone notifications work at runeonline.web.app.` in place of the switch. `VAPID_SUBJECT = "https://runeonline.web.app"`.
- **Push text:**
  - title = sender's display name (`Sam in <group name>` for groups);
  - body = message text (first ~120 chars) or `<name> <SAID sentence>`;
  - message requests say `Sam wants to message you`;
  - with `showText` off, messages say `New message from Sam`;
  - calls: title `Sam is calling you` / `Sam is video calling you`, no body.
- **Worker limits:**
  - event must be under **120 s** old (calls **45 s**, status `ringing`);
  - each `kind:id` sent once, marked in the Cache API for **600 s**;
  - at most **45** push fetches per event, newest device of each recipient first;
  - at most **5** devices per person;
  - quiet list ≤ 2000 ids;
  - TTL 45 s for calls, 86400 s otherwise.
- **Browser throttle:** `/push` for messages goes out at most once per chat every **20 s**, with a trailing call carrying the latest message. Notices, invites and calls aren't throttled.
- **Free tiers only.** KV is written only when a device, setting or quiet list changes, or a dead device is removed. Never once per push.
- **Secrets:** the VAPID private key is never printed, logged or committed. It goes only into `wrangler secret put VAPID_PRIVATE`. The public key is public (config.js, wrangler.toml).
- **RUNE rules:** no emoji as icons; straight-stroke icons only; no gradients, glow or glassmorphism; no fade-up animations; no dead buttons; never pretend something works. Copy is plain, with "you".
- **Never** commit, push or deploy without the controller saying so. Tests: `npm test` (`node --test tests/*.test.mjs`).

## Review Focus

1. **A burst of 10 messages in 5 seconds** should give the recipient one or two pushes, not ten. Test in Task 6: the throttle sends 1 now and 1 trailing.
2. **Signing out on a shared phone** must stop that phone getting the account's pushes, even when the worker can't be reached. Test in Task 5: `forgetDevice()` unsubscribes locally when the worker call fails.
3. **A blocked or muted person in a group chat** must never push or pop up. Test in Task 2 (quiet sender skipped in a group) and the Task 4 browser check.
4. **A stale or replayed `/push` call** (same id twice, or an old message) must send nothing. Test in Task 2 (repeat id, 121-second-old message).
5. **A push endpoint that isn't a real push service** (someone registering `https://evil.example/`) must be refused, so the worker can't be used to hit arbitrary URLs. Test in Task 2.

## Local test setup (browser checks)

`<SP>` = `C:/Users/munch/AppData/Local/Temp/claude/36d238a5f017dd64/e5d24c65-7307-47d0-90b4-fd5fd7f5ebd0/scratchpad`

- `firebase emulators:start --only auth,firestore --project demo-rune` (background).
- `sh <SP>/sync.sh` copies the site into `<SP>/runefb`. Copy any new root files (`popups.js`, `push-client.js`, `sw.js`) and `firestore.rules` there by hand if `sync.sh` doesn't.
- `python <SP>/serve_csp.py <SP>/runefb firebase.json` serves the copy on http://127.0.0.1:8012.
- Probes: `probe.mjs?v=2` (`wipe`, `seed`, `person`, `expect`, `results`). Run them from http://127.0.0.1:8012/icon.svg and poll `window.__r`. UI checks sign in with `ui.mjs` `signIn(name)`. A second wipe+person in the same page hangs, so navigate to a fresh page first.
- Stop only the processes you started.

---

### Task 1: Web Push encryption and VAPID

**Files:**
- Create: `worker/src/webpush.js`
- Test: `tests/webpush.test.mjs`

**Interfaces:**
- Produces (exports of `worker/src/webpush.js`, all async, WebCrypto only):
  - `b64url(bytes: Uint8Array) -> string` and `fromB64url(s: string) -> Uint8Array` (sync).
  - `encryptPayload(plaintext: Uint8Array, p256dh: string, auth: string, opts?: { salt?: Uint8Array, localPrivate?: string, localPublic?: string }) -> Promise<Uint8Array>`. Returns the full aes128gcm body: header (salt 16 bytes, rs = 4096 as uint32 BE, idlen 65, the server's uncompressed public key) followed by one record (plaintext, then the `0x02` delimiter, AES-128-GCM). The `opts` fields exist for the RFC test only. Normally both are fresh random values.
  - `vapidHeaders(endpoint: string, env: { VAPID_PUBLIC: string, VAPID_PRIVATE: string, VAPID_SUBJECT: string }, nowSec: number) -> Promise<{ authorization: string }>`. The value is `vapid t=<jwt>, k=<VAPID_PUBLIC>`. The JWT is ES256, header `{typ:"JWT",alg:"ES256"}`, claims `{ aud: <endpoint origin>, exp: nowSec + 43200, sub: VAPID_SUBJECT }`. `VAPID_PRIVATE` is the raw 32-byte `d`, b64url. `VAPID_PUBLIC` is the 65-byte uncompressed point, b64url (x and y for the JWK come from it).
  - `sendPush(env, device: { endpoint, p256dh, auth }, payload: object, opts: { ttl: number, urgency: "high"|"normal", topic: string }, fetchFn = fetch) -> Promise<number>`. It POSTs the encrypted JSON with headers `content-encoding: aes128gcm`, `content-type: application/octet-stream`, `ttl`, `urgency`, `topic`, plus the VAPID authorization, and returns the HTTP status. A network error returns 0. Topic: the first 32 characters of the b64url SHA-256 of `opts.topic`.

- [ ] **Step 1: Write the failing tests** in `tests/webpush.test.mjs` (import from `../worker/src/webpush.js`):
  - `encrypts the RFC 8291 example exactly`. Take every value from RFC 8291 §5 (https://www.rfc-editor.org/rfc/rfc8291#section-5): the plaintext `When I grow up, I want to be a watermelon`, the application server key pair, the user agent public key and auth secret, the salt, and the final message body. Assert `b64url(await encryptPayload(text, ua_public, auth_secret, { salt, localPrivate: as_private, localPublic: as_public }))` equals the RFC's body string exactly. Copy the values from the RFC text itself, not from memory.
  - `decrypts its own output`. Make a fresh P-256 pair as the "browser" and a random 16-byte auth. Encrypt `{"hi":1}`. Decrypt in the test with Node's `crypto` (ECDH → HKDF as in RFC 8291 §3.3/3.4 → AES-128-GCM). Assert you get the plaintext back and the last byte before the tag is `0x02`.
  - `vapid JWT verifies and carries the right claims`. Generate a P-256 pair and export `d` and the raw public key as b64url. Call `vapidHeaders("https://fcm.googleapis.com/fcm/send/abc", env, 1000)`. Parse `t=` and `k=`. Assert `k` equals `VAPID_PUBLIC`, the claims equal `{aud:"https://fcm.googleapis.com", exp:44200, sub:"https://runeonline.web.app"}`, and `crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"}, pub, sig, data)` is true. The signature must be raw r‖s, 64 bytes.
  - `sendPush posts the right headers`. Use a stub `fetchFn` that records its arguments and returns `{status: 201}`. Assert the method is POST, the headers `content-encoding`, `ttl` (`"45"` when ttl 45), `urgency` and a `topic` of ≤ 32 URL-safe characters are present, and the status returned is 201. With a stub that throws, it returns 0.
- [ ] **Step 2: Run** `node --test tests/webpush.test.mjs`. Expected: FAIL, the module isn't found.
- [ ] **Step 3: Implement `worker/src/webpush.js`** to the interface above. HKDF and ECDH come from `crypto.subtle`. Import the private key as a JWK (`d`, plus `x`/`y` taken from the public point).
- [ ] **Step 4: Run** `npm test`. Expected: all pass, including the 19 mine tests.
- [ ] **Step 5: Commit** `git add worker/src/webpush.js tests/webpush.test.mjs && git commit -m "Push: Web Push encryption and VAPID"`

---

### Task 2: Worker push routes

**Files:**
- Create: `worker/src/push.js`
- Modify: `worker/src/firebase.js` (add `getDocument`), `worker/src/index.js` (routing and header comment), `worker/wrangler.toml` (KV binding and vars), `README.md` (push setup)
- Test: `tests/push.test.mjs`

**Interfaces:**
- Consumes: `sendPush`, `fromB64url` from Task 1; `requireUser`, `json`, `httpError` (existing).
- Produces:
  - `firebase.js`: `getDocument(env, token, path) -> Promise<object|null>`.
    - It does a GET on `…/documents/<path>` with the caller's token, emulator host as in `runQuery`.
    - It returns plain values: strings, numbers (integer and double), booleans, `null`, timestamps as **ms numbers**, arrays and maps.
    - A 403 or 404 gives `null`. Anything else not OK throws `httpError(503, …, {retry:true})`.
  - `push.js`:
    - `routePush(request, env, ctx, user, deps?) -> Promise<Response>`, handling:
      - `POST /push` → 202 `{ok:true}`, with `ctx.waitUntil(deliver(...))`;
      - `GET /push/settings` → `{types, showText}`;
      - `PUT /push/settings` (body: any of `types`, `showText`, `quiet`) → 200 `{types, showText}`;
      - `POST /push/devices` (body `{endpoint, keys:{p256dh, auth}}`) → 201;
      - `DELETE /push/devices` (body `{endpoint}`) → 200;
      - `DELETE /push/all` → 200.
    - `deliver(event, env, user, deps) -> Promise<{ sent: number, skipped: number, removed: number }>`.
    - `DEFAULT_TYPES = { messages: true, replies: true, requests: true, follows: true, likes: false }`.
    - `deps = { fetch, now: () => ms, seen: { has(key) -> Promise<bool>, add(key) -> Promise<void> }, getDocument }`. The defaults are the real `fetch`, `Date.now`, a Cache-API-backed `seen` (`caches.default`, key `https://push-seen.invalid/<kind>/<id>`, `Cache-Control: max-age=600`) and the real `getDocument`.
  - KV record at `push:<uid>`: `{ devices: [{ endpoint, p256dh, auth, added }], types, showText, quiet: [uid] }`.
  - Event bodies: `{kind:"message", cid, mid}`, `{kind:"notice", nid}`, `{kind:"invite", id}`, `{kind:"call", id}`. Ids must match `/^[A-Za-z0-9_+-]{1,200}$/`, otherwise 400.

**Rules `deliver` follows:**

| kind | reads (caller's token) | must hold | recipients | type key |
| --- | --- | --- | --- | --- |
| message | `conversations/<cid>/messages/<mid>`, `conversations/<cid>` | `senderId == uid`, `now - createdAt ≤ 120000` | members except uid | `requests` if `conv.pending == recipient`, else `messages` |
| notice | `notifications/<nid>` | `actorId == uid`, age ≤ 120000 | `recipientId` | from the type table in Global Constraints |
| invite | `groupInvites/<id>` | `from == uid`, age ≤ 120000 | `to` | `messages` |
| call | `calls/<id>` | `caller == uid`, `status == "ringing"`, age ≤ 45000 | `callee` | `messages` |

- **Before reading anything:** if `seen.has(kind:id)`, return all zeros. After the checks pass, call `seen.add`.
- **Sender name:** read `users/<uid>` for `displayName` and `username`.
- **Skip a recipient** with no record, a type switched off, or the sender in `quiet`.
- **Order of sending:** across all recipients, every recipient's newest device first, then each one's second-newest, and so on, stopping at 45 sends.
- **Dead devices:** a 404 or 410 status removes that device (one KV write per changed record).
- **Payload** `{ title, body, url, tag }`:
  - **url**, absolute on `https://runeonline.web.app`:
    - message: `/#/dms/<username>`, or `/#/dms/+<cid>` for groups;
    - call: `/#/dms/<username>`;
    - invite: `/#/dms`;
    - notices: `/#/friends` for friend_request; `/#/u/<username>` for follow, friend, follow_request and follow_ok; `/#/communities/<communityId>/<roomId>` for room; otherwise `/#/p/<postId>`.
  - **tag:** `chat:<cid>`, `call:<id>`, `invite:<id>`, `notice:<type>`.
  - **ttl / urgency:** ttl 45 for calls, otherwise 86400; urgency `high` for messages and calls, otherwise `normal`.
- **`SAID`** in the worker is the same text as `SAID` in app.js: `like: "liked your post"`, `comment: "wrote back"`, `follow: "started following you"`, `mention: "mentioned you"`, `quote: "quoted your post"`, `room: "wrote to you"`, `friend_request: "asked to be your friend"`, `friend: "accepted your friend request"`, `follow_request: "asked to follow you"`, `follow_ok: "approved your follow request"`. Comment it as a copy that must stay matched.

**What the routes validate:**
- **endpoint** matches `^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)/`;
- **p256dh** decodes to 65 bytes starting with `0x04`, and **auth** to 16 bytes;
- **devices:** adding an endpoint that's already there replaces it; past 5, the oldest is dropped;
- **quiet** is an array of ≤ 2000 ids matching `/^[A-Za-z0-9]{1,128}$/`;
- **types** keys are only the five, with boolean values; **showText** is a boolean.
- Bad input → 400 with a plain message.

- [ ] **Step 1: Write the failing tests** in `tests/push.test.mjs`. Use a fake env (`PUSH` = an in-memory KV with `get(key, "json")`, `put` and `delete`; `PROJECT_ID`; the VAPID vars from a generated pair), a fake `getDocument` from a map of path → doc, a recording fake `fetch` returning a status per endpoint, and an in-memory `seen`. Tests:
  - `sends a message to the other member`. Expect `sent: 1`. The payload, decrypted with the device's keys (reuse the test decrypt from Task 1, or check the call count and the recorded `ttl` and `urgency`), has title `Sam`, body = message text, url `https://runeonline.web.app/#/dms/sam`.
  - `refuses a message the caller didn't send` → all zeros, no fetch.
  - `refuses a message older than 120 seconds` (createdAt = now − 121000) → no fetch.
  - `sends each event once` (deliver twice with the same `seen`) → the second time, no fetch.
  - `message request pushes as Requests without text`. With `conv.pending` = the recipient, the body is `Sam wants to message you`. With the recipient's `types.requests = false`, nothing is sent.
  - `showText off hides the message` → body `New message from Sam`.
  - `skips a quiet sender in a group`. A 3-member group with the sender in member B's quiet list: only C gets it.
  - `likes are off by default`. A like notice to a recipient with default types → no fetch.
  - `notice url and text`. A comment notice → body `Sam wrote back`, url `/#/p/<postId>`.
  - `call pushes with ttl 45 and only while ringing`. Status `ringing` at age 10 s → sent, ttl header `45`, title `Sam is calling you`. Status `ended` → nothing. Age 46 s → nothing.
  - `drops dead devices`. The fake fetch returns 410 for one endpoint → `removed: 1`, and the KV record no longer has it.
  - `caps a big group at 45 sends`. 20 recipients × 5 devices each → exactly 45 fetches, and every recipient's newest device is among them.
  - `refuses a non-push endpoint`. `POST /push/devices` with `https://evil.example/x` → 400, KV unchanged.
  - `keeps at most 5 devices`. Adding a 6th drops the oldest.
  - `settings round trip`. PUT `{types:{likes:true}, showText:false, quiet:["abc"]}`, then GET returns the merged types and `showText:false` (`quiet` is not returned).
  - `rejects bad quiet lists` (2001 ids, or an id with `/`) → 400.
- [ ] **Step 2: Run** `node --test tests/push.test.mjs`. Expected: FAIL, the module isn't found.
- [ ] **Step 3: Implement** `getDocument` in `firebase.js` and `push.js` to the interfaces and rules above.
- [ ] **Step 4: Route it in `index.js`.**
  - Any path that equals `/push` or starts with `/push/` goes to `routePush` after `requireUser`, and **before** the `isConfigured(env)` Cloudinary check. Push must work even if media storage isn't set up.
  - If `env.PUSH` or `env.VAPID_PRIVATE` is missing, push routes answer `503 "Phone notifications aren't set up yet."`.
  - Add the push routes to the header comment.
  - The CORS preflight must allow the `content-type` header and the `PUT`/`DELETE` methods; check `corsHeaders`.
- [ ] **Step 5: Update `wrangler.toml`.** Add `[[kv_namespaces]] binding = "PUSH"` with `id = "REPLACE_AT_DEPLOY"` and a comment that `wrangler kv namespace create PUSH` gives the id. Under `[vars]` add `VAPID_SUBJECT = "https://runeonline.web.app"` and `VAPID_PUBLIC = "REPLACE_AT_DEPLOY"`, commented as public.
- [ ] **Step 6: Add a README section "Phone notifications".** It covers:
  - the KV namespace;
  - generating the pair with `node -e` using WebCrypto, the public key going in `wrangler.toml` and `config.js`;
  - the private key piped straight into `npx wrangler secret put VAPID_PRIVATE`, never printed;
  - the deploy order: worker, rules, hosting;
  - that push works only on runeonline.web.app.
- [ ] **Step 7: Run** `npm test`. Expected: all pass.
- [ ] **Step 8: Commit** `git add worker/src/push.js worker/src/firebase.js worker/src/index.js worker/wrangler.toml README.md tests/push.test.mjs && git commit -m "Push: worker routes that check each event and send it once"`

---

### Task 3: Let actors read the notices they wrote

**Files:**
- Modify: `firestore.rules` (`match /notifications/{nid}`)

**Interfaces:**
- Produces: the worker (Task 2) can read `notifications/<nid>` with the actor's token.

- [ ] **Step 1: Write the RED probe.** In the emulator (Local test setup), seed a notice `{type:"follow", actorId:A, recipientId:B, read:false, createdAt:<now>}` past the rules. As A, `getDoc` it → expect allowed. Run it against the current rules: Expected: DENIED for A (RED).
- [ ] **Step 2: Change the rule.** `allow read: if signedIn() && (resource.data.recipientId == uid() || resource.data.actorId == uid());`, with a one-line comment that the actor already knows what they did, and the push service reads it with their token.
- [ ] **Step 3: Re-run in a fresh page:**
  - A reads → allowed;
  - B reads → allowed;
  - a third account C reads → denied;
  - A's query `where("recipientId","==",A)` still only returns A's own notices;
  - B's Notifications page still loads.

  Expected: all five as stated.
- [ ] **Step 4: Commit** `git add firestore.rules && git commit -m "Rules: people can read the notifications they caused"`

---

### Task 4: Popups in the app

**Files:**
- Create: `popups.js`
- Modify: `app.js` (listeners, `SAID`/`PERSONAL`/link moved to module scope, Settings), `index.html` (popup container), `styles.css`

**Interfaces:**
- Produces:
  - `popups.js` exports:
    - `popupsOn() -> boolean`;
    - `setPopupsOn(on: boolean)`;
    - `showPopup({ key: string, face: string /* trusted HTML from avatar() */, name: string, text: string, href: string, label: string })`.
  - `name`, `text` and `label` are plain text. `popups.js` escapes them itself; only `face` is inserted as HTML. `key` merges cards (a chat id, or a notice id). `label` is the screen-reader sentence (`New message from Sam: …`).
  - app.js module scope:
    - `SAID` and `PERSONAL` (moved out of `renderNotifications`, unchanged);
    - `noticeHref(n, actor) -> string` (the existing `link` logic);
    - `noticeLine(n, actor) -> string` (`<name> <SAID>`).
  - `newArrivals(seen, ids)` now returns the **array of new ids** (empty when there are none, or at first load). Every existing caller uses it as truthy, so change the callers to `.length`.

- [ ] **Step 1: Write the RED browser check.** Two emulator accounts A and B, B signed in on `#/home`. A sends B a message through the rules (probe). Assert a `.popup` appears in B's page within 2 s, containing A's name and the message start. Expected now: FAIL (no `.popup`).
- [ ] **Step 2: Implement `popups.js` and the container.**
  - The container is `<div id="popups" class="popups" popover="manual">` in index.html, shown with `showPopover()` so it sits above open dialogs, as `#toast` does. A separate visually hidden `<div aria-live="polite">` gets the `label`.
  - Each card is a link (`href`) with the face, the name and one line of text, plus an × button (`aria-label="Close"`, ≥ 44 px target).
  - The 3 s timer pauses on `pointerenter` and `focusin` and restarts at 3 s on `pointerleave` and `focusout`.
  - Max 3 cards. The same `key` updates the text and restarts the timer.
  - Clicking the link closes the card and navigates. Cards never take focus by themselves.
- [ ] **Step 3: Wire the listeners** in `startGlobalListeners`, using the same conditions as the chime:
  - **Conversations:** for each conversation whose newest message is new and from someone else, not hidden and not `watching`, show a popup. Key `chat:<cid>`. Text:
    - request (`isRequest(c)`): `wants to message you`;
    - group: `in <c.name>: <body>`;
    - otherwise `<body>`;
    - an empty body uses `wordless`.

    Name = the sender's display name. Load the profile first with `loadProfiles`.
  - **Notifications:** for the new ids from `newArrivals`, unless `currentRoute().section === "notifications"`: key `notice:<id>`, text `noticeLine`, href `noticeHref`.
  - **Group invites:** `invited you to a group`, href `#/dms`.
  - **Friend requests:** `asked to be your friend`, href `#/friends`.
  - **Follow requests:** `asked to follow you`, href `#/notifications`.
  - Only when `popupsOn()`.
- [ ] **Step 4: Styles.**
  - Top right (16 px from the edges) at ≥ 768 px wide; full width under the top bar below that, never over the message box.
  - Slide-in of ~180 ms ease-out, slide-out ~140 ms ease-in. `prefers-reduced-motion: reduce` means show and hide with no movement.
  - RUNE's surface and text colours, contrast ≥ 4.5:1 in light and dark, a modest radius matching the existing cards, no gradients or glow.
- [ ] **Step 5: Add the setting.** In Settings, a new `<section class="settings-section"><h2>Notifications</h2>` after Appearance, holding `<label class="check-row"><input type="checkbox" id="popups-toggle"> <strong>Popups</strong><small>New messages and notifications show for a few seconds while RUNE is open. On this device only.</small></label>`. Wire it like `sounds-toggle`.
- [ ] **Step 6: Browser checks (GREEN), each in a fresh page.** Expected: all pass.
  1. the Step 1 check passes;
  2. a muted A gives no popup;
  3. B with the A chat open and focused gives no popup;
  4. the popup is gone 3.2 s later, but still there at 5 s if hovered at 2 s;
  5. 4 quick notices from 4 people show 3 cards;
  6. 2 messages from A show 1 card with the latest text;
  7. a group message shows `in <name>:`;
  8. the Popups setting off gives no popup;
  9. 375 px and 1280 px wide, light and dark, a screenshot each: no overlap with the top bar or message box;
  10. a fresh load with existing unread items gives no popups.
- [ ] **Step 7: Run** `npm test` (unchanged, all pass), then **commit** `git add popups.js app.js index.html styles.css && git commit -m "Popups for new messages, notifications and requests"`

---

### Task 5: Push in the browser: service worker, client and Settings

**Files:**
- Create: `sw.js`, `push-client.js`
- Modify: `app.js` (Settings section, `initPush` at sign-in, the `logOut()` wrapper, account deletion), `config.js` (`vapidPublicKey`, `pushOrigin`), `firebase.json` (`/sw.js` headers), `styles.css`
- Test: `tests/push-client.test.mjs`

**Interfaces:**
- Consumes: the worker routes from Task 2.
- Produces (`push-client.js` exports):
  - `initPush({ getToken: () => Promise<string>, base: string, vapidKey: string, origin: string })`.
  - `pushState() -> Promise<"on"|"off"|"ios-install"|"unsupported"|"blocked"|"other-host">`:
    - `other-host` when `location.origin !== origin`;
    - `ios-install` on iPhone/iPad (`/iPad|iPhone|iPod/` or Mac with touch) when not `navigator.standalone` and not `matchMedia("(display-mode: standalone)")`;
    - `unsupported` without `serviceWorker`/`PushManager`;
    - `blocked` when `Notification.permission === "denied"`;
    - otherwise `on` or `off` by whether a subscription exists.
  - `turnOnPush() -> Promise<void>`: asks permission, `register("/sw.js")`, subscribes (`userVisibleOnly:true`, `applicationServerKey` from `vapidKey`), `POST /push/devices`, remembers the endpoint in `localStorage` `rune-push-endpoint`. Errors come out as `Error` objects with a plain `message`.
  - `turnOffPush() -> Promise<void>`: `DELETE /push/devices`, then unsubscribe.
  - `loadPushSettings() -> Promise<{types, showText}>` and `savePushSettings(partial) -> Promise<{types, showText}>`.
  - `syncQuiet(ids: string[], force = false) -> Promise<void>`: sends only when the SHA-256 of the sorted list differs from `localStorage` `rune-push-quiet`, or when `force`. Only while push is on.
  - `resyncDevice() -> Promise<void>`: on each sign-in, if subscribed and the endpoint differs from `rune-push-endpoint`, re-POST it. This covers `pushsubscriptionchange`.
  - `forgetDevice() -> Promise<void>`: never throws, gives up after 3 s. It tries `DELETE /push/devices`, then **always** unsubscribes locally and clears the two localStorage keys.
  - `announce(event)` and the throttle belong to Task 6.
- `sw.js`:
  - **`push`:** parses `{title, body, url, tag}`. If a focused, visible RUNE client exists and the browser isn't Safari (`/AppleWebKit/` without `/Chrome|CriOS|Edg|OPR|Firefox|FxiOS/` in `navigator.userAgent`), it shows nothing. Otherwise `showNotification(title, { body, tag, renotify: true, icon: "/icon.svg", data: { url } })`.
  - **`notificationclick`:** focuses an open RUNE client and navigates it to `data.url`, or `clients.openWindow(data.url)`.
  - **`pushsubscriptionchange`:** re-subscribes with the old subscription's `applicationServerKey`. The page re-registers it through `resyncDevice` on the next sign-in, because the service worker has no sign-in token. (Ruling: the spec said the service worker sends it; it can't authenticate.)
  - No caching and no `fetch` handler.

- [ ] **Step 1: Write the failing tests** in `tests/push-client.test.mjs`, with stubbed globals (`fetch`, `localStorage`, `navigator`, `location`, `matchMedia`):
  - `pushState says other-host off the push site`;
  - `pushState says ios-install on an iPhone browser tab`;
  - `syncQuiet sends only on change` (the same list twice → one fetch; a changed list → a second);
  - `forgetDevice unsubscribes even when the worker is unreachable` (`fetch` rejects → `unsubscribe` still called, keys cleared, no throw);
  - `resyncDevice re-registers a changed endpoint` (stored `old`, current `new` → one POST with `new`).
- [ ] **Step 2: Run** `node --test tests/push-client.test.mjs`. Expected: FAIL, the module isn't found.
- [ ] **Step 3: Implement `push-client.js` and `sw.js`.** In `firebase.json`, add a header rule for `/sw.js` with `Cache-Control: no-cache`, and check the CSP still allows it (`worker-src 'self'`). In `config.js`, add `vapidPublicKey: ""` and `pushOrigin: "https://runeonline.web.app"`. An empty key makes `pushState()` return `unsupported` with no network calls, until deploy fills it in.
- [ ] **Step 4: Fill in the Settings → Notifications section (from Task 4).** Under Popups, render by `pushState()`:
  - `off` / `on`: a "Phone notifications" checkbox. When `on`, also show the five type checkboxes (labels: Messages and calls, Replies and mentions, Requests, Follows, Likes), each with a short `<small>`, plus "Show message text". Changes save with `savePushSettings` and show a toast on failure.
  - `ios-install`: `<p>` steps: "On iPhone and iPad, phone notifications work once RUNE is on your Home Screen: tap Share, then Add to Home Screen, open RUNE from there, and turn this on."
  - `blocked`: "Notifications are blocked for RUNE in this browser. Allow them in the browser's site settings, then come back."
  - `unsupported`: "This browser can't show phone notifications."
  - `other-host`: "Phone notifications work at runeonline.web.app."

  No dead switch in any state.
- [ ] **Step 5: Wire the app.**
  - After a successful sign-in, call `initPush({ getToken: () => fb.auth.currentUser.getIdToken(), base: mediaBase, vapidKey: cfg.vapidPublicKey, origin: cfg.pushOrigin })`, then `resyncDevice()` and `syncQuiet([...blocked, ...muted])`.
  - Blocking, unblocking, muting or unmuting calls `syncQuiet([...blocked, ...muted], true)`.
  - Add `async function logOut()`: `await forgetDevice()`, then `fb.signOut(fb.auth)`. Use it at **every** user sign-out (the Settings logout button and any other `signOut` that a person triggers). Leave the failed-profile-load sign-out at app.js ~576 calling `forgetDevice()` without waiting.
  - In `deleteAccount`, before the auth user is deleted, call `DELETE /push/all` through a small helper that ignores failure.
- [ ] **Step 6: Run** `npm test`. Expected: all pass.
- [ ] **Step 7: Browser check (emulator, 127.0.0.1).**
  - `pushState()` there returns `other-host`, and Settings shows that sentence.
  - With `pushOrigin` temporarily set to `http://127.0.0.1:8012` and a key filled in **only in the scratchpad copy**, the Phone notifications checkbox shows. Real subscribing isn't expected to work against a local worker.
  - Settings looks right at 375 px and 1280 px.
- [ ] **Step 8: Commit** `git add sw.js push-client.js app.js config.js firebase.json styles.css tests/push-client.test.mjs && git commit -m "Push: service worker, device sign-up and Settings"`

---

### Task 6: Announce events, plus Privacy, Updates and README copy

**Files:**
- Modify: `push-client.js` (`announce`), `app.js` (call sites), `communities.js` (room notice), `calls.js` (call start), `pages.js` (Privacy line, UPDATES entry), `app.js` `LATEST_UPDATE`
- Test: `tests/push-client.test.mjs` (add)

**Interfaces:**
- Produces: `announce(event: {kind:"message", cid, mid} | {kind:"notice", nid} | {kind:"invite", id} | {kind:"call", id}) -> void`. It's fire-and-forget: it POSTs `/push` with the token, never throws, and never delays the caller. For `message`, at most one call per `cid` every 20 s; a call inside the window is held and sent when the window ends, with the **latest** `mid`.

- [ ] **Step 1: Write the failing tests** (fake timers via an injected clock or `setTimeout` stub):
  - `a burst of messages gives one call now and one trailing`. 10 announces for one cid within 5 s → 1 fetch at once, 1 more at 20 s carrying the 10th `mid`, none after.
  - `different chats aren't throttled together`.
  - `notices are never throttled` (3 notices → 3 fetches).
  - `announce swallows errors` (`fetch` rejects → no throw, no unhandled rejection).
- [ ] **Step 2: Run** them. Expected: FAIL.
- [ ] **Step 3: Implement `announce`.**
- [ ] **Step 4: Call it after each successful write, and only when the notice or message was actually written.** Skip the paths that retried without the notice.
  - `sendMessage`, `sendGroupMessage`: `{kind:"message", cid, mid: msgRef.id}`.
  - Comment notice (app.js ~4184), mention/quote `send` (~4253, after `setDoc` resolves), like (~4348, when `withNotice`), follow (~4584), follow request (~4550), follow ok (~4683), `doFriend` `commit` (when written with the notice): `{kind:"notice", nid}`.
  - Room notice in `communities.js` (~602): `{kind:"notice", nid}`.
  - Group invite (`setDoc` at app.js ~3756): `{kind:"invite", id: \`${cid}_${person.id}\`}`.
  - Call start in `calls.js` (after the batch at ~186 commits): `{kind:"call", id: ref.id}`.

  `communities.js` and `calls.js` import `announce` from `./push-client.js`.
- [ ] **Step 5: Copy.**
  - **Privacy page** (pages.js), next to the other "what RUNE keeps" lines: "If you turn on phone notifications, RUNE's notification service keeps your device's push address and your notification choices, including who you've blocked or muted so they never reach you. They're removed when you turn it off, log out on that device, or delete your account. Message text travels to your phone through your browser maker's push service, encrypted."
  - **UPDATES entry** `2026-12-20-b` and `LATEST_UPDATE = { id: "2026-12-20-b", date: "2026-12-20", title: "Popups and phone notifications" }`, in the style of the existing entries: what's new (popups for 3 seconds; phone notifications in Settings, with the iPhone Home Screen note; calls ring your phone; likes off by default).
- [ ] **Step 6: Run** `npm test`. Expected: all pass.
- [ ] **Step 7: Browser check (emulator).** With the worker URL pointed at a recording stub (or `fetch` observed in the page), sending a message, a reply, a like, a friend request, a group invite and starting a call each issue exactly one `/push` call with the right body. Two quick messages to one chat issue one call now and one 20 s later.
- [ ] **Step 8: Commit** `git add push-client.js app.js communities.js calls.js pages.js tests/push-client.test.mjs && git commit -m "Push: send an event after each message, notice, invite and call; privacy and updates copy"`

---

## Deploy (only on the user's explicit yes; not part of any task)

1. `npx wrangler kv namespace create PUSH`, then put the id in `wrangler.toml`.
2. Generate the VAPID pair with a script that writes the public key into `wrangler.toml` and `config.js`, and pipes the private key straight into `npx wrangler secret put VAPID_PRIVATE`. Nothing is echoed.
3. `npx wrangler deploy` (worker), then `firebase deploy --only firestore:rules`, then `firebase deploy --only hosting:runeonline`.
4. Real push end to end on the user's phone. Automation can't receive real pushes; say so.
