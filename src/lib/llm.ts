// The only place the language model is called (section 22: classifier, fact extractor, writer).
// Every call asks for JSON that must match a schema; the answer is checked again here with ajv.
// An invalid answer is asked for once more; a second invalid answer throws (the caller logs and skips the post).
//
// Provider comes from .env:
//   MODEL_PROVIDER=anthropic (default), or an OpenAI-compatible endpoint: openai, gemini, openrouter, groq,
//   or any other name with MODEL_BASE_URL set
//   MODEL_NAME, MODEL_API_KEY, MODEL_BASE_URL (optional)
import Anthropic from '@anthropic-ai/sdk';
import { Ajv } from 'ajv';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export type JsonSchema = Record<string, unknown>;

export interface LlmRequest {
  /** Short name for logs, e.g. "writer". */
  task: string;
  system: string;
  user: string;
  schema: JsonSchema;
  /** "precise" for classification and extraction, "creative" for the writer. */
  mode: 'precise' | 'creative';
}

export interface LlmClient {
  callJson<T>(req: LlmRequest): Promise<T>;
}

export class LlmOutputError extends Error {}

const ajv = new Ajv({ allErrors: true, strict: false });

/** Structured-output schemas do not accept every JSON Schema keyword; numeric bounds are checked by ajv instead. */
export function apiSchema(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(apiSchema);
  if (schema && typeof schema === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(schema)) {
      if (['minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'minLength', 'maxLength'].includes(k)) continue;
      out[k] = apiSchema(v);
    }
    return out;
  }
  return schema;
}

export function validateAgainst<T>(schema: JsonSchema, value: unknown): { ok: true; value: T } | { ok: false; errors: string } {
  const validate = ajv.compile(schema);
  if (validate(value)) return { ok: true, value: value as T };
  return { ok: false, errors: ajv.errorsText(validate.errors) };
}

type RawCall = (req: LlmRequest, retryNote?: string) => Promise<string>;

function withValidation(raw: RawCall): LlmClient {
  return {
    async callJson<T>(req: LlmRequest): Promise<T> {
      let note: string | undefined;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const text = await raw(req, note);
        let parsed: unknown;
        try { parsed = JSON.parse(text); } catch {
          note = 'The previous answer was not valid JSON. Answer with JSON only.';
          continue;
        }
        const v = validateAgainst<T>(req.schema, parsed);
        if (v.ok) return v.value;
        note = `The previous answer did not match the schema: ${v.errors}. Answer again.`;
      }
      throw new LlmOutputError(`${req.task}: model output invalid twice`);
    },
  };
}

function anthropicClient(model: string, apiKey: string, baseURL?: string): LlmClient {
  const client = new Anthropic({ apiKey, baseURL });
  return withValidation(async (req, retryNote) => {
    const response = await client.messages.create({
      model,
      max_tokens: 16000,
      system: req.system,
      // Current models do not take temperature; effort is the knob (decisions.md).
      output_config: {
        effort: req.mode === 'precise' ? 'low' : 'medium',
        format: { type: 'json_schema', schema: apiSchema(req.schema) as Record<string, unknown> },
      },
      messages: [{ role: 'user', content: retryNote ? `${req.user}\n\n${retryNote}` : req.user }],
    });
    if (response.stop_reason === 'refusal') throw new LlmOutputError(`${req.task}: model declined`);
    if (response.stop_reason === 'max_tokens') throw new LlmOutputError(`${req.task}: output cut at max_tokens`);
    return response.content.filter((b) => b.type === 'text').map((b) => (b as { text: string }).text).join('');
  });
}

export const RETRY_WAITS_MS = [20_000, 40_000, 60_000];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function openAiCompatibleClient(model: string, apiKey: string, baseURL: string): LlmClient {
  // Some free endpoints reject response_format json_schema; then the schema goes into the prompt
  // with json_object mode, and ajv still checks the answer.
  let schemaMode: 'json_schema' | 'json_object' = 'json_schema';
  return withValidation(async (req, retryNote) => {
    let busyWaits = 0;
    for (;;) {
      const system = schemaMode === 'json_schema' ? req.system
        : `${req.system}\n\nAnswer with one JSON object only, matching this JSON Schema:\n${JSON.stringify(req.schema)}`;
      const res = await fetch(`${baseURL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          temperature: req.mode === 'precise' ? 0 : 0.4,
          response_format: schemaMode === 'json_schema'
            ? { type: 'json_schema', json_schema: { name: req.task.replace(/[^A-Za-z0-9_-]/g, '_'), strict: true, schema: apiSchema(req.schema) } }
            : { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: retryNote ? `${req.user}\n\n${retryNote}` : req.user },
          ],
        }),
      });
      if (res.status === 400 && schemaMode === 'json_schema') { schemaMode = 'json_object'; continue; }
      // The free tier answers 429 (per-minute limit) and 503 (busy) often: wait and try again a few
      // times. A daily quota does not reset within minutes, so that one fails at once.
      if (res.status === 429 || res.status === 503) {
        const detail = (await res.text()).slice(0, 600);
        const daily = /per.?day|PerDay|daily/i.test(detail);
        if (!daily && busyWaits < RETRY_WAITS_MS.length) { await sleep(RETRY_WAITS_MS[busyWaits++]!); continue; }
        throw new Error(`${req.task}: model API ${res.status}${daily ? ' daily quota used up' : ' busy'}; try again later`);
      }
      if (!res.ok) throw new Error(`${req.task}: model API ${res.status} ${(await res.text()).slice(0, 300)}`);
      const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
      const text = body.choices?.[0]?.message?.content ?? '';
      // some models wrap JSON in a code fence
      return text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
    }
  });
}

const BASE_URLS: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  openrouter: 'https://openrouter.ai/api/v1',
  groq: 'https://api.groq.com/openai/v1',
};

export function createLlmFromEnv(env = process.env): LlmClient {
  const apiKey = env.MODEL_API_KEY;
  const model = env.MODEL_NAME;
  if (!apiKey) throw new Error('MODEL_API_KEY is not set');
  if (!model) throw new Error('MODEL_NAME is not set');
  const provider = (env.MODEL_PROVIDER ?? 'anthropic').toLowerCase();
  if (provider === 'anthropic') return anthropicClient(model, apiKey, env.MODEL_BASE_URL || undefined);
  const base = env.MODEL_BASE_URL || BASE_URLS[provider];
  if (base) return openAiCompatibleClient(model, apiKey, base);
  throw new Error(`MODEL_PROVIDER must be anthropic, ${Object.keys(BASE_URLS).join(', ')}, or set MODEL_BASE_URL; got "${provider}"`);
}

/** Prompt text from prompts/<name>.md and a short version id stored next to every draft. */
export function readPrompt(name: string): { text: string; version: string } {
  const text = readFileSync(join(process.env.PROJECT_ROOT ?? process.cwd(), 'prompts', `${name}.md`), 'utf8');
  return { text, version: `${name}@${createHash('sha1').update(text).digest('hex').slice(0, 8)}` };
}
