import type Stripe from "stripe";
import { fulfilCheckout } from "@/lib/fulfil";
import { stripe } from "@/lib/stripe";

/**
 * POST /api/stripe/webhook — optional backup. Bookings are fulfilled when the
 * guest returns to /booking/confirmed; this also catches guests who close the
 * tab before that page loads. To enable: Stripe dashboard → Developers →
 * Webhooks → endpoint https://<domain>/api/stripe/webhook with the events
 * checkout.session.completed and checkout.session.async_payment_succeeded,
 * then set STRIPE_WEBHOOK_SECRET.
 */
export async function POST(req: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const signature = req.headers.get("stripe-signature");
  if (!secret || !signature) return new Response("Webhook not configured", { status: 400 });

  let event: Stripe.Event;
  try {
    // Signature is computed over the raw body, so read it as text.
    event = stripe().webhooks.constructEvent(await req.text(), signature, secret);
  } catch (err) {
    console.error("[webhook] bad signature", err);
    return new Response("Invalid signature", { status: 400 });
  }

  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    try {
      await fulfilCheckout((event.data.object as Stripe.Checkout.Session).id);
    } catch (err) {
      // Non-2xx makes Stripe retry with backoff; fulfilment is idempotent.
      console.error("[webhook] fulfilment failed", err);
      return new Response("Fulfilment failed", { status: 500 });
    }
  }

  return Response.json({ received: true });
}
