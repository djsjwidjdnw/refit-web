// lib/store/server.ts — Jon 12-17 Dec #13/#14: the sticker store's server side. Shippo (rates and
// labels), the CAD -> USD rate, Stripe (the store's own key and webhook secret), the order table
// (service role only) and the two emails. Every secret comes from the environment; nothing here runs
// unless STICKER_STORE_LIVE is "1" (lib/store/shippingCore storeLive), except the webhook, which only
// acts on a session this store made.
import Stripe from 'stripe';
import { createAdminClient } from '@/lib/supabase/admin';
import { parcelsFor, shapeRates, toUsdCents, type RollSize, type ShipAddress, type ShippoRate, type StoreRate } from './shippingCore';

// ── configuration ────────────────────────────────────────────────────────────────────────────
export type StoreConfig = {
  shippoKey: string;
  shipFrom: Record<string, string>;
  roll: RollSize;
  carriers: string[] | null;
  stripe: Stripe | null;
  webhookSecret: string | null;
  emailKey: string | null;
  emailFrom: string;
  supportEmail: string;
  siteUrl: string;
};

const json = <T,>(s: string | undefined, fallback: T): T => {
  try {
    return s ? (JSON.parse(s) as T) : fallback;
  } catch {
    return fallback;
  }
};

/** null when the store is not set up (no Shippo key or ship-from address). */
export function storeConfig(): StoreConfig | null {
  const shippoKey = process.env.SHIPPO_API_KEY;
  const shipFrom = json<Record<string, string> | null>(process.env.STORE_SHIP_FROM, null);
  if (!shippoKey || !shipFrom) return null;
  const stripeKey = process.env.STORE_STRIPE_SECRET_KEY || process.env.STRIPE_SECRET_KEY || '';
  return {
    shippoKey,
    shipFrom,
    // A roll of 100 stickers until Jon gives the packed size and weight (STORE_ROLL, JSON).
    roll: json<RollSize>(process.env.STORE_ROLL, { weightG: 150, lengthCm: 11, widthCm: 11, heightCm: 4 }),
    carriers: process.env.STORE_CARRIERS ? process.env.STORE_CARRIERS.split(',').map((s) => s.trim()).filter(Boolean) : null,
    stripe: stripeKey ? new Stripe(stripeKey) : null,
    webhookSecret: process.env.STORE_WEBHOOK_SECRET || null,
    emailKey: process.env.RESEND_API_KEY || null,
    emailFrom: process.env.STORE_EMAIL_FROM || 'ReFitIQ <onboarding@resend.dev>',
    supportEmail: process.env.STORE_SUPPORT_EMAIL || 'support@refit-iq.com',
    siteUrl: (process.env.NEXT_PUBLIC_SITE_URL || 'https://refit-iq.com').replace(/\/$/, ''),
  };
}

// ── Shippo ───────────────────────────────────────────────────────────────────────────────────
async function shippo<T>(cfg: StoreConfig, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`https://api.goshippo.com/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: `ShippoToken ${cfg.shippoKey}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(25_000),
    cache: 'no-store',
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`Shippo ${r.status}: ${t.slice(0, 300)}`);
  return JSON.parse(t) as T;
}

const shippoAddress = (a: ShipAddress | Record<string, string>) => ({
  name: a.name,
  street1: a.street1,
  street2: a.street2 || undefined,
  city: a.city,
  state: a.state,
  zip: a.zip,
  country: a.country,
  phone: a.phone || undefined,
  email: a.email || undefined,
});

export type Shipment = { object_id: string; rates: ShippoRate[]; address_to: Record<string, string>; messages?: { text?: string }[] };

/** A shipment to `to` for `qty` rolls, with every rate the account's carriers give. */
export async function quoteShipment(cfg: StoreConfig, to: ShipAddress, qty: number): Promise<{ shipmentId: string; rates: StoreRate[] }> {
  const s = await shippo<Shipment>(cfg, 'shipments/', {
    address_from: shippoAddress(cfg.shipFrom),
    address_to: shippoAddress(to),
    parcels: parcelsFor(qty, cfg.roll),
    async: false,
  });
  return { shipmentId: s.object_id, rates: shapeRates(s.rates ?? [], await fxRates(), { providers: cfg.carriers }) };
}

export async function getRate(cfg: StoreConfig, rateId: string): Promise<ShippoRate & { shipment: string }> {
  return shippo(cfg, `rates/${encodeURIComponent(rateId)}`);
}

export async function getShipment(cfg: StoreConfig, id: string): Promise<Shipment> {
  return shippo(cfg, `shipments/${encodeURIComponent(id)}`);
}

export type Label = { status: string; tracking_number?: string; tracking_url_provider?: string; label_url?: string; messages?: { text?: string }[]; object_id: string };

/** Buy the label for a rate (a PDF). Shippo answers SUCCESS with the tracking number and the file. */
export async function buyLabel(cfg: StoreConfig, rateId: string): Promise<Label> {
  return shippo<Label>(cfg, 'transactions/', { rate: rateId, label_file_type: 'PDF_4x6', async: false });
}

// ── CAD -> USD ───────────────────────────────────────────────────────────────────────────────
let fxCache: { at: number; rates: Record<string, number> } | null = null;
/** Today's ECB rates to USD (frankfurter.app), kept six hours; STORE_FX_CAD_USD if that fails. */
export async function fxRates(): Promise<Record<string, number>> {
  if (fxCache && Date.now() - fxCache.at < 6 * 3600_000) return fxCache.rates;
  const fallback = Number(process.env.STORE_FX_CAD_USD || '0.72');
  try {
    const r = await fetch('https://api.frankfurter.app/latest?from=CAD&to=USD', { signal: AbortSignal.timeout(5000), cache: 'no-store' });
    const j = (await r.json()) as { rates?: { USD?: number } };
    const cad = Number(j.rates?.USD);
    if (!(cad > 0.4 && cad < 1.2)) throw new Error('odd rate');
    fxCache = { at: Date.now(), rates: { CAD: cad } };
  } catch {
    fxCache = { at: Date.now() - 5.5 * 3600_000, rates: { CAD: fallback } };
  }
  return fxCache.rates;
}

export async function rateInUsd(r: ShippoRate): Promise<number | null> {
  return toUsdCents(r.amount, r.currency, await fxRates());
}

// ── orders (sticker_orders, 0110: service role only) ─────────────────────────────────────────
export type OrderRow = {
  id: string;
  status: string;
  qty: number;
  stickers_cents: number;
  shipping_cents: number;
  total_cents: number;
  carrier: string | null;
  service: string | null;
  rate_id: string | null;
  shipment_id: string | null;
  address: ShipAddress;
  email: string;
  stripe_session_id: string | null;
  tracking_number: string | null;
  tracking_url: string | null;
  label_url: string | null;
  livemode: boolean;
  customer_emailed_at: string | null;
  support_emailed_at: string | null;
  last_error: string | null;
};

export function ordersDb() {
  const db = createAdminClient();
  if (!db) throw new Error('Server not configured to record orders.');
  return db;
}

// ── email (Resend) ───────────────────────────────────────────────────────────────────────────
export async function sendEmail(
  cfg: StoreConfig,
  m: { to: string; subject: string; text: string; html: string; attachments?: { filename: string; content: string }[] },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!cfg.emailKey) return { ok: false, error: 'email not set up (RESEND_API_KEY)' };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${cfg.emailKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: cfg.emailFrom, to: [m.to], subject: m.subject, text: m.text, html: m.html, attachments: m.attachments }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) return { ok: false, error: `email ${r.status}: ${(await r.text()).slice(0, 200)}` };
  return { ok: true };
}
