import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { storeConfig } from '@/lib/store/server';
import { fulfilSession } from '@/lib/store/fulfil';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

// POST /api/store/webhook — Stripe -> the sticker store (Jon 12-17 Dec #14). Its own endpoint and
// signing secret (STORE_WEBHOOK_SECRET), apart from the subscriptions' /api/stripe/webhook, so the
// store can be tested in Stripe test mode and switched on without touching billing. Acts only on a
// Checkout Session the store made (metadata kind=sticker_order), read again from Stripe.
export async function POST(request: Request) {
  const cfg = storeConfig();
  if (!cfg?.stripe || !cfg.webhookSecret) return NextResponse.json({ error: 'Store webhook not configured.' }, { status: 503 });
  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Missing signature.' }, { status: 400 });
  const raw = await request.text();
  let event: Stripe.Event;
  try {
    event = await cfg.stripe.webhooks.constructEventAsync(raw, signature, cfg.webhookSecret);
  } catch (e) {
    return NextResponse.json({ error: `Signature verification failed: ${e instanceof Error ? e.message : ''}` }, { status: 400 });
  }
  if (event.type !== 'checkout.session.completed' && event.type !== 'checkout.session.async_payment_succeeded') {
    return NextResponse.json({ received: true, ignored: event.type });
  }
  const session = event.data.object as Stripe.Checkout.Session;
  if (session.metadata?.kind !== 'sticker_order') return NextResponse.json({ received: true, ignored: 'not a sticker order' });
  try {
    const r = await fulfilSession(cfg, session.id);
    return NextResponse.json({ received: true, ...r });
  } catch (e) {
    console.error('store webhook', e);
    // 500: Stripe tries again; every step already done is skipped next time
    return NextResponse.json({ error: 'Could not finish the order yet.' }, { status: 500 });
  }
}
