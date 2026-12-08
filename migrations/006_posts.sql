-- migrations/006_posts.sql
create table tg_posts (
  id             bigserial   primary key,
  draft_id       bigint      not null unique references tg_drafts(id),
  channel_slug   text        not null,
  tg_message_id  bigint      not null,
  published_at   timestamptz not null,
  experiment_id  bigint      references tg_experiments(id),
  variant        text        not null default 'default',
  views_24h      integer,
  views_24h_at   timestamptz,
  views_72h      integer,
  views_72h_at   timestamptz,
  constraint variant_values check (variant in ('default','A','B')),
  unique (channel_slug, tg_message_id)
);

create index on tg_posts (published_at);
create index on tg_posts (channel_slug, published_at desc);
