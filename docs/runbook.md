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
  ('tizhooshano','tizhushan_nemunedolati','Nahayi11','amadegi_Nahaeii','NahaeeFinal');
```

(این همان پنج کانال بی‌پست گزارش روز اول است؛ بعد از اولین `npm run agent:reader` یک بار اجرا شود.)

## پشتیبان دیتابیس

[پس از ساخت پروژهٔ سوپابیس پر می‌شود]
