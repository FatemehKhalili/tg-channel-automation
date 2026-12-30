// metrics-collector (section 12, delivery 4 step 1). Every hour it reads the views and reactions of our own posts
// from the channel's public web page. Each change is kept in tg_post_metrics (the growth curve), the newest reading
// on the post itself, and the two numbers of section 12 (views at 24 and at 72 hours) in their own columns: the
// first reading at or just before the mark; if a run was missed, the first one after it. It also stores each real
// channel's member count once a day. The public page has no forward counter, so forwards are not known.
import type pg from 'pg';
import { VERTICALS } from '../lib/config.js';
import type { Logger } from '../lib/log.js';
import { parseChannelPage } from '../lib/parse-page.js';
import { readCharter } from '../lib/scoring.js';
import { defaultSleep, fetchChannelPage, USER_AGENT, type FetchLike } from '../lib/telegram-web.js';

/** A mark's reading may be taken this long before it, so an hourly run lands within half an hour of it. */
export const EARLY_HOURS = 0.5;
/** Posts younger than this are read on every run, older ones once a day, until READ_DAYS. */
export const HOURLY_UNTIL_HOURS = 73;
export const READ_DAYS = 30;
const MARKS = [24, 72] as const;

/** The marks (24, 72) whose reading is due for a post of this age that does not have it yet. */
export function dueMarks(ageHours: number, have: { views_24h: number | null; views_72h: number | null }): (24 | 72)[] {
  return MARKS.filter((m) => have[`views_${m}h`] === null && ageHours >= m - EARLY_HOURS);
}

/** Whether a post should be read now, from its age and its last reading. */
export function dueReading(ageHours: number, hoursSinceLast: number | null): boolean {
  return hoursSinceLast === null || ageHours < HOURLY_UNTIL_HOURS || hoursSinceLast >= 23;
}

/** Views of one message on a parsed public page, or null if the page does not show it. */
export function viewsOnPage(html: string, messageId: number): number | null {
  return parseChannelPage(html).posts.find((p) => p.postId === messageId)?.views ?? null;
}

/** The public username of a chat: '@name' gives 'name'; a numeric id is looked up with the bot (null if private). */
export async function publicUsername(chat: string, getChat?: (id: string) => Promise<{ username?: string }>): Promise<string | null> {
  if (chat.startsWith('@')) return chat.slice(1);
  if (!getChat) return null;
  try { return (await getChat(chat)).username ?? null; } catch { return null; }
}

/** Today's date in Tehran, YYYY-MM-DD. */
export const tehranDate = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(d);

export async function runMetricsCollector(opts: {
  pool: pg.Pool; log: Logger; dryRun: boolean; token?: string;
  fetchImpl?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: Date;
}) {
  const { pool, log, dryRun } = opts;
  const now = opts.now ?? new Date();
  const sleep = opts.sleep ?? defaultSleep;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const getChat = opts.token
    ? async (id: string) => {
      const r = await fetchImpl(`https://api.telegram.org/bot${opts.token}/getChat?chat_id=${encodeURIComponent(id)}`);
      const j = (await r.json()) as { ok: boolean; result?: { username?: string } };
      if (!j.ok) throw new Error('getChat failed');
      return j.result ?? {};
    }
    : undefined;
  log.info(`start${dryRun ? ' (dry-run)' : ''}`);

  // 1. member count of each real channel, once a day
  let members = 0;
  for (const slug of VERTICALS) {
    const chat = readCharter(slug).telegram_chat;
    if (!chat.startsWith('@') || chat.includes('نام_کانال')) continue;
    try {
      const res = await fetchImpl(`https://t.me/s/${encodeURIComponent(chat.slice(1))}`, { headers: { 'User-Agent': USER_AGENT } });
      const count = parseChannelPage(await res.text()).subscribers;
      if (count === null) { log.warn(`${slug}: no member count on ${chat}'s page`); continue; }
      if (dryRun) log.info(`would store ${slug} members=${count}`);
      else await pool.query(
        `insert into tg_channel_stats (channel_slug, measured_on, member_count) values ($1, $2, $3)
         on conflict (channel_slug, measured_on) do update set member_count = excluded.member_count, measured_at = now()`,
        [slug, tehranDate(now), count]);
      members++;
    } catch (err) { log.warn(`${slug}: member count failed: ${String(err)}`); }
  }

  // 2. views and reactions of the posts that are due, page by page (one page shows about twenty posts)
  const { rows } = await pool.query(
    `select id, draft_id, chat, tg_message_id, published_at, views_24h, views_72h, views_now, reactions_now, metrics_at from tg_posts
      where chat is not null and published_at > $1::timestamptz - make_interval(days => $2)
      order by tg_message_id desc`, [now.toISOString(), READ_DAYS]);
  const hours = (since: Date | string) => (now.getTime() - new Date(since).getTime()) / 3_600_000;
  const byChat = new Map<string, typeof rows>();
  for (const p of rows) {
    if (!dueReading(hours(p.published_at), p.metrics_at ? hours(p.metrics_at) : null) && !dueMarks(hours(p.published_at), p).length) continue;
    byChat.set(p.chat, [...(byChat.get(p.chat) ?? []), p]);
  }
  let stored = 0; let skipped = 0;
  for (const [chat, due] of byChat) {
    const user = await publicUsername(chat, getChat);
    if (!user) { skipped += due.length; log.warn(`${chat} has no public page; views of ${due.length} posts cannot be read`); continue; }
    let left = due;
    while (left.length) {
      const newest = Number(left[0].tg_message_id);
      let seen;
      try { seen = parseChannelPage(await fetchChannelPage(user, newest + 1, { fetchImpl, sleep })).posts; }
      catch (err) { skipped += left.length; log.warn(`@${user}: ${String(err)}`); break; }
      // everything from the oldest message shown up to the newest asked for is settled by this page
      const oldest = Math.min(newest, ...seen.map((x) => x.postId));
      for (const p of left.filter((x) => Number(x.tg_message_id) >= oldest)) {
        const got = seen.find((x) => x.postId === Number(p.tg_message_id));
        if (!got) { skipped++; log.warn(`post #${p.id}: message ${p.tg_message_id} not on @${user}'s page`); continue; }
        const marks = dueMarks(hours(p.published_at), p);
        stored++;
        if (dryRun) { log.info(`would store post #${p.id} views=${got.views} reactions=${got.reactions}${marks.length ? ` as ${marks.join(' and ')}h` : ''}`); continue; }
        if (p.views_now !== got.views || p.reactions_now !== got.reactions) await pool.query(
          `insert into tg_post_metrics (post_id, measured_at, views, reactions) values ($1,$2,$3,$4) on conflict do nothing`,
          [p.id, now.toISOString(), got.views, got.reactions]);
        await pool.query(`update tg_posts set views_now=$2, reactions_now=$3, metrics_at=$4 where id=$1`, [p.id, got.views, got.reactions, now.toISOString()]);
        for (const m of marks) {
          await pool.query(`update tg_posts set views_${m}h=$2, views_${m}h_at=$3 where id=$1 and views_${m}h is null`, [p.id, got.views, now.toISOString()]);
          // the 24-hour reading is the "actual" that each prediction for this draft is measured against
          if (m === 24) await pool.query(`update tg_predictions set post_id = $1, actual = $2 where draft_id = $3`, [p.id, got.views, p.draft_id]);
        }
      }
      left = left.filter((x) => Number(x.tg_message_id) < oldest);
      await sleep(3_000);
    }
  }
  log.info(`end: members=${members} posts_read=${stored} skipped=${skipped}`);
  return { members, stored, skipped };
}
