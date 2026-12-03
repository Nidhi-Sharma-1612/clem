import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import type Stripe from "stripe";
import { ArrowRight, Check, Clock, Info, Mail } from "lucide-react";
import ConfirmPoller from "@/components/booking/ConfirmPoller";
import { nightsBetween, parseISODate } from "@/lib/date";
import { bookingState, fulfilCheckout, type BookingState } from "@/lib/fulfil";
import { site } from "@/lib/site";
import { stripe, stripeConfigured } from "@/lib/stripe";
import { getHours, getSuite } from "@/lib/live-suites";

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false },
};

const longDate = (iso: string) =>
  parseISODate(iso)?.toLocaleDateString("en-US", {
    weekday: "short",
    month: "long",
    day: "numeric",
    year: "numeric",
  }) ?? iso;

export default async function BookingConfirmedPage({
  searchParams,
}: PageProps<"/booking/confirmed">) {
  const id = (await searchParams).session_id;
  if (typeof id !== "string" || !id.startsWith("cs_") || !stripeConfigured())
    notFound();

  let session: Stripe.Checkout.Session;
  try {
    session = await stripe().checkout.sessions.retrieve(id, {
      expand: ["payment_intent"],
    });
  } catch {
    notFound();
  }

  const m = session.metadata ?? {};
  const [suite, hours] = await Promise.all([getSuite(m.suite ?? ""), getHours()]);
  if (!suite || !m.checkIn || !m.checkOut) notFound();

  const paid = session.payment_status === "paid";
  // Primary fulfilment path: create the Hostaway reservation now (no-op if already done).
  let booking: BookingState = bookingState(
    session.payment_intent as Stripe.PaymentIntent | null,
  );
  if (paid && booking.state === "pending") {
    try {
      booking = await fulfilCheckout(session.id);
    } catch (err) {
      console.error("[confirmed] fulfilment error", err);
    }
  }
  const nights = nightsBetween(
    parseISODate(m.checkIn)!,
    parseISODate(m.checkOut)!,
  );
  const total = ((session.amount_total ?? 0) / 100).toLocaleString("en-US", {
    style: "currency",
    currency: (session.currency ?? "usd").toUpperCase(),
  });

  const heading =
    booking.state === "confirmed" ? (
      <>
        You&rsquo;re <em className="text-brass-500">booked.</em>
      </>
    ) : booking.state === "refunded" ? (
      <>
        We&rsquo;re <em className="text-brass-500">sorry.</em>
      </>
    ) : (
      <>
        Payment{" "}
        <em className="text-brass-500">{paid ? "received." : "pending."}</em>
      </>
    );

  const message =
    booking.state === "confirmed"
      ? `Your stay at The George is confirmed. A receipt is on its way to ${session.customer_details?.email ?? "your email"}.`
      : booking.state === "refunded"
        ? `${booking.reason} Your payment has been refunded in full — it can take 5–10 days to appear. Please get in touch and we’ll help find another suite.`
        : paid
          ? "We’re confirming your reservation now — this usually takes a few seconds."
          : "This booking hasn’t been paid yet, so no reservation has been made. You can return to the suite to try again.";

  return (
    <section className="mx-auto max-w-[1100px] px-5 pt-32 pb-24 sm:px-8 lg:pt-40 lg:pb-32">
      {booking.state === "pending" && paid && <ConfirmPoller />}

      <div className="grid gap-12 lg:grid-cols-[1fr_420px] lg:gap-16">
        <div>
          <span
            className={`flex h-14 w-14 items-center justify-center rounded-full border ${booking.state === "refunded" ? "border-ink text-ink" : "border-brass-500 text-brass-700"}`}
          >
            {booking.state === "confirmed" ? (
              <Check size={22} />
            ) : booking.state === "refunded" ? (
              <Info size={22} />
            ) : (
              <Clock size={22} />
            )}
          </span>
          <p className="eyebrow mt-10 flex items-center gap-4 text-brass-700">
            <span className="h-px w-10 bg-brass-500" />
            {booking.state === "confirmed"
              ? "Booking confirmed"
              : booking.state === "refunded"
                ? "Booking not completed"
                : paid
                  ? "Almost there"
                  : "Awaiting payment"}
          </p>
          <h1 className="mt-5 font-display text-5xl leading-[1.02] tracking-tight sm:text-6xl">
            {heading}
          </h1>
          <p className="mt-6 max-w-lg text-lg text-ink-500">{message}</p>

          {booking.state === "confirmed" && (
            <ul className="mt-10 space-y-3 border-t border-line pt-8 text-sm text-ink-500">
              <li className="flex items-center gap-3">
                <span className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brass-500" />{" "}
                Self check-in from {hours.checkIn} — door details arrive before
                your stay.
              </li>
              <li className="flex items-center gap-3">
                <span className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brass-500" />{" "}
                Check-out by {hours.checkOut}.
              </li>
              <li className="flex items-center gap-3">
                <Mail size={14} className="shrink-0 text-brass-700" />{" "}
                Questions? {site.phone} · {site.email}
              </li>
            </ul>
          )}

          <div className="mt-10 flex flex-wrap items-center gap-x-8 gap-y-4">
            <Link
              href={booking.state === "refunded" ? "/suites" : "/explore"}
              className="group relative inline-flex items-center gap-3 overflow-hidden bg-ink px-7 py-3.5 text-xs font-semibold tracking-[0.2em] text-white uppercase"
            >
              <span className="absolute inset-0 translate-y-full bg-brass-700 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0" />
              <span className="relative">
                {booking.state === "refunded"
                  ? "Find another suite"
                  : "Explore Klamath Falls"}
              </span>
              <ArrowRight size={14} className="relative" />
            </Link>
            <Link
              href="/contact"
              className="text-xs font-semibold tracking-[0.2em] uppercase"
            >
              <span className="link-line pb-1">Contact us</span>
            </Link>
          </div>
        </div>

        {/* Summary */}
        <aside className="self-start shadow-[0_30px_60px_-30px_rgba(0,0,0,0.3)]">
          <div className="relative aspect-[16/10] overflow-hidden bg-bone">
            <Image
              src={suite.images[0]}
              alt={`${suite.title}, Suite ${suite.unit}`}
              fill
              sizes="420px"
              className="object-cover"
            />
            <span className="pointer-events-none absolute inset-4 border border-white/30" />
          </div>
          <div className="grain relative bg-ink px-7 py-6 text-white">
            <p className="eyebrow relative text-brass-300">
              Suite {suite.unit}
            </p>
            <p className="relative mt-2 font-display text-2xl">{suite.title}</p>
          </div>
          <dl className="divide-y divide-line border border-t-0 border-line bg-paper px-7 text-sm">
            {[
              ["Check in", `${longDate(m.checkIn)} · from ${hours.checkIn}`],
              ["Check out", `${longDate(m.checkOut)} · by ${hours.checkOut}`],
              [
                "Stay",
                `${nights} night${nights > 1 ? "s" : ""} · ${m.guests} guest${m.guests === "1" ? "" : "s"}`,
              ],
              ...(booking.state === "confirmed"
                ? [["Reservation", `#${booking.reservationId}`]]
                : []),
            ].map(([k, v]) => (
              <div
                key={k}
                className="flex items-baseline justify-between gap-6 py-4"
              >
                <dt className="eyebrow shrink-0 text-ink-500">{k}</dt>
                <dd className="text-right">{v}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-6 py-5">
              <dt className="font-semibold">
                {booking.state === "refunded"
                  ? "Refunded"
                  : paid
                    ? "Total paid"
                    : "Total due"}
              </dt>
              <dd className="font-display text-3xl tabular-nums">{total}</dd>
            </div>
          </dl>
        </aside>
      </div>
    </section>
  );
}
