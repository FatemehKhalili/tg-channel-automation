// Publishing to three channels on a throwaway Postgres with a fake Telegram. Skipped without TEST_DATABASE_URL.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runPublisher } from '../../src/agents/publisher.js';
import type { Logger } from '../../src/lib/log.js';

const url = process.env.TEST_DATABASE_URL;
const log: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const SLUGS = ['nahaei', 'konkoor', 'tizhooshan'];

describe.skipIf(!url)('publishing to the real channels', () => {
  let pool: pg.Pool;
  let sent: { chat: string; text: string }[] = [];
  let broken = '';
  const old = { ...process.env };
  const send = async (chat: string, text: string) => {
    if (chat === broken) throw new Error('bot is not a member of the channel chat');
    sent.push({ chat, text }); return { message_id: sent.length, date: Math.floor(Date.now() / 1000) };
  };
  const run = (o: object = {}) => runPublisher({ pool, token: '1:x', log, dryRun: false, send, ...o });
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
    await pool.query(`insert into tg_sources (channel, vertical) values ('k_chan','konkoor')`);
    // charters with an address for every channel and one slot that is due at the test's time
    const root = mkdtempSync(join(tmpdir(), 'tg-'));
    for (const d of ['channels', 'config']) cpSync(d, join(root, d), { recursive: true });
    for (const s of SLUGS) {
      const f = join(root, 'channels', `${s}.json`);
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, 'utf8')), telegram_chat: `@own_${s}`, signature: `@own_${s}`, publish_slots: ['12:00'] }));
    }
    process.env.PROJECT_ROOT = root; process.env.PUBLISH_TO_REAL_CHANNELS = 'yes';
  });
  beforeEach(async () => {
    sent = []; broken = '';
    await pool.query('truncate tg_source_posts, tg_facts, tg_drafts, tg_predictions, tg_posts restart identity cascade');
    const { rows: [p] } = await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, status) values ('k_chan','https://t.me/k_chan/1',1,'x',now(),'used') returning id`);
    const { rows: [f] } = await pool.query(`insert into tg_facts (source_post_id, facts) values ($1,'[]') returning id`, [p.id]);
    for (const s of SLUGS) await pool.query(
      `insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status, decided_at)
       values ($1,$2,'official_news','{}',$3,0.9,'w','approved', now() - interval '2 hours')`, [f.id, s, `<b>${s}</b>`]);
  });
  afterAll(async () => { process.env = old; await pool?.end(); });
  const at = new Date('2026-12-30T08:40:00Z'); // 12:10 Tehran
  const statuses = async () => (await pool.query('select channel_slug, status from tg_drafts order by id')).rows.map((r) => r.status);

  it('sends each topic to its own channel, tagged with it, once', async () => {
    expect(await run({ at })).toEqual({ published: 3, failed: 0 });
    for (const s of SLUGS) expect(sent).toContainEqual({ chat: `@own_${s}`, text: `<b>${s}</b>\n\n@own_${s}` });
    expect((await pool.query('select chat from tg_posts order by chat')).rows.map((r) => r.chat)).toEqual([...SLUGS].sort().map((s) => `@own_${s}`));
    await run({ at }); expect(sent).toHaveLength(3);
  });
  it('uses a slot once, even if a later run starts at a later second of its minute', async () => {
    const [d] = (await pool.query(`select fact_id from tg_drafts where channel_slug='tizhooshan'`)).rows;
    await pool.query(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status, decided_at) values ($1,'tizhooshan','guide','{}','<b>second</b>',0.9,'w','approved', now() - interval '1 hour')`, [d.fact_id]);
    // the real case: sent at 14:00:12 Tehran, next run at 14:30:17 (here the slot is 12:00)
    const sendAt = (iso: string) => async (chat: string, text: string) => { sent.push({ chat, text }); return { message_id: sent.length, date: Date.parse(iso) / 1000 }; };
    await run({ at: new Date('2026-12-30T08:30:11Z'), send: sendAt('2026-12-30T08:30:12Z') });
    expect(sent.filter((x) => x.chat === '@own_tizhooshan')).toHaveLength(1);
    await run({ at: new Date('2026-12-30T09:00:17Z'), send: sendAt('2026-12-30T09:00:19Z') });
    expect(sent.filter((x) => x.chat === '@own_tizhooshan')).toHaveLength(1);
  });
  it('one broken channel does not stop the others, and its draft stays in the queue', async () => {
    broken = '@own_nahaei';
    expect(await run({ at })).toEqual({ published: 2, failed: 1 });
    expect(await statuses()).toEqual(['approved', 'published', 'published']);
    broken = ''; await run({ at }); expect(sent.filter((x) => x.chat === '@own_nahaei')).toHaveLength(1);
  });
  it('what went to the test channel is not sent again after the switch', async () => {
    await run({ at, overrideChat: '@test' });
    expect(sent.every((x) => x.chat === '@test')).toBe(true);
    await run({ at }); expect(sent).toHaveLength(3);
  });
  it('records a real post whose message id was already used in the test channel', async () => {
    await pool.query(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status)
      select fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, 'published' from tg_drafts order by id`);
    await pool.query(`insert into tg_posts (draft_id, channel_slug, tg_message_id, published_at, chat)
      select id, channel_slug, id - 3, now() - interval '2 days', '@test' from tg_drafts where status='published'`);
    expect(await run({ at })).toEqual({ published: 3, failed: 0 });
    expect((await pool.query(`select count(*)::int as n from tg_posts where chat like '@own%'`)).rows[0].n).toBe(3);
    await run({ at }); expect(sent).toHaveLength(3);
  });
  it('one post per slot over all its runs, also when Telegram\'s clock is a little behind', async () => {
    await pool.query(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status, decided_at)
      select fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, 'approved', decided_at from tg_drafts, generate_series(1,5)`);
    let clock = new Date();
    const slotSend = async (chat: string, text: string) => { sent.push({ chat, text }); return { message_id: sent.length, date: Math.floor(clock.getTime() / 1000) - 20 }; };
    // 12:00 to 13:30 Tehran, every 15 minutes, starting at different seconds as cron runs do
    for (const [i, sec] of [12, 5, 19, 40, 59, 30, 2].entries()) {
      clock = new Date(Date.UTC(2026, 11, 30, 8, 30 + i * 15, sec));
      await run({ at: clock, send: slotSend });
      expect(sent).toHaveLength(3);
    }
    clock = new Date('2026-12-31T08:30:01Z'); await run({ at: clock, send: slotSend }); // the next day's slot
    expect(sent).toHaveLength(6);
  });
  it('does not empty the queue into the real channels, and stays closed without the switch', async () => {
    await expect(run({ now: true })).rejects.toThrow(/test channel/);
    process.env.PUBLISH_TO_REAL_CHANNELS = ''; await run({ at }); process.env.PUBLISH_TO_REAL_CHANNELS = 'yes';
    expect(sent).toHaveLength(0);
  });
});
