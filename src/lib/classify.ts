// Rule-based post type (section 9, "طبقه‌بندی نوع پست"). Only "other" goes to the model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { adReason, type FiltersConfig } from './filters.js';
import { containsPhrase, matchForm } from './normalize.js';
import { toAsciiDigits } from './views.js';

export const POST_TYPES = ['official_news', 'deadline', 'study_content', 'motivation', 'ad', 'social', 'guide', 'other'] as const;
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
  deadline_actions?: string[];
  meme_caption_max_chars?: number;
  greeting_words?: string[];
  howto_words?: string[];
  speculation_words?: string[];
  decision_words?: string[];
  greeting_reject_words?: string[];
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

/** An end date: "تا 10 آذر", "تا تاریخ 23 آذر", "لغایت 24 آذرماه", "تا پایان اردیبهشت". */
export function hasEndDate(text: string, cfg: PostTypesConfig): boolean {
  const hay = matchForm(text);
  const months = cfg.months.map((m) => matchForm(m).trim()).join('|');
  return new RegExp(` (?:تا|لغایت)(?: تاریخ)?(?: روز)?(?: \\S+)? \\d{1,2} (?:${months})`).test(hay)
    || new RegExp(` تا پایان (?:${months})`).test(hay);
}

export function classifyByRules(text: string | null, channel: string, cfg: PostTypesConfig, adCfg: FiltersConfig['ad']): PostType {
  if (!text || !text.trim()) return 'other';
  if (adReason({ text, channel }, adCfg)) return 'ad';
  const hay = matchForm(text);
  const date = hasDate(text, cfg);
  // the text without links, phone numbers and @handles (a source's fixed signature)
  const body = toAsciiDigits(text).replace(PHONE_OR_URL, ' ').replace(HANDLE, ' ');
  const bodyLen = matchForm(body).trim().length;

  // a meme: a short caption that ends in ':' and points at the picture
  const caption = body.replace(/[\s\u200c\p{Extended_Pictographic}\uFE0F]+$/u, '');
  if (cfg.meme_caption_max_chars && caption.endsWith(':') && bodyLen <= cfg.meme_caption_max_chars) return 'social';

  if (anyOf(hay, cfg.deadline_actions ?? []) && hasEndDate(text, cfg)) return 'deadline';
  if (date && anyOf(hay, cfg.deadline_strong ?? [])) return 'deadline';
  // a practical guide for students (log in to a system, get a document, admin steps; type added 2026-12-26):
  // a how-to word in the title line and a system/site word anywhere. Checked before official news, since guides name the ministry.
  const guide = anyOf(hay, cfg.guide_words ?? []);
  const title = matchForm(text.trim().split('\n')[0] ?? '');
  if (guide && anyOf(title, cfg.howto_words ?? [])) return 'guide';
  // a rumour, a guess or one person's opinion is not official news, unless a firm decision is also stated
  const speculative = anyOf(hay, cfg.speculation_words ?? []) && !anyOf(hay, cfg.decision_words ?? []);
  const official = !speculative && anyOf(hay, cfg.official_orgs);
  const announced = anyOf(hay, cfg.announce_words);
  if (official && (date || announced)) return 'official_news';
  if (!speculative && anyOf(hay, cfg.closure_subjects ?? []) && anyOf(hay, cfg.closure_words ?? [])) return 'official_news';
  if (!speculative && announced && anyOf(hay, cfg.exam_doc_words ?? [])) return 'official_news';
  if (date && anyOf(hay, cfg.deadline_words)) return 'deadline';

  if (anyOf(hay, cfg.social_words)) return 'social';
  const hasNumber = /[0-9]/.test(body);
  // "#صبح_بخیر" over a motivational line is motivation, not chatter
  const motivational = !hasNumber && anyOf(hay, cfg.motivation_words);
  if (!date && bodyLen <= (cfg.social_max_chars ?? 0) && anyOf(hay, cfg.social_markers ?? [])
    && !(motivational && anyOf(hay, cfg.greeting_words ?? []))) return 'social';

  const strong = cfg.strong_study_words ? countOf(hay, cfg.strong_study_words) : 0;
  const weak = countOf(hay, cfg.study_words);
  if (cfg.strong_study_words ? strong >= 1 || (!guide && weak >= 2) : weak >= 1) return 'study_content';

  if (motivational) return 'motivation';
  return 'other';
}

/**
 * Posts the client does not want at all (answer to open question 14, 2026-12-27): motivational posts,
 * occasion greetings and good-morning posts, with no exception. Used by the post-filter.
 */
export function unwantedTypeReason(text: string | null, channel: string, cfg: PostTypesConfig, adCfg: FiltersConfig['ad']): string | null {
  const type = classifyByRules(text, channel, cfg, adCfg);
  if (type === 'motivation') return 'off_topic:motivation';
  if (type === 'social' && anyOf(matchForm(text ?? ''), cfg.greeting_reject_words ?? [])) return 'off_topic:greeting';
  return null;
}

/**
 * A post that gives or introduces a study file: booklet, sample questions, question bank, summary, book download
 * (Fatima, 2026-12-30). News that only mentions such a file passes. Used by the post-filter and drafts:withdraw.
 */
export function materialReason(text: string | null, channel: string, cfg: PostTypesConfig, filters: FiltersConfig): string | null {
  const m = filters.off_topic.materials;
  if (!m || !text) return null;
  const type = classifyByRules(text, channel, cfg, filters.ad);
  const news = type === 'official_news' || type === 'deadline';
  const lines = text.split('\n').map(matchForm).filter((l) => l.trim());
  const title = ` ${lines.slice(0, 2).map((l) => l.trim()).join(' ')} `;
  const find = (hay: string, words: string[]) => words.find((w) => containsPhrase(hay, w));

  if (news && find(title, m.news_title_words)) return null;
  let hit = find(title, m.title_words);
  if (!hit && !news && type !== 'guide') {
    hit = find(title, m.non_news_title_words);
    if (!hit && find(matchForm(text), m.get_words)) hit = find(title, m.file_words);
    if (!hit) {
      const line = lines.find((l) => find(l, m.get_words) && find(l, m.file_words));
      if (line) hit = find(line, m.file_words);
    }
  }
  return hit ? `off_topic:material:${hit}` : null;
}

/**
 * Stricter, for the automatic review: the finished draft itself offers a study file. Our draft is short, so a file
 * word anywhere in it counts, unless its headline is a decision about such files (news_title_words).
 */
export function draftMaterialReason(hook: string, body: string, filters: FiltersConfig): string | null {
  const m = filters.off_topic.materials;
  if (!m) return null;
  const head = matchForm(hook);
  if (m.news_title_words.some((w) => containsPhrase(head, w))) return null;
  const all = matchForm(`${hook} ${body}`);
  const hit = m.title_words.find((w) => containsPhrase(all, w)) ?? m.non_news_title_words.find((w) => containsPhrase(head, w))
    ?? (m.get_words.some((w) => containsPhrase(all, w)) ? m.file_words.find((w) => containsPhrase(all, w)) : undefined);
  return hit ? `off_topic:material:${hit}` : null;
}

/** News or deadline by the rules; the post-filter lets these use the news keywords (answer to open question 2). */
export function isNewsByRules(text: string | null, channel: string, cfg: PostTypesConfig, adCfg: FiltersConfig['ad']): boolean {
  const t = classifyByRules(text, channel, cfg, adCfg);
  return t === 'official_news' || t === 'deadline';
}
