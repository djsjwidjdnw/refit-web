import { NextResponse } from 'next/server';
import { storeLive, validateAddress, MAX_ROLLS } from '@/lib/store/shippingCore';
import { quoteShipment, storeConfig } from '@/lib/store/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// POST /api/store/rates { qty, address } -> live carrier rates in USD (Jon 12-17 Dec #13).
// Off (404) until STICKER_STORE_LIVE is "1": the Payment Link sells the stickers until then.
export async function POST(request: Request) {
  if (!storeLive(process.env)) return NextResponse.json({ error: 'Not open yet.' }, { status: 404 });
  const cfg = storeConfig();
  if (!cfg) return NextResponse.json({ error: 'The store is not set up yet.' }, { status: 503 });
  let body: { qty?: unknown; address?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Bad request.' }, { status: 400 });
  }
  const qty = Math.floor(Number(body.qty));
  if (!(qty >= 1 && qty <= MAX_ROLLS)) return NextResponse.json({ error: `1 to ${MAX_ROLLS} rolls.` }, { status: 400 });
  const v = validateAddress(body.address ?? {});
  if (!v.ok) return NextResponse.json({ error: 'Check the address.', fields: v.errors }, { status: 400 });
  try {
    const q = await quoteShipment(cfg, v.address, qty);
    if (!q.rates.length) return NextResponse.json({ error: 'No carrier can ship to that address. Check it and try again.' }, { status: 422 });
    return NextResponse.json({ shipmentId: q.shipmentId, rates: q.rates });
  } catch (e) {
    console.error('store rates', e);
    return NextResponse.json({ error: 'Shipping rates are not available just now. Try again in a minute.' }, { status: 502 });
  }
}
