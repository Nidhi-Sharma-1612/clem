import "server-only";

import type Stripe from "stripe";
import { stayNights } from "@/lib/booking";
import { createReservation, getCalendar } from "@/lib/hostaway";
import { fromMinor, stripe } from "@/lib/stripe";

export type BookingState =
  | { state: "confirmed"; reservationId: string }
  | { state: "refunded"; reason: string }
  | { state: "pending" };

/** Reads where a paid booking stands from its PaymentIntent metadata. */
export function bookingState(pi: Stripe.PaymentIntent | null): BookingState {
  const m = pi?.metadata ?? {};
  if (m.hostawayReservationId)
    return { state: "confirmed", reservationId: m.hostawayReservationId };
  if (m.bookingStatus === "refunded")
    return { state: "refunded", reason: m.refundReason ?? "" };
  return { state: "pending" };
}

/**
 * Turns a paid Checkout Session into a Hostaway reservation. Runs when the
 * guest lands on /booking/confirmed (primary — no webhook needed) and again
 * from the optional Stripe webhook. Idempotent: the PaymentIntent's metadata
 * records the outcome, so refreshes and retries don't double-book. If the
 * reservation can't be created, the guest is refunded rather than left
 * charged without a booking.
 */
export async function fulfilCheckout(sessionId: string): Promise<BookingState> {
  const s = stripe();
  const session = await s.checkout.sessions.retrieve(sessionId, {
    expand: ["payment_intent"],
  });
  if (session.payment_status !== "paid") return { state: "pending" };

  const pi = session.payment_intent as Stripe.PaymentIntent | null;
  if (!pi) throw new Error(`Session ${sessionId} has no PaymentIntent`);
  const current = bookingState(pi);
  if (current.state !== "pending") return current;

  const m = session.metadata ?? {};
  const listingId = Number(m.listingId);
  const { checkIn, checkOut } = m;
  if (!listingId || !checkIn || !checkOut)
    throw new Error(`Session ${sessionId} is missing booking metadata`);

  // Someone may have booked these nights (e.g. on Airbnb) while this guest paid.
  const nights = stayNights(checkIn, checkOut);
  const days = await getCalendar(listingId, nights[0], nights.at(-1)!, true);
  const free = nights.every((n) => days.find((d) => d.date === n)?.available);
  if (!free) {
    const reason =
      "The dates were booked by another guest while you were paying.";
    await s.refunds.create(
      { payment_intent: pi.id, reason: "requested_by_customer" },
      { idempotencyKey: `refund-${pi.id}` },
    );
    await s.paymentIntents.update(pi.id, {
      metadata: { bookingStatus: "refunded", refundReason: reason },
    });
    console.warn(`[fulfil] ${sessionId}: nights no longer free, refunded`);
    return { state: "refunded", reason };
  }

  const details = session.customer_details;
  const [firstName, ...rest] = (details?.name ?? "").trim().split(/\s+/);
  let reservationId: number;
  try {
    reservationId = await createReservation({
      listingId,
      checkIn,
      checkOut,
      guests: Number(m.guests) || 1,
      firstName: firstName || "Guest",
      lastName: rest.join(" "),
      email: details?.email ?? "",
      phone: details?.phone ?? undefined,
      total: fromMinor(session.amount_total ?? 0),
      currency: (session.currency ?? "usd").toUpperCase(),
      paymentRef: pi.id,
    });
  } catch (err) {
    console.error(
      `[fulfil] ${sessionId}: Hostaway reservation failed — refunding`,
      err,
    );
    const reason =
      "We couldn’t confirm the reservation with our booking system.";
    await s.refunds.create(
      { payment_intent: pi.id },
      { idempotencyKey: `refund-${pi.id}` },
    );
    await s.paymentIntents.update(pi.id, {
      metadata: { bookingStatus: "refunded", refundReason: reason },
    });
    return { state: "refunded", reason };
  }

  await s.paymentIntents.update(pi.id, {
    metadata: {
      hostawayReservationId: String(reservationId),
      bookingStatus: "confirmed",
    },
  });
  console.info(`[fulfil] ${sessionId}: Hostaway reservation ${reservationId}`);
  return { state: "confirmed", reservationId: String(reservationId) };
}
