import { describe, expect, it } from 'vitest';
import { parseCount, toAsciiDigits } from '../../src/lib/views.js';

describe('parseCount', () => {
  it.each([
    ['12.5K', 12_500],
    ['1.2M', 1_200_000],
    ['980', 980],
    ['6.82K', 6_820],
    ['214K', 214_000],
    ['3.59K', 3_590],
    ['1', 1],
    ['0', 0],
    ['۹۸۰', 980],
    ['۱۲٫۵K', 12_500],
    ['١٢.٥K', 12_500],
    ['۱.۲M', 1_200_000],
    [' 12.5k ', 12_500],
    ['1,234', 1_234],
  ])('%s -> %d', (input, expected) => {
    expect(parseCount(input)).toBe(expected);
  });

  it.each([[''], ['abc'], ['12.5X'], [null], [undefined]])('rejects %s', (input) => {
    expect(parseCount(input as string | null | undefined)).toBeNull();
  });
});

describe('toAsciiDigits', () => {
  it('converts Persian and Arabic digits', () => {
    expect(toAsciiDigits('۱۲۳٤٥٦')).toBe('123456');
  });
});
