// Applies migrations/NNN_*.sql in order, each in its own transaction, and
// records them in schema_migrations so a second run does nothing.
import 'dotenv/config';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getPool, closePool } from './lib/db.js';
import { createLogger } from './lib/log.js';

const log = createLogger('migrate');

async function main() {
  const dir = join(process.cwd(), 'migrations');
  const files = readdirSync(dir).filter((f) => /^\d{3}_.+\.sql$/.test(f)).sort();
  const pool = getPool();
  await pool.query(`create table if not exists schema_migrations (
    filename text primary key, applied_at timestamptz not null default now())`);
  const done = new Set((await pool.query<{ filename: string }>('select filename from schema_migrations')).rows.map((r) => r.filename));
  log.info(`start: ${files.length} files, ${done.size} already applied`);
  let applied = 0;
  for (const f of files) {
    if (done.has(f)) continue;
    const client = await pool.connect();
    try {
      await client.query('begin');
      await client.query(readFileSync(join(dir, f), 'utf8'));
      await client.query('insert into schema_migrations (filename) values ($1)', [f]);
      await client.query('commit');
      applied++;
      log.info(`applied ${f}`);
    } catch (err) {
      await client.query('rollback');
      log.error(`failed ${f}`, err);
      throw err;
    } finally {
      client.release();
    }
  }
  log.info(`end: applied=${applied}`);
}

main().then(closePool, async () => { await closePool(); process.exit(1); });
