import { checkStay, readStay } from "@/lib/booking";
import { hostawayConfigured } from "@/lib/hostaway";

/**
 * GET /api/quote?suite=suite-316&checkIn=2026-12-10&checkOut=2026-12-13&guests=2
 * Live availability + Hostaway price for a stay.
 */
export async function GET(req: Request) {
  if (!hostawayConfigured()) return Response.json({ configured: false });

  const stay = readStay(Object.fromEntries(new URL(req.url).searchParams));
  if (!stay) return Response.json({ configured: true, ok: false, reason: "Missing stay details." }, { status: 400 });

  try {
    const result = await checkStay(stay);
    if (!result.ok) return Response.json({ configured: true, ok: false, reason: result.reason });
    return Response.json({ configured: true, ok: true, nights: result.nights, ...result.quote });
  } catch (err) {
    console.error("[quote]", err);
    return Response.json(
      { configured: true, ok: false, reason: "We couldn’t load live prices just now. Please try again in a moment." },
      { status: 502 },
    );
  }
}
