// post-filter: rejects ads, off-topic posts and duplicates among posts with status "new" (section 8).
// Rejected rows get status "rejected" and a reject_reason; nothing is deleted. Passing rows stay "new" for the scorer.
import type pg from 'pg';
import { readFiltersConfig, runFilters, type FilterPost, type FiltersConfig } from '../lib/filters.js';
import type { Logger } from '../lib/log.js';

export interface PostFilterResult {
  checked: number;
  rejected: number;
  byReason: Record<string, number>;
  decisions: Map<number, { pass: boolean; reason?: string }>;
}

export async function loadPosts(pool: pg.Pool, where: string, params: unknown[] = []): Promise<FilterPost[]> {
  const { rows } = await pool.query(
    `select p.id, p.permalink, p.channel, s.vertical, p.text_raw, p.has_text, p.posted_at, p.status
       from tg_source_posts p join tg_sources s on s.channel = p.channel
      where ${where}`,
    params,
  );
  return rows.map((r) => ({
    id: Number(r.id), permalink: r.permalink, channel: r.channel, vertical: r.vertical,
    text: r.text_raw, hasText: r.has_text, postedAt: new Date(r.posted_at),
  }));
}

export async function runPostFilter(opts: { pool: pg.Pool; dryRun: boolean; log: Logger; cfg?: FiltersConfig }): Promise<PostFilterResult> {
  const { pool, dryRun, log } = opts;
  const cfg = opts.cfg ?? readFiltersConfig();
  log.info(`start${dryRun ? ' (dry-run)' : ''}`);

  const targets = await loadPosts(pool, `p.status = 'new'`);
  const result: PostFilterResult = { checked: targets.length, rejected: 0, byReason: {}, decisions: new Map() };
  if (targets.length === 0) { log.info('end: checked=0 rejected=0'); return result; }

  const earliest = new Date(Math.min(...targets.map((t) => t.postedAt.getTime())) - cfg.duplicate.window_days * 86_400_000);
  const context = await loadPosts(pool, `p.posted_at >= $1 and p.status <> 'new'`, [earliest]);
  const decisions = runFilters([...targets, ...context], new Set(targets.map((t) => t.id)), cfg);

  for (const [id, d] of decisions) {
    result.decisions.set(id, d.pass ? { pass: true } : { pass: false, reason: d.reason });
    if (d.pass) continue;
    result.rejected++;
    const kind = d.reason.startsWith('duplicate:') ? 'duplicate' : d.reason.startsWith('ad:keyword:') ? 'ad:keyword' : d.reason;
    result.byReason[kind] = (result.byReason[kind] ?? 0) + 1;
    if (!dryRun) {
      await pool.query(`update tg_source_posts set status = 'rejected', reject_reason = $2 where id = $1 and status = 'new'`, [id, d.reason]);
    }
  }
  log.info(`end: checked=${result.checked} rejected=${result.rejected} passed=${result.checked - result.rejected} by_reason=${JSON.stringify(result.byReason)}`);
  return result;
}
