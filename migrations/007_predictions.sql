-- migrations/007_predictions.sql
create table tg_predictions (
  id             bigserial   primary key,
  draft_id       bigint      not null references tg_drafts(id),
  post_id        bigint      references tg_posts(id),
  model_version  text        not null,
  predicted      integer,
  actual         integer,
  created_at     timestamptz not null default now(),
  unique (draft_id, model_version)
);

create index on tg_predictions (model_version, created_at);
