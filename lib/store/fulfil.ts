// lib/store/fulfil.ts — Jon 12-17 Dec #14: after payment. The order is marked paid, its label is
// bought for the chosen rate (the same carrier service quoted again if the rate has expired), the
// customer gets the receipt and tracking, and support@ gets the order with the label PDF to print.
// Safe to run twice (Stripe retries a webhook): each step is claimed in the database first and is
// skipped once done.
import type Stripe from 'stripe';
import { usd } from './shippingCore';
import { buyLabel, ordersDb, quoteShipment, sendEmail, type Label, type OrderRow, type StoreConfig } from './server';

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

export type FulfilResult = { order: string | null; steps: string[] };

export async function fulfilSession(cfg: StoreConfig, sessionId: string): Promise<FulfilResult> {
  const steps: string[] = [];
  if (!cfg.stripe) return { order: null, steps: ['stripe not set up'] };
  const session: Stripe.Checkout.Session = await cfg.stripe.checkout.sessions.retrieve(sessionId);
  if (session.metadata?.kind !== 'sticker_order') return { order: null, steps: ['not a sticker order'] };
  if (session.payment_status !== 'paid') return { order: session.metadata.order_id ?? null, steps: [`not paid (${session.payment_status})`] };
  const db = ordersDb();
  const orderId = String(session.metadata.order_id ?? '');
  const { data: found } = await db.from('sticker_orders').select('*').eq('id', orderId).eq('stripe_session_id', session.id).maybeSingle();
  if (!found) return { order: orderId || null, steps: ['order not found'] };
  let order = found as OrderRow;

  // 1. paid (once)
  if (order.status === 'pending') {
    const mismatch = session.amount_total != null && session.amount_total !== order.total_cents ? `paid ${session.amount_total} for ${order.total_cents}` : null;
    await db
      .from('sticker_orders')
      .update({ status: 'paid', paid_at: new Date().toISOString(), stripe_payment_intent: typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id ?? null, last_error: mismatch })
      .eq('id', order.id)
      .eq('status', 'pending');
    steps.push('paid');
  }

  // 2. the label: claimed so two deliveries of the event never buy two labels
  const { data: claim } = await db.from('sticker_orders').update({ status: 'buying_label' }).eq('id', order.id).in('status', ['paid', 'label_failed']).select('*');
  if (claim?.length) {
    order = claim[0] as OrderRow;
    let label: Label | null = null;
    let err: string | null = null;
    try {
      label = await buyLabel(cfg, order.rate_id!);
      if (label.status !== 'SUCCESS') {
        // most often an expired rate: the same carrier service, quoted again
        const again = await quoteShipment(cfg, order.address, order.qty);
        const same = again.rates.find((r) => r.carrier === order.carrier && r.service === order.service) ?? null;
        if (same) label = await buyLabel(cfg, same.id);
        if (label?.status !== 'SUCCESS') err = `label: ${(label?.messages ?? []).map((m) => m.text).join('; ') || label?.status || 'failed'}`;
      }
    } catch (e) {
      err = `label: ${e instanceof Error ? e.message : String(e)}`;
    }
    if (label?.status === 'SUCCESS') {
      await db
        .from('sticker_orders')
        .update({ status: 'label_bought', tracking_number: label.tracking_number ?? null, tracking_url: label.tracking_url_provider ?? null, label_url: label.label_url ?? null, label_bought_at: new Date().toISOString(), last_error: null })
        .eq('id', order.id);
      steps.push('label');
    } else {
      await db.from('sticker_orders').update({ status: 'label_failed', last_error: err }).eq('id', order.id);
      steps.push('label failed');
    }
    const { data: fresh } = await db.from('sticker_orders').select('*').eq('id', order.id).single();
    order = fresh as OrderRow;
  }

  // 3. the customer's receipt and tracking (once)
  if (!order.customer_emailed_at) {
    const a = order.address;
    const tracking = order.tracking_url
      ? `<p>Tracking: <a href="${esc(order.tracking_url)}">${esc(order.tracking_number)}</a> (${esc(order.carrier)})</p>`
      : `<p>We will email the tracking number when the parcel ships.</p>`;
    const r = await sendEmail(cfg, {
      to: order.email,
      subject: `Your ReFitIQ sticker order (${order.qty} roll${order.qty === 1 ? '' : 's'})`,
      text: `Thank you. ${order.qty} x ReFitIQ QR stickers, roll of 100: ${usd(order.stickers_cents)}. Shipping (${order.carrier} ${order.service}): ${usd(order.shipping_cents)}. Total: ${usd(order.total_cents)}.\nShips to: ${a.name}, ${a.street1}${a.street2 ? `, ${a.street2}` : ''}, ${a.city} ${a.state} ${a.zip}, ${a.country}.\n${order.tracking_url ? `Tracking: ${order.tracking_url}` : 'Tracking follows when it ships.'}`,
      html: `<p>Thank you for your order.</p><table><tr><td>${order.qty} x ReFitIQ QR stickers, roll of 100</td><td>${usd(order.stickers_cents)}</td></tr><tr><td>Shipping, ${esc(order.carrier)} ${esc(order.service)}</td><td>${usd(order.shipping_cents)}</td></tr><tr><td><b>Total</b></td><td><b>${usd(order.total_cents)}</b></td></tr></table><p>Ships to ${esc(a.name)}, ${esc(a.street1)}${a.street2 ? `, ${esc(a.street2)}` : ''}, ${esc(a.city)} ${esc(a.state)} ${esc(a.zip)}, ${esc(a.country)}.</p>${tracking}`,
    });
    await db.from('sticker_orders').update(r.ok ? { customer_emailed_at: new Date().toISOString() } : { last_error: r.error }).eq('id', order.id);
    steps.push(r.ok ? 'customer emailed' : `customer email: ${r.error}`);
  }

  // 4. support@: the order and the label PDF to print (once)
  if (!order.support_emailed_at) {
    let attachments: { filename: string; content: string }[] | undefined;
    if (order.label_url) {
      try {
        const pdf = await fetch(order.label_url, { signal: AbortSignal.timeout(20_000) });
        if (pdf.ok) attachments = [{ filename: `label-${order.tracking_number ?? order.id}.pdf`, content: Buffer.from(await pdf.arrayBuffer()).toString('base64') }];
      } catch {
        /* the link is in the email either way */
      }
    }
    const a = order.address;
    const r = await sendEmail(cfg, {
      to: cfg.supportEmail,
      subject: `${order.livemode ? '' : '[TEST] '}Sticker order: ${order.qty} roll${order.qty === 1 ? '' : 's'} to ${a.name}${order.status === 'label_failed' ? ' (LABEL NOT BOUGHT)' : ''}`,
      text: `Order ${order.id}\n${order.qty} rolls, total ${usd(order.total_cents)} (shipping ${usd(order.shipping_cents)}, ${order.carrier} ${order.service}).\nShip to: ${a.name}, ${a.street1}${a.street2 ? `, ${a.street2}` : ''}, ${a.city} ${a.state} ${a.zip}, ${a.country}. ${a.phone ?? ''} ${a.email}\n${order.label_url ? `Label: ${order.label_url}\nTracking: ${order.tracking_number}` : `The label was not bought: ${order.last_error ?? ''}. Buy it in Shippo.`}`,
      html: `<p><b>Order ${esc(order.id)}</b>${order.livemode ? '' : ' (test)'}</p><p>${order.qty} rolls, total ${usd(order.total_cents)} (shipping ${usd(order.shipping_cents)}, ${esc(order.carrier)} ${esc(order.service)}).</p><p>Ship to:<br/>${esc(a.name)}<br/>${esc(a.street1)}${a.street2 ? `<br/>${esc(a.street2)}` : ''}<br/>${esc(a.city)} ${esc(a.state)} ${esc(a.zip)}<br/>${esc(a.country)}<br/>${esc(a.phone ?? '')} ${esc(a.email)}</p>${order.label_url ? `<p>The label is attached (<a href="${esc(order.label_url)}">link</a>). Tracking ${esc(order.tracking_number)}.</p>` : `<p><b>The label was not bought</b>: ${esc(order.last_error)}. Buy it in Shippo.</p>`}`,
      attachments,
    });
    await db.from('sticker_orders').update(r.ok ? { support_emailed_at: new Date().toISOString() } : { last_error: r.error }).eq('id', order.id);
    steps.push(r.ok ? 'support emailed' : `support email: ${r.error}`);
  }
  return { order: order.id, steps };
}
