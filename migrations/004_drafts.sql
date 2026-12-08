-- migrations/004_drafts.sql
create table tg_drafts (
  id                 bigserial    primary key,
  fact_id            bigint       not null references tg_facts(id),
  channel_slug       text         not null,
  post_type          text         not null,
  fields             jsonb        not null,
  rendered           text         not null,
  confidence         numeric(3,2),
  predicted_views    integer,
  prompt_version     text         not null,
  status             text         not null default 'pending',
  human_edit         text,
  reject_reason      text,
  review_message_id  bigint,
  created_at         timestamptz  not null default now(),
  decided_at         timestamptz,
  constraint status_values check (status in
    ('pending','approved','rejected','blocked','expired','published')),
  constraint channel_values check (channel_slug in
    ('nahaei','konkoor','tizhooshan')),
  constraint confidence_range check (confidence between 0 and 1)
);

create index on tg_drafts (status, created_at);
create index on tg_drafts (channel_slug, post_type, status, decided_at desc);
