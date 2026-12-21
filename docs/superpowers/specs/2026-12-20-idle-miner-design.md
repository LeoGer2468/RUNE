# Idle miner game: design

Date: 2026-12-20. Status: draft for the owner's approval.

## Intent

An idle mining game inside RUNE, on its own page. You mine shards in eight
rarities, sell them for coins, and spend coins on workers, gear and pet eggs.
Everything keeps mining while you're away, and what was found is waiting when
you come back. It's something fun to do on RUNE between posts, for the owner
and their friends.

RUNE's own rules say "no gamification". The owner chose to keep that true for
the rest of RUNE by putting the game in its own corner: nothing from it shows
on profiles, posts, feeds, notifications or anywhere else.

## Goals

- A page at `#/mine`, reached from the menu, with the game on it.
- Shards in 8 rarities: common, uncommon, rare, epic, super epic, legendary,
  mythical, void.
- Coins from selling shards. Coins buy pets (as eggs), more workers, and gear
  upgrades. (Owner's words: "buying pets, more workers, upgrade gear".)
- Pets in the same 8 rarities, bought as eggs from the shop that hatch a random
  rarity. (Owner chose eggs over a fixed price list.)
- Mining continues while you're away and is added when you come back.
- The mine is saved with your account, so it's the same on every device you
  sign in on. (Owner chose this over saving on the device or running it on a
  server.)

## Non-goals

- Leaderboards, comparing, trading, gifting, or showing anything to other people.
- A server that checks the game's numbers. Nobody else sees your mine, so
  cheating only changes your own game.
- Starting over or resetting a mine (can come later if asked for).
- Sounds.

## Anti-goals (would make it a failure even if it worked)

- Real money of any kind, ads, or anything that can be bought outside the game.
- Pulling people back: no notifications, emails, badges, streaks, daily-login
  rewards or "your mine is full" nags.
- Anything from the game leaking onto profiles, feeds or the rest of RUNE.
- Hidden odds. Egg odds are shown in the shop.
- Breaking RUNE's design bans (see Constraints).

## Constraints

- Vanilla JS/HTML/CSS on Firebase, no build step. Firebase JS SDK 13.4.0, as
  app.js uses it now.
- The game's code is its own file, `mine.js`, loaded only when the Mine page
  opens (the way `pages.js` is loaded for its pages). It adds nothing to how
  the rest of RUNE loads.
- Design bans from RUNE apply: no purple/blue gradients, gradient text, glow
  blobs, glassmorphism, emoji as icons, generic 3-column cards, excessive
  rounding, colored left borders, random pills, fade-up animations, generic
  centered heroes. RUNE's own icons and drawings use straight strokes only.
- No dead buttons, nothing that pretends to work.
- Must work in the light and dark themes, with every font and text size the
  owner added on 2026-12-19, and on a 375px-wide phone at the Largest size
  without sideways scrolling.
- Firestore rules are the only server-side check; the browser computes the game.
- The firm's name is SHaRDS and "shards" is a reserved username. The game's
  shards are a different thing; the owner used the word, so it stays. Nothing
  in the game should suggest a link to the organization.

## Approaches considered

1. **Saved on the device only** (localStorage). Simplest, no database. Phone
   and laptop would have separate mines, and clearing the browser wipes it.
2. **Saved with the account (chosen).** One Firestore document per person,
   readable and writable only by them, its shape checked by the rules. The game
   runs in the browser. Follows you across devices; deleted with the account.
   Cost: open on two devices at once, the last save wins.
3. **Computed on a server.** Cheat-proof, but that only matters when players
   are compared, which they aren't. Much more work for nothing visible. Dropped.

The owner picked 2.

## How it plays

All numbers below are starting values (the builder's call, set by Claude) and
should live in one table at the top of `mine.js` so they're easy to tune.

### Mining

- Mining happens in *digs*. Each worker makes one dig every 10 seconds. You
  start with 1 worker.
- Each dig finds one shard. Its rarity is drawn from these odds, before luck:

  | Rarity     | Odds    | Sells for |
  |------------|---------|-----------|
  | Common     | 70%     | 1 coin    |
  | Uncommon   | 20%     | 3         |
  | Rare       | 7%      | 10        |
  | Epic       | 2.2%    | 40        |
  | Super epic | 0.6%    | 150       |
  | Legendary  | 0.15%   | 600       |
  | Mythical   | 0.04%   | 2,500     |
  | Void       | 0.01%   | 12,000    |

- **Luck** shifts the odds toward rarer shards. With total luck `L`, each
  rarity's weight is its base odds × `(1 + L)^t`, where `t` is its place in the
  list (common 0 … void 7). The weights are then scaled to add up to 100%.
- Over a stretch of time the game uses expected amounts, not one draw per dig:
  digs = workers × speed × seconds / 10, and each rarity gets digs × its odds.
  The whole part is added. The leftover fraction is added as one more shard
  with that fraction as its chance. That way a rare shard can still turn up in
  a short stretch, and a long time away costs no more work to compute than a
  short one.

### While the page is open

The counts go up live, updated about once a second. When the tab is hidden,
it's treated like being away (the same calculation catches it up on return).

### While you're away

- When you open the Mine page, the time since your last save is mined in one go
  and **added straight away**. The owner's words: "once you enter back like all
  shards, coins will be collected". A card at the top says how long you were
  away and what was found, with a button to close it.
- Time away is limited by the cart: 8 hours to start (see Gear).
- Time away is measured with Firebase's server clock. Changing the device's
  clock must not add time. How the builder gets the server's "now" is left to
  them. One way: the saved `at` is always written as the server's time, and on
  opening the game saves once and reads `at` back.
- If you were away less than a minute, no card is shown.

### Coins: selling

Each rarity row has a Sell button that sells all of that rarity. From
legendary up, the button asks for a second press, using RUNE's existing
two-step `confirmed()` pattern. Coins are shown as whole numbers, shortened
past 10,000 (12.3K, 4.5M, 1.2B).

### Workers

"Hire a worker" costs 50 × 1.15^n coins, where n is the number of workers
hired so far, rounded up. Maximum 200 workers.

### Gear

There are three pieces of gear, each with one job:

| Gear    | Does                                  | Cost of next level      | Max level  |
|---------|---------------------------------------|-------------------------|------------|
| Pickaxe | every worker digs faster: speed × (1 + 0.25 × level) | 100 × 1.6^level  | 50 |
| Lamp    | +0.05 luck per level                  | 250 × 1.8^level         | 30         |
| Cart    | away time: 8 h + 2 h per level        | 500 × 2.5^level         | 8 (24 h)   |

### Pets and eggs

- There are 8 pets, one per rarity: Mole (common), Beetle (uncommon), Bat
  (rare), Fox (epic), Owl (super epic), Wolf (legendary), Drake (mythical),
  Wisp (void). Each is drawn in RUNE's straight-stroke style, in its rarity's
  colour.
- Pets add luck, and rarer pets add more: 0.01, 0.02, 0.04, 0.07, 0.11, 0.16,
  0.23, 0.35 (common to void), per level.
- Hatching a pet you already have levels it up, to a maximum of level 10. A
  pet at level 10 adds 10 × its luck. Hatching a pet already at level 10 gives
  coins instead: 10 × that rarity's shard price. It says so plainly.
- The shop sells three eggs. Their odds are shown in the shop:

  | Egg         | Price  | Common | Uncommon | Rare | Epic | Super epic | Legendary | Mythical | Void  |
  |-------------|--------|--------|----------|------|------|------------|-----------|----------|-------|
  | Plain egg   | 500    | 60%    | 25%      | 10%  | 4%   | 0.8%       | 0.17%     | 0.025%   | 0.005% |
  | Bright egg  | 5,000  | 20%    | 30%      | 25%  | 15%  | 6.5%       | 2.5%      | 0.8%     | 0.2%  |
  | Deep egg    | 50,000 | 0%     | 10%      | 25%  | 30%  | 20%        | 10%       | 4%       | 1%    |

- Hatching shows which pet came out and its new level, in one plain result
  panel, with no fade-up animation. With reduced motion turned on, nothing moves.

### Total luck

L = lamp level × 0.05 + the sum of each owned pet's luck × its level.

## The page

Roughly, top to bottom (the builder lays it out in RUNE's style):

```
 Mine                                   412 shards / hour
 [ While you were away (6 h 12 m): 2,380 common · 410 uncommon · 3 epic   × ]
 Shards   one row per rarity: colour mark, name, count, [Sell]
 Workers  count, digs per hour, [Hire · cost]
 Gear     Pickaxe / Lamp / Cart: level, what it does, [Upgrade · cost]
 Pets     the 8 pets: owned ones with level, unowned ones as an outline
 Shop     the 3 eggs with price, odds, [Buy]
                                              Coins 3,515
```

- Buttons you can't afford are disabled and show the price, so nothing is a
  dead button.
- The 8 rarities each get one flat colour that reads in both themes and keeps
  text contrast at WCAG AA. Rarity is also written as a word, never shown by
  colour alone.
- Screen readers: the live counts are not announced every second. The
  away-card, a sale, a hire, an upgrade and a hatch result are announced once,
  through a polite live region.
- Menu: a "Mine" item in the sidebar with a straight-stroke pickaxe icon added
  to `ICONS`. On phones it sits wherever the sidebar's other items are reached
  (the bottom bar has no room).
- The page needs a signed-in account, like the rest of RUNE's pages.
- Suspended accounts: the game is private and harmless, so being suspended
  doesn't block it (builder: don't call `checkMayAct()` for game actions).

## Saving

- One document per person: `mines/{uid}`.
- Fields: `v` (schema version, 1), `coins`, `shards` (a map of the 8 rarities
  to counts), `workers`, `gear` (`pick`, `lamp`, `cart` levels), `pets` (a map
  of rarity to level, 0 to 10), `at` (time of the save, always written as the
  server's time), `started` (when the mine was first made).
- Rules: only the owner can read, create, update or delete it. On create and
  update, the keys must be exactly these, every number a whole number ≥ 0
  within its maximum, and `at == request.time`. The rules don't check that the
  numbers are *earned*, because nobody else sees them.
- The game saves straight away after a sale, a hire, an upgrade, a hatch or the
  away catch-up. It also saves every 30 seconds while the page is open (only if
  something changed), and once more when you leave the page or hide the tab.
- **No connection (Claude's call, after the builder check).** RUNE's Firestore
  uses the memory cache (`getFirestore()` in app.js), so nothing is readable
  offline and queued saves are lost if the tab closes.
  - Opening the Mine page needs a connection. Without one, it says so
    plainly ("The mine needs a connection to open.") instead of loading.
  - If the connection drops while the page is open, play carries on. A line
    under the coins says "Offline: not saved yet". Firestore's memory cache
    never resolves a save while offline (learned on 2026-12-19 with fonts), so
    the game must not wait on a save before carrying on.
  - Nothing is kept on the device. Mining time isn't lost, because the next
    open mines everything since the last successful save (up to the cart's
    limit). What can be lost is a sale, hire, upgrade or hatch made offline,
    if the tab closes before the connection comes back. The offline line
    says so: "Close this page now and anything since the last save is lost."
  - This keeps the server-clock guarantee whole and leaves the Cookies page
    unchanged.
- A new player's first visit creates the document: 0 coins, no shards,
  1 worker, all gear at level 0, no pets.
- Deleting an account deletes `mines/{uid}`, added to the last batch in
  `deleteAccount` beside `prefs`.

## Words around the game

- Updates page: a new entry for the game (and `LATEST_UPDATE`).
- Privacy page: the stored-data list gains the game's save, which only you can
  read and which is deleted with your account.
- README: the game in "What works", and the `mines` collection.
- Cookies page: no change; the game keeps nothing on the device.

## Left to the builder

- Exact layout, spacing, the pet drawings and the 8 rarity colours, within the
  constraints above.
- How to get the server's time for the away calculation.
- How the game's maths is split so it can be tested on its own (pure functions
  for odds, luck, costs and catch-up are the obvious split).
- Number formatting details past billions.
- Tests: rules probes on the emulator (owner only, shape, `at == request.time`,
  limits) and tests of the maths (odds add up to 100%, luck moves odds toward
  rarer shards, catch-up never goes past the cart's limit, costs grow as stated).
