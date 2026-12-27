// scorer (section 9): post type by rule, E and R, then the day's selection per vertical.
// new -> scored (or rejected for type ad); the top of each vertical -> selected.
// Content posts wait 24 hours before they get a score; news posts go on in the same run.
import type pg from 'pg';
import { VERTICALS, type Vertical } from '../lib/config.js';
import { classifyByRules, readPostTypesConfig, type PostType, type PostTypesConfig } from '../lib/classify.js';
import { readFiltersConfig, type FiltersConfig } from '../lib/filters.js';
import type { Logger } from '../lib/log.js';
import { containsPhrase, matchForm, normalize } from '../lib/normalize.js';
import {
  engagementScore, finalScore, readCharter, readScoringConfig, readSynonyms, relevanceScore,
  type Charter, type ScoringConfig, type Synonyms,
} from '../lib/scoring.js';
import { jaccard, shingles } from '../lib/similarity.js';

export const NEWS_TYPES: PostType[] = ['official_news', 'deadline'];
// motivation is not used: the client rejects motivational posts (open question 14, 2026-12-27)
export const CONTENT_TYPES: PostType[] = ['study_content', 'guide'];

interface Row {
  id: number; permalink: string; channel: string; vertical: Vertical; text: string | null;
  postedAt: Date; views: number; reactions: number; postType: PostType | null;
  e: number | null; r: number | null; status: string;
}

export interface ScorerDeps {
  pool: pg.Pool; dryRun: boolean; log: Logger; now?: Date;
  /** false: score only, no selection (the runs after each read; the day's selection runs once). Default true. */
  select?: boolean;
  cfg?: ScoringConfig; typesCfg?: PostTypesConfig; filtersCfg?: FiltersConfig;
  charters?: Record<Vertical, Charter>; synonyms?: Synonyms;
}

export interface ScorerResult {
  scored: number; waiting: number; rejectedAds: number;
  selected: Record<Vertical, { id: number; permalink: string; postType: string; s: number }[]>;
}

async function load(pool: pg.Pool, where: string, params: unknown[] = []): Promise<Row[]> {
  const { rows } = await pool.query(
    `select p.id, p.permalink, p.channel, s.vertical, p.text_raw, p.posted_at, p.views, p.reactions,
            p.post_type, p.e_score, p.r_score, p.status
       from tg_source_posts p join tg_sources s on s.channel = p.channel where ${where}`, params);
  return rows.map((r) => ({
    id: Number(r.id), permalink: r.permalink, channel: r.channel, vertical: r.vertical, text: r.text_raw,
    postedAt: new Date(r.posted_at), views: r.views, reactions: r.reactions, postType: r.post_type,
    e: r.e_score === null ? null : Number(r.e_score), r: r.r_score === null ? null : Number(r.r_score), status: r.status,
  }));
}

export async function runScorer(deps: ScorerDeps): Promise<ScorerResult> {
  const { pool, dryRun, log } = deps;
  const now = deps.now ?? new Date();
  const cfg = deps.cfg ?? readScoringConfig();
  const typesCfg = deps.typesCfg ?? readPostTypesConfig();
  const adCfg = (deps.filtersCfg ?? readFiltersConfig()).ad;
  const synonyms = deps.synonyms ?? readSynonyms();
  const charters = deps.charters ?? Object.fromEntries(VERTICALS.map((v) => [v, readCharter(v)])) as Record<Vertical, Charter>;
  log.info(`start${dryRun ? ' (dry-run)' : ''}`);

  const result: ScorerResult = { scored: 0, waiting: 0, rejectedAds: 0, selected: { nahaei: [], konkoor: [], tizhooshan: [] } };
  const hours = (d: Date) => (now.getTime() - d.getTime()) / 3_600_000;

  // 1. score the "new" posts
  const fresh = await load(pool, `p.status = 'new'`);
  const historyCache = new Map<string, { postedAt: Date; views: number }[]>();
  async function history(channel: string) {
    let h = historyCache.get(channel);
    if (!h) {
      const { rows } = await pool.query(
        `select posted_at, views from tg_source_posts where channel = $1 order by posted_at desc limit 500`, [channel]);
      h = rows.map((r) => ({ postedAt: new Date(r.posted_at), views: r.views }));
      historyCache.set(channel, h);
    }
    return h;
  }

  const scoredRows: Row[] = [];
  for (const p of fresh) {
    const ruleType = classifyByRules(p.text, p.channel, typesCfg, adCfg);
    // the rules leave a post as "other" for the model; keep the type the model already gave it
    const type: PostType = ruleType === 'other' && p.postType && p.postType !== 'other' ? p.postType : ruleType;
    if (type === 'ad') {
      result.rejectedAds++;
      if (!dryRun) await pool.query(`update tg_source_posts set status='rejected', reject_reason='type:ad', post_type='ad' where id=$1 and status='new'`, [p.id]);
      continue;
    }
    const isNews = NEWS_TYPES.includes(type);
    if (!isNews && hours(p.postedAt) < cfg.content_path_min_age_hours) {
      result.waiting++;
      if (!dryRun) await pool.query(`update tg_source_posts set post_type=$2 where id=$1 and status='new'`, [p.id, type]);
      continue;
    }
    const before = (await history(p.channel)).filter((h) => h.postedAt < p.postedAt).map((h) => h.views);
    const e = engagementScore(p.views, p.reactions, before, cfg.engagement);
    const r = relevanceScore(p.text ?? '', p.vertical, charters[p.vertical], synonyms, cfg.relevance);
    if (e === null && !isNews) { result.waiting++; continue; } // history still too short
    result.scored++;
    p.postType = type; p.e = e; p.r = r; p.status = 'scored';
    scoredRows.push(p);
    if (!dryRun) {
      await pool.query(`update tg_source_posts set status='scored', post_type=$2, e_score=$3, r_score=$4 where id=$1 and status='new'`, [p.id, type, e, r]);
    }
  }

  if (deps.select === false) {
    log.info(`end: scored=${result.scored} waiting=${result.waiting} rejected_ads=${result.rejectedAds} (no selection)`);
    return result;
  }

  // 2. selection: rank each vertical, take the top N. No numeric threshold (section 9).
  const pool2 = dryRun
    ? [...scoredRows, ...(await load(pool, `p.status = 'scored'`))]
    : await load(pool, `p.status = 'scored'`);
  const seen = new Set<number>();
  const candidates = pool2.filter((p) => !seen.has(p.id) && seen.add(p.id));
  const recent = await load(pool, `p.posted_at >= $1 and p.status <> 'rejected'`, [new Date(now.getTime() - cfg.news_confirm.window_hours * 3_600_000 * 2)]);

  const confirmed = (p: Row) => {
    if (p.postType === 'official_news') return true; // names an official body (rule)
    // a deadline confirmed by one official source (section 9): an official body named, or a link to its site
    const mf = matchForm(p.text ?? '');
    if (typesCfg.official_orgs.some((o) => containsPhrase(mf, o))) return true;
    if (adCfg.official_domains.some((d) => (p.text ?? '').toLowerCase().includes(d))) return true;
    const mine = shingles(normalize(p.text ?? ''));
    return recent.some((o) => o.channel !== p.channel
      && Math.abs(o.postedAt.getTime() - p.postedAt.getTime()) <= cfg.news_confirm.window_hours * 3_600_000
      && jaccard(mine, shingles(normalize(o.text ?? ''))) >= cfg.news_confirm.other_channel_similarity);
  };

  for (const v of VERTICALS) {
    const ranked = candidates
      .filter((p) => p.vertical === v && p.postType)
      .filter((p) => {
        const age = hours(p.postedAt);
        if (NEWS_TYPES.includes(p.postType!)) return age <= cfg.news_path_max_age_hours && confirmed(p);
        if (CONTENT_TYPES.includes(p.postType!)) return age >= cfg.content_path_min_age_hours && age <= cfg.content_path_max_age_hours && p.e !== null;
        return false; // social and other are not used in version 1
      })
      .map((p) => ({ p, s: finalScore(p.e ?? 0, p.r ?? 0, cfg.selection) }))
      .sort((a, b) => b.s - a.s)
      .slice(0, cfg.selection.max_per_vertical);
    if (ranked.length < cfg.selection.min_per_vertical) log.warn(`${v}: only ${ranked.length} candidates (min ${cfg.selection.min_per_vertical})`);
    for (const { p, s } of ranked) {
      result.selected[v].push({ id: p.id, permalink: p.permalink, postType: p.postType!, s });
      if (!dryRun) await pool.query(`update tg_source_posts set status='selected' where id=$1 and status='scored'`, [p.id]);
    }
  }
  const sel = VERTICALS.map((v) => `${v}=${result.selected[v].length}`).join(' ');
  log.info(`end: scored=${result.scored} waiting=${result.waiting} rejected_ads=${result.rejectedAds} selected ${sel}`);
  return result;
}
