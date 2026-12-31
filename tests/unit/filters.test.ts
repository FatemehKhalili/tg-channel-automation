import { describe, expect, it } from 'vitest';
import { adReason, offTopicReason, readFiltersConfig, runFilters, type FilterPost } from '../../src/lib/filters.js';
import { materialReason, readPostTypesConfig } from '../../src/lib/classify.js';

const cfg = readFiltersConfig();
const ad = (text: string, channel = 'city_konkur') => adReason({ text, channel }, cfg.ad);

describe('ad filter', () => {
  it('section 8 example: discount + contact id', () => {
    expect(ad('دورهٔ جمع‌بندی با ۴۰ درصد تخفیف، برای ثبت‌نام به آیدی زیر پیام بدهید @konkur_admin')).toBe('ad:keyword:تخفیف');
  });
  it('price', () => {
    expect(ad('پکیج کامل جمع‌بندی فقط ۴۹۰ هزار تومان')).toBe('ad:price');
    expect(ad('هزینه: 2,500,000 تومان')).toBe('ad:price');
  });
  it('phone numbers, with or without spaces', () => {
    expect(ad('برای مشاوره تماس بگیرید ۰۹۱۲ ۱۲۳ ۴۵۶۷')).toBe('ad:phone');
    expect(ad('تلفن 02188776655')).toBe('ad:phone');
  });
  it('a contact handle with a contact word', () => {
    expect(ad('برای مشاوره رایگان به آیدی @moshaver_konkur پیام بدهید')).toBe('ad:contact_id');
  });
  it('useful news with an ad footer passes; the footer is not counted (open question 4)', () => {
    const news = 'کارنامه نهایی کنکور سراسری منتشر شد و داوطلبان برای دریافت کارنامه به سایت سازمان سنجش مراجعه کنند. انتخاب رشته از هفتهٔ آینده آغاز می‌شود.';
    expect(ad(`${news}\n☎️ برای مشاوره انتخاب رشته با شماره ۰۹۱۲ ۱۲۳ ۴۵۶۷ تماس بگیرید`)).toBeNull();
    expect(ad(`${news}\n🖇 رزرو مشاوره تحصیلی تلفنی\nبا ۹۹۰ هزار تومان`)).toBe('ad:price');
  });
  it('does not count the channel signing its own posts', () => {
    expect(ad('برنامهٔ مطالعاتی هفتهٔ اول دی برای ثبت نام نکرده‌ها\n@City_Konkur')).toBeNull();
  });
  it('a sign-up link that is not official', () => {
    expect(ad('برای ثبت نام کلاس از لینک زیر استفاده کنید https://porsline.ir/s/abc')).toBe('ad:signup_link');
  });
  it('an official sign-up link is not an ad', () => {
    expect(ad('مهلت ثبت‌نام آزمون سراسری تمدید شد. https://sanjesh.org/news/1')).toBeNull();
  });
  it('plain news is not an ad', () => {
    expect(ad('سازمان سنجش اعلام کرد مهلت ثبت‌نام آزمون سراسری ۱۴۰۵ تا ۱۲ بهمن تمدید شد')).toBeNull();
  });
});

describe('off-topic filter', () => {
  const ot = (text: string | null, vertical: 'konkoor' | 'nahaei' | 'tizhooshan' = 'konkoor', hasText = true) =>
    offTopicReason({ text, hasText, vertical }, cfg.off_topic);
  it('no text', () => expect(ot(null, 'konkoor', false)).toBe('off_topic:no_text'));
  it('section 8 example: too short', () => expect(ot('صبح‌تون بخیر 🌸')).toBe('off_topic:too_short'));
  it('no keyword of its own vertical', () => {
    expect(ot('امروز هوا خیلی خوب است و همه به پارک رفتند تا قدم بزنند')).toBe('off_topic:no_vertical_keyword');
  });
  it('keyword of the vertical, written with or without hamza', () => {
    expect(ot('برنامه امتحانات نهایی پایه دوازدهم برای دی ماه منتشر شد', 'nahaei')).toBeNull();
    expect(ot('نتایج آزمون ورودی مدارس نمونه دولتی پایهٔ نهم اعلام شد', 'tizhooshan')).toBeNull();
  });
});

describe('duplicate filter', () => {
  const base = new Date('2026-12-01T08:00:00Z').getTime();
  const post = (id: number, channel: string, hours: number, text: string): FilterPost => ({
    id, permalink: `https://t.me/${channel}/${id}`, channel, vertical: 'konkoor', text, hasText: true,
    postedAt: new Date(base + hours * 3_600_000),
  });
  const news = 'سازمان سنجش اعلام کرد مهلت ثبت‌نام آزمون سراسری کنکور ۱۴۰۵ تا ساعت ۲۴ روز ۱۲ بهمن تمدید شد و تمدید دوباره ندارد';

  it('section 8 example: same news in several channels, the first stays', () => {
    const posts = [
      post(1, 'konkur_in', 0, news),
      post(2, 'city_konkur', 1, `📣 ${news} 🔴`),
      post(3, 'konkoorex', 2, `${news}.`),
      post(4, 'Mrkonkori', 3, 'نکات مهم فصل سوم شیمی برای کنکور: تست‌های سال قبل را دوباره حل کنید و رتبه بگیرید'),
    ];
    const d = runFilters(posts, new Set([1, 2, 3, 4]), cfg);
    expect(d.get(1)).toEqual({ pass: true });
    expect(d.get(2)).toEqual({ pass: false, reason: 'duplicate:https://t.me/konkur_in/1' });
    expect(d.get(3)).toMatchObject({ pass: false });
    expect(d.get(4)).toEqual({ pass: true });
  });

  it('a copy older than the 7-day window is not a duplicate', () => {
    const d = runFilters([post(1, 'a_chan', 0, news), post(2, 'b_chan', 24 * 8, news)], new Set([2]), cfg);
    expect(d.get(2)).toEqual({ pass: true });
  });
});

describe('audience scope (out_of_scope words and grades)', () => {
  const cfg = readFiltersConfig();
  const ot = cfg.off_topic;
  const post = (text: string, vertical: 'konkoor' | 'nahaei' | 'tizhooshan') => ({ text, hasText: true, vertical });
  it('rejects kindergarten-only news for every vertical', () => {
    expect(offTopicReason(post('رئیس سازمان اعلام کرد شهریهٔ کودکستان‌ها در روزهای تعطیل کسر نمی‌شود و آزمون', 'tizhooshan'), ot))
      .toMatch(/^off_topic:out_of_scope:/);
  });
  it('rejects school closure and remote-schooling news (answer 1)', () => {
    expect(offTopicReason(post('کلیه مدارس استان فردا غیرحضوری و پیش دبستانی ها تعطیل خواهند بود', 'konkoor'), ot)).toBe('off_topic:closure');
    expect(offTopicReason(post('راهنمای استفاده از شاد در روزهای تعطیلی مدارس برای دانش‌آموزان تیزهوشان', 'tizhooshan'), ot)).toBeNull();
  });
  it('rejects admitted-student news (answer 9)', () => {
    expect(offTopicReason(post('آغاز ثبت نام پذیرفته شدگان کنکور دانشگاه آزاد ۱۴۰۵', 'konkoor'), ot)).toBe('off_topic:out_of_scope:پذیرفته شدگان');
  });
  it('rejects university and masters news for konkoor', () => {
    expect(offTopicReason(post('نتایج مصاحبه رشتهٔ فوریت‌های پزشکی دانشگاه آزاد برای داوطلبان اعلام شد', 'konkoor'), ot)).toBe('off_topic:out_of_scope:مصاحبه');
    expect(offTopicReason(post('زمان ثبت‌نام کنکور ارشد ۱۴۰۶ اعلام شد و داوطلبان باید', 'konkoor'), ot)).toBe('off_topic:out_of_scope:کنکور ارشد');
  });
  it('rejects konkur news in the tizhooshan vertical', () => {
    expect(offTopicReason(post('کارنامهٔ کنکور سراسری ۱۴۰۵ برای داوطلبان مدارس منتشر شد', 'tizhooshan'), ot)).toMatch(/^off_topic:out_of_scope:کنکور/);
  });
  it('rejects posts that only name grades outside the audience', () => {
    expect(offTopicReason(post('نمونه سوال ریاضی پایهٔ دوازدهم با پاسخنامهٔ کامل برای دانش‌آموزان', 'tizhooshan'), ot)).toBe('off_topic:grade:12');
    expect(offTopicReason(post('نمونه سوال ریاضی پایهٔ نهم فصل دو با پاسخنامهٔ کامل', 'tizhooshan'), ot)).toBe('off_topic:no_vertical_keyword');
    expect(offTopicReason(post('نمونه سوال آزمون تیزهوشان پایهٔ نهم با پاسخنامهٔ کامل', 'tizhooshan'), ot)).toBeNull();
  });
  it('general study posts need the exam name in nahaei (answer 2)', () => {
    expect(offTopicReason(post('بانک سوالات مفهومی شیمی دوازدهم تجربی همراه با پاسخنامه', 'nahaei'), ot)).toBe('off_topic:no_vertical_keyword');
    expect(offTopicReason(post('بانک سوالات امتحان نهایی شیمی دوازدهم همراه با پاسخنامه', 'nahaei'), ot)).toBeNull();
  });
});

describe('«پذیرش دانشجو» is about konkur, not about students (2026-12-31)', () => {
  const ot = cfg.off_topic;
  const p = (text: string, vertical: 'konkoor' | 'nahaei') => ({ text, hasText: true, vertical });
  it('keeps konkur news that names the admission council', () => {
    expect(offTopicReason(p('طرح جامع جایگزینی کنکور با امتحانات نهایی سه پایه در دست بررسی است. سوابق تحصیلی نقش تعیین‌کننده‌ای در پذیرش دانشجو خواهد داشت.', 'konkoor'), ot)).toBeNull();
    expect(offTopicReason(p('متقاضیان فاقد سابقه تحصیلی برای کنکور ۱۴۰۶ باید سابقه ایجاد کنند. طبق اطلاعیه دبیرخانه شورای سنجش و پذیرش دانشجو، متقاضیان باید برای دروس عمومی سابقه ایجاد کنند.', 'konkoor'), ot)).toBeNull();
  });
  it('still rejects news for students and other degrees', () => {
    expect(offTopicReason(p('شرایط وام دانشجویی برای پذیرش دانشجو و قبول‌شدگان کنکور اعلام شد و دانشجویان', 'konkoor'), ot)).toMatch(/out_of_scope:دانشجو/);
    expect(offTopicReason(p('زمان پذیرش دانشجوی دکتری بدون کنکور دانشگاه‌ها اعلام شد', 'konkoor'), ot)).toMatch(/out_of_scope/);
  });
});

describe('source signature phones (open question 3)', () => {
  const ad = readFiltersConfig().ad;
  it('does not count the channel\'s own signature phone as an ad', () => {
    expect(adReason({ text: 'نمونه سوال ریاضی پایه نهم همراه پاسخنامه 📞 09333840202', channel: 'tizline' }, ad)).toBeNull();
  });
  it('still counts another phone number', () => {
    expect(adReason({ text: 'نمونه سوال ریاضی پایه نهم، برای خرید تماس 09121234567', channel: 'tizline' }, ad)).toBe('ad:phone');
  });
});

describe('study files (Fatima, 2026-12-30; replaces answer 12)', () => {
  const cfg = readFiltersConfig();
  const types = readPostTypesConfig();
  const mat = (t: string) => materialReason(t, 'some_channel', types, cfg);
  it('rejects booklets, sample questions, question banks and book downloads', () => {
    expect(mat('📋جزوه جدید زبان انگلیسی استاد قریشی\n\n👈پایه دوازدهم ویژه نهایی')).toBe('off_topic:material:جزوه');
    expect(mat('جزوه‌های جمع‌بندی زیست برای کنکور')).toBe('off_topic:material:جزوه');
    expect(mat('📖 نمونه سوال دقت و سرعت\n📚 دفترچه دوم آزمون تیزهوشان ششم به هفتم')).toBe('off_topic:material:نمونه سوال');
    expect(mat('📋کتاب شیمی یازدهم برای نهایی\n👈رشته : مشترک\n📥 دانلـــود 📥')).toBe('off_topic:material:کتاب');
    expect(mat('بچه‌ها امتحان نهایی رو ۲۰ می‌گیری\nبرای همهٔ رشته‌ها\nکلی نمونه سوال تو فایل هست')).toBe('off_topic:material:نمونه سوال');
    expect(mat('دفترچه کامل سوالات آزمون تیزهوشان با پاسخ')).toBe('off_topic:material:دفترچه کامل سوالات');
  });
  it('news that only mentions a file, and study tips, pass', () => {
    expect(mat('سازمان سنجش اعلام کرد کارت ورود به جلسه کنکور ۱۲ بهمن منتشر می‌شود\nداوطلبان دفترچه راهنما را دانلود کنند و کتاب همراه نیاورند')).toBeNull();
    expect(mat('آموزش و پرورش اعلام کرد فروش جزوه در مدارس ممنوع است\nاین بخشنامه از ۱۲ دی اجرا می‌شود')).toBeNull();
    expect(mat('برای آزمون تیزهوشان نهم چطور برنامه‌ریزی کنیم؟\nهر روز از یک مبحث کتاب درسی تست بزن')).toBeNull();
  });
});
