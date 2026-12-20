// The idle miner's maths. Pure: no imports, no DOM, no clock, no Firestore.
// Every function returns new objects and never changes its input.

// All the game's numbers live in this one table.
const T = {
  rarities: ["common", "uncommon", "rare", "epic", "superEpic", "legendary", "mythical", "void"],
  names: ["Common", "Uncommon", "Rare", "Epic", "Super epic", "Legendary", "Mythical", "Void"],
  baseOdds: [70, 20, 7, 2.2, 0.6, 0.15, 0.04, 0.01], // percent
  prices: [1, 3, 10, 40, 150, 600, 2500, 12000],
  petLuck: [0.01, 0.02, 0.04, 0.07, 0.11, 0.16, 0.23, 0.35],
  pets: ["Mole", "Beetle", "Bat", "Fox", "Owl", "Wolf", "Drake", "Wisp"],
  eggs: {
    plain: { name: "Plain egg", price: 500, odds: [60, 25, 10, 4, 0.8, 0.17, 0.025, 0.005] },
    bright: { name: "Bright egg", price: 5000, odds: [20, 30, 25, 15, 6.5, 2.5, 0.8, 0.2] },
    deep: { name: "Deep egg", price: 50000, odds: [0, 10, 25, 30, 20, 10, 4, 1] },
  },
  gear: {
    pick: { max: 50, base: 100, growth: 1.6 },
    lamp: { max: 30, base: 250, growth: 1.8 },
    cart: { max: 8, base: 500, growth: 2.5 },
  },
  digSeconds: 10,
  pickSpeed: 0.25,
  lampLuck: 0.05,
  hireBase: 50,
  hireGrowth: 1.15,
  maxWorkers: 200,
  maxPetLevel: 10,
  awayBaseHours: 8,
  awayCartHours: 2,
  maxCount: 1e15,
  maxLevelPetPays: 10, // times the shard price
};

export const RARITIES = T.rarities;
export const NAMES = Object.fromEntries(T.rarities.map((r, i) => [r, T.names[i]]));
export const PRICES = T.prices;
export const PETS = T.pets;
export const EGGS = T.eggs;
export const GEAR = T.gear;
export const MAX_WORKERS = T.maxWorkers;
export const MAX_PET_LEVEL = T.maxPetLevel;
export const MAX = T.maxCount;

const zeros = () => Object.fromEntries(RARITIES.map((r) => [r, 0]));
const clamp = (n) => Math.min(MAX, Math.max(0, n));
// Rounds away float noise (160.00000000000003) before taking the ceiling.
const ceil = (x) => Math.ceil(Number(x.toPrecision(12)));

export function newMine() {
  return {
    v: 1,
    coins: 0,
    shards: zeros(),
    workers: 1,
    gear: { pick: 0, lamp: 0, cart: 0 },
    pets: zeros(),
  };
}

export function luckOf(m) {
  let luck = m.gear.lamp * T.lampLuck;
  RARITIES.forEach((r, t) => { luck += T.petLuck[t] * (m.pets[r] || 0); });
  return luck;
}

export function oddsFor(luck) {
  const w = T.baseOdds.map((p, t) => p * Math.pow(1 + luck, t));
  const s = w.reduce((a, b) => a + b, 0);
  return w.map((x) => x / s);
}

export const speedOf = (m) => 1 + T.pickSpeed * m.gear.pick;
export const digsPerHour = (m) => (m.workers * speedOf(m) * 3600) / T.digSeconds;
export const awayLimitSeconds = (m) => (T.awayBaseHours + T.awayCartHours * m.gear.cart) * 3600;

export function mineFor(m, seconds, rand = Math.random) {
  const s = Math.min(Math.max(seconds, 0), awayLimitSeconds(m));
  const digs = (m.workers * speedOf(m) * s) / T.digSeconds;
  const odds = oddsFor(luckOf(m));
  const found = zeros();
  const shards = { ...m.shards };
  RARITIES.forEach((r, t) => {
    const e = digs * odds[t];
    const whole = Math.floor(e);
    const n = whole + (rand() < e - whole ? 1 : 0);
    found[r] = n;
    shards[r] = clamp(shards[r] + n);
  });
  return { mine: { ...m, shards }, found, seconds: s };
}

export function hireCost(m) {
  if (m.workers >= T.maxWorkers) return null;
  return ceil(T.hireBase * Math.pow(T.hireGrowth, m.workers - 1));
}

export function gearCost(m, kind) {
  const g = T.gear[kind];
  const l = m.gear[kind];
  if (l >= g.max) return null;
  return ceil(g.base * Math.pow(g.growth, l));
}

export function sell(m, rarity) {
  const coins = m.shards[rarity] * PRICES[RARITIES.indexOf(rarity)];
  return {
    mine: { ...m, coins: clamp(m.coins + coins), shards: { ...m.shards, [rarity]: 0 } },
    coins,
  };
}

export function hire(m) {
  const cost = hireCost(m);
  if (cost === null || m.coins < cost) return null;
  return { ...m, coins: m.coins - cost, workers: m.workers + 1 };
}

export function upgrade(m, kind) {
  const cost = gearCost(m, kind);
  if (cost === null || m.coins < cost) return null;
  return { ...m, coins: m.coins - cost, gear: { ...m.gear, [kind]: m.gear[kind] + 1 } };
}

export function hatch(m, eggId, rand = Math.random) {
  const egg = T.eggs[eggId];
  if (!egg || m.coins < egg.price) return null;
  const r = rand() * egg.odds.reduce((a, b) => a + b, 0);
  let t = -1;
  let cum = 0;
  for (let i = 0; i < egg.odds.length; i++) {
    if (egg.odds[i] === 0) continue;
    t = i; // ends on the last non-zero bucket if rounding leaves r past the end
    cum += egg.odds[i];
    if (r < cum) break;
  }
  const rarity = RARITIES[t];
  const had = m.pets[rarity];
  const maxed = had >= T.maxPetLevel;
  const coins = maxed ? T.maxLevelPetPays * PRICES[t] : 0;
  return {
    mine: {
      ...m,
      coins: clamp(m.coins - egg.price + coins),
      pets: { ...m.pets, [rarity]: maxed ? had : had + 1 },
    },
    rarity,
    level: maxed ? had : had + 1,
    coins,
  };
}

export function formatNumber(n) {
  if (n < 10000) return Math.floor(n).toLocaleString("en-US");
  const units = [[1e12, "T"], [1e9, "B"], [1e6, "M"], [1e3, "K"]];
  for (const [size, tag] of units) {
    if (n >= size) return (Math.floor((n / size) * 10) / 10).toFixed(1) + tag;
  }
  return String(n);
}
