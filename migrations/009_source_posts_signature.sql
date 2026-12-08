-- migrations/009_source_posts_signature.sql
-- The reader's output shape (section 7) has author_signature, but 002 has no
-- column for it. Added as a new migration so 002 stays exactly as specified.
alter table tg_source_posts add column author_signature text;
