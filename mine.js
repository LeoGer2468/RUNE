/* The Mine (#/mine): a private idle mining game. The maths is in mine-math.js;
   this file draws the page, mines live, catches up time away and saves to
   mines/{uid}. Time away is always measured with the server's clock: every save
   writes `at` as the server's time, so a device clock can't add mining. */

import { confirmed, currentRoute, empty, fb, icon, isNetworkError, me, pageHead, pageUnsubs, toast } from "./app.js";
import {
  EGGS, GEAR, MAX_PET_LEVEL, MAX_WORKERS, NAMES, PETS, PRICES, RARITIES,
  awayLimitSeconds, digsPerHour, formatNumber, gearCost, hatch, hire, hireCost, luckOf, mineFor, newMine, sell, speedOf, upgrade
} from "./mine-math.js";

const TICK_MS = 1000;        // live mining
const SAVE_MS = 30000;       // saves this often if something changed
const SLOW_SAVE_MS = 4000;   // a save taking longer than this shows the offline lines
const CATCH_UP_MS = 8000;    // time-away steps taking longer fall back to the page's own clock
const CARD_SECONDS = 60;     // away less than this shows no card
const ASK_FIRST = new Set(["legendary", "mythical", "void"]); // selling these takes a second press

// Openings and catch-ups still on their way, from this page or one just left or
// re-rendered. Once a time-away save has moved the server's `at`, the time it
// measured must be added and saved, or it's lost; a new opening waits for all
// of them first, so it never reads a half-done mine.
const inFlight = new Set();
function settle(work) {
  const p = work.catch((e) => { if (!isNetworkError(e)) console.error(e); });
  inFlight.add(p);
  p.finally(() => inFlight.delete(p));
  return p;
}
// The away card of the last opening, for whichever render of the page is shown:
// a render that was replaced by a newer one never shows its own.
let cardWaiting = null;
const pause = (p, ms) => within(p, ms).catch(() => {}); // waits for p, but no longer than ms

const GEAR_NAMES = { pick: "Pickaxe", lamp: "Lamp", cart: "Cart" };
// One drawing per pet (common to void), on a 24px grid, in straight strokes only.
const PET_ART = [
  "M2 17l3-5 6-3 6 1 3 3 3 2-3 2-6 1-8-1zM16 12v1M7 17l-1.5 3.5M13 18l1 3",
  "M12 5l5 4v8l-5 4-5-4V9zM12 5v16M7 11L3 9M7 15l-4 1M17 11l4-2M17 15l4 1M10 5.5L8 2M14 5.5l2-3.5",
  "M12 8l1.5-3 1 3.5L22 6l-2 9-3-1.5-2.5 4L12 15l-2.5 2.5-2.5-4L4 15 2 6l7.5 2.5 1-3.5z",
  "M5 3l4 6 3-1 3 1 4-6v9l-7 9-7-9zM9 13v1.5M15 13v1.5M12 17v1",
  "M6 3l3 3 3-1 3 1 3-3v11l-6 7-6-7zM9 9.5l2 2-2 2-2-2zM15 9.5l2 2-2 2-2-2zM12 14v2",
  "M4 3l5 6 3-1 3 1 5-6-1.5 10L12 21l-6.5-8zM9 12.5v1.5M15 12.5v1.5M12 16.5l-1.5 2M12 16.5l1.5 2",
  "M3 21l5-8-2-7 5 4 3-7 1.5 7 5.5 1-4.5 4 2.5 6-6-3.5zM14 10v1",
  "M12 2l3 7 6 3-6 3-3 7-3-7-6-3 6-3zM12 9.5v5"
];

const fmt = formatNumber;
const coinsText = (n) => `${fmt(n)} ${n === 1 ? "coin" : "coins"}`;
const lower = (r) => NAMES[r].toLowerCase();
const an = (word) => (/^[AEIOU]/.test(word) ? "An" : "A");
const short = (x) => String(Number(x.toFixed(2)));
const hoursMinutes = (s) => `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} m`;
const plain = (d) => ({ v: d.v, coins: d.coins, shards: { ...d.shards }, workers: d.workers, gear: { ...d.gear }, pets: { ...d.pets } });
// One more level of a piece of gear, to say what each level adds.
const nextLevel = (m, kind) => ({ ...m, gear: { ...m.gear, [kind]: m.gear[kind] + 1 } });
const petLuck = (rarity, level) => luckOf({ gear: { lamp: 0 }, pets: { [rarity]: level } });

function within(promise, ms) {
  let timer;
  return Promise.race([promise, new Promise((_, no) => { timer = setTimeout(() => no(new Error("deadline: the mine took too long")), ms); })])
    .finally(() => clearTimeout(timer));
}

// A read the server answered. Firestore can answer from its memory cache while
// offline, which would hide that the server's time is out of reach.
async function readFresh(ref) {
  const snap = await fb.getDoc(ref);
  if (snap.metadata.fromCache) throw new Error("offline: read from the cache");
  return snap;
}

/* ─── Drawing ─────────────────────────────────────────────────────────── */
const foundList = (found) => RARITIES.filter((r) => found[r] > 0).map((r) => `${fmt(found[r])} ${lower(r)}`).join(" · ") || "Nothing this time.";
const awayCard = (away) => `<div class="mine-card">
  <div><h2>While you were away (${hoursMinutes(away.seconds)})</h2><p>${foundList(away.found)}</p><p class="muted">Added to your shards.</p></div>
  <button class="icon-button" data-mine="close" aria-label="Close" title="Close">${icon("close")}</button></div>`;
const awaySay = (away) => `While you were away (${hoursMinutes(away.seconds)}): ${foundList(away.found)}. Added to your shards.`;

const petArt = (t) => `<svg class="mine-pet-art" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="miter" aria-hidden="true"><path d="${PET_ART[t]}"/></svg>`;
const petsHTML = (m) => RARITIES.map((r, t) => {
  const level = m.pets[r];
  return `<li class="mine-pet r-${r}${level ? "" : " unowned"}">${petArt(t)}
    <div><strong>${PETS[t]}</strong> <span class="mine-rarity">${NAMES[r]}</span>
    <small>${level ? `Level ${level} · luck +${short(petLuck(r, level))}` : "Not hatched yet"}</small></div></li>`;
}).join("");

const sellLabel = (r) => `Sell<span class="visually-hidden"> all ${lower(r)}</span>`;

function pageHTML(m) {
  const shards = RARITIES.map((r, t) => `<li class="mine-shard-row r-${r}">
      <span class="mine-chip" aria-hidden="true"></span>
      <span class="mine-name">${NAMES[r]}<small>${coinsText(PRICES[t])} each</small></span>
      <span class="mine-count" data-v="count-${r}">${fmt(m.shards[r])}</span>
      <button class="outline-button" data-mine="sell/${r}">${sellLabel(r)}</button></li>`).join("");
  const gear = Object.keys(GEAR).map((k) => `<li class="mine-row">
      <div><h3>${GEAR_NAMES[k]}</h3><p class="muted"><span data-v="level-${k}"></span> · <span data-v="does-${k}"></span></p></div>
      <button class="outline-button" data-mine="upgrade/${k}"></button></li>`).join("");
  const eggs = Object.entries(EGGS).map(([id, egg]) => `<li class="mine-egg">
      <div><h3>${egg.name}</h3><p class="muted">Hatches one pet. A pet you have goes up a level.</p>
      <button class="outline-button" data-mine="hatch/${id}"></button></div>
      <table class="mine-odds"><caption class="visually-hidden">${egg.name} odds</caption>
      ${RARITIES.map((r, t) => `<tr class="r-${r}"><th scope="row">${NAMES[r]}</th><td>${egg.odds[t]}%</td></tr>`).join("")}</table></li>`).join("");
  return `<div class="mine-page">
    ${pageHead("Mine", "Dig for shards. Your mine keeps going while you're away.", `<p class="mine-rate"><strong data-v="rate"></strong> shards an hour</p>`)}
    <div data-v="card"></div>
    <section class="mine-section" aria-labelledby="mine-shards"><h2 id="mine-shards">Shards</h2><ul class="mine-list">${shards}</ul></section>
    <section class="mine-section" aria-labelledby="mine-workers"><h2 id="mine-workers">Workers</h2>
      <div class="mine-row"><div><h3 data-v="workers"></h3><p class="muted" data-v="pace"></p></div><button class="outline-button" data-mine="hire"></button></div></section>
    <section class="mine-section" aria-labelledby="mine-gear"><h2 id="mine-gear">Gear</h2><ul class="mine-list">${gear}</ul></section>
    <section class="mine-section" aria-labelledby="mine-pets"><h2 id="mine-pets">Pets</h2>
      <p class="muted mine-luck" data-v="luck"></p>
      <ul class="mine-pets" data-v="pets">${petsHTML(m)}</ul>
      <p class="mine-hatch" data-v="hatch" hidden></p></section>
    <section class="mine-section" aria-labelledby="mine-shop"><h2 id="mine-shop">Shop</h2><ul class="mine-list">${eggs}</ul></section>
    <div class="mine-coins"><p>Coins <strong data-v="coins"></strong></p>
      <div class="mine-offline" data-v="offline" hidden><p><strong>Offline: not saved yet</strong></p><p>Close this page now and anything since the last save is lost.</p></div></div>
    <p class="visually-hidden" aria-live="polite" data-v="say"></p>
  </div>`;
}

/* ─── The page ────────────────────────────────────────────────────────── */
export async function renderMine() {
  document.title = "Mine on RUNE";
  const offlinePage = () => empty("The mine needs a connection to open.", "Try again once you're back online.");
  const ref = fb.doc(fb.db, "mines", me.id);

  let state, started;
  let dirty = false, pending = 0, el = null, alive = true; // alive: the page hasn't been left

  function save() {
    dirty = false;
    const p = fb.setDoc(ref, { ...state, at: fb.serverTimestamp(), started });
    pending++;
    const slow = setTimeout(() => { if (el) el.offline.hidden = false; }, SLOW_SAVE_MS);
    p.catch((e) => {
      console.error(e);
      if (!isNetworkError(e) && alive && currentRoute().section === "mine") toast("The mine didn't save. Reload the page to have another go.");
    }).finally(() => {
      clearTimeout(slow);
      if (--pending === 0 && el) el.offline.hidden = true;
    });
    return p;
  }

  // Seconds since oldAt by the server's clock: save now, then read the new `at` back.
  async function serverElapsed(oldAt) {
    await save();
    const newAt = (await readFresh(ref)).data()?.at;
    if (!oldAt || !newAt) throw new Error("unavailable: no server time yet");
    const s = (newAt.toMillis() - oldAt.toMillis()) / 1000;
    return Number.isFinite(s) && s > 0 ? s : 0;
  }

  function catchUp(seconds) {
    const r = mineFor(state, Number.isFinite(seconds) ? seconds : 0);
    state = r.mine;
    dirty = true;
    return seconds >= CARD_SECONDS ? r : null;
  }

  // A stored mine with no `at` or `started` is this device's own save that hasn't
  // reached the server yet: wait for it, then read again, rather than save nulls.
  async function readSettled() {
    let snap = await within(readFresh(ref), CATCH_UP_MS);
    const landed = (d) => !d || (d.at && d.started);
    if (!landed(snap.data())) {
      await within(fb.waitForPendingWrites(fb.db), CATCH_UP_MS);
      snap = await within(readFresh(ref), CATCH_UP_MS);
      if (!landed(snap.data())) throw new Error("unavailable: the last save hasn't landed");
    }
    return snap;
  }

  // Opening: load, then mine the time since the last save.
  async function open() {
    const snap = await readSettled();
    if (!snap.exists()) {
      state = newMine();
      await within(fb.setDoc(ref, { ...state, at: fb.serverTimestamp(), started: fb.serverTimestamp() }), CATCH_UP_MS);
      started = (await within(readFresh(ref), CATCH_UP_MS)).data().started;
      return;
    }
    const d = snap.data();
    state = plain(d);
    started = d.started;
    const measuring = serverElapsed(d.at);
    try {
      const away = catchUp(await within(measuring, CATCH_UP_MS));
      if (away) cardWaiting = { away, at: performance.now() };
    } catch (e) {
      // The page won't open, but the save in the steps may still land and move `at`:
      // add the time away whenever the answer comes, so it isn't lost.
      settle(measuring.then((seconds) => { catchUp(seconds); save(); }));
      throw e;
    }
    save();
  }

  // The whole opening holds the lock, after waiting for whatever held it before.
  const before = Promise.all([...inFlight]);
  const opening = (async () => { await pause(before, 3 * CATCH_UP_MS); await open(); })();
  settle(opening.catch(() => {})); // its errors are dealt with just below
  try {
    await opening;
  } catch (e) {
    if (isNetworkError(e)) return offlinePage();
    throw e;
  }

  let running = false, catching = null, unseen = null, tickTimer = 0, sayTimer = 0, last = 0, awaySince = 0;

  function say(text) {
    clearTimeout(sayTimer);
    el.say.textContent = "";
    sayTimer = setTimeout(() => { el.say.textContent = text; }, 60);
  }

  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };
  function setButton(btn, text, disabled) {
    if (text !== null && !btn.dataset.armed) setText(btn, text);
    if (btn.disabled !== disabled) btn.disabled = disabled;
  }

  // Changes text and buttons in place, so focus stays where it is.
  function update() {
    const m = state;
    RARITIES.forEach((r) => {
      setText(el[`count-${r}`], fmt(m.shards[r]));
      setButton(el.buttons[`sell/${r}`], null, m.shards[r] === 0);
    });
    setText(el.rate, fmt(digsPerHour(m)));
    setText(el.workers, `${fmt(m.workers)} ${m.workers === 1 ? "worker" : "workers"}`);
    setText(el.pace, `Each one digs a shard every ${short((3600 * m.workers) / digsPerHour(m))} s.`);
    const hc = hireCost(m);
    setButton(el.buttons.hire, hc === null ? `${MAX_WORKERS} workers is the most` : `Hire · ${coinsText(hc)}`, hc === null || m.coins < hc);
    Object.keys(GEAR).forEach((k) => {
      const cost = gearCost(m, k);
      const next = nextLevel(m, k);
      setText(el[`level-${k}`], `Level ${m.gear[k]} of ${GEAR[k].max}`);
      setText(el[`does-${k}`], {
        pick: `digs at ×${short(speedOf(m))} speed, +${short(speedOf(next) - speedOf(m))} a level`,
        lamp: `luck +${short(luckOf({ ...m, pets: {} }))}, +${short(luckOf(next) - luckOf(m))} a level`,
        cart: `mines up to ${short(awayLimitSeconds(m) / 3600)} h while you're away, +${short((awayLimitSeconds(next) - awayLimitSeconds(m)) / 3600)} h a level`
      }[k]);
      setButton(el.buttons[`upgrade/${k}`], cost === null ? "Max level" : `Upgrade · ${coinsText(cost)}`, cost === null || m.coins < cost);
    });
    setText(el.luck, `Total luck +${short(luckOf(m))}, from the lamp and your pets. Luck makes rarer shards turn up more often.`);
    Object.entries(EGGS).forEach(([id, egg]) => setButton(el.buttons[`hatch/${id}`], `Buy · ${coinsText(egg.price)}`, m.coins < egg.price));
    setText(el.coins, fmt(m.coins));
  }

  function tick() {
    const now = performance.now();
    const dt = (now - last) / 1000;
    last = now;
    if (!(dt > 0) || !Number.isFinite(dt)) return;
    const r = mineFor(state, dt);
    state = r.mine;
    if (RARITIES.some((x) => r.found[x] > 0)) { dirty = true; update(); }
  }
  function start() {
    if (running) return;
    running = true;
    last = performance.now();
    tickTimer = setInterval(tick, TICK_MS);
  }
  function stop() {
    if (!running) return;
    tick();
    running = false;
    clearInterval(tickTimer);
  }

  function showAway(r) {
    if (!r) return;
    el.card.innerHTML = awayCard(r);
    say(awaySay(r));
  }

  // Back from a hidden tab: the time-away steps again, or the page's own clock
  // (which clock changes don't affect) if the server can't be reached in time.
  // Only one runs at a time, and its time is always added and saved, even if the
  // tab was hidden again or the page left meanwhile.
  // If the hide-save landed (the stored mine has an `at`), the stored mine is
  // this one or newer from another device, so it carries on from that.
  async function resume() {
    let seconds = null, gaveUp = false;
    try {
      seconds = await within((async () => {
        const d = (await readFresh(ref)).data();
        if (gaveUp) throw new Error("deadline: gave up on the server");
        if (d?.at) state = plain(d);
        return serverElapsed(d?.at);
      })(), CATCH_UP_MS);
    } catch (e) {
      gaveUp = true;
      if (!isNetworkError(e)) console.error(e);
    }
    if (seconds === null) seconds = (performance.now() - awaySince) / 1000;
    const r = catchUp(seconds);
    save();
    if (!alive) return;
    el.pets.innerHTML = petsHTML(state);
    update();
    if (document.visibilityState === "hidden") {
      awaySince = performance.now(); // the catch-up covered the time until now
      unseen = r || unseen; // its card waits for the tab to be shown
      return;
    }
    showAway(r || unseen);
    unseen = null;
    start();
  }

  function onVisibility() {
    if (document.visibilityState === "hidden") {
      if (!running) return; // a catch-up on its way notes the time when it lands
      stop();
      awaySince = performance.now();
      save();
    } else if (!running && !catching) {
      catching = settle(resume()).finally(() => { catching = null; });
    }
  }

  // A button that just became disabled can't keep focus, so it moves to the
  // name of its row instead of dropping to the top of the page.
  function keepFocusNear(btn) {
    const target = btn.closest("li, .mine-row")?.querySelector("h3, .mine-name");
    if (!target) return;
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }

  function onClick(e) {
    const btn = e.target.closest("[data-mine]");
    if (!btn || btn.disabled) return;
    const [kind, arg] = btn.dataset.mine.split("/");
    if (kind === "close") {
      el.card.innerHTML = "";
      el.heading.focus();
      return;
    }
    if (catching) return; // an action now would move `at` while time away is being measured
    let next = null, said = "";
    if (kind === "sell" && RARITIES.includes(arg) && state.shards[arg] > 0) {
      if (ASK_FIRST.has(arg) && !confirmed(btn, "Sell all?")) return say(`Press again to sell all ${lower(arg)}.`);
      const n = state.shards[arg];
      const r = sell(state, arg);
      next = r.mine;
      if (btn.dataset.armed) { // disarm now, so a shard that turns up next takes two presses again
        delete btn.dataset.armed;
        btn.classList.remove("armed");
        btn.innerHTML = sellLabel(arg);
      }
      said = `Sold ${fmt(n)} ${lower(arg)} for ${coinsText(r.coins)}.`;
    } else if (kind === "hire") {
      next = hire(state);
      if (next) said = `Hired a worker. You have ${fmt(next.workers)} now.`;
    } else if (kind === "upgrade" && Object.hasOwn(GEAR, arg)) {
      next = upgrade(state, arg);
      if (next) said = `${GEAR_NAMES[arg]} upgraded to level ${next.gear[arg]}.`;
    } else if (kind === "hatch" && Object.hasOwn(EGGS, arg)) {
      const r = hatch(state, arg);
      if (r) {
        next = r.mine;
        const pet = PETS[RARITIES.indexOf(r.rarity)];
        said = r.coins
          ? `${an(pet)} ${pet} (${lower(r.rarity)}), but yours is already level ${MAX_PET_LEVEL}, so you get ${coinsText(r.coins)}.`
          : `You hatched ${an(pet).toLowerCase()} ${pet} (${lower(r.rarity)}). It's level ${r.level} now.`;
        el.hatch.textContent = said;
        el.hatch.hidden = false;
        el.pets.innerHTML = petsHTML(next);
      }
    }
    if (!next) return; // not affordable, or at a maximum: nothing changes
    const hadFocus = document.activeElement === btn;
    state = next;
    update();
    if (hadFocus && btn.disabled) keepFocusNear(btn);
    say(said);
    save();
  }

  return {
    html: pageHTML(state),
    after: () => {
      const root = document.querySelector("#page-content .mine-page");
      el = { buttons: {} };
      root.querySelectorAll("[data-v]").forEach((n) => { el[n.dataset.v] = n; });
      root.querySelectorAll("[data-mine]").forEach((b) => { el.buttons[b.dataset.mine] = b; });
      el.heading = root.querySelector("h1");
      el.heading.tabIndex = -1;
      if (pending) setTimeout(() => { if (pending) el.offline.hidden = false; }, SLOW_SAVE_MS);
      update();
      const waiting = cardWaiting;
      cardWaiting = null;
      if (waiting && performance.now() - waiting.at < 60000) showAway(waiting.away);
      root.addEventListener("click", onClick);
      document.addEventListener("visibilitychange", onVisibility);
      const saver = setInterval(() => { if (dirty) save(); }, SAVE_MS);
      if (document.visibilityState === "hidden") awaySince = performance.now();
      else start();
      pageUnsubs.push(() => {
        alive = false;
        stop();
        clearInterval(saver);
        clearTimeout(sayTimer);
        root.removeEventListener("click", onClick);
        document.removeEventListener("visibilitychange", onVisibility);
        if (!catching) save(); // a catch-up on its way saves when it lands
      });
    }
  };
}
