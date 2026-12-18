'use client';

// Jon 12-17 Dec #13: the sticker checkout with live shipping. How many rolls and where to, then the
// carriers' rates for that address (Canada Post and the others on the Shippo account), then Stripe
// Checkout for the stickers plus the shipping chosen, in USD. Shown only when the store is switched
// on (STICKER_STORE_LIVE); the Payment Link sells the stickers until then.
import { useState } from 'react';

type Rate = { id: string; carrier: string; service: string; usdCents: number; days: number | null; label: string };
const money = (c: number) => `US$${(c / 100).toFixed(2)}`;
const EMPTY = { name: '', email: '', phone: '', street1: '', street2: '', city: '', state: '', zip: '', country: 'CA' };

export function StickerCheckout({ unitCents, maxRolls }: { unitCents: number; maxRolls: number }) {
  const [qty, setQty] = useState(1);
  const [a, setA] = useState(EMPTY);
  const [rates, setRates] = useState<Rate[] | null>(null);
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState<'rates' | 'pay' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setA((x) => ({ ...x, [k]: e.target.value }));
    setRates(null);
    setPick(null);
  };
  const chosen = rates?.find((r) => r.id === pick) ?? null;

  const getRates = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('rates');
    setError(null);
    try {
      const r = await fetch('/api/store/rates', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ qty, address: a }) });
      const j = await r.json();
      if (!r.ok) throw new Error([j.error, ...(j.fields ?? [])].filter(Boolean).join(' '));
      setRates(j.rates);
      setPick(j.rates[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(null);
    }
  };

  const pay = async () => {
    if (!chosen) return;
    setBusy('pay');
    setError(null);
    try {
      const r = await fetch('/api/store/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qty, address: a, rateId: chosen.id, quotedCents: chosen.usdCents }),
      });
      const j = await r.json();
      if (!r.ok) {
        if (r.status === 409) setRates(null);
        throw new Error(j.error);
      }
      window.location.href = j.url;
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(null);
    }
  };

  return (
    <form className="store-checkout" onSubmit={getRates}>
      <label className="store-field">
        Rolls of 100
        <input type="number" min={1} max={maxRolls} value={qty} onChange={(e) => (setQty(Math.max(1, Math.min(maxRolls, Number(e.target.value) || 1))), setRates(null))} required />
      </label>
      <p className="store-subtotal">
        Stickers: {money(qty * unitCents)} <span className="store-unit">plus shipping</span>
      </p>
      <fieldset className="store-address">
        <legend>Ship to</legend>
        <input placeholder="Name" value={a.name} onChange={set('name')} autoComplete="name" required />
        <input placeholder="Email (receipt and tracking)" type="email" value={a.email} onChange={set('email')} autoComplete="email" required />
        <input placeholder="Phone (for the carrier)" value={a.phone} onChange={set('phone')} autoComplete="tel" />
        <input placeholder="Street address" value={a.street1} onChange={set('street1')} autoComplete="address-line1" required />
        <input placeholder="Unit, suite (optional)" value={a.street2} onChange={set('street2')} autoComplete="address-line2" />
        <input placeholder="City" value={a.city} onChange={set('city')} autoComplete="address-level2" required />
        <div className="store-row">
          <input placeholder={a.country === 'CA' ? 'Province (BC)' : 'State (WA)'} value={a.state} onChange={set('state')} autoComplete="address-level1" maxLength={2} required />
          <input placeholder={a.country === 'CA' ? 'Postal code' : 'ZIP'} value={a.zip} onChange={set('zip')} autoComplete="postal-code" required />
        </div>
        <select value={a.country} onChange={set('country')} aria-label="Country">
          <option value="CA">Canada</option>
          <option value="US">United States</option>
        </select>
      </fieldset>
      {!rates ? (
        <button className="btn btn-primary btn-block" type="submit" disabled={busy !== null}>
          {busy === 'rates' ? 'Getting rates…' : 'See shipping options'}
        </button>
      ) : (
        <>
          <fieldset className="store-rates">
            <legend>Shipping</legend>
            {rates.map((r) => (
              <label key={r.id} className="store-rate">
                <input type="radio" name="rate" checked={pick === r.id} onChange={() => setPick(r.id)} />
                <span>{r.label}</span>
                <b>{money(r.usdCents)}</b>
              </label>
            ))}
          </fieldset>
          {chosen ? (
            <p className="store-total">
              Total {money(qty * unitCents + chosen.usdCents)} <span className="store-unit">in USD</span>
            </p>
          ) : null}
          <button className="btn btn-primary btn-block" type="button" onClick={pay} disabled={!chosen || busy !== null}>
            {busy === 'pay' ? 'Opening checkout…' : 'Pay'}
          </button>
        </>
      )}
      {error ? <p className="store-error" role="alert">{error}</p> : null}
    </form>
  );
}
