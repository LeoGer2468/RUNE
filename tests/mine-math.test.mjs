import test from "node:test";
import assert from "node:assert/strict";
import {
  RARITIES, PRICES, newMine, luckOf, oddsFor, awayLimitSeconds, mineFor,
  hireCost, gearCost, sell, hire, upgrade, hatch, formatNumber, MAX,
} from "../mine-math.js";

const BASE = [70, 20, 7, 2.2, 0.6, 0.15, 0.04, 0.01];
const sum = (a) => a.reduce((x, y) => x + y, 0);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);
const total = (o) => sum(Object.values(o));
const copy = (m) => JSON.parse(JSON.stringify(m));
const withCoins = (n) => ({ ...newMine(), coins: n });

test("oddsFor(0) is the base odds", () => {
  const o = oddsFor(0);
  o.forEach((p, i) => near(p, BASE[i] / 100));
  near(sum(o), 1);
});

test("oddsFor(0.5) shifts weight to rarer shards", () => {
  const o = oddsFor(0.5);
  assert.ok(o[7] > 0.0001);
  assert.ok(o[0] < 0.7);
  near(sum(o), 1);
});

test("luckOf adds lamp and pets", () => {
  const m = newMine();
  m.gear.lamp = 2;
  m.pets.rare = 3;
  near(luckOf(m), 0.22);
});

test("mineFor clamps to the away limit", () => {
  const hi = mineFor(newMine(), 30 * 3600, () => 0.99);
  assert.equal(hi.seconds, 28800);
  assert.ok(total(hi.found) >= 2872 && total(hi.found) <= 2880);
  const lo = mineFor(newMine(), 30 * 3600, () => 0);
  assert.ok(total(lo.found) >= 2880 && total(lo.found) <= 2888);
  assert.equal(hi.mine.shards.common, hi.found.common);
});

test("mineFor with negative time finds nothing", () => {
  const r = mineFor(newMine(), -5);
  assert.equal(r.seconds, 0);
  assert.equal(total(r.found), 0);
});

test("mineFor stays at or below MAX and doesn't change its input", () => {
  const m = newMine();
  m.shards.common = MAX - 1;
  const before = copy(m);
  const r = mineFor(m, 3600, () => 0);
  assert.equal(r.mine.shards.common, MAX);
  assert.deepEqual(m, before);
});

test("awayLimitSeconds grows with the cart", () => {
  const m = newMine();
  assert.equal(awayLimitSeconds(m), 28800);
  m.gear.cart = 8;
  assert.equal(awayLimitSeconds(m), 86400);
});

test("hire costs", () => {
  assert.equal(hireCost(newMine()), 50);
  const m = hire(withCoins(50));
  assert.equal(m.workers, 2);
  assert.equal(m.coins, 0);
  assert.equal(hireCost(m), 58);
  const full = { ...newMine(), workers: 200, coins: MAX };
  assert.equal(hireCost(full), null);
  assert.equal(hire(full), null);
});

test("gear costs", () => {
  const m = newMine();
  assert.equal(gearCost(m, "pick"), 100);
  m.gear.pick = 1;
  assert.equal(gearCost(m, "pick"), 160);
  const l = newMine();
  l.gear.lamp = 1;
  assert.equal(gearCost(l, "lamp"), 450);
  const c = newMine();
  c.gear.cart = 8;
  assert.equal(gearCost(c, "cart"), null);
});

test("upgrade pays and levels", () => {
  const m = upgrade(withCoins(130), "pick");
  assert.equal(m.gear.pick, 1);
  assert.equal(m.coins, 30);
});

test("sell", () => {
  const m = newMine();
  m.shards.legendary = 3;
  const r = sell(m, "legendary");
  assert.equal(r.coins, 1800);
  assert.equal(r.mine.coins, 1800);
  assert.equal(r.mine.shards.legendary, 0);
  assert.equal(m.shards.legendary, 3);
});

test("sell clamps coins at MAX", () => {
  const m = withCoins(MAX - 5);
  m.shards.void = 1;
  assert.equal(sell(m, "void").mine.coins, MAX);
});

test("hatch", () => {
  const r = hatch(withCoins(500), "plain", () => 0);
  assert.equal(r.rarity, "common");
  assert.equal(r.level, 1);
  assert.equal(r.coins, 0);
  assert.equal(r.mine.coins, 0);
  assert.equal(r.mine.pets.common, 1);
});

test("hatch skips 0% buckets", () => {
  assert.equal(hatch(withCoins(50000), "deep", () => 0).rarity, "uncommon");
});

test("hatch walks the odds up to the last bucket", () => {
  assert.equal(hatch(withCoins(500), "plain", () => 0.9999999).rarity, "void");
});

test("hatch at level 10 pays coins", () => {
  const m = withCoins(500);
  m.pets.common = 10;
  const r = hatch(m, "plain", () => 0);
  assert.equal(r.level, 10);
  assert.equal(r.coins, 10);
  assert.equal(r.mine.coins, 10);
});

test("not enough coins returns null and leaves the input alone", () => {
  const m = withCoins(10);
  const before = copy(m);
  assert.equal(hire(m), null);
  assert.equal(upgrade(m, "pick"), null);
  assert.equal(hatch(m, "plain", () => 0), null);
  assert.deepEqual(m, before);
});

test("tables line up", () => {
  assert.equal(RARITIES.length, 8);
  assert.equal(PRICES.length, 8);
});

test("formatNumber", () => {
  assert.equal(formatNumber(3515), "3,515");
  assert.equal(formatNumber(9999), "9,999");
  assert.equal(formatNumber(12345), "12.3K");
  assert.equal(formatNumber(4500000), "4.5M");
  assert.equal(formatNumber(1.2e9), "1.2B");
});
