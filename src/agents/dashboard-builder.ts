// dashboard-builder (section 16, delivery 4 step 3). Every hour it writes one static HTML page: the eight numbers of
// section 16, each with its "if it is bad" action next to it, word for word, then the charts and tables the client
// asked for (2026-12-30; data in src/lib/dashboard-data.ts, page in src/dashboard). No framework, no login, no key
// and no database connection in the page. Where real data does not exist yet the page says so and shows
// no number.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type pg from 'pg';
import { VERTICALS } from '../lib/config.js';
import { CHANNEL_NAMES as NAMES, collectData, type DashboardData } from '../lib/dashboard-data.js';
import type { Logger } from '../lib/log.js';
import { escapeHtml } from '../lib/render.js';
import { readCharter } from '../lib/scoring.js';
import { MODEL_MEDIAN, median } from './reach-predictor.js';

export const NO_DATA = 'داده کافی نیست';
const CHANNEL_NAMES: Record<string, string> = NAMES;
const fa = (n: number | string) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);
const pct = (x: number) => `${fa(Math.round(x * 100))}٪`;

export interface Row { title: string; value: string; detail?: string; ifBad: string; alarm?: boolean }

// The second column of the table in section 16, as the spec says it must appear on the page.
export const IF_BAD = {
  members: 'همه‌چیز را رها کنید و سراغ این بروید',
  views: 'افت در دو هفتهٔ متوالی یعنی قالب را عوض کنید',
  bestWorst: 'هر دو را بخوانید. مفیدترین دو دقیقهٔ هفته همین است',
  prediction: 'اگر مدل بدتر است، به میانه برگردید',
  rejects: 'بالای هفتاد درصد یعنی منشور کانال مبهم است',
  schedule: 'عقب‌ماندگی یعنی صف تأیید چک نشده',
  experiment: 'اگر آزمایشی در جریان نیست، یکی شروع کنید',
  unread: 'بالای دو تا یعنی خواننده خراب است',
} as const;

/** The page's parts live in src/dashboard; they are written into the page, so it needs no other file. */
const asset = (name: string) => readFileSync(join(process.env.PROJECT_ROOT ?? process.cwd(), 'src', 'dashboard', name));

/** «چهارشنبه ۹ دی ۱۴۰۵، ساعت ۱۴:۳۷». Put together here, since the ready-made full format orders the parts the other way. */
export function persianDateTime(d: Date): string {
  const parts = new Intl.DateTimeFormat('fa-IR-u-ca-persian', { timeZone: 'Asia/Tehran', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const p = (type: string) => parts.find((x) => x.type === type)!.value;
  return `${p('weekday')} ${p('day')} ${p('month')} ${p('year')}، ساعت ${p('hour')}:${p('minute')}`;
}

/** JSON inside a script element: no "<" may appear, or a text could close the element. */
export const embedJson = (data: unknown) => JSON.stringify(data).replace(/</g, '\\u003c');

export function renderDashboard(rows: Row[], data: DashboardData, opts: { sample?: boolean } = {}): string {
  const when = persianDateTime(new Date(data.builtAt));
  const eight = rows.map((r) => `
<div class="card${r.alarm ? ' alarm' : ''}"><div class="t">${escapeHtml(r.title)}</div><div class="v">${r.alarm ? '⚠ ' : ''}${escapeHtml(r.value)}</div>${r.detail ? `<div class="d">${r.detail}</div>` : ''}<div class="b">اگر خراب بود: ${escapeHtml(r.ifBad)}</div></div>`).join('');
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>داشبورد کانال‌های نخبگان جوان</title>
<style>
@font-face { font-family: Vazirmatn; font-weight: 100 900; src: url(data:font/woff2;base64,${asset('Vazirmatn.woff2').toString('base64')}) format('woff2'); }
${asset('page.css').toString('utf8')}</style></head><body><div class="wrap">
<h1>داشبورد کانال‌های نخبگان جوان</h1>
<div class="muted">ساخته‌شده در ${escapeHtml(when)} · هر ساعت به‌روز می‌شود</div>
${opts.sample ? '<div class="sample">نمونهٔ نمایشی: همهٔ پست‌ها و عددهای این صفحه ساختگی‌اند و فقط شکل داشبورد را نشان می‌دهند.</div>' : ''}
<div class="eight">${eight}
</div>
<div id="app"><noscript>برای دیدن نمودارها جاوااسکریپت مرورگر را روشن کنید.</noscript></div>
</div>
<script type="application/json" id="data">${embedJson(data)}</script>
<script>
${asset('page.js').toString('utf8')}</script>
</body></html>
`;
}

/** Channels whose real chat is set (not a placeholder): only their numbers mean anything. */
function realChannels(): { slug: string; chat: string }[] {
  return VERTICALS.map((slug) => ({ slug, chat: readCharter(slug).telegram_chat })).filter((c) => !c.chat.includes('نام_کانال'));
}

export async function collectRows(pool: pg.Pool, now: Date): Promise<Row[]> {
  const real = realChannels();
  const chats = real.map((c) => c.chat);
  const rows: Row[] = [];
  const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;

  // 1. member growth in seven days
  const growth: string[] = []; let anyDrop = false;
  for (const c of real) {
    const s = await q(`select member_count, measured_on from tg_channel_stats where channel_slug = $1 order by measured_on desc limit 8`, [c.slug]);
    if (s.length < 2) { growth.push(`${CHANNEL_NAMES[c.slug]}: ${NO_DATA}${s.length ? ` (امروز ${fa(s[0].member_count)} عضو)` : ''}`); continue; }
    const newest = s[0]; const week = s.find((x) => (new Date(newest.measured_on).getTime() - new Date(x.measured_on).getTime()) / 86_400_000 >= 7) ?? s[s.length - 1];
    const d = Number(newest.member_count) - Number(week.member_count);
    if (d <= 0) anyDrop = true;
    growth.push(`${CHANNEL_NAMES[c.slug]}: ${d >= 0 ? '+' : '−'}${fa(Math.abs(d))} (${fa(newest.member_count)} عضو)`);
  }
  rows.push({ title: 'رشد عضو هر کانال در هفت روز', value: growth.length ? growth.join(' · ') : 'هنوز هیچ کانالی ساخته نشده', ifBad: IF_BAD.members, alarm: anyDrop });

  // posts of the real channels with a 24-hour reading
  const posts = chats.length ? await q(
    `select p.id, p.channel_slug, p.chat, p.tg_message_id, p.published_at, p.views_24h, d.fields->>'hook' as hook
       from tg_posts p join tg_drafts d on d.id = p.draft_id
      where p.chat = any($1) and p.views_24h is not null and p.published_at > $2::timestamptz - interval '14 days'`, [chats, now.toISOString()]) : [];
  const weekAgo = now.getTime() - 7 * 86_400_000;
  const thisWeek = posts.filter((p) => new Date(p.published_at).getTime() >= weekAgo);
  const lastWeek = posts.filter((p) => new Date(p.published_at).getTime() < weekAgo);
  const avg = (xs: { views_24h: number }[]) => xs.reduce((a, p) => a + Number(p.views_24h), 0) / xs.length;

  // 2. average views this week against last week
  if (!thisWeek.length || !lastWeek.length) rows.push({ title: 'میانگین بازدید هفته در برابر هفتهٔ قبل', value: NO_DATA, detail: thisWeek.length ? `این هفته: ${fa(Math.round(avg(thisWeek)))} (${fa(thisWeek.length)} پست)` : undefined, ifBad: IF_BAD.views });
  else {
    const a = avg(thisWeek); const b = avg(lastWeek);
    rows.push({ title: 'میانگین بازدید هفته در برابر هفتهٔ قبل', value: `${fa(Math.round(a))} در برابر ${fa(Math.round(b))} (${a >= b ? '+' : '−'}${pct(Math.abs(a - b) / b)})`, ifBad: IF_BAD.views, alarm: a < b });
  }

  // 3. best and worst post of the week
  if (thisWeek.length < 2) rows.push({ title: 'بهترین و بدترین پست هفته', value: NO_DATA, ifBad: IF_BAD.bestWorst });
  else {
    const sorted = [...thisWeek].sort((x, y) => Number(y.views_24h) - Number(x.views_24h));
    const link = (p: typeof sorted[number]) => `<a href="https://t.me/${escapeHtml(String(p.chat).replace(/^@/, ''))}/${p.tg_message_id}">${escapeHtml(p.hook ?? `پست ${p.tg_message_id}`)}</a> (${fa(p.views_24h)})`;
    rows.push({ title: 'بهترین و بدترین پست هفته', value: `بهترین: ${fa(sorted[0].views_24h)} · بدترین: ${fa(sorted[sorted.length - 1].views_24h)}`, detail: `بهترین: ${link(sorted[0])}<br>بدترین: ${link(sorted[sorted.length - 1])}`, ifBad: IF_BAD.bestWorst });
  }

  // 4. prediction error against the simple median's error (both always computed)
  const preds = await q(`select p.model_version, p.predicted, p.actual from tg_predictions p where p.actual is not null and p.predicted is not null`);
  if (!preds.length) rows.push({ title: 'خطای پیش‌بینی در برابر خطای میانهٔ ساده', value: NO_DATA, detail: 'تا ۳۰ پست با بازدید ۲۴ ساعته، پیش‌بینی در فاز صفر است و عددی نمی‌دهد.', ifBad: IF_BAD.prediction });
  else {
    const err = (xs: typeof preds) => median(xs.map((x) => Math.abs(Math.log((Number(x.predicted) + 1) / (Number(x.actual) + 1))))) ?? 0;
    const used = preds.filter((x) => x.model_version !== MODEL_MEDIAN); const base = preds.filter((x) => x.model_version === MODEL_MEDIAN);
    const e = (xs: typeof preds) => (xs.length ? pct(Math.exp(err(xs)) - 1) : NO_DATA);
    rows.push({ title: 'خطای پیش‌بینی در برابر خطای میانهٔ ساده', value: `مدل: ${used.length ? e(used) : 'همان میانه'} · میانه: ${e(base)}`, detail: 'میانهٔ خطای نسبی روی بازدید ۲۴ ساعته', ifBad: IF_BAD.prediction });
  }

  // 5. rejection rate in the review queue, last seven days
  const [dec] = await q(`select count(*) filter (where status = 'rejected') as rej, count(*) as n from tg_drafts
                          where decided_at > $1::timestamptz - interval '7 days' and status in ('approved','rejected','published')`, [now.toISOString()]);
  const n = Number(dec.n); const rej = Number(dec.rej);
  rows.push({ title: 'نرخ رد در صف تأیید', value: n ? `${pct(rej / n)} (${fa(rej)} از ${fa(n)})` : NO_DATA, detail: 'هفت روز اخیر', ifBad: IF_BAD.rejects, alarm: n > 0 && rej / n > 0.7 });

  // 6. published against the plan, last seven days, real channels only
  const plan: string[] = []; let behind = false;
  const live = process.env.PUBLISH_TO_REAL_CHANNELS === 'yes';
  for (const c of real) {
    const slots = readCharter(c.slug).publish_slots.length * 7;
    const [{ k }] = await q(`select count(*) as k from tg_posts where chat = $1 and published_at > $2::timestamptz - interval '7 days'`, [c.chat, now.toISOString()]);
    if (Number(k) < slots) behind = true;
    plan.push(`${CHANNEL_NAMES[c.slug]}: ${fa(k)} از ${fa(slots)}`);
  }
  rows.push({ title: 'پست منتشرشده در برابر برنامه', value: !live ? 'انتشار در کانال واقعی هنوز شروع نشده' : plan.join(' · ') || NO_DATA, ifBad: IF_BAD.schedule, alarm: live && behind });

  // 7. running experiment and days left
  const ex = await q(`select channel_slug, variable, variant_a, variant_b, started_at from tg_experiments where status = 'running'`);
  rows.push({ title: 'آزمایش جاری و روزهای باقی‌مانده',
    value: ex.length ? ex.map((e) => `${CHANNEL_NAMES[e.channel_slug] ?? e.channel_slug}: ${e.variable} (${e.variant_a} / ${e.variant_b})، ${fa(Math.max(0, 14 - Math.floor((now.getTime() - new Date(e.started_at).getTime()) / 86_400_000)))} روز مانده`).join(' · ') : 'آزمایشی در جریان نیست',
    ifBad: IF_BAD.experiment, alarm: !ex.length });

  // 8. source channels not read today (Tehran day)
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(now);
  const unread = await q(`select channel from tg_sources where active and (updated_at at time zone 'Asia/Tehran')::date < $1::date order by channel`, [today]);
  rows.push({ title: 'کانال‌هایی که امروز خوانده نشدند', value: unread.length ? fa(unread.length) : 'هیچ', detail: unread.length ? escapeHtml(unread.map((u) => u.channel).join('، ')) : undefined, ifBad: IF_BAD.unread, alarm: unread.length > 2 });
  return rows;
}

export async function runDashboardBuilder(opts: { pool: pg.Pool; log: Logger; dryRun: boolean; outDir?: string; now?: Date; sample?: boolean }) {
  const now = opts.now ?? new Date();
  const rows = await collectRows(opts.pool, now);
  const data = await collectData(opts.pool, now);
  const html = renderDashboard(rows, data, { sample: opts.sample });
  const dir = opts.outDir || process.env.DASHBOARD_OUTPUT_DIR || 'dashboard';
  if (opts.dryRun) { for (const r of rows) opts.log.info(`${r.title}: ${r.value}`); return { html }; }
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'index.html'), html);
  opts.log.info(`wrote ${join(dir, 'index.html')}`);
  return { html };
}
