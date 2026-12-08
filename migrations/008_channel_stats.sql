-- migrations/008_channel_stats.sql
create table tg_channel_stats (
  channel_slug  text        not null,
  measured_on   date        not null,
  member_count  integer     not null,
  measured_at   timestamptz not null default now(),
  primary key (channel_slug, measured_on)
);
