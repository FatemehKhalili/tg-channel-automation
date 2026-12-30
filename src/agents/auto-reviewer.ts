// auto-reviewer: approves or rejects each waiting draft by written rules (client, 2026-12-30; replaces the
// person's approval of section 11). Rules in code run first; only a draft that passes them all costs one model
// call. Anything uncertain is not approved: a failed rule rejects, and if the model does not answer the draft
// is tried again and then left to a person. The rules in plain words: docs/auto-review-rules.md.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { draftMaterialReason, isNewsByRules, materialReason, readPostTypesConfig, unwantedTypeReason, type PostTypesConfig } from '../lib/classify.js';
import type { Vertical } from '../lib/config.js';
import { copyGate, readWhitelist } from '../lib/copy-gate.js';
import { adReason, offTopicReason, readFiltersConfig, type FiltersConfig } from '../lib/filters.js';
import { containsPhrase, matchForm } from '../lib/normalize.js';
import { readPrompt, type LlmClient } from '../lib/llm.js';
import type { Logger } from '../lib/log.js';
import { certaintyProblem, checkFields } from '../lib/render.js';
import { REVIEW_CHECKS, reviewerSchema, type Fact, type ReviewCheck, type ReviewerOutput, type WriterOutput } from '../lib/schemas.js';
import { readCharter } from '../lib/scoring.js';
import { persianDay } from './fact-extractor.js';

export interface AutoReviewConfig {
  mode: 'auto' | 'human';
  min_confidence: number;
  max_source_age_hours: { news: number; other: number };
  /** an automatic approval waits this long before it can be published, so people can reverse it */
  hold_minutes: number;
  model_attempts: number;
  model_retry_minutes: number;
  repeat_window_days: number;
}

export function readAutoReviewConfig(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'auto_review.json')): AutoReviewConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as AutoReviewConfig;
}

const NEWS_TYPES = new Set(['official_news', 'deadline']);

export interface DraftForReview {
  id: number; channel_slug: Vertical; post_type: string; confidence: number | null;
  fields: WriterOutput; rendered: string; facts: Fact[];
  source_text: string | null; source_channel: string; permalink: string; posted_at: Date;
}

export interface RuleSet { cfg: AutoReviewConfig; filters: FiltersConfig; types: PostTypesConfig; whitelist: string[] }
export const readRuleSet = (cfg = readAutoReviewConfig()): RuleSet =>
  ({ cfg, filters: readFiltersConfig(), types: readPostTypesConfig(), whitelist: readWhitelist() });

/** The rules that need no model. Returns the reason to reject, in Persian for the card, or null. */
export function ruleProblem(d: DraftForReview, rules: RuleSet, now: Date): string | null {
  const { cfg, filters, types, whitelist } = rules;
  const text = `${d.fields.hook}\n${d.fields.body}\n${d.fields.takeaway}`;
  const source = { text: d.source_text, channel: d.source_channel };

  if (!d.source_text?.trim()) return 'متن پست منبع در دسترس نیست.';
  if (adReason(source, filters.ad) || adReason({ text, channel: d.channel_slug }, filters.ad)) return 'تبلیغ است.';
  if (materialReason(d.source_text, d.source_channel, types, filters) || draftMaterialReason(d.fields.hook, `${d.fields.body} ${d.fields.takeaway}`, filters)) return 'دربارهٔ جزوه یا فایل درسی است.';
  if (d.post_type === 'motivation' || unwantedTypeReason(d.source_text, d.source_channel, types, filters.ad)) return 'متن انگیزشی یا تبریک است.';
  const off = offTopicReason({ text: d.source_text, hasText: true, vertical: d.channel_slug }, filters.off_topic,
    NEWS_TYPES.has(d.post_type) || isNewsByRules(d.source_text, d.source_channel, types, filters.ad));
  if (off === 'off_topic:closure') return 'خبر تعطیلی یا غیرحضوری شدن است.';
  // the card should name the real reason when an off-topic post is also about a study file
  if (off && filters.off_topic.materials?.title_words.some((w) => containsPhrase(matchForm(d.source_text!), w))) return 'دربارهٔ جزوه یا فایل درسی است.';
  if (off) return 'به موضوع این کانال ربط ندارد.';

  const ageHours = (now.getTime() - d.posted_at.getTime()) / 3_600_000;
  if (ageHours > (NEWS_TYPES.has(d.post_type) ? cfg.max_source_age_hours.news : cfg.max_source_age_hours.other)) return 'پست منبع قدیمی است.';
  if (d.confidence === null || d.confidence < cfg.min_confidence) return 'اطمینان مدل به متن پایین است.';
  if (!copyGate(text, [{ permalink: d.permalink, text: d.source_text }], whitelist).pass) return 'بیش از حد به متن منبع شبیه است.';
  if (certaintyProblem(d.facts, d.fields)) return 'حرف یک نفر را تصمیم قطعی نشان داده است.';
  if (checkFields(d.fields, d.rendered, readCharter(d.channel_slug)).length) return 'قالب پست درست نیست (طول، تعداد جمله، شماره یا آیدی).';
  return null;
}

const CHECK_LABELS: Record<ReviewCheck, string> = {
  faithful: 'با منبع نمی‌خواند',
  relevant: 'به درد مخاطب این کانال نمی‌خورد',
  current: 'مهلت یا زمانش گذشته است',
  no_study_file: 'دربارهٔ جزوه یا فایل درسی است',
  allowed: 'موضوعش جزو موضوع‌های ممنوع است',
  useful: 'اطلاع مشخصی نمی‌دهد',
  not_repeated: 'تکراری است',
};

/** Turns the model's answers into a reason to reject, or null when every condition holds. */
export function modelProblem(out: ReviewerOutput): string | null {
  const failed = REVIEW_CHECKS.filter((c) => out[c] !== true);
  if (!failed.length) return null;
  const note = out.reason.trim().slice(0, 300);
  return `${failed.map((c) => CHECK_LABELS[c]).join('، ')}.${note ? ` ${note}` : ''}`;
}

const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

export interface Verdict { decision: 'approved' | 'rejected'; reason: string | null }

/** Checks one draft; writes nothing. Throws when the model does not answer. */
export async function evaluateDraft(pool: pg.Pool, llm: LlmClient | undefined, d: DraftForReview, rules: RuleSet, now: Date): Promise<Verdict> {
  const problem = ruleProblem(d, rules, now);
  if (problem) return { decision: 'rejected', reason: problem };
  if (!llm) throw new Error('no model configured');
  const { rows: earlier } = await pool.query(
    `select coalesce(human_edit, rendered) as text from tg_drafts
      where channel_slug=$1 and id<>$2 and status in ('approved','published')
        and decided_at <= $3 and decided_at > $3::timestamptz - make_interval(days => $4)
      order by decided_at desc limit 20`, [d.channel_slug, d.id, now, rules.cfg.repeat_window_days]);
  const charter = readCharter(d.channel_slug);
  const out = await llm.callJson<ReviewerOutput>({
    task: 'reviewer', system: readPrompt('reviewer').text, schema: reviewerSchema, mode: 'precise',
    user: [
      `امروز: ${persianDay(now)}`,
      `مخاطب کانال: ${charter.audience}`,
      `موضوع‌های ممنوع کانال: ${charter.avoids.join('، ')}`,
      `تاریخ انتشار پست منبع: ${persianDay(d.posted_at)}`,
      `پست منبع:\n${d.source_text}`,
      `پیش‌نویس:\n${d.fields.hook}\n${d.fields.body}\n${d.fields.takeaway}`,
      `پست‌های قبلی کانال:\n${earlier.length ? earlier.map((r, i) => `${i + 1}) ${plain(r.text)}`).join('\n') : '(هیچ)'}`,
    ].join('\n\n'),
  });
  const reason = modelProblem(out);
  return { decision: reason ? 'rejected' : 'approved', reason };
}

export const DRAFT_COLUMNS = `d.id, d.channel_slug, d.post_type, d.confidence, d.fields, d.rendered, f.facts,
  p.text_raw as source_text, p.channel as source_channel, p.permalink, p.posted_at`;
export const toDraft = (r: Record<string, unknown>): DraftForReview =>
  ({ ...r, id: Number(r.id), confidence: r.confidence === null ? null : Number(r.confidence) }) as DraftForReview;

/** Decides every waiting draft that is due. The cards are posted afterwards by the review bot. */
export async function autoReview(opts: { pool: pg.Pool; llm?: LlmClient; log: Logger; cfg?: AutoReviewConfig; now?: Date }) {
  const { pool, llm, log } = opts;
  const rules = readRuleSet(opts.cfg);
  const { cfg } = rules;
  const now = opts.now ?? new Date();
  const counts = { approved: 0, rejected: 0, failed: 0 };
  // News first, then the drafts the writer was surest of: they get the day's places.
  const { rows } = await pool.query(
    `select ${DRAFT_COLUMNS} from tg_drafts d join tg_facts f on f.id = d.fact_id join tg_source_posts p on p.id = f.source_post_id
      where d.status='pending' and d.review_mode is null and d.review_message_id is null and d.auto_attempts < $1
        and (d.auto_tried_at is null or d.auto_tried_at <= $2::timestamptz - make_interval(mins => $3))
        and (exists (select 1 from tg_predictions x where x.draft_id = d.id) or d.created_at < $2::timestamptz - interval '10 minutes')
      order by (d.post_type in ('official_news','deadline')) desc, d.confidence desc nulls last, d.id`,
    [cfg.model_attempts, now, cfg.model_retry_minutes]);
  for (const r of rows) {
    const d = toDraft(r);
    try {
      const { rows: q } = await pool.query(`select count(*)::int as n from tg_drafts where channel_slug=$1 and status='approved'`, [d.channel_slug]);
      const places = readCharter(d.channel_slug).publish_slots.length;
      const verdict: Verdict = q[0].n >= places
        ? { decision: 'rejected', reason: 'صف انتشار این کانال برای یک روز پر است.' }
        : await evaluateDraft(pool, llm, d, rules, now);
      const u = await pool.query(
        `update tg_drafts set status=$2, review_mode='auto', auto_decision=$2, auto_reason=$3, reject_reason=$4, decided_at=now()
          where id=$1 and status='pending' and review_mode is null`,
        [d.id, verdict.decision, verdict.reason, verdict.reason ? `auto: ${verdict.reason}` : null]);
      if (!u.rowCount) continue;
      counts[verdict.decision]++;
      log.info(`draft #${d.id} ${verdict.decision} automatically${verdict.reason ? `: ${verdict.reason}` : ''}`);
    } catch (err) {
      counts.failed++;
      await pool.query(`update tg_drafts set auto_attempts = auto_attempts + 1, auto_tried_at = $2 where id=$1`, [d.id, now]);
      log.error(`draft #${d.id}: automatic review failed; not approved`, err);
    }
  }
  return counts;
}
