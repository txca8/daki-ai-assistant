-- DAKI Supabase migration 0003: learning progress and file metadata.
-- File bytes remain in Tigris; this table stores metadata only.

create table if not exists public.daki_learning_profiles (
  system_scope text not null check (system_scope in ('bot','business')),
  telegram_user_id text not null,
  total_exercises bigint not null default 0 check (total_exercises >= 0),
  progress_notes text,
  updated_at timestamptz not null default now(),
  primary key (system_scope, telegram_user_id),
  foreign key (system_scope, telegram_user_id)
    references public.daki_user_profiles(system_scope, telegram_user_id) on delete cascade
);

create table if not exists public.daki_file_metadata (
  system_scope text not null check (system_scope in ('bot','business')),
  file_id text not null,
  owner_type text not null check (owner_type in ('user','group')),
  owner_id text not null,
  original_name text,
  content_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  telegram_file_id text,
  telegram_chat_id text,
  telegram_message_id text,
  created_at timestamptz not null default now(),
  primary key (system_scope, file_id)
);
create index if not exists daki_file_metadata_owner_idx
  on public.daki_file_metadata(system_scope, owner_type, owner_id, created_at desc);

alter table public.daki_learning_profiles enable row level security;
alter table public.daki_file_metadata enable row level security;
revoke all on public.daki_learning_profiles from anon, authenticated;
revoke all on public.daki_file_metadata from anon, authenticated;
grant all on public.daki_learning_profiles to service_role;
grant all on public.daki_file_metadata to service_role;
