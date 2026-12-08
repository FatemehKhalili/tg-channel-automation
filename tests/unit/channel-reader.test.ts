import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runChannelReader } from '../../src/agents/channel-reader.js';
import { fetchChannelPage, PreviewUnavailableError } from '../../src/lib/telegram-web.js';
import type { Logger } from '../../src/lib/log.js';

const html = readFileSync(join(__dirname, '..', 'fixtures', 'city_konkur.html'), 'utf8');
const quiet: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const noSleep = async () => {};

function fakeResponse(body: string, url: string, status = 200): Response {
  const r = new Response(body, { status });
  Object.defineProperty(r, 'url', { value: url });
  return r;
}

describe('fetchChannelPage', () => {
  it('retries network errors three times with growing delays', async () => {
    const waits: number[] = [];
    let calls = 0;
    const fetchImpl = async (url: string) => {
      calls++;
      if (calls < 4) throw new Error('ECONNRESET');
      return fakeResponse(html, url);
    };
    await fetchChannelPage('city_konkur', undefined, { fetchImpl, sleep: async (ms) => { waits.push(ms); } });
    expect(calls).toBe(4);
    expect(waits).toEqual([5_000, 15_000, 45_000]);
  });

  it('gives up after three retries', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls++; throw new Error('timeout'); };
    await expect(fetchChannelPage('x_chan', undefined, { fetchImpl, sleep: noSleep })).rejects.toThrow('timeout');
    expect(calls).toBe(4);
  });

  it('does not retry when the preview redirects away from /s/', async () => {
    let calls = 0;
    const fetchImpl = async () => { calls++; return fakeResponse('<html></html>', 'https://t.me/konkur_in'); };
    await expect(fetchChannelPage('konkur_in', undefined, { fetchImpl, sleep: noSleep })).rejects.toBeInstanceOf(PreviewUnavailableError);
    expect(calls).toBe(1);
  });
});

describe('runChannelReader --dry-run', () => {
  it('produces rows in the section 7 shape and skips a failing channel without stopping', async () => {
    const fetchImpl = async (url: string) => url.includes('/broken_chan')
      ? fakeResponse('', 'https://t.me/broken_chan')
      : fakeResponse(html, url);
    const res = await runChannelReader({
      dryRun: true,
      sources: [
        { channel: 'broken_chan', vertical: 'konkoor', note: '' },
        { channel: 'city_konkur', vertical: 'konkoor', note: '' },
      ],
      fetchImpl,
      sleep: noSleep,
      log: quiet,
      now: () => new Date('2026-12-08T09:30:00Z'),
    });
    expect(res.channelsRead).toBe(1);
    expect(res.channelsFailed).toEqual([{ channel: 'broken_chan', reason: 'preview_unavailable' }]);
    expect(res.rows).toHaveLength(20);
    expect(res.rows[0]).toMatchObject({
      permalink: 'https://t.me/city_konkur/176269',
      channel: 'city_konkur',
      vertical: 'konkoor',
      post_id: 176269,
      has_text: true,
      posted_at: '2026-12-07T16:15:43.000Z',
      views: 678,
      reactions: 2,
      author_signature: null,
      fetched_at: '2026-12-08T09:30:00.000Z',
      status: 'new',
    });
  });
});
