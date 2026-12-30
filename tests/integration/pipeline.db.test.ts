// Stages 3 and 4 end to end on a throwaway Postgres, with a fake model. Skipped without TEST_DATABASE_URL.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runScorer } from '../../src/agents/scorer.js';
import { runFactExtractor } from '../../src/agents/fact-extractor.js';
import { runChannelWriter } from '../../src/agents/channel-writer.js';
import { cardText, expireOld } from '../../src/agents/review-bot.js';
import type { LlmClient, LlmRequest } from '../../src/lib/llm.js';
import type { Logger } from '../../src/lib/log.js';

const url = process.env.TEST_DATABASE_URL;
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const NOW = new Date('2026-12-08T10:00:00Z');
const NEWS = 'سازمان سنجش اعلام کرد مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن تمدید شد. اطلاعات در sanjesh.org';
const STUDY = 'برای برنامه‌ریزی هفتهٔ آخر و روش تست‌زنی در جلسه، اول سوال‌های آسان را بزنید و بعد سراغ بقیه بروید.';

/** Records every request; writer answers are scripted per call. */
function fakeLlm(writerAnswers: Record<string, unknown>[]): LlmClient & { calls: LlmRequest[] } {
  const calls: LlmRequest[] = [];
  let w = 0;
  return {
    calls,
    async callJson<T>(req: LlmRequest): Promise<T> {
      calls.push(req);
      if (req.task === 'fact-extractor') {
        return { facts: [{ what: 'تمدید مهلت ثبت‌نام آزمون سراسری ۱۴۰۵', when: 'تا پایان ۱۲ بهمن', who: 'سازمان سنجش', number: null }], source_url: 'https://sanjesh.org/n/1' } as T;
      }
      if (req.task === 'verifier') return { faithful: true, problems: [] } as T;
      return writerAnswers[Math.min(w++, writerAnswers.length - 1)] as T;
    },
  };
}

const good = {
  hook: 'دو روز دیگر برای ثبت‌نام وقت دارید.',
  body: 'مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا پایان روز ۱۲ بهمن است. بعد از آن راه دیگری برای شرکت نیست.',
  takeaway: 'اگر ثبت‌نام نکرده‌اید، امشب انجامش بدهید.',
  source_url: 'https://sanjesh.org/n/1', post_type: 'official_news', confidence: 0.82,
};
const copied = { ...good, post_type: 'study_content', source_url: null, body: `${STUDY} این روش وقت را نگه می‌دارد.` };

describe.skipIf(!url)('scorer, fact-extractor and writer on a real Postgres', () => {
  let pool: pg.Pool;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
    await pool.query(`insert into tg_sources (channel, vertical) values ('k_chan','konkoor')`);
    // 12 older posts for history, one fresh news post, one study post 30h old, one study post 2h old
    for (let i = 1; i <= 12; i++) {
      await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, views, status)
        values ('k_chan', $1, $2, 'قدیمی', $3, 1000, 'rejected')`, [`https://t.me/k_chan/${i}`, i, new Date(NOW.getTime() - (100 + i) * 3_600_000)]);
    }
    const add = (id: number, text: string, hoursAgo: number, views: number) => pool.query(
      `insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, views, reactions) values ('k_chan',$1,$2,$3,$4,$5,20)`,
      [`https://t.me/k_chan/${id}`, id, text, new Date(NOW.getTime() - hoursAgo * 3_600_000), views]);
    await add(20, NEWS, 1, 500);
    await add(21, STUDY, 30, 3000);
    await add(22, STUDY + ' نسخهٔ تازه', 2, 3000);
  });
  afterAll(async () => { await pool?.end(); });

  it('scores news at once, waits 24h for content, selects both eligible posts', async () => {
    const r = await runScorer({ pool, dryRun: false, log: quiet, now: NOW });
    expect(r.waiting).toBe(1);
    expect(r.selected.konkoor.map((s) => s.permalink).sort()).toEqual(['https://t.me/k_chan/20', 'https://t.me/k_chan/21']);
    const { rows } = await pool.query(`select post_id, status, post_type from tg_source_posts where post_id >= 20 order by post_id`);
    expect(rows).toEqual([
      { post_id: '20', status: 'selected', post_type: 'deadline' },
      { post_id: '21', status: 'selected', post_type: 'study_content' },
      { post_id: '22', status: 'new', post_type: 'study_content' },
    ]);
  });

  it('extracts facts and marks the posts used', async () => {
    const llm = fakeLlm([]);
    await runFactExtractor({ pool, llm, dryRun: false, log: quiet });
    const { rows } = await pool.query(`select count(*)::int n from tg_facts`);
    expect(rows[0].n).toBe(2);
    const { rows: used } = await pool.query(`select count(*)::int n from tg_source_posts where status='used'`);
    expect(used[0].n).toBe(2);
  });

  it('writer never sees the source text, and the copy gate blocks a copied draft after one rewrite', async () => {
    // first fact set (the news post): good draft; second (the study post): copies its source twice -> blocked
    const llm = fakeLlm([good, copied, copied]);
    await runChannelWriter({ pool, llm, dryRun: false, log: quiet });
    // the verifier compares with the source on purpose; the writer itself never gets it
    for (const c of llm.calls.filter((x) => x.task === 'writer')) {
      expect(c.user).not.toContain('تمدید شد');
      expect(c.system).not.toContain('تمدید شد');
      expect(c.user).not.toContain('سوال‌های آسان');
    }
    const { rows } = await pool.query(`select status, rendered, prompt_version from tg_drafts order by id`);
    expect(rows.map((r) => r.status)).toEqual(['pending', 'blocked']);
    // published posts carry no source line (client, 2026-12-28); the source stays in tg_facts
    expect(rows[0].rendered).not.toContain('منبع:');
    expect(rows[0].prompt_version).toMatch(/^writer@[0-9a-f]{8}$/);
  });

  it('review card shows id, channel, type, confidence and source link', async () => {
    const { rows } = await pool.query(`select d.id, d.channel_slug, d.post_type, d.confidence, d.predicted_views, d.rendered, p.permalink
      from tg_drafts d join tg_facts f on f.id=d.fact_id join tg_source_posts p on p.id=f.source_post_id where d.status='pending'`);
    const card = cardText({ ...rows[0], id: Number(rows[0].id) });
    expect(card).toMatch(/^پیش‌نویس .* · کانال کنکور · نوع official_news/);
    expect(card).toContain('اطمینان مدل: ۰٫۸۲');
    expect(card).toContain('منبع: t.me/k_chan/');
  });

  it('expires drafts after 24 hours in the queue', async () => {
    await pool.query(`update tg_drafts set created_at = now() - interval '23 hours' where status='pending'`);
    expect(await expireOld(pool)).toBe(0);
    await pool.query(`update tg_drafts set created_at = now() - interval '25 hours' where status='pending'`);
    expect(await expireOld(pool)).toBe(1);
  });
});

describe.skipIf(!url)('writer database role (delivery 3, step 1)', () => {
  it('tg_writer reads facts and adds drafts, but cannot read tg_source_posts', async () => {
    const pool = new pg.Pool({ connectionString: url });
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query('set local role tg_writer');
      await expect(c.query('select text_raw from tg_source_posts limit 1')).rejects.toThrow(/permission denied/);
      await c.query('rollback');
      await c.query('begin');
      await c.query('set local role tg_writer');
      const { rows } = await c.query('select id, facts, source_permalink from tg_facts limit 1');
      expect(rows.length).toBe(1);
      await expect(c.query('select source_post_id from tg_facts limit 1')).rejects.toThrow(/permission denied/);
      await c.query('rollback');
    } finally { c.release(); await pool.end(); }
  });
});
