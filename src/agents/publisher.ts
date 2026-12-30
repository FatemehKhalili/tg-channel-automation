// publisher (section 12). Publishes approved drafts in each charter's publish slots and records message id,
// exact time and draft id. Each draft goes to its own charter's telegram_chat; while TELEGRAM_PUBLISH_CHAT_ID
// is set, every channel publishes to that test channel instead. `npm run publish:target` switches between them.
import { Bot } from 'grammy';
import type pg from 'pg';
import { VERTICALS } from '../lib/config.js';
import type { Logger } from '../lib/log.js';
import { readAutoReviewConfig } from './auto-reviewer.js';
import { readCharter, type Charter } from '../lib/scoring.js';
import { escapeHtml } from '../lib/render.js';

const NEWS = new Set(['official_news', 'deadline']);
const SLOT_GRACE_MIN = 90;
/** published_at is Telegram's clock, the slot is the server's: a post stamped slightly early still fills its slot. */
const CLOCK_SKEW_MIN = 5;

/** Minutes since midnight in Asia/Tehran. */
export function tehranMinutes(d: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tehran', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')!.value);
  const m = Number(parts.find((p) => p.type === 'minute')!.value);
  return h * 60 + m;
}

/** The slot (as a Date) that is due now, or null. A slot is due for SLOT_GRACE_MIN minutes after its time. */
export function dueSlot(charter: Charter, now: Date): Date | null {
  const nowMin = tehranMinutes(now);
  for (const s of [...charter.publish_slots].sort().reverse()) {
    const [h, m] = s.split(':').map(Number) as [number, number];
    const slotMin = h * 60 + m;
    // to the start of the minute: with the seconds of this run kept, a post sent a few seconds after the slot
    // looked older than the slot to a later run, and the slot was used twice (2026-12-30, 14:00 and 14:30)
    if (nowMin >= slotMin && nowMin - slotMin <= SLOT_GRACE_MIN) return new Date(Math.floor(now.getTime() / 60_000) * 60_000 - (nowMin - slotMin) * 60_000);
  }
  return null;
}

type SendFn = (chat: string, text: string, other: { parse_mode: 'HTML'; link_preview_options: { is_disabled: boolean } }) => Promise<{ message_id: number; date: number }>;

export async function runPublisher(opts: {
  pool: pg.Pool; token: string; log: Logger; dryRun: boolean;
  /** Ignore the slots and publish every approved draft now (for the test run). */
  now?: boolean; overrideChat?: string; at?: Date;
  /** Replaces the Telegram call in tests. */
  send?: SendFn;
}) {
  const { pool, log, dryRun } = opts;
  const at = opts.at ?? new Date();
  // --now empties the whole queue at once: fine for a test, never for the real channels' readers
  if (opts.now && !opts.overrideChat && !dryRun) throw new Error('--now works only with the test channel (TELEGRAM_PUBLISH_CHAT_ID)');
  const bot = new Bot(opts.token);
  const send: SendFn = opts.send ?? ((chat, text, other) => bot.api.sendMessage(chat, text, other));
  const { hold_minutes } = readAutoReviewConfig();
  let published = 0; let failed = 0;
  log.info(`start${dryRun ? ' (dry-run)' : ''}${opts.now ? ' (all approved, now)' : ''}`);
  for (const slug of VERTICALS) {
    const charter = readCharter(slug);
    const chat = opts.overrideChat || charter.telegram_chat;
    if (!opts.overrideChat && chat.includes('نام_کانال')) { log.warn(`${slug}: telegram_chat is still a placeholder; skipped`); continue; }
    // Real channels only once Fatima says so: until then every run needs the test-channel override.
    if (!opts.overrideChat && process.env.PUBLISH_TO_REAL_CHANNELS !== 'yes') { log.warn(`${slug}: publishing to ${chat} is not switched on (PUBLISH_TO_REAL_CHANNELS); skipped`); continue; }
    let limit = 1000;
    if (!opts.now) {
      const slot = dueSlot(charter, at);
      if (!slot) continue;
      const { rows } = await pool.query(`select 1 from tg_posts where channel_slug=$1 and published_at >= $2 limit 1`, [slug, new Date(slot.getTime() - CLOCK_SKEW_MIN * 60_000)]);
      if (rows.length) continue; // this slot is already used
      limit = 1;
    }
    const { rows: drafts } = await pool.query(
      `select id, post_type, coalesce(human_edit, rendered) as text from tg_drafts
        where channel_slug=$1 and status='approved'
          -- an automatic approval is published only after its card has been in the group long enough to reverse it
          and ($3 or review_mode is distinct from 'auto'
               or (review_message_id is not null and decided_at <= $4::timestamptz - make_interval(mins => $5)))
        order by decided_at limit $2`, [slug, limit, opts.now ?? false, at, hold_minutes]);
    for (const d of drafts) {
      if (dryRun) { log.info(`would publish draft #${d.id} to ${chat}`); continue; }
      // One transaction around the send: the draft is claimed first, so a draft reversed a moment ago is not
      // sent, and a database that is down stops the post instead of letting the next run send it again.
      const client = await pool.connect();
      try {
        await client.query('begin');
        const claimed = await client.query(`update tg_drafts set status='published' where id=$1 and status='approved'`, [d.id]);
        if (!claimed.rowCount) { await client.query('rollback'); continue; }
        const msg = await send(chat, withSignature(withoutSourceLine(d.text), charter.signature), {
          parse_mode: 'HTML', link_preview_options: { is_disabled: NEWS.has(d.post_type) },
        });
        // The post is out: whatever happens to its record, the draft must stay published, or it would be sent again.
        await client.query('savepoint sent');
        try {
          await client.query(
            `insert into tg_posts (draft_id, channel_slug, tg_message_id, published_at, chat) values ($1,$2,$3,to_timestamp($4),$5)`,
            [d.id, slug, msg.message_id, msg.date, String(chat)]);
        } catch (err) {
          await client.query('rollback to savepoint sent');
          log.error(`draft #${d.id} is in ${chat} as message ${msg.message_id}, but its record was not saved`, err);
        }
        await client.query('commit');
        published++;
        log.info(`draft #${d.id} published to ${chat} as message ${msg.message_id}`);
      } catch (err) {
        await client.query('rollback').catch(() => {});
        // one channel's trouble (bot removed, no permission) must not stop the other channels
        failed++;
        log.error(`${slug}: draft #${d.id} was not published to ${chat}`, err);
        break;
      } finally { client.release(); }
    }
  }
  log.info(`end: published=${published}${failed ? ` failed=${failed}` : ''}`);
  return { published, failed };
}

/** Published posts carry no source line (client, 2026-12-28); drafts written before that still have one. */
export function withoutSourceLine(text: string): string {
  return text.split('\n').filter((l) => !/^\s*منبع\s*:/.test(l)).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** An edited draft may have lost the channel's signature: it is added back at the foot. */
export function withSignature(text: string, signature: string): string {
  const sig = escapeHtml(signature);
  // drafts written before a channel got its handle end with the temporary name instead
  text = text.trimEnd().replace(/\n\n(نهایی‌یار|کنکوریار|تیزهوشیار|نخبگان جوان \| (نهایی|کنکور|تیزهوشان))$/, '');
  return text.trimEnd().endsWith(sig) ? text.trimEnd() : `${text.trimEnd()}\n\n${sig}`;
}

