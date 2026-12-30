// post-filter: rejects ads, off-topic posts and duplicates among posts with status "new" (section 8).
// Rejected rows get status "rejected" and a reject_reason; nothing is deleted. Passing rows stay "new" for the scorer.
import type pg from 'pg';
import { readFiltersConfig, runFilters, type FilterPost, type FiltersConfig } from '../lib/filters.js';
import { isNewsByRules, materialReason, readPostTypesConfig, unwantedTypeReason } from '../lib/classify.js';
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
    text: r.text_raw, hasText: r.has_text, postedAt: new Date(r.posted_at), status: r.status,
  }));
}

/**
 * recheck: after the vocabulary changed, also re-run posts already rejected as off_topic and posts waiting in
 * new/scored/selected. A rejected post that now passes goes back to "new"; a waiting post that now fails is rejected.
 */
export async function runPostFilter(opts: { pool: pg.Pool; dryRun: boolean; log: Logger; cfg?: FiltersConfig; recheck?: boolean }): Promise<PostFilterResult> {
  const { pool, dryRun, log } = opts;
  const cfg = opts.cfg ?? readFiltersConfig();
  log.info(`start${dryRun ? ' (dry-run)' : ''}${opts.recheck ? ' (recheck)' : ''}`);

  const targets = await loadPosts(pool, opts.recheck
    ? `p.status in ('new','scored','selected') or (p.status = 'rejected' and p.reject_reason like 'off_topic:%')`
    : `p.status = 'new'`);
  const before = new Map(targets.map((t) => [t.id, t.status]));
  const result: PostFilterResult = { checked: targets.length, rejected: 0, byReason: {}, decisions: new Map() };
  if (targets.length === 0) { log.info('end: checked=0 rejected=0'); return result; }

  const earliest = new Date(Math.min(...targets.map((t) => t.postedAt.getTime())) - cfg.duplicate.window_days * 86_400_000);
  const targetIds = new Set(targets.map((t) => t.id));
  const context = (await loadPosts(pool, `p.posted_at >= $1 and p.status <> 'new'`, [earliest])).filter((c) => !targetIds.has(c.id));
  const typesCfg = readPostTypesConfig();
  const decisions = runFilters([...targets, ...context], targetIds, cfg, (p) => materialReason(p.text, p.channel, typesCfg, cfg) ?? unwantedTypeReason(p.text, p.channel, typesCfg, cfg.ad), (p) => isNewsByRules(p.text, p.channel, typesCfg, cfg.ad));
  let restored = 0;

  for (const [id, d] of decisions) {
    result.decisions.set(id, d.pass ? { pass: true } : { pass: false, reason: d.reason });
    if (d.pass) {
      if (before.get(id) === 'rejected') {
        restored++;
        if (!dryRun) await pool.query(`update tg_source_posts set status='new', reject_reason=null where id=$1 and status='rejected'`, [id]);
      }
      continue;
    }
    if (before.get(id) === 'rejected') {
      if (!dryRun) await pool.query(`update tg_source_posts set reject_reason=$2 where id=$1`, [id, d.reason]);
      continue;
    }
    result.rejected++;
    const kind = d.reason.startsWith('duplicate:') ? 'duplicate' : d.reason.split(':').slice(0, d.reason.startsWith('off_topic:') || d.reason.startsWith('ad:keyword') ? 2 : 3).join(':');
    result.byReason[kind] = (result.byReason[kind] ?? 0) + 1;
    if (!dryRun) {
      await pool.query(`update tg_source_posts set status = 'rejected', reject_reason = $2 where id = $1 and status in ('new','scored','selected')`, [id, d.reason]);
    }
  }
  log.info(`end: checked=${result.checked} rejected=${result.rejected} restored=${restored} passed=${result.checked - result.rejected} by_reason=${JSON.stringify(result.byReason)}`);
  return result;
}
