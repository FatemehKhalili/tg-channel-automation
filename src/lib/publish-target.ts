// Which channels the publisher posts to: the test channel or the three real ones. Used by tools/publish-target.ts.
import type { Charter } from './scoring.js';

export type Target = 'real' | 'test';
type Env = Record<string, string | undefined>;

/** The same rule as the publisher: an override wins, then PUBLISH_TO_REAL_CHANNELS=yes. */
export function currentTarget(env: Env): Target | 'off' {
  if (env.TELEGRAM_PUBLISH_CHAT_ID) return 'test';
  return env.PUBLISH_TO_REAL_CHANNELS === 'yes' ? 'real' : 'off';
}

/** The .env text for the new target. Every other line stays as it is; the test channel's id is kept for going back. */
export function switchEnv(text: string, target: Target): string {
  const KEYS = ['TELEGRAM_PUBLISH_CHAT_ID', 'TELEGRAM_TEST_CHAT_ID', 'PUBLISH_TO_REAL_CHANNELS'];
  const read = (k: string) => [...text.matchAll(new RegExp(`^${k}=(.*)$`, 'gm'))].at(-1)?.[1]!.trim() ?? '';
  const test = read('TELEGRAM_PUBLISH_CHAT_ID') || read('TELEGRAM_TEST_CHAT_ID');
  if (!test) throw new Error('.env has no test channel (TELEGRAM_PUBLISH_CHAT_ID or TELEGRAM_TEST_CHAT_ID)');
  const rest = text.split(/\r?\n/).filter((l) => !KEYS.some((k) => l.startsWith(`${k}=`))).join('\n').trimEnd();
  return `${rest}\nTELEGRAM_PUBLISH_CHAT_ID=${target === 'test' ? test : ''}\nTELEGRAM_TEST_CHAT_ID=${test}\n`
    + `PUBLISH_TO_REAL_CHANNELS=${target === 'real' ? 'yes' : ''}\n`;
}

/** Mistakes in the charters that would send a post to the wrong place or tag the wrong channel. */
export function charterProblems(charters: Pick<Charter, 'slug' | 'telegram_chat' | 'signature'>[]): string[] {
  const out: string[] = [];
  const seen = new Map<string, string>();
  for (const c of charters) {
    if (!/^@[A-Za-z][A-Za-z0-9_]{4,31}$/.test(c.telegram_chat)) { out.push(`${c.slug}: channel address is not set yet (${c.telegram_chat})`); continue; }
    const key = c.telegram_chat.toLowerCase();
    if (seen.has(key)) out.push(`${c.slug}: same channel as ${seen.get(key)} (${c.telegram_chat})`);
    seen.set(key, c.slug);
    if (c.signature !== c.telegram_chat) out.push(`${c.slug}: the tag under posts is "${c.signature}", not ${c.telegram_chat}`);
  }
  return out;
}

export interface ChatApi {
  getMe(): Promise<{ id: number }>;
  getChat(chat: string): Promise<{ type: string; title?: string }>;
  getChatMember(chat: string, user: number): Promise<{ status: string; can_post_messages?: boolean }>;
}

/** Read only: can the bot post in this channel? Sends nothing. */
export async function checkChannel(api: ChatApi, chat: string): Promise<{ ok: boolean; note: string }> {
  try {
    const me = await api.getMe();
    const c = await api.getChat(chat);
    if (c.type !== 'channel') return { ok: false, note: `is a ${c.type}, not a channel` };
    const m = await api.getChatMember(chat, me.id);
    if (m.status !== 'administrator') return { ok: false, note: `"${c.title}": the bot is not an admin (${m.status})` };
    if (!m.can_post_messages) return { ok: false, note: `"${c.title}": the bot is admin without Post Messages` };
    return { ok: true, note: `"${c.title}": the bot can post` };
  } catch (err) { return { ok: false, note: err instanceof Error ? err.message : String(err) }; }
}
