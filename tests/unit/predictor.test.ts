import { describe, expect, it } from 'vitest';
import { band, median, nextSlotMinutes, predict, MODEL_MEDIAN, MODEL_PHASE0 } from '../../src/agents/reach-predictor.js';

const post = (views24h: number, h: number) => ({ views24h, publishedMinutes: h * 60 });

describe('reach predictor, phases zero and one (section 13)', () => {
  it('phase zero under 30 posts: no number', () => {
    expect(predict(Array.from({ length: 29 }, () => post(500, 9)), 9 * 60)).toEqual({ model: MODEL_PHASE0, predicted: null });
  });
  it('phase one: median of the last ten in the same band', () => {
    const past = [...Array.from({ length: 10 }, (_, i) => post(100 + i, 20)), ...Array.from({ length: 20 }, () => post(900, 9))];
    expect(predict(past, 20 * 60 + 30)).toEqual({ model: MODEL_MEDIAN, predicted: 105 });
    expect(predict(past, 8 * 60 + 30).predicted).toBe(900);
  });
  it('falls back to the channel\'s last ten when the band has fewer than ten', () => {
    const past = [...Array.from({ length: 10 }, () => post(300, 9)), ...Array.from({ length: 20 }, () => post(900, 20))];
    expect(predict(past, 14 * 60).predicted).toBe(300);
  });
  it('helpers', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(3);
    expect(band(11 * 60 + 59)).toBe('morning');
    expect(band(17 * 60)).toBe('evening');
    // 10:00 Tehran = 06:30 UTC; next slot after 10:00 is 14:00
    expect(nextSlotMinutes(['08:30', '14:00', '20:30'], new Date('2026-12-28T06:30:00Z'))).toBe(14 * 60);
    expect(nextSlotMinutes(['08:30', '14:00', '20:30'], new Date('2026-12-28T19:00:00Z'))).toBe(8 * 60 + 30);
  });
});
