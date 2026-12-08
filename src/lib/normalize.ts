// Text normalization from section 5. Used by the duplicate filter, keyword
// matching and (in delivery 3) the similarity gate.
import { toAsciiDigits } from './views.js';

const ZWNJ = '‌';

/** Normalized text as one string: same steps as normalize(), tokens joined by single spaces. */
export function normalizeText(text: string): string {
  let s = text;
  // 1. emoji and decorative characters
  s = s.replace(/[\p{Extended_Pictographic}\u{1F1E6}-\u{1F1FF}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu, ' ');
  // 2. Arabic yeh/kaf to Persian, heh with hamza and teh marbuta to heh, alef variants
  s = s
    .replace(/[يى]/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[ۀة]/g, 'ه')
    .replace(/[أإٱ]/g, 'ا');
  // diacritics and the hamza above (پایهٔ -> پایه), tatweel
  s = s.replace(/[ً-ٰٟـ]/g, '');
  // 3. Persian and Arabic digits to Latin
  s = toAsciiDigits(s);
  // 4. punctuation and symbols to spaces; keep letters, digits, ZWNJ
  s = s.replace(/[^\p{L}\p{N}‌\s]/gu, ' ');
  // ZWNJ next to a space or at an edge is noise
  s = s.replace(/‌+(?=\s|$)/g, '').replace(/(^|\s)‌+/g, '$1').replace(/‌{2,}/g, ZWNJ);
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Returns the array of words. A ZWNJ stays inside its word: «می‌شود» is one word. */
export function normalize(text: string): string[] {
  const s = normalizeText(text);
  return s ? s.split(' ') : [];
}

/** For keyword matching only: ZWNJ treated as a space, so «ثبت‌نام» and «ثبت نام» match. */
export function matchForm(text: string): string {
  return ` ${normalizeText(text).replace(/‌/g, ' ').replace(/\s+/g, ' ')} `;
}

export function containsPhrase(haystackMatchForm: string, phrase: string): boolean {
  const p = matchForm(phrase).trim();
  return p.length > 0 && haystackMatchForm.includes(` ${p} `);
}
