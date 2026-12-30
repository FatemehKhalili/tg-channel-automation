# tg-automation

پست‌های کانال‌های عمومی تلگرام را می‌خواند، پالایش و امتیازدهی می‌کند، از نکته‌های پست‌های انتخاب‌شده برای سه کانال خودمان (نهایی، کنکور، تیزهوشان) متن تازه می‌نویسد، با تأیید انسانی در یک گروه تلگرام منتشر می‌کند، و بازدید و عضو را اندازه می‌گیرد.

راه‌اندازی کامل روی سرور، لاگ‌ها، کار در زمان خطا و پشتیبان در [docs/runbook.md](docs/runbook.md) است.

## پیش‌نیازها

- Node.js ۲۲ (روی سروری که دسترسی ادمین ندارد: `bash deploy/server/install-node.sh`، که Node را در `~/node` نصب می‌کند)
- یک دیتابیس پستگرس و رشتهٔ اتصال آن. پروژهٔ فعلی روی سوپابیس است، ولی کد فقط از `DATABASE_URL` می‌خواند و روی هر پستگرسی کار می‌کند.
- یک ربات تلگرام (از BotFather)، یک گروه تأیید که ربات عضو آن است، و کانال‌هایی که ربات در آن‌ها ادمین با اجازهٔ Post Messages است
- یک کلید مدل (فعلاً Gemini رایگان)

## نصب

```bash
npm ci
cp .env.example .env      # مقدارها را پر کنید؛ توضیح هر کدام در خود فایل است
npm run migrate           # همهٔ فایل‌های migrations/ به ترتیب؛ اجرای دوباره امن است
npm test                  # تست‌های واحد
```

تست‌های دیتابیسی فقط وقتی اجرا می‌شوند که `TEST_DATABASE_URL` به یک دیتابیس آزمایشی خالی اشاره کند. این تست‌ها جدول‌ها را پاک می‌کنند؛ هرگز دیتابیس اصلی را به آن ندهید:

```bash
TEST_DATABASE_URL=postgres://user@host:5432/tgtest npx vitest run tests/integration
```

## ایجنت‌ها و دستور اجرای دستی

هر ایجنت با `--dry-run` چیزی در دیتابیس نمی‌نویسد و چیزی نمی‌فرستد؛ اول همین‌طور امتحانش کنید.

| ایجنت | دستور | کار |
|---|---|---|
| channel-reader | `npm run agent:reader` | خواندن صفحهٔ عمومی کانال‌های منبع (`--channel=<name>`، `--since-days=N`) |
| user-reader | `npm run agent:user-reader` | فقط konkur_in و Mrkonkori، با اکانت کاربر؛ تا ورود انجام نشده کاری نمی‌کند |
| post-filter | `npm run agent:filter` | رد تبلیغ، خارج از موضوع و تکراری با دلیل (`--recheck` برای بازبینی ردشده‌ها) |
| post-classifier | `npm run agent:classifier` | مدل، فقط برای پست‌هایی که قانون نوعشان را other داده |
| scorer | `npm run agent:scorer` | امتیاز و انتخاب روزانه (`--no-select` فقط امتیاز) |
| fact-extractor | `npm run agent:fact-extractor` | مدل: نکته‌های پست‌های انتخاب‌شده (`--since-days=7`، `--only=<فایل لینک‌ها>`) |
| channel-writer | `npm run agent:channel-writer` | مدل: پیش‌نویس از روی نکته‌ها، با نقش دیتابیسی جدا که متن منبع را نمی‌بیند؛ دروازهٔ شباهت و بازبینی معنی |
| reach-predictor | `npm run agent:predictor` | پیش‌بینی بازدید هر پیش‌نویس (فاز صفر و یک) |
| review-bot | `npm run agent:review-bot` | کارت‌ها در گروه تأیید با سه دکمه؛ همیشه روشن (`--once` یک دور) |
| publisher | `npm run agent:publisher` | انتشار در ساعت‌های منشور (`--now` همهٔ تأییدشده‌ها همین حالا) |
| metrics-collector | `npm run agent:metrics` | بازدید و واکنش هر پست (هر ساعت)، بازدید ۲۴ و ۷۲ ساعته و عضو کانال، از صفحهٔ عمومی |
| dashboard-builder | `npm run agent:dashboard` | صفحهٔ HTML داشبورد در `dashboard/index.html` |

ابزارها:

| دستور | کار |
|---|---|
| `npm run backup` | کپی همهٔ جدول‌های tg_ در `backups/<تاریخ>/`، هفت روز نگه داشته می‌شود؛ `-- --restore=backups/<تاریخ>` برای برگرداندن |
| `npm run model:check` | فهرست مدل‌ها و یک فراخوانی آزمایشی |
| `npm run label:sample` / `npm run label:score -- <csv>` | نمونهٔ برچسب‌زنی دستی و جدول دقت (docs/accuracy.md) |
| `npm run tg:login` | ورود یک‌بارهٔ اکانت کاربر برای user-reader |
| `npm run drafts:withdraw` | پس گرفتن پیش‌نویس‌های در انتظار |

## زمان‌بندی (وقت تهران)

روی سرور با crontab خود کاربر و اسکریپت‌های `deploy/server/`. اسکریپت‌ها ساعت تهران را خودشان حساب می‌کنند، پس ساعت سیستم سرور مهم نیست.

| ایجنت | زمان |
|---|---|
| channel-reader و user-reader | ۰۲:۳۰، ۰۸:۳۰، ۱۴:۳۰، ۲۰:۳۰ |
| post-filter و scorer بدون انتخاب | ۰۲:۴۵، ۰۸:۴۵، ۱۴:۴۵، ۲۰:۴۵ |
| metrics-collector و dashboard-builder | هر ساعت، دقیقهٔ ۴۵ |
| post-classifier، scorer با انتخاب روز، fact-extractor، channel-writer، reach-predictor، backup | ۰۷:۴۵، روزی یک بار، به همین ترتیب |
| review-bot | همیشه روشن؛ کرون هر ۵ دقیقه اگر افتاده باشد دوباره روشنش می‌کند |
| publisher | کرون هر ۱۵ دقیقه؛ در ساعت‌های منشور هر کانال یک پست (تیزهوشان ۰۸:۳۰، ۱۴:۰۰، ۲۰:۳۰ · نهایی ۱۰:۰۰، ۱۶:۰۰، ۲۱:۰۰ · کنکور ۰۹:۳۰، ۱۳:۰۰، ۱۷:۳۰، ۲۱:۰۰) |

## پیکربندی

- `config/sources.csv`: فهرست کانال‌های منبع (`channel,vertical,note`، بدون @). اضافه کردن کانال یک سطر است.
- `config/filters.json`: واژگان تبلیغ، خارج از موضوع، کلیدواژه‌های هر حوزه و استثناها. تغییرش دیپلوی نمی‌خواهد و از اجرای بعدی پالایش اعمال می‌شود.
- `config/post_types.json`: قانون‌های نوع پست و نام سازمان‌های رسمی. `config/official_sources.json`: دامنه‌ها و نام منبع‌های رسمی. `config/scoring.json`: وزن‌ها، سقف‌ها و تعداد پست روزانه.
- `config/whitelist.json`: عبارت‌های رسمی که دروازهٔ شباهت آن‌ها را نمی‌شمارد. `config/synonyms.json`: شکل‌های دیگر یک واژه.
- `config/user_channels.json`: کانال‌هایی که با اکانت کاربر خوانده می‌شوند.
- `channels/<کانال>.json`: منشور هر کانال: مخاطب، موضوع‌ها، لحن، حداکثر طول، چیدمان، امضا، ساعت‌های انتشار و `telegram_chat`.
- `prompts/*.md`: متن پرامپت‌ها؛ نسخهٔ هر پرامپت کنار هر پیش‌نویس ذخیره می‌شود.

## مستندات

- [docs/runbook.md](docs/runbook.md): راه‌اندازی از صفر، ساعت‌ها، لاگ‌ها، وقتی اجرا شکست خورد، اجرای دستی، پشتیبان
- [docs/decisions.md](docs/decisions.md): هر جا سند دو راه داشت، کدام انتخاب شد و چرا
- [docs/data-notes.md](docs/data-notes.md): آنچه از صفحهٔ وب تلگرام دیده شد
- [docs/accuracy.md](docs/accuracy.md): ۲۰۰ پست برچسب‌خورده و دقت فیلترها
