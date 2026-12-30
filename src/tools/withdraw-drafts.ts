// Takes drafts out of the review queue: status rejected with a reason, buttons removed from their cards.
// Usage: npm run drafts:withdraw -- --ids=1,2 --reason="..."
//        npm run drafts:withdraw -- --materials [--dry-run]
// --materials: drafts (waiting, or approved and not yet published) whose source post is a study file
// (off_topic.materials in config/filters.json). Nothing is sent to the review group; only the buttons go.
import 'dotenv/config';
import { Bot } from 'grammy';
import { materialReason, readPostTypesConfig } from '../lib/classify.js';
import { closePool, getPool } from '../lib/db.js';
import { readFiltersConfig } from '../lib/filters.js';

async function withdrawMaterials(dryRun: boolean) {
  const pool = getPool();
  const filters = readFiltersConfig();
  const types = readPostTypesConfig();
  const { rows } = await pool.query(
    `select d.id, d.status, d.review_message_id, p.text_raw, p.channel, p.permalink
       from tg_drafts d join tg_facts f on f.id = d.fact_id join tg_source_posts p on p.id = f.source_post_id
      where d.status in ('pending','approved') order by d.id`);
  let n = 0;
  for (const r of rows) {
    const reason = materialReason(r.text_raw, r.channel, types, filters);
    if (!reason) continue;
    n++;
    console.log(`draft #${r.id} (${r.status}) ${r.permalink} ${reason}${dryRun ? ' [dry-run]' : ''}`);
    if (dryRun) continue;
    const u = await pool.query(
      `update tg_drafts set status='rejected', reject_reason=$2, decided_at=now() where id=$1 and status in ('pending','approved')`, [r.id, reason]);
    const chat = process.env.TELEGRAM_REVIEW_CHAT_ID;
    if (u.rowCount && r.status === 'pending' && r.review_message_id && chat && process.env.TELEGRAM_BOT_TOKEN) {
      await new Bot(process.env.TELEGRAM_BOT_TOKEN).api
        .editMessageReplyMarkup(chat, Number(r.review_message_id), { reply_markup: undefined }).catch(() => {});
    }
  }
  console.log(`${n} of ${rows.length} open drafts are study files${dryRun ? ' (dry-run, nothing changed)' : ', withdrawn'}`);
}

async function main() {
  if (process.argv.includes('--materials')) return withdrawMaterials(process.argv.includes('--dry-run'));
  const ids = (process.argv.find((a) => a.startsWith('--ids='))?.slice(6) ?? '').split(',').map(Number).filter(Boolean);
  const reason = process.argv.find((a) => a.startsWith('--reason='))?.slice(9) ?? 'withdrawn';
  if (!ids.length) throw new Error('usage: --ids=1,2 --reason="..."');
  const pool = getPool();
  const bot = new Bot(process.env.TELEGRAM_BOT_TOKEN ?? '');
  const chat = process.env.TELEGRAM_REVIEW_CHAT_ID ?? '';
  const { rows } = await pool.query(
    `update tg_drafts set status='rejected', reject_reason=$2, decided_at=now() where id = any($1) and status='pending' returning id, review_message_id`, [ids, reason]);
  for (const r of rows) {
    if (r.review_message_id && chat) {
      await bot.api.editMessageReplyMarkup(chat, Number(r.review_message_id), { reply_markup: undefined }).catch(() => {});
      await bot.api.sendMessage(chat, `❌ پیش‌نویس ${r.id} کنار گذاشته شد: ${reason}`, { reply_parameters: { message_id: Number(r.review_message_id) } }).catch(() => {});
    }
    console.log(`draft #${r.id} withdrawn`);
  }
  console.log(`${rows.length} of ${ids.length} withdrawn`);
}
main().then(closePool, async (e) => { console.error(e instanceof Error ? e.message : e); await closePool(); process.exit(1); });
