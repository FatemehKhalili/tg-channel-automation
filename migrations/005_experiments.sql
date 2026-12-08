-- migrations/005_experiments.sql
create table tg_experiments (
  id            bigserial   primary key,
  channel_slug  text        not null,
  variable      text        not null,
  variant_a     text        not null,
  variant_b     text        not null,
  status        text        not null default 'running',
  started_at    timestamptz not null default now(),
  ended_at      timestamptz,
  result        jsonb,
  constraint status_values check (status in
    ('running','finished','stopped'))
);

-- only one running test per channel at a time
create unique index on tg_experiments (channel_slug) where status = 'running';
