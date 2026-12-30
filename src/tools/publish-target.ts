// Where posts are published: the test channel or the three real channels.
// Usage: npm run publish:target            shows the current target, checks the channels, lists the queue; changes nothing
//        npm run publish:target -- real    switches to the real channels, only if every check passes
//        npm run publish:target -- test    goes back to the test channel, at once and without checks
// Nothing is ever sent to Telegram by this command. The publisher reads .env on each run, so no restart is needed.
import 'dotenv/config';
import { readFileSync, writeFileSync } from 'node:fs';
import { Bot } from 'grammy';
import { VERTICALS } from '../lib/config.js';
import { closePool, getPool } from '../lib/db.js';
import { charterProblems, checkChannel, currentTarget, switchEnv } from '../lib/publish-target.js';
import { readCharter } from '../lib/scoring.js';

const ENV = '.env';

async function main() {
  const want = process.argv[2];
  if (want !== undefined && want !== 'real' && want !== 'test') throw new Error('usage: npm run publish:target [-- real|test]');
  if (want === 'test') {
    writeFileSync(ENV, switchEnv(readFileSync(ENV, 'utf8'), 'test'));
    console.log('OK: posts go to the TEST channel from now on.');
    return;
  }
  console.log(`current target: ${currentTarget(process.env)}`);
  const charters = VERTICALS.map((v) => readCharter(v));
  const problems = charterProblems(charters);
  for (const p of problems) console.log(`PROBLEM ${p}`);
  let ok = problems.length === 0;
  const { api } = new Bot(process.env.TELEGRAM_BOT_TOKEN ?? '');
  for (const c of charters) {
    if (!/^@[A-Za-z]/.test(c.telegram_chat)) continue;
    const r = await checkChannel(api, c.telegram_chat);
    console.log(`${r.ok ? 'OK     ' : 'PROBLEM'} ${c.slug} ${c.telegram_chat} ${r.note}`);
    ok &&= r.ok;
  }
  const { rows } = await getPool().query(
    `select id, channel_slug, decided_at, fields->>'hook' as hook from tg_drafts where status='approved' order by channel_slug, decided_at`);
  console.log(`approved, waiting for a slot: ${rows.length}`);
  for (const r of rows) console.log(`  #${r.id} ${r.channel_slug} ${new Date(r.decided_at).toISOString().slice(0, 16)}Z ${r.hook}`);
  if (want !== 'real') { console.log(ok ? 'all three channels are ready.' : 'not ready.'); return; }
  if (!ok) throw new Error('NOT switched: fix the PROBLEM lines first. Nothing changed.');
  writeFileSync(ENV, switchEnv(readFileSync(ENV, 'utf8'), 'real'));
  console.log('OK: posts go to the THREE REAL channels from the next slot on. Back to test: npm run publish:target -- test');
}
main().then(closePool, async (e) => { console.error(e instanceof Error ? e.message : e); await closePool(); process.exit(1); });
