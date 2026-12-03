import "server-only";

import { addDays, toISODate } from "@/lib/date";
import { getCalendar, hostawayConfigured } from "@/lib/hostaway";
import { suites, type Suite } from "@/lib/suites";

/** How far ahead "from" prices look for the lowest open night. */
const WINDOW_DAYS = 90;
/** Live prices are refreshed at most this often. */
const TTL_SECONDS = 3600;

let memo: { at: number; prices: Map<number, number> } | null = null;

/**
 * Lowest direct nightly rate (Hostaway calendar, before fees and tax) among
 * each suite's open nights in the next 90 days. Suites whose calendar can't
 * be read keep their static `priceFrom`, so the site never shows a blank.
 */
export async function liveFromPrices(): Promise<Map<number, number>> {
  if (!hostawayConfigured()) return new Map();
  if (memo && Date.now() - memo.at < TTL_SECONDS * 1000) return memo.prices;

  const start = toISODate(new Date());
  const end = toISODate(addDays(new Date(), WINDOW_DAYS));
  const results = await Promise.allSettled(
    suites.map(async (s) => {
      const days = await getCalendar(s.id, start, end, false, TTL_SECONDS);
      const rates = (pool: typeof days) => pool.map((d) => d.price).filter((p): p is number => !!p && p > 0);
      // Prefer open nights; a fully booked suite still shows its lowest rate.
      const open = rates(days.filter((d) => d.available));
      const any = open.length ? open : rates(days);
      return [s.id, any.length ? Math.round(Math.min(...any)) : null] as const;
    }),
  );

  const prices = new Map<number, number>();
  for (const r of results) {
    if (r.status === "fulfilled" && r.value[1]) prices.set(r.value[0], r.value[1]);
    else if (r.status === "rejected") console.warn("[live-prices]", r.reason);
  }
  if (prices.size) memo = { at: Date.now(), prices };
  return prices;
}

/** Copies of the given suites with `priceFrom` replaced by the live rate where known. */
export async function withLivePrices<T extends Suite>(list: T[]): Promise<T[]> {
  const prices = await liveFromPrices();
  return list.map((s) => (prices.has(s.id) ? { ...s, priceFrom: prices.get(s.id)! } : s));
}

export async function withLivePrice<T extends Suite>(suite: T): Promise<T> {
  return (await withLivePrices([suite]))[0];
}
