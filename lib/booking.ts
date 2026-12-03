import "server-only";

import { addDays, isBefore, nightsBetween, parseISODate, toISODate } from "@/lib/date";
import { getCalendar, getQuote, hostawayConfigured, type Quote } from "@/lib/hostaway";
import { getSuite, getSuites } from "@/lib/live-suites";
import type { Suite } from "@/lib/suites";

export interface StayRequest {
  suite: string; // slug
  checkIn: string;
  checkOut: string;
  guests: number;
}

export type CheckResult =
  | { ok: true; suite: Suite; nights: number; quote: Quote }
  | { ok: false; reason: string };

const MAX_NIGHTS = 60;

/** The nights a stay occupies: check-in up to (not including) check-out. */
export function stayNights(checkIn: string, checkOut: string): string[] {
  const a = parseISODate(checkIn)!;
  return Array.from({ length: nightsBetween(a, parseISODate(checkOut)!) }, (_, i) => toISODate(addDays(a, i)));
}

/**
 * Validates a stay against the suite and the live Hostaway calendar, then
 * prices it. Never trusts amounts from the browser. `fresh` skips the short
 * calendar cache (used before taking payment and before booking).
 */
export async function checkStay(req: StayRequest, fresh = false): Promise<CheckResult> {
  const suite = await getSuite(req.suite);
  if (!suite) return { ok: false, reason: "That suite doesn’t exist." };

  const a = parseISODate(req.checkIn);
  const b = parseISODate(req.checkOut);
  if (!a || !b) return { ok: false, reason: "Choose your check-in and check-out dates." };
  if (isBefore(a, new Date())) return { ok: false, reason: "Check-in can’t be in the past." };
  if (suite.sameDayBooking === false && req.checkIn === toISODate(new Date()))
    return { ok: false, reason: "This suite can’t be booked for check-in today — please choose tomorrow or later." };
  const nights = nightsBetween(a, b);
  if (nights < 1) return { ok: false, reason: "Check-out must be after check-in." };
  if (nights > MAX_NIGHTS) return { ok: false, reason: `For stays over ${MAX_NIGHTS} nights, please contact us.` };

  const guests = Math.floor(req.guests);
  if (!(guests >= 1)) return { ok: false, reason: "Add at least one guest." };
  if (guests > suite.guests) return { ok: false, reason: `This suite sleeps up to ${suite.guests}.` };

  const wanted = stayNights(req.checkIn, req.checkOut);
  const days = await getCalendar(suite.id, wanted[0], wanted.at(-1)!, fresh);
  const byDate = new Map(days.map((d) => [d.date, d]));
  if (wanted.some((n) => !byDate.get(n)?.available)) return { ok: false, reason: "Sorry — some of those nights are already booked." };

  const minStay = byDate.get(wanted[0])!.minStay;
  if (nights < minStay) return { ok: false, reason: `Stays starting that day are at least ${minStay} nights.` };

  const quote = await getQuote(suite.id, req.checkIn, req.checkOut, guests, wanted.map((n) => byDate.get(n)!));
  return { ok: true, suite, nights, quote };
}

/** Parses and sanity-checks a stay from JSON or search params. */
export function readStay(input: Record<string, unknown>): StayRequest | null {
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const req = { suite: s(input.suite), checkIn: s(input.checkIn), checkOut: s(input.checkOut), guests: Number(input.guests) };
  return req.suite && req.checkIn && req.checkOut && Number.isFinite(req.guests) ? req : null;
}

/**
 * Which suites are free for every night of a stay (for the search results).
 * Returns null if Hostaway isn't configured or can't be reached.
 */
export async function availableSuiteSlugs(checkIn: string, checkOut: string): Promise<string[] | null> {
  const a = parseISODate(checkIn);
  const b = parseISODate(checkOut);
  if (!hostawayConfigured() || !a || !b || nightsBetween(a, b) < 1 || isBefore(a, new Date())) return null;

  const wanted = stayNights(checkIn, checkOut);
  const today = checkIn === toISODate(new Date());
  const results = await Promise.allSettled(
    (await getSuites()).map(async (s) => {
      if (today && s.sameDayBooking === false) return null;
      const days = await getCalendar(s.id, wanted[0], wanted.at(-1)!);
      const free = new Set(days.filter((d) => d.available).map((d) => d.date));
      return wanted.every((n) => free.has(n)) ? s.slug : null;
    }),
  );
  if (results.some((r) => r.status === "rejected")) {
    console.error("[availability] search check failed", results.find((r) => r.status === "rejected"));
    return null;
  }
  return results.map((r) => (r as PromiseFulfilledResult<string | null>).value).filter((s): s is string => !!s);
}
