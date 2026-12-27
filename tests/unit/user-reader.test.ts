import { describe, it, expect } from 'vitest';
import { messageToRow } from '../../src/agents/user-reader.js';
import { notConfiguredReason, readUserChannels } from '../../src/lib/telegram-user.js';

describe('user reader (client exception, 2026-12-27)', () => {
  it('maps a channel message to the same row shape as the web reader', () => {
    const r = messageToRow('konkur_in', 'konkoor', { id: 812, message: 'زمان ثبت‌نام کنکور ۱۴۰۶ اعلام شد', date: 1766822400, views: 5300, postAuthor: undefined, reactions: { results: [{ count: 3 }, { count: 4 }] } }, new Date('2026-12-27T10:00:00Z'));
    expect(r).toMatchObject({ permalink: 'https://t.me/konkur_in/812', post_id: 812, has_text: true, views: 5300, reactions: 7, posted_at: '2025-12-27T08:00:00.000Z', status: 'new' });
  });
  it('a media post without text has has_text false', () => {
    expect(messageToRow('Mrkonkori', 'konkoor', { id: 5, message: '', date: 1766822400, views: undefined, postAuthor: undefined }, new Date()).has_text).toBe(false);
  });
  it('stays off until an account is configured', () => {
    expect(notConfiguredReason({})).toMatch(/TG_API_ID/);
    expect(notConfiguredReason({ TG_API_ID: '123', TG_API_HASH: 'x', TG_SESSION_FILE: '/nonexistent/x.session' } as NodeJS.ProcessEnv)).toBeTruthy();
  });
  it('the exception covers only the two channels', () => {
    expect(readUserChannels().channels).toEqual(['konkur_in', 'Mrkonkori']);
  });
});
