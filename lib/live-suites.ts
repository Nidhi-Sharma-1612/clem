import "server-only";

import { unstable_cache } from "next/cache";
import { testimonials as staticTestimonials } from "@/lib/data/content";
import type { CancellationPolicy } from "@/lib/cancellation";
import {
  getCancellationPolicy,
  hostawayConfigured,
  listListings,
  listReviews,
  type HostawayListing,
  type HostawayReview,
} from "@/lib/hostaway";
import { liveFromPrices } from "@/lib/live-prices";
import { formatHour, suites as staticSuites, type Suite } from "@/lib/suites";

/**
 * Live suite content from Hostaway, merged over the static snapshot in
 * lib/data/suites.json. Hostaway supplies capacity, rooms, check-in/out
 * times, same-day booking, description, amenities, photos, review counts,
 * ratings and testimonials. The snapshot keeps what we wrote for the site
 * (titles, taglines, floor, map pin) and is the fallback if Hostaway is down.
 */

const TTL_SECONDS = 3600;
const ours = new Set(staticSuites.map((s) => s.id));

export interface Testimonial {
  name: string;
  title: string;
  quote: string;
}

export interface LiveSuiteFields {
  guests: number;
  bedrooms: number;
  bathrooms: number;
  beds: number;
  checkIn: number;
  checkOut: number;
  sameDayBooking: boolean;
  cancellation: CancellationPolicy;
  description: string;
  amenities: Record<string, string[]>;
  images: string[];
  rating: number;
  reviews: number;
}

interface LiveContent {
  suites: Record<number, Partial<LiveSuiteFields>>;
  testimonials: Testimonial[];
}

// ------------------------------------------------------------------ cleaning

/**
 * Paragraphs that give away how to get into the building (door or buzzer
 * codes, lockboxes, Wi-Fi passwords) are dropped. Suite 307's listing has had
 * the entry code in its description; the site is public, so never show these.
 */
const ACCESS_INFO =
  /\b(?:door|entry|access|gate|lock|building|front)\s*codes?\b|\bpass(?:code|word)s?\b|\bkey\s?pad\b|\block\s?box\b|\bbuzz\b|\bdial\b|(?:\*|#|\bstar\b)[^.\n]{0,12}\d{3,}/i;

export function cleanDescription(text: string): string {
  return text
    .split("\n")
    .filter((p) => !ACCESS_INFO.test(p))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

// Hostaway gives a flat list; reuse the snapshot's grouping, new names go to "General".
const amenityGroup = new Map<string, string>();
const groupOrder: string[] = [];
for (const s of staticSuites)
  for (const [group, names] of Object.entries(s.amenities)) {
    if (!groupOrder.includes(group)) groupOrder.push(group);
    for (const n of names) amenityGroup.set(n.trim().toLowerCase(), group);
  }

function groupAmenities(names: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const name of new Set(names.map((n) => n.trim()).filter(Boolean))) {
    const group = amenityGroup.get(name.toLowerCase()) ?? "General";
    (out[group] ??= []).push(name);
  }
  // Keep the snapshot's group order so the page layout stays stable.
  return Object.fromEntries(
    Object.entries(out).sort(([a], [b]) => (groupOrder.indexOf(a) + 1 || 99) - (groupOrder.indexOf(b) + 1 || 99)),
  );
}

/**
 * Photos: the snapshot's order was curated by hand (interiors first, the
 * repeated façade shot last). Keep that order for photos still in Hostaway,
 * drop deleted ones, and add new ones (in Hostaway's order) before the
 * trailing building shots.
 */
function mergeImages(curated: string[], live: HostawayListing["listingImages"]): string[] {
  const liveUrls = [...(live ?? [])]
    .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0))
    .map((i) => i.url)
    .filter((u): u is string => !!u);
  if (!liveUrls.length) return curated;
  const kept = curated.filter((u) => liveUrls.includes(u));
  const added = liveUrls.filter((u) => !curated.includes(u));
  return [...kept, ...added];
}

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

function fromListing(l: HostawayListing, base: Suite): Partial<LiveSuiteFields> {
  const description = l.description ? cleanDescription(l.description) : "";
  const amenityNames = (l.listingAmenities ?? []).map((a) => a.amenityName ?? "");
  const checkIn = l.checkInTimeStart;
  const checkOut = l.checkOutTime;
  return {
    guests: n(l.personCapacity),
    bedrooms: n(l.bedroomsNumber),
    bathrooms: n(l.bathroomsNumber),
    beds: n(l.bedsNumber),
    checkIn: typeof checkIn === "number" && checkIn >= 0 && checkIn < 24 ? checkIn : undefined,
    checkOut: typeof checkOut === "number" && checkOut >= 0 && checkOut < 24 ? checkOut : undefined,
    sameDayBooking: l.allowSameDayBooking === 1,
    description: description || undefined,
    amenities: amenityNames.some(Boolean) ? groupAmenities(amenityNames) : undefined,
    images: mergeImages(base.images, l.listingImages),
  };
}

// ------------------------------------------------------------------ reviews

const guestReview = (r: HostawayReview) =>
  ours.has(r.listingMapId) && r.type === "guest-to-host" && !r.isHidden && !r.isCancelled;

function reviewStats(reviews: HostawayReview[]) {
  const by = new Map<number, { sum: number; count: number }>();
  for (const r of reviews) {
    if (!guestReview(r) || !(typeof r.rating === "number" && r.rating > 0)) continue;
    const s = by.get(r.listingMapId) ?? { sum: 0, count: 0 };
    s.sum += r.rating / 2; // Hostaway rates out of 10
    s.count += 1;
    by.set(r.listingMapId, s);
  }
  return by;
}

const monthYear = (iso?: string | null) => {
  const d = iso ? new Date(iso.replace(" ", "T")) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString("en-US", { month: "short", year: "numeric" }) : "";
};

/** Recent 5-star reviews with a readable length, one per suite where possible. */
function pickTestimonials(reviews: HostawayReview[], count = 5): Testimonial[] {
  const unit = new Map(staticSuites.map((s) => [s.id, s.unit]));
  const candidates = reviews
    .filter(
      (r) =>
        guestReview(r) &&
        r.rating === 10 &&
        r.status === "published" &&
        !!r.reviewerName?.trim() &&
        (r.publicReview?.trim().length ?? 0) >= 140 &&
        (r.publicReview?.trim().length ?? 0) <= 420 &&
        // This is the direct-booking site: skip reviews that name the platforms.
        !/\bair\s?bnb\b|\bvrbo\b|booking\.com|expedia/i.test(r.publicReview ?? ""),
    )
    .sort((a, b) => String(b.submittedAt ?? "").localeCompare(String(a.submittedAt ?? "")));

  const picked: HostawayReview[] = [];
  for (const r of candidates) {
    if (picked.length >= count) break;
    if (!picked.some((p) => p.listingMapId === r.listingMapId)) picked.push(r);
  }
  for (const r of candidates) {
    if (picked.length >= count) break;
    if (!picked.includes(r)) picked.push(r);
  }
  // The shortest leads: it sits in the large feature card.
  picked.sort((a, b) => a.publicReview!.length - b.publicReview!.length);
  return picked.slice(0, 1).concat(picked.slice(1).sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)))).map((r) => ({
    // First name only, as the review channels show it.
    name: r.reviewerName!.trim().split(/\s+/)[0],
    title: [`Suite ${unit.get(r.listingMapId)}`, monthYear(r.submittedAt)].filter(Boolean).join(" · "),
    quote: r.publicReview!.trim().replace(/\s+/g, " "),
  }));
}

// ------------------------------------------------------------------ loading

const loadLiveContent = unstable_cache(
  async (): Promise<LiveContent> => {
    const [listings, reviews] = await Promise.allSettled([listListings(), listReviews()]);
    if (listings.status === "rejected" && reviews.status === "rejected") throw listings.reason;

    const out: LiveContent = { suites: {}, testimonials: [] };
    if (listings.status === "fulfilled") {
      const byId = new Map(listings.value.map((l) => [l.id, l]));
      for (const s of staticSuites) {
        const l = byId.get(s.id);
        if (l) out.suites[s.id] = fromListing(l, s);
      }

      // Each suite's direct-booking cancellation policy (usually one shared policy).
      const policyIds = [...new Set(staticSuites.map((s) => byId.get(s.id)?.cancellationPolicyId).filter((id): id is number => !!id))];
      const policies = new Map<number, CancellationPolicy>();
      await Promise.all(
        policyIds.map(async (id) => {
          try {
            const p = await getCancellationPolicy(id);
            if (p) policies.set(id, p);
            else console.warn(`[live-suites] cancellation policy ${id} uses rules the site can't show; using the default`);
          } catch (err) {
            console.warn(`[live-suites] cancellation policy ${id} failed`, err);
          }
        }),
      );
      for (const s of staticSuites) {
        const p = policies.get(byId.get(s.id)?.cancellationPolicyId ?? 0);
        if (p && out.suites[s.id]) out.suites[s.id].cancellation = p;
      }
    } else console.warn("[live-suites] listings failed", listings.reason);

    if (reviews.status === "fulfilled") {
      const stats = reviewStats(reviews.value);
      for (const s of staticSuites) {
        const st = stats.get(s.id);
        out.suites[s.id] = {
          ...out.suites[s.id],
          reviews: st?.count ?? 0,
          ...(st ? { rating: Math.round((st.sum / st.count) * 10) / 10 } : {}),
        };
      }
      out.testimonials = pickTestimonials(reviews.value);
    } else console.warn("[live-suites] reviews failed", reviews.reason);

    return out;
  },
  ["hostaway-live-content-v3"],
  { revalidate: TTL_SECONDS, tags: ["hostaway"] },
);

// A failed load isn't cached by unstable_cache; don't hammer Hostaway while it's down.
let failedAt = 0;

async function liveContent(): Promise<LiveContent | null> {
  if (!hostawayConfigured() || Date.now() - failedAt < 60_000) return null;
  try {
    return await loadLiveContent();
  } catch (err) {
    failedAt = Date.now();
    console.error("[live-suites] Hostaway unavailable, using the snapshot", err);
    return null;
  }
}

function merge(base: Suite, live: Partial<LiveSuiteFields> | undefined, price: number | undefined): Suite {
  const defined = Object.fromEntries(Object.entries(live ?? {}).filter(([, v]) => v !== undefined));
  return { ...base, ...defined, ...(price ? { priceFrom: price } : {}) };
}

// ------------------------------------------------------------------ public API

/** All suites with live Hostaway data (falls back to the snapshot field by field). */
export async function getSuites(): Promise<Suite[]> {
  const [content, prices] = await Promise.all([liveContent(), liveFromPrices()]);
  return staticSuites.map((s) => merge(s, content?.suites[s.id], prices.get(s.id)));
}

export async function getSuite(slug: string): Promise<Suite | undefined> {
  return (await getSuites()).find((s) => s.slug === slug);
}

/** Live versions of the given suites, in the same order. */
export async function liveVersions(list: Suite[]): Promise<Suite[]> {
  const all = new Map((await getSuites()).map((s) => [s.slug, s]));
  return list.map((s) => all.get(s.slug) ?? s);
}

export interface ReviewSummary {
  totalReviews: number;
  averageRating: number;
}

export function reviewSummary(list: Suite[]): ReviewSummary {
  const totalReviews = list.reduce((sum, s) => sum + s.reviews, 0);
  const averageRating = totalReviews
    ? Math.round((list.reduce((sum, s) => sum + s.rating * s.reviews, 0) / totalReviews) * 10) / 10
    : 0;
  return { totalReviews, averageRating };
}

export async function getReviewSummary(): Promise<ReviewSummary> {
  return reviewSummary(await getSuites());
}

export async function getTestimonials(): Promise<Testimonial[]> {
  const live = (await liveContent())?.testimonials ?? [];
  return live.length >= 3 ? live : staticTestimonials;
}

export interface Hours {
  checkIn: string;
  checkOut: string;
}

/** Site-wide check-in/out times: the most common across the suites, e.g. "3:00 PM". */
export function siteHours(list: Suite[]): Hours {
  const mode = (xs: number[]) =>
    [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<number, number>())].sort((a, b) => b[1] - a[1])[0][0];
  return { checkIn: formatHour(mode(list.map((s) => s.checkIn))), checkOut: formatHour(mode(list.map((s) => s.checkOut))) };
}

export async function getHours(): Promise<Hours> {
  return siteHours(await getSuites());
}
