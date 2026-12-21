// The translation scripts' one way to ask Claude (the AI rule, Chase 21 Dec 2026: remaining translation work
// runs on Anthropic, claude-sonnet-5-5, then claude-sonnet-5). Official SDK; the answer follows a JSON schema
// (structured outputs); a model Anthropic calls gone is skipped, as in supabase/functions/_shared/claudeCore.ts.
// Claude Sonnet 5.5 also gets Anthropic's server-side fallback on a refusal (fallbacks: "default").
// The key is ANTHROPIC_API_KEY from the environment or .env, else the operator's secrets file; never printed.
import fs from 'node:fs';
import path from 'node:path';
import Anthropic from '@anthropic-ai/sdk';

export const TRANSLATE_MODELS = ['claude-sonnet-5-5', 'claude-sonnet-5'];
const PRICE = { 'claude-sonnet-5-5': [2, 10], 'claude-sonnet-5': [2, 10] };

export function anthropicKey(root = process.cwd()) {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  for (const f of ['.env', '.env.local']) {
    const p = path.join(root, f);
    if (!fs.existsSync(p)) continue;
    const line = fs.readFileSync(p, 'utf8').split(/\r?\n/).find((l) => l.startsWith('ANTHROPIC_API_KEY='));
    if (line) return line.slice('ANTHROPIC_API_KEY='.length).replace(/^"|"$/g, '').trim();
  }
  const secret = 'C:/Users/chase/secrets/refitiq/anthropic.txt';
  if (fs.existsSync(secret)) return fs.readFileSync(secret, 'utf8').trim();
  throw new Error('no ANTHROPIC_API_KEY');
}

const gone = new Set();
const isGone = (e) => {
  const status = Number(e?.status ?? 0);
  const msg = String(e?.error?.error?.message ?? e?.message ?? '');
  if (status === 404) return true;
  return (status === 400 || status === 403) && /model/i.test(msg) && /(deprecated|retired|no longer|does not exist|not found|do(es)? not have access)/i.test(msg);
};

/** One answer that follows `schema`. Returns { json, model, inT, outT, cost }. */
export async function askClaudeJson(client, { system, user, schema, effort = 'medium', maxTokens = 32000, models = TRANSLATE_MODELS }) {
  let last = 'no model to ask';
  for (const model of models) {
    if (gone.has(model)) continue;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const params = {
          model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: user }],
          output_config: { effort, format: { type: 'json_schema', schema } },
        };
        const stream =
          model === 'claude-sonnet-5-5'
            ? client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' })
            : client.messages.stream(params);
        const msg = await stream.finalMessage();
        if (msg.stop_reason === 'refusal') throw Object.assign(new Error(`refused (${msg.stop_details?.category ?? 'no category'})`), { status: 0 });
        if (msg.stop_reason === 'max_tokens') throw Object.assign(new Error('ran out of max_tokens'), { status: 0 });
        const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
        const u = msg.usage ?? {};
        const inT = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
        const outT = u.output_tokens ?? 0;
        const p = PRICE[model] ?? [2, 10];
        return { json: JSON.parse(text), model: msg.model ?? model, inT, outT, cost: (inT * p[0] + outT * p[1]) / 1e6 };
      } catch (e) {
        last = `${e?.status ?? ''} ${e?.message ?? e}`.slice(0, 300);
        if (e instanceof Anthropic.APIError && isGone(e)) {
          gone.add(model);
          break;
        }
        if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw e;
        if (/credit balance/i.test(last)) throw e;
        await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
      }
    }
  }
  throw new Error('Claude: ' + last);
}
