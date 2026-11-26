-- Sponsorship Growth Center — Supabase schema (run once in Supabase → SQL Editor)
-- Append-only change log replayed by the analytics engine on top of the source dataset.
create table if not exists public.records (
  id          bigserial primary key,
  collection  text        not null,   -- tasks | opportunity_history | qualification_history | interactions | payments | campaign_plans | settings | targets | opportunities | audit | dataset
  rec_id      text,
  data        jsonb       not null,
  created_at  timestamptz not null default now()
);
create index if not exists records_collection_idx on public.records (collection);
-- The API uses the service-role key server-side only; keep RLS on so the anon key cannot read/write.
alter table public.records enable row level security;
