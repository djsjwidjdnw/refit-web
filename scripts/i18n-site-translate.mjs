// Batch 3: refit-iq.com's words (public/i18n/site/strings.json) in each language, with the app's glossary
// (hardware-memory i18n/glossary.json) and the site's house style. Re-runs translate only what is missing.
//   node scripts/i18n-site-translate.mjs [--langs fr,de]
// Runs on Claude (the AI rule, 21 Dec 2026: remaining translation work on Anthropic, claude-sonnet-5-5 then
// claude-sonnet-5; scripts/claude-json.mjs). Needs ANTHROPIC_API_KEY (env, .env.local or the operator's
// secrets file; never printed). Writes public/i18n/site/<code>.json.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { anthropicKey, askClaudeJson } from './claude-json.mjs';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const client = new Anthropic({ apiKey: anthropicKey(process.cwd()), maxRetries: 3 });
const DIR = path.join(process.cwd(), 'public', 'i18n', 'site');
const GLOSS = JSON.parse(fs.readFileSync(path.resolve(args.glossary ?? 'C:/Users/chase/projects/hardware-memory/i18n/glossary.json'), 'utf8'));
const LANGS = {
  fr: ['French', 'vous'], es: ['Spanish', 'tú, neutral international Spanish'], 'zh-Hans': ['Simplified Chinese', 'plain'], 'zh-Hant': ['Traditional Chinese', 'plain, Taiwan usage'],
  th: ['Thai', 'polite, concise'], de: ['German', 'Sie'], sv: ['Swedish', 'du'], hi: ['Hindi', 'आप; keep common English loanwords'], it: ['Italian', 'tu'], nl: ['Dutch', 'je'], tr: ['Turkish', 'siz'],
};
const only = args.langs ? args.langs.split(',') : Object.keys(LANGS);
const strings = JSON.parse(fs.readFileSync(path.join(DIR, 'strings.json'), 'utf8'));
const valid = (src, tr) => typeof tr === 'string' && tr.trim() && (!/ReFitIQ/.test(src) || /ReFitIQ/.test(tr)) && (src.match(/\$\d+/g) ?? []).every((p) => tr.includes(p));
let usage = { in: 0, out: 0 };
const SCHEMA = { type: 'object', properties: { t: { type: 'array', items: { type: 'object', properties: { s: { type: 'string' }, tr: { type: 'string' } }, required: ['s', 'tr'], additionalProperties: false } } }, required: ['t'], additionalProperties: false };
let cost = 0;
async function ask(system, user) {
  const r = await askClaudeJson(client, { system, user, schema: SCHEMA, effort: 'medium' });
  usage.in += r.inT;
  usage.out += r.outT;
  cost += r.cost;
  return { t: Object.fromEntries((r.json.t ?? []).filter((p) => p && typeof p.s === 'string').map((p) => [p.s, p.tr])) };
}
async function translate(code) {
  const [name, register] = LANGS[code];
  const file = path.join(DIR, `${code}.json`);
  const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = Object.keys(strings).filter((k) => !have[k]);
  const system =
    `You translate the website of ReFitIQ, a phone app for boatyards and refit shops (also auto and construction shops), into ${name}. The readers are shop owners deciding whether to try it.\n` +
    `Rules: plain, short, confident sentences, as in the English; no dashes as punctuation (no em or en dashes); keep ReFitIQ, Philbrook's Boatyard, Sidney BC, App Store, Google Play, prices ($99, $299), e-mail addresses and URLs exactly; address the reader with ${register}; keep the trade terms: ${JSON.stringify(GLOSS.langs?.[code] ?? {})}.\n` +
    `A string can be a button, a menu item, a heading or a sentence; "at" is the page it is on. Return {"t": [{"s": "<the English exactly as given>", "tr": "<${name}>"}]}, one pair per string.`;
  // French typography: a no-break space before : ; ? ! \u00BB and after \u00AB, so a line never starts with ":"
  // (21 Dec 2026; the app's dictionaries get the same in scripts/i18n/hyphenate.mjs)
  const frenchSpaces = (c, v) => (c === 'fr' ? v.replace(/ ([:;?!\u00BB])/g, '\u00A0$1').replace(/\u00AB /g, '\u00AB\u00A0') : v);
  let done = 0, rejected = 0;
  for (let i = 0; i < todo.length; i += 80) {
    const chunk = todo.slice(i, i + 80);
    const got = (await ask(system, JSON.stringify(chunk.map((s) => ({ s, at: strings[s][0] }))))).t ?? {};
    for (const s of chunk) {
      if (valid(s, got[s])) { have[s] = got[s].trim(); done++; } else rejected++;
    }
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(Object.keys(have).filter((k) => k in strings).sort().map((k) => [k, frenchSpaces(code, have[k])])), null, 1) + '\n');
  }
  console.log(`${code}: ${done} new, ${rejected} kept in English, ${Object.keys(have).length}/${Object.keys(strings).length}`);
}
const queue = [...only];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const c = queue.shift(); try { await translate(c); } catch (e) { console.log(c, 'FAILED', e.message); } } }));
console.log(`tokens: ${usage.in} in, ${usage.out} out, about $${cost.toFixed(3)} (Claude)`);
