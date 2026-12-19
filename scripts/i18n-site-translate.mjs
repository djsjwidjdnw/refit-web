// Batch 3: refit-iq.com's words (public/i18n/site/strings.json) in each language, with the app's glossary
// (hardware-memory i18n/glossary.json) and the site's house style. Re-runs translate only what is missing.
//   node scripts/i18n-site-translate.mjs [--langs fr,de]
// Needs OPENAI_API_KEY in the environment (never printed). Writes public/i18n/site/<code>.json.
import fs from 'node:fs';
import path from 'node:path';
const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => (v.startsWith('--') ? [...a, [v.slice(2), all[i + 1]]] : a), []));
const KEY = process.env.OPENAI_API_KEY;
if (!KEY) throw new Error('no OPENAI_API_KEY');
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
async function ask(system, user) {
  for (const model of ['gpt-6.1-terra', 'gpt-5.6-terra']) {
    for (let attempt = 0; attempt < 3; attempt++) {
      const r = await fetch('https://api.openai.com/v1/chat/completions', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ model, reasoning_effort: 'low', response_format: { type: 'json_object' }, messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        usage.in += j.usage?.prompt_tokens ?? 0;
        usage.out += j.usage?.completion_tokens ?? 0;
        try { return JSON.parse(j.choices[0].message.content); } catch { continue; }
      }
      if (r.status === 404) break;
      await new Promise((res) => setTimeout(res, 2000 * (attempt + 1)));
    }
  }
  throw new Error('OpenAI failed');
}
async function translate(code) {
  const [name, register] = LANGS[code];
  const file = path.join(DIR, `${code}.json`);
  const have = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = Object.keys(strings).filter((k) => !have[k]);
  const system =
    `You translate the website of ReFitIQ, a phone app for boatyards and refit shops (also auto and construction shops), into ${name}. The readers are shop owners deciding whether to try it.\n` +
    `Rules: plain, short, confident sentences, as in the English; no dashes as punctuation (no em or en dashes); keep ReFitIQ, Philbrook's Boatyard, Sidney BC, App Store, Google Play, prices ($99, $299), e-mail addresses and URLs exactly; address the reader with ${register}; keep the trade terms: ${JSON.stringify(GLOSS.langs?.[code] ?? {})}.\n` +
    `A string can be a button, a menu item, a heading or a sentence; "at" is the page it is on. Return JSON {"t": {"<english exactly as given>": "<${name}>"}}.`;
  let done = 0, rejected = 0;
  for (let i = 0; i < todo.length; i += 80) {
    const chunk = todo.slice(i, i + 80);
    const got = (await ask(system, JSON.stringify(chunk.map((s) => ({ s, at: strings[s][0] }))))).t ?? {};
    for (const s of chunk) {
      if (valid(s, got[s])) { have[s] = got[s].trim(); done++; } else rejected++;
    }
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(Object.keys(have).filter((k) => k in strings).sort().map((k) => [k, have[k]])), null, 1) + '\n');
  }
  console.log(`${code}: ${done} new, ${rejected} kept in English, ${Object.keys(have).length}/${Object.keys(strings).length}`);
}
const queue = [...only];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const c = queue.shift(); try { await translate(c); } catch (e) { console.log(c, 'FAILED', e.message); } } }));
console.log(`tokens: ${usage.in} in, ${usage.out} out`);
