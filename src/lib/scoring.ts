// E, R and S of section 9. Pure functions; every number comes from config/scoring.json.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { containsPhrase, matchForm } from './normalize.js';
import type { Vertical } from './config.js';

export interface ScoringConfig {
  selection: { weights: { engagement: number; relevance: number }; min_per_vertical: number; max_per_vertical: number };
  engagement: {
    lift_weight: number; reaction_weight: number; lift_cap: number; reaction_rate_cap: number;
    median_window_posts: number; min_history_posts: number;
  };
  relevance: { vertical_match_weight: number; covers_weight: number; covers_hits_cap: number };
  content_path_min_age_hours: number;
  content_path_max_age_hours: number;
  news_path_max_age_hours: number;
  news_confirm: { other_channel_similarity: number; window_hours: number };
}

const ROOT = () => process.env.PROJECT_ROOT ?? process.cwd();

export function readScoringConfig(path = join(ROOT(), 'config', 'scoring.json')): ScoringConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as ScoringConfig;
}

export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/** E. Returns null when the channel has too little history for a reliable median. */
export function engagementScore(views: number, reactions: number, history: number[], cfg: ScoringConfig['engagement']): number | null {
  if (history.length < cfg.min_history_posts) return null;
  const med = median(history.slice(0, cfg.median_window_posts));
  if (views <= 0 || med <= 0) return 0;
  const lift = views / med;
  const e = 100 * (cfg.lift_weight * Math.min(lift, cfg.lift_cap) / cfg.lift_cap
    + cfg.reaction_weight * Math.min((reactions / views) / cfg.reaction_rate_cap, 1));
  return Math.round(e * 100) / 100;
}

export interface Charter {
  slug: Vertical;
  telegram_chat: string;
  audience: string;
  covers: string[];
  avoids: string[];
  tone: string;
  max_chars: number;
  layout: string[];
  signature: string;
  posts_per_day: number;
  publish_slots: string[];
}

export function readCharter(slug: string, dir = join(ROOT(), 'channels')): Charter {
  const c = JSON.parse(readFileSync(join(dir, `${slug}.json`), 'utf8')) as Charter;
  const missing = ['slug', 'audience', 'covers', 'avoids', 'tone', 'max_chars', 'layout', 'signature', 'publish_slots']
    .filter((k) => (c as unknown as Record<string, unknown>)[k] === undefined);
  if (missing.length) throw new Error(`channels/${slug}.json: missing ${missing.join(', ')}`);
  if (c.slug !== slug) throw new Error(`channels/${slug}.json: slug is "${c.slug}"`);
  return c;
}

export type Synonyms = Record<string, string[]>;

export function readSynonyms(path = join(ROOT(), 'config', 'synonyms.json')): Synonyms {
  return (JSON.parse(readFileSync(path, 'utf8')) as { terms: Synonyms }).terms;
}

const SUFFIXES = ['هایی', 'های', 'ها', 'ات', 'ی'];
/** Simple stemming: drop a plural or ezafe suffix from each word, so «سوالات» matches «سوال». */
function stemmed(hay: string): string {
  return ` ${hay.trim().split(' ').map((w) => {
    for (const s of SUFFIXES) if (w.length > s.length + 2 && w.endsWith(s)) return w.slice(0, -s.length);
    return w;
  }).join(' ')} `;
}

/** True when the topic or one of its synonyms is in the text. */
export function mentionsTopic(text: string, topic: string, synonyms: Synonyms): boolean {
  const hay = matchForm(text);
  const st = stemmed(hay);
  return [topic, ...(synonyms[topic] ?? [])].some((p) => containsPhrase(hay, p) || containsPhrase(st, p));
}

/** R. sourceVertical is the vertical of the source channel; charter is the target channel. */
export function relevanceScore(text: string, sourceVertical: Vertical, charter: Charter, synonyms: Synonyms, cfg: ScoringConfig['relevance']): number {
  if (charter.avoids.some((a) => mentionsTopic(text, a, synonyms))) return 0;
  const verticalMatch = sourceVertical === charter.slug ? 1 : 0;
  const hits = charter.covers.filter((c) => mentionsTopic(text, c, synonyms)).length;
  const r = 100 * (cfg.vertical_match_weight * verticalMatch + cfg.covers_weight * Math.min(hits / cfg.covers_hits_cap, 1));
  return Math.round(r * 100) / 100;
}

export function finalScore(e: number, r: number, cfg: ScoringConfig['selection']): number {
  return Math.round((cfg.weights.engagement * e + cfg.weights.relevance * r) * 100) / 100;
}
