# Idle Miner Game Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A private idle mining game at `#/mine`: shards in 8 rarities, coins, workers, gear, pet eggs, and mining while away, saved with the account.

**Architecture:** All game maths lives in `mine-math.js`, which is pure (no imports, no DOM, no clock) and tested with `node --test`. The page lives in `mine.js`, imported by app.js only when `#/mine` opens (like `pages.js`). It holds the state in memory, mines live once a second, and saves to `mines/{uid}`. Every save writes `at` as the server's time, so time away is the difference between two server times.

**Tech Stack:** Vanilla JS ES modules, Firebase JS SDK 13.4.0 (Firestore, memory cache), Firestore rules, Node 24 `node:test` for the maths.

**Spec:** `docs/superpowers/specs/2026-12-20-idle-miner-design.md`

## Global Constraints

- No build step. No new runtime dependencies. Product rules apply: no dead buttons, no emoji icons, nothing that pretends to work.
- Design bans: no purple/blue gradients, gradient text, glow blobs, glassmorphism, emoji as icons, generic 3-column cards, excessive rounding, colored left borders, random pills, fade-up animations, generic centered heroes. Icons and pet drawings are straight strokes only (SVG `M L H V Z` commands, no curves).
- Rarity ids, in order (index `t` = 0…7): `common`, `uncommon`, `rare`, `epic`, `superEpic`, `legendary`, `mythical`, `void`. Names: Common, Uncommon, Rare, Epic, Super epic, Legendary, Mythical, Void.
- Base odds (%): 70, 20, 7, 2.2, 0.6, 0.15, 0.04, 0.01. Shard prices (coins): 1, 3, 10, 40, 150, 600, 2500, 12000.
- Luck: weight = base × (1 + L)^t, then scaled to sum to 1. L = lamp × 0.05 + Σ petLuck[t] × petLevel. Pet luck: 0.01, 0.02, 0.04, 0.07, 0.11, 0.16, 0.23, 0.35.
- One dig per worker every 10 s × speed. Speed = 1 + 0.25 × pickaxe level. Start: 1 worker, 0 coins, gear 0, no pets.
- Hire cost = ceil(50 × 1.15^n), n = workers hired so far (workers − 1). Max 200 workers.
- Gear cost = ceil(base × growth^level): pick 100 × 1.6^l (max 50), lamp 250 × 1.8^l (max 30), cart 500 × 2.5^l (max 8). Away limit = (8 + 2 × cart) hours.
- Pets: Mole, Beetle, Bat, Fox, Owl, Wolf, Drake, Wisp (common → void). Max level 10. A hatch at level 10 gives 10 × that rarity's shard price in coins.
- Eggs: `plain` "Plain egg" 500: 60, 25, 10, 4, 0.8, 0.17, 0.025, 0.005. `bright` "Bright egg" 5000: 20, 30, 25, 15, 6.5, 2.5, 0.8, 0.2. `deep` "Deep egg" 50000: 0, 10, 25, 30, 20, 10, 4, 1.
- Every count and coin total is a whole number from 0 to 1e15 (`MAX`). The game clamps at `MAX`, so Firestore always gets safe integers.
- Firestore: `mines/{uid}`, keys exactly `v, coins, shards, workers, gear, pets, at, started`. Owner only. `at == request.time` on every write. `started` is set on create and never changes.
- The page needs a connection to open. Nothing about the game is kept on the device.
- Game actions don't call `checkMayAct()`: suspended accounts can play.
- Nothing from the game appears outside `#/mine`. There are no notifications, badges or streaks.
- Nothing is deployed by this plan. Deploys wait for the owner's yes.

## Testing setup (all tasks)

- **Maths:** `npm test` runs `node --test tests/`. A root `package.json` with `"type": "module"` lets Node import the site's `.js` files as modules. Hosting must ignore `package.json`, `tests/**` and `docs/**`; `docs/` is deployed today, which is a leak this plan closes.
- **Rules and page:** the emulator copy, as on 2026-12-19:
  - `firebase emulators:start --only auth,firestore --project demo-rune` (background).
  - `sh <SP>/sync.sh`, then copy `firestore.rules` and the new `.js` files into `<SP>/runefb` by hand if `sync.sh` doesn't.
  - `python <SP>/serve_csp.py <SP>/runefb firebase.json` serves the copy on http://127.0.0.1:8012.
  - Probes use `probe.mjs?v=2` (`wipe`, `seed`, `person`, `expect`, `results`). `seed` writes past the rules, which is how a mine with an old `at` is made. Run probes from http://127.0.0.1:8012/icon.svg and poll `window.__r`. UI checks sign in with `ui.mjs` `signIn(name)`.
  - `<SP>` = `C:/Users/munch/AppData/Local/Temp/claude/36d238a5f017dd64/e5d24c65-7307-47d0-90b4-fd5fd7f5ebd0/scratchpad`.

## Review Focus

1. **Live counts updating while someone uses the keyboard or a screen reader.** Focus stays on the focused button, and nothing is announced every second. Test in Task 3, step 5.
2. **Pressing Hire or Buy several times quickly** with coins for only some of them. Only the affordable ones happen, and coins never go below 0. Test in Task 3, step 5.
3. **A device clock set hours ahead.** No extra mining. Test in Task 3, step 5.
4. **Coins or counts near `MAX`.** A sale or catch-up stays at or below `MAX`, and the rules accept the save. Tests in Task 1 (step 1) and Task 2 (step 1).
5. **The connection drops with the tab hidden, then it's shown again.** Catch-up falls back to time measured on the page (`performance.now()`, which clock changes don't affect), capped by the cart, and the page doesn't hang. Test in Task 3, step 5.

---

### Task 1: The game's maths

**Files:**
- Create: `mine-math.js`, `tests/mine-math.test.mjs`, `package.json`
- Modify: `firebase.json` (hosting `ignore`)

**Interfaces:**
- Produces (named exports of `mine-math.js`). Every function is pure: it never changes its input and returns new objects.
  - Constants: `RARITIES: string[8]`, `NAMES: {[rarity]: string}`, `PRICES: number[8]`, `PETS: string[8]`, `EGGS: {plain|bright|deep: {name, price, odds: number[8]}}`, `GEAR: {pick|lamp|cart: {max, base, growth}}`, `MAX_WORKERS = 200`, `MAX_PET_LEVEL = 10`, `MAX = 1e15`.
  - `newMine() -> Mine` where `Mine = {v: 1, coins, shards: {[rarity]: int}, workers, gear: {pick, lamp, cart}, pets: {[rarity]: int}}`.
  - `luckOf(m) -> number`, `oddsFor(luck) -> number[8]` (fractions summing to 1), `speedOf(m) -> number`, `digsPerHour(m) -> number`, `awayLimitSeconds(m) -> int`.
  - `mineFor(m, seconds, rand = Math.random) -> {mine: Mine, found: {[rarity]: int}, seconds}`. `seconds` is clamped to `[0, awayLimitSeconds(m)]` and the clamped value is returned. For each rarity, expected `e = digs × odds[t]`; add `floor(e)`, plus 1 more if `rand() < e − floor(e)`. Call `rand` once per rarity, in rarity order.
  - `hireCost(m) -> int | null` (null at max), `gearCost(m, kind) -> int | null` (null at max).
  - `sell(m, rarity) -> {mine, coins}`, `hire(m) -> Mine | null`, `upgrade(m, kind) -> Mine | null` (null when it can't be afforded or is at max).
  - `hatch(m, eggId, rand = Math.random) -> {mine, rarity, level, coins} | null`. Draw one `rand()` and walk the egg's cumulative odds, skipping 0% buckets. `coins` is 0 unless the pet was already at level 10.
  - `formatNumber(n) -> string`: below 10,000 with commas (`"3,515"`); otherwise one decimal plus K, M, B or T (`"12.3K"`, `"4.5M"`, `"1.2B"`).

- [ ] **Step 1: Write the failing tests** in `tests/mine-math.test.mjs` (`node:test` + `node:assert/strict`), importing `../mine-math.js`:
  - `oddsFor(0)` equals the base odds / 100, sums to 1 (±1e-9).
  - `oddsFor(0.5)`: void > 0.0001, common < 0.70, sum 1.
  - `luckOf` of a mine with `gear.lamp = 2` and `pets.rare = 3` → `0.1 + 0.12 = 0.22` (±1e-9).
  - `mineFor(newMine(), 30 * 3600, () => 0.99)` returns `seconds === 28800`. The total found is between 2872 and 2880 (2880 digs, floors only).
  - The same with `() => 0` gives a total between 2880 and 2888.
  - `mineFor(newMine(), -5)` → `seconds === 0` and nothing found.
  - With cart 8: `awayLimitSeconds === 86400`.
  - `hireCost(newMine()) === 50`. After one hire: `58`. A mine with 200 workers: `hireCost === null` and `hire === null`.
  - Gear costs: `gearCost(newMine(), "pick") === 100`. Pick at 1 costs `160`. Lamp at 1 costs `450`. Cart at 8 → `null`.
  - `sell` of 3 legendary gives 1800 coins and leaves 0 legendary.
  - `sell` with coins at `MAX − 5` and 1 void gives coins `=== MAX`.
  - `hatch(m with 500 coins, "plain", () => 0)` → rarity `common`, level 1, coins left 0.
  - `hatch(m with 50000, "deep", () => 0)` → rarity `uncommon`, because the 0% common is skipped.
  - A hatch with common already at 10 → level 10, `coins === 10`, and the mine's coins rise by 10 after paying.
  - `hire`, `upgrade` and `hatch` without enough coins return `null`, and the input is unchanged (`deepEqual` against a copy).
  - `formatNumber`: 3515 → `"3,515"`; 9999 → `"9,999"`; 12345 → `"12.3K"`; 4500000 → `"4.5M"`; 1.2e9 → `"1.2B"`.
- [ ] **Step 2: Run** `npm test`. Expected: FAIL (cannot find `mine-math.js`). Before this step, create `package.json` as `{"private": true, "type": "module", "scripts": {"test": "node --test tests/"}}`.
- [ ] **Step 3: Implement `mine-math.js`** to the Interfaces above, with all numbers from Global Constraints in one table at the top. Add `"package.json"`, `"tests/**"` and `"docs/**"` to hosting `ignore` in `firebase.json`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass, 0 failed.
- [ ] **Step 5: Commit**: `git add mine-math.js tests/mine-math.test.mjs package.json firebase.json && git commit -m "Idle miner: the game's maths"`

### Task 2: Saving the mine

**Files:**
- Modify: `firestore.rules` (new `match /mines/{id}`)
- Modify: `app.js` (`deleteAccount` last batch)
- Test: `<SP>/runefb/test5.mjs` exporting `mines()`

**Interfaces:**
- Produces: the `mines/{uid}` rules that Task 3 saves against.
- The document is the `Mine` from Task 1 plus `at` (the server's time) and `started` (a timestamp).

- [ ] **Step 1: Write the failing probes** in `test5.mjs` `mines()`. Use people `ada` and `bob`, and a valid body `{...newMine(), at: serverTimestamp(), started: serverTimestamp()}`:
  1. ada creates her own mine → allowed
  2. ada reads her own → allowed
  3. bob reads ada's → denied
  4. bob writes ada's → denied
  5. ada updates with `at` = `new Date(Date.now() − 3600e3)` → denied
  6. extra key `score` → denied
  7. `coins: -1` → denied; `coins: 1.5` → denied; `coins: 1e15` → allowed; `coins: 1e15 + 1` → denied
  8. `workers: 0` → denied; `workers: 201` → denied
  9. `gear.cart: 9` → denied; `gear.pick: 51` → denied; `gear.lamp: 31` → denied
  10. `pets.void: 11` → denied
  11. `shards` missing `void` → denied
  12. `v: 2` → denied
  13. update with a changed `started` → denied
  14. ada deletes her own → allowed
- [ ] **Step 2: Run** them against the current rules. Expected: the "allowed" probes (1, 2, the 1e15 one, 14) fail, and the rest pass because the default is to deny.
- [ ] **Step 3: Implement** the `mines` rules:
  - Read and delete: if `signedIn() && uid() == id`.
  - Create and update: the same, plus:
    - the keys are exactly the 8;
    - `v == 1`;
    - an `int(x, max)` helper (`x is int && x >= 0 && x <= max`) for coins (1e15), workers (1 to 200), each gear level, each of the 8 shard counts (1e15) and each of the 8 pet levels (10);
    - `shards` and `pets` each have exactly the 8 rarity keys;
    - `gear` has exactly `pick, lamp, cart`;
    - `at == request.time`;
    - on create `started == request.time`, on update `started == resource.data.started`.
  - In `deleteAccount`'s last batch, add `last.delete(doc(db, "mines", uid))` beside `prefs`.
- [ ] **Step 4: Run** the probes. Expected: 14/14 as listed (all sub-cases). Run `test4.mjs` `prefs()` and `channels()` again. Expected: still 9/9 each.
- [ ] **Step 5: Check account deletion.** Sign in as a new test person, seed `mines/<uid>`, delete the account from Settings, then read `mines/<uid>` through the emulator. Expected: 404.
- [ ] **Step 6: Commit**: `git add firestore.rules app.js && git commit -m "Idle miner: save each mine with its account"`

### Task 3: The Mine page

**Files:**
- Create: `mine.js`
- Modify: `app.js`:
  - `ICONS.pick`;
  - route `mine`: `let mineGame = null;` and `mine: async () => (mineGame ||= await import("./mine.js")).renderMine()`;
  - add `confirmed` to the export list.
- Modify: `index.html` (sidebar item after Saved: `<button class="nav-item" title="Mine" data-page="mine" data-icon="pick"><span class="nav-text">Mine</span></button>`. Phones get it through the menu drawer.)
- Modify: `styles.css` (`.mine-*` styles and 8 rarity colours, as custom properties for the light and dark themes. Any text drawn in a rarity colour keeps contrast ≥ 4.5:1 on its background in both themes, and the rarity is always written as a word too)

**Interfaces:**
- Consumes: everything in Task 1. From app.js: `fb`, `me`, `pageHead`, `empty`, `icon`, `toast`, `confirmed`, `isNetworkError`, `pageUnsubs`, `escapeHTML`. (Add `isNetworkError` to the export list if it's missing.)
- Produces: `renderMine() -> Promise<{html, after}>`. `after` adds one cleanup function to `pageUnsubs`. The cleanup stops the timers, removes the listeners and saves once.

**Behaviour the code must have:**
- **Opening the page:**
  - If `getDoc` fails with a network error, return `empty("The mine needs a connection to open.", "Try again once you're back online.")`.
  - If there's no document, create one from `newMine()`. No card.
  - Otherwise, measure time away:
    1. `old = at`;
    2. save the loaded state (new `at`);
    3. `getDoc` and read the new `at`;
    4. `elapsed = new − old`;
    5. run `mineFor`, save again.
  - If `elapsed ≥ 60` s, show the card "While you were away (H h M m)". It lists only the rarities found ("2,380 common · 410 uncommon …") and says "Added to your shards.", with a close button (`aria-label="Close"`).
- **Live mining:** every 1 s while visible, `mineFor(state, dt)` with `dt` from `performance.now()`. Update the existing text nodes only. Don't rebuild buttons, so focus stays put.
- **Hidden tab:**
  - On hide: stop mining, note `performance.now()`, save.
  - On show: repeat the time-away steps. If they don't finish within 8 s, use `performance.now() − hiddenAt` instead (`mineFor` caps it).
- **Saving:**
  - When: straight away after each action and after a catch-up, every 30 s if something changed, and on hide and on leaving the page.
  - How: `setDoc(ref, {...state, at: serverTimestamp(), started})`, never awaited by actions.
  - If a save hasn't finished after 4 s, show the two lines from the spec under the coins: "Offline: not saved yet" and "Close this page now and anything since the last save is lost." Hide them when every save has finished.
- **Actions:** buttons have `data-mine="sell/<rarity>" | "hire" | "upgrade/<kind>" | "hatch/<egg>" | "close"`, handled by one listener on the page.
  - Each action runs the Task 1 function on the *current* state. A `null` result changes nothing.
  - Selling legendary, mythical or void goes through `confirmed(btn, "Sell all?")`.
  - Unaffordable buttons are `disabled` and still show their price: "Hire · 1,200 coins", "Upgrade · 450 coins", "Buy · 500 coins". At a maximum they read "Max level" or "200 workers is the most", disabled.
- **Hatch result:** a panel in the Pets section:
  - Normally: "You hatched a Bat (rare). It's level 2 now."
  - At level 10: "A Wolf (legendary), but yours is already level 10, so you get 6,000 coins."
  - No animation.
- **Announcements:** one visually hidden `aria-live="polite"` element. It gets the card, sale, hire, upgrade and hatch results, and never the live counts.
- **Page layout:**
  - Head: `pageHead("Mine", "Dig for shards. Your mine keeps going while you're away.")`.
  - Then: shards per hour (`formatNumber(digsPerHour(state))`, since each dig is one shard), the card, then the Shards, Workers, Gear, Pets and Shop sections, and Coins.
  - Pets are drawn as straight-stroke SVGs in their rarity's colour. Unowned pets are an outline with the pet's name and rarity.
  - Shop: each egg shows its odds as a small table.

- [ ] **Step 1: Write the failing check** (browser pane, emulator copy, signed in as `ada`). Run `location.hash = "#/mine"`, wait 2 s, then read `[document.title, $$(".mine-shard-row").length, $("[data-mine=hire]")?.disabled, $("[data-mine=hire]")?.textContent.trim()]`. Expected after: `["Mine on RUNE", 8, true, "Hire · 50 coins"]`.
- [ ] **Step 2: Run it.** Expected now: the "lost page", with no rows.
- [ ] **Step 3: Implement** `mine.js`, the app.js route, icon and export, the index.html item and the styles, to the behaviour above.
- [ ] **Step 4: Run step 1 again.** Expected: matches. Check the console for errors. Expected: only the known live-worker CORS lines.
- [ ] **Step 5: Behaviour checks** (each RED is "not built yet"):
  - **Time away:** seed ada's mine with `workers: 10` and `at` 2 h ago. Open `#/mine`. Expected: the card says "2 h 0 m" (±1 m), and the total found is 7200 to 7260 (10 × 720 digs, plus the seconds between seeding and opening). The emulator's `at` is within 5 s of now.
  - **Cart limit:** seed `at` 30 h ago with cart 0. Expected: the card says "8 h 0 m".
  - **Device clock ahead (Review Focus 3):** seed `at` 30 s ago and set `Date.now = () => realNow() + 10 * 3600e3` before opening. Expected: no card, and fewer than 20 shards found (an hour of the device's clock would be 3,600).
  - **Actions:** seed coins 2000. Hire, then upgrade the pickaxe, then buy a Plain egg. After 1 s, the emulator document shows `workers 2`, `gear.pick 1`, one pet level 1, and coins `2000 − 50 − 100 − 500 = 1350`.
  - **Quick presses (Review Focus 2):** seed coins 110 and click Hire 5 times within 200 ms. Expected: workers 3 (costs 50 + 58), coins 2, and the button is disabled.
  - **Two-step sell:** seed 1 void. One press → the button reads "Sell all?" and the void is still there. A second press → coins +12000.
  - **Focus (Review Focus 1):** focus the Hire button and wait 3 s. Expected: `document.activeElement` is the same button, and the live region's text didn't change.
  - **Offline line:** run `fb.disableNetwork(fb.db)`, then Hire. Expected within 5 s: both offline lines show. Then `fb.enableNetwork(fb.db)`. Expected within 5 s: the lines are gone, and the emulator has the hire.
  - **Open offline:** run `fb.disableNetwork(fb.db)`, leave the page and come back to `#/mine`. Expected: "The mine needs a connection to open."
  - **Hidden and offline (Review Focus 5):** seed `workers: 100`, open the page, disable the network, then fake hiding the tab (`Object.defineProperty(document, "visibilityState", {value: "hidden", configurable: true})` plus a `visibilitychange` event). Wait 5 s, fake showing it again. Expected within 10 s: mining resumes, 40 to 70 shards are added for the 5 s, and nothing throws.
  - **Phone and themes:** at 375px, Largest text, light and dark, nothing scrolls sideways (`document.documentElement.scrollWidth <= innerWidth`). Compute the contrast of each rarity-coloured text against its background in both themes. Expected: every one ≥ 4.5. Take a screenshot of each.
- [ ] **Step 6: Run** `npm test` and `test5.mjs` `mines()`. Expected: still all pass.
- [ ] **Step 7: Commit**: `git add mine.js app.js index.html styles.css && git commit -m "Idle miner: the Mine page"`

### Task 4: Tell people about it

**Files:**
- Modify: `app.js` (`LATEST_UPDATE = { id: "2026-12-20-a", date: "2026-12-20", title: "A mine of your own" }`)
- Modify: `pages.js`:
  - a new first `UPDATES` entry with id `2026-12-20-a`, with bullets for: the Mine page; shards, coins, workers, gear and eggs; mining while away; that it's private to you;
  - the Privacy stored-data list gains "your mine in the Mine game (shards, coins, workers, gear and pets), which only you can read. It's deleted with your account;".
- Modify: `README.md` (a "Mine" bullet in What works, plus the `mines` collection and `npm test`)

- [ ] **Step 1: Check** `#/updates`, `#/privacy` and the Home "what's new" note in the browser pane. Expected: none mention the mine.
- [ ] **Step 2: Make the changes above.**
- [ ] **Step 3: Check again.** Expected: the Updates entry is first, the Home note links to it, and the Privacy line is present. Run `node --check --input-type=module < app.js` and `< pages.js`. Expected: no output.
- [ ] **Step 4: Commit**: `git add app.js pages.js README.md && git commit -m "Idle miner: updates, privacy and README"`
