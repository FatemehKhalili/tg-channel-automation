// Runs against a throwaway Postgres (TEST_DATABASE_URL). Skipped without it.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runPostFilter } from '../../src/agents/post-filter.js';
import type { Logger } from '../../src/lib/log.js';

const url = process.env.TEST_DATABASE_URL;
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };

describe.skipIf(!url)('post-filter on a real Postgres', () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
    await pool.query(`insert into tg_sources (channel, vertical) values ('a_chan','konkoor'), ('b_chan','konkoor')`);
    const news = 'سازمان سنجش اعلام کرد مهلت ثبت‌نام آزمون سراسری کنکور ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن تمدید شد و تمدید دوباره ندارد';
    const rows: [string, string, number, string | null, boolean, string][] = [
      ['a_chan', 'https://t.me/a_chan/1', 1, news, true, '2026-12-01T08:00:00Z'],
      ['b_chan', 'https://t.me/b_chan/1', 1, `📣 ${news}`, true, '2026-12-01T09:00:00Z'],
      ['b_chan', 'https://t.me/b_chan/2', 2, 'دورهٔ جمع‌بندی کنکور با ۴۰ درصد تخفیف', true, '2026-12-01T10:00:00Z'],
      ['b_chan', 'https://t.me/b_chan/3', 3, null, false, '2026-12-01T11:00:00Z'],
    ];
    for (const [ch, link, id, text, has, at] of rows) {
      await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, has_text, posted_at) values ($1,$2,$3,$4,$5,$6)`, [ch, link, id, text, has, at]);
    }
  });
  afterAll(async () => { await pool?.end(); });

  it('dry-run writes nothing', async () => {
    const r = await runPostFilter({ pool, dryRun: true, log: quiet });
    expect(r.rejected).toBe(3);
    const { rows } = await pool.query(`select count(*)::int n from tg_source_posts where status = 'new'`);
    expect(rows[0].n).toBe(4);
  });

  it('marks rejected rows with a reason and keeps the original', async () => {
    await runPostFilter({ pool, dryRun: false, log: quiet });
    const { rows } = await pool.query(`select permalink, status, reject_reason from tg_source_posts order by permalink`);
    expect(rows).toEqual([
      { permalink: 'https://t.me/a_chan/1', status: 'new', reject_reason: null },
      { permalink: 'https://t.me/b_chan/1', status: 'rejected', reject_reason: 'duplicate:https://t.me/a_chan/1' },
      { permalink: 'https://t.me/b_chan/2', status: 'rejected', reject_reason: 'ad:keyword:تخفیف' },
      { permalink: 'https://t.me/b_chan/3', status: 'rejected', reject_reason: 'off_topic:no_text' },
    ]);
  });

  it('a second run changes nothing', async () => {
    const r = await runPostFilter({ pool, dryRun: false, log: quiet });
    expect(r).toMatchObject({ checked: 1, rejected: 0 });
  });

  it('recheck restores an off-topic post that now passes and rejects a waiting one that now fails', async () => {
    await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, status, reject_reason)
      values ('a_chan','https://t.me/a_chan/9',9,'زمان برگزاری امتحانات نوبت اول دوازدهم برای داوطلبان کنکور ۱۴۰۶ اعلام شد', now(), 'rejected', 'off_topic:no_vertical_keyword'),
             ('a_chan','https://t.me/a_chan/10',10,'شهریهٔ کودکستان‌ها در روزهای تعطیل کنکور کسر نمی‌شود و مدارس', now(), 'scored', null)`);
    await runPostFilter({ pool, dryRun: false, log: quiet, recheck: true });
    const { rows } = await pool.query(`select post_id, status, reject_reason from tg_source_posts where post_id in (9,10) order by post_id`);
    expect(rows[0]).toEqual({ post_id: '9', status: 'new', reject_reason: null });
    expect(rows[1].status).toBe('rejected');
    expect(rows[1].reject_reason).toMatch(/^off_topic:(out_of_scope|closure)/);
  });
});
