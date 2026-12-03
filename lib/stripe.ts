import "server-only";

import Stripe from "stripe";

/**
 * Stripe client. Server-only: it holds the secret key.
 * Env: STRIPE_SECRET_KEY (sk_test_… / sk_live_…) and STRIPE_WEBHOOK_SECRET (whsec_…).
 * Payments use Stripe-hosted Checkout, so no publishable key or card form lives on this site.
 */
let client: Stripe | null = null;

export function stripeConfigured() {
  return !!process.env.STRIPE_SECRET_KEY;
}

export function stripe(): Stripe {
  if (!process.env.STRIPE_SECRET_KEY) throw new Error("Stripe is not configured");
  client ??= new Stripe(process.env.STRIPE_SECRET_KEY);
  return client;
}

/** Amount in the currency's smallest unit (cents for USD). */
export const toMinor = (amount: number) => Math.round(amount * 100);
export const fromMinor = (amount: number) => amount / 100;
