import { checkStay, readStay } from "@/lib/booking";
import { hostawayConfigured } from "@/lib/hostaway";
import { stripe, stripeConfigured, toMinor } from "@/lib/stripe";
import { stayQuery } from "@/lib/stay";

/**
 * POST /api/checkout  { suite, checkIn, checkOut, guests }
 * Re-validates the stay against the live calendar, prices it in Hostaway, and
 * opens a Stripe-hosted Checkout for that exact amount. The reservation is
 * created in Hostaway by the webhook once payment succeeds.
 */
export async function POST(req: Request) {
  if (!hostawayConfigured() || !stripeConfigured()) {
    return Response.json({ error: "Online booking isn’t available yet. Please send us a request instead." }, { status: 503 });
  }

  const stay = readStay((await req.json().catch(() => ({}))) as Record<string, unknown>);
  if (!stay) return Response.json({ error: "Missing stay details." }, { status: 400 });

  try {
    const result = await checkStay(stay, true);
    if (!result.ok) return Response.json({ error: result.reason }, { status: 409 });
    const { suite, nights, quote } = result;
    const guests = Math.floor(stay.guests);

    const origin = process.env.SITE_URL?.replace(/\/$/, "") || new URL(req.url).origin;
    const metadata = {
      listingId: String(suite.id),
      suite: suite.slug,
      unit: suite.unit,
      checkIn: stay.checkIn,
      checkOut: stay.checkOut,
      guests: String(guests),
    };
    const summary = `${stay.checkIn} → ${stay.checkOut} · ${nights} night${nights > 1 ? "s" : ""} · ${guests} guest${guests > 1 ? "s" : ""}`;

    const session = await stripe().checkout.sessions.create({
      mode: "payment",
      // US guests: charge in USD only (no Adaptive Pricing currency picker).
      adaptive_pricing: { enabled: false },
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: quote.currency.toLowerCase(),
            unit_amount: toMinor(quote.total),
            product_data: {
              name: `Suite ${suite.unit} — ${suite.title}`,
              description: `The George, Klamath Falls · ${summary}`,
              images: suite.images.slice(0, 1),
            },
          },
        },
      ],
      customer_creation: "always",
      billing_address_collection: "auto",
      phone_number_collection: { enabled: true },
      metadata,
      payment_intent_data: { metadata, description: `Suite ${suite.unit} · ${summary}` },
      // Short window: dates aren't held in Hostaway while the guest pays.
      expires_at: Math.floor(Date.now() / 1000) + 30 * 60,
      success_url: `${origin}/booking/confirmed?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${origin}/suites/${suite.slug}${stayQuery({ checkIn: stay.checkIn, checkOut: stay.checkOut, guests })}`,
    });

    return Response.json({ url: session.url });
  } catch (err) {
    console.error("[checkout]", err);
    return Response.json({ error: "We couldn’t start checkout just now. Please try again in a moment." }, { status: 502 });
  }
}
