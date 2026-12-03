import "server-only";

/**
 * Hostaway (PMS) client. Server-only: it holds the API key.
 *
 * Env: HOSTAWAY_ACCOUNT_ID (client_id) and HOSTAWAY_API_KEY (client_secret).
 * Optional HOSTAWAY_ACCESS_TOKEN skips minting a token on each cold start.
 *
 * Confirmed from the API docs: token endpoint, Bearer auth, the
 * {status, result} envelope, 403 = expired token, 429 rate limits,
 * POST /v1/reservations with channelId 2000 (direct).
 * Not confirmable from the public docs page (it truncates): the calendar's
 * query params/day fields and the priceDetails body/response. Those are parsed
 * defensively below; run `npm run check:integrations` with real keys to verify.
 */

import type { CancellationPolicy } from "@/lib/cancellation";

const BASE = "https://api.hostaway.com/v1";

export class HostawayError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "HostawayError";
  }
}

// Other design_by_dial projects call the secret HOSTAWAY_CLIENT_SECRET; accept either name.
const apiKey = () =>
  process.env.HOSTAWAY_API_KEY || process.env.HOSTAWAY_CLIENT_SECRET || "";

export function hostawayConfigured() {
  return !!(
    process.env.HOSTAWAY_ACCESS_TOKEN ||
    (process.env.HOSTAWAY_ACCOUNT_ID && apiKey())
  );
}

// ---------------------------------------------------------------- auth

let token: { value: string; expiresAt: number } | null = null;

async function mintToken(): Promise<string> {
  const res = await fetch(`${BASE}/accessTokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "Cache-Control": "no-cache",
    },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: process.env.HOSTAWAY_ACCOUNT_ID ?? "",
      client_secret: apiKey(),
      scope: "general",
    }),
    cache: "no-store",
  });
  const data = (await res.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
  } | null;
  if (!res.ok || !data?.access_token)
    throw new HostawayError(
      "Could not authenticate with Hostaway — check HOSTAWAY_ACCOUNT_ID / HOSTAWAY_API_KEY",
      res.status,
    );
  // Docs: a new token becomes valid one second after it is issued.
  await new Promise((r) => setTimeout(r, 1100));
  token = {
    value: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 86_400) * 1000 - 60_000,
  };
  return token.value;
}

async function accessToken(forceNew = false): Promise<string> {
  if (!forceNew && process.env.HOSTAWAY_ACCESS_TOKEN)
    return process.env.HOSTAWAY_ACCESS_TOKEN;
  if (!forceNew && token && token.expiresAt > Date.now()) return token.value;
  return mintToken();
}

type FetchOpts = {
  method?: "GET" | "POST";
  body?: unknown;
  query?: Record<string, string | number>;
  revalidate?: number;
};

async function hostaway<T>(
  path: string,
  { method = "GET", body, query, revalidate }: FetchOpts = {},
  attempt = 0,
): Promise<T> {
  if (!hostawayConfigured())
    throw new HostawayError("Hostaway is not configured");
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query ?? {}))
    url.searchParams.set(k, String(v));

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${await accessToken(attempt > 0)}`,
      "Cache-Control": "no-cache",
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    // Reads can be briefly cached; anything used to take money is always fresh.
    ...(revalidate ? { next: { revalidate } } : { cache: "no-store" as const }),
  });

  // 403 = expired token (per docs): re-mint once and retry.
  if (res.status === 403 && attempt === 0 && !process.env.HOSTAWAY_ACCESS_TOKEN)
    return hostaway<T>(path, { method, body, query, revalidate }, 1);
  // 429: X-RateLimit-Retry-After is a Unix timestamp (seconds), not a delay.
  if (res.status === 429 && attempt < 2) {
    const at = Number(res.headers.get("X-RateLimit-Retry-After")) * 1000;
    await new Promise((r) =>
      setTimeout(r, Math.min(Math.max(at - Date.now(), 500), 5000)),
    );
    return hostaway<T>(path, { method, body, query, revalidate }, attempt + 1);
  }

  const data = (await res.json().catch(() => null)) as {
    status?: string;
    result?: unknown;
    message?: string;
  } | null;
  if (!res.ok || data?.status !== "success") {
    const msg =
      data?.message ??
      (typeof data?.result === "string" ? data.result : `HTTP ${res.status}`);
    throw new HostawayError(`Hostaway ${method} ${path}: ${msg}`, res.status);
  }
  return data.result as T;
}

// ---------------------------------------------------------------- helpers

const num = (v: unknown) =>
  typeof v === "number"
    ? v
    : typeof v === "string" && v.trim() !== ""
      ? Number(v)
      : NaN;
const truthy = (v: unknown) => v === true || v === 1 || v === "1";

// ---------------------------------------------------------------- listings

/** Currency and cleaning fee for a listing (cached for an hour). */
async function listingInfo(
  listingId: number,
): Promise<{ currency: string; cleaningFee: number }> {
  const listing = await hostaway<{
    currencyCode?: string;
    cleaningFee?: number | null;
  }>(`/listings/${listingId}`, { revalidate: 3600 });
  const fee = num(listing.cleaningFee);
  return {
    currency: (listing.currencyCode || "USD").toUpperCase(),
    cleaningFee: Number.isFinite(fee) && fee > 0 ? fee : 0,
  };
}

/** A listing as Hostaway returns it with `includeResources=1` (only the fields we use). */
export interface HostawayListing {
  id: number;
  description?: string | null;
  personCapacity?: number | null;
  bedroomsNumber?: number | null;
  bathroomsNumber?: number | null;
  bedsNumber?: number | null;
  checkInTimeStart?: number | null;
  checkOutTime?: number | null;
  allowSameDayBooking?: number | null;
  /** The policy for direct bookings (channel-specific ones are separate fields). */
  cancellationPolicyId?: number | null;
  listingAmenities?: { amenityName?: string }[];
  listingImages?: { url?: string; sortOrder?: number }[];
}

/** Every listing in the account, with amenities and photos. */
export async function listListings(): Promise<HostawayListing[]> {
  const result = await hostaway<HostawayListing[]>("/listings", {
    query: { limit: 200, includeResources: 1 },
  });
  if (!Array.isArray(result)) throw new HostawayError("Unexpected listings response");
  return result;
}

/**
 * A cancellation policy's refund steps. Returns null if it uses rules we can't
 * state plainly (fixed amounts, events other than arrival), so the site never
 * shows a policy that differs from what Hostaway applies.
 */
export async function getCancellationPolicy(id: number): Promise<CancellationPolicy | null> {
  const p = await hostaway<{
    id?: number;
    name?: string;
    cancellationPolicyItem?: { refundAmount?: number; refundType?: string; refundField?: string; timeDelta?: number; event?: string }[];
  }>(`/cancellationPolicies/${id}`);
  const items = p?.cancellationPolicyItem ?? [];
  const readable = items.every(
    (i) =>
      i.event === "arrival" &&
      i.refundType === "percentage" &&
      (i.refundField ?? "totalPrice") === "totalPrice" &&
      typeof i.refundAmount === "number" &&
      typeof i.timeDelta === "number" &&
      i.timeDelta <= 0,
  );
  if (!p?.name || !readable) return null;
  return {
    id,
    name: p.name,
    tiers: items
      .filter((i) => i.refundAmount! > 0)
      .map((i) => ({ refund: i.refundAmount!, days: Math.round((-i.timeDelta! / 86_400) * 100) / 100 }))
      .sort((a, b) => b.days - a.days),
  };
}

export interface HostawayReview {
  listingMapId: number;
  type?: string;
  status?: string;
  /** Out of 10. */
  rating?: number | null;
  publicReview?: string | null;
  reviewerName?: string | null;
  submittedAt?: string | null;
  isHidden?: number | null;
  isCancelled?: number | null;
}

/** Every review in the account (Hostaway pages them; its listing filter is unreliable). */
export async function listReviews(): Promise<HostawayReview[]> {
  const PAGE = 500;
  const all: HostawayReview[] = [];
  for (let offset = 0; offset < PAGE * 40; offset += PAGE) {
    const page = await hostaway<HostawayReview[]>("/reviews", { query: { limit: PAGE, offset } });
    if (!Array.isArray(page)) throw new HostawayError("Unexpected reviews response");
    all.push(...page);
    if (page.length < PAGE) break;
  }
  return all;
}

// ---------------------------------------------------------------- calendar

export interface CalendarDay {
  /** yyyy-mm-dd — the night starting on this date. */
  date: string;
  available: boolean;
  price: number | null;
  minStay: number;
}

/**
 * Nightly availability for [start, end] inclusive. `fresh` bypasses the
 * short cache — use it whenever money is involved.
 */
export async function getCalendar(
  listingId: number,
  start: string,
  end: string,
  fresh = false,
  revalidateSeconds = 60,
): Promise<CalendarDay[]> {
  const days = await hostaway<Record<string, unknown>[]>(
    `/listings/${listingId}/calendar`,
    {
      query: { startDate: start, endDate: end },
      revalidate: fresh ? undefined : revalidateSeconds,
    },
  );
  if (!Array.isArray(days))
    throw new HostawayError("Unexpected calendar response");
  return days
    .filter((d) => typeof d.date === "string")
    .map((d) => ({
      date: d.date as string,
      // Prefer the explicit flag; fall back to status if a response omits it.
      available:
        "isAvailable" in d ? truthy(d.isAvailable) : d.status === "available",
      price: Number.isFinite(num(d.price)) ? num(d.price) : null,
      minStay: Math.max(1, num(d.minimumStay) || 1),
    }));
}

// ---------------------------------------------------------------- pricing

export interface Quote {
  total: number;
  currency: string;
  lines: { label: string; amount: number }[];
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Price for a stay. Prefers Hostaway's price calculator (includes taxes and
 * every fee the PMS is set up with). If that endpoint is unavailable or
 * answers in an unexpected shape, falls back to the calendar's nightly rates
 * plus the listing's cleaning fee — the approach used in my-dream-vacation.
 */
export async function getQuote(
  listingId: number,
  checkIn: string,
  checkOut: string,
  guests: number,
  nights: CalendarDay[],
): Promise<Quote> {
  const { currency, cleaningFee } = await listingInfo(listingId);

  try {
    const result = await hostaway<Record<string, unknown>>(
      `/listings/${listingId}/calendar/priceDetails`,
      {
        method: "POST",
        body: {
          startingDate: checkIn,
          endingDate: checkOut,
          numberOfGuests: guests,
        },
      },
    );
    const total = num(result?.totalPrice);
    if (Number.isFinite(total) && total > 0) {
      const components = Array.isArray(result.components)
        ? (result.components as Record<string, unknown>[])
        : [];
      const lines = components
        .filter(
          (c) =>
            !("isIncludedInTotalPrice" in c) ||
            truthy(c.isIncludedInTotalPrice),
        )
        .map((c) => ({
          label: String(c.title || c.name || "Charge"),
          amount: num(c.total ?? c.value),
        }))
        .filter((l) => Number.isFinite(l.amount) && l.amount !== 0);
      return { total: round2(total), currency, lines };
    }
    console.warn(
      `[hostaway] priceDetails gave no totalPrice for ${listingId}; using calendar rates`,
    );
  } catch (err) {
    console.warn(
      `[hostaway] priceDetails failed for ${listingId}; using calendar rates`,
      err,
    );
  }

  if (nights.some((n) => n.price === null || n.price <= 0))
    throw new HostawayError("No nightly rate for some of these dates");
  const stay = round2(nights.reduce((sum, n) => sum + (n.price ?? 0), 0));
  const lines = [
    {
      label: `${nights.length} night${nights.length > 1 ? "s" : ""}`,
      amount: stay,
    },
    ...(cleaningFee ? [{ label: "Cleaning fee", amount: cleaningFee }] : []),
  ];
  return { total: round2(stay + cleaningFee), currency, lines };
}

// ---------------------------------------------------------------- reservations

export interface NewReservation {
  listingId: number;
  checkIn: string;
  checkOut: string;
  guests: number;
  firstName: string;
  lastName: string;
  email: string;
  phone?: string;
  total: number;
  currency: string;
  /** Stripe payment reference, kept on the reservation for the team. */
  paymentRef: string;
}

/** Creates a paid, direct reservation. Returns Hostaway's reservation id. */
export async function createReservation(r: NewReservation): Promise<number> {
  const created = await hostaway<{ id?: number }>("/reservations", {
    method: "POST",
    query: { provider: "website" },
    body: {
      channelId: 2000, // Direct
      listingMapId: r.listingId,
      arrivalDate: r.checkIn,
      departureDate: r.checkOut,
      numberOfGuests: r.guests,
      adults: r.guests,
      guestFirstName: r.firstName,
      guestLastName: r.lastName,
      guestName: `${r.firstName} ${r.lastName}`.trim(),
      guestEmail: r.email,
      phone: r.phone ?? "",
      totalPrice: r.total,
      currency: r.currency,
      isPaid: 1,
      hostNote: `Booked and paid on the website via Stripe (${r.paymentRef}).`,
    },
  });
  if (!created?.id)
    throw new HostawayError("Hostaway did not return a reservation id");
  return created.id;
}
