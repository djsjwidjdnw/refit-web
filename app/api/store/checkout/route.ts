import { NextResponse } from 'next/server';
import { orderTotals, rateLabel, sameQuote, storeLive, validateAddress, MAX_ROLLS, STICKER_UNIT_CENTS, STICKER_UNIT_LABEL } from '@/lib/store/shippingCore';
import { getRate, ordersDb, rateInUsd, storeConfig } from '@/lib/store/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST /api/store/checkout { qty, address, rateId, quotedCents } -> a Stripe Checkout URL
// (Jon 12-17 Dec #13). The rate is read again from Shippo and priced again here: the browser's
// numbers are never charged. Stickers US$25.00 a roll plus the chosen shipping, all in USD.
export async function POST(request: Request) {
  if (!storeLive(process.env)) return NextResponse.json({ error: 'Not open yet.' }, { status: 404 });
  const cfg = storeConfig();
  if (!cfg?.stripe) return NextResponse.json({ error: 'The store is not set up yet.' }, { status: 503 });
  let body: { qty?: unknown; address?: Record<string, unknown>; rateId?: unknown; quotedCents?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  }
  const qty = Math.floor(Number(body.qty));
  if (!(qty >= 1 && qty <= MAX_ROLLS)) return NextResponse.json({ error: `1 to ${MAX_ROLLS} rolls.` }, { status: 400 });
  const v = validateAddress(body.address ?? {});
  if (!v.ok) return NextResponse.json({ error: 'Check the address.', fields: v.errors }, { status: 400 });
  const rateId = String(body.rateId ?? '');
  if (!/^[a-f0-9]{32}$/i.test(rateId)) return NextResponse.json({ error: 'Pick a shipping option.' }, { status: 400 });

  try {
    const rate = await getRate(cfg, rateId);
    const usdCents = await rateInUsd(rate);
    if (usdCents == null) return NextResponse.json({ error: 'That shipping option is not available. Get the rates again.' }, { status: 409 });
    if (!sameQuote({ id: rateId, usdCents: Number(body.quotedCents) }, { id: rate.object_id, usdCents })) {
      return NextResponse.json({ error: 'The shipping price changed. Get the rates again.', usdCents }, { status: 409 });
    }
    const t = orderTotals(qty, usdCents);
    const service = rate.servicelevel?.name || rate.servicelevel?.token || 'Shipping';
    const label = rateLabel({ carrier: rate.provider, service, days: rate.estimated_days ?? null });
    const db = ordersDb();
    const { data: order, error } = await db
      .from('sticker_orders')
      .insert({
        status: 'pending',
        qty: t.qty,
        stickers_cents: t.stickersCents,
        shipping_cents: t.shippingCents,
        total_cents: t.totalCents,
        carrier: rate.provider,
        service,
        rate_id: rate.object_id,
        shipment_id: rate.shipment,
        address: v.address,
        email: v.address.email,
      })
      .select('id')
      .single();
    if (error || !order) throw error ?? new Error('order not saved');

    const session = await cfg.stripe.checkout.sessions.create({
      mode: 'payment',
      // charged in USD, whatever the buyer's country (Adaptive Pricing would show local currency)
      adaptive_pricing: { enabled: false },
      customer_email: v.address.email,
      line_items: [{ quantity: t.qty, price_data: { currency: 'usd', unit_amount: STICKER_UNIT_CENTS, product_data: { name: STICKER_UNIT_LABEL } } }],
      shipping_options: [
        {
          shipping_rate_data: {
            type: 'fixed_amount',
            display_name: label.slice(0, 100),
            fixed_amount: { amount: t.shippingCents, currency: 'usd' },
          },
        },
      ],
      metadata: { kind: 'sticker_order', order_id: order.id },
      payment_intent_data: { metadata: { kind: 'sticker_order', order_id: order.id } },
      success_url: `${cfg.siteUrl}/stickers/thanks?o=${order.id}`,
      cancel_url: `${cfg.siteUrl}/stickers?canceled=1`,
    });
    await db.from('sticker_orders').update({ stripe_session_id: session.id, livemode: session.livemode }).eq('id', order.id);
    return NextResponse.json({ url: session.url });
  } catch (e) {
    console.error('store checkout', e);
    return NextResponse.json({ error: 'Checkout could not start just now. Try again in a minute.' }, { status: 502 });
  }
}
