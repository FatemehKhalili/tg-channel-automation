import { describe, expect, it } from 'vitest';
import { IF_BAD, NO_DATA, renderDashboard } from '../../src/agents/dashboard-builder.js';

describe('dashboard page (section 16)', () => {
  const rows = Object.values(IF_BAD).map((ifBad, i) => ({ title: `عدد ${i}`, value: i ? NO_DATA : '<script>', ifBad, alarm: i === 1 }));
  const html = renderDashboard(rows, new Date('2026-12-28T08:00:00Z'));
  it('puts every "if it is bad" action next to its number', () => {
    for (const t of Object.values(IF_BAD)) expect(html).toContain(t);
    expect(Object.keys(IF_BAD)).toHaveLength(8);
  });
  it('is static: no script, no key, values escaped', () => {
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('dir="rtl"');
    expect(html).toContain('class="alarm"');
  });
});
