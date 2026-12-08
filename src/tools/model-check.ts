// Lists the models the key can use and, if MODEL_NAME is set, makes one small JSON call.
// Usage: npm run model:check
import 'dotenv/config';
import { createLlmFromEnv } from '../lib/llm.js';

const BASES: Record<string, string> = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
  openai: 'https://api.openai.com/v1',
};

async function main() {
  const provider = (process.env.MODEL_PROVIDER ?? 'anthropic').toLowerCase();
  const base = process.env.MODEL_BASE_URL || BASES[provider];
  if (base) {
    const res = await fetch(`${base.replace(/\/$/, '')}/models`, { headers: { authorization: `Bearer ${process.env.MODEL_API_KEY}` } });
    if (!res.ok) throw new Error(`model list: ${res.status} ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as { data?: { id: string }[] };
    const ids = (body.data ?? []).map((m) => m.id.replace(/^models\//, '')).sort();
    console.log(`models (${ids.length}):\n${ids.join('\n')}`);
  }
  if (!process.env.MODEL_NAME) { console.log('\nMODEL_NAME is empty: pick one from the list above.'); return; }
  const out = await createLlmFromEnv().callJson<{ ok: boolean; word: string }>({
    task: 'check', mode: 'precise',
    system: 'Answer with JSON.', user: 'Return ok=true and the Persian word for "exam" in word.',
    schema: { type: 'object', properties: { ok: { type: 'boolean' }, word: { type: 'string' } }, required: ['ok', 'word'], additionalProperties: false },
  });
  console.log(`\n${process.env.MODEL_NAME}: ${JSON.stringify(out)}`);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
