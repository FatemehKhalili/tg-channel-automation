# راهنمای اجرا (پیش‌نویس)

مسیرها و ساعت‌ها پیشنهادی‌اند و بعد از راه‌اندازی روی سرور واقعی تأیید می‌شوند.

## راه‌اندازی از صفر

1. نصب Node.js ۲۲
2. `git clone` مخزن در `/opt/tg-automation` و ساختن کاربر `tg`
3. `npm ci`
4. `cp .env.example .env` و پر کردن مقدارها
5. `npm run migrate`
6. `npm test`
7. `npm run agent:reader -- --dry-run`
8. `sudo cp deploy/tg-*.service deploy/tg-*.timer /etc/systemd/system/ && sudo systemctl daemon-reload && sudo systemctl enable --now tg-channel-reader.timer`

## ساعت اجرا (وقت تهران)

| ایجنت | زمان |
|---|---|
| channel-reader | ۰۲:۰۰، ۰۸:۰۰، ۱۴:۰۰، ۲۰:۰۰ |

(بقیهٔ ایجنت‌ها با تحویل‌های بعدی اضافه می‌شوند.)

## لاگ‌ها

خروجی هر ایجنت در journald و یک کپی در `logs/<agent>.log`. دیدن لاگ: `journalctl -u tg-channel-reader`.

## وقتی اجرا شکست خورد

اول لاگ همان اجرا را ببینید. اجرای دوباره امن است: خواننده با `on conflict do update` فقط بازدید و واکنش را به‌روز می‌کند و ردیف تکراری نمی‌سازد.

## خاموش و روشن کردن یک کانال منبع

در ویرایشگر جدول سوپابیس، ستون `active` همان کانال در `tg_sources`. یا با SQL:

```sql
update tg_sources set active = false where channel in
  ('tizhushan_nemunedolati','NahaeeFinal','amadegi_Nahaeii','Nahayi11');
```

(در ۸ دسامبر ۲۰۲۶، بعد از اولین اجرای واقعی، این چهار کانال خاموش شدند چون در هفتهٔ گذشته پستی نداشتند. tizhooshano که در گزارش روز اول بی‌پست بود دوباره پست می‌گذارد و روشن ماند. konkur_in و Mrkonkori روشن ماندند تا خطای preview_unavailable در لاگ دیده شود.)

## پشتیبان دیتابیس

[پس از ساخت پروژهٔ سوپابیس پر می‌شود]

## اجرای آزمایشی پایپ‌لاین (پیش از سرور)

1. در .env: `MODEL_PROVIDER`، `MODEL_API_KEY`، `MODEL_NAME`، `TELEGRAM_REVIEW_CHAT_ID` (گروه تأیید) و `TELEGRAM_PUBLISH_CHAT_ID` (کانال آزمایشی).
2. `npm run model:check`: فهرست مدل‌ها و یک فراخوانی آزمایشی.
3. `npm run agent:reader && npm run agent:filter`
4. `npm run agent:writer-pipeline -- --limit=6`: امتیازدهی، طبقه‌بندی other، استخراج واقعیت، نوشتن پیش‌نویس.
5. `npm run agent:review-bot`: کارت‌ها در گروه تأیید؛ تا وقتی تصمیم‌ها گرفته می‌شود روشن بماند.
6. `npm run agent:publisher -- --now`: پیش‌نویس‌های تأییدشده در کانال آزمایشی.

## اجرای محلی روی مک (تا وقتی سرور نداریم)

از ۱۶ دسامبر ۲۰۲۶ خواننده با launchd روی لپ‌تاپ زمان‌بندی شده است. فایل آن `deploy/launchd/com.tg-automation.channel-reader.plist` است و ساعت‌ها به وقت محلی مک (تهران) است: ۰۲:۰۰، ۰۸:۰۰، ۱۴:۰۰، ۲۰:۰۰. اگر مک در آن ساعت خواب باشد، launchd اجرا را یک بار پس از بیدار شدن انجام می‌دهد. اینترنت (و در صورت نیاز VPN) باید وصل باشد.

- نصب: `cp deploy/launchd/com.tg-automation.channel-reader.plist ~/Library/LaunchAgents/ && launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tg-automation.channel-reader.plist`
- اجرای فوری: `launchctl kickstart gui/$(id -u)/com.tg-automation.channel-reader`
- وضعیت: `launchctl print gui/$(id -u)/com.tg-automation.channel-reader`
- لاگ: `logs/launchd-channel-reader.out.log` و `logs/channel-reader.log`
- برداشتن: `launchctl bootout gui/$(id -u)/com.tg-automation.channel-reader`

## سرور بدون sudo (از ۲۶ دسامبر ۲۰۲۶)

وقتی دسترسی sudo نیست، همه‌چیز در پوشهٔ خانهٔ کاربر نصب می‌شود:

- کد: `~/tg-channel-automation` (روی سرور فعلی git نیست؛ ZIP شاخه از GitHub دانلود و باز شد)
- Node.js: `bash deploy/server/install-node.sh` آن را در `~/node` نصب می‌کند و به PATH در `~/.bashrc` اضافه می‌کند
- زمان‌بندی: crontab خود کاربر، هر ساعت `deploy/server/run-reader.sh` را صدا می‌زند و اسکریپت فقط در ساعت‌های ۰۲، ۰۸، ۱۴ و ۲۰ تهران خواننده را اجرا می‌کند:
  `(crontab -l 2>/dev/null; echo '0 * * * * bash $HOME/tg-channel-automation/deploy/server/run-reader.sh') | crontab -`
- لاگ: `logs/cron-channel-reader.log`
- اجرای فوری: `deploy/server/run-reader.sh --now`

زمان‌بندی لپ‌تاپ (launchd) و سرور نباید هم‌زمان روشن باشند.

سرور فعلی: Ubuntu 24.04، کاربر khalili، از طریق WireGuard؛ ساعت سیستم UTC است، پس کرون دقیقهٔ ۰ ساعت UTC یعنی ساعت‌های ۲:۳۰، ۸:۳۰، ۱۴:۳۰ و ۲۰:۳۰ تهران اجرا می‌شود. هشدار `kill EACCES` در `npm test` روی این سرور از vitest است و به ربات ربطی ندارد. از ۲۶ دسامبر زمان‌بندی لپ‌تاپ خاموش است (`launchctl bootout`)؛ برای روشن کردن دوباره:
`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.tg-automation.channel-reader.plist`

## پالایش، طبقه‌بندی و امتیازدهی روی سرور (از ۲۶ دسامبر ۲۰۲۶)

اسکریپت `deploy/server/run-pipeline.sh` را کرون هر ساعت در دقیقهٔ ۱۵ به وقت UTC صدا می‌زند، که دقیقهٔ ۴۵ به وقت تهران است:
- **۰۲:۴۵، ۰۸:۴۵، ۱۴:۴۵ و ۲۰:۴۵ تهران،** یعنی ۱۵ دقیقه بعد از هر خواندن: post-filter، بعد scorer با `--no-select`. این اجرا فقط امتیاز می‌دهد و انتخاب نمی‌کند.
- **۰۷:۴۵ تهران، روزی یک بار:** post-classifier، یعنی مدل روی پست‌هایی که قانون other داده است. بعد scorer اجرا می‌شود و انتخاب روز را انجام می‌دهد. سند ساعت ۰۷:۳۰ را گفته، ولی ساعت ۰۷:۴۵ با کرون ساعتی جور است.

خط کرون:
`(crontab -l 2>/dev/null; echo '15 * * * * bash $HOME/tg-channel-automation/deploy/server/run-pipeline.sh') | crontab -`

- **لاگ:** `logs/cron-pipeline.log`
- **اجرای فوری:** `--now-filter` یا `--now-daily`. دومی انتخاب روز را می‌سازد، پس آن را فقط وقتی بزنید که انتخاب امروز هنوز انجام نشده باشد.
- **قفل:** خواننده و این اسکریپت یک قفل مشترک دارند (`logs/.pipeline.lock`)، پس هم‌زمان اجرا نمی‌شوند.
- **اگر مدل جواب ندهد** (سقف رایگان، 503 یا قطعی شبکه): post-classifier دو بار و هر بار با یک دقیقه فاصله دوباره تلاش می‌کند. اگر باز هم نشد، خطا را در لاگ می‌نویسد و scorer با نوع‌های قانون ادامه می‌دهد. پست‌های other انتخاب نمی‌شوند و فردا دوباره به مدل فرستاده می‌شوند.
- **بیرون از این اسکریپت:** نوشتن پست، ربات تأیید و انتشار.

به‌روزرسانی کد از ZIP: فایل ZIP شاخه را در `~/Downloads` بگذارید، آن را با `python3 -m zipfile -e` در یک پوشهٔ موقت باز کنید، و محتوایش را با `cp -r <پوشه>/. ~/tg-channel-automation/` روی پوشهٔ برنامه کپی کنید. فایل‌های `.env`، `node_modules` و `logs` در ZIP نیستند و دست نمی‌خورند. خط‌های کرون هم سر جایشان می‌مانند. `npm ci` فقط وقتی لازم است که `package-lock.json` عوض شده باشد.

## خوانندهٔ اکانت کاربر (konkur_in و Mrkonkori)

این خواننده استثنای ۲۷ دسامبر است و جزئیاتش در docs/decisions.md آمده. ورود یک بار و روی سرور انجام می‌شود، چون نشست باید همان‌جا بماند که کرون اجرا می‌شود.

1. با شماره‌ی اکانتی که قرار است استفاده شود، وارد https://my.telegram.org شوید. بخش «API development tools» را باز کنید و یک app بسازید. اسم و توضیحش هرچیزی می‌تواند باشد. `api_id` و `api_hash` را بردارید.
2. روی سرور، با `nano ~/tg-channel-automation/.env` این دو خط را اضافه کنید: `TG_API_ID=...` و `TG_API_HASH=...`
3. بعد از هر به‌روزرسانی‌ای که package-lock.json را عوض کرده، یک بار `npm ci` را اجرا کنید.
4. `cd ~/tg-channel-automation && npm run tg:login` را اجرا کنید. شمارهٔ تلفن، کدی که در تلگرام می‌آید و رمز دومرحله‌ای را (اگر اکانت رمز دارد) خودتان در ترمینال وارد کنید. نشست در `secrets/tg-user.session` ذخیره می‌شود.
5. برای امتحان، `npm run agent:user-reader -- --dry-run` را اجرا کنید. این دستور چیزی در دیتابیس نمی‌نویسد. از این به بعد، `run-reader.sh` خودش هر بار بعد از خوانندهٔ وب این خواننده را هم اجرا می‌کند. لاگش در `logs/cron-user-reader.log` است.

برای خاموش کردن، فایل `secrets/tg-user.session` را پاک کنید. نشست را از داخل تلگرام هم می‌شود بست: Settings ← Devices.


## نوشتن، تأیید و انتشار روی سرور

- **نوشتن:** `run-pipeline.sh` بعد از انتخاب روزانهٔ ۰۷:۴۵، استخراج نکته‌ها (فقط پست‌های ۷ روز اخیر) و نویسنده را اجرا می‌کند. کارت‌ها چند دقیقه بعد به گروه تأیید می‌روند.
- **ربات تأیید:** `deploy/server/run-review-bot.sh`، هر ۵ دقیقه از cron. اگر ربات در حال اجراست کاری نمی‌کند؛ اگر افتاده باشد دوباره روشنش می‌کند. لاگ: `logs/cron-review-bot.log`. ربات فقط باید یک‌جا روشن باشد.
- **انتشار:** `deploy/server/run-publisher.sh`، هر ۱۵ دقیقه از cron. در هر ساعت منشور، از هر کانال یک پست تأییدشده. لاگ: `logs/cron-publisher.log`.
  - با `TELEGRAM_PUBLISH_CHAT_ID` در `.env` همه‌چیز به کانال تست می‌رود.
  - کانال‌های واقعی فقط با `PUBLISH_TO_REAL_CHANNELS=yes` در `.env` باز می‌شوند.
- خط‌های cron:
  `(crontab -l 2>/dev/null; echo '*/5 * * * * bash $HOME/tg-channel-automation/deploy/server/run-review-bot.sh'; echo '*/15 * * * * bash $HOME/tg-channel-automation/deploy/server/run-publisher.sh') | crontab -`
- `.env` سرور این سه را لازم دارد: `TELEGRAM_BOT_TOKEN`، `TELEGRAM_REVIEW_CHAT_ID`، `TELEGRAM_PUBLISH_CHAT_ID`.
