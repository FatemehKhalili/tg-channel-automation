// Takes drafts out of the review queue: status rejected with a reason, buttons removed from their cards.
// Usage: npm run drafts:withdraw -- --ids=1,2 --reason="..."
import 'dotenv/config';
import { Bot } from 'grammy';
import { closePool, getPool } from '../lib/db.js';

async function main() {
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
