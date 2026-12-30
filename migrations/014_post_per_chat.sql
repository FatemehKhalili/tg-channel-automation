-- migrations/014_post_per_chat.sql
-- Message ids are counted per Telegram chat. Posts of one topic now go to the real channel after earlier ones
-- went to the test channel, so the same id can appear twice for a topic; it is unique only within a chat.
alter table tg_posts drop constraint if exists tg_posts_channel_slug_tg_message_id_key;
create unique index if not exists tg_posts_chat_message_key on tg_posts (chat, tg_message_id);
