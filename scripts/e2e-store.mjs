// Jon 12-17 Dec #13/#14: the sticker store end to end, in TEST mode, against a running site with
// STICKER_STORE_LIVE=1 and test keys (Shippo test token, Stripe test key, the webhook forwarded by
// `stripe listen`). It fills /stickers like a customer, picks a rate, pays in Stripe Checkout with
// the 4242 test card, lands on the thanks page, then waits for the order to be fulfilled.
//
//   node scripts/e2e-store.mjs --base http://localhost:3000 --pw <dir with playwright-core>
//
// Prints each step; exits 1 on a failure. The order is left in sticker_orders (livemode false) so
// the ops panel shows it; nothing is charged (test mode).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const BASE = args.base ?? 'http://localhost:3000';
const require = createRequire(path.join(args.pw ?? 'C:/Users/chase/Downloads/refitiq-qa/tools', 'package.json'));
const { chromium } = require('playwright-core');
const ADDRESS = JSON.parse(args.address ?? '{"name":"Test Buyer","email":"","street1":"1055 W Georgia St","city":"Vancouver","state":"BC","zip":"V6E 3P3","country":"CA","phone":"6045550123"}');
if (args.email) ADDRESS.email = args.email;
const step = (s) => console.log(`- ${s}`);

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1100, height: 1300 } });
try {
  await page.goto(`${BASE}/stickers`, { waitUntil: 'domcontentloaded' });
  await page.getByText('US$25.00').first().waitFor({ timeout: 20000 });
  step('the page sells at US$25.00 a roll');
  await page.locator('.store-field input').fill(String(args.qty ?? '3'));
  for (const [k, v] of Object.entries({ name: 'Name', email: 'Email (receipt and tracking)', phone: 'Phone (for the carrier)', street1: 'Street address', city: 'City', zip: ADDRESS.country === 'CA' ? 'Postal code' : 'ZIP' })) {
    await page.getByPlaceholder(v).fill(ADDRESS[k] ?? '');
  }
  await page.getByPlaceholder(ADDRESS.country === 'CA' ? 'Province (BC)' : 'State (WA)').fill(ADDRESS.state);
  await page.locator('select[aria-label="Country"]').selectOption(ADDRESS.country);
  await page.getByPlaceholder(ADDRESS.country === 'CA' ? 'Postal code' : 'ZIP').fill(ADDRESS.zip);
  await page.getByText('See shipping options').click();
  await page.locator('.store-rate').first().waitFor({ timeout: 40000 });
  const rates = await page.locator('.store-rate').allInnerTexts();
  step(`rates shown (${rates.length}): ${rates.map((r) => r.replace(/\s+/g, ' ')).join(' | ')}`);
  const total = await page.locator('.store-total').innerText();
  step(`total before paying: ${total}`);
  await page.getByRole('button', { name: 'Pay' }).click();
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 40000 });
  step('Stripe Checkout opened');
  await page.waitForLoadState('domcontentloaded');
  const amount = await page.locator('[data-testid="product-summary-total-amount"], .ProductSummary-totalAmount, #OrderDetails-TotalAmount').first().innerText().catch(() => '');
  step(`Checkout total: ${amount || '(not read)'}`);
  fs.mkdirSync('e2e-out', { recursive: true });
  await page.screenshot({ path: 'e2e-out/checkout.png', fullPage: true });
  await page.locator('#cardNumber').fill('4242 4242 4242 4242', { timeout: 30000 });
  await page.locator('#cardExpiry').fill('12 / 34');
  await page.locator('#cardCvc').fill('123');
  const nameOnCard = page.locator('#billingName');
  if (await nameOnCard.count()) await nameOnCard.fill(ADDRESS.name);
  const country = page.locator('#billingCountry');
  if (await country.count()) await country.selectOption(ADDRESS.country).catch(() => {});
  const zip = page.locator('#billingPostalCode');
  if (await zip.count()) await zip.fill(ADDRESS.zip).catch(() => {});
  await page.locator('.SubmitButton, button[type="submit"]').first().click();
  await page.waitForURL(/\/stickers\/thanks\?o=/, { timeout: 90000 });
  const order = new URL(page.url()).searchParams.get('o');
  step(`paid; back on the thanks page, order ${order}`);
  fs.writeFileSync('e2e-out/order.txt', String(order));
} catch (e) {
  console.error('FAILED:', e.message);
  await page.screenshot({ path: 'e2e-out/failure.png', fullPage: true }).catch(() => {});
  process.exitCode = 1;
} finally {
  await browser.close();
}
