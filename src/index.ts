// Command line entry: tsx src/index.ts agent:<name> [--dry-run] [--channel=<name>]
import 'dotenv/config';
import { createLogger } from './lib/log.js';
import { getPool, closePool } from './lib/db.js';
import { runChannelReader } from './agents/channel-reader.js';
import { runPostFilter } from './agents/post-filter.js';

const AGENTS: Record<string, (args: Args) => Promise<void>> = {
  'channel-reader': async (args) => {
    const log = createLogger('channel-reader');
    const res = await runChannelReader({
      dryRun: args.dryRun,
      onlyChannel: args.channel,
      pool: args.dryRun ? undefined : getPool(),
      log,
    });
    if (args.dryRun) {
      for (const r of res.rows.slice(0, 5)) console.log(JSON.stringify({ ...r, text_raw: r.text_raw?.slice(0, 80) ?? null }));
      if (res.rows.length > 5) console.log(`... ${res.rows.length - 5} more rows not shown`);
    }
  },
  'post-filter': async (args) => {
    await runPostFilter({ pool: getPool(), dryRun: args.dryRun, log: createLogger('post-filter') });
  },
};

interface Args { agent: string; dryRun: boolean; channel?: string }

function parseArgs(argv: string[]): Args {
  const cmd = argv.find((a) => a.startsWith('agent:'));
  if (!cmd) throw new Error(`usage: agent:<name> [--dry-run] [--channel=<name>]\nagents: ${Object.keys(AGENTS).join(', ')}`);
  const channel = argv.find((a) => a.startsWith('--channel='))?.split('=')[1];
  return { agent: cmd.slice('agent:'.length), dryRun: argv.includes('--dry-run'), channel };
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
