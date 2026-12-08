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
}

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
  const official = anyOf(hay, cfg.official_orgs);
  if (official && (date || anyOf(hay, cfg.announce_words))) return 'official_news';
  if (date && anyOf(hay, cfg.deadline_words)) return 'deadline';
  if (anyOf(hay, cfg.social_words)) return 'social';
  if (countOf(hay, cfg.study_words) >= 1) return 'study_content';
  const hasNumber = /[0-9]/.test(toAsciiDigits(text));
  if (!hasNumber && anyOf(hay, cfg.motivation_words)) return 'motivation';
  return 'other';
}
