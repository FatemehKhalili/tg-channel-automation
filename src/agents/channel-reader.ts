// channel-reader: reads the public preview page of every active source channel
// and upserts posts into tg_source_posts (section 7).
import type pg from 'pg';
import { readSources, type SourceRow } from '../lib/config.js';
import { parseChannelPage, type ParsedPost } from '../lib/parse-page.js';
import { fetchChannelPage, PreviewUnavailableError, defaultSleep, type FetchPageOptions } from '../lib/telegram-web.js';
import type { Logger } from '../lib/log.js';
import { notConfiguredReason, readUserChannels } from '../lib/telegram-user.js';

export interface ReaderOptions extends FetchPageOptions {
  dryRun: boolean;
  /** read only this channel (name as in sources.csv) */
  onlyChannel?: string;
  /** posts to collect on the first run of a channel (median of last 30, section 9) */
  backfillPosts?: number;
  /** read back until posts older than this many days are reached (manual catch-up, e.g. --since-days=3) */
  sinceDays?: number;
  /** pause between requests, ms; default random 2000–3000 */
  pauseMs?: () => number;
  sources?: SourceRow[];
  pool?: pg.Pool;
  log: Logger;
  now?: () => Date;
}

export interface SourcePostRow {
  permalink: string;
  channel: string;
  vertical: string;
  post_id: number;
  text_raw: string | null;
  has_text: boolean;
  posted_at: string;
  views: number;
  reactions: number;
  author_signature: string | null;
  fetched_at: string;
  status: 'new';
}

export interface ReaderResult {
  channelsRead: number;
  channelsFailed: { channel: string; reason: string }[];
  postsSeen: number;
  inserted: number;
  updated: number;
  rows: SourcePostRow[];
}

export function toRow(src: SourceRow, p: ParsedPost, fetchedAt: Date): SourcePostRow {
  return {
    // The page may spell the channel differently (City_Konkur vs city_konkur).
    // Telegram usernames are case-insensitive, so the sources.csv spelling is
    // used for a stable unique key.
    permalink: `https://t.me/${src.channel}/${p.postId}`,
    channel: src.channel,
    vertical: src.vertical,
    post_id: p.postId,
    text_raw: p.textRaw,
    has_text: p.hasText,
    posted_at: p.postedAt,
    views: p.views,
    reactions: p.reactions,
    author_signature: p.authorSignature,
    fetched_at: fetchedAt.toISOString(),
    status: 'new',
  };
}

export async function runChannelReader(opts: ReaderOptions): Promise<ReaderResult> {
  const { log, dryRun } = opts;
  const now = opts.now ?? (() => new Date());
  const sleep = opts.sleep ?? defaultSleep;
  const pause = opts.pauseMs ?? (() => 2000 + Math.floor(Math.random() * 1000));
  const backfill = opts.backfillPosts ?? 30;
  const pool = opts.pool;
  if (!dryRun && !pool) throw new Error('a database pool is required unless --dry-run');

  let sources = opts.sources ?? readSources();
  if (!dryRun) {
    await syncSources(pool!, sources);
    const active = new Set((await pool!.query<{ channel: string }>('select channel from tg_sources where active')).rows.map((r) => r.channel));
    sources = sources.filter((s) => active.has(s.channel));
  }
  // channels read by user-reader once an account is configured are not requested here
  if (!opts.sources && notConfiguredReason() === null) {
    const viaUser = new Set(readUserChannels().channels.map((c) => c.toLowerCase()));
    sources = sources.filter((s) => !viaUser.has(s.channel.toLowerCase()));
  }
  if (opts.onlyChannel) sources = sources.filter((s) => s.channel.toLowerCase() === opts.onlyChannel!.toLowerCase());

  const result: ReaderResult = { channelsRead: 0, channelsFailed: [], postsSeen: 0, inserted: 0, updated: 0, rows: [] };
  log.info(`start: ${sources.length} channels${dryRun ? ' (dry-run)' : ''}`);

  let first = true;
  for (const src of sources) {
    try {
      const firstRun = dryRun ? false : (await pool!.query('select 1 from tg_source_posts where channel = $1 limit 1', [src.channel])).rowCount === 0;
      const want = firstRun ? backfill : 1;
      const collected = new Map<number, ParsedPost>();
      let subscribers: number | null = null;
      let before: number | undefined;
      const cutoff = opts.sinceDays ? now().getTime() - opts.sinceDays * 86_400_000 : null;
      // One request per channel on a normal run; more only for the first backfill or --since-days.
      for (let page = 0; page < (cutoff ? 40 : 5); page++) {
        if (!first) await sleep(pause());
        first = false;
        const html = await fetchChannelPage(src.channel, before, opts);
        const parsed = parseChannelPage(html);
        if (page === 0) subscribers = parsed.subscribers;
        if (parsed.posts.length === 0) break;
        for (const p of parsed.posts) collected.set(p.postId, p);
        if (cutoff) {
          const oldest = Math.min(...parsed.posts.map((p) => Date.parse(p.postedAt)));
          if (oldest < cutoff) break;
        } else if (collected.size >= want) break;
        const minId = Math.min(...parsed.posts.map((p) => p.postId));
        if (before !== undefined && minId >= before) break;
        before = minId;
      }
      const fetchedAt = now();
      const rows = [...collected.values()].map((p) => toRow(src, p, fetchedAt));
      result.postsSeen += rows.length;
      if (dryRun) {
        result.rows.push(...rows);
      } else {
        const { inserted, updated } = await upsertPosts(pool!, rows);
        result.inserted += inserted;
        result.updated += updated;
        if (subscribers != null) {
          await pool!.query('update tg_sources set subscribers = $2, updated_at = now() where channel = $1', [src.channel, subscribers]);
        }
      }
      result.channelsRead++;
      log.info(`${src.channel}: ${rows.length} posts${firstRun ? ' (first run backfill)' : ''}`);
    } catch (err) {
      const reason = err instanceof PreviewUnavailableError ? 'preview_unavailable' : err instanceof Error ? err.message : String(err);
      result.channelsFailed.push({ channel: src.channel, reason });
      log.error(`${src.channel}: skipped after failure`, err);
    }
  }

  log.info(`end: channels_read=${result.channelsRead} channels_failed=${result.channelsFailed.length} posts_seen=${result.postsSeen} inserted=${result.inserted} updated=${result.updated}`
    + (result.channelsFailed.length ? ` failed=[${result.channelsFailed.map((f) => `${f.channel}:${f.reason}`).join(', ')}]` : ''));
  return result;
}

/** Adds channels from sources.csv to tg_sources. Never touches `active`: that is set in the table. */
export async function syncSources(pool: pg.Pool, sources: SourceRow[]): Promise<void> {
  for (const s of sources) {
    await pool.query(
      `insert into tg_sources (channel, vertical) values ($1, $2)
       on conflict (channel) do update set vertical = excluded.vertical, updated_at = now()
       where tg_sources.vertical is distinct from excluded.vertical`,
      [s.channel, s.vertical],
    );
  }
}

/** Re-reading a post updates views, reactions and fetched_at only; posted_at and text_raw stay. */
export async function upsertPosts(pool: pg.Pool, rows: SourcePostRow[]): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (const r of rows) {
    const res = await pool.query<{ inserted: boolean }>(
      `insert into tg_source_posts
         (permalink, channel, post_id, text_raw, has_text, posted_at, views, reactions, author_signature, fetched_at, status)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'new')
       on conflict (permalink) do update set
         views = excluded.views,
         reactions = excluded.reactions,
         fetched_at = excluded.fetched_at
       returning (xmax = 0) as inserted`,
      [r.permalink, r.channel, r.post_id, r.text_raw, r.has_text, r.posted_at, r.views, r.reactions, r.author_signature, r.fetched_at],
    );
    if (res.rows[0]?.inserted) inserted++; else updated++;
  }
  return { inserted, updated };
}
