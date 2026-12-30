import { describe, expect, it } from 'vitest';
import { parse } from 'dotenv';
import { withSignature } from '../../src/agents/publisher.js';
import { charterProblems, checkChannel, currentTarget, switchEnv, type ChatApi } from '../../src/lib/publish-target.js';

const ENV = 'DATABASE_URL=postgres://a=b\nTELEGRAM_PUBLISH_CHAT_ID=-1001\nPUBLISH_TO_REAL_CHANNELS=\n# note\nDASHBOARD_OUTPUT_DIR=/srv/x';

describe('switching .env', () => {
  it('goes to the real channels and back, keeping everything else', () => {
    const real = switchEnv(ENV, 'real');
    expect(currentTarget(parse(real))).toBe('real');
    expect(parse(real)).toMatchObject({ DATABASE_URL: 'postgres://a=b', TELEGRAM_TEST_CHAT_ID: '-1001', DASHBOARD_OUTPUT_DIR: '/srv/x' });
    expect(real).toContain('# note');
    const back = switchEnv(switchEnv(real, 'real'), 'test');
    expect(currentTarget(parse(back))).toBe('test');
    expect(parse(back)).toMatchObject({ TELEGRAM_PUBLISH_CHAT_ID: '-1001', PUBLISH_TO_REAL_CHANNELS: '' });
  });
  it('refuses when there would be no way back', () => { expect(() => switchEnv('A=1\n', 'real')).toThrow(/test channel/); });
});

describe('charter checks', () => {
  const c = (slug: string, chat: string, signature = chat) => ({ slug, telegram_chat: chat, signature }) as never;
  it('finds a placeholder, a shared channel and a wrong tag', () => {
    expect(charterProblems([c('nahaei', '@abcde_n'), c('konkoor', '@abcde_k'), c('tizhooshan', '@abcde_t')])).toEqual([]);
    expect(charterProblems([c('nahaei', '@نام_کانال_خودمان')])).toHaveLength(1);
    expect(charterProblems([c('nahaei', '@abcde'), c('konkoor', '@ABCDE')])[0]).toContain('same channel');
    expect(charterProblems([c('nahaei', '@abcde', '@other')])[0]).toContain('tag');
  });
});

describe('channel check', () => {
  const api = (type: string, m: object): ChatApi => ({ getMe: async () => ({ id: 1 }), getChat: async () => ({ type, title: 't' }), getChatMember: async () => m as never });
  it('passes only an admin that may post', async () => {
    expect((await checkChannel(api('channel', { status: 'administrator', can_post_messages: true }), '@x')).ok).toBe(true);
    expect((await checkChannel(api('channel', { status: 'administrator' }), '@x')).ok).toBe(false);
    expect((await checkChannel(api('channel', { status: 'left' }), '@x')).ok).toBe(false);
    expect((await checkChannel(api('supergroup', { status: 'administrator', can_post_messages: true }), '@x')).ok).toBe(false);
  });
});

describe('older drafts get the channel tag', () => {
  it('swaps the brand name for the handle', () => {
    expect(withSignature('متن.\n\nنخبگان جوان | کنکور', '@abc_konkur')).toBe('متن.\n\n@abc_konkur');
    expect(withSignature('متن.\n\nنخبگان جوان | نهایی', 'نخبگان جوان | نهایی')).toBe('متن.\n\nنخبگان جوان | نهایی');
  });
});
