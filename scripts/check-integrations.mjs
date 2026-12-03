// Read-only smoke test for the Hostaway and Stripe keys in .env.local.
// Creates no reservations and charges nothing. Run: npm run check:integrations
import nextEnv from "@next/env";
import { readFileSync } from "node:fs";
import Stripe from "stripe";

nextEnv.loadEnvConfig(process.cwd());
const env = process.env;
const ok = (m) => console.log(`  ✓ ${m}`);
const bad = (m) => console.log(`  ✗ ${m}`);
const iso = (d) => d.toISOString().slice(0, 10);
const shape = (o) => (o && typeof o === "object" ? Object.keys(o).join(", ") : typeof o);
let failed = false;

// ------------------------------------------------------------------ Hostaway
console.log("\nHostaway");
const hostawaySecret = env.HOSTAWAY_API_KEY || env.HOSTAWAY_CLIENT_SECRET;
if (!env.HOSTAWAY_ACCESS_TOKEN && !(env.HOSTAWAY_ACCOUNT_ID && hostawaySecret)) {
  bad("HOSTAWAY_ACCOUNT_ID / HOSTAWAY_API_KEY not set");
  failed = true;
} else {
  try {
    let token = env.HOSTAWAY_ACCESS_TOKEN;
    if (!token) {
      const res = await fetch("https://api.hostaway.com/v1/accessTokens", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.HOSTAWAY_ACCOUNT_ID, client_secret: hostawaySecret, scope: "general" }),
      });
      const data = await res.json().catch(() => ({}));
      if (!data.access_token) throw new Error(`token request failed (HTTP ${res.status})`);
      token = data.access_token;
      ok(`authenticated (token valid ~${Math.round((data.expires_in ?? 0) / 86400)} days)`);
      await new Promise((r) => setTimeout(r, 1100));
    }
    const get = async (path, init = {}) => {
      const res = await fetch(`https://api.hostaway.com/v1${path}`, {
        ...init,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
      });
      const body = await res.json().catch(() => ({}));
      if (body.status !== "success") throw new Error(`${path}: HTTP ${res.status} ${body.message ?? JSON.stringify(body.result ?? "").slice(0, 120)}`);
      return body.result;
    };

    const suites = JSON.parse(readFileSync("lib/data/suites.json", "utf8"));
    const listings = await get("/listings?limit=100");
    const ids = new Set(listings.map((l) => l.id));
    const missing = suites.filter((s) => !ids.has(s.id));
    if (missing.length) bad(`${missing.length} suites not found in Hostaway: ${missing.map((s) => `${s.unit}(${s.id})`).join(", ")}`);
    else ok(`all ${suites.length} suites match Hostaway listings`);

    const s = suites[0];
    const listing = await get(`/listings/${s.id}`);
    ok(`listing ${s.id}: currency ${listing.currencyCode ?? "?"}, base price ${listing.price ?? "?"}`);

    const start = new Date();
    const end = new Date(Date.now() + 60 * 86400000);
    const days = await get(`/listings/${s.id}/calendar?startDate=${iso(start)}&endDate=${iso(end)}`);
    if (!Array.isArray(days) || !days.length) throw new Error("calendar returned no days");
    ok(`calendar: ${days.length} days · fields: ${shape(days[0])}`);
    console.log(`    sample day: ${JSON.stringify({ date: days[0].date, isAvailable: days[0].isAvailable, status: days[0].status, price: days[0].price, minimumStay: days[0].minimumStay })}`);
    if (!("isAvailable" in days[0]) && !("status" in days[0])) bad("calendar has neither isAvailable nor status — update lib/hostaway.ts");

    const i = days.findIndex((d, k) => days[k + 1] && [d, days[k + 1]].every((x) => x.isAvailable === 1 || x.isAvailable === true || x.status === "available"));
    if (i < 0) bad("no 2 free nights in the next 60 days to test pricing");
    else {
      const checkIn = days[i].date;
      const checkOut = iso(new Date(new Date(days[i + 1].date).getTime() + 86400000));
      const q = await get(`/listings/${s.id}/calendar/priceDetails`, {
        method: "POST",
        body: JSON.stringify({ startingDate: checkIn, endingDate: checkOut, numberOfGuests: 2 }),
      });
      ok(`price for ${checkIn} → ${checkOut}: totalPrice=${q?.totalPrice} · fields: ${shape(q)}`);
      if (Array.isArray(q?.components)) console.log(`    components: ${q.components.map((c) => `${c.title ?? c.name}=${c.total ?? c.value}${c.isIncludedInTotalPrice === 0 ? " (excluded)" : ""}`).join(" · ")}`);
      if (!(Number(q?.totalPrice) > 0)) bad("priceDetails has no usable totalPrice — update getQuote() in lib/hostaway.ts");
    }
  } catch (e) {
    bad(e.message);
    failed = true;
  }
}

// ------------------------------------------------------------------ Stripe
console.log("\nStripe");
if (!env.STRIPE_SECRET_KEY) {
  bad("STRIPE_SECRET_KEY not set");
  failed = true;
} else {
  try {
    const stripe = new Stripe(env.STRIPE_SECRET_KEY);
    const account = await stripe.accounts.retrieve();
    ok(`key works · ${env.STRIPE_SECRET_KEY.startsWith("sk_live_") ? "LIVE mode" : "test mode"} · account ${account.settings?.dashboard?.display_name ?? account.id}`);
    if (!account.charges_enabled) bad("account can't accept charges yet (finish Stripe onboarding)");
  } catch (e) {
    bad(`key rejected: ${e.message}`);
    failed = true;
  }
  if (env.STRIPE_WEBHOOK_SECRET?.startsWith("whsec_")) ok("webhook secret present (optional backup)");
  else console.log("  · no webhook secret — fine: bookings are confirmed on /booking/confirmed (webhook is an optional backup)");
}

console.log(failed ? "\nSome checks failed.\n" : "\nAll checks passed.\n");
process.exit(failed ? 1 : 0);
