// Automatic approval on a throwaway Postgres with a fake model and a fake Telegram. Skipped without TEST_DATABASE_URL.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { autoReview, readAutoReviewConfig } from '../../src/agents/auto-reviewer.js';
import { runPublisher } from '../../src/agents/publisher.js';
import { approveDraft, postNewCards, rejectDraft, startEdit } from '../../src/agents/review-bot.js';
import type { LlmClient } from '../../src/lib/llm.js';
import type { Logger } from '../../src/lib/log.js';

const url = process.env.TEST_DATABASE_URL;
const infos: string[] = [];
const log: Logger = { debug() {}, info(m: string) { infos.push(m); }, warn() {}, error() {} };
const cfg = readAutoReviewConfig();
const yes = { faithful: true, relevant: true, current: true, no_study_file: true, allowed: true, useful: true, not_repeated: true, reason: '' };
const llm = (answer: unknown): LlmClient & { n: number } => {
  const c = { n: 0, async callJson<T>(): Promise<T> { c.n++; if (answer instanceof Error) throw answer; return answer as T; } };
  return c;
};
const fields = { hook: 'ثبت‌نام کنکور تا ۱۲ بهمن تمدید شد', body: 'سازمان سنجش مهلت تازه‌ای داد. داوطلبان تا پایان ۱۲ بهمن فرصت دارند.',
  takeaway: '', source_url: null, post_type: 'official_news', confidence: 0.9 };

describe.skipIf(!url)('automatic approval', () => {
  let pool: pg.Pool;
  const sent: string[] = [];
  const bot = { api: { async sendMessage(_c: unknown, t: string) { sent.push(t); return { message_id: 100 + sent.length }; } } } as never;
  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
    await pool.query(`insert into tg_sources (channel, vertical) values ('k_chan','konkoor')`);
  });
  beforeEach(async () => { sent.length = 0; infos.length = 0; await pool.query('truncate tg_source_posts, tg_facts, tg_drafts, tg_predictions, tg_posts restart identity cascade'); });
  afterAll(async () => { await pool?.end(); });

  async function add(n: number, confidence = 0.9): Promise<number> {
    const { rows: [p] } = await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, status)
      values ('k_chan',$1,$2,'سازمان سنجش اعلام کرد زمان نام‌نویسی کنکور سراسری تمدید شده و داوطلبان می‌توانند تا دوازدهم بهمن اقدام کنند.', now() - interval '1 day','used') returning id`,
    [`https://t.me/k_chan/${n}`, n]);
    const { rows: [f] } = await pool.query(`insert into tg_facts (source_post_id, facts) values ($1,'[{"what":"x","certainty":"decided"}]') returning id`, [p.id]);
    const { rows: [d] } = await pool.query(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, created_at)
      values ($1,'konkoor','official_news',$2,'<b>متن</b>',$3,'w', now() - interval '11 minutes') returning id`, [f.id, JSON.stringify(fields), confidence]);
    return Number(d.id);
  }
  const get = async (id: number) => (await pool.query('select * from tg_drafts where id=$1', [id])).rows[0];
  const due = async (at: Date) => { infos.length = 0; await runPublisher({ pool, token: '1:x', log, dryRun: true, overrideChat: '@test', at }); return infos.filter((m) => m.startsWith('would publish')).length; };

  it('approves, posts the card with the result, and a person can reverse it', async () => {
    const id = await add(1);
    expect(await autoReview({ pool, llm: llm(yes), log })).toEqual({ approved: 1, rejected: 0, failed: 0 });
    expect(await postNewCards(pool, bot, 'x', log, cfg.model_attempts)).toBe(1);
    expect(sent[0]).toContain('نتیجهٔ خودکار: ✅ تأیید شد');
    expect(await postNewCards(pool, bot, 'x', log, cfg.model_attempts)).toBe(0);
    expect(await rejectDraft(pool, id)).toBe(true);
    expect(await get(id)).toMatchObject({ status: 'rejected', review_mode: 'human', auto_decision: 'approved' });
    // a person's decision is final: no second reversal, and the rules do not touch it again
    expect(await approveDraft(pool, id)).toBe(false);
    expect((await autoReview({ pool, llm: llm(yes), log })).approved).toBe(0);
  });

  it('rejects with a reason; low confidence never reaches the model; a person can approve it', async () => {
    const a = await add(1); const b = await add(2, 0.4);
    const m = llm({ ...yes, faithful: false, reason: 'تاریخ فرق دارد.' });
    expect(await autoReview({ pool, llm: m, log })).toMatchObject({ approved: 0, rejected: 2 });
    expect(m.n).toBe(1);
    expect((await get(a)).auto_reason).toContain('تاریخ فرق دارد');
    expect(await approveDraft(pool, b)).toBe(true);
    expect(await get(b)).toMatchObject({ status: 'approved', review_mode: 'human', reject_reason: null, auto_decision: 'rejected' });
  });

  it('never approves when the model fails; after the last try the draft waits for a person', async () => {
    const id = await add(1);
    const m = llm(new Error('429'));
    for (let i = 0; i < cfg.model_attempts; i++) {
      expect(await postNewCards(pool, bot, 'x', log, cfg.model_attempts)).toBe(0);
      const now = new Date(Date.now() + i * cfg.model_retry_minutes * 60_000);
      expect((await autoReview({ pool, llm: m, log, now })).failed).toBe(1);
      expect((await autoReview({ pool, llm: m, log, now })).failed).toBe(0); // waits before the next try
    }
    expect(await get(id)).toMatchObject({ status: 'pending', auto_decision: null });
    expect(await postNewCards(pool, bot, 'x', log, cfg.model_attempts)).toBe(1);
    expect(sent[0]).toContain('خودتان تأیید یا رد کنید');
    expect(await approveDraft(pool, id)).toBe(true);
  });

  it('keeps no more approved drafts than the channel has places in a day', async () => {
    for (let i = 1; i <= 6; i++) await add(i, 0.7 + i / 100);
    expect(await autoReview({ pool, llm: llm(yes), log })).toMatchObject({ approved: 4, rejected: 2 });
    const { rows } = await pool.query(`select id::int from tg_drafts where status='rejected' order by id`);
    expect(rows.map((r) => r.id)).toEqual([1, 2]); // the least sure ones
  });

  it('publishes an automatic approval only after its card is up and the hold has passed', async () => {
    const id = await add(1);
    await autoReview({ pool, llm: llm(yes), log });
    const slot = new Date('2026-12-30T06:05:00Z'); // 09:35 Tehran, konkoor's 09:30 slot
    await pool.query(`update tg_drafts set decided_at=$2 where id=$1`, [id, new Date(slot.getTime() - 40 * 60_000)]);
    expect(await due(slot)).toBe(0); // no card yet
    await postNewCards(pool, bot, 'x', log, cfg.model_attempts);
    expect(await due(slot)).toBe(1);
    await pool.query(`update tg_drafts set decided_at=$2 where id=$1`, [id, new Date(slot.getTime() - 10 * 60_000)]);
    expect(await due(slot)).toBe(0);
    await pool.query(`update tg_drafts set review_mode='human' where id=$1`, [id]);
    expect(await due(slot)).toBe(1); // a person's approval needs no hold
  });

  it('editing takes an approved draft off the queue until the new text arrives', async () => {
    const id = await add(1);
    await autoReview({ pool, llm: llm(yes), log });
    expect(await startEdit(pool, id)).toBe(true);
    expect((await get(id)).status).toBe('pending');
    expect((await autoReview({ pool, llm: llm(yes), log })).approved).toBe(0);
    expect(await approveDraft(pool, id, 'متن تازه')).toBe(true);
    expect(await get(id)).toMatchObject({ status: 'approved', human_edit: 'متن تازه', review_mode: 'human' });
  });
});
