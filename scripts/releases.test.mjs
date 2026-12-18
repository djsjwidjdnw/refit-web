// Overnight 18 Dec 2026 (item 1d): refit-iq.com/releases, Jon's "Undo last update" page.
// node scripts/releases.test.mjs   (the live proof is in hardware-memory's overnight report)
import assert from 'node:assert';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const check = (name, fn) => {
  fn();
  n++;
  console.log(`  ok  ${name}`);
};
check('the page lets only release admins in, the database decides (is_release_admin), others go home or to sign-in', () => {
  const page = read('app/releases/page.tsx');
  assert.match(page, /const me = await releaseAdmin\(\);\s*if \(!me\)/);
  assert.match(page, /redirect\(data\.user \? '\/' : '\/login\?next=\/releases'\)/);
  assert.match(read('lib/releases/guard.ts'), /auth\.getUser\(\)[\s\S]*rpc\('is_release_admin'\)/);
});
check('every server action checks the person again before calling the function', () => {
  const a = read('app/releases/actions.ts');
  for (const fn of ['undoLastUpdate', 'turnAutoUndoOn']) {
    const body = a.slice(a.indexOf(`export async function ${fn}`));
    const check = body.indexOf('await releaseAdmin()');
    const call = body.indexOf('callGuard');
    assert.ok(check > 0 && call > check, `${fn}: releaseAdmin() before callGuard`);
  }
});
check('Undo asks first, in plain words, with one big button', () => {
  const v = read('app/releases/releases-view.tsx');
  assert.match(v, />\s*Undo last update\s*</);
  assert.match(v, /Undo the last update\?/);
  assert.match(v, /Yes, undo it/);
  assert.match(v, /No, keep it/);
  assert.doesNotMatch(v, /\u2014/, 'no em-dashes');
});
check('the page is kept out of search and out of the Meta pixel', () => {
  assert.match(read('app/robots.ts'), /'\/releases'/);
  assert.match(read('app/meta-pixel.tsx'), /BLOCKED_PATHS = \[[^\]]*'\/releases'/);
  assert.match(read('app/releases/page.tsx'), /robots: \{ index: false, follow: false \}/);
});
check('the site never holds the Expo credential: it calls the function with the person\'s own token', () => {
  const g = read('lib/releases/guard.ts');
  assert.match(g, /Authorization: `Bearer \$\{session\.access_token\}`/);
  assert.doesNotMatch(g + read('app/releases/actions.ts'), /EXPO_TOKEN|EXPO_SESSION|SERVICE_ROLE/);
});
console.log(`releases page: ${n} checks passed.`);
