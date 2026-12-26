// post-classifier (section 9): posts the rules left as "other" go to the model once a day, fifty per call.
// The model only names a type (the six of section 9, or other); it writes no text.
import type pg from 'pg';
import { readPrompt, type LlmClient } from '../lib/llm.js';
import type { Logger } from '../lib/log.js';
import { classifierSchema } from '../lib/schemas.js';

const BATCH = 50;

export async function runPostClassifier(deps: { pool: pg.Pool; llm: LlmClient; dryRun: boolean; log: Logger }): Promise<{ classified: number; failed: number }> {
  const { pool, llm, dryRun, log } = deps;
  const prompt = readPrompt('classifier');
  const { rows } = await pool.query(
    `select id, text_raw from tg_source_posts where post_type = 'other' and reject_reason is distinct from 'type:other:model' and status in ('new','scored') and has_text order by posted_at desc limit 500`);
  log.info(`start${dryRun ? ' (dry-run)' : ''}: ${rows.length} posts of type other`);
  let classified = 0; let failed = 0;
  for (let i = 0; i < rows.length; i += BATCH) {
    const batch = rows.slice(i, i + BATCH).map((r) => ({ id: Number(r.id), text: r.text_raw as string }));
    try {
      const out = await llm.callJson<{ items: { id: number; post_type: string; confidence: number }[] }>({
        task: 'classifier', system: prompt.text, user: JSON.stringify(batch), schema: classifierSchema, mode: 'precise',
      });
      const ids = new Set(batch.map((b) => b.id));
      for (const item of out.items) {
        if (!ids.has(item.id)) continue;
        classified++;
        if (dryRun) { log.info(`#${item.id} -> ${item.post_type} (${item.confidence})`); continue; }
        if (item.post_type === 'ad') {
          await pool.query(`update tg_source_posts set post_type='ad', status='rejected', reject_reason='type:ad:model' where id=$1`, [item.id]);
        } else if (item.post_type === 'other') {
          // the model agrees it fits no type: mark it so it is not sent again tomorrow; the scorer never selects "other"
          await pool.query(`update tg_source_posts set reject_reason='type:other:model' where id=$1`, [item.id]);
        } else {
          await pool.query(`update tg_source_posts set post_type=$2 where id=$1`, [item.id, item.post_type]);
        }
      }
    } catch (err) {
      failed += batch.length;
      log.error(`batch starting at #${batch[0]?.id} failed`, err);
    }
  }
  log.info(`end: classified=${classified} failed=${failed}`);
  return { classified, failed };
}
