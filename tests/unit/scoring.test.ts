import { describe, expect, it } from 'vitest';
import { engagementScore, finalScore, median, readCharter, readScoringConfig, readSynonyms, relevanceScore, type Charter } from '../../src/lib/scoring.js';

const cfg = readScoringConfig();

describe('engagement E (section 9 worked example)', () => {
  it('returns 75.2 for 27,000 views, 410 reactions, median 12,000', () => {
    const history = Array(30).fill(12000);
    expect(engagementScore(27000, 410, history, cfg.engagement)).toBeCloseTo(75.2, 1);
  });
  it('is null with fewer than ten posts of history', () => {
    expect(engagementScore(1000, 10, Array(9).fill(500), cfg.engagement)).toBeNull();
  });
  it('does not divide by zero views', () => {
    expect(engagementScore(0, 0, Array(10).fill(500), cfg.engagement)).toBe(0);
  });
  it('uses the median, not the mean', () => {
    expect(median([1, 2, 1000])).toBe(2);
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe('relevance R (section 9 worked example)', () => {
  const konkoor = readCharter('konkoor');
  const syn = readSynonyms();
  it('returns 83.3 with two distinct covers topics and same vertical', () => {
    const text = 'برای برنامه‌ریزی هفتهٔ آخر و روش تست‌زنی در جلسه چند پیشنهاد داریم';
    expect(relevanceScore(text, 'konkoor', konkoor, syn, cfg.relevance)).toBeCloseTo(83.3, 1);
  });
  it('is 0 when an avoids topic appears', () => {
    const c: Charter = { ...konkoor, avoids: ['شایعه'] };
    expect(relevanceScore('یک شایعه دربارهٔ برنامه‌ریزی کنکور', 'konkoor', c, syn, cfg.relevance)).toBe(0);
  });
  it('S = 0.6E + 0.4R gives 78.4 for the example', () => {
    expect(finalScore(75.2, 83.3, cfg.selection)).toBeCloseTo(78.4, 1);
  });
});
