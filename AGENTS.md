<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Historic George Hotel

Boutique suites in a 1930s building in downtown Klamath Falls, OR. Redesign of historicgeorgehotel.com.

- Phase 1 (this code): layout, design, animations. Suite data is a static snapshot in `lib/data/suites.json`, pulled from the Hostaway booking engine (account 124190, listing IDs = `id`).
- Phase 2 (in progress): live booking. Keys go in `.env.local` (template: `.env.example`); `npm run check:integrations` verifies them read-only.
  - `lib/hostaway.ts` (server-only client), `lib/booking.ts` (validates + prices a stay; never trusts browser amounts), `lib/stripe.ts`, `lib/fulfil.ts` (paid Checkout → Hostaway reservation, idempotent via PaymentIntent metadata, auto-refund if dates were taken or the reservation fails). Fulfilment runs on `/booking/confirmed` (no webhook needed, as in `../my-dream-vacation`); the webhook is an optional backup.
  - Routes: `/api/availability`, `/api/quote`, `/api/checkout` (Stripe-hosted Checkout), `/api/stripe/webhook`; confirmation page `/booking/confirmed`.
  - Without keys everything falls back to phase-1 behaviour (estimate, booking by request). Suite content still comes from `lib/data/suites.json`.
- Theme: black and white with a brass accent (`--color-brass-*` in `app/globals.css`). Fonts: Bodoni Moda (display) + Manrope (body).
