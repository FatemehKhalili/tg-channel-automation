import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dueMarks, dueReading, publicUsername, tehranDate, viewsOnPage } from '../../src/agents/metrics-collector.js';

describe('metrics collector windows (section 12)', () => {
  const none = { views_24h: null, views_72h: null };
  it('takes each reading at the mark (an hourly run may be half an hour early)', () => {
    expect(dueMarks(23.4, none)).toEqual([]);
    expect(dueMarks(23.6, none)).toEqual([24]);
    expect(dueMarks(30, { views_24h: 500, views_72h: null })).toEqual([]);
    expect(dueMarks(71.6, { views_24h: 500, views_72h: null })).toEqual([72]);
  });
  it('after a missed run keeps the nearest reading for both marks', () => {
    expect(dueMarks(80, none)).toEqual([24, 72]);
  });
});

describe('which posts are read', () => {
  it('every run in the first three days, then once a day', () => {
    expect(dueReading(200, null)).toBe(true);
    expect(dueReading(10, 1)).toBe(true);
    expect(dueReading(100, 5)).toBe(false);
    expect(dueReading(100, 23)).toBe(true);
  });
});

describe('reading views from a saved public page', () => {
  const html = readFileSync('tests/fixtures/city_konkur.html', 'utf8');
  it('finds the message and converts its counter', () => {
    expect(viewsOnPage(html, 176289)).toBeGreaterThan(0);
    expect(viewsOnPage(html, 1)).toBeNull();
  });
});

describe('public username of a chat', () => {
  it('uses @name directly and looks up an id', async () => {
    expect(await publicUsername('@nokhbeganjavan_tizhooshan')).toBe('nokhbeganjavan_tizhooshan');
    expect(await publicUsername('-1001', async () => ({ username: 'test_pub' }))).toBe('test_pub');
    expect(await publicUsername('-1001', async () => ({}))).toBeNull();
    expect(await publicUsername('-1001')).toBeNull();
  });
  it('dates in Tehran', () => {
    expect(tehranDate(new Date('2026-12-27T21:00:00Z'))).toBe('2026-12-28');
  });
});
