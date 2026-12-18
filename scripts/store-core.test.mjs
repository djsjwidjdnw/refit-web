// Jon 12-17 Dec #13: the sticker store's rate handling and totals (lib/store/shippingCore.ts).
// Run: node --experimental-strip-types scripts/store-core.test.mjs
import assert from 'node:assert';

let passed = 0;
const check = async (name, fn) => {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
};
const core = () => import('../lib/store/shippingCore.ts');

await check('#13 price: US$25.00 a roll, shipping on top, in cents', async () => {
  const c = await core();
  assert.equal(c.STICKER_UNIT_CENTS, 2500);
  assert.deepEqual(c.orderTotals(3, 1844), { qty: 3, stickersCents: 7500, shippingCents: 1844, totalCents: 9344 });
  assert.equal(c.orderTotals(0, 100).qty, 1, 'at least one roll');
  assert.equal(c.orderTotals(999, 0).qty, c.MAX_ROLLS);
  assert.equal(c.usd(9344), 'US$93.44');
});

await check('#13 rate handling: CAD converted and rounded UP to the cent; unknown currencies and free rates dropped', async () => {
  const c = await core();
  const fx = { CAD: 0.7234 };
  assert.equal(c.toUsdCents('18.50', 'USD', fx), 1850);
  assert.equal(c.toUsdCents('18.50', 'CAD', fx), 1339, '18.50 x 0.7234 = 13.3829 -> 13.39');
  assert.equal(c.toUsdCents('14.10', 'CAD', fx), 1020, '14.10 x 0.7234 = 10.19994 -> 10.20');
  assert.equal(c.toUsdCents('10.00', 'CAD', { CAD: 0.72 }), 720, 'an exact cent is not pushed up');
  assert.equal(c.toUsdCents('10', 'EUR', fx), null);
  assert.equal(c.toUsdCents('x', 'USD', fx), null);
  const rates = [
    { object_id: 'r1', provider: 'Canada Post', servicelevel: { name: 'Expedited Parcel' }, amount: '18.50', currency: 'CAD', estimated_days: 2 },
    { object_id: 'r2', provider: 'Canada Post', servicelevel: { name: 'Regular Parcel' }, amount: '14.10', currency: 'CAD', estimated_days: 6 },
    { object_id: 'r3', provider: 'UPS', servicelevel: { name: 'Standard' }, amount: '12.40', currency: 'USD', estimated_days: 4 },
    { object_id: 'r4', provider: 'Canada Post', servicelevel: { name: 'Expedited Parcel' }, amount: '19.00', currency: 'CAD', estimated_days: 2 },
    { object_id: 'r5', provider: 'DHL', servicelevel: { name: 'Express' }, amount: '30', currency: 'EUR', estimated_days: 1 },
    { object_id: 'r6', provider: 'USPS', servicelevel: { name: 'Free' }, amount: '0', currency: 'USD', estimated_days: 9 },
  ];
  const shaped = c.shapeRates(rates, fx);
  assert.deepEqual(shaped.map((r) => [r.id, r.usdCents]), [['r2', 1020], ['r3', 1240], ['r1', 1339]], 'cheapest first; one per service; EUR and free gone');
  assert.equal(shaped[0].label, 'Canada Post Regular Parcel, about 6 business days');
  assert.deepEqual(c.shapeRates(rates, fx, { providers: ['canada post'] }).map((r) => r.id), ['r2', 'r1']);
  assert.equal(c.shapeRates(rates, fx, { max: 1 }).length, 1);
  assert.deepEqual(c.shapeRates([], fx), []);
});

await check('#13 a quote is honoured only for the same rate at the same price', async () => {
  const c = await core();
  assert.equal(c.sameQuote({ id: 'r1', usdCents: 1339 }, { id: 'r1', usdCents: 1340 }), true, 'a cent of FX drift');
  assert.equal(c.sameQuote({ id: 'r1', usdCents: 1339 }, { id: 'r1', usdCents: 1400 }), false);
  assert.equal(c.sameQuote({ id: 'r1', usdCents: 1339 }, { id: 'r2', usdCents: 1339 }), false);
});

await check('#13 addresses: Canada and the US only, postal codes and provinces checked, email needed', async () => {
  const c = await core();
  const ok = c.validateAddress({ name: 'Jon', street1: '1 Dock Rd', city: 'Vancouver', state: 'bc', zip: 'v6b1a1', country: 'ca', email: 'J@Example.com' });
  assert.equal(ok.ok, true);
  assert.equal(ok.address.zip, 'V6B 1A1');
  assert.equal(ok.address.state, 'BC');
  assert.equal(ok.address.email, 'j@example.com');
  const us = c.validateAddress({ name: 'A', street1: '2 Pier St', city: 'Seattle', state: 'WA', zip: '98101', country: 'US', email: 'a@b.co' });
  assert.equal(us.ok, true);
  const bad = c.validateAddress({ name: '', street1: '', city: 'X', state: 'ZZ', zip: '1', country: 'GB', email: 'nope' });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.includes('We ship to Canada and the US.'));
  assert.ok(c.validateAddress({ name: 'A', street1: '1', city: 'B', state: 'ON', zip: 'D1A 1A1', country: 'CA', email: 'a@b.co' }).ok === false, 'D is not a postal code letter');
});

await check('#13 parcels: rolls stacked ten to a box, weight with packaging', async () => {
  const c = await core();
  const roll = { weightG: 120, lengthCm: 10, widthCm: 10, heightCm: 3 };
  const one = c.parcelsFor(3, roll);
  assert.deepEqual(one, [{ length: '11', width: '11', height: '10', distance_unit: 'cm', weight: '440', mass_unit: 'g' }]);
  const many = c.parcelsFor(23, roll);
  assert.deepEqual(many.map((p) => p.weight), ['1280', '1280', '440']);
});

await check('#13 the switch: the new checkout only when STICKER_STORE_LIVE is "1"', async () => {
  const c = await core();
  assert.equal(c.storeLive({}), false);
  assert.equal(c.storeLive({ STICKER_STORE_LIVE: 'true' }), false);
  assert.equal(c.storeLive({ STICKER_STORE_LIVE: '1' }), true);
});

console.log(`\nstore core: ${passed} checks passed.`);
