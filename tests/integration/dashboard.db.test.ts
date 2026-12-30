// Metrics collector and dashboard on a throwaway Postgres with a fake Telegram page. Skipped without TEST_DATABASE_URL.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runMetricsCollector } from '../../src/agents/metrics-collector.js';
import { collectData } from '../../src/lib/dashboard-data.js';
import type { Logger } from '../../src/lib/log.js';
import { readCharter } from '../../src/lib/scoring.js';
import { seedSample } from '../fixtures/dashboard-sample.js';

const url = process.env.TEST_DATABASE_URL;
const log: Logger = { debug() {}, info() {}, warn() {}, error() {} };

describe.skipIf(!url)('real views on the dashboard', () => {
  let pool: pg.Pool;
  const chat = readCharter('tizhooshan').telegram_chat; const t0 = Date.parse('2026-12-30T10:30:00Z');
  let shown: { id: number; views: string; reactions: number }[] = []; let requests: string[] = [];
  const page = () => `<div class="tgme_channel_info_counter"><span class="counter_value">12</span> <span class="counter_type">subscribers</span></div><section class="tgme_channel_history">${shown.map((m) => `
    <div class="tgme_widget_message" data-post="x/${m.id}"><div class="tgme_widget_message_text">t</div><div class="tgme_widget_message_reactions"><span class="tgme_reaction"><i class="emoji"><b>👍</b></i>${m.reactions}</span></div>
    <span class="tgme_widget_message_views">${m.views}</span><a class="tgme_widget_message_date"><time datetime="2026-12-30T10:30:12+00:00"></time></a></div>`).join('')}</section>`;
  const fetchImpl = async (u: string) => { requests.push(u); return new Response(page()); };
  const run = (hours: number) => runMetricsCollector({ pool, log, dryRun: false, fetchImpl, sleep: async () => {}, now: new Date(t0 + hours * 3_600_000) });

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await pool.query('drop schema public cascade; create schema public;');
    execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
    await pool.query(`insert into tg_sources (channel, vertical) values ('src_chan','tizhooshan')`);
    for (const id of [2, 3]) {
      const { rows: [s] } = await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, views, status, e_score, r_score) values ('src_chan',$1,$2,'x',$3,900,'used',50,100) returning id`, [`https://t.me/src_chan/${id}`, id, new Date(t0 - 86_400_000)]);
      const { rows: [f] } = await pool.query(`insert into tg_facts (source_post_id, facts) values ($1,'[]') returning id`, [s.id]);
      const { rows: [d] } = await pool.query(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, prompt_version, status) values ($1,'tizhooshan','guide','{"hook":"عنوان"}','<b>عنوان</b>','w','published') returning id`, [f.id]);
      await pool.query(`insert into tg_predictions (draft_id, model_version) values ($1,'m')`, [d.id]);
      await pool.query(`insert into tg_posts (draft_id, channel_slug, tg_message_id, published_at, chat) values ($1,'tizhooshan',$2,$3,$4)`, [d.id, id, new Date(t0), chat]);
    }
  });
  afterAll(async () => { await pool?.end(); });

  it('keeps one reading per change and the 24-hour number at 24 hours', async () => {
    shown = [{ id: 2, views: '10', reactions: 1 }, { id: 3, views: '7', reactions: 0 }];
    requests = []; expect((await run(1)).stored).toBe(2);
    expect(requests.filter((u) => u.includes('before='))).toHaveLength(1); // one page serves both posts
    await run(2);
    shown[0] = { id: 2, views: '1.2K', reactions: 9 }; await run(24);
    const { posts } = await collectData(pool, new Date(t0 + 24 * 3_600_000));
    const p = posts.find((x) => x.url!.endsWith('/2'))!;
    expect(p.curve).toEqual([[1, 10, 1], [24, 1200, 9]]);
    expect(p).toMatchObject({ test: false, views: 1200, reactions: 9, v24: 1200, v72: null, title: 'عنوان' });
    expect(p.source).toMatchObject({ channel: 'src_chan', url: 'https://t.me/src_chan/2', views: 900, lift: null, e: 50, r: 100, score: 70 });
    expect((await pool.query(`select actual from tg_predictions order by draft_id`)).rows.map((r) => r.actual)).toEqual([1200, 7]);
  });
  it('a deleted message does not stop the others', async () => {
    shown = [{ id: 2, views: '1300', reactions: 9 }];
    expect(await run(30)).toMatchObject({ stored: 1, skipped: 1 });
  });
  it('reads a full database', async () => {
    await pool.query('truncate tg_sources, tg_source_posts, tg_facts, tg_drafts, tg_predictions, tg_posts, tg_post_metrics, tg_channel_stats restart identity cascade');
    const now = new Date('2026-12-30T11:00:00Z'); await seedSample(pool, now, 6);
    const d = await collectData(pool, now);
    expect(d.posts.length).toBeGreaterThan(20);
    expect(d.drafts.filter((x) => x.status === 'approved').every((x) => x.slot)).toBe(true);
    expect(d.sources.reduce((a, s) => a + s.published, 0)).toBe(d.posts.length);
    expect(d.rejects.some((r) => r.reason === 'material')).toBe(true);
  });
});
