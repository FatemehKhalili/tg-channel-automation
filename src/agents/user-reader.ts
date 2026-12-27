// user-reader: reads only the channels in config/user_channels.json with a Telegram user account
// (client exception to section 3, 2026-12-27) and upserts into tg_source_posts like channel-reader.
// Read only: it resolves the public username and fetches message history. It never joins, posts,
// reacts or marks anything as read. One request per channel, with a long random pause between channels.
// Off until an account is configured: without TG_API_ID, TG_API_HASH and a session file it does nothing.
import { readFileSync } from 'node:fs';
import type pg from 'pg';
import type { Api } from 'telegram';
import { readSources } from '../lib/config.js';
import { upsertPosts, syncSources, type SourcePostRow } from './channel-reader.js';
import { makeClient, notConfiguredReason, readUserChannels, sessionPath, type UserChannelsConfig } from '../lib/telegram-user.js';
import { defaultSleep } from '../lib/telegram-web.js';
import type { Logger } from '../lib/log.js';

export interface UserReaderResult { skipped?: string; channelsRead: number; failed: { channel: string; reason: string }[]; inserted: number; updated: number; rows: SourcePostRow[] }

type Msg = Pick<Api.Message, 'id' | 'message' | 'date' | 'views' | 'postAuthor'> & { reactions?: { results?: { count: number }[] } | null; media?: unknown };

/** Same row shape the web reader stores; the permalink uses the sources.csv spelling. */
export function messageToRow(channel: string, vertical: string, m: Msg, fetchedAt: Date): SourcePostRow {
  const text = m.message?.trim() ? m.message : null;
  return {
    permalink: `https://t.me/${channel}/${m.id}`,
    channel, vertical, post_id: m.id,
    text_raw: text, has_text: text != null,
    posted_at: new Date(m.date * 1000).toISOString(),
    views: m.views ?? 0,
    reactions: (m.reactions?.results ?? []).reduce((a, r) => a + r.count, 0),
    author_signature: m.postAuthor ?? null,
    fetched_at: fetchedAt.toISOString(),
    status: 'new',
  };
}

export async function runUserReader(opts: { pool?: pg.Pool; dryRun: boolean; log: Logger; cfg?: UserChannelsConfig; sleep?: (ms: number) => Promise<void> }): Promise<UserReaderResult> {
  const { log, dryRun, pool } = opts;
  const result: UserReaderResult = { channelsRead: 0, failed: [], inserted: 0, updated: 0, rows: [] };
  const why = notConfiguredReason();
  if (why) { log.info(`skipped: ${why}`); result.skipped = why; return result; }
  if (!dryRun && !pool) throw new Error('a database pool is required unless --dry-run');
  const cfg = opts.cfg ?? readUserChannels();
  const sleep = opts.sleep ?? defaultSleep;
  const wanted = new Set(cfg.channels.map((c) => c.toLowerCase()));
  let sources = readSources().filter((s) => wanted.has(s.channel.toLowerCase()));
  if (!dryRun) {
    await syncSources(pool!, sources);
    const active = new Set((await pool!.query<{ channel: string }>('select channel from tg_sources where active')).rows.map((r) => r.channel));
    sources = sources.filter((s) => active.has(s.channel));
  }
  log.info(`start: ${sources.length} channels${dryRun ? ' (dry-run)' : ''}`);
  const client = makeClient(readFileSync(sessionPath(), 'utf8').trim());
  await client.connect();
  try {
    for (const [i, src] of sources.entries()) {
      if (i > 0) { const [a, b] = cfg.pause_seconds; await sleep((a + Math.random() * (b - a)) * 1000); }
      try {
        const last = dryRun ? null : (await pool!.query<{ m: number | null }>('select max(post_id) m from tg_source_posts where channel = $1', [src.channel])).rows[0]?.m ?? null;
        const msgs = (await client.getMessages(src.channel, { limit: last ? cfg.max_posts_per_run : cfg.first_run_posts, ...(last ? { minId: Number(last) } : {}) })) as unknown as Msg[];
        const fetchedAt = new Date();
        const rows = msgs.filter((m) => m && typeof m.id === 'number' && 'date' in m).map((m) => messageToRow(src.channel, src.vertical, m, fetchedAt));
        if (dryRun) result.rows.push(...rows);
        else { const r = await upsertPosts(pool!, rows); result.inserted += r.inserted; result.updated += r.updated; }
        result.channelsRead++;
        log.info(`${src.channel}: ${rows.length} posts${last ? '' : ' (first run backfill)'}`);
      } catch (err) {
        const e = err as { errorMessage?: string; seconds?: number; message?: string };
        const reason = e.errorMessage ? `${e.errorMessage}${e.seconds ? `:${e.seconds}s` : ''}` : e.message ?? String(err);
        result.failed.push({ channel: src.channel, reason });
        log.error(`${src.channel}: skipped (${reason})`);
        // Telegram asked us to slow down: stop this run instead of retrying.
        if (e.errorMessage?.startsWith('FLOOD')) break;
      }
    }
  } finally {
    await client.disconnect();
  }
  log.info(`end: channels_read=${result.channelsRead} failed=${result.failed.length} inserted=${result.inserted} updated=${result.updated}`
    + (result.failed.length ? ` failed=[${result.failed.map((f) => `${f.channel}:${f.reason}`).join(', ')}]` : ''));
  return result;
}
