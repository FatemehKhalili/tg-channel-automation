import { describe, expect, it } from 'vitest';
import { IF_BAD, NO_DATA, persianDateTime, renderDashboard } from '../../src/agents/dashboard-builder.js';
import { nextSlots, rejectKind, type DashboardData } from '../../src/lib/dashboard-data.js';

const data = (over: Partial<DashboardData> = {}): DashboardData => ({ builtAt: '2026-12-28T08:00:00.000Z', live: true, channels: [], members: [], posts: [], drafts: [], sources: [], intake: [], rejects: [], ...over });

describe('dashboard page (section 16)', () => {
  const rows = Object.values(IF_BAD).map((ifBad, i) => ({ title: `عدد ${i}`, value: i ? NO_DATA : '<script>', ifBad, alarm: i === 1 }));
  const html = renderDashboard(rows, data({ sources: [{ channel: '</script><img src=x>' } as DashboardData['sources'][number]] }));
  it('puts every "if it is bad" action next to its number', () => {
    for (const t of Object.values(IF_BAD)) expect(html).toContain(t);
    expect(Object.keys(IF_BAD)).toHaveLength(8);
  });
  it('is one file: loads nothing, and no text can become markup', () => {
    expect(html).not.toMatch(/<script[^>]+src=|<link|@import|url\((?!data:)/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('</script><img');
    expect(html.match(/<\/script>/g)).toHaveLength(2);
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('alarm');
  });
  it('says so when the numbers are made up, and only then', () => {
    expect(html).not.toContain('class="sample"');
    expect(renderDashboard(rows, data(), { sample: true })).toContain('ساختگی');
  });
});

it('writes the date the Persian way round', () => {
  expect(persianDateTime(new Date('2026-12-30T11:07:00Z'))).toBe('چهارشنبه ۹ دی ۱۴۰۵، ساعت ۱۴:۳۷');
});

describe('dashboard data', () => {
  const slots = ['08:30', '14:00', '20:30']; const iso = (xs: Date[]) => xs.map((x) => x.toISOString());
  it('gives the queue the next free slots, in Tehran time', () => {
    const now = new Date('2026-12-30T10:55:00Z'); // 14:25 in Tehran
    expect(iso(nextSlots(slots, now, 2, new Date('2026-12-30T10:30:12Z')))).toEqual(['2026-12-30T17:00:00.000Z', '2026-12-31T05:00:00.000Z']);
    expect(iso(nextSlots(slots, now, 1, null))).toEqual(['2026-12-30T10:30:00.000Z']); // still within the 90 minutes
    expect(nextSlots([], now, 2, null)).toEqual([]);
  });
  it('groups reject reasons by kind', () => {
    expect(['ad:phone', 'type:ad', 'duplicate:https', 'off_topic:material', 'type:other', null].map(rejectKind)).toEqual(['ad', 'ad', 'duplicate', 'material', 'other', 'other']);
  });
});

describe('review bot code version', () => {
  it('changes when a file changes', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { tmpdir } = await import('node:os');
    const { codeVersion } = await import('../../src/agents/review-bot.js');
    const root = mkdtempSync(join(tmpdir(), 'cv-'));
    mkdirSync(join(root, 'src'));
    writeFileSync(join(root, 'src', 'a.ts'), 'one');
    const v1 = codeVersion(root);
    expect(codeVersion(root)).toBe(v1);
    writeFileSync(join(root, 'src', 'a.ts'), 'two');
    expect(codeVersion(root)).not.toBe(v1);
  });
});
