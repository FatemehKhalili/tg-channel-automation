// reach-predictor (section 13, delivery 4 step 2), phases zero and one.
//   phase 0, under 30 posts of the channel with a 24-hour reading: no number; the card says «داده کافی نیست».
//   phase 1, 30 to 150: median of the 24-hour views of the channel's last ten posts in the same time-of-day band.
// Every prediction is written to tg_predictions (also the empty ones), and the metrics collector fills in the
// actual 24-hour views later, so the dashboard can compare prediction error with the simple median's.
// Phase 2 (regression, over 150 posts) is not built yet; until it beats this median it would not be used anyway.
import type pg from 'pg';
import type { Logger } from '../lib/log.js';
import { readCharter } from '../lib/scoring.js';
import { tehranMinutes } from './publisher.js';

export const PHASE_ONE_FROM = 30;
export const PHASE_TWO_FROM = 150;
export const MEDIAN_OF = 10;
export const MODEL_PHASE0 = 'phase0-none';
export const MODEL_MEDIAN = 'phase1-median10-band';

/** Time-of-day band in Tehran: morning before 12:00, afternoon before 17:00, evening after. */
export function band(minutesOfDay: number): 'morning' | 'afternoon' | 'evening' {
  return minutesOfDay < 12 * 60 ? 'morning' : minutesOfDay < 17 * 60 ? 'afternoon' : 'evening';
}

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

/** The charter slot a draft made now will most likely be published in: the next slot after now (Tehran). */
export function nextSlotMinutes(slots: string[], now: Date): number {
  const nowMin = tehranMinutes(now);
  const mins = slots.map((s) => { const [h, m] = s.split(':').map(Number) as [number, number]; return h * 60 + m; }).sort((a, b) => a - b);
  return mins.find((m) => m >= nowMin) ?? mins[0]!;
}

export interface PastPost { views24h: number; publishedMinutes: number }

/** Phase and number for one draft, from the channel's past posts (newest first). */
export function predict(past: PastPost[], slotMinutes: number): { model: string; predicted: number | null } {
  if (past.length < PHASE_ONE_FROM) return { model: MODEL_PHASE0, predicted: null };
  const same = past.filter((p) => band(p.publishedMinutes) === band(slotMinutes)).slice(0, MEDIAN_OF);
  const pool = same.length >= MEDIAN_OF ? same : past.slice(0, MEDIAN_OF);
  return { model: MODEL_MEDIAN, predicted: median(pool.map((p) => p.views24h)) };
}

export async function runReachPredictor(opts: { pool: pg.Pool; log: Logger; dryRun: boolean; now?: Date }) {
  const { pool, log, dryRun } = opts;
  const now = opts.now ?? new Date();
  const { rows: drafts } = await pool.query(
    `select d.id, d.channel_slug from tg_drafts d
      where d.status = 'pending' and not exists (select 1 from tg_predictions p where p.draft_id = d.id)
      order by d.id`);
  log.info(`start${dryRun ? ' (dry-run)' : ''}: ${drafts.length} drafts without a prediction`);
  const pastBy = new Map<string, PastPost[]>();
  let made = 0;
  for (const d of drafts) {
    if (!pastBy.has(d.channel_slug)) {
      // only posts of the real channel count: test-channel views say nothing about the audience
      const chat = readCharter(d.channel_slug).telegram_chat;
      const { rows } = await pool.query(
        `select views_24h, published_at from tg_posts where channel_slug = $1 and chat = $2 and views_24h is not null
          order by published_at desc limit $3`, [d.channel_slug, chat, PHASE_TWO_FROM]);
      pastBy.set(d.channel_slug, rows.map((r) => ({ views24h: Number(r.views_24h), publishedMinutes: tehranMinutes(new Date(r.published_at)) })));
    }
    const past = pastBy.get(d.channel_slug)!;
    const { model, predicted } = predict(past, nextSlotMinutes(readCharter(d.channel_slug).publish_slots, now));
    if (dryRun) { log.info(`would predict draft #${d.id} (${d.channel_slug}): ${predicted ?? 'not enough data'} [${model}, ${past.length} past posts]`); continue; }
    await pool.query(`insert into tg_predictions (draft_id, model_version, predicted) values ($1, $2, $3) on conflict do nothing`, [d.id, model, predicted]);
    if (predicted !== null) await pool.query(`update tg_drafts set predicted_views = $2 where id = $1`, [d.id, predicted]);
    made++;
  }
  log.info(`end: predictions=${made}`);
  return { made };
}
