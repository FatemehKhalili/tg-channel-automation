// Runs on HTML saved from the real pages (tests/fixtures), never on the network.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseChannelPage } from '../../src/lib/parse-page.js';

const fixture = (name: string) => readFileSync(join(__dirname, '..', 'fixtures', name), 'utf8');

describe('parseChannelPage on city_konkur.html (saved 2026-12-08)', () => {
  const page = parseChannelPage(fixture('city_konkur.html'));

  it('reads the subscriber counter from the header', () => {
    expect(page.subscribers).toBe(214_000);
  });

  it('reads all 20 posts on the page', () => {
    expect(page.posts).toHaveLength(20);
    expect(page.posts[0]!.postId).toBe(176269);
    expect(page.posts.at(-1)!.postId).toBe(176812);
  });

  it('takes the date from the date link, not a video duration <time>', () => {
    // post 176289 has a video; its first <time> is "1:16"
    const p = page.posts.find((x) => x.postId === 176289)!;
    expect(p.postedAt).toBe('2026-12-07T16:34:02.000Z');
  });

  it('stores dates in UTC', () => {
    expect(page.posts[0]!.postedAt).toBe('2026-12-07T16:15:43.000Z');
    for (const p of page.posts) expect(p.postedAt.endsWith('Z')).toBe(true);
  });

  it('reads views', () => {
    expect(page.posts.find((x) => x.postId === 176289)!.views).toBe(708);
  });

  it('sums reactions across emojis', () => {
    expect(page.posts.find((x) => x.postId === 176396)!.reactions).toBe(3); // 🤣2 + ❤1
    expect(page.posts.find((x) => x.postId === 176406)!.reactions).toBe(2); // 👍1 + 🔥1
    expect(page.posts.find((x) => x.postId === 176289)!.reactions).toBe(0);
  });

  it('keeps text and marks has_text', () => {
    for (const p of page.posts) {
      expect(p.hasText).toBe(p.textRaw !== null && p.textRaw.length > 0);
    }
    expect(page.posts.some((p) => p.hasText)).toBe(true);
  });
});

describe('parseChannelPage on album_post.html (tizhooshani_sho, saved 2026-12-08)', () => {
  const page = parseChannelPage(fixture('album_post.html'));

  it('reads an album as one post', () => {
    const albums = page.posts.filter((p) => p.isAlbum).map((p) => p.postId);
    expect(albums).toEqual([8438, 8442]);
    // no duplicate ids: each album is one row
    expect(new Set(page.posts.map((p) => p.postId)).size).toBe(page.posts.length);
  });

  it('reads abbreviated views like 1.79K', () => {
    expect(page.posts.map((p) => p.views)).toContain(1_790);
  });

  it('reads the subscriber counter', () => {
    expect(page.subscribers).toBe(8_150);
  });
});
