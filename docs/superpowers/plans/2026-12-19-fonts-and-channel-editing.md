# Font Choices and Channel Editing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People pick a font and text size for RUNE on their own screen, synced to their account; admins can edit any channel's name, description and colour, including the 8 starting ones.

**Architecture:** `theme.js` (runs before first paint) applies `data-font` / `data-size` on `<html>` from localStorage and loads the chosen web font; CSS swaps `--sans` / `--read` and the root font size. A private `prefs/{uid}` Firestore document syncs the choice across devices. Starting channels get optional override documents in the existing `channels` collection; `loadChannels()` merges them over `CHANNELS`.

**Tech Stack:** Vanilla JS (ES module `app.js`, classic `theme.js`), CSS custom properties, Firebase JS SDK 13.4.0 (Firestore), Firestore rules, Google Fonts.

**Spec:** `docs/superpowers/specs/2026-12-19-fonts-and-channel-editing-design.md`

## Global Constraints

- No build step, no new dependencies. Product rules from README apply: no dead buttons, no emoji icons, nothing that pretends to work.
- Fonts (id → label → CSS stack), in this order:
  - `rune` → "RUNE" → today's `--sans` / `--read` (no override)
  - `system` → "System" → `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`
  - `book` → "Book" → `"Piazzolla", Georgia, serif` (already loaded)
  - `comic` → "Comic" → `"Comic Sans MS", "Comic Neue", cursive`
  - `hand` → "Handwritten" → `"Patrick Hand", "Segoe Print", cursive`
  - `typewriter` → "Typewriter" → `"Courier Prime", "Courier New", monospace`
  - `easy` → "Easy reading" → `"Atkinson Hyperlegible", system-ui, sans-serif`
- Every font except `rune` sets both `--sans` and `--read` (builder's call: someone who picks Easy reading wants long posts in it too).
- Sizes (id → label → root font-size): `small` → "Small" → 93.75%, `default` → "Default" → 100%, `large` → "Large" → 112.5%, `largest` → "Largest" → 125%.
- Web fonts load only for the person who picked them, from `https://fonts.googleapis.com/css2?family=<Family>:wght@400;700&display=swap` (`Patrick+Hand` has only 400: use `family=Patrick+Hand&display=swap`). The CSP already allows fonts.googleapis.com / fonts.gstatic.com; do not change firebase.json.
- localStorage keys: `rune-font`, `rune-size`. Firestore: `prefs/{uid}` with exactly `font` and `size`.
- An unknown stored value (old, tampered) means the default (`rune` / `default`), never a broken page.
- On sign-out the device keeps its choice (same as the theme).
- Starting channels can't be deleted, and no channel's address changes.
- Mod log actions `edit_channel` and `reset_channel` are admin-only.
- Nothing is deployed by this plan. Deploys wait for the owner's yes.

## Testing setup (all tasks)

- There is no unit-test runner; behaviour is tested against the Firebase emulator, as before:
  - `firebase emulators:start --only auth,firestore --project demo-rune` (background).
  - `sh <scratchpad>/sync.sh` copies the site to `<scratchpad>/runefb` pointed at the emulator.
  - `python <scratchpad>/serve_csp.py <scratchpad>/runefb firebase.json` serves it on http://127.0.0.1:8012 with the live CSP.
  - Rule probes are ES modules in `runefb/` using `probe.mjs?v=2` (`wipe`, `seed`, `person`, `expect`, `results`), imported and run from the browser pane with `javascript_tool`.
- For admin probes, create the admin with `person("ada")` first, then push a test copy of `firestore.rules` with `adminIds()` returning `[<ada's uid>]` (PUT to `http://127.0.0.1:8080/emulator/v1/projects/demo-rune:securityRules`). Push the real rules for non-admin probes.
- `<scratchpad>` = `C:/Users/munch/AppData/Local/Temp/claude/36d238a5f017dd64/e5d24c65-7307-47d0-90b4-fd5fd7f5ebd0/scratchpad`.

## Review Focus

1. **A stored font or size that isn't in the list** (localStorage edited, or a value from a later version): the page uses the defaults and Settings shows RUNE / Default checked. Test in Task 1, step 5.
2. **Saving to the account fails** (rules refuse, offline): the device keeps the choice and a toast says "Saved on this device. It couldn't be saved to your account." Test in Task 2, step 5.
3. **Largest text on a 375px-wide phone**: no sideways scrolling on Home, a post, Settings and Moderation › Channels. Test in Task 1, step 5.
4. **Resetting an edited starting channel**: the name, description and colour go back to the originals in the sidebar and channel page without a reload, and its posts stay in it. Test in Task 3, step 5.
5. **A moderator who isn't an admin, or bad input** (empty name, 41-character name, unknown colour), tries to edit a channel: the rules refuse it and the form shows a plain message. Test in Task 3, steps 1 and 5.

---

### Task 1: Font and text size on this device

**Files:**
- Modify: `theme.js` (apply before first paint and expose the helper)
- Modify: `styles.css` (font and size overrides)
- Modify: `app.js` (Settings › Appearance controls and change handler)
- Test: browser pane checks on the emulator copy

**Interfaces:**
- Produces (in `theme.js`, on `window`):
  - `window.RUNE_TYPE = { fonts: [[id, label], …], sizes: [[id, label], …] }`, in the order of Global Constraints.
  - `window.runeApplyType(font: string, size: string) -> { font: string, size: string }`: validates (unknown → default), sets `document.documentElement.dataset.font` / `.dataset.size`, adds `<link id="rune-font-css" rel="stylesheet">` for fonts that need one (replacing any earlier one; removes it for `rune`, `system`, `book`), and returns the values it applied.
- Produces (in `app.js`):
  - `typePref() -> { font, size }` reads localStorage (defaults on error).
  - `setType(font, size) -> { font, size }` writes localStorage, calls `runeApplyType`, ticks the Settings radios. Task 2 adds the account save to it.

- [ ] **Step 1: Write the failing check.** In the browser pane on http://127.0.0.1:8012, run:
  ```js
  localStorage.setItem("rune-font", "comic"); localStorage.setItem("rune-size", "largest"); location.reload();
  // after reload:
  [document.documentElement.dataset.font, document.documentElement.dataset.size,
   getComputedStyle(document.body).fontFamily.includes("Comic"),
   getComputedStyle(document.documentElement).fontSize]
  // expected: ["comic", "largest", true, "20px"]
  ```
- [ ] **Step 2: Run it.** Expected now: `[undefined, undefined, false, "16px"]`.
- [ ] **Step 3: Implement.**
  - `theme.js`: define `RUNE_TYPE` and `runeApplyType`, and call it from the existing IIFE with the stored values (inside `try`).
  - `styles.css`: one `:root[data-font="<id>"]` rule per non-`rune` font setting `--sans` and `--read`; one `:root[data-size="<id>"] { font-size: … }` per non-default size.
  - `app.js` Settings › Appearance, after the theme segmented control: a `<fieldset>` "Font" with one radio per font (`name="font"`), each label's text shown in that font's CSS stack (inline `style="font-family:…"`, allowed by the CSP's `'unsafe-inline'` style-src). Don't load the web fonts just to draw the labels: a label whose web font isn't loaded shows in its fallback (e.g. Segoe Print for Handwritten). Then a segmented "Text size" control (`name="size"`). Hint under Font: "Changes how RUNE looks on your screen only."
  - The existing `page` change listener (around `e.target.name === "theme"`) handles `name === "font"` and `name === "size"` by calling `setType`.
- [ ] **Step 4: Run the check from Step 1.** Expected: `["comic", "largest", true, "20px"]`. Then pick each font and size in Settings and confirm `dataset` updates without a reload and the font's `<link>` appears only for comic/hand/typewriter/easy.
- [ ] **Step 5: Review-focus checks.**
  - `localStorage.setItem("rune-font","wingdings"); localStorage.setItem("rune-size","huge"); location.reload()` → `dataset.font === "rune"`, `dataset.size === "default"`, Settings shows RUNE and Default checked, no console errors.
  - `resize_window` to 375×812 with Largest: on Home, a post page, Settings and Moderation › Channels, `document.documentElement.scrollWidth <= innerWidth`. Fix any overflow found. Reset the window to desktop afterwards.
  - Console shows no CSP errors for any font.
- [ ] **Step 6: Commit.**
  ```bash
  git add -- theme.js styles.css app.js
  git commit -m "Font and text size settings" -- theme.js styles.css app.js
  ```

### Task 2: Sync the choice to the account

**Files:**
- Modify: `firestore.rules` (new `prefs/{id}` match)
- Modify: `app.js` (`loadPrefs`, account save in `setType`, delete on account deletion)
- Test: `<scratchpad>/runefb/test4.mjs` (new), export `prefs()`

**Interfaces:**
- Consumes: `setType`, `typePref`, `runeApplyType`, `RUNE_TYPE` from Task 1.
- Produces: `loadPrefs() -> Promise<void>` (added to the sign-in `Promise.all` next to `loadChannels()` around app.js:491).

- [ ] **Step 1: Write the failing probes** in `test4.mjs` → `export async function prefs()`:
  ```js
  // alice and bob from person(); real rules pushed
  expect("own prefs: write", true, () => setDoc(doc(alice.db,"prefs",alice.id), { font:"comic", size:"large" }));
  expect("own prefs: read", true, () => getDoc(doc(alice.db,"prefs",alice.id)));
  expect("someone else's prefs: read", false, () => getDoc(doc(bob.db,"prefs",alice.id)));
  expect("someone else's prefs: write", false, () => setDoc(doc(bob.db,"prefs",alice.id), { font:"rune", size:"default" }));
  expect("unknown font", false, () => setDoc(doc(alice.db,"prefs",alice.id), { font:"wingdings", size:"default" }));
  expect("unknown size", false, () => setDoc(doc(alice.db,"prefs",alice.id), { font:"rune", size:"huge" }));
  expect("extra field", false, () => setDoc(doc(alice.db,"prefs",alice.id), { font:"rune", size:"default", theme:"dark" }));
  expect("missing size", false, () => setDoc(doc(alice.db,"prefs",alice.id), { font:"rune" }));
  expect("own prefs: delete", true, () => deleteDoc(doc(alice.db,"prefs",alice.id)));
  ```
- [ ] **Step 2: Run** via `javascript_tool` (`(await import("/test4.mjs")).prefs()`). Expected: the three "allowed" probes (own write, read, delete) FAIL, since there's no `prefs` match yet; the six denials PASS.
- [ ] **Step 3: Implement.**
  - Rules: `match /prefs/{id}`: read and delete if `signedIn() && uid() == id`; create and update if that and `keys().hasOnly(['font','size']) && keys().hasAll(['font','size'])`, `font in [the 7 ids]`, `size in [the 4 ids]`.
  - `loadPrefs()`: read `prefs/{me.id}`; if it exists, `setType` its values locally (no write back). If it doesn't exist and the device has a non-default choice, save the device choice to the account. Errors are logged, never shown.
  - `setType` gains an account save when signed in: `setDoc(prefs/{me.id}, { font, size })`; on failure, toast "Saved on this device. It couldn't be saved to your account."
  - `deleteAccount`: add `last.delete(doc(db, "prefs", uid))` to the final batch (app.js ~3120).
- [ ] **Step 4: Run the probes.** Expected: 9/9 PASS. Then in the UI: sign in as alice, pick Typewriter + Large, `localStorage.clear()`, reload, sign in → Typewriter + Large come back.
- [ ] **Step 5: Review-focus check.** Push a rules copy whose `prefs` match denies writes, pick a font: the font still changes on screen, the toast above appears, and the choice survives a reload. Push the real rules back.
- [ ] **Step 6: Commit.**
  ```bash
  git add -- firestore.rules app.js
  git commit -m "Keep font and text size with the account" -- firestore.rules app.js
  ```

### Task 3: Admins edit and reset channels

**Files:**
- Modify: `firestore.rules` (`channels/{id}` allows starting ids; mod log actions)
- Modify: `app.js` (`loadChannels`, admin Channels tab, `editChannel`, `resetChannel`, log labels)
- Test: `<scratchpad>/runefb/test4.mjs`, export `channels()`

**Interfaces:**
- Produces in `app.js`:
  - Channel objects gain `edited: boolean` (a starting channel with an override document). `custom` keeps its meaning.
  - `editChannel(form: HTMLFormElement) -> Promise<void>`, registered as form id `admin-edit-channel` in the admin form map (app.js ~3999). The form carries `data-channel="<id>"` and fields `name`, `description`, `dye`.
  - `data-admin="editChannel/<id>"` opens that channel's edit form in place (module state `editingChannel: string | null`; one open at a time). `data-admin="resetChannel/<id>"` resets, using the existing `confirmed(btn, "Put it back as it was?")` pattern next to `removeChannel` (app.js ~5110).
  - Log labels (app.js ~4980): `edit_channel: "Edited a channel"`, `reset_channel: "Reset a channel"`.

- [ ] **Step 1: Write the failing probes** in `test4.mjs` → `export async function channels()` (ada is admin via the rules copy; mo is a moderator seeded in `moderators/{mo.id}`):
  ```js
  const full = (o={}) => ({ name:"Photos", description:"Pictures.", dye:"moss", createdBy:ada.id, createdAt:serverTimestamp(), ...o });
  expect("admin edits a starting channel", true, () => setDoc(doc(ada.db,"channels","photography"), full()));
  expect("admin edits it again", true, () => updateDoc(doc(ada.db,"channels","photography"), { name:"Photo", dye:"iron" }));
  expect("admin resets it", true, () => deleteDoc(doc(ada.db,"channels","photography")));
  expect("moderator edits a channel", false, () => setDoc(doc(mo.db,"channels","photography"), full({ createdBy: mo.id })));
  expect("empty name", false, () => setDoc(doc(ada.db,"channels","art"), full({ name:"" })));
  expect("41-character name", false, () => setDoc(doc(ada.db,"channels","art"), full({ name:"x".repeat(41) })));
  expect("unknown colour", false, () => setDoc(doc(ada.db,"channels","art"), full({ dye:"neon" })));
  expect("log edit_channel as admin", true, () => setDoc(doc(ada.db,"modActions","a1"), log(ada,"edit_channel")));
  expect("log reset_channel as moderator", false, () => setDoc(doc(mo.db,"modActions","a2"), log(mo,"reset_channel")));
  // log(p, action) = { modId:p.id, action, targetId:"art", targetUid:"", postId:"", reportId:"", reason:"Edited #/c/art", at:serverTimestamp() }
  ```
- [ ] **Step 2: Run.** Expected: "admin edits a starting channel", "admin edits it again" and "log edit_channel as admin" FAIL; the rest PASS ("admin resets it" already passes, since admins could always delete channel documents).
- [ ] **Step 3: Implement.**
  - Rules: drop `&& !(id in channelIds())` from channel create/update; add `'edit_channel', 'reset_channel'` to both action lists in `modActions`.
  - `loadChannels()`: documents whose id is in `CHANNELS` override that channel's `name`, `description`, `dye` (each validated as today, falling back to the original) and set `edited: true`; other valid documents stay `custom: true`.
  - Admin Channels tab: list every channel (starting and custom, sorted by name). Each card: tile, link, members, then buttons **Edit**; **Reset** if `edited`; **Delete** if `custom`. Edit replaces the card body with a form like "Open a channel" but without the address field, prefilled, with Save and Cancel. Cancel clears `editingChannel`.
  - `editChannel`: same checks as `addChannel` (name required, ≤40; description ≤200; dye in `DYES`); "Nothing changed." if nothing did. One batch: `logAction(batch, "edit_channel", { targetId: id, targetUid: "", reason: \`Edited #/c/${id}\` })` plus `set` of the full document when none exists (starting channel, first edit) or `update` of the three fields. Then `loadChannels()`, clear `editingChannel`, `toast(\`${name} saved\`)`, re-render (sidebar included).
  - `resetChannel`: one batch, `logAction(…"reset_channel"…, reason \`Reset #/c/${id}\`)` plus delete of `channels/{id}`. Then `loadChannels()`, toast "Back to how it was", re-render.
- [ ] **Step 4: Run the probes.** Expected: 9/9 PASS.
- [ ] **Step 5: UI and review-focus checks** (signed in as ada with the admin rules copy):
  - Edit Photography → name "Photos", colour moss: the sidebar, `#/c/photography` heading and Moderation › Channels show it without a reload; Moderation › Log shows "Edited a channel".
  - Reset it: original name, description and colour come back without a reload; a post seeded in `photography` still shows in that channel.
  - Submit the edit form with an empty name and with an unknown dye (edited in the DOM): a plain Notice, nothing saved.
  - Starting channels show no Delete button; custom channels show Edit and Delete.
- [ ] **Step 6: Commit.**
  ```bash
  git add -- firestore.rules app.js
  git commit -m "Admins can edit and reset channels" -- firestore.rules app.js
  ```

### Task 4: Tell people about it

**Files:**
- Modify: `app.js` (`LATEST_UPDATE`)
- Modify: `pages.js` (`UPDATES`, Privacy and Cookie pages, `UPDATED`)
- Modify: `README.md`

- [ ] **Step 1: Update the text.**
  - `LATEST_UPDATE = { id: "2026-12-19-c", date: "2026-12-19", title: "Fonts, text size and channel editing" }`, and a matching first entry in `UPDATES` (bullets: seven fonts including Comic and Easy reading; four text sizes; saved with your account; admins can edit channels).
  - Privacy page: a line on the `prefs` document (font and size, private to you, deleted with your account) and that a chosen web font loads from Google Fonts.
  - Cookie page table: rows for `rune-font` and `rune-size` ("Remembers your font" / "Remembers your text size").
  - README: Settings section mentions font and size; the channels note says admins can edit starting channels (override documents) and reset them.
- [ ] **Step 2: Check.** `node --check --input-type=module < app.js` and `< pages.js` pass; on the emulator copy, `#/updates` shows the new entry first, the Home note appears for an older account, and the Cookie table lists both keys.
- [ ] **Step 3: Commit.**
  ```bash
  git add -- app.js pages.js README.md
  git commit -m "Updates, privacy and README for fonts and channel editing" -- app.js pages.js README.md
  ```
