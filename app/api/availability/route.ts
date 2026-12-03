import { addDays, toISODate } from "@/lib/date";
import { getCalendar, hostawayConfigured } from "@/lib/hostaway";
import { getSuite } from "@/lib/live-suites";

/**
 * GET /api/availability?suite=suite-316
 * Booked nights for the next year, for greying out the booking calendar.
 * `configured: false` means Hostaway keys aren't set (phase-1 behaviour).
 */
export async function GET(req: Request) {
  const suite = await getSuite(new URL(req.url).searchParams.get("suite") ?? "");
  if (!suite) return Response.json({ error: "Unknown suite" }, { status: 404 });
  if (!hostawayConfigured()) return Response.json({ configured: false, blocked: [] });

  try {
    const today = new Date();
    const days = await getCalendar(suite.id, toISODate(today), toISODate(addDays(today, 365)));
    const blocked = days.filter((d) => !d.available).map((d) => d.date);
    // Suites that don't take same-day bookings: today can't be a check-in.
    if (suite.sameDayBooking === false && !blocked.includes(toISODate(today))) blocked.unshift(toISODate(today));
    return Response.json(
      { configured: true, blocked },
      { headers: { "Cache-Control": "private, max-age=60" } },
    );
  } catch (err) {
    console.error("[availability]", err);
    // Calendar stays usable; prices and booking re-check on the server anyway.
    return Response.json({ configured: true, blocked: [], degraded: true });
  }
}
