# راهنمای اجرا

## راه‌اندازی از صفر روی یک سرور تازه

این روش دسترسی ادمین (sudo) و git لازم ندارد. سرور فعلی همین‌طور راه افتاده است: Ubuntu 24.04، کاربر khalili، از طریق WireGuard.

1. **کد:** مخزن را در `~/tg-channel-automation` بگذارید. اگر git هست: `git clone` و `git checkout <شاخه>`. اگر نیست: ZIP شاخه را از GitHub دانلود کنید و این دو دستور را بزنید:
   - `python3 -m zipfile -e <فایل>.zip /tmp/tg`
   - `cp -r /tmp/tg/<پوشه>/. ~/tg-channel-automation/`
2. **Node.js ۲۲:** `bash ~/tg-channel-automation/deploy/server/install-node.sh`. این اسکریپت Node را در `~/node` نصب و به PATH اضافه می‌کند. بعدش ترمینال را ببندید و دوباره باز کنید.
3. **وابستگی‌ها:** `cd ~/tg-channel-automation && npm ci`
4. **تنظیمات:** `cp .env.example .env` و پر کردنش با یک ویرایشگر متن (روی سروری که nano ندارد، با ویرایشگر محیط گرافیکی، مثلاً `mousepad .env` در XFCE). همهٔ کلیدها فقط در همین فایل‌اند و نه در کد و گیت. توضیح هر کدام در خود فایل است.
5. **دیتابیس:** `npm run migrate`. همهٔ جدول‌ها، نقش جدای نویسنده (`tg_writer`) و RLS را می‌سازد. اجرای دوباره امن است.
6. **تست:** `npm test`. هشدار `kill EACCES` روی بعضی سرورها از vitest است و مشکلی نیست.
7. **امتحان بدون نوشتن:**
   - `npm run agent:reader -- --dry-run`
   - `npm run agent:filter -- --dry-run`
   - `npm run model:check`
8. **زمان‌بندی:** این چهار خط کرون را اضافه کنید:

```bash
(crontab -l 2>/dev/null
 echo '0 * * * * bash $HOME/tg-channel-automation/deploy/server/run-reader.sh'
 echo '15 * * * * bash $HOME/tg-channel-automation/deploy/server/run-pipeline.sh'
 echo '*/5 * * * * bash $HOME/tg-channel-automation/deploy/server/run-review-bot.sh'
 echo '*/15 * * * * bash $HOME/tg-channel-automation/deploy/server/run-publisher.sh') | crontab -
```

9. **بررسی:** پنج دقیقه بعد، `tail logs/cron-review-bot.log` باید `listening for decisions` را نشان بدهد.

**اگر سرور sudo دارد،** به‌جای کرون می‌شود systemd گذاشت. نمونهٔ خواننده در `deploy/tg-channel-reader.service` و `.timer` است. ولی ساده‌تر همان کرون است.

**هیچ‌وقت دو جا هم‌زمان زمان‌بندی نکنید**، مثلاً لپ‌تاپ و سرور با هم. ربات تأیید هم فقط باید یک‌جا روشن باشد، وگرنه تلگرام به یکی از دو ربات خطای conflict می‌دهد.

## ساعت اجرا (وقت تهران)

اسکریپت‌ها ساعت تهران را خودشان با `TZ=Asia/Tehran` حساب می‌کنند. پس ساعت سیستم سرور مهم نیست.

| اسکریپت | کرون | چه چیزی، چه ساعتی |
|---|---|---|
| `run-reader.sh` | هر ساعت | ساعت‌های ۰۲:۳۰، ۰۸:۳۰، ۱۴:۳۰ و ۲۰:۳۰: channel-reader، بعد user-reader (اگر اکانتش وارد شده باشد) |
| `run-pipeline.sh` | هر ساعت، دقیقهٔ ۱۵ | ساعت‌های ۰۲:۴۵، ۰۸:۴۵، ۱۴:۴۵ و ۲۰:۴۵: post-filter و scorer بدون انتخاب. ساعت ۰۸:۴۵ و ۲۰:۴۵ بعدش metrics-collector و dashboard-builder |
| `run-pipeline.sh` | همان | ساعت ۰۷:۴۵، روزی یک بار: post-classifier، scorer با انتخاب روز، fact-extractor (پست‌های ۷ روز اخیر)، channel-writer، reach-predictor، backup |
| `run-review-bot.sh` | هر ۵ دقیقه | ربات تأیید همیشه روشن است. اگر افتاده باشد، دوباره روشن می‌شود. ربات هر دقیقه نسخهٔ کد را با نسخه‌ای که با آن روشن شده مقایسه می‌کند. اگر کد عوض شده باشد، خودش تمیز بسته می‌شود و cron با کد تازه روشنش می‌کند. سیگنال فرستاده نمی‌شود، چون این سرور اجازه نمی‌دهد. |
| `run-publisher.sh` | هر ۱۵ دقیقه | در ساعت‌های منشور هر کانال یک پست تأییدشده منتشر می‌کند (`publish_slots` در `channels/*.json`). اگر تا ۹۰ دقیقه بعد از یک ساعت منشور انتشار نشد، آن نوبت از دست می‌رود |

خواننده و پایپ‌لاین یک قفل مشترک دارند (`logs/.pipeline.lock`) و هم‌زمان اجرا نمی‌شوند. ربات و انتشار هر کدام قفل خودشان را دارند.

## انتشار: کانال تست و کانال واقعی

- اگر `TELEGRAM_PUBLISH_CHAT_ID` در `.env` باشد، همه‌چیز به همان کانال تست می‌رود.
- کانال واقعی فقط وقتی باز است که `TELEGRAM_PUBLISH_CHAT_ID` خالی باشد و `PUBLISH_TO_REAL_CHANNELS=yes` باشد.
- کانالی که `telegram_chat` منشورش هنوز «@نام_کانال_خودمان» است، همیشه رد می‌شود.
- ربات در هر کانال فقط ادمین با اجازهٔ Post Messages است.
- برای خواندن بازدید، کانال باید عمومی باشد و یوزرنیم داشته باشد. کانال تست فعلی: `@nokhbeganjavan_test`.

## تأیید و رد خودکار

قانون‌ها در `docs/auto-review-rules.md` است. ربات تأیید خودش بررسی را انجام می‌دهد و خط کرون تازه‌ای لازم نیست.

- **امتحان بدون تغییر:** `npm run auto:trial -- --limit=20`. قانون‌ها را روی پیش‌نویس‌هایی که انسان قبلاً تأیید یا رد کرده اجرا و مقایسه می‌کند. چیزی نمی‌نویسد و نمی‌فرستد.
- **برگشت به تأیید دستی:** `sed -i 's/"mode": "auto"/"mode": "human"/' ~/tg-channel-automation/config/auto_review.json`. ربات تا چند دقیقه بعد خودش با تنظیم تازه بالا می‌آید. به‌روزرسانی با ZIP این فایل را به حالت auto برمی‌گرداند.
- **دیدن تصمیم‌ها:** `grep automatically ~/tg-channel-automation/logs/cron-review-bot.log | tail`

## لاگ‌ها

| لاگ | چه چیزی |
|---|---|
| `logs/cron-channel-reader.log`، `logs/cron-user-reader.log` | خواندن منبع‌ها |
| `logs/cron-pipeline.log` | پالایش، امتیاز، انتخاب، نوشتن، پیش‌بینی، آمار، داشبورد، پشتیبان |
| `logs/cron-review-bot.log` | کارت‌ها و تصمیم‌ها (چه کسی تأیید یا رد کرد) |
| `logs/cron-publisher.log` | هر انتشار با شمارهٔ پیام |
| `logs/<agent>.log` | خروجی هر ایجنت، با سطر شروع و پایان هر اجرا |

دیدن سریع: `tail -n 30 ~/tg-channel-automation/logs/cron-pipeline.log`

## وقتی یک اجرا شکست خورد

1. سطر `ERROR` یا `failed` را در لاگ همان اسکریپت پیدا کنید.
2. اجرای دوباره امن است:
   - خواننده ردیف تکراری نمی‌سازد و فقط بازدید و واکنش را به‌روز می‌کند.
   - هر ایجنت فقط ردیف‌هایی را برمی‌دارد که وضعیتشان برای خودش است.
   - هیچ ایجنتی ردیفی را پاک نمی‌کند.
3. خطاهای رایج:
   - **مدل: 429 یا 503.** سقف دقیقه‌ای مدل رایگان پر شده است. کد خودش سه بار با فاصله صبر می‌کند و دوباره تلاش می‌کند. اگر باز هم نشد، همان پست‌ها اجرای بعدی برداشته می‌شوند. اگر پیام «daily quota» است، تا فردا صبر کنید.
   - **`preview_unavailable`:** کانال منبع پیش‌نمایش وب را بسته است. این کانال‌ها را فقط user-reader می‌خواند.
   - **`fetch failed`:** قطعی شبکه است. اجرای بعدی خودش جبران می‌کند. برای پر کردن روزهای از دست رفته: `npm run agent:reader -- --since-days=5`.
   - **ربات: `409 Conflict`:** ربات در جای دیگری هم روشن است. یکی را خاموش کنید.
4. اگر نویسنده پیش‌نویس را `blocked` کرد، یعنی دروازهٔ شباهت یا بازبینی معنی آن را نگه داشته است. دلیلش در `logs/channel-writer.log` است.

## اجرای دستی یک ایجنت

همه از پوشهٔ `~/tg-channel-automation`. اول همیشه با `--dry-run` امتحان کنید.

- یک بخش پایپ‌لاین همین حالا:
  - `bash deploy/server/run-pipeline.sh --now-filter`
  - `bash deploy/server/run-pipeline.sh --now-daily`. این یکی انتخاب روز را می‌سازد. پس فقط وقتی بزنید که انتخاب امروز انجام نشده باشد.
- خواندن همین حالا: `bash deploy/server/run-reader.sh --now`
- یک ایجنت تنها: `npm run agent:<نام> -- --dry-run`. فهرست نام‌ها در README است.
- نوشتن فقط برای چند پست مشخص: لینک‌ها را هر کدام در یک سطر در یک فایل بنویسید و بزنید:
  - `npm run agent:fact-extractor -- --only=<فایل>`
  - `npm run agent:channel-writer -- --only=<فایل>`
- انتشار همهٔ تأییدشده‌ها همین حالا، بی‌توجه به ساعت منشور: `npm run agent:publisher -- --now`

## پشتیبان دیتابیس

- **سوپابیس:** طبق مستندات خود سوپابیس، از پروژه‌ها روزانه پشتیبان گرفته می‌شود (Database ← Backups در پنل). ولی نگه داشتن و دانلود آن در پلن رایگان محدود است، و خود سوپابیس توصیه می‌کند پروژه‌های رایگان خودشان هم خروجی بگیرند.
- **پشتیبان خودمان:** `npm run backup` هر روز ساعت ۰۷:۴۵ در `run-pipeline.sh` اجرا می‌شود. همهٔ جدول‌های tg_ را در `backups/<تاریخ>/<جدول>.json.gz` روی سرور می‌گذارد و هفت روز آخر را نگه می‌دارد. pg_dump لازم ندارد.
- **برگرداندن:**
  1. یک دیتابیس خالی بسازید و `DATABASE_URL` را به آن بدهید.
  2. `npm run migrate`
  3. `npm run backup -- --restore=backups/<تاریخ>`
  4. شمارنده‌های id خودشان بعد از ردیف‌های برگشته تنظیم می‌شوند.
- برای امنیت بیشتر، گاهی پوشهٔ `backups/` را از سرور جای دیگری هم کپی کنید.

## داشبورد

`dashboard-builder` روزی دو بار `dashboard/index.html` را می‌سازد. صفحه استاتیک است و کلید یا اتصال دیتابیس ندارد. طبق بخش ۱۶ سند، پشت یک ریورس‌پراکسی روی همین سرور سرو می‌شود، بدون فریمورک و بدون لاگین. پراکسی فقط پوشهٔ `dashboard/` را نشان می‌دهد. `.env`، لاگ‌ها، پشتیبان‌ها و `secrets/` بیرون از آن‌اند.

**چه چیزی از مدیر سرور لازم است:**
1. دسترسی sudo برای یک بار نصب، یا اینکه مدیر سرور خودش Caddy را نصب کند.
2. یکی از این دو:
   - یک دامنه یا زیردامنه (مثلاً `dashboard.<دامنه>`) که به IP عمومی سرور اشاره کند، و باز بودن پورت‌های ۸۰ و ۴۴۳. با این، Caddy خودش گواهی HTTPS می‌گیرد.
   - بدون دامنه: یک پورت (مثلاً ۸۰۸۰) که از جایی که تیم کار می‌کند باز باشد. صفحه با HTTP و آدرس `http://<IP سرور>:8080` باز می‌شود. HTTPS بدون دامنه گواهی معتبر ندارد.
3. اگر سرور فقط از WireGuard در دسترس است، مثل سرور فعلی، داشبورد فقط برای کسانی باز می‌شود که به WireGuard وصل‌اند، مگر اینکه مدیر سرور پورتی را بیرون باز کند.

**نصب، با sudo (بدون git و nano):**
1. `sudo apt install -y caddy </dev/null`
2. فایل نمونه را با جای‌گذاری دو مقدار کپی کنید. مقدار اول یکی از این دو است: دامنه، یا `:8080` اگر دامنه ندارید.
   `sed -e "s#DASHBOARD_HOST#dashboard.example.com#" -e "s#DASHBOARD_DIR#$HOME/tg-channel-automation/dashboard#" ~/tg-channel-automation/deploy/dashboard/Caddyfile | sudo tee /etc/caddy/Caddyfile`
3. Caddy باید بتواند پوشه را بخواند: `chmod o+x $HOME $HOME/tg-channel-automation && chmod -R o+rX $HOME/tg-channel-automation/dashboard`
4. `sudo systemctl --no-ask-password reload-or-restart caddy </dev/null`. بعد آدرس را در مرورگر باز کنید.

**سرور فعلی (فقط WireGuard، بدون دامنه):** بیننده‌ها، با WireGuard روشن، `http://10.247.250.1:8080` را باز می‌کنند. این آدرس میزبان است و باید پورت 8080 را به سرور فوروارد کند، همان‌طور که 3389 را برای ریموت دسکتاپ فوروارد می‌کند. آدرس خود سرور `10.247.15.10` است و از دستگاه‌های WireGuard مستقیم باز نمی‌شود. تنظیماتش `deploy/dashboard/Caddyfile.wireguard` است و فقط پوشهٔ `/srv/tg-dashboard` را نشان می‌دهد، پس پوشهٔ خانه، `.env` و لاگ‌ها بسته می‌مانند.

1. پوشه: `sudo mkdir -p /srv/tg-dashboard && sudo chown khalili: /srv/tg-dashboard && sudo chmod 755 /srv/tg-dashboard`
2. مسیر در `.env`: `cd ~/tg-channel-automation && sed -i -e '/^DASHBOARD_OUTPUT_DIR=/d' -e '$a\' .env && echo 'DASHBOARD_OUTPUT_DIR=/srv/tg-dashboard' >> .env`
3. نسخهٔ اول: `npm run --silent agent:dashboard && chmod 644 /srv/tg-dashboard/index.html`
4. نصب: `sudo apt update </dev/null && sudo apt install -y caddy </dev/null`
5. تنظیمات: `sudo cp ~/tg-channel-automation/deploy/dashboard/Caddyfile.wireguard /etc/caddy/Caddyfile && sudo systemctl --no-ask-password reload-or-restart caddy </dev/null`
6. بررسی: `curl` روی `http://10.247.15.10:8080/` باید 200 و روی `http://10.247.15.10:8080/.env` باید 404 بدهد. `systemctl is-active caddy` باید `active` و `systemctl is-enabled caddy` باید `enabled` باشد.

- **بعد از ری‌استارت:** Caddy خودش بالا می‌آید. روی همهٔ آدرس‌های سرور گوش می‌دهد و نه فقط `10.247.15.10`، تا اگر شبکه دیر آماده شد یا آدرس عوض شد هم بالا بیاید. درخواست‌هایی که از IP عمومی برسند رد می‌شوند.
- **اگر صفحه روی سرور باز می‌شود ولی از دستگاه وصل به WireGuard نه:** فوروارد پورت هنوز برقرار نیست. مدیر سرور باید TCP `10.247.250.1:8080` را به `10.247.15.10:8080` فوروارد کند، فقط داخل WireGuard و نه رو به اینترنت. فرقی ندارد که میزبان آدرس مبدأ را عوض کند یا نه.
- **چرا `</dev/null` و `--no-ask-password`:** این سرور فرستادن سیگنال را حتی با sudo نمی‌گذارد («Permission denied»). `systemctl start` در ترمینال یک برنامهٔ کمکی به نام `systemd-tty-ask-password-agent` باز می‌کند و در پایان با سیگنال می‌بنددش. این‌جا بسته نمی‌شود و دستور می‌ماند. `apt` هم از همین راه گیر می‌کند. وقتی ورودی ترمینال نباشد، آن برنامه اصلاً باز نمی‌شود.
- **اگر `apt` گیر کرد و `dpkg -l caddy` حالت `iF` داشت:** تب گیرکرده را ببندید و `sudo dpkg --configure -a </dev/null` را بزنید. اگر گفت قفل دست برنامهٔ دیگری است، بعد از ری‌استارت سرور دوباره بزنید. حالت درست `ii` است.
- **برگرداندن:** `sudo systemctl --no-ask-password disable caddy </dev/null && sudo caddy stop`. این روش سیگنال نمی‌فرستد، چون روی این سرور `kill` بسته بوده است.

**رمز:** سند گفته داشبورد لاگین ندارد. تا وقتی صفحه فقط از WireGuard یا شبکهٔ داخلی باز است، رمز لازم نیست. اگر از اینترنت باز شد، نام کاربری و رمز لازم است و این تصمیم در docs/decisions.md هم نوشته می‌شود.

**دامنه، باز از اینترنت:** یکی از این دو حالت. رمز را اسکریپت در ترمینال می‌پرسد و نشان نمی‌دهد. فقط هش آن در `/etc/caddy/Caddyfile` روی سرور می‌ماند و در مخزن، چت یا history نمی‌آید.

- **الف) پورت‌های 80 و 443 به سرور فوروارد شده‌اند:** رکورد A دامنه به IP عمومی میزبان، فوروارد TCP 80 و 443 به `10.247.15.10`، بعد `sudo bash ~/tg-channel-automation/deploy/dashboard/set-domain.sh direct <دامنه>`. گواهی HTTPS را خود Caddy می‌گیرد و تمدید می‌کند. اسکریپت را بعد از فوروارد بزنید، چون گرفتن گواهی به آن نیاز دارد و تلاش‌های ناموفق سقف دارند. 8080 مثل قبل فقط برای شبکهٔ داخلی و بدون رمز می‌ماند و نباید رو به اینترنت فوروارد شود.
- **ب) وب‌سرور خود میزبان دامنه و HTTPS را دارد:** اول `sudo bash ~/tg-channel-automation/deploy/dashboard/set-domain.sh proxy <دامنه>`، بعد مدیر میزبان درخواست‌های دامنه را به `http://10.247.15.10:8080` می‌فرستد. ترتیب مهم است: درخواست‌ها از IP خصوصی میزبان می‌رسند، پس تنها چیزی که جلوی اینترنت را می‌گیرد رمز است. در این حالت 8080 برای همه، حتی از WireGuard، رمز می‌خواهد. وب‌سرور میزبان باید سرآیند `Authorization` را دست‌نخورده رد کند و صفحه را کش نکند.
- **عوض کردن رمز:** همان دستور را دوباره بزنید. نام کاربری `team` است، مگر اینکه نام دیگری را آرگومان سوم بدهید.
- **برگشت به حالت فقط WireGuard:** اول مدیر میزبان راه اینترنت را ببندد، بعد مرحلهٔ ۵ بالا را دوباره بزنید.

## خاموش و روشن کردن یک کانال منبع

در ویرایشگر جدول سوپابیس، ستون `active` همان کانال در `tg_sources` را عوض کنید. یا با SQL: `update tg_sources set active = false where channel = '<نام>';`. کانال تازه یک سطر در `config/sources.csv` است.

## خوانندهٔ اکانت کاربر (konkur_in و Mrkonkori)

این خواننده استثنای ۲۷ دسامبر است و جزئیاتش در docs/decisions.md آمده. ورود یک بار و روی سرور انجام می‌شود.

1. با شمارهٔ همان اکانت وارد https://my.telegram.org شوید. در بخش «API development tools» یک app بسازید و `api_id` و `api_hash` را بردارید.
2. در `.env` سرور این دو را بگذارید: `TG_API_ID=...` و `TG_API_HASH=...`
3. `npm run tg:login` را بزنید. شماره، کد تلگرام و رمز دومرحله‌ای را خودتان در ترمینال وارد کنید. نشست در `secrets/tg-user.session` ذخیره می‌شود.
4. برای امتحان: `npm run agent:user-reader -- --dry-run`. از این به بعد `run-reader.sh` خودش آن را هم اجرا می‌کند.

برای خاموش کردن، `secrets/tg-user.session` را پاک کنید یا نشست را از تلگرام ببندید (Settings ← Devices).

## به‌روزرسانی کد روی سرور بدون git

1. ZIP شاخه را دانلود کنید.
2. آن را با `python3 -m zipfile -e` در یک پوشهٔ موقت باز کنید.
3. با `cp -r <پوشه>/. ~/tg-channel-automation/` روی پوشهٔ برنامه کپی کنید.

فایل‌های `.env`، `node_modules`، `logs`، `secrets`، `backups` و `dashboard` در ZIP نیستند و دست نمی‌خورند. `npm ci` فقط وقتی لازم است که `package-lock.json` عوض شده باشد. اگر مایگریشن تازه آمده، اول `npm run migrate` را بزنید.

## اجرای محلی روی مک (فقط برای آزمایش)

تا ۲۶ دسامبر خواننده با launchd روی لپ‌تاپ اجرا می‌شد. فایلش `deploy/launchd/com.tg-automation.channel-reader.plist` است. الان خاموش است و فایلش در `~/Library/LaunchAgents.disabled` است، تا با ورود به مک دوباره روشن نشود. تا وقتی سرور زمان‌بندی دارد، روشنش نکنید.
