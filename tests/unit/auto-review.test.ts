import { describe, expect, it } from 'vitest';
import { modelProblem, readRuleSet, ruleProblem, type DraftForReview } from '../../src/agents/auto-reviewer.js';
import { cardBodyOnly, cardText, keyboardFor } from '../../src/agents/review-bot.js';
import type { ReviewerOutput } from '../../src/lib/schemas.js';
import { readCharter } from '../../src/lib/scoring.js';
import { render } from '../../src/lib/render.js';

const rules = readRuleSet();
const NOW = new Date('2026-12-30T05:00:00Z');
const fields = {
  hook: 'ثبت‌نام کنکور تا ۱۲ بهمن تمدید شد', body: 'سازمان سنجش مهلت تازه‌ای داد. داوطلبان تا پایان ۱۲ بهمن فرصت دارند.',
  takeaway: '', source_url: null, post_type: 'official_news' as const, confidence: 0.9,
};
function draft(over: Partial<DraftForReview> = {}): DraftForReview {
  const f = over.fields ?? fields;
  return {
    id: 1, channel_slug: 'konkoor', post_type: 'official_news', confidence: 0.9, fields: f,
    rendered: render(f, readCharter('konkoor'), null), facts: [{ what: 'تمدید', when: null, who: null, number: null, certainty: 'decided' }],
    source_text: 'سازمان سنجش اعلام کرد زمان نام‌نویسی کنکور سراسری تمدید شده و داوطلبان می‌توانند تا دوازدهم بهمن اقدام کنند.',
    source_channel: 'k_chan', permalink: 'https://t.me/k_chan/1', posted_at: new Date('2026-12-29T05:00:00Z'), ...over,
  };
}
const ok: ReviewerOutput = { faithful: true, relevant: true, current: true, no_study_file: true, allowed: true, useful: true, not_repeated: true, reason: '' };

describe('automatic review: rules in code', () => {
  it('passes a sound draft', () => expect(ruleProblem(draft(), rules, NOW)).toBeNull());
  it.each([
    ['ad source', { source_text: 'کلاس کنکور با تخفیف ویژه برای داوطلبان کنکور سراسری، همین امروز شروع کنید' }, 'تبلیغ'],
    ['study file', { source_text: 'جزوه زیست کنکور برای داوطلبان کنکور سراسری در این پست آمده است\nدانلود کنید' }, 'جزوه'],
    ['test bank (draft 39, city_konkur/189704)', { post_type: 'study_content', source_text: '🔖 بانک تست آرایه‌های ادبی علوم و فنون \n\n🔹۱۰۰ تست به همراه پاسخ\n🔸ویژه کنکور رشته انسانی\n\n📚@city_konkur' }, 'جزوه'],
    ['off-topic post that offers a booklet', { post_type: 'study_content', source_text: 'برای مرور عربی این متن را بخوانید و مرور کنید\nسلام به همه\nجزوه هم در ادامه هست' }, 'جزوه'],
    ['study file named only in the draft', { fields: { ...fields, body: 'جزوهٔ فیزیک کنکور آماده شده است. داوطلبان دوازدهم می‌توانند از آن استفاده کنند.' } }, 'جزوه'],
    ['closure news', { source_text: 'مدارس تهران فردا غیرحضوری شد. امتحان نهایی و کنکور هم طبق برنامه برگزار می‌شود' }, 'تعطیلی'],
    ['old source', { posted_at: new Date('2026-12-20T05:00:00Z') }, 'قدیمی'],
    ['low confidence', { confidence: 0.55 }, 'اطمینان'],
    ['no confidence', { confidence: null }, 'اطمینان'],
    ['no source text', { source_text: null }, 'منبع'],
    ['copied text', { source_text: `خبر کنکور: ${fields.body}` }, 'شبیه'],
    ['one-sentence body', { fields: { ...fields, body: 'فقط یک جمله.' } }, 'قالب'],
  ] as [string, Partial<DraftForReview>, string][])('rejects: %s', (_n, over, word) => {
    expect(ruleProblem(draft(over), rules, NOW)).toContain(word);
  });
  it('keeps a decision about study files that names one', () => {
    const f = { ...fields, hook: 'سنجش اعلام کرد فروش جزوه ممنوع است' };
    expect(ruleProblem(draft({ fields: f }), rules, NOW)).toBeNull();
  });
  it('rejects a statement shown as a decision', () => {
    const facts = [{ what: 'x', when: null, who: 'y', number: null, certainty: 'said' as const }];
    expect(ruleProblem(draft({ facts, fields: { ...fields, hook: 'تمدید ثبت‌نام کنکور قطعی شد' } }), rules, NOW)).toContain('حرف یک نفر');
  });
});

describe('automatic review: model answers and card', () => {
  it('approves only when every condition is true', () => {
    expect(modelProblem(ok)).toBeNull();
    expect(modelProblem({ ...ok, current: false, reason: 'مهلت دیروز تمام شد.' })).toBe('مهلت یا زمانش گذشته است. مهلت دیروز تمام شد.');
  });
  it('shows the result and reason, and the header never survives a paste', () => {
    const card = cardText({ id: 7, channel_slug: 'konkoor', post_type: 'official_news', confidence: '0.9', predicted_views: null,
      rendered: 'متن', permalink: 'https://t.me/a/1', auto_decision: 'rejected', auto_reason: 'a < b' });
    expect(card).toContain('❌ رد شد. دلیل: a &lt; b');
    expect(cardBodyOnly(card)).toBe('متن');
    expect(cardBodyOnly('نتیجهٔ خودکار: ✅ تأیید شد\nمتن')).toBe('متن');
  });
  it('offers only the buttons that change the result', () => {
    const data = (a?: string) => keyboardFor(7, a).inline_keyboard.flat().map((b) => (b as { callback_data: string }).callback_data);
    expect(data('approved')).toEqual(['r:7', 'e:7']);
    expect(data('rejected')).toEqual(['a:7', 'e:7']);
    expect(data()).toEqual(['a:7', 'r:7', 'e:7']);
  });
});
