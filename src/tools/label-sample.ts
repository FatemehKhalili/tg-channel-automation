// Builds the hand-labelling sheet for the filter accuracy check (section 8):
// up to N posts per active channel, picked at random with a fixed seed, with the
// filter's own decision next to each. Reads the database; writes nothing to it.
// Usage: npm run label:sample -- [--per-channel=20] [--out=labels/labels_200.csv]
import 'dotenv/config';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { getPool, closePool } from '../lib/db.js';
import { readFiltersConfig, runFilters } from '../lib/filters.js';
import { loadPosts } from '../agents/post-filter.js';
import { toCsv } from '../lib/csv.js';

const arg = (k: string, d: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split('=')[1] ?? d;
const perChannel = Number(arg('per-channel', '20'));
const out = arg('out', 'labels/labels_200.csv');

function seeded(seed: number) {
  return () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
}

async function main() {
  const pool = getPool();
  const cfg = readFiltersConfig();
  const posts = await loadPosts(pool, `s.active`);
  const decisions = runFilters(posts, new Set(posts.map((p) => p.id)), cfg);
  const rand = seeded(20261208);
  const byChannel = new Map<string, typeof posts>();
  for (const p of posts) byChannel.set(p.channel, [...(byChannel.get(p.channel) ?? []), p]);
  const picked: typeof posts = [];
  for (const [, list] of [...byChannel].sort(([a], [b]) => a.localeCompare(b))) {
    const shuffled = [...list].sort((a, b) => a.id - b.id).map((p) => ({ p, k: rand() })).sort((a, b) => a.k - b.k).map((x) => x.p);
    picked.push(...shuffled.slice(0, perChannel));
  }
  const rows: (string | number | null)[][] = [[
    'id', 'کانال', 'حوزه', 'متن', 'لینک',
    'تصمیم فیلتر', 'دلیل فیلتر',
    'برچسب من (قبول/رد)', 'نوع پست', 'یادداشت',
  ]];
  for (const p of picked) {
    const d = decisions.get(p.id)!;
    rows.push([p.id, p.channel, p.vertical, p.text ?? '', p.permalink,
      d.pass ? 'قبول' : 'رد', d.pass ? '' : d.reason, '', '', '']);
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, toCsv(rows));
  console.log(`wrote ${picked.length} posts from ${byChannel.size} channels to ${out}`);
}

main().then(closePool, async (e) => { console.error(e instanceof Error ? e.message : e); await closePool(); process.exit(1); });
