// Human gate (section 11). Runs as a long-lived process: posts each pending draft to the review group as a card
// with three buttons, records the decision, asks for a reason on reject and for the edited text on "edit".
// Since 2026-12-30 (client) the rules decide first (auto-reviewer.ts): the card then shows the result with its reason,
// and its buttons reverse it until the post is published. A draft the rules could not check waits for a person.
// A draft that waits 24 hours expires (12 until 2026-12-30). Buttons are removed after the first click.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Bot, InlineKeyboard, type Context } from 'grammy';
import type pg from 'pg';
import type { LlmClient } from '../lib/llm.js';
import type { Logger } from '../lib/log.js';
import { escapeHtml } from '../lib/render.js';
import { autoReview, readAutoReviewConfig } from './auto-reviewer.js';
import { entitiesToHtml } from '../lib/tg-html.js';

const CHANNEL_NAMES: Record<string, string> = { konkoor: 'کنکور', nahaei: 'نهایی', tizhooshan: 'تیزهوشان' };
const EXPIRE_HOURS = 24;
const LOW_CONFIDENCE = 0.6;
const RULE = '──────────';

const fa = (n: number | string) => String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]!);

export interface CardRow {
  id: number; channel_slug: string; post_type: string; confidence: string | null;
  predicted_views: number | null; rendered: string; permalink: string;
  auto_decision?: string | null; auto_reason?: string | null; auto_attempts?: number;
}

export function cardText(d: CardRow): string {
  const conf = d.confidence === null ? '—' : fa(Number(d.confidence).toFixed(2)).replace('.', '٫');
  const warn = d.confidence !== null && Number(d.confidence) < LOW_CONFIDENCE ? '⚠️ اطمینان پایین · ' : '';
  return [
    `پیش‌نویس ${fa(d.id)} · کانال ${CHANNEL_NAMES[d.channel_slug] ?? d.channel_slug} · نوع ${escapeHtml(d.post_type)}`,
    `${warn}پیش‌بینی بازدید: ${d.predicted_views === null ? 'داده کافی نیست' : fa(d.predicted_views.toLocaleString('en-US')).replace(/,/g, '٬')} · اطمینان مدل: ${conf}`,
    `منبع: ${escapeHtml(d.permalink.replace(/^https?:\/\//, ''))}`,
    ...autoLine(d),
    RULE, d.rendered, RULE,
  ].join('\n');
}

function autoLine(d: CardRow): string[] {
  if (d.auto_decision === 'approved') return ['نتیجهٔ خودکار: ✅ تأیید شد'];
  if (d.auto_decision === 'rejected') return [`نتیجهٔ خودکار: ❌ رد شد. دلیل: ${escapeHtml(d.auto_reason ?? '')}`];
  if (d.auto_attempts) return ['نتیجهٔ خودکار: ⚠️ بررسی انجام نشد؛ خودتان تأیید یا رد کنید'];
  return [];
}

/** Buttons under a card; after an automatic decision only the ones that change it. */
export function keyboardFor(id: number, auto?: string | null): InlineKeyboard {
  if (auto === 'approved') return new InlineKeyboard().text('❌ رد شود', `r:${id}`).text('✏️ ویرایش', `e:${id}`);
  if (auto === 'rejected') return new InlineKeyboard().text('✅ تأیید شود', `a:${id}`).text('✏️ تأیید با ویرایش', `e:${id}`);
  return keyboard(id);
}

export const keyboard = (id: number) => new InlineKeyboard()
  .text('✅ تأیید', `a:${id}`).text('❌ رد', `r:${id}`).text('✏️ تأیید با ویرایش', `e:${id}`);

const REASON_PROMPT = 'دلیل رد پیش‌نویس #';
const EDIT_PROMPT = 'متن اصلاح‌شدهٔ پیش‌نویس #';

export async function expireOld(pool: pg.Pool): Promise<number> {
  const { rowCount } = await pool.query(
    `update tg_drafts set status='expired', decided_at=now()
      where status='pending' and created_at < now() - ($1 || ' hours')::interval`, [String(EXPIRE_HOURS)]);
  return rowCount ?? 0;
}

/**
 * Posts a card for every draft that has none yet. With `autoAttempts` set (automatic mode), a pending draft
 * gets its card only once the automatic review has failed on it that many times.
 */
export async function postNewCards(pool: pg.Pool, bot: Pick<Bot, 'api'>, chatId: string, log: Logger, autoAttempts: number | null = null): Promise<number> {
  const { rows } = await pool.query<CardRow>(
    `select d.id, d.channel_slug, d.post_type, d.confidence, d.predicted_views, d.rendered, p.permalink,
            d.auto_decision, d.auto_reason, d.auto_attempts
       from tg_drafts d join tg_facts f on f.id = d.fact_id join tg_source_posts p on p.id = f.source_post_id
      where d.review_message_id is null
        and ((d.status='pending' and ($1::int is null or d.auto_attempts >= $1))
             or (d.review_mode='auto' and d.status in ('approved','rejected')))
        -- wait for the reach predictor (it runs right after the writer), at most ten minutes
        and (exists (select 1 from tg_predictions x where x.draft_id = d.id) or d.created_at < now() - interval '10 minutes')
      order by d.created_at`, [autoAttempts]);
  for (const d of rows) {
    const msg = await bot.api.sendMessage(chatId, cardText({ ...d, id: Number(d.id) }), {
      parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: keyboardFor(Number(d.id), d.auto_decision),
    });
    await pool.query(`update tg_drafts set review_message_id=$2 where id=$1`, [d.id, msg.message_id]);
    log.info(`card for draft #${d.id} posted`);
  }
  return rows.length;
}

async function closeCard(ctx: Context, label: string) {
  const msg = ctx.callbackQuery?.message;
  if (!msg) return;
  await ctx.api.editMessageReplyMarkup(msg.chat.id, msg.message_id, { reply_markup: undefined }).catch(() => {});
  await ctx.reply(label, { reply_parameters: { message_id: msg.message_id } }).catch(() => {});
}

// A person decides on a pending draft, or reverses an automatic decision that is not published yet.
/** Approve, optionally with the person's own text. False when the draft is no longer open to it. */
export async function approveDraft(pool: pg.Pool, id: number, edit: string | null = null): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update tg_drafts set status='approved', human_edit=coalesce($2, human_edit), reject_reason=null, review_mode='human', decided_at=now()
      where id=$1 and (status='pending' or (status='rejected' and review_mode='auto'))`, [id, edit]);
  return Boolean(rowCount);
}

export async function rejectDraft(pool: pg.Pool, id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update tg_drafts set status='rejected', review_mode='human', decided_at=now()
      where id=$1 and (status='pending' or (status='approved' and review_mode='auto'))`, [id]);
  return Boolean(rowCount);
}

/** Someone wants to edit: an automatically approved draft is taken off the publishing queue until their text arrives. */
export async function startEdit(pool: pg.Pool, id: number): Promise<boolean> {
  const { rowCount } = await pool.query(
    `update tg_drafts set status=case when status='approved' then 'pending' else status end,
            review_mode=case when status='rejected' then review_mode else 'human' end
      where id=$1 and (status='pending' or (review_mode='auto' and status in ('approved','rejected')))`, [id]);
  return Boolean(rowCount);
}

export function createReviewBot(opts: { pool: pg.Pool; token: string; chatId: string; log: Logger }) {
  const { pool, log, chatId } = opts;
  const bot = new Bot(opts.token);
  const who = (ctx: Context) => ctx.from?.username ? `@${ctx.from.username}` : ctx.from?.first_name ?? '?';

  bot.on('callback_query:data', async (ctx) => {
    const m = /^([are]):(\d+)$/.exec(ctx.callbackQuery.data);
    if (!m || String(ctx.callbackQuery.message?.chat.id) !== String(chatId)) return ctx.answerCallbackQuery();
    const [, action, idStr] = m; const id = Number(idStr);
    const done = async () => {
      const { rows } = await pool.query(`select status from tg_drafts where id=$1`, [id]);
      return ctx.answerCallbackQuery({ text: rows[0]?.status === 'published' ? 'این پست منتشر شده و دیگر برنمی‌گردد.' : 'این پیش‌نویس قبلاً تعیین تکلیف شده.' });
    };
    if (action === 'a') {
      if (!await approveDraft(pool, id)) return done();
      await ctx.answerCallbackQuery({ text: 'تأیید شد' });
      await closeCard(ctx, `✅ تأیید شد (${who(ctx)})`);
      log.info(`draft #${id} approved by ${who(ctx)}`);
    } else if (action === 'r') {
      if (!await rejectDraft(pool, id)) return done();
      await ctx.answerCallbackQuery({ text: 'رد شد' });
      await closeCard(ctx, `❌ رد شد (${who(ctx)})`);
      await ctx.reply(`${REASON_PROMPT}${id}؟ در پاسخ به همین پیام بنویسید.`, { reply_markup: { force_reply: true, selective: true } });
      log.info(`draft #${id} rejected by ${who(ctx)}`);
    } else {
      if (!await startEdit(pool, id)) return done();
      await ctx.answerCallbackQuery();
      await closeCard(ctx, `✏️ منتظر متن اصلاح‌شده (${who(ctx)})`);
      await ctx.reply(`${EDIT_PROMPT}${id} را در پاسخ به همین پیام بفرستید.`, { reply_markup: { force_reply: true, selective: true } });
    }
  });

  bot.on('message:text', async (ctx) => {
    const replied = ctx.message.reply_to_message;
    if (!replied?.text || replied.from?.id !== ctx.me.id || String(ctx.chat.id) !== String(chatId)) return;
    const reason = new RegExp(`^${REASON_PROMPT}(\\d+)`).exec(replied.text);
    const edit = new RegExp(`^${EDIT_PROMPT}(\\d+)`).exec(replied.text);
    if (reason) {
      await pool.query(`update tg_drafts set reject_reason=$2 where id=$1 and status='rejected'`, [Number(reason[1]), ctx.message.text]);
      await ctx.reply('دلیل ثبت شد.', { reply_parameters: { message_id: ctx.message.message_id } });
    } else if (edit) {
      const id = Number(edit[1]);
      const html = cardBodyOnly(entitiesToHtml(ctx.message.text, ctx.message.entities as never));
      const ok = await approveDraft(pool, id, html);
      await ctx.reply(ok ? '✅ متن اصلاح‌شده ثبت و تأیید شد.' : 'این پیش‌نویس دیگر در صف نیست.',
        { reply_parameters: { message_id: ctx.message.message_id } });
      if (ok) log.info(`draft #${id} approved with edit by ${who(ctx)}`);
    }
  });

  bot.catch((err) => log.error('bot error', err.error));
  return bot;
}

/** A hash of the code and settings; the running bot compares it each minute to notice an update. */
export function codeVersion(root = process.env.PROJECT_ROOT ?? process.cwd()): string {
  const files: string[] = [];
  const walk = (p: string) => {
    let st; try { st = statSync(p); } catch { return; }
    if (st.isDirectory()) for (const f of readdirSync(p).sort()) walk(join(p, f)); else files.push(p);
  };
  for (const top of ['src', 'config', 'channels', 'prompts', 'package.json']) walk(join(root, top));
  const h = createHash('sha1');
  for (const f of files) { h.update(f); h.update(readFileSync(f)); }
  return h.digest('hex');
}

/** Runs the bot and, every minute, expires old drafts and posts new cards. */
export async function runReviewBot(opts: { pool: pg.Pool; token: string; chatId: string; log: Logger; once?: boolean; llm?: LlmClient }) {
  const { pool, log, chatId } = opts;
  const bot = createReviewBot(opts);
  // a model check can take longer than a minute, so ticks never overlap
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const expired = await expireOld(pool);
      if (expired) log.info(`${expired} drafts expired`);
      const cfg = readAutoReviewConfig();
      const auto = cfg.mode === 'auto';
      if (auto) await autoReview({ pool, llm: opts.llm, log, cfg });
      await postNewCards(pool, bot, chatId, log, auto ? cfg.model_attempts : null);
    } catch (err) { log.error('tick failed', err); } finally { busy = false; }
  };
  await tick();
  if (opts.once) return;
  // The server does not allow stopping a process with a signal, so after a code update the bot stops itself:
  // each minute it compares the code with the version it started on, exits cleanly if they differ, and the
  // */5 cron line starts it again on the new code.
  const started = codeVersion();
  let updated = false;
  const stop = () => { clearInterval(timer); void bot.stop(); };
  const timer = setInterval(() => {
    if (codeVersion() !== started) { updated = true; log.info('code updated; stopping so cron starts the new version'); stop(); return; }
    void tick();
  }, 60_000);
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  log.info('listening for decisions (Ctrl+C to stop)');
  await bot.start({ allowed_updates: ['callback_query', 'message'] });
  if (updated) log.info('stopped for the update');
}

/** If a reviewer pastes back the whole card, keep only the post between the rules: the header never reaches a channel. */
export function cardBodyOnly(text: string): string {
  const parts = text.split(RULE);
  const body = parts.length >= 3 ? parts[1]! : text;
  return body.split('\n')
    .filter((l) => !/^\s*(پیش‌نویس [۰-۹\d]+ · کانال|(⚠️ اطمینان پایین · )?پیش‌بینی بازدید:|نتیجهٔ خودکار:|منبع\s*:)/.test(l))
    .join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

