// verify-password-reset.mjs — the whole "Forgot your password?" flow against a live site, with a
// throwaway account and a disposable inbox (api.mail.tm), torn down in a `finally`.
//
// The case that matters is the one that broke (27 Nov 2026): the link is opened in a DIFFERENT
// browser from the one that asked for it (Gmail's in-app browser, phone vs desktop, the app).
// So every link is opened in a fresh browser context with no cookies.
//
//   1. site:  /forgot-password in browser A, link opened in browser B, new password set there,
//             then /login in browser C with the new password.
//   2. app:   the request the app's sign-in screen makes (resetPasswordForEmail with the
//             anon key and lib/passwordReset.ts's redirect), link opened in browser D, new
//             password set, then the app's own sign-in call (signInWithPassword) with it.
//
// USAGE (service key is env-only, never read from this repo):
//   SUPABASE_SERVICE_ROLE_KEY=... node scripts/verify-password-reset.mjs [baseUrl] [--site-only]
// Requires playwright (ad hoc, not a dependency) and Chrome.

import { chromium } from 'playwright';
import { createClient } from '@supabase/supabase-js';
import fs from 'node:fs';

const argv = process.argv.slice(2);
const BASE = argv.find((a) => !a.startsWith('--')) || 'https://refit-iq.com';
const SITE_ONLY = argv.includes('--site-only');
const env = Object.fromEntries(
  fs.readFileSync('.env.local', 'utf8').split(/\r?\n/).filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')).trim(), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]),
);
const URL_ = env.NEXT_PUBLIC_SUPABASE_URL;
const ANON = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required (teardown)');
const APP_REDIRECT = 'https://refit-iq.com/reset-password'; // keep in step with hardware-memory lib/passwordReset.ts

const admin = createClient(URL_, SERVICE, { auth: { persistSession: false } });
const stamp = Date.now().toString(36);
const results = [];
const step = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`); };

// ── disposable inbox ──
const MT = 'https://api.mail.tm';
async function inbox() {
  const dom = (await (await fetch(`${MT}/domains`)).json())['hydra:member'][0].domain;
  const address = `refit-reset-${stamp}@${dom}`;
  const password = `Mt-${stamp}-x9`;
  const acc = await fetch(`${MT}/accounts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, password }) });
  if (!acc.ok) throw new Error(`mail.tm account: ${acc.status} ${await acc.text()}`);
  const accId = (await acc.json()).id;
  const tok = (await (await fetch(`${MT}/token`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ address, password }) })).json()).token;
  const h = { Authorization: `Bearer ${tok}` };
  const seen = new Set();
  return {
    address,
    async next(timeoutMs = 120000) {
      const until = Date.now() + timeoutMs;
      while (Date.now() < until) {
        const list = (await (await fetch(`${MT}/messages`, { headers: h })).json())['hydra:member'] ?? [];
        const m = list.find((x) => !seen.has(x.id));
        if (m) {
          seen.add(m.id);
          const full = await (await fetch(`${MT}/messages/${m.id}`, { headers: h })).json();
          const html = Array.isArray(full.html) ? full.html.join('') : full.html ?? '';
          const href = (html.match(/href="([^"]+)"/) ?? [])[1]?.replace(/&amp;/g, '&');
          return { subject: full.subject, from: full.from?.address, href, receivedMs: Date.now() };
        }
        await new Promise((r) => setTimeout(r, 4000));
      }
      return null;
    },
    async drop() { await fetch(`${MT}/accounts/${accId}`, { method: 'DELETE', headers: h }); },
  };
}

// Opens a reset link in a brand-new context and sets `password`. Returns what the page said.
async function resetInFreshBrowser(browser, href, password) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto(href, { waitUntil: 'networkidle' });
    const h1 = (await page.locator('h1').first().textContent())?.trim();
    if (h1 !== 'Set a new password') return { ok: false, h1, url: page.url() };
    await page.fill('#password', password);
    await page.fill('#confirm', password);
    await page.click('button[type=submit]');
    await page.waitForURL(/\/(dashboard|ops|reset-password)/, { timeout: 30000 });
    await page.waitForLoadState('networkidle');
    const after = (await page.locator('h1').first().textContent().catch(() => ''))?.trim();
    const err = await page.locator('.error').first().textContent().catch(() => null);
    return { ok: !/reset-password/.test(new URL(page.url()).pathname) && !err, h1: after, url: page.url(), err };
  } finally {
    await ctx.close();
  }
}

async function siteSignIn(browser, email, password) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
    await page.fill('#email', email);
    await page.fill('#password', password);
    await page.click('button[type=submit]');
    await page.waitForURL(/\/(dashboard|ops)/, { timeout: 30000 });
    return new URL(page.url()).pathname;
  } catch (e) {
    return `failed: ${e.message.split('\n')[0]}`;
  } finally {
    await ctx.close();
  }
}

const appSignIn = async (email, password) => {
  const app = createClient(URL_, ANON, { auth: { persistSession: false, detectSessionInUrl: false } });
  const { data, error } = await app.auth.signInWithPassword({ email, password });
  return error ? `failed: ${error.message}` : data.session ? 'session' : 'no session';
};

const box = await inbox();
let userId = null;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const P0 = `Old-${stamp}-pw`, P1 = `Site-${stamp}-pw`, P2 = `App-${stamp}-pw`;
  const { data: cu, error: ce } = await admin.auth.admin.createUser({ email: box.address, password: P0, email_confirm: true });
  if (ce) throw ce;
  userId = cu.user.id;
  console.log(`throwaway ${box.address} (${userId}) on ${BASE}`);

  // 1. the site's own form, in browser A
  const a = await browser.newContext();
  const pa = await a.newPage();
  await pa.goto(`${BASE}/forgot-password`, { waitUntil: 'networkidle' });
  await pa.fill('#email', box.address);
  const t0 = Date.now();
  await pa.click('button[type=submit]');
  await pa.waitForSelector('h1:has-text("Check your email"), .error', { timeout: 30000 });
  step('site: request accepted', (await pa.locator('h1').first().textContent())?.includes('Check your email'));
  await a.close();
  const m1 = await box.next();
  step('site: email arrived', !!m1?.href, m1 ? `${Math.round((m1.receivedMs - t0) / 1000)} s, from ${m1.from}, "${m1.subject}", link ${m1.href?.replace(/(token_hash|token|code)=[^&]+/g, '$1=…')}` : 'nothing in 120 s');
  if (m1?.href) {
    const r = await resetInFreshBrowser(browser, m1.href, P1);
    step('site: link opened in a different browser sets the new password', r.ok, `${r.h1} @ ${new URL(r.url).pathname}${r.err ? ' / ' + r.err : ''}`);
    const where = await siteSignIn(browser, box.address, P1);
    step('site: sign in with the new password', where.startsWith('/'), where);
    step('app: sign in with the new password (the app\'s signInWithPassword)', (await appSignIn(box.address, P1)) === 'session');
    step('old password no longer works', (await appSignIn(box.address, P0)) !== 'session');
  }

  if (!SITE_ONLY) {
    // 2. what the app's sign-in screen sends. GoTrue allows one mail per address a minute.
    await new Promise((r) => setTimeout(r, 62000));
    const app = createClient(URL_, ANON, { auth: { persistSession: false, detectSessionInUrl: false } });
    const t1 = Date.now();
    const { error: re } = await app.auth.resetPasswordForEmail(box.address, { redirectTo: APP_REDIRECT });
    step('app: request accepted', !re, re?.message ?? '');
    const m2 = await box.next();
    step('app: email arrived', !!m2?.href, m2 ? `${Math.round((m2.receivedMs - t1) / 1000)} s` : 'nothing in 120 s');
    if (m2?.href) {
      const r = await resetInFreshBrowser(browser, m2.href, P2);
      step('app: link sets the new password on the site', r.ok, `${r.h1} @ ${new URL(r.url).pathname}${r.err ? ' / ' + r.err : ''}`);
      step('app: sign in in the app with it', (await appSignIn(box.address, P2)) === 'session');
      const where = await siteSignIn(browser, box.address, P2);
      step('site: sign in with it', where.startsWith('/'), where);
    }
  }
} finally {
  await browser.close();
  if (userId) {
    const { error } = await admin.auth.admin.deleteUser(userId);
    console.log(error ? `TEARDOWN FAILED: delete auth user ${userId}: ${error.message}` : `teardown: user ${userId} deleted`);
  }
  await box.drop().catch(() => {});
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
process.exit(failed ? 1 : 0);
