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
        scope: { type: ['string', 'null'] },
        certainty: { enum: ['decided', 'said', 'resource'] },
      },
      required: ['what', 'when', 'who', 'number', 'scope', 'certainty'],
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

export interface Fact {
  what: string; when: string | null; who: string | null; number: string | null;
  /** who or where the fact is about, e.g. one province; facts stored before 2026-12-27 lack it */
  scope?: string | null;
  /** decided: an official decision; said: someone's statement or opinion; resource: study material or a how-to */
  certainty?: 'decided' | 'said' | 'resource';
}

export const verifierSchema: JsonSchema = {
  type: 'object',
  properties: { faithful: { type: 'boolean' }, problems: { type: 'array', items: { type: 'string' } } },
  required: ['faithful', 'problems'],
  additionalProperties: false,
};
export interface VerifierOutput { faithful: boolean; problems: string[] }

/** The automatic reviewer answers each condition; the code, not the model, turns them into a decision. */
export const REVIEW_CHECKS = ['faithful', 'relevant', 'current', 'no_study_file', 'allowed', 'useful', 'not_repeated'] as const;
export type ReviewCheck = (typeof REVIEW_CHECKS)[number];
export const reviewerSchema: JsonSchema = {
  type: 'object',
  properties: { ...Object.fromEntries(REVIEW_CHECKS.map((c) => [c, { type: 'boolean' }])), reason: { type: 'string' } },
  required: [...REVIEW_CHECKS, 'reason'],
  additionalProperties: false,
};
export type ReviewerOutput = Record<ReviewCheck, boolean> & { reason: string };
export interface FactsOutput { facts: Fact[]; source_url: string | null }
export interface WriterOutput {
  hook: string; body: string; takeaway: string; source_url: string | null;
  post_type: (typeof CONTENT_TYPES)[number]; confidence: number;
}
