// Made-up data for the dashboard: its database test, and the preview page
//   TEST_DATABASE_URL=... npx tsx tests/fixtures/dashboard-sample.ts <output folder>
// It empties the database it is given, so it only takes TEST_DATABASE_URL, never DATABASE_URL.
import { execFileSync } from 'node:child_process';
import pg from 'pg';
import { runDashboardBuilder } from '../../src/agents/dashboard-builder.js';
import { readCharter } from '../../src/lib/scoring.js';

const H = 3_600_000; const DAY = 24 * H;
const TITLES: Record<string, [string, string][]> = {
  nahaei: [['برنامهٔ امتحانات نهایی دی اعلام شد', 'official_news'], ['بارم‌بندی ریاضی نهایی را این‌طور بخوانید', 'guide'], ['مهلت ثبت اعتراض به نمره', 'deadline'], ['روش مرور دو روزهٔ زیست', 'study_content'], ['تأثیر معدل نهایی در کنکور چقدر است', 'official_news']],
  konkoor: [['زمان ثبت‌نام کنکور مشخص شد', 'official_news'], ['سه خطای رایج در مدیریت زمان آزمون', 'guide'], ['مهلت ویرایش اطلاعات ثبت‌نام', 'deadline'], ['تحلیل سوال‌های پرتکرار شیمی', 'study_content'], ['چطور تست زمان‌دار بزنیم', 'guide']],
  tizhooshan: [['زمان آزمون ورودی مدارس تیزهوشان', 'official_news'], ['استعداد تحلیلی را از کجا شروع کنیم', 'guide'], ['مهلت ثبت‌نام نمونه دولتی', 'deadline'], ['تمرین هوش تصویری برای پایهٔ ششم', 'study_content'], ['برنامهٔ هفتگی برای پایهٔ نهم', 'guide']],
};
const SOURCES: Record<string, [string, number][]> = {
  nahaei: [['sample_nahaei_a', 4200], ['sample_nahaei_b', 9100]], konkoor: [['sample_konkur_a', 21000], ['sample_konkur_b', 12500], ['sample_konkur_c', 6100]], tizhooshan: [['sample_tiz_a', 3100], ['sample_tiz_b', 5400]],
};

export async function seedSample(pool: pg.Pool, now: Date, days = 24) {
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const one = async (sql: string, p: unknown[]) => Number((await pool.query(`${sql} returning id`, p)).rows[0].id);
  const midnight = Math.floor((now.getTime() + 3.5 * H) / DAY) * DAY - 3.5 * H;
  let postId = 100;
  for (const [slug, chans] of Object.entries(SOURCES)) {
    const charter = readCharter(slug); let msg = 1; const base = { nahaei: 420, konkoor: 640, tizhooshan: 310 }[slug]!;
    for (const [c, med] of chans) {
      await pool.query(`insert into tg_sources (channel, vertical, subscribers, updated_at) values ($1,$2,$3,$4)`, [c, slug, med * 5, now]);
      for (let i = 0; i < days * 9; i++) {
        const reason = [null, null, 'ad:keyword:x', 'ad:phone', 'duplicate:https://t.me/x/1', 'off_topic:no_vertical_keyword', 'off_topic:material:جزوه', 'off_topic:motivation', 'off_topic:no_text'][i % 9];
        await pool.query(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, views, reactions, status, reject_reason, fetched_at) values ($1,$2,$3,'متن نمونه',$4,$5,$6,$7,$8,$9)`,
          [c, `https://t.me/${c}/${++postId}`, postId, new Date(now.getTime() - (i / 9) * DAY - H), Math.round(med * (0.6 + rnd() * 0.8)), Math.round(med * 0.01 * rnd()), reason ? 'rejected' : 'scored', reason ?? null, now]);
      }
    }
    const add = async (at: Date, k: number, status: string, extra: { auto?: string } = {}) => {
      const [title, type] = TITLES[slug]![k % 5]!; const [c, med] = chans[k % chans.length]!; const lift = 0.7 + rnd() * 2.4;
      const src = await one(`insert into tg_source_posts (channel, permalink, post_id, text_raw, posted_at, views, reactions, status, e_score, r_score, post_type, fetched_at) values ($1,$2,$3,$4,$5,$6,$7,'used',$8,$9,$10,$11)`,
        [c, `https://t.me/${c}/${++postId}`, postId, `متن نمونهٔ پست مرجع دربارهٔ «${title}».`, new Date(at.getTime() - 30 * H), Math.round(med * lift), Math.round(med * lift * 0.012), Math.min(100, Math.round(25 * lift + 20)), 50 + Math.round(rnd() * 45), type, now]);
      const fact = await one(`insert into tg_facts (source_post_id, facts) values ($1,'[]')`, [src]);
      const draft = await one(`insert into tg_drafts (fact_id, channel_slug, post_type, fields, rendered, confidence, prompt_version, status, created_at, decided_at, review_mode, auto_decision, auto_reason, reject_reason) values ($1,$2,$3,$4,$5,$6,'sample',$7,$8,$9,'auto',$10,$11,$12)`,
        [fact, slug, type, JSON.stringify({ hook: title, body: '', takeaway: '' }), `<b>${title}</b>\n\nاین یک متن نمونه است و در کانال منتشر نشده.\n\n${charter.signature}`, 0.75 + rnd() * 0.2, status, new Date(at.getTime() - 6 * H), new Date(at.getTime() - 5.5 * H), status === 'rejected' ? 'rejected' : 'approved', extra.auto ?? null, extra.auto ? `auto: ${extra.auto}` : null]);
      return { draft, lift, type };
    };
    for (let d = days - 1; d >= 0; d--) for (const [j, slot] of charter.publish_slots.entries()) {
      const [hh, mm] = slot.split(':').map(Number) as [number, number]; const at = new Date(midnight - d * DAY + (hh * 60 + mm + 1) * 60_000);
      if (at > now || rnd() < 0.3) continue;
      const { draft, lift, type } = await add(at, d * 3 + j, 'published');
      const final = base * (1 + (days - d) / days) * (0.6 + lift * 0.25) * (hh > 18 ? 1.35 : hh > 14 ? 1.1 : 0.85) * (type === 'official_news' ? 1.3 : 1) * (0.85 + rnd() * 0.3);
      const views = (h: number) => Math.round(final * (1 - Math.exp(-h / 13))); const rate = 0.006 + rnd() * 0.02;
      const age = (now.getTime() - at.getTime()) / H; const read = Math.min(age, 30 * 24);
      const id = await one(`insert into tg_posts (draft_id, channel_slug, tg_message_id, published_at, chat, views_24h, views_72h, views_now, reactions_now, metrics_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
        [draft, slug, ++msg, at, charter.telegram_chat, age >= 24 ? views(24) : null, age >= 72 ? views(72) : null, views(read), Math.round(views(read) * rate), now]);
      for (const h of [1, 2, 3, 6, 9, 12, 18, 24, 36, 48, 60, 72].filter((x) => x <= age)) await pool.query(`insert into tg_post_metrics (post_id, measured_at, views, reactions) values ($1,$2,$3,$4)`, [id, new Date(at.getTime() + h * H), views(h), Math.round(views(h) * rate)]);
    }
    for (let i = 0; i < 2; i++) await add(new Date(now.getTime() + H), i, 'approved');
    for (const [i, why] of ['پست منبع قدیمی است.', 'تکراری است.', 'مهلت یا زمانش گذشته است.'].entries()) await add(new Date(now.getTime() - (i + 1) * 30 * H), i + 2, 'rejected', { auto: why });
    let count = base * 2; for (let d = days; d >= 0; d--) { count += Math.round(rnd() * base * 0.06); await pool.query(`insert into tg_channel_stats (channel_slug, measured_on, member_count) values ($1, ($2::timestamptz at time zone 'Asia/Tehran')::date - $3::int, $4)`, [slug, now, d, count]); }
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const url = process.env.TEST_DATABASE_URL; const outDir = process.argv[2];
  if (!url || !outDir) throw new Error('usage: TEST_DATABASE_URL=... npx tsx tests/fixtures/dashboard-sample.ts <output folder>');
  process.env.PUBLISH_TO_REAL_CHANNELS = 'yes';
  const pool = new pg.Pool({ connectionString: url });
  await pool.query('drop schema public cascade; create schema public;');
  execFileSync('npx', ['tsx', 'src/migrate.ts'], { env: { ...process.env, DATABASE_URL: url, LOG_DIR: '/tmp' }, stdio: 'ignore' });
  const now = new Date();
  await seedSample(pool, now);
  await runDashboardBuilder({ pool, log: { debug() {}, info: console.log, warn: console.warn, error: console.error }, dryRun: false, outDir, now, sample: true });
  await pool.end();
}
