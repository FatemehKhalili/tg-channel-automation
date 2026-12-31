// The three filters of section 8. Pure functions: no database, no network, no model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { containsPhrase, matchForm, normalize, normalizeText } from './normalize.js';
import { jaccard, shingles } from './similarity.js';
import { toAsciiDigits } from './views.js';
import type { Vertical } from './config.js';

export interface FiltersConfig {
  ad: {
    keywords: string[];
    patterns: string[];
    contact_words: string[];
    price_units: string[];
    official_domains: string[];
    /** phone numbers in a source channel's own fixed signature; not counted as ads (open question 3) */
    signature_phones?: Record<string, string[]>;
    /** lines with these words are an ad footer under useful news (open question 4): removed before the ad checks */
    footer_markers?: string[];
  };
  off_topic: {
    min_chars: number;
    vertical_keywords: Record<Vertical, string[]>;
    out_of_scope?: { all: string[] } & Partial<Record<Vertical, string[]>>;
    /** out of scope only when none of `unless` is in the text, e.g. kindergartens named in a school-closure list */
    /** phrases that contain an out_of_scope word but are about our audience («پذیرش دانشجو»); dropped before that check */
    out_of_scope_ignore?: string[];
    out_of_scope_soft?: { words: string[]; unless: string[] };
    grades?: Partial<Record<Vertical, number[]>>;
    /** school or university closure / remote-schooling news is not relevant (answer 1) */
    closure?: { subjects: string[]; words: string[]; head_chars?: number; unless_head?: string[] };
    /** posts that pass without a vertical keyword when every group has a match (answers 13, 15) */
    allow_without_vertical?: { why: string; all_of: string[][] }[];
    /** posts that give or introduce a study file, e.g. a booklet or sample questions (Fatima, 2026-12-30); see materialReason in classify.ts */
    materials?: { title_words: string[]; non_news_title_words: string[]; file_words: string[]; get_words: string[]; news_title_words: string[] };
    /** religious programmes, rejected when named in the first line (answer 15) */
    religious?: { title_words: string[] };
    /** for news and deadlines only: words that stand in for the vertical's keywords (answer 2 covers study posts) */
    news_keywords?: Partial<Record<Vertical, string[]>>;
  };
  duplicate: { similarity: number; window_days: number };
}

export function readFiltersConfig(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'filters.json')): FiltersConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as FiltersConfig;
}

export interface FilterPost {
  id: number;
  permalink: string;
  channel: string;
  vertical: Vertical;
  text: string | null;
  hasText: boolean;
  postedAt: Date;
  status?: string;
}

export type Decision = { pass: true } | { pass: false; reason: string };

const URL_RE = /(?:https?:\/\/|www\.)[^\s]+|\bt\.me\/[^\s]+/gi;
const HANDLE_RE = /(?<![\w.])@([A-Za-z][A-Za-z0-9_]{3,31})/g;

/** Ad filter. Returns the first matching rule as "ad:<rule>", or null. */
export function adReason(post: Pick<FilterPost, 'text' | 'channel'>, cfg: FiltersConfig['ad']): string | null {
  let raw = post.text ?? '';
  if (!raw) return null;
  // useful news with an ad footer passes once the footer is dropped (answer to open question 4, 2026-12-27)
  if (cfg.footer_markers?.length) {
    // only below the first line, and only when real news is left: a post that is all advertising stays an ad
    const lines = raw.split('\n');
    const kept = lines.filter((line, i) => i === 0 || !cfg.footer_markers!.some((w) => containsPhrase(matchForm(line), w)));
    if (kept.length < lines.length && normalizeText(kept.join(' ')).length >= 80) raw = kept.join('\n');
  }
  const mf = matchForm(raw);
  for (const kw of cfg.keywords) if (containsPhrase(mf, kw)) return `ad:keyword:${kw}`;
  const ascii = toAsciiDigits(raw);
  const has = (p: string) => cfg.patterns.includes(p);

  if (has('price')) {
    // a number followed by a currency word: "2 میلیون تومان", "۴۹۰ هزار تومان", "250,000 تومان"
    const units = cfg.price_units.map((u) => u.replace(/\s+/g, '\\s*')).join('|');
    if (new RegExp(`\\d[\\d,٬.]*\\s*(?:هزار|میلیون)?\\s*(?:${units})`).test(ascii)) return 'ad:price';
  }
  if (has('phone')) {
    let digitsJoined = ascii.replace(/(?<=\d)[\s-](?=\d)/g, '');
    for (const ph of cfg.signature_phones?.[post.channel] ?? []) digitsJoined = digitsJoined.split(ph).join(' ');
    if (/(?:\+98|0098|\b0)9\d{9}\b/.test(digitsJoined) || /\b0\d{2}\d{8}\b/.test(digitsJoined)) return 'ad:phone';
  }
  const contactWord = cfg.contact_words.some((w) => containsPhrase(mf, w));
  if (has('contact_id') && contactWord) {
    const own = post.channel.toLowerCase();
    for (const m of raw.matchAll(HANDLE_RE)) {
      if (m[1]!.toLowerCase() !== own) return 'ad:contact_id';
    }
  }
  if (has('signup_link')) {
    const signup = ['ثبت نام', 'خرید', 'register', 'signup', 'sign up'].some((w) => containsPhrase(mf, w));
    if (signup) {
      for (const m of raw.matchAll(URL_RE)) {
        const url = m[0].toLowerCase();
        const official = cfg.official_domains.some((d) => url.includes(d));
        const ownChannel = url.includes(`t.me/${post.channel.toLowerCase()}`);
        if (!official && !ownChannel) return 'ad:signup_link';
      }
    }
  }
  return null;
}

const ORDINALS: Record<string, number> = {
  اول: 1, دوم: 2, سوم: 3, چهارم: 4, پنجم: 5, ششم: 6, هفتم: 7, هشتم: 8, نهم: 9, دهم: 10, یازدهم: 11, دوازدهم: 12,
};

/** School grades named in the text: «پایهٔ نهم», «پایه ۱۲», «کلاس ششم», «دوازدهمی‌ها». */
export function gradesMentioned(text: string): number[] {
  const mf = matchForm(text);
  const found = new Set<number>();
  const re = / (?:پایه|کلاس)(?: ی)? (\d{1,2}|[^ ]+) /g;
  for (const m of mf.matchAll(re)) {
    const w = m[1]!;
    const n = /^\d+$/.test(w) ? Number(w) : ORDINALS[w];
    if (n && n >= 1 && n <= 12) found.add(n);
  }
  for (const [w, n] of Object.entries(ORDINALS)) if (n >= 9 && mf.includes(` ${w}ی ها `)) found.add(n);
  return [...found];
}

/** Off-topic filter: no text, too short, outside our audience, or none of the vertical's keywords. */
export function offTopicReason(post: Pick<FilterPost, 'text' | 'hasText' | 'vertical'>, cfg: FiltersConfig['off_topic'], isNews = false): string | null {
  if (!post.hasText || !post.text) return 'off_topic:no_text';
  if (normalizeText(post.text).length < cfg.min_chars) return 'off_topic:too_short';
  const mf = matchForm(post.text);
  const scope = [...(cfg.out_of_scope?.all ?? []), ...(cfg.out_of_scope?.[post.vertical] ?? [])];
  const inScope = (cfg.out_of_scope_ignore ?? []).reduce((t, ph) => t.split(matchForm(ph)).join(' '), mf);
  const out = scope.find((w) => containsPhrase(inScope, w));
  if (out) return `off_topic:out_of_scope:${out}`;
  const soft = cfg.out_of_scope_soft;
  if (soft && !soft.unless.some((w) => containsPhrase(mf, w))) {
    const hit = soft.words.find((w) => containsPhrase(mf, w));
    if (hit) return `off_topic:out_of_scope:${hit}`;
  }
  const allowed = cfg.grades?.[post.vertical];
  if (allowed) {
    const g = gradesMentioned(post.text);
    if (g.length && !g.some((x) => allowed.includes(x))) return `off_topic:grade:${g.sort((a, b) => a - b).join(',')}`;
  }
  if (cfg.closure) {
    // the closure must be what the post is about: subject and closure word near the top, and not a how-to guide
    const head = matchForm(post.text.slice(0, cfg.closure.head_chars ?? 160));
    const firstLine = matchForm(post.text.split('\n')[0] ?? '');
    const isGuide = (cfg.closure.unless_head ?? []).some((w) => containsPhrase(firstLine, w));
    if (!isGuide && cfg.closure.subjects.some((w) => containsPhrase(head, w)) && cfg.closure.words.some((w) => containsPhrase(head, w))) {
      return 'off_topic:closure';
    }
  }
  const title = matchForm(post.text.split('\n')[0] ?? '');
  const rel = cfg.religious?.title_words.find((w) => containsPhrase(title, w));
  if (rel) return `off_topic:religious:${rel}`;
  const kws = [...(cfg.vertical_keywords[post.vertical] ?? []), ...(isNews ? cfg.news_keywords?.[post.vertical] ?? [] : [])];
  const allowed2 = (cfg.allow_without_vertical ?? []).some((r) => r.all_of.every((g) => g.some((w) => containsPhrase(mf, w))));
  if (!allowed2 && !kws.some((k) => containsPhrase(mf, k))) return 'off_topic:no_vertical_keyword';
  return null;
}

/**
 * Runs all three filters over a set of posts. `posts` must hold every post of
 * the duplicate window (the earlier ones too), so a copy can be matched against
 * the original. Returns a decision for every post in `targets`.
 * A post is a duplicate of an earlier post (by posted_at, then id) in the last
 * window_days whose normalized text is more than `similarity` alike.
 */
/** `extra`: one more check after ad and off-topic, e.g. post types that are never used (classify.ts). */
export function runFilters(posts: FilterPost[], targetIds: Set<number>, cfg: FiltersConfig, extra?: (p: FilterPost) => string | null, isNews?: (p: FilterPost) => boolean): Map<number, Decision> {
  const sorted = [...posts].sort((a, b) => a.postedAt.getTime() - b.postedAt.getTime() || a.id - b.id);
  const sh = new Map<number, Set<string>>();
  for (const p of sorted) if (p.hasText && p.text) sh.set(p.id, shingles(normalize(p.text)));
  const windowMs = cfg.duplicate.window_days * 86_400_000;

  const out = new Map<number, Decision>();
  for (let i = 0; i < sorted.length; i++) {
    const p = sorted[i]!;
    if (!targetIds.has(p.id)) continue;
    const reason = adReason(p, cfg.ad) ?? offTopicReason(p, cfg.off_topic, isNews?.(p) ?? false) ?? extra?.(p) ?? duplicateReason(p, i);
    out.set(p.id, reason ? { pass: false, reason } : { pass: true });
  }
  return out;

  function duplicateReason(p: FilterPost, idx: number): string | null {
    const mine = sh.get(p.id);
    if (!mine || mine.size === 0) return null;
    for (let j = idx - 1; j >= 0; j--) {
      const q = sorted[j]!;
      if (p.postedAt.getTime() - q.postedAt.getTime() > windowMs) break;
      const theirs = sh.get(q.id);
      if (theirs && jaccard(mine, theirs) > cfg.duplicate.similarity) return `duplicate:${q.permalink}`;
    }
    return null;
  }
}
