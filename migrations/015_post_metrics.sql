-- migrations/015_post_metrics.sql
-- The client wants the real views and engagement of every post after publishing, as charts (2026-12-30). The two
-- columns of section 15 (24 and 72 hours) stay as they are; the growth between them needs its own readings.
-- One row per change: a reading equal to the previous one only moves tg_posts.metrics_at.
create table if not exists tg_post_metrics (
  post_id      bigint      not null references tg_posts(id),
  measured_at  timestamptz not null default now(),
  views        integer     not null,
  reactions    integer     not null default 0,
  primary key (post_id, measured_at)
);
alter table tg_post_metrics enable row level security;

-- the newest reading, and when the post was last looked at
alter table tg_posts add column if not exists views_now     integer;
alter table tg_posts add column if not exists reactions_now integer;
alter table tg_posts add column if not exists metrics_at    timestamptz;
