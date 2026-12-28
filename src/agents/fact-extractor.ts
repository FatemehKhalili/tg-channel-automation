// fact-extractor (section 10, step one): selected posts -> facts in tg_facts. The post becomes "used".
// This is the only step after filtering that reads text_raw for writing purposes.
import type pg from 'pg';
import { readPrompt, type LlmClient } from '../lib/llm.js';
import type { Logger } from '../lib/log.js';
import { factsSchema, type FactsOutput } from '../lib/schemas.js';

const MAX_FACT_WORDS = 15;

export async function runFactExtractor(deps: { pool: pg.Pool; llm: LlmClient; dryRun: boolean; log: Logger; limit?: number; only?: string[]; sinceDays?: number }) {
  const { pool, llm, dryRun, log } = deps;
  const prompt = readPrompt('fact-extractor');
  const { rows } = await pool.query(
    `select p.id, p.permalink, p.text_raw, p.post_type, p.posted_at, p.channel, s.vertical from tg_source_posts p join tg_sources s on s.channel = p.channel
       left join tg_facts f on f.source_post_id = p.id
      where p.status = 'selected' and f.id is null and ($2::text[] is null or p.permalink = any($2))
        and ($3::int is null or p.posted_at > now() - make_interval(days => $3))
      order by p.posted_at desc limit $1`, [deps.limit ?? 30, deps.only ?? null, deps.sinceDays ?? null]);
  log.info(`start${dryRun ? ' (dry-run)' : ''}: ${rows.length} selected posts`);
  let withFacts = 0; let empty = 0; let failed = 0;
  for (const r of rows) {
    try {
      const out = await llm.callJson<FactsOutput>({
        task: 'fact-extractor', system: prompt.text, user: extractorMessage(r.post_type, r.posted_at, r.text_raw), schema: factsSchema, mode: 'precise',
      });
      const facts = out.facts.filter((f) => f.what.trim());
      for (const f of facts) {
        const n = f.what.trim().split(/\s+/).length;
        if (n > MAX_FACT_WORDS) log.warn(`#${r.id}: fact has ${n} words (> ${MAX_FACT_WORDS}), may be a rewrite: ${f.what}`);
      }
      if (facts.length === 0) { empty++; log.info(`#${r.id} ${r.permalink}: no facts, no draft`); }
      else withFacts++;
      if (dryRun) { log.info(`#${r.id} ${JSON.stringify(out)}`); continue; }
      await pool.query(
        `insert into tg_facts (source_post_id, facts, source_url, source_permalink, source_channel, vertical, post_type)
         values ($1, $2::jsonb, $3, $4, $5, $6, $7) on conflict (source_post_id) do nothing`,
        [r.id, JSON.stringify(facts), out.source_url, r.permalink, r.channel, r.vertical, r.post_type]);
      await pool.query(`update tg_source_posts set status='used' where id=$1 and status='selected'`, [r.id]);
    } catch (err) {
      failed++;
      log.error(`#${r.id} ${r.permalink}: extraction failed`, err);
    }
  }
  log.info(`end: with_facts=${withFacts} empty=${empty} failed=${failed}`);
  return { withFacts, empty, failed };
}

/** Publication day in the Persian calendar, Tehran time, e.g. «یکشنبه ۶ دی ۱۴۰۵». */
export function persianDay(d: Date): string {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).formatToParts(d);
  const get = (t: string) => parts.find((x) => x.type === t)?.value ?? '';
  return `${get('weekday')} ${get('day')} ${get('month')} ${get('year')}`;
}

export function extractorMessage(type: string | null, postedAt: Date | string | null, text: string | null): string {
  const day = postedAt ? `\nتاریخ انتشار: ${persianDay(new Date(postedAt))}` : '';
  return `نوع پست: ${type ?? 'official_news'}${day}\n\n${text ?? ''}`;
}

