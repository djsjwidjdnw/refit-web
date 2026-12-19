// Batch 3: every English string on refit-iq.com's pages (text, placeholders, labels, alt and title
// text), phone and desktop, the mobile menu opened, for public/i18n/site/strings.json.
//   node scripts/i18n-site-crawl.mjs [--base https://refit-iq.com]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const BASE = (args.base ?? 'https://refit-iq.com').replace(/\/$/, '');
const { chromium } = createRequire('C:/Users/chase/Downloads/refitiq-qa/tools/package.json')('playwright-core');
const PAGES = ['/', '/how-it-works', '/features', '/industries', '/pricing', '/about', '/get-the-app', '/contact', '/stickers', '/getting-started', '/login', '/signup', '/forgot-password', '/reset-password', '/join/NOTACODE', '/no-such-page'];
const found = new Map();
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  for (const width of [390, 1440]) {
    const ctx = await browser.newContext({ viewport: { width, height: 900 }, userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });
    await ctx.route(/connect\.facebook\.net|facebook\.com\/tr/, (r) => r.abort());
    const page = await ctx.newPage();
    for (const p of PAGES) {
      await page.goto(BASE + p, { waitUntil: 'networkidle' }).catch(() => {});
      // open the phone menu, if there is one, so its words are seen too
      if (width < 500) await page.locator('button[aria-controls], button[aria-label*="menu" i]').first().click({ timeout: 1500 }).catch(() => {});
      const got = await page.evaluate(() => {
        const out = [];
        const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'CODE', 'PRE', 'SVG']);
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
        let n = w.currentNode;
        while (n) {
          if (n.nodeType === 1) {
            if (skip.has(n.tagName) || n.closest('[data-no-translate]')) { n = w.nextSibling() || (() => { while (w.parentNode()) { const s = w.nextSibling(); if (s) return s; } return null; })(); continue; }
            for (const a of ['placeholder', 'aria-label', 'alt', 'title']) { const v = n.getAttribute(a); if (v && /\p{L}{2}/u.test(v)) out.push(v.trim()); }
          } else if (n.nodeType === 3) {
            const v = (n.nodeValue || '').trim();
            if (v && /\p{L}{2}/u.test(v)) out.push(v);
          }
          n = w.nextNode();
        }
        return out;
      });
      for (const s of got) {
        if (/^[\w.+-]+@[\w-]+\.[\w.]+$/.test(s) || /^https?:\/\//.test(s) || /^(ReFitIQ|refit-iq\.com)$/.test(s)) continue;
        const e = found.get(s) ?? [];
        if (!e.includes(p)) e.push(p);
        found.set(s, e);
      }
    }
    await ctx.close();
  }
} finally {
  await browser.close();
}
const out = Object.fromEntries([...found.keys()].sort().map((k) => [k, found.get(k)]));
const file = path.join(process.cwd(), 'public', 'i18n', 'site', 'strings.json');
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
console.log(`${Object.keys(out).length} strings (${Object.keys(out).reduce((n, k) => n + k.length, 0)} characters) -> public/i18n/site/strings.json`);
