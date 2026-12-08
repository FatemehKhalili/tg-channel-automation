-- migrations/002_source_posts.sql
create table tg_source_posts (
  id            bigserial primary key,
  permalink     text        not null unique,
  channel       text        not null references tg_sources(channel),
  post_id       bigint      not null,
  text_raw      text,
  has_text      boolean     not null default true,
  posted_at     timestamptz not null,
  views         integer     not null default 0,
  reactions     integer     not null default 0,
  post_type     text,
  e_score       numeric(5,2),
  r_score       numeric(5,2),
  status        text        not null default 'new',
  reject_reason text,
  fetched_at    timestamptz not null default now(),
  constraint status_values check (status in
    ('new','scored','selected','rejected','used'))
);

create index on tg_source_posts (status, posted_at);
create index on tg_source_posts (channel, posted_at desc);
