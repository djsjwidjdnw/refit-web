import type { Metadata } from 'next';
import { SUPPORT_EMAIL } from '@/lib/site-content';

// Jon 12-17 Dec #14: where Stripe Checkout returns after paying. The receipt and the tracking
// number come by email (the store's webhook buys the label and sends them).
export const metadata: Metadata = { title: 'Thank you | ReFitIQ', robots: { index: false } };

export default function Thanks() {
  return (
    <section className="container page-hero">
      <div className="eyebrow">Stickers</div>
      <h1>Thank you for your order</h1>
      <p className="lede">
        The receipt is on its way to your email, and the tracking number follows as soon as the label is made. Questions:{' '}
        <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>.
      </p>
    </section>
  );
}
