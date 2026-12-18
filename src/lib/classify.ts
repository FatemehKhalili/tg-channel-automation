// Rule-based post type (section 9, "طبقه‌بندی نوع پست"). Only "other" goes to the model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adReason, type FiltersConfig } from './filters.js';
import { containsPhrase, matchForm } from './normalize.js';
import { toAsciiDigits } from './views.js';

export const POST_TYPES = ['official_news', 'deadline', 'study_content', 'motivation', 'ad', 'social', 'other'] as const;
export type PostType = (typeof POST_TYPES)[number];

export interface PostTypesConfig {
  official_orgs: string[];
  announce_words: string[];
  deadline_words: string[];
  months: string[];
  weekdays: string[];
  social_words: string[];
  study_words: string[];
  motivation_words: string[];
  deadline_strong?: string[];
  closure_subjects?: string[];
  closure_words?: string[];
  exam_doc_words?: string[];
  social_max_chars?: number;
  social_markers?: string[];
  strong_study_words?: string[];
  guide_words?: string[];
}

const PHONE_OR_URL = /(?:https?:\/\/|www\.)\S+|(?:\+98|0098|\b0)\d[\d\s-]{8,12}\d/gi;
const HANDLE = /@[A-Za-z0-9_]+/g;

export function readPostTypesConfig(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'post_types.json')): PostTypesConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as PostTypesConfig;
}

const anyOf = (hay: string, words: string[]) => words.some((w) => containsPhrase(hay, w));
const countOf = (hay: string, words: string[]) => words.filter((w) => containsPhrase(hay, w)).length;

/** A date in the text: "12 بهمن", "1405/09/17", a weekday word, or a year like 1405. */
export function hasDate(text: string, cfg: PostTypesConfig): boolean {
  const ascii = toAsciiDigits(text);
  if (/\b1[34]\d\d\s*[/.-]\s*\d{1,2}\s*[/.-]\s*\d{1,2}\b/.test(ascii)) return true;
  if (/\b\d{1,2}\s*[/]\s*\d{1,2}\b/.test(ascii)) return true;
  const hay = matchForm(text);
  // matchForm: normalized words with ASCII digits, one space apart, padded with spaces.
  if (cfg.months.some((m) => new RegExp(` \\d{1,2} ${matchForm(m).trim()} `).test(hay))) return true;
  return anyOf(hay, cfg.weekdays) || / 14\d\d /.test(hay);
}

export function classifyByRules(text: string | null, channel: string, cfg: PostTypesConfig, adCfg: FiltersConfig['ad']): PostType {
  if (!text || !text.trim()) return 'other';
  if (adReason({ text, channel }, adCfg)) return 'ad';
  const hay = matchForm(text);
  const date = hasDate(text, cfg);
  // the text without links, phone numbers and @handles (a source's fixed signature)
  const body = toAsciiDigits(text).replace(PHONE_OR_URL, ' ').replace(HANDLE, ' ');
  const bodyLen = matchForm(body).trim().length;

  if (date && anyOf(hay, cfg.deadline_strong ?? [])) return 'deadline';
  const official = anyOf(hay, cfg.official_orgs);
  const announced = anyOf(hay, cfg.announce_words);
  if (official && (date || announced)) return 'official_news';
  if (anyOf(hay, cfg.closure_subjects ?? []) && anyOf(hay, cfg.closure_words ?? [])) return 'official_news';
  if (announced && anyOf(hay, cfg.exam_doc_words ?? [])) return 'official_news';
  if (date && anyOf(hay, cfg.deadline_words)) return 'deadline';

  if (anyOf(hay, cfg.social_words)) return 'social';
  if (!date && bodyLen <= (cfg.social_max_chars ?? 0) && anyOf(hay, cfg.social_markers ?? [])) return 'social';

  const guide = anyOf(hay, cfg.guide_words ?? []);
  const strong = cfg.strong_study_words ? countOf(hay, cfg.strong_study_words) : 0;
  const weak = countOf(hay, cfg.study_words);
  if (cfg.strong_study_words ? strong >= 1 || (!guide && weak >= 2) : weak >= 1) return 'study_content';

  const hasNumber = /[0-9]/.test(body);
  if (!hasNumber && anyOf(hay, cfg.motivation_words)) return 'motivation';
  return 'other';
}
