// The three output schemas of section 22, verbatim.
import type { JsonSchema } from './llm.js';

export const CONTENT_TYPES = ['official_news', 'deadline', 'study_content', 'motivation', 'guide'] as const;
export const MODEL_TYPES = ['official_news', 'deadline', 'study_content', 'motivation', 'ad', 'social', 'guide', 'other'] as const;

export const classifierSchema: JsonSchema = {
  type: 'object',
  properties: {
    items: { type: 'array', items: {
      type: 'object',
      properties: {
        id: { type: 'integer' },
        post_type: { enum: [...MODEL_TYPES] },
        confidence: { type: 'number', minimum: 0, maximum: 1 },
      },
      required: ['id', 'post_type', 'confidence'],
      additionalProperties: false,
    } },
  },
  required: ['items'],
  additionalProperties: false,
};

export const factsSchema: JsonSchema = {
  type: 'object',
  properties: {
    facts: { type: 'array', items: {
      type: 'object',
      properties: {
        what: { type: 'string' },
        when: { type: ['string', 'null'] },
        who: { type: ['string', 'null'] },
        number: { type: ['string', 'null'] },
      },
      required: ['what', 'when', 'who', 'number'],
      additionalProperties: false,
    } },
    source_url: { type: ['string', 'null'] },
  },
  required: ['facts', 'source_url'],
  additionalProperties: false,
};

export const writerSchema: JsonSchema = {
  type: 'object',
  properties: {
    hook: { type: 'string' },
    body: { type: 'string' },
    takeaway: { type: 'string' },
    source_url: { type: ['string', 'null'] },
    post_type: { enum: [...CONTENT_TYPES] },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
  },
  required: ['hook', 'body', 'takeaway', 'source_url', 'post_type', 'confidence'],
  additionalProperties: false,
};

export interface Fact { what: string; when: string | null; who: string | null; number: string | null }
export interface FactsOutput { facts: Fact[]; source_url: string | null }
export interface WriterOutput {
  hook: string; body: string; takeaway: string; source_url: string | null;
  post_type: (typeof CONTENT_TYPES)[number]; confidence: number;
}
