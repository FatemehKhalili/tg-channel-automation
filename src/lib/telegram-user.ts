// Telegram client API (MTProto) with a user account, for the few channels the client allowed as an
// exception (config/user_channels.json). Secrets: TG_API_ID and TG_API_HASH in .env, the login session
// in a file outside the repository's tracked files (secrets/, mode 600). None of them is ever logged.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TelegramClient } from 'telegram';
import { StringSession } from 'telegram/sessions/index.js';
import { Logger, LogLevel } from 'telegram/extensions/Logger.js';

export interface UserChannelsConfig { channels: string[]; first_run_posts: number; max_posts_per_run: number; pause_seconds: [number, number] }

export function readUserChannels(path = join(process.env.PROJECT_ROOT ?? process.cwd(), 'config', 'user_channels.json')): UserChannelsConfig {
  return JSON.parse(readFileSync(path, 'utf8')) as UserChannelsConfig;
}

export function sessionPath(env = process.env): string {
  return env.TG_SESSION_FILE || join(process.env.PROJECT_ROOT ?? process.cwd(), 'secrets', 'tg-user.session');
}

/** Why the user reader cannot run, or null when an account is configured. */
export function notConfiguredReason(env = process.env): string | null {
  if (!env.TG_API_ID || !env.TG_API_HASH) return 'TG_API_ID / TG_API_HASH not set in .env';
  if (!/^\d+$/.test(env.TG_API_ID)) return 'TG_API_ID is not a number';
  if (!existsSync(sessionPath(env))) return 'no login session yet (run npm run tg:login)';
  return null;
}

export function makeClient(session: string): TelegramClient {
  return new TelegramClient(new StringSession(session), Number(process.env.TG_API_ID), process.env.TG_API_HASH!, {
    connectionRetries: 3,
    baseLogger: new Logger(LogLevel.NONE),
    deviceModel: 'tg-channel-automation',
    appVersion: '1.0',
  });
}
