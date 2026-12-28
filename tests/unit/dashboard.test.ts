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
