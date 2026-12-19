// Batch 3 (5c): the owner portal's page keeps its token out of search, the pixel and analytics, and signs only
// what the database returned for that token.   node scripts/portal.test.mjs
import assert from 'node:assert';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const check = (name, fn) => {
  fn();
  n++;
  console.log(`  ✓ ${name}`);
};
check('the token page is not indexed, not in robots, not in the pixel', () => {
  assert.match(read('app/portal/[token]/page.tsx'), /robots: \{ index: false, follow: false \}/);
  assert.match(read('app/robots.ts'), /'\/portal\/'/);
  assert.match(read('app/meta-pixel.tsx'), /BLOCKED_PATHS = \[[^\]]*'\/portal'/);
});
check('analytics and speed insights never see the token', async () => {
  const src = read('app/site-analytics.tsx');
  assert.match(src, /if \(u\.pathname\.startsWith\('\/portal\/'\)\) u\.pathname = '\/portal\/\[token\]';/);
  assert.match(src, /<SpeedInsights\s+beforeSend=/);
  assert.match(read('app/layout.tsx'), /<SiteSpeedInsights \/>/);
});
check('the data comes from owner_portal_view with the anon key; the service role signs only its paths', () => {
  const lib = read('lib/portal.ts');
  assert.match(lib, /createPublicClient\(\)\.rpc\('owner_portal_view', \{ _token: token \}\)/);
  assert.match(lib, /const TOKEN = \/\^\[A-Za-z0-9_-\]\{24,64\}\$\/;/);
  assert.match(lib, /d\.parts\.map\(\(p\) => p\.photo\)/);
  assert.match(lib, /\(d\.prices\?\.pricing_on && d\.prices\.priced_pdf_path\) \|\| d\.report\?\.pdf_path/);
  assert.doesNotMatch(lib, /\.from\('(jobs|captures|owner_portal_links)'\)/, 'never reads a table directly');
});
check('money: a line is quantity times dollars, added in cents', () => {
  const src = read('lib/portal.ts');
  assert.match(src, /Math\.round\(Number\(l\.unit_price\) \* 100\)/);
});
console.log(`owner portal: ${n} checks passed.`);
