// lib/store/shippingCore.ts — Jon 12-17 Dec #13: the sticker store's checkout with live carrier rates.
// PURE (no fetch, no env): scripts/store-core.test.mjs runs it as is under Node.
//
// Price: US$25.00 a roll of 100, shipping extra at the carrier's live rate, everything charged in
// USD. Shipping goes to Canada and the US only. Rates come from Shippo (Canada Post and whatever
// other carriers the account has); a rate quoted in another currency is converted to USD and
// rounded UP to the cent, so the shop never ships at a loss on rounding.

export const STICKER_UNIT_CENTS = 2500;
export const STICKER_UNIT_LABEL = 'ReFitIQ QR stickers, roll of 100';
export const MAX_ROLLS = 50;
export const SHIP_COUNTRIES = ['CA', 'US'] as const;
export type ShipCountry = (typeof SHIP_COUNTRIES)[number];

export type ShipAddress = {
  name: string;
  street1: string;
  street2?: string;
  city: string;
  state: string;
  zip: string;
  country: ShipCountry;
  phone?: string;
  email: string;
};

const PROVINCES = ['AB', 'BC', 'MB', 'NB', 'NL', 'NS', 'NT', 'NU', 'ON', 'PE', 'QC', 'SK', 'YT'];
const STATES = 'AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY PR'.split(' ');

const clean = (s: unknown, max = 120) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The address as Shippo and the label need it, or why it cannot be used. */
export function validateAddress(raw: Record<string, unknown>): { ok: true; address: ShipAddress } | { ok: false; errors: string[] } {
  const country = clean(raw.country, 2).toUpperCase();
  const state = clean(raw.state, 40).toUpperCase();
  let zip = clean(raw.zip, 12).toUpperCase();
  const a = {
    name: clean(raw.name, 80),
    street1: clean(raw.street1, 120),
    street2: clean(raw.street2, 120) || undefined,
    city: clean(raw.city, 60),
    state,
    zip,
    country: country as ShipCountry,
    phone: clean(raw.phone, 30) || undefined,
    email: clean(raw.email, 120).toLowerCase(),
  };
  const errors: string[] = [];
  if (!(SHIP_COUNTRIES as readonly string[]).includes(country)) errors.push('We ship to Canada and the US.');
  if (!a.name) errors.push('Name');
  if (!a.street1) errors.push('Street address');
  if (!a.city) errors.push('City');
  if (country === 'CA') {
    if (!PROVINCES.includes(state)) errors.push('Province (two letters, e.g. BC)');
    zip = zip.replace(/\s+/g, '');
    if (!/^[ABCEGHJ-NPRSTVXY]\d[ABCEGHJ-NPRSTV-Z]\d[ABCEGHJ-NPRSTV-Z]\d$/.test(zip)) errors.push('Postal code (e.g. V6B 1A1)');
    else a.zip = `${zip.slice(0, 3)} ${zip.slice(3)}`;
  } else if (country === 'US') {
    if (!STATES.includes(state)) errors.push('State (two letters, e.g. WA)');
    if (!/^\d{5}(-\d{4})?$/.test(zip)) errors.push('ZIP code (e.g. 98101)');
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email)) errors.push('Email (for the receipt and tracking)');
  return errors.length ? { ok: false, errors } : { ok: true, address: a };
}

export type RollSize = { weightG: number; lengthCm: number; widthCm: number; heightCm: number };
export type Parcel = { length: string; width: string; height: string; distance_unit: 'cm'; weight: string; mass_unit: 'g' };

/**
 * The boxes for `qty` rolls: rolls stacked in one box up to `perBox`, the rest in more boxes, each
 * with `packagingG` of box and padding.
 */
export function parcelsFor(qty: number, roll: RollSize, perBox = 10, packagingG = 80): Parcel[] {
  const n = Math.max(1, Math.min(MAX_ROLLS, Math.floor(qty)));
  const out: Parcel[] = [];
  for (let left = n; left > 0; left -= perBox) {
    const k = Math.min(perBox, left);
    out.push({
      length: String(Math.ceil(roll.lengthCm + 1)),
      width: String(Math.ceil(roll.widthCm + 1)),
      height: String(Math.ceil(roll.heightCm * k + 1)),
      distance_unit: 'cm',
      weight: String(Math.ceil(roll.weightG * k + packagingG)),
      mass_unit: 'g',
    });
  }
  return out;
}

/** An amount in `currency` as USD cents, rounded UP; null for a currency with no rate. */
export function toUsdCents(amount: string | number, currency: string, fx: Record<string, number>): number | null {
  const n = Number(amount);
  if (!Number.isFinite(n) || n < 0) return null;
  const c = String(currency || '').toUpperCase();
  if (c === 'USD') return Math.round(n * 100);
  const rate = fx[c];
  if (!(rate > 0)) return null;
  // the product in cents, rounded up (a tenth of a cent of float noise does not count)
  return Math.ceil(Math.round(n * rate * 100 * 1000) / 1000);
}

export type ShippoRate = {
  object_id: string;
  provider: string;
  servicelevel?: { name?: string; token?: string } | null;
  amount: string;
  currency: string;
  estimated_days?: number | null;
  duration_terms?: string | null;
};

export type StoreRate = { id: string; carrier: string; service: string; usdCents: number; days: number | null; label: string };

/** "Canada Post Expedited Parcel, about 2 days" */
export function rateLabel(r: Pick<StoreRate, 'carrier' | 'service' | 'days'>): string {
  const days = r.days == null ? '' : `, about ${r.days} business day${r.days === 1 ? '' : 's'}`;
  return `${r.carrier} ${r.service}`.trim() + days;
}

/**
 * Shippo's rates as the checkout offers them: priced in USD cents, cheapest first (then fastest),
 * one per carrier service, rates with no price or an unknown currency left out, at most `max`.
 * `providers` (e.g. ['Canada Post', 'UPS']) keeps only those carriers when given.
 */
export function shapeRates(rates: ShippoRate[], fx: Record<string, number>, opts: { providers?: string[] | null; max?: number } = {}): StoreRate[] {
  const keep = opts.providers?.length ? new Set(opts.providers.map((p) => p.toLowerCase())) : null;
  const byService = new Map<string, StoreRate>();
  for (const r of rates ?? []) {
    if (!r?.object_id || !r.provider) continue;
    if (keep && !keep.has(r.provider.toLowerCase())) continue;
    const usdCents = toUsdCents(r.amount, r.currency, fx);
    if (usdCents == null || usdCents <= 0) continue;
    const service = clean(r.servicelevel?.name, 80) || clean(r.servicelevel?.token, 80) || 'Shipping';
    const days = Number.isFinite(Number(r.estimated_days)) && r.estimated_days != null ? Number(r.estimated_days) : null;
    const s: StoreRate = { id: r.object_id, carrier: clean(r.provider, 40), service, usdCents, days, label: '' };
    s.label = rateLabel(s);
    const key = `${s.carrier}|${s.service}`.toLowerCase();
    const had = byService.get(key);
    if (!had || s.usdCents < had.usdCents) byService.set(key, s);
  }
  return [...byService.values()]
    .sort((a, b) => a.usdCents - b.usdCents || (a.days ?? 99) - (b.days ?? 99) || a.label.localeCompare(b.label))
    .slice(0, opts.max ?? 8);
}

/** What the customer pays, in USD cents. */
export function orderTotals(qty: number, shippingCents: number): { qty: number; stickersCents: number; shippingCents: number; totalCents: number } {
  const n = Math.max(1, Math.min(MAX_ROLLS, Math.floor(qty)));
  const ship = Math.max(0, Math.round(shippingCents));
  return { qty: n, stickersCents: n * STICKER_UNIT_CENTS, shippingCents: ship, totalCents: n * STICKER_UNIT_CENTS + ship };
}

export const usd = (cents: number) => `US$${(cents / 100).toFixed(2)}`;

/** The one switch: the new checkout only when STICKER_STORE_LIVE is "1"; the Payment Link until then. */
export function storeLive(env: Record<string, string | undefined>): boolean {
  return env.STICKER_STORE_LIVE === '1';
}

/** Is the rate the checkout was given still the one the customer saw? (same id, same price ± a cent) */
export function sameQuote(seen: { id: string; usdCents: number }, now: { id: string; usdCents: number }): boolean {
  return seen.id === now.id && Math.abs(seen.usdCents - now.usdCents) <= 1;
}
