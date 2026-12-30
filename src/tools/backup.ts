// Daily backup without pg_dump (the server has no admin rights): every tg_ table to backups/<date>/<table>.json.gz,
// keeping the last seven days. `npm run backup -- --restore=backups/<date>` loads one into an empty database
// that has had `npm run migrate`, then moves each id sequence past the restored rows.
import 'dotenv/config';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { getPool, closePool } from '../lib/db.js';

// parents before children, so a restore satisfies the foreign keys
export const TABLES = ['tg_sources', 'tg_source_posts', 'tg_facts', 'tg_drafts', 'tg_experiments', 'tg_posts', 'tg_post_metrics', 'tg_predictions', 'tg_channel_stats'];
export const KEEP_DAYS = 7;

/** Backup folders (YYYY-MM-DD) to delete so that only the newest `keep` remain. */
export function toPrune(folders: string[], keep = KEEP_DAYS): string[] {
  return folders.filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort().reverse().slice(keep);
}

async function main() {
  const pool = getPool();
  const root = process.env.BACKUP_DIR || 'backups';
  const restore = process.argv.find((a) => a.startsWith('--restore='))?.split('=')[1];
  if (restore) {
    for (const t of TABLES) {
      const rows = JSON.parse(gunzipSync(readFileSync(join(restore, `${t}.json.gz`))).toString('utf8')) as unknown[];
      if (rows.length) await pool.query(`insert into ${t} select * from jsonb_populate_recordset(null::${t}, $1::jsonb)`, [JSON.stringify(rows)]);
      const { rows: seq } = await pool.query(
        `select pg_get_serial_sequence($1, 'id') as s from information_schema.columns where table_name = $1 and column_name = 'id'`, [t]);
      if (seq[0]?.s) await pool.query(`select setval($1, greatest((select coalesce(max(id), 0) from ${t}), 1))`, [seq[0].s]);
      console.log(`${t}: ${rows.length} rows restored`);
    }
  } else {
    const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tehran' }).format(new Date());
    const dir = join(root, day);
    mkdirSync(dir, { recursive: true });
    for (const t of TABLES) {
      const { rows } = await pool.query(`select * from ${t}`);
      writeFileSync(join(dir, `${t}.json.gz`), gzipSync(JSON.stringify(rows)));
      console.log(`${t}: ${rows.length} rows`);
    }
    for (const old of toPrune(readdirSync(root))) rmSync(join(root, old), { recursive: true, force: true });
    console.log(`backup written to ${dir}`);
  }
  await closePool();
}

if (import.meta.url === `file://${process.argv[1]}`) await main();
