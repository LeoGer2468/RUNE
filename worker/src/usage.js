// Watches the monthly Cloudinary allowance. This only ever reads the numbers
// and pauses uploads; nothing in RUNE can change the plan or buy credits.

import { fetchUsage } from "./cloudinary.js";

const FRESH_MS = 10 * 60 * 1000; // Cloudinary itself only updates these numbers now and then
let cache = null; // { data, at }

const percentSetting = (value, fallback) => (Number(value) > 0 && Number(value) <= 100 ? Number(value) : fallback);

// { level: "ok" | "warning" | "paused", percent, credits: { used, limit }, ... }
export async function usageStatus(env) {
  if (!cache || Date.now() - cache.at > FRESH_MS) {
    const u = await fetchUsage(env); // if this fails, uploads fail too rather than run unwatched
    const limit = u.credits?.limit || Number(env.CREDIT_LIMIT) || 25;
    const used = u.credits?.usage;
    if (typeof used !== "number") throw new Error("Cloudinary's usage report has no credit total");
    cache = {
      at: Date.now(),
      data: {
        plan: u.plan || "",
        percent: Math.round((used / limit) * 1000) / 10,
        credits: { used, limit },
        parts: { storage: u.storage?.credits_usage ?? null, views: u.bandwidth?.credits_usage ?? null, conversions: u.transformations?.credits_usage ?? null },
        updated: u.last_updated || null
      }
    };
  }
  const { data } = cache;
  const warnAt = percentSetting(env.USAGE_WARN_PERCENT, 75);
  const pauseAt = percentSetting(env.USAGE_PAUSE_PERCENT, 90);
  const level = data.percent >= pauseAt ? "paused" : data.percent >= warnAt ? "warning" : "ok";
  if (level !== "ok") console.warn(`Cloudinary credits: ${data.percent}% used (${level})`);
  return { ...data, level, warnAt, pauseAt };
}
