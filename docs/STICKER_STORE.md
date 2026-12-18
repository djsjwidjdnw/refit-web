# Sticker store with live shipping (Jon 12-17 Dec #13-#16)

US$25.00 a roll of 100, shipping extra at the carrier's live rate, charged in USD by Stripe Checkout.
Canada and the US. Built and proven in Shippo test mode and Stripe test mode; **off in production**
until `STICKER_STORE_LIVE=1`. Until then `/stickers` keeps the $35 CAD Payment Link, and the app's
Buy stickers (Settings, menu) opens `/stickers`, so it follows the switch with no app update.

## How it works

1. `/stickers` (when live): rolls and the ship-to address -> `POST /api/store/rates` creates a Shippo
   shipment from `STORE_SHIP_FROM` with the rolls' boxes (`STORE_ROLL`, ten rolls to a box) and lists
   every rate the Shippo account's carriers give (Canada Post and the others), in USD, cheapest first.
   A rate in CAD is converted at today's ECB rate (frankfurter.app; `STORE_FX_CAD_USD` if that fails)
   and rounded up to the cent.
2. `POST /api/store/checkout` reads the chosen rate again from Shippo and prices it again (the
   browser's numbers are never charged), records the order (`sticker_orders`, migration 0110,
   service role only), and opens Stripe Checkout in USD (Adaptive Pricing off): the rolls at
   US$25.00 and the shipping as a fixed shipping option.
3. Stripe calls `POST /api/store/webhook` (its own endpoint and secret, apart from billing's
   `/api/stripe/webhook`): the order is marked paid, the Shippo label is bought for the chosen rate
   (the same carrier service quoted again if the rate expired), the customer gets the receipt and
   tracking, and support@ gets the order with the label PDF attached. Each step is claimed in the
   database first, so a retried webhook never buys a second label or sends a second email.
4. The ops panel (`/ops`) lists the orders: status, total, ship-to, carrier, label PDF, tracking,
   whether the two emails went, and test orders marked.

## Environment (Vercel, never in git; copies in C:\Users\chase\secrets\refitiq\)

| Variable | Test (now) | Live (at the switch) |
|---|---|---|
| `STICKER_STORE_LIVE` | unset | `1` |
| `SHIPPO_API_KEY` | `shippo_test_...` | `shippo_live_...` (Jon's card on the Shippo account) |
| `STORE_SHIP_FROM` | a test address (JSON) | Jon's ship-from address (JSON: name, street1, city, state, zip, country, phone, email) |
| `STORE_ROLL` | default 150 g, 11 x 11 x 4 cm | Jon's packed roll: `{"weightG":..,"lengthCm":..,"widthCm":..,"heightCm":..}` |
| `STORE_CARRIERS` | unset (every carrier) | optional, e.g. `Canada Post,UPS` |
| `STORE_STRIPE_SECRET_KEY` | the Stripe TEST secret key | unset (the live `STRIPE_SECRET_KEY` is used) |
| `STORE_WEBHOOK_SECRET` | from `stripe listen` / the test endpoint | the live endpoint's signing secret |
| `RESEND_API_KEY`, `STORE_EMAIL_FROM` | Resend sandbox | a verified sending domain (refit-iq.com DNS records at the registrar) |
| `STORE_SUPPORT_EMAIL` | default support@refit-iq.com | same |

## Switching it on (item 16)

1. In Shippo: Jon's card on the account, the live API token, and the carriers wanted (Canada Post is
   built in; others by connecting the carrier account). Put the live token in `SHIPPO_API_KEY`.
2. `STORE_SHIP_FROM` and `STORE_ROLL` from Jon.
3. Stripe (live, account Refit-iq): add a webhook endpoint `https://refit-iq.com/api/store/webhook` for
   `checkout.session.completed` and `checkout.session.async_payment_succeeded`; put its signing
   secret in `STORE_WEBHOOK_SECRET`; remove `STORE_STRIPE_SECRET_KEY` so the live key is used.
4. Email: verify the sending domain in Resend (DNS records at refit-iq.com's registrar), then
   `STORE_EMAIL_FROM` = `ReFitIQ <orders@refit-iq.com>`.
5. `STICKER_STORE_LIVE=1`, redeploy. Check `/stickers` shows US$25.00 plus real rates for a Canadian
   and a US address and that Checkout shows the right total in USD (do not pay).
6. Retire the old Payment Link in Stripe (Payment Links, deactivate `plink_1Ufe2E0HWEedbZhUkmCvGUai`),
   and update `lib/store.ts` (price and details) to the new price.

## Tests

`node --experimental-strip-types scripts/store-core.test.mjs`: price, rate handling (USD/CAD, rounding
up, unknown currencies, one per service, cheapest first, carrier filter), quote check, addresses,
parcels, the switch.
