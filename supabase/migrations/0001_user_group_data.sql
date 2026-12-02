-- DAKI Supabase operational data schema.
-- Apply in Supabase SQL Editor. All rows are explicitly separated by system_scope.
-- Access is intended for the Cloudflare Worker using the server-side secret key only.

create table if not exists public.daki_user_profiles (
  system_scope text not null check (system_scope in ('bot', 'business')),
  telegram_user_id text not null,
  username text,
  first_name text,
  last_name text,
  language_code text,
  account_status text not null default 'active'
    check (account_status in ('active', 'blocked', 'restricted')),
  registered_at timestamptz not null default now(),
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (system_scope, telegram_user_id)
);

create table if not exists public.daki_group_profiles (
  system_scope text not null check (system_scope in ('bot', 'business')),
  telegram_chat_id text not null,
  title text,
  chat_type text,
  is_active boolean not null default true,
  added_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (system_scope, telegram_chat_id)
);

create table if not exists public.daki_user_settings (
  system_scope text not null check (system_scope in ('bot', 'business')),
  telegram_user_id text not null,
  settings jsonb not null default '{}'::jsonb
    check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (system_scope, telegram_user_id),
  foreign key (system_scope, telegram_user_id)
    references public.daki_user_profiles(system_scope, telegram_user_id)
    on delete cascade
);

create table if not exists public.daki_group_settings (
  system_scope text not null check (system_scope in ('bot', 'business')),
  telegram_chat_id text not null,
  settings jsonb not null default '{}'::jsonb
    check (jsonb_typeof(settings) = 'object'),
  updated_at timestamptz not null default now(),
  primary key (system_scope, telegram_chat_id),
  foreign key (system_scope, telegram_chat_id)
    references public.daki_group_profiles(system_scope, telegram_chat_id)
    on delete cascade
);

create table if not exists public.daki_usage_counters (
  system_scope text not null check (system_scope in ('bot', 'business')),
  entity_type text not null check (entity_type in ('user', 'group')),
  entity_id text not null,
  metric_key text not null,
  metric_value bigint not null default 0 check (metric_value >= 0),
  updated_at timestamptz not null default now(),
  primary key (system_scope, entity_type, entity_id, metric_key)
);

create index if not exists daki_user_profiles_last_seen_idx
  on public.daki_user_profiles (system_scope, last_seen_at desc);
create index if not exists daki_group_profiles_active_idx
  on public.daki_group_profiles (system_scope, is_active);
create index if not exists daki_usage_counters_lookup_idx
  on public.daki_usage_counters (system_scope, entity_type, metric_key);

create or replace function public.daki_set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists daki_user_profiles_updated_at on public.daki_user_profiles;
create trigger daki_user_profiles_updated_at before update on public.daki_user_profiles
for each row execute function public.daki_set_updated_at();
drop trigger if exists daki_group_profiles_updated_at on public.daki_group_profiles;
create trigger daki_group_profiles_updated_at before update on public.daki_group_profiles
for each row execute function public.daki_set_updated_at();
drop trigger if exists daki_user_settings_updated_at on public.daki_user_settings;
create trigger daki_user_settings_updated_at before update on public.daki_user_settings
for each row execute function public.daki_set_updated_at();
drop trigger if exists daki_group_settings_updated_at on public.daki_group_settings;
create trigger daki_group_settings_updated_at before update on public.daki_group_settings
for each row execute function public.daki_set_updated_at();
drop trigger if exists daki_usage_counters_updated_at on public.daki_usage_counters;
create trigger daki_usage_counters_updated_at before update on public.daki_usage_counters
for each row execute function public.daki_set_updated_at();

alter table public.daki_user_profiles enable row level security;
alter table public.daki_group_profiles enable row level security;
alter table public.daki_user_settings enable row level security;
alter table public.daki_group_settings enable row level security;
alter table public.daki_usage_counters enable row level security;

-- No browser/public access. Cloudflare Worker uses the secret/service-role key.
revoke all on public.daki_user_profiles from anon, authenticated;
revoke all on public.daki_group_profiles from anon, authenticated;
revoke all on public.daki_user_settings from anon, authenticated;
revoke all on public.daki_group_settings from anon, authenticated;
revoke all on public.daki_usage_counters from anon, authenticated;
grant all on public.daki_user_profiles to service_role;
grant all on public.daki_group_profiles to service_role;
grant all on public.daki_user_settings to service_role;
grant all on public.daki_group_settings to service_role;
grant all on public.daki_usage_counters to service_role;
