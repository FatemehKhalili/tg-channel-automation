import { describe, expect, it } from 'vitest';
import { normalize, normalizeText, matchForm, containsPhrase } from '../../src/lib/normalize.js';

describe('normalize (section 5)', () => {
  it('removes emoji and punctuation, keeps words', () => {
    expect(normalize('📣 خبر فوری | سازمان سنجش اعلام کرد!')).toEqual(['خبر', 'فوری', 'سازمان', 'سنجش', 'اعلام', 'کرد']);
  });
  it('maps Arabic yeh and kaf to Persian', () => {
    expect(normalizeText('كنكور يك')).toBe('کنکور یک');
  });
  it('converts Persian and Arabic digits', () => {
    expect(normalize('۱۲ بهمن ١٤٠٥')).toEqual(['12', 'بهمن', '1405']);
  });
  it('keeps the ZWNJ inside a word: «می‌شود» is one word', () => {
    expect(normalize('برگزار می‌شود')).toEqual(['برگزار', 'می‌شود']);
  });
  it('drops the hamza above heh: پایهٔ -> پایه', () => {
    expect(normalizeText('پایهٔ دوازدهم')).toBe('پایه دوازدهم');
  });
});

describe('phrase matching', () => {
  it('treats ZWNJ and space alike', () => {
    expect(containsPhrase(matchForm('مهلت ثبت نام تمدید شد'), 'ثبت‌نام')).toBe(true);
  });
  it('matches whole words only', () => {
    expect(containsPhrase(matchForm('تراز بالا'), 'تراز')).toBe(true);
    expect(containsPhrase(matchForm('ترازو'), 'تراز')).toBe(false);
  });
});
