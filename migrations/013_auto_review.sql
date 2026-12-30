-- migrations/013_auto_review.sql
-- Automatic approval (client, 2026-12-30). review_mode says who made the standing decision; the auto_ columns
-- keep what the rules decided even after a person reverses it, so the two can be compared.
alter table tg_drafts add column if not exists review_mode    text;
alter table tg_drafts add column if not exists auto_decision  text;
alter table tg_drafts add column if not exists auto_reason    text;
alter table tg_drafts add column if not exists auto_attempts  integer not null default 0;
alter table tg_drafts add column if not exists auto_tried_at  timestamptz;
alter table tg_drafts add constraint review_mode_values check (review_mode in ('auto','human'));
alter table tg_drafts add constraint auto_decision_values check (auto_decision in ('approved','rejected'));
