// Runs the automatic review on drafts people already decided, and compares. Writes nothing and sends nothing.
// Where the two differ, the source and the draft are printed too, to see why.
// Usage: npm run auto:trial -- [--limit=20]
import 'dotenv/config';
import { DRAFT_COLUMNS, evaluateDraft, readRuleSet, toDraft } from '../agents/auto-reviewer.js';
import { closePool, getPool } from '../lib/db.js';
import { createLlmFromEnv } from '../lib/llm.js';

async function main() {
  const limit = Number(process.argv.find((a) => a.startsWith('--limit='))?.slice(8) ?? 20);
  const pool = getPool();
  const llm = createLlmFromEnv();
  const rules = readRuleSet();
  const { rows } = await pool.query(
    `select ${DRAFT_COLUMNS}, d.created_at, d.status, d.reject_reason, d.human_edit is not null as edited
       from tg_drafts d join tg_facts f on f.id = d.fact_id join tg_source_posts p on p.id = f.source_post_id
      where d.status in ('approved','published','rejected') and d.review_mode is distinct from 'auto'
      order by d.id desc limit $1`, [limit]);
  let same = 0; let checked = 0;
  for (const r of rows) {
    const person = r.status === 'rejected' ? 'rejected' : 'approved';
    const label = `#${r.id} ${r.channel_slug} | person: ${person}${r.edited ? ' (edited)' : ''}`;
    try {
      const v = await evaluateDraft(pool, llm, toDraft(r), rules, new Date(r.created_at));
      checked++;
      if (v.decision === person) same++;
      console.log(`${v.decision === person ? '=' : '≠'} ${label} | auto: ${v.decision}${v.reason ? ` | ${v.reason}` : ''}${person === 'rejected' && r.reject_reason ? ` | person's reason: ${r.reject_reason}` : ''}`);
      if (v.decision !== person) console.log(`--- ${r.permalink}\n${r.source_text}\n--- draft\n${r.fields.hook}\n${r.fields.body}\n${r.fields.takeaway}\n---`);
    } catch (err) { console.log(`! ${label} | not checked: ${err instanceof Error ? err.message : err}`); }
  }
  console.log(`${checked} of ${rows.length} checked, ${same} the same as the person's decision. Nothing was changed.`);
}

main().then(closePool, async (err) => { console.error(err instanceof Error ? err.message : err); await closePool(); process.exit(1); });
