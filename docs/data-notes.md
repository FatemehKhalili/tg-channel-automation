# یادداشت‌های داده: صفحهٔ وب تلگرام

تاریخ بررسی: ۸ دسامبر ۲۰۲۶ (۱۷ آذر ۱۴۰۵). صفحه‌ها: t.me/s/city_konkur و t.me/s/tizhooshani_sho، با نگاه در مرورگر و ذخیرهٔ HTML در `tests/fixtures/`.

## ساختار واقعی HTML

نام کلاس‌ها با نمونهٔ بخش ۷ یکی است: `tgme_widget_message` (با `data-post="City_Konkur/176269"`)، `tgme_widget_message_text`، `tgme_widget_message_views`، `tgme_widget_message_date`.

تفاوت‌ها و نکته‌ها:

- **تاریخ.** هر پست ویدیویی یک `<time>` دیگر هم دارد که مدت ویدیو است (`<time class="message_video_duration">1:16</time>`) و صفت datetime ندارد. تاریخ فقط از `.tgme_widget_message_date time[datetime]` خوانده می‌شود. مقدار آن با `+00:00` است و همان‌طور UTC ذخیره می‌شود.
- **واکنش‌ها.** هر ایموجی یک `span.tgme_reaction` است: ایموجی داخل `<i><b>` و عدد بعد از آن. جمع همهٔ عددها ذخیره می‌شود.
- **تعداد عضو.** در سرصفحه، `.tgme_channel_info_counter` با `counter_type` برابر subscribers. عدد خلاصه است (مثل 214K) و دقتش به همین اندازه است.
- **امضای نویسنده.** در این دو کانال هیچ پستی امضا نداشت. کد `.tgme_widget_message_from_author` را می‌خواند. [پس از دیدن یک کانال با امضا تأیید می‌شود]
- **پیام‌های سرویسی** (مثل «کانال ساخته شد») کلاس `service_message` دارند و ذخیره نمی‌شوند.
- **املای نام کانال** در data-post ممکن است با sources.csv فرق کند (City_Konkur). نگاه کنید به decisions.md.

## آلبوم‌ها و پست‌های بدون متن

- آلبوم در صفحه یک پیام است با `tgme_widget_message_grouped_wrap`؛ پست‌های ۸۴۳۸ و ۸۴۴۲ در tizhooshani_sho نمونه‌اند. یک ردیف ذخیره می‌شود.
- در دو صفحهٔ بررسی‌شده پست بی‌متن نبود. پست بدون `tgme_widget_message_text` با has_text=false ذخیره می‌شود.

## شمارندهٔ بازدید

شکل‌های دیده‌شده: `1`، `708`، `6.82K`، `1.79K`. تابع تبدیل حالت‌های M، ارقام فارسی و عربی و `٫` را هم می‌پذیرد (tests/unit/views.test.ts).

## کانال‌هایی که در روز بررسی پیش‌نمایش وب نداشتند

در ۸ دسامبر، t.me/s/konkur_in و t.me/s/Mrkonkori به صفحهٔ معمولی کانال برگردانده شدند و هیچ پستی نشان ندادند (در گزارش روز اول باز می‌شدند). خواننده این حالت را `preview_unavailable` ثبت می‌کند. [پس از چند روز اجرای واقعی دوباره بررسی می‌شود]

## اولین اجرای واقعی (۸ دسامبر ۲۰۲۶)

channels_read=13 channels_failed=3 posts_seen=499 inserted=499. کانال‌های خوانده‌نشده: konkur_in، Mrkonkori و Nahayi11 (preview_unavailable). پر کردن اولیه، آخرین پست‌های هر کانال را بدون توجه به قدمتشان برمی‌دارد؛ قدیمی‌ترین پست ذخیره‌شده مال ژوئن ۲۰۲۳ است.

## تأیید تاریخ با چشم روی پست واقعی

[پس از اجرا روی سرور پر می‌شود]

## Our own channels (2026-12-28)

- Views of our posts come from the same public page: `t.me/s/<username>?before=<message id + 1>` shows that
  message and the ones before it, with `.tgme_widget_message_views` ("2", "1.2K"), parsed by the same code as
  the reader. Checked on @nokhbeganjavan_test: messages 4 and 5 showed 2 views each, 3 subscribers.
- A private channel (no username) has no public page, so its views cannot be read at all; the Bot API has no
  call for a message's views. The test channel was made public for this.
- A public channel with no posts yet (@nokhbeganjavan_tizhooshan on 2026-12-28) still shows
  `.tgme_channel_info_counter` with "2 subscribers", but no `tgme_channel_history`; the member count is read
  from it directly.
