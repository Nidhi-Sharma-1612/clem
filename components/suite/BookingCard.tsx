"use client";

import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Info, Loader2, Lock, Minus, Plus, Star, Users } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import DateRangeCalendar from "@/components/DateRangeCalendar";
import { ease } from "@/components/motion";
import { isBefore, nightsBetween, parseISODate, toISODate } from "@/lib/date";
import { policySummary } from "@/lib/cancellation";
import type { Stay } from "@/lib/stay";
import { formatHour, type Suite } from "@/lib/suites";

const short = (d: Date) => d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
const money = (n: number, currency = "USD") =>
  n.toLocaleString("en-US", { style: "currency", currency, minimumFractionDigits: n % 1 ? 2 : 0 });

type QuoteResponse =
  | { ok: true; total: number; currency: string; lines: { label: string; amount: number }[]; nights: number }
  | { ok: false; reason: string };

function DateValue({ date }: { date: Date | null }) {
  return (
    <AnimatePresence mode="wait" initial={false}>
      {date ? (
        <motion.span
          key={date.toDateString()}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -8 }}
          transition={{ duration: 0.3, ease }}
          className="mt-1 flex items-baseline gap-2"
        >
          <span className="font-display text-3xl leading-none tabular-nums">{date.getDate()}</span>
          <span className="text-[0.7rem] font-semibold tracking-[0.12em] text-ink-500 uppercase">
            {date.toLocaleDateString("en-US", { month: "short" })}
            <span className="ml-1 font-medium tracking-normal normal-case">{date.toLocaleDateString("en-US", { weekday: "short" })}</span>
          </span>
        </motion.span>
      ) : (
        <motion.span
          key="empty"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="mt-1.5 block font-display text-lg text-ink-500 transition-colors group-hover:text-ink"
        >
          Add date
        </motion.span>
      )}
    </AnimatePresence>
  );
}

/**
 * Starts with the dates and guests from the visitor's search (if any).
 * With Hostaway + Stripe configured: greys out booked nights, shows Hostaway's
 * live price, and "Book now" opens Stripe Checkout. Without keys it falls back
 * to an estimate from the starting rate and booking is by request.
 */
export default function BookingCard({ suite, initial = {} }: { suite: Suite; initial?: Stay }) {
  // Past check-in dates from an old link are ignored.
  const [checkIn, setCheckIn] = useState<Date | null>(() => {
    const d = initial.checkIn ? parseISODate(initial.checkIn) : null;
    return d && !isBefore(d, new Date()) ? d : null;
  });
  const [checkOut, setCheckOut] = useState<Date | null>(() => (checkIn && initial.checkOut ? parseISODate(initial.checkOut) : null));
  // Never more guests than this suite sleeps.
  const [guests, setGuests] = useState(Math.min(initial.guests ?? 2, suite.guests));
  const [calendar, setCalendar] = useState(false);

  const nights = checkIn && checkOut ? nightsBetween(checkIn, checkOut) : 0;
  const subtotal = suite.priceFrom * nights;

  // Live data: booked nights for the calendar, and whether online booking is on.
  const [live, setLive] = useState<{ configured: boolean | null; blocked: Set<string> }>({ configured: null, blocked: new Set() });
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/availability?suite=${suite.slug}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((d: { configured?: boolean; blocked?: string[] }) =>
        setLive({ configured: d.configured !== false, blocked: new Set(d.blocked ?? []) }),
      )
      .catch((e: Error) => e.name !== "AbortError" && setLive({ configured: false, blocked: new Set() }));
    return () => ctl.abort();
  }, [suite.slug]);

  // Live quote for the chosen stay; keyed so stale answers are ignored.
  const stayKey = live.configured && checkIn && checkOut ? `${toISODate(checkIn)}|${toISODate(checkOut)}|${guests}` : null;
  const [quote, setQuote] = useState<{ key: string; data: QuoteResponse } | null>(null);
  useEffect(() => {
    if (!stayKey) return;
    const ctl = new AbortController();
    const [ci, co, g] = stayKey.split("|");
    fetch(`/api/quote?${new URLSearchParams({ suite: suite.slug, checkIn: ci, checkOut: co, guests: g })}`, { signal: ctl.signal })
      .then((r) => r.json())
      .then((data: QuoteResponse) => setQuote({ key: stayKey, data }))
      .catch((e: Error) => {
        if (e.name !== "AbortError") setQuote({ key: stayKey, data: { ok: false, reason: "We couldn’t load live prices. Please try again." } });
      });
    return () => ctl.abort();
  }, [stayKey, suite.slug]);
  const liveQuote = quote && quote.key === stayKey ? quote.data : null;
  const quoting = !!stayKey && !liveQuote;

  const [booking, setBooking] = useState(false);
  const [bookError, setBookError] = useState<string | null>(null);

  async function book() {
    setBookError(null);
    if (!checkIn || !checkOut) return setCalendar(true);
    if (live.configured === false) {
      return setBookError("Online booking opens soon — send us a request and we’ll confirm your dates.");
    }
    if (liveQuote && !liveQuote.ok) return setBookError(liveQuote.reason);
    setBooking(true);
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ suite: suite.slug, checkIn: toISODate(checkIn), checkOut: toISODate(checkOut), guests }),
      });
      const data = (await res.json()) as { url?: string; error?: string };
      if (data.url) return window.location.assign(data.url); // keep the spinner while Stripe loads
      setBookError(data.error ?? "Something went wrong. Please try again.");
    } catch {
      setBookError("Something went wrong. Please try again.");
    }
    setBooking(false);
  }

  // Which date field the calendar is filling, for the brass underline.
  const activeField = calendar ? (checkIn && !checkOut ? "out" : "in") : null;
  const dateField =
    "group relative flex flex-col justify-center px-5 py-4 text-left transition-colors duration-300 hover:bg-bone/60";

  return (
    <div id="book" className="scroll-mt-28 shadow-[0_30px_60px_-30px_rgba(0,0,0,0.3)]">
      {/* Header tier */}
      <div className="grain relative bg-ink px-7 py-6 text-white">
        <div className="relative flex items-center justify-between gap-4">
          <p className="flex items-center gap-3">
            <span className="h-2 w-2 rotate-45 bg-brass-300" />
            <span className="font-display text-xl">Reserve Suite {suite.unit}</span>
          </p>
          {suite.reviews > 0 ? (
            <span className="flex items-center gap-1.5 text-sm">
              <Star size={13} fill="currentColor" strokeWidth={0} className="text-brass-300" />
              <span className="font-semibold">{suite.rating.toFixed(1)}</span>
              <span className="text-white/60">({suite.reviews})</span>
            </span>
          ) : (
            <span className="eyebrow text-brass-300">New</span>
          )}
        </div>
        <div className="relative mt-5 flex items-end justify-between gap-4 border-t border-white/15 pt-5">
          <p>
            <span className="text-xs text-white/60">from </span>
            <span className="font-display text-4xl">${suite.priceFrom}</span>
            <span className="text-sm text-white/60"> / night</span>
          </p>
          <AnimatePresence mode="wait" initial={false}>
            {nights > 0 && checkIn && checkOut ? (
              <motion.p
                key="summary"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.3, ease }}
                className="flex items-center gap-1.5 pb-1 text-[0.65rem] font-semibold tracking-[0.14em] whitespace-nowrap uppercase"
              >
                <span className="text-brass-300">{short(checkIn)}</span>
                <ArrowRight size={11} className="text-white/50" />
                <span className="text-brass-300">{short(checkOut)}</span>
                <span className="text-white/40">·</span>
                <span className="text-white/80">
                  {nights} night{nights > 1 ? "s" : ""}
                </span>
              </motion.p>
            ) : (
              <motion.p
                key="hint"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="pb-1 text-xs text-white/55"
              >
                + tax
              </motion.p>
            )}
          </AnimatePresence>
        </div>
      </div>

      {/* Body */}
      <div className="border border-t-0 border-line bg-paper p-4 min-[380px]:p-6 sm:p-7">
        <div className="border border-line">
          <div className="relative grid grid-cols-2 divide-x divide-line">
            <button type="button" onClick={() => setCalendar(true)} aria-expanded={calendar} className={dateField}>
              <span className="eyebrow text-ink-500">Check in</span>
              <DateValue date={checkIn} />
              {activeField === "in" && (
                <motion.span layoutId="booking-active" className="absolute inset-x-5 bottom-0 h-[2px] bg-brass-500" transition={{ duration: 0.45, ease }} />
              )}
            </button>
            <button type="button" onClick={() => setCalendar(true)} aria-expanded={calendar} className={`${dateField} pl-8`}>
              <span className="eyebrow text-ink-500">Check out</span>
              <DateValue date={checkOut} />
              {activeField === "out" && (
                <motion.span layoutId="booking-active" className="absolute inset-x-5 bottom-0 h-[2px] bg-brass-500" transition={{ duration: 0.45, ease }} />
              )}
            </button>

            {/* Seam: arrow, then the nights count */}
            <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
              <AnimatePresence mode="wait" initial={false}>
                {nights > 0 ? (
                  <motion.span
                    key="nights"
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    transition={{ duration: 0.35, ease }}
                    className="flex h-10 w-10 flex-col items-center justify-center rounded-full bg-ink text-white ring-4 ring-paper"
                  >
                    <span className="font-display text-sm leading-none">{nights}</span>
                    <span className="text-[0.45rem] font-semibold tracking-[0.14em] uppercase">night{nights > 1 ? "s" : ""}</span>
                  </motion.span>
                ) : (
                  <motion.span
                    key="arrow"
                    initial={{ scale: 0.5, opacity: 0 }}
                    animate={{ scale: 1, opacity: 1 }}
                    exit={{ scale: 0.5, opacity: 0 }}
                    transition={{ duration: 0.35, ease }}
                    className="flex h-7 w-7 items-center justify-center rounded-full border border-line bg-paper text-ink-500"
                  >
                    <ArrowRight size={12} />
                  </motion.span>
                )}
              </AnimatePresence>
            </span>
          </div>

          {/* Guests */}
          <div className="flex items-center justify-between gap-3 border-t border-line px-4 py-4 min-[380px]:px-5">
            <div className="flex items-center gap-4">
              <span className="hidden h-10 w-10 min-[360px]:flex shrink-0 items-center justify-center rounded-full border border-brass-500/40 text-brass-700">
                <Users size={16} strokeWidth={1.4} />
              </span>
              <span>
                <span className="eyebrow block text-ink-500">Guests</span>
                <span className="mt-0.5 flex items-baseline gap-2">
                  <AnimatePresence mode="popLayout" initial={false}>
                    <motion.span
                      key={guests}
                      initial={{ y: 10, opacity: 0 }}
                      animate={{ y: 0, opacity: 1 }}
                      exit={{ y: -10, opacity: 0 }}
                      transition={{ duration: 0.3, ease }}
                      className="font-display text-3xl leading-none tabular-nums"
                    >
                      {guests}
                    </motion.span>
                  </AnimatePresence>
                  <span className="text-xs text-ink-500">of {suite.guests} max</span>
                </span>
              </span>
            </div>
            <span className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Fewer guests"
                disabled={guests <= 1}
                onClick={() => setGuests((g) => g - 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line transition-colors hover:border-ink hover:bg-ink hover:text-white disabled:pointer-events-none disabled:opacity-30"
              >
                <Minus size={13} />
              </button>
              <button
                type="button"
                aria-label="More guests"
                disabled={guests >= suite.guests}
                onClick={() => setGuests((g) => g + 1)}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-line transition-colors hover:border-ink hover:bg-ink hover:text-white disabled:pointer-events-none disabled:opacity-30"
              >
                <Plus size={13} />
              </button>
            </span>
          </div>
        </div>

        <AnimatePresence initial={false}>
          {calendar && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.5, ease }}
              className="overflow-hidden"
            >
              <div className="pt-6">
                <DateRangeCalendar
                  singleMonth
                  checkIn={checkIn}
                  checkOut={checkOut}
                  blockedNights={live.blocked}
                  onChange={(a, b) => {
                    setCheckIn(a);
                    setCheckOut(b);
                    setBookError(null);
                    if (a && b) setCalendar(false);
                  }}
                  onDone={() => setCalendar(false)}
                />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Live price from Hostaway */}
        <AnimatePresence initial={false}>
          {nights > 0 && live.configured && (
            <motion.div
              key="live"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.5, ease }}
              className="overflow-hidden"
            >
              {quoting || !liveQuote ? (
                <p className="mt-6 flex items-center gap-3 bg-bone p-5 text-sm text-ink-500" aria-live="polite">
                  <Loader2 size={15} className="animate-spin text-brass-700" /> Checking live availability and price…
                </p>
              ) : liveQuote.ok ? (
                <dl className="mt-6 space-y-3 bg-bone p-5 text-sm" aria-live="polite">
                  {liveQuote.lines.map((l, i) => (
                    <div key={i} className="flex justify-between gap-4 text-ink-500">
                      <dt>{l.label}</dt>
                      <dd className="tabular-nums">{money(l.amount, liveQuote.currency)}</dd>
                    </div>
                  ))}
                  <div className="flex justify-between text-ink-500">
                    <dt className="flex items-center gap-2">
                      Platform service fee
                      <span className="eyebrow rounded-full bg-paper px-2 py-0.5 text-[0.55rem] text-brass-700">Book direct</span>
                    </dt>
                    <dd className="tabular-nums">{money(0, liveQuote.currency)}</dd>
                  </div>
                  <div className="flex items-baseline justify-between border-t border-line pt-3">
                    <dt className="font-semibold">
                      Total · {liveQuote.nights} night{liveQuote.nights > 1 ? "s" : ""}
                    </dt>
                    <dd className="font-display text-2xl tabular-nums">{money(liveQuote.total, liveQuote.currency)}</dd>
                  </div>
                </dl>
              ) : (
                <p className="mt-6 flex items-start gap-3 border-l-2 border-brass-500 bg-bone p-5 text-sm text-ink" aria-live="polite">
                  <Info size={15} className="mt-0.5 shrink-0 text-brass-700" /> {liveQuote.reason}
                </p>
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Estimate (no live connection) */}
        <AnimatePresence initial={false}>
          {nights > 0 && live.configured === false && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.5, ease }}
              className="overflow-hidden"
            >
              <dl className="mt-6 space-y-3 bg-bone p-5 text-sm">
                <div className="flex justify-between text-ink-500">
                  <dt>
                    ${suite.priceFrom} × {nights} night{nights > 1 ? "s" : ""}
                  </dt>
                  <dd className="tabular-nums">${subtotal.toLocaleString()}</dd>
                </div>
                <div className="flex justify-between text-ink-500">
                  <dt className="flex items-center gap-2">
                    Platform service fee
                    <span className="eyebrow rounded-full bg-paper px-2 py-0.5 text-[0.55rem] text-brass-700">Book direct</span>
                  </dt>
                  <dd className="tabular-nums">$0</dd>
                </div>
                <div className="flex items-baseline justify-between border-t border-line pt-3">
                  <dt className="font-semibold">Estimated subtotal</dt>
                  <dd className="font-display text-2xl tabular-nums">${subtotal.toLocaleString()}</dd>
                </div>
                <p className="text-xs text-ink-500">Final rate, taxes and fees confirmed before you pay.</p>
              </dl>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Actions */}
        <button
          type="button"
          onClick={book}
          disabled={booking || quoting || (!!liveQuote && !liveQuote.ok)}
          aria-busy={booking}
          className="group relative mt-6 flex w-full items-center justify-center gap-3 overflow-hidden bg-brass-300 py-4 text-xs font-semibold tracking-[0.22em] text-ink uppercase transition-colors duration-500 hover:text-white disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:text-ink"
        >
          <span className="absolute inset-0 translate-y-full bg-ink transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:translate-y-0 group-disabled:translate-y-full" />
          {booking ? (
            <>
              <Loader2 size={14} className="relative animate-spin" />
              <span className="relative">Opening secure checkout…</span>
            </>
          ) : (
            <>
              <span className="relative">{checkIn && checkOut ? "Book now" : "Choose dates"}</span>
              <ArrowRight size={14} className="relative transition-transform duration-500 group-hover:translate-x-1" />
            </>
          )}
        </button>
        {bookError && (
          <p role="alert" className="mt-3 text-center text-xs text-ink">
            {bookError}{" "}
            <Link href={`/contact?suite=${suite.unit}`} className="link-line pb-0.5 font-semibold">
              Contact us
            </Link>
          </p>
        )}
        <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-ink-500">
          {live.configured ? (
            <>
              <Lock size={11} className="text-brass-700" /> Secure payment by Stripe · Review before you pay
            </>
          ) : (
            <>
              You won&rsquo;t be charged yet.{" "}
              <Link href="/contact" className="link-line pb-0.5 font-semibold text-ink">
                Ask a question
              </Link>
            </>
          )}
        </p>

        <ul className="mt-6 space-y-2.5 border-t border-line pt-5 text-xs text-ink-500">
          <li className="flex items-center gap-3">
            <span className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brass-500" /> Best rate guaranteed — no Airbnb fees
          </li>
          <li className="flex items-center gap-3">
            <span className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brass-500" /> {policySummary(suite.cancellation)}
          </li>
          <li className="flex items-center gap-3">
            <span className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brass-500" /> Self check-in any time after {formatHour(suite.checkIn)}
          </li>
        </ul>
      </div>
    </div>
  );
}
