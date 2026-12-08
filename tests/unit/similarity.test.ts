import { describe, expect, it } from 'vitest';
import { normalize } from '../../src/lib/normalize.js';
import { jaccard, longestCommonRun, shingles } from '../../src/lib/similarity.js';

describe('longestCommonRun (section 5 examples)', () => {
  const src = normalize('مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن تمدید شد');
  it('blocks the bad draft: 11 shared words', () => {
    expect(longestCommonRun(normalize('مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن فرصت دارید'), src)).toBe(11);
  });
  it('passes the good draft: 2 shared words', () => {
    expect(longestCommonRun(normalize('دو روز دیگر برای ثبت‌نام وقت دارید؛ مهلت تا پایان ۱۲ بهمن است'), src)).toBe(2);
  });
});

describe('jaccard on word trigrams', () => {
  it('is 1 for the same text with different emoji and punctuation', () => {
    const a = shingles(normalize('📣 سازمان سنجش: کارت ورود به جلسه از فردا منتشر می‌شود.'));
    const b = shingles(normalize('سازمان سنجش کارت ورود به جلسه از فردا منتشر می‌شود 🔴'));
    expect(jaccard(a, b)).toBe(1);
  });
  it('is low for different texts', () => {
    const a = shingles(normalize('برنامهٔ امتحانات نهایی دی ماه اعلام شد'));
    const b = shingles(normalize('نکات مهم فصل سوم شیمی برای کنکور'));
    expect(jaccard(a, b)).toBe(0);
  });
});
