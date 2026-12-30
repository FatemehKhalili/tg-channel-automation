// Everything the dashboard's charts and tables show, read from the database once and written into the page as
// JSON. Only stored values and plain counts: what is not known stays null, and the page says «هنوز داده‌ای نیست».
import type pg from 'pg';
import { VERTICALS, type Vertical } from './config.js';
import { finalScore, readCharter, readScoringConfig } from './scoring.js';

/** How far back posts, and unpublished drafts, go. */
export const POST_DAYS = 90;
export const DRAFT_DAYS = 14;
const DAY_MS = 86_400_000;
const TEHRAN_OFFSET_MS = 3.5 * 3_600_000; // no daylight saving since 2022

export interface SourceInfo {
  channel: string; url: string; text: string | null; postedAt: string; views: number; reactions: number;
  /** views against the usual (median) views of that channel */
  lift: number | null; e: number | null; r: number | null; score: number | null;
}
export interface ItemInfo {
  draft: number; channel: Vertical; type: string; title: string; text: string; status: string;
  createdAt: string; decidedAt: string | null; decidedBy: 'auto' | 'human' | null; reversed: boolean;
  reason: string | null; confidence: number | null; predicted: number | null; source: SourceInfo;
  /** expected publishing time of an approved draft */
  slot: string | null;
}
export interface PostInfo extends ItemInfo {
  url: string | null; test: boolean; publishedAt: string;
  views: number | null; reactions: number | null; readAt: string | null; v24: number | null; v72: number | null;
  /** [hours after publishing, views, reactions], one entry per change */
  curve: [number, number, number][];
}
export interface DashboardData {
  builtAt: string; live: boolean;
  channels: { slug: Vertical; name: string; handle: string; slots: string[] }[];
  members: { channel: string; day: string; count: number }[];
  posts: PostInfo[]; drafts: ItemInfo[];
  sources: { channel: string; vertical: string; active: boolean; subscribers: number | null; readAt: string | null;
    median: number | null; read: number; rejected: number; chosen: number; drafts: number; published: number; ownViews: number | null }[];
  /** source posts per Tehran day and topic */
  intake: { day: string; vertical: string; read: number; rejected: number; chosen: number }[];
  rejects: { vertical: string; reason: string; day: string; n: number }[];
}

export const CHANNEL_NAMES: Record<Vertical, string> = { nahaei: 'نهایی', konkoor: 'کنکور', tizhooshan: 'تیزهوشان' };

const plain = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
const num = (x: unknown): number | null => (x === null || x === undefined ? null : Number(x));
const iso = (x: unknown): string | null => (x ? new Date(x as string).toISOString() : null);

/** The next n publishing times of a charter after `now`, leaving out a slot of today that already has a post. */
export function nextSlots(slots: string[], now: Date, n: number, lastPublished: Date | null): Date[] {
  const local = new Date(now.getTime() + TEHRAN_OFFSET_MS);
  const midnight = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - TEHRAN_OFFSET_MS;
  const out: Date[] = [];
  for (let day = 0; out.length < n && day < 60; day++) {
    for (const s of [...slots].sort()) {
      const [h, m] = s.split(':').map(Number) as [number, number];
      const t = midnight + day * DAY_MS + (h * 60 + m) * 60_000;
      // the publisher still uses a slot up to 90 minutes late
      if (t + 90 * 60_000 < now.getTime() || (lastPublished && lastPublished.getTime() >= t)) continue;
      if (out.length < n) out.push(new Date(t));
    }
    if (!slots.length) break;
  }
  return out;
}

/** The kind of a stored reject reason, without the word or link it carries. */
export function rejectKind(reason: string | null): string {
  if (!reason) return 'other';
  const [a, b] = reason.split(':');
  if (a === 'ad' || (a === 'type' && b === 'ad')) return 'ad';
  if (a === 'duplicate') return 'duplicate';
  return a === 'off_topic' && b ? b : 'other';
}

export async function collectData(pool: pg.Pool, now: Date): Promise<DashboardData> {
  const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;
  const at = now.toISOString();
  const cfg = readScoringConfig();
  const charters = VERTICALS.map((s) => readCharter(s));
  const realChats = new Set(charters.map((c) => c.telegram_chat.toLowerCase()));

  // the usual views of a source channel: median of its last posts, as the score uses it
  const medians = new Map((await q(
    `select channel, percentile_cont(0.5) within group (order by views) as med from (
       select channel, views, row_number() over (partition by channel order by posted_at desc) as rn
         from tg_source_posts where posted_at < $1::timestamptz - interval '24 hours') x
      where rn <= $2 group by channel having count(*) >= $3`, [at, cfg.engagement.median_window_posts, cfg.engagement.min_history_posts]))
    .map((r) => [r.channel as string, Number(r.med)]));

  const columns = `d.id as draft_id, d.channel_slug, d.post_type, d.fields->>'hook' as hook, coalesce(d.human_edit, d.rendered) as text, d.status,
    d.created_at, d.decided_at, d.review_mode, d.auto_decision, d.auto_reason, d.reject_reason, d.confidence, d.predicted_views,
    s.channel as src_channel, s.permalink, s.text_raw, s.posted_at, s.views as src_views, s.reactions as src_reactions, s.e_score, s.r_score`;
  const joins = `join tg_facts f on f.id = d.fact_id join tg_source_posts s on s.id = f.source_post_id`;
  const item = (r: Record<string, unknown>): ItemInfo => {
    const med = medians.get(r.src_channel as string);
    const e = num(r.e_score); const rel = num(r.r_score);
    const text = plain(r.text as string);
    const reason = (r.reject_reason as string | null)?.replace(/^auto: /, '') ?? null;
    return {
      draft: Number(r.draft_id), channel: r.channel_slug as Vertical, type: r.post_type as string,
      title: (r.hook as string | null)?.trim() || text.split('\n')[0]!, text, status: r.status as string,
      createdAt: iso(r.created_at)!, decidedAt: iso(r.decided_at),
      decidedBy: (r.review_mode as 'auto' | 'human' | null) ?? (r.decided_at && r.status !== 'expired' ? 'human' : null),
      reversed: r.auto_decision !== null && r.review_mode === 'human',
      reason: r.status === 'rejected' || r.status === 'blocked' ? reason : null,
      confidence: num(r.confidence), predicted: num(r.predicted_views), slot: null,
      source: {
        channel: r.src_channel as string, url: r.permalink as string, text: (r.text_raw as string | null)?.slice(0, 400) ?? null,
        postedAt: iso(r.posted_at)!, views: Number(r.src_views), reactions: Number(r.src_reactions),
        lift: med ? Math.round((Number(r.src_views) / med) * 100) / 100 : null,
        e, r: rel, score: e !== null && rel !== null ? finalScore(e, rel, cfg.selection) : null,
      },
    };
  };

  const curves = new Map<number, [number, number, number][]>();
  for (const m of await q(
    `select m.post_id, extract(epoch from m.measured_at - p.published_at) / 3600 as h, m.views, m.reactions
       from tg_post_metrics m join tg_posts p on p.id = m.post_id
      where p.published_at > $1::timestamptz - make_interval(days => $2) order by m.post_id, m.measured_at`, [at, POST_DAYS])) {
    const k = Number(m.post_id);
    curves.set(k, [...(curves.get(k) ?? []), [Math.round(Number(m.h) * 10) / 10, m.views, m.reactions]]);
  }
  const posts: PostInfo[] = (await q(
    `select ${columns}, p.id as post_id, p.chat, p.tg_message_id, p.published_at, p.views_24h, p.views_72h, p.views_now, p.reactions_now, p.metrics_at
       from tg_posts p join tg_drafts d on d.id = p.draft_id ${joins}
      where p.published_at > $1::timestamptz - make_interval(days => $2) order by p.published_at desc`, [at, POST_DAYS])).map((r) => ({
    ...item(r),
    url: String(r.chat ?? '').startsWith('@') ? `https://t.me/${String(r.chat).slice(1)}/${r.tg_message_id}` : null,
    test: !realChats.has(String(r.chat ?? '').toLowerCase()),
    publishedAt: iso(r.published_at)!, v24: num(r.views_24h), v72: num(r.views_72h),
    // posts older than the reader's window have only the two stored numbers
    views: num(r.views_now) ?? num(r.views_72h) ?? num(r.views_24h), reactions: num(r.reactions_now), readAt: iso(r.metrics_at),
    curve: curves.get(Number(r.post_id)) ?? [],
  }));

  const drafts = (await q(
    `select ${columns} from tg_drafts d ${joins}
      where d.status <> 'published' and (d.status in ('approved','pending') or d.created_at > $1::timestamptz - make_interval(days => $2))
      order by d.decided_at nulls last, d.id`, [at, DRAFT_DAYS])).map(item);
  for (const c of charters) {
    const queue = drafts.filter((d) => d.channel === c.slug && d.status === 'approved');
    const [last] = await q(`select max(published_at) as t from tg_posts where channel_slug = $1`, [c.slug]);
    nextSlots(c.publish_slots, now, queue.length, last?.t ? new Date(last.t) : null).forEach((t, i) => { queue[i]!.slot = t.toISOString(); });
  }

  const sources = (await q(
    `select s.channel, s.vertical, s.active, s.subscribers, (select max(fetched_at) from tg_source_posts x where x.channel = s.channel) as read_at,
            count(p.id)::int as read, count(*) filter (where p.status = 'rejected')::int as rejected,
            count(*) filter (where p.status in ('selected','used'))::int as chosen
       from tg_sources s left join tg_source_posts p on p.channel = s.channel and p.posted_at > $1::timestamptz - interval '30 days'
      group by s.channel order by s.vertical, s.channel`, [at]));
  const used = new Map((await q(
    `select s.channel, count(distinct d.id)::int as drafts, count(distinct p.id)::int as published, avg(p.views_24h)::float as own_views
       from tg_drafts d ${joins} left join tg_posts p on p.draft_id = d.id and lower(p.chat) = any($2)
      where d.created_at > $1::timestamptz - interval '30 days' group by s.channel`, [at, [...realChats]])).map((r) => [r.channel as string, r]));

  const tehranDay = (col: string) => `to_char(${col} at time zone 'Asia/Tehran', 'YYYY-MM-DD')`;
  return {
    builtAt: at, live: process.env.PUBLISH_TO_REAL_CHANNELS === 'yes' && !process.env.TELEGRAM_PUBLISH_CHAT_ID,
    channels: charters.map((c) => ({ slug: c.slug, name: CHANNEL_NAMES[c.slug], handle: c.telegram_chat, slots: [...c.publish_slots].sort() })),
    members: (await q(
      `select channel_slug, to_char(measured_on, 'YYYY-MM-DD') as day, member_count from tg_channel_stats
        where measured_on > $1::timestamptz::date - $2::int order by measured_on`, [at, POST_DAYS]))
      .map((r) => ({ channel: r.channel_slug, day: r.day, count: r.member_count })),
    posts, drafts,
    sources: sources.map((s) => ({
      channel: s.channel, vertical: s.vertical, active: s.active, subscribers: s.subscribers, readAt: iso(s.read_at),
      median: medians.has(s.channel) ? Math.round(medians.get(s.channel)!) : null, read: s.read, rejected: s.rejected, chosen: s.chosen,
      drafts: used.get(s.channel)?.drafts ?? 0, published: used.get(s.channel)?.published ?? 0,
      ownViews: used.get(s.channel)?.own_views == null ? null : Math.round(used.get(s.channel)!.own_views),
    })),
    intake: await q(
      `select ${tehranDay('p.posted_at')} as day, s.vertical, count(*)::int as read, count(*) filter (where p.status = 'rejected')::int as rejected,
              count(*) filter (where p.status in ('selected','used'))::int as chosen
         from tg_source_posts p join tg_sources s on s.channel = p.channel
        where p.posted_at > $1::timestamptz - make_interval(days => $2) group by 1, 2 order by 1`, [at, POST_DAYS]),
    rejects: await collectRejects(q, tehranDay, at),
  };
}

async function collectRejects(q: (sql: string, p: unknown[]) => Promise<Record<string, unknown>[]>, tehranDay: (c: string) => string, at: string) {
  const sums = new Map<string, DashboardData['rejects'][number]>();
  // the reason's first two parts are enough for its kind, and keep the row count small
  for (const r of await q(
    `select ${tehranDay('p.posted_at')} as day, s.vertical, split_part(p.reject_reason, ':', 1) || ':' || split_part(p.reject_reason, ':', 2) as reason, count(*)::int as n
       from tg_source_posts p join tg_sources s on s.channel = p.channel
      where p.status = 'rejected' and p.posted_at > $1::timestamptz - make_interval(days => $2) group by 1, 2, 3`, [at, POST_DAYS])) {
    const reason = rejectKind(r.reason as string | null);
    const key = `${r.day}|${r.vertical}|${reason}`;
    const old = sums.get(key);
    if (old) old.n += r.n as number; else sums.set(key, { day: r.day as string, vertical: r.vertical as string, reason, n: r.n as number });
  }
  return [...sums.values()];
}
