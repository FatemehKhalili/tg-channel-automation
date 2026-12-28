import { describe, expect, it } from 'vitest';
import { copyGate, readWhitelist } from '../../src/lib/copy-gate.js';
import { checkFields, render, sourceRef, readOfficialSources, visibleLength } from '../../src/lib/render.js';
import { readCharter } from '../../src/lib/scoring.js';
import { buildWriterPrompt } from '../../src/agents/channel-writer.js';
import { readPrompt } from '../../src/lib/llm.js';
import { entitiesToHtml } from '../../src/lib/tg-html.js';
import { classifyByRules, readPostTypesConfig, unwantedTypeReason } from '../../src/lib/classify.js';
import { readFiltersConfig } from '../../src/lib/filters.js';
import { dueSlot } from '../../src/agents/publisher.js';

const charter = readCharter('konkoor');
const fields = {
  hook: 'دو روز دیگر برای ثبت‌نام وقت دارید.',
  body: 'مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا پایان روز ۱۲ بهمن است. بعد از این تاریخ راه دیگری برای شرکت در آزمون امسال وجود ندارد.',
  takeaway: 'اگر ثبت‌نامتان را انجام نداده‌اید، امشب انجامش بدهید، نه فردا.',
};

describe('copy gate (section 5 examples)', () => {
  const wl = readWhitelist().filter((p) => p !== 'آزمون سراسری'); // the doc example counts these words
  const src = [{ permalink: 'https://t.me/konkur_in/8842', text: 'مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن تمدید شد' }];
  it('blocks the bad draft with an 11-word shared run', () => {
    const r = copyGate('مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن فرصت دارید', src, wl);
    expect(r.longest).toBe(11);
    expect(r.pass).toBe(false);
  });
  it('passes the good draft', () => {
    const r = copyGate('دو روز دیگر برای ثبت‌نام وقت دارید؛ مهلت تا پایان ۱۲ بهمن است', src, wl);
    expect(r.pass).toBe(true);
    expect(r.longest).toBeLessThanOrEqual(2);
  });
  it('does not count whitelisted official phrases', () => {
    const r = copyGate('سازمان سنجش آموزش کشور اعلام کرد', [{ permalink: 'x', text: 'به گزارش سازمان سنجش آموزش کشور' }], readWhitelist());
    expect(r.longest).toBe(0);
  });
});

describe('render and field limits', () => {
  it('renders in layout order with source link and signature, escaped', () => {
    // the renderer still supports a source section, though the charters no longer use it
    const withSource = { ...charter, layout: ['hook', 'body', 'takeaway', 'source', 'signature'] };
    const html = render({ ...fields, takeaway: 'A & B < C.' }, withSource, { url: 'https://sanjesh.org/x?a=1&b=2', name: 'سازمان سنجش' });
    const parts = html.split('\n\n');
    expect(parts).toHaveLength(5);
    expect(parts[0]).toBe(`<b>${fields.hook.replace(/[.]+$/, "")}</b>`);
    expect(parts[2]).toBe('A &amp; B &lt; C.');
    expect(parts[3]).toBe('منبع: <a href="https://sanjesh.org/x?a=1&amp;b=2">سازمان سنجش</a>');
    expect(parts[4]).toBe(charter.signature);
  });
  it('accepts the section 10 example and rejects a long hook and a one-sentence body', () => {
    const html = render(fields, charter, null);
    expect(checkFields(fields, html, charter)).toEqual([]);
    const bad = { ...fields, hook: 'این یک جملهٔ خیلی خیلی طولانی است که بیش از دوازده کلمه دارد و نباید قبول شود', body: 'فقط یک جمله.' };
    const problems = checkFields(bad, render(bad, charter, null), charter);
    expect(problems.join(' ')).toMatch(/hook has/);
    expect(problems.join(' ')).toMatch(/body has 1/);
  });
  it('counts visible length without tags', () => {
    expect(visibleLength('<b>ab</b> &amp;')).toBe(4);
  });
  it('links an official source by name, otherwise the source channel post', () => {
    const off = readOfficialSources();
    expect(sourceRef('https://www.sanjesh.org/news/1', 'https://t.me/a/1', 'a', off).name).toBe('سازمان سنجش');
    expect(sourceRef('https://someblog.ir/x', 'https://t.me/konkur_in/5', 'konkur_in', off)).toEqual({ url: 'https://t.me/konkur_in/5', name: '@konkur_in' });
  });
});

describe('writer prompt', () => {
  it('fills charter fields and has no placeholder left', () => {
    const p = buildWriterPrompt(readPrompt('writer').text, charter, []);
    expect(p).toContain(charter.audience);
    expect(p).not.toMatch(/\{charter\./);
    expect(p).not.toContain('{examples}');
  });
});

describe('edited text back to HTML', () => {
  it('keeps links and bold, escapes the rest', () => {
    expect(entitiesToHtml('see a<b', [{ type: 'text_link', offset: 0, length: 3, url: 'https://x.ir' }, { type: 'bold', offset: 4, length: 1 }]))
      .toBe('<a href="https://x.ir">see</a> <b>a</b>&lt;b');
  });
});

describe('rule classification', () => {
  const t = readPostTypesConfig(); const ad = readFiltersConfig().ad;
  it.each([
    ['سازمان سنجش اعلام کرد ثبت‌نام آزمون سراسری از ۱۲ بهمن آغاز می‌شود', 'official_news'],
    ['آخرین فرصت انتخاب رشته تا پنجشنبه', 'deadline'],
    ['در این تیپ سوال اول دامنه را بنویسید و بعد گزینه‌ها را بررسی کنید', 'study_content'],
    ['خسته‌ای ولی نزدیکی، ادامه بده', 'motivation'],
    ['شما کدام درس را اول می‌خوانید؟ نظرسنجی', 'social'],
    ['کلیه مدارس شهرستان ورامین سه شنبه به صورت غیرحضوری برگزار خواهد شد', 'official_news'],
    ['سرپرست فرمانداری از غیرحضوری شدن مدارس روز ۱۷ آذر خبر داد', 'official_news'],
    ['بر اساس اعلام سایت سنجش، مهلت اعتراض به نتایج فردا چهارشنبه ۱۱ آذر به پایان می‌رسد', 'deadline'],
    ['کارت ورود به جلسه آزمون منتشر شد و داوطلبان می‌توانند آن را دریافت کنند', 'official_news'],
    ['وضعیت همه‌مون وقتی معلم میگه برگه‌ها رو بیارید جلو', 'social'],
    ['چگونه وارد سامانه شاد شویم و کلاس‌ها را ببینیم؟ راهنمای ورود به سامانه برای دانش‌آموزان', 'guide'],
    ['ثبت درخواست نقل و انتقالات آغاز شده است و متقاضیان تا 7 آذر ماه فرصت دارند', 'deadline'],
    ['ثبت‌نام آزمون از 16 آذر آغاز می‌شود و تا 22 آذر ادامه دارد', 'deadline'],
    ['ثبت نام پذیرفته شدگان از ساعت 10 صبح شنبه ۳۰ آبان در سایت سازمان سنجش آغاز شد', 'official_news'],
    ['اداره تعطیلی مدارس:', 'social'],
    ['احتمال تعطیلی مدارس شمال کشور با توجه به کمبود انرژی بیشتر است، باید منتظر اطلاعیه استانداری بمانیم', 'other'],
    ['فوری غیر رسمی گفتن مازندران فردا تعطیله هنوز تایید نشده', 'other'],
    ['به احتمال زیاد مدارس تهران غیرحضوری شد؛ اطلاعیه آموزش و پرورش شهر تهران منتشر شد', 'official_news'],
    ['گاهی یک انگیزه کوچک نقطه شروع یک تغییر بزرگ است. #صبح_بخیر', 'motivation'],
  ])('%s -> %s', (text, type) => {
    expect(classifyByRules(text, 'konkur_in', t, ad)).toBe(type);
  });
});

describe('publish slots', () => {
  it('a slot is due for 90 minutes after its time (Tehran)', () => {
    // 09:40 Tehran = 06:10 UTC
    expect(dueSlot(charter, new Date('2026-12-08T06:10:00Z'))).not.toBeNull();
    // 11:30 Tehran: 09:30 slot is past its window, 13:00 not yet
    expect(dueSlot(charter, new Date('2026-12-08T08:00:00Z'))).toBeNull();
  });
});

describe('types the client does not want (open question 14)', () => {
  const t = readPostTypesConfig(); const ad = readFiltersConfig().ad;
  it.each([
    ['خسته‌ای ولی نزدیکی، ادامه بده', 'off_topic:motivation'],
    ['روز دانشجو مبارک 🎓', 'off_topic:greeting'],
    ['وضعیت همه‌مون وقتی معلم میگه برگه‌ها رو بیارید جلو', null],
    ['کلیه مدارس شهرستان ورامین سه شنبه به صورت غیرحضوری برگزار خواهد شد', null],
  ])('%s -> %s', (text, reason) => {
    expect(unwantedTypeReason(text, 'konkur_in', t, ad)).toBe(reason);
  });
});


describe('a statement must not become a decision', () => {
  it('flags «قطعی شد» when every fact is only something someone said', async () => {
    const { certaintyProblem } = await import('../../src/lib/render.js');
    const facts = [{ certainty: 'said' as const }];
    expect(certaintyProblem(facts, { hook: 'تاثیر معدل پایه یازدهم در کنکور قطعی شد', body: 'وزیر موافقت کرده است. این مهم است.', takeaway: 'منتظر بمانید.' })).toMatch(/قطعی شد/);
    expect(certaintyProblem(facts, { hook: 'به گفتهٔ یک نماینده، تأثیر معدل باید مثبت باشد', body: 'او گفت تأثیر نباید قطعی شد. این نظر است.', takeaway: 'منتظر بمانید.' })).toBeNull();
    expect(certaintyProblem([{ certainty: 'decided' as const }], { hook: 'برنامه امتحانات قطعی شد', body: 'a. b.', takeaway: 'c.' })).toBeNull();
  });
  it('the hook is rendered without a closing full stop', async () => {
    const { render } = await import('../../src/lib/render.js');
    const html = render({ hook: 'امتحانات حضوری است.', body: 'الف. ب.', takeaway: 'ج.' }, { slug: 'nahaei', layout: ['hook'], signature: 'x' } as never, null);
    expect(html).toBe('<b>امتحانات حضوری است</b>');
  });
});

describe('sentence count ignores dots in web addresses', () => {
  it('a takeaway with my.medu.ir is one sentence', async () => {
    const { checkFields } = await import('../../src/lib/render.js');
    const p = checkFields({ hook: 'مهلت ثبت‌نام المپیاد تمدید شد', body: 'مهلت تا پایان دوشنبه است. ثبت‌نام در سامانهٔ my.medu.ir انجام می‌شود.', takeaway: 'تا پایان دوشنبه در my.medu.ir ثبت‌نام کنید.' }, 'x', { max_chars: 600 } as never);
    expect(p).toEqual([]);
  });
});

describe('no phone numbers or handles in our posts', () => {
  it('flags a phone number in Persian digits', async () => {
    const { checkFields } = await import('../../src/lib/render.js');
    const p = checkFields({ hook: 'امتحانات از ۷ دی شروع می‌شود', body: 'امتحانات حضوری است. کلاس‌ها دایر است.', takeaway: 'برای جزئیات با ۹۰۹۹۰۷۵۳۰۵ تماس بگیرید.' }, 'x', { max_chars: 600 } as never);
    expect(p).toContain('no phone number or Telegram handle in the post');
  });
});

describe('extractor gets the publication day', () => {
  it('formats the day in the Persian calendar, Tehran time', async () => {
    const { extractorMessage } = await import('../../src/agents/fact-extractor.js');
    expect(extractorMessage('official_news', new Date('2026-12-27T21:00:00Z'), 'متن')).toContain('تاریخ انتشار: دوشنبه ۷ دی ۱۴۰۵');
  });
});

describe('published posts have no source line', () => {
  it('drops the source line from an older draft', async () => {
    const { withoutSourceLine } = await import('../../src/agents/publisher.js');
    expect(withoutSourceLine('<b>تیتر</b>\n\nمتن.\n\nنکته\n\nمنبع: <a href="https://t.me/a/1">@a</a>\n\nکنکوریار')).toBe('<b>تیتر</b>\n\nمتن.\n\nنکته\n\nکنکوریار');
  });
  it('the charters no longer render a source line', async () => {
    const { readCharter } = await import('../../src/lib/scoring.js');
    for (const v of ['nahaei', 'konkoor', 'tizhooshan']) expect(readCharter(v).layout).not.toContain('source');
  });
});

describe('an edit pasted with the card header', () => {
  it('keeps only the post', async () => {
    const { cardBodyOnly, cardText } = await import('../../src/agents/review-bot.js');
    const card = cardText({ id: 7, channel_slug: 'konkoor', post_type: 'official_news', confidence: 0.8, predicted_views: 1200, rendered: '<b>تیتر</b>\n\nمتن تازه.\n\nکنکوریار', permalink: 'https://t.me/a/1' } as never);
    expect(cardBodyOnly(card)).toBe('<b>تیتر</b>\n\nمتن تازه.\n\nکنکوریار');
    expect(cardBodyOnly('<b>تیتر</b>\n\nمتن.')).toBe('<b>تیتر</b>\n\nمتن.');
  });
});

describe('signature on edited posts', () => {
  it('adds the signature once', async () => {
    const { withSignature } = await import('../../src/agents/publisher.js');
    expect(withSignature('<b>تیتر</b>\n\nمتن.', '@nokhbeganjavan_tizhooshan')).toBe('<b>تیتر</b>\n\nمتن.\n\n@nokhbeganjavan_tizhooshan');
    expect(withSignature('متن.\n\n@nokhbeganjavan_tizhooshan\n', '@nokhbeganjavan_tizhooshan')).toBe('متن.\n\n@nokhbeganjavan_tizhooshan');
  });
});

describe('temporary signature replaced', () => {
  it('swaps تیزهوشیار for the handle', async () => {
    const { withSignature } = await import('../../src/agents/publisher.js');
    expect(withSignature('متن.\n\nتیزهوشیار', '@nokhbeganjavan_tizhooshan')).toBe('متن.\n\n@nokhbeganjavan_tizhooshan');
    expect(withSignature('متن.\n\nکنکوریار', 'کنکوریار')).toBe('متن.\n\nکنکوریار');
  });
});

describe('optional takeaway and digits for dates', () => {
  it('accepts an empty takeaway and leaves it out of the post', async () => {
    const { checkFields, render } = await import('../../src/lib/render.js');
    const { readCharter } = await import('../../src/lib/scoring.js');
    const ch = readCharter('tizhooshan');
    const f = { hook: 'امتحانات هماهنگ از ۲۶ دی', body: 'آزمون‌های هماهنگ بزرگسالان از ۲۶ دی برگزار می‌شود. این آزمون‌ها تا ۸ بهمن ادامه دارد.', takeaway: '' };
    const html = render(f, ch, null);
    expect(checkFields(f, html, ch)).toEqual([]);
    expect(html.split('\n\n')).toHaveLength(3);
  });
  it('flags dates spelled in words', async () => {
    const { SPELLED_NUMBER } = await import('../../src/lib/render.js');
    expect(SPELLED_NUMBER.test('از بیست‌وششم دی تا هشتم بهمن')).toBe(true);
    expect(SPELLED_NUMBER.test('سال هزار و چهارصد و پنج')).toBe(true);
    expect(SPELLED_NUMBER.test('از ۲۶ دی تا ۸ بهمن، پایهٔ دوازدهم')).toBe(false);
    expect(SPELLED_NUMBER.test('نوبت دوم امتحانات')).toBe(false);
  });
});
