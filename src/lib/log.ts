// Logs to stdout (journald picks it up) and appends a copy to logs/<agent>.log.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 } as const;
type Level = keyof typeof LEVELS;

const SECRET_KEYS = ['TELEGRAM_BOT_TOKEN', 'MODEL_API_KEY', 'DATABASE_URL'];

function redact(s: string): string {
  let out = s;
  for (const k of SECRET_KEYS) {
    const v = process.env[k];
    if (v && v.length > 4) out = out.split(v).join(`[${k}]`);
  }
  return out;
}

export function createLogger(agent: string) {
  const min = LEVELS[(process.env.LOG_LEVEL as Level) ?? 'info'] ?? LEVELS.info;
  const dir = process.env.LOG_DIR ?? 'logs';
  let fileOk = true;
  try { mkdirSync(dir, { recursive: true }); } catch { fileOk = false; }

  function write(level: Level, msg: string, extra?: unknown) {
    if (LEVELS[level] < min) return;
    const detail = extra instanceof Error ? `${extra.message}\n${extra.stack ?? ''}`
      : extra !== undefined ? JSON.stringify(extra) : '';
    const line = redact(`${new Date().toISOString()} ${level.toUpperCase()} [${agent}] ${msg}${detail ? ' ' + detail : ''}`);
    (level === 'error' || level === 'warn' ? console.error : console.log)(line);
    if (fileOk) {
      try { appendFileSync(join(dir, `${agent}.log`), line + '\n'); } catch { fileOk = false; }
    }
  }

  return {
    debug: (m: string, e?: unknown) => write('debug', m, e),
    info: (m: string, e?: unknown) => write('info', m, e),
    warn: (m: string, e?: unknown) => write('warn', m, e),
    error: (m: string, e?: unknown) => write('error', m, e),
  };
}
export type Logger = ReturnType<typeof createLogger>;
