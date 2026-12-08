// Runs against a throwaway Postgres: set TEST_DATABASE_URL (never the real database).
// Skipped when TEST_DATABASE_URL is not set.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runChannelReader } from '../../src/agents/channel-reader.js';
import type { Logger } from '../../src/lib/log.js';

const url = process.env.TEST_DATABASE_URL;
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const page1 = readFileSync(join(__dirname, '..', 'fixtures', 'city_konkur.html'), 'utf8');

function fakeFetch(body: string) {
  return async (u: string) => {
    const r = new Response(body, { status: 200 });
    Object.defineProperty(r, 'url', { value: u });
    return r;
  };
}

describe.skipIf(!url)('channel-reader on a real Postgres', () => {
  let pool: pg.Pool;
  const sources = [{ channel: 'city_konkur', vertical: 'konkoor' as const, note: '' }];

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
  });
  afterAll(async () => { await pool?.end(); });

  it('migrations are idempotent', () => {
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
  });

  it('first run inserts rows, second run only updates them', async () => {
    const opts = { dryRun: false, sources, pool, log: quiet, sleep: async () => {}, backfillPosts: 1 };
    const first = await runChannelReader({ ...opts, fetchImpl: fakeFetch(page1) });
    expect(first.inserted).toBe(20);
    expect(first.updated).toBe(0);

    const bumped = page1.replace('<span class="tgme_widget_message_views">708</span>', '<span class="tgme_widget_message_views">1.2K</span>');
    const second = await runChannelReader({ ...opts, fetchImpl: fakeFetch(bumped) });
    expect(second.inserted).toBe(0);
    expect(second.updated).toBe(20);

    const { rows } = await pool.query('select count(*)::int as n from tg_source_posts');
    expect(rows[0].n).toBe(20);
    const post = await pool.query(`select views, posted_at, text_raw from tg_source_posts where permalink = 'https://t.me/city_konkur/176289'`);
    expect(post.rows[0].views).toBe(1200);
    expect((post.rows[0].posted_at as Date).toISOString()).toBe('2026-12-07T16:34:02.000Z');
  });

  it('stores subscribers and keeps active untouched on sync', async () => {
    await pool.query(`update tg_sources set active = false where channel = 'city_konkur'`);
    const res = await runChannelReader({ dryRun: false, sources, pool, log: quiet, sleep: async () => {}, fetchImpl: fakeFetch(page1) });
    expect(res.channelsRead).toBe(0); // inactive channels are not read
    const { rows } = await pool.query(`select subscribers, active from tg_sources where channel = 'city_konkur'`);
    expect(rows[0]).toEqual({ subscribers: 214000, active: false });
  });
});
