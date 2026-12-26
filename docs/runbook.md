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
