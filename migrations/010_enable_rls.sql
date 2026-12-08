-- migrations/010_enable_rls.sql
-- Row Level Security on every table, with no policies: the Supabase Data API
-- (anon/authenticated keys) can read nothing. The agents connect with
-- DATABASE_URL as the table owner, which RLS does not restrict.
alter table schema_migrations enable row level security;
alter table tg_sources        enable row level security;
alter table tg_source_posts   enable row level security;
alter table tg_facts          enable row level security;
alter table tg_drafts         enable row level security;
alter table tg_experiments    enable row level security;
alter table tg_posts          enable row level security;
alter table tg_predictions    enable row level security;
alter table tg_channel_stats  enable row level security;
