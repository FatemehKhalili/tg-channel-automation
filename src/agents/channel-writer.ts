// channel-writer (section 10, step two). Input to the model: charter, post type, facts, source link, two approved
// examples. Nothing else. The source text is never loaded here; the copy gate (separate module, below) reads it
// only to compare, after the draft is written.
import type pg from 'pg';
import { copyGate, readWhitelist } from '../lib/copy-gate.js';
import { readPrompt, type LlmClient } from '../lib/llm.js';
import type { Logger } from '../lib/log.js';
import { certaintyProblem, checkFields, readOfficialSources, render, sourceRef, type OfficialSources } from '../lib/render.js';
import { persianDay } from './fact-extractor.js';
import { CONTENT_TYPES, verifierSchema, writerSchema, type Fact, type VerifierOutput, type WriterOutput } from '../lib/schemas.js';
import { readCharter, type Charter } from '../lib/scoring.js';
import type { Vertical } from '../lib/config.js';

export interface WriterJob {
  factId: number; channelSlug: Vertical; postType: string; facts: Fact[];
  sourceUrl: string | null; permalink: string; sourceChannel: string;
}

/** Fills the writer prompt. Only charter fields, post type, facts, source link and examples go in. */
export function buildWriterPrompt(template: string, charter: Charter, examples: string[]): string {
  return template
    .replace('{charter.slug}', charter.slug)
    .replace('{charter.audience}', charter.audience)
    .replace('{charter.tone}', charter.tone)
    .replace('{charter.avoids}', charter.avoids.join('، '))
    .replace('{examples}', examples.length ? examples.map((e, i) => `نمونهٔ ${i + 1}:\n${e}`).join('\n\n') : '(هنوز نمونه‌ای نیست)')
    .replace(/ورودی: \{[^}]*\}\s*$/, 'ورودی در پیام کاربر آمده است.');
}

/** The writer's own database role (migration 011): tg_facts and tg_drafts only, no tg_source_posts. */
export const WRITER_ROLE = 'tg_writer';

async function examplesFor(pool: pg.Pool | pg.PoolClient, slug: string, postType: string): Promise<string[]> {
  const { rows } = await pool.query(
    `select coalesce(human_edit, rendered) as text from tg_drafts
      where channel_slug=$1 and post_type=$2 and status in ('approved','published')
      order by (human_edit is not null) desc, (review_mode is distinct from 'auto') desc, decided_at desc nulls last limit 2`, [slug, postType]);
  return rows.map((r) => String(r.text).replace(/<[^>]+>/g, ''));
}

export async function runChannelWriter(deps: { pool: pg.Pool; llm: LlmClient; dryRun: boolean; log: Logger; limit?: number; only?: string[] }) {
  const { pool, llm, dryRun, log } = deps;
  const prompt = readPrompt('writer');
  const verifierPrompt = readPrompt('verifier');
  const official: OfficialSources = readOfficialSources();
  const whitelist = readWhitelist();
  // The writer's queries run as WRITER_ROLE, which cannot read tg_source_posts at all.
  const counts = { pending: 0, blocked: 0, failed: 0 };
  const db = await pool.connect();
  await db.query(`set role ${WRITER_ROLE}`);
  try {
  const { rows } = await db.query(
    `select f.id as fact_id, f.facts, f.source_url, f.post_type, f.source_permalink as permalink, f.source_channel as channel, f.vertical
       from tg_facts f left join tg_drafts d on d.fact_id = f.id
      where d.id is null and jsonb_array_length(f.facts) > 0 and f.source_permalink is not null and ($2::text[] is null or f.source_permalink = any($2))
      order by f.created_at limit $1`, [deps.limit ?? 30, deps.only ?? null]);
  log.info(`start${dryRun ? ' (dry-run)' : ''}: ${rows.length} fact sets without a draft`);

  for (const r of rows) {
    const job: WriterJob = {
      factId: Number(r.fact_id), channelSlug: r.vertical, postType: r.post_type, facts: r.facts,
      sourceUrl: r.source_url, permalink: r.permalink, sourceChannel: r.channel,
    };
    try {
      const charter = readCharter(job.channelSlug);
      const system = buildWriterPrompt(prompt.text, charter, await examplesFor(db, charter.slug, job.postType));
      const type = (CONTENT_TYPES as readonly string[]).includes(job.postType) ? job.postType : 'official_news';
      const baseInput = { post_type: type, facts: job.facts, source_url: job.sourceUrl };
      const src = sourceRef(job.sourceUrl, job.permalink, job.sourceChannel, official);

      let note = '';
      let draft: { out: WriterOutput; html: string } | null = null;
      let status: 'pending' | 'blocked' = 'pending';
      let gateRuns = 0;
      let verifierRuns = 0;
      for (let attempt = 1; attempt <= 4 && !draft; attempt++) {
        const out = await llm.callJson<WriterOutput>({
          task: 'writer', system, user: JSON.stringify(baseInput) + (note ? `\n\n${note}` : ''), schema: writerSchema, mode: 'creative',
        });
        const html = render(out, charter, src);
        const problems = checkFields(out, html, charter);
        const certainty = certaintyProblem(job.facts, out);
        if (certainty) problems.push(certainty);
        if (problems.length) {
          if (attempt >= 2) throw new Error(`field limits failed twice: ${problems.join('; ')}`);
          note = `پاسخ قبلی این مشکل‌ها را داشت؛ دوباره بنویس: ${problems.join('؛ ')}`;
          continue;
        }
        // The eight-word gate (section 5) against the source text. Loaded here only for comparison.
        const { rows: srcRows } = await pool.query(
          `select p.permalink, p.text_raw as text, p.posted_at from tg_facts f join tg_source_posts p on p.id = f.source_post_id where f.id = $1`, [job.factId]);
        const gate = copyGate(`${out.hook} ${out.body} ${out.takeaway}`, srcRows, whitelist);
        gateRuns++;
        if (!gate.pass) {
          log.warn(`fact #${job.factId}: copy gate blocked (${gate.longest} shared words with ${gate.againstPermalink})`);
          if (gateRuns >= 2) { status = 'blocked'; draft = { out, html }; break; }
          note = 'پیش‌نویس قبلی بیش از حد به متن یک پست دیگر شبیه بود. با جمله‌بندی کاملاً تازه بنویس.';
          continue;
        }
        // A second model pass compares the draft with the source for meaning only (opposite claims, a statement
        // shown as a decision, wrong scope or deadline). Two failures leave the draft blocked for a person to see.
        const check = await llm.callJson<VerifierOutput>({
          task: 'verifier', system: verifierPrompt.text, schema: verifierSchema, mode: 'precise',
          user: `تاریخ انتشار پست منبع: ${srcRows[0]?.posted_at ? persianDay(new Date(srcRows[0].posted_at)) : 'نامعلوم'}\n\nپست منبع:\n${srcRows[0]?.text ?? ''}\n\nپیش‌نویس:\n${out.hook}\n${out.body}\n${out.takeaway}`,
        });
        if (!check.faithful) {
          verifierRuns++;
          log.warn(`fact #${job.factId}: verifier: ${check.problems.join('; ')}`);
          if (verifierRuns >= 2) { status = 'blocked'; draft = { out, html }; break; }
          note = `پیش‌نویس قبلی با منبع نمی‌خواند: ${check.problems.join('؛ ')}. فقط از نکته‌ها و با همان معنی بنویس.`;
          continue;
        }
        draft = { out, html };
      }
      if (!draft) throw new Error('no draft after retries');
      counts[status]++;
      if (dryRun) { log.info(`fact #${job.factId} [${status}] ${charter.slug}\n${draft.html}`); continue; }
      await db.query(
        `insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status)
         values ($1,$2,$3,$4::jsonb,$5,$6,$7,$8)`,
        [job.factId, charter.slug, draft.out.post_type, JSON.stringify(draft.out), draft.html,
          Math.round(draft.out.confidence * 100) / 100, prompt.version, status]);
    } catch (err) {
      counts.failed++;
      log.error(`fact #${job.factId}: writer failed`, err);
    }
  }
  } finally {
    await db.query('reset role').catch(() => {});
    db.release();
  }
  log.info(`end: pending=${counts.pending} blocked=${counts.blocked} failed=${counts.failed}`);
  return counts;
}
