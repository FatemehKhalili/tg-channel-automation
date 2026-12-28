import { describe, expect, it } from 'vitest';
import { toPrune } from '../../src/tools/backup.js';
describe('backup retention', () => {
  it('keeps the newest seven days', () => {
    const days = Array.from({ length: 9 }, (_, i) => `2026-12-${String(20 + i).padStart(2, '0')}`);
    expect(toPrune([...days, 'notes.txt'])).toEqual(['2026-12-21', '2026-12-20']);
  });
});
