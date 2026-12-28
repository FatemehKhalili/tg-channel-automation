-- migrations/012_post_chat.sql
-- Delivery 4, step 1: where each post went (a channel username like @name, or a chat id), so the metrics
-- collector can read its views from that channel's public page. Rows published before this stay null.
alter table tg_posts add column if not exists chat text;
