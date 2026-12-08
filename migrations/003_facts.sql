-- migrations/003_facts.sql
create table tg_facts (
  id              bigserial   primary key,
  source_post_id  bigint      not null unique references tg_source_posts(id),
  facts           jsonb       not null default '[]'::jsonb,
  source_url      text,
  created_at      timestamptz not null default now(),
  constraint facts_is_array check (jsonb_typeof(facts) = 'array')
);
