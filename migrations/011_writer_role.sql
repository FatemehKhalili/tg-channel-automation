-- migrations/011_writer_role.sql
-- Delivery 3, step 1: the writer runs as its own database role, which can read tg_facts and
-- read/insert tg_drafts and nothing else. It has no access to tg_source_posts, so it cannot read
-- the source text (section 5). The role cannot log in: the agent's own connection switches to it
-- with SET ROLE, so no second password exists. The copy gate, which must compare with the source,
-- runs on the main connection.

-- what the writer needs from the source post, copied when the facts are extracted
alter table tg_facts add column if not exists source_permalink text;
alter table tg_facts add column if not exists source_channel   text;
alter table tg_facts add column if not exists vertical         text;
alter table tg_facts add column if not exists post_type        text;
update tg_facts f set source_permalink = p.permalink, source_channel = p.channel, vertical = s.vertical, post_type = p.post_type
  from tg_source_posts p join tg_sources s on s.channel = p.channel
 where p.id = f.source_post_id and f.source_permalink is null;

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'tg_writer') then
    create role tg_writer nologin;
  end if;
end $$;
grant tg_writer to current_user;

grant usage on schema public to tg_writer;
grant select (id, facts, source_url, source_permalink, source_channel, vertical, post_type, created_at) on tg_facts to tg_writer;
grant select, insert on tg_drafts to tg_writer;
grant usage on sequence tg_drafts_id_seq to tg_writer;

-- RLS is on for every table (010); the writer gets rows only through these policies
create policy writer_reads_facts on tg_facts for select to tg_writer using (true);
create policy writer_reads_drafts on tg_drafts for select to tg_writer using (true);
create policy writer_adds_drafts on tg_drafts for insert to tg_writer with check (true);
