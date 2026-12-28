// metrics-collector (section 12, delivery 4 step 1). Twice a day it reads the real views of our own posts from
// the channel's public web page and stores two numbers: views at 24 hours and at 72 hours. Each has a six-hour
// window that opens three hours before the mark; if a run was missed, the first reading after the window
// opens is kept, with the time it was actually read. It also stores each real channel's member count once a day.
import type pg from 'pg';
import { VERTICALS } from '../lib/config.js';
import type { Logger } from '../lib/log.js';
import { parseChannelPage } from '../lib/parse-page.js';
import { readCharter } from '../lib/scoring.js';
import { defaultSleep, fetchChannelPage, USER_AGENT, type FetchLike } from '../lib/telegram-web.js';

export const WINDOW_HOURS = 6;
const MARKS = [24, 72] as const;

/** The marks (24, 72) whose reading is due for a post of this age that does not have it yet. */
export function dueMarks(ageHours: number, have: { views_24h: number | null; views_72h: number | null }): (24 | 72)[] {
  return MARKS.filter((m) => have[`views_${m}h`] === null && ageHours >= m - WINDOW_HOURS / 2);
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

  // 2. views at 24 and 72 hours
  const { rows } = await pool.query(
    `select id, channel_slug, chat, tg_message_id, published_at, views_24h, views_72h from tg_posts
      where chat is not null and (views_24h is null or views_72h is null) and published_at > $1::timestamptz - interval '30 days'
      order by published_at`, [now.toISOString()]);
  const names = new Map<string, string | null>();
  let stored = 0; let skipped = 0;
  for (const p of rows) {
    const age = (now.getTime() - new Date(p.published_at).getTime()) / 3_600_000;
    const marks = dueMarks(age, p);
    if (!marks.length) continue;
    if (!names.has(p.chat)) names.set(p.chat, await publicUsername(p.chat, getChat));
    const user = names.get(p.chat);
    if (!user) { skipped++; log.warn(`post #${p.id}: ${p.chat} has no public page; views cannot be read`); continue; }
    try {
      const html = await fetchChannelPage(user, Number(p.tg_message_id) + 1, { fetchImpl, sleep });
      const views = viewsOnPage(html, Number(p.tg_message_id));
      if (views === null) { skipped++; log.warn(`post #${p.id}: message ${p.tg_message_id} not on @${user}'s page`); continue; }
      for (const m of marks) {
        if (dryRun) { log.info(`would store post #${p.id} views_${m}h=${views} (age ${age.toFixed(1)}h)`); continue; }
        await pool.query(`update tg_posts set views_${m}h=$2, views_${m}h_at=$3 where id=$1 and views_${m}h is null`, [p.id, views, now.toISOString()]);
        // the 24-hour reading is the "actual" that each prediction for this draft is measured against
        if (m === 24) await pool.query(
          `update tg_predictions set post_id = $1, actual = $2 where draft_id = (select draft_id from tg_posts where id = $1)`, [p.id, views]);
      }
      stored++;
    } catch (err) { skipped++; log.warn(`post #${p.id}: ${String(err)}`); }
    await sleep(3_000);
  }
  log.info(`end: members=${members} posts_read=${stored} skipped=${skipped}`);
  return { members, stored, skipped };
}
