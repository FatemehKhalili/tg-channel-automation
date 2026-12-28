# تحویل ۳ (نوشتن): وضعیت، ۲۷ دسامبر ۲۰۲۶

این کار متوقف شده تا تحویل‌های ۱ و ۲ پذیرفته شوند (طبق ترتیب بخش‌های ۲۰ و ۲۲).

## نمونه‌های آزمایشی اول

شش پست آزمایشی با پرامپت‌های قبلی نوشته شد. هیچ‌کدام منتشر یا در دیتابیس نوشته نشد.
- فقط یک متن مشکلی نداشت (Aryo_Nahaei/1309).
- Aryo_Nahaei/1378: تیتر برعکس منبع شد. منبع گفته بود «مثبت، نه قطعی»، ولی تیتر «قطعی شد» گفت. حرف یک نمایندهٔ مجلس هم تصمیم رسمی جلوه کرد.
- city_konkur/188142: تیتر نگفت که خبر فقط مال استان فارس است. پایهٔ نهم هم برای مخاطب کنکور بی‌ربط بود.
- tizland/32044: دروازهٔ کپی جلوی آن را سه بار گرفت. «تا پایان دوشنبه» به «روز دوشنبه» تبدیل شد و نشانی سامانه جا افتاد.
- city_konkur/188040 و tizland/32037: استخراج نکته‌ای پیدا نکرد، چون پرامپت استخراج فقط خبر می‌شناخت.
- متن‌ها جملهٔ پرکننده داشتند. پایان‌بندی کلی «برنامه‌ریزی خود را تنظیم کنید» تکرار می‌شد و تیترها نقطهٔ پایانی داشتند.

## تغییرهایی که روی شاخه است و هنوز با نمونه آزمایش نشده

- `prompts/fact-extractor.md`:
  - منفی‌ها، شرط‌ها، گوینده و سمت حفظ می‌شوند.
  - دو فیلد تازه دارد: `scope` (محدوده) و `certainty` با سه مقدار decided، said و resource.
  - برای study_content و guide هم نکته استخراج می‌کند. نوع پست ورودی استخراج است.
- `prompts/writer.md`:
  - حرف یک نفر باید با نام گوینده بیاید.
  - محدوده در تیتر می‌آید.
  - مهلت دقیق گفته می‌شود.
  - جملهٔ پرکننده ممنوع است و takeaway باید مشخص باشد.
- کنترل در کد (`certaintyProblem` در `src/lib/render.ts`): اگر همهٔ نکته‌ها said باشند، تیتر و متن نمی‌توانند بدون نام گوینده «قطعی شد» یا «تصویب شد» و مانند این‌ها بگویند.
- بازبینی دوم مدل (`prompts/verifier.md`، در `channel-writer`): پیش‌نویس با متن منبع فقط از نظر معنی مقایسه می‌شود. معیارها این‌هاست: ادعای برعکس، حرف یک نفر به‌جای تصمیم، محدوده یا مهلت اشتباه. اگر دو بار رد شود، پیش‌نویس `blocked` می‌ماند و به صف تأیید نمی‌رود.
- نقطهٔ پایان تیتر را کد حذف می‌کند.

## کار مانده

- همان شش پست و چند پست تازه را دوباره بنویسید. این اجرا قبل از تمام شدن متوقف شد.
- اثر بازبینی دوم را روی پست ۱۳۷۸ ببینید.

## Step 2: manual check of extracted facts (2026-12-28)

20 posts from the first automatic selection (status selected), extracted read-only (nothing written).

- 13 clean: facts, negations, speaker and scope right.
- 4 had relative dates ("فردا") that would be wrong on the day our post is read: 189007, 189076, 189232, 1460.
- 2 had invented fields: scope "سراسر کشور" on an institute's study plan (1440), compiler named as who (1440).
- 1 vacuous fact from a post that only says "click for the date" (sampadtest/3305).
- 1 dropped the minister's own caveat that pollution or cold may force online classes (1436).

Fix: the extractor gets the publication day (Persian calendar, Tehran) and turns امروز/فردا into the day and date;
scope only when the text says it; no who for compilers; no facts from posts that send the reader to a link or phone;
caveats kept as their own fact. Rerun on the 7: 6 fixed. Left: 1460 got scope "سراسر کشور" on a provincial fact.

Seen in passing: the selection includes posts from 25 آذر (two weeks old), e.g. sampadtest/3305 and konkoorex/4435.
