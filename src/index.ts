import { readFileSync } from 'node:fs';
// Command line entry: tsx src/index.ts agent:<name> [--dry-run] [--channel=<name>] [--limit=N] [--now] [--once]
import 'dotenv/config';
import { createLogger } from './lib/log.js';
import { getPool, closePool } from './lib/db.js';
import { runChannelReader } from './agents/channel-reader.js';
import { runUserReader } from './agents/user-reader.js';
import { runPostFilter } from './agents/post-filter.js';
import { runScorer } from './agents/scorer.js';
import { runPostClassifier } from './agents/post-classifier.js';
import { runFactExtractor } from './agents/fact-extractor.js';
import { runChannelWriter } from './agents/channel-writer.js';
import { runReviewBot } from './agents/review-bot.js';
import { runPublisher } from './agents/publisher.js';
import { runMetricsCollector } from './agents/metrics-collector.js';
import { runReachPredictor } from './agents/reach-predictor.js';
import { runDashboardBuilder } from './agents/dashboard-builder.js';
import { createLlmFromEnv } from './lib/llm.js';

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}

const AGENTS: Record<string, (args: Args) => Promise<void>> = {
  'channel-reader': async (args) => {
    const log = createLogger('channel-reader');
    const res = await runChannelReader({
      dryRun: args.dryRun,
      onlyChannel: args.channel,
      sinceDays: args.sinceDays,
      pool: args.dryRun ? undefined : getPool(),
      log,
    });
    if (args.dryRun) {
      for (const r of res.rows.slice(0, 5)) console.log(JSON.stringify({ ...r, text_raw: r.text_raw?.slice(0, 80) ?? null }));
      if (res.rows.length > 5) console.log(`... ${res.rows.length - 5} more rows not shown`);
    }
  },
  'user-reader': async (args) => {
    const res = await runUserReader({ dryRun: args.dryRun, pool: args.dryRun ? undefined : getPool(), log: createLogger('user-reader') });
    if (args.dryRun) for (const r of res.rows.slice(0, 5)) console.log(JSON.stringify({ ...r, text_raw: r.text_raw?.slice(0, 80) ?? null }));
  },
  'post-filter': async (args) => {
    await runPostFilter({ pool: getPool(), dryRun: args.dryRun, log: createLogger('post-filter'), recheck: args.recheck });
  },
  'scorer': async (args) => {
    const res = await runScorer({ pool: getPool(), dryRun: args.dryRun, log: createLogger('scorer'), select: !args.noSelect });
    for (const [v, list] of Object.entries(res.selected)) {
      for (const s of list) console.log(`${v}\t${s.s}\t${s.postType}\t${s.permalink}`);
    }
  },
  'post-classifier': async (args) => {
    await runPostClassifier({ pool: getPool(), llm: createLlmFromEnv(), dryRun: args.dryRun, log: createLogger('post-classifier') });
  },
  'fact-extractor': async (args) => {
    await runFactExtractor({ pool: getPool(), llm: createLlmFromEnv(), dryRun: args.dryRun, log: createLogger('fact-extractor'), limit: args.limit, only: args.only, sinceDays: args.sinceDays });
  },
  'channel-writer': async (args) => {
    await runChannelWriter({ pool: getPool(), llm: createLlmFromEnv(), dryRun: args.dryRun, log: createLogger('channel-writer'), limit: args.limit, only: args.only });
  },
  'review-bot': async (args) => {
    const log = createLogger('review-bot');
    // without a model the bot still runs: drafts then wait for a person
    let llm; try { llm = createLlmFromEnv(); } catch (err) { log.warn('no model for the automatic review', err); }
    await runReviewBot({ llm, pool: getPool(), token: need('TELEGRAM_BOT_TOKEN'), chatId: need('TELEGRAM_REVIEW_CHAT_ID'), log, once: args.once });
  },
  'publisher': async (args) => {
    await runPublisher({
      pool: getPool(), token: need('TELEGRAM_BOT_TOKEN'), log: createLogger('publisher'), dryRun: args.dryRun,
      now: args.now, overrideChat: process.env.TELEGRAM_PUBLISH_CHAT_ID || undefined,
    });
  },
  'dashboard-builder': async (args) => {
    await runDashboardBuilder({ pool: getPool(), log: createLogger('dashboard-builder'), dryRun: args.dryRun });
  },
  'reach-predictor': async (args) => {
    await runReachPredictor({ pool: getPool(), log: createLogger('reach-predictor'), dryRun: args.dryRun });
  },
  'metrics-collector': async (args) => {
    await runMetricsCollector({ pool: getPool(), log: createLogger('metrics-collector'), dryRun: args.dryRun, token: process.env.TELEGRAM_BOT_TOKEN });
  },
  // Stages 3 and 4 in order, the way the timers will run them on the server.
  'pipeline': async (args) => {
    const pool = getPool();
    await runScorer({ pool, dryRun: args.dryRun, log: createLogger('scorer') });
    const llm = createLlmFromEnv();
    await runPostClassifier({ pool, llm, dryRun: args.dryRun, log: createLogger('post-classifier') });
    await runScorer({ pool, dryRun: args.dryRun, log: createLogger('scorer') });
    await runFactExtractor({ pool, llm, dryRun: args.dryRun, log: createLogger('fact-extractor'), limit: args.limit });
    await runChannelWriter({ pool, llm, dryRun: args.dryRun, log: createLogger('channel-writer'), limit: args.limit });
  },
};

interface Args { agent: string; dryRun: boolean; channel?: string; limit?: number; now: boolean; once: boolean; recheck: boolean; sinceDays?: number; noSelect: boolean; only?: string[] }

function parseArgs(argv: string[]): Args {
  const cmd = argv.find((a) => a.startsWith('agent:'));
  if (!cmd) throw new Error(`usage: agent:<name> [--dry-run] [--channel=<name>]\nagents: ${Object.keys(AGENTS).join(', ')}`);
  const channel = argv.find((a) => a.startsWith('--channel='))?.split('=')[1];
  const limit = argv.find((a) => a.startsWith('--limit='))?.split('=')[1];
  const sinceDays = argv.find((a) => a.startsWith('--since-days='))?.split('=')[1];
  return {
    agent: cmd.slice('agent:'.length), dryRun: argv.includes('--dry-run'), channel,
    limit: limit ? Number(limit) : undefined, now: argv.includes('--now'), once: argv.includes('--once'), recheck: argv.includes('--recheck'),
    sinceDays: sinceDays ? Number(sinceDays) : undefined, noSelect: argv.includes('--no-select'),
    // --only=<file>: one permalink per line; extractor and writer take only those posts
    only: (() => { const f = argv.find((a) => a.startsWith('--only='))?.split('=')[1]; return f ? readFileSync(f, 'utf8').split('\n').map((x) => x.trim()).filter(Boolean) : undefined; })(),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const fn = AGENTS[args.agent];
  if (!fn) throw new Error(`unknown agent "${args.agent}". agents: ${Object.keys(AGENTS).join(', ')}`);
  await fn(args);
}

main().then(closePool, async (err) => {
  console.error(err instanceof Error ? err.message : err);
  await closePool();
  process.exit(1);
});
