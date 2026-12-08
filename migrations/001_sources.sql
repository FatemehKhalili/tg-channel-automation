-- migrations/001_sources.sql
create table tg_sources (
  channel       text        primary key,
  vertical      text        not null,
  subscribers   integer,
  median_views  integer,
  active        boolean     not null default true,
  updated_at    timestamptz not null default now(),
  constraint vertical_values check (vertical in
    ('nahaei','konkoor','tizhooshan'))
);

create index on tg_sources (vertical) where active;
