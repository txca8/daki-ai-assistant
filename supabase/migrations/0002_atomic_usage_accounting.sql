-- DAKI Supabase migration 0002: atomic usage counters and dated events.
-- Apply after 0001_user_group_data.sql. All operations are system-scoped.

create table if not exists public.daki_usage_events (
  event_id uuid primary key default gen_random_uuid(),
  system_scope text not null check (system_scope in ('bot', 'business')),
  entity_type text not null check (entity_type in ('user', 'group')),
  entity_id text not null,
  metric_key text not null,
  amount bigint not null default 1 check (amount > 0),
  created_at timestamptz not null default now()
);
create index if not exists daki_usage_events_scope_time_idx
  on public.daki_usage_events (system_scope, created_at desc, metric_key);
create index if not exists daki_usage_events_entity_idx
  on public.daki_usage_events (system_scope, entity_type, entity_id, metric_key, created_at desc);
alter table public.daki_usage_events enable row level security;
revoke all on public.daki_usage_events from anon, authenticated;
grant all on public.daki_usage_events to service_role;

-- Counter and event are committed atomically in one transaction.
create or replace function public.daki_increment_usage_counter(
  p_scope text, p_entity_type text, p_entity_id text, p_metric_key text,
  p_amount bigint default 1
) returns bigint
language plpgsql security definer set search_path = public as $$
declare new_value bigint;
begin
  if p_scope not in ('bot', 'business') then raise exception 'invalid system scope'; end if;
  if p_entity_type not in ('user', 'group') then raise exception 'invalid entity type'; end if;
  if p_amount < 1 then raise exception 'amount must be positive'; end if;
  insert into public.daki_usage_counters
    (system_scope, entity_type, entity_id, metric_key, metric_value)
  values (p_scope, p_entity_type, p_entity_id, p_metric_key, p_amount)
  on conflict (system_scope, entity_type, entity_id, metric_key)
  do update set metric_value = public.daki_usage_counters.metric_value + excluded.metric_value
  returning metric_value into new_value;
  insert into public.daki_usage_events(system_scope, entity_type, entity_id, metric_key, amount)
  values (p_scope, p_entity_type, p_entity_id, p_metric_key, p_amount);
  return new_value;
end;
$$;
revoke all on function public.daki_increment_usage_counter(text,text,text,text,bigint) from public, anon, authenticated;
grant execute on function public.daki_increment_usage_counter(text,text,text,text,bigint) to service_role;

create or replace function public.daki_usage_summary(p_scope text, p_since timestamptz default null)
returns table(messages bigint, users bigint, groups bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_scope not in ('bot', 'business') then raise exception 'invalid system scope'; end if;
  return query select
    coalesce(sum(e.amount) filter (where e.metric_key in ('private_message','group_message')),0)::bigint,
    count(distinct e.entity_id) filter (where e.entity_type='user' and e.metric_key='private_message')::bigint,
    count(distinct e.entity_id) filter (where e.entity_type='group' and e.metric_key='group_message')::bigint
  from public.daki_usage_events e
  where e.system_scope=p_scope and (p_since is null or e.created_at >= p_since);
end;
$$;
revoke all on function public.daki_usage_summary(text,timestamptz) from public, anon, authenticated;
grant execute on function public.daki_usage_summary(text,timestamptz) to service_role;

create or replace function public.daki_top_usage(
  p_scope text, p_entity_type text, p_metric_key text,
  p_since timestamptz default null, p_limit integer default 10
) returns table(entity_id text, metric_value bigint)
language plpgsql stable security definer set search_path = public as $$
begin
  if p_scope not in ('bot', 'business') or p_entity_type not in ('user','group') then raise exception 'invalid scope or entity type'; end if;
  return query select e.entity_id, sum(e.amount)::bigint
  from public.daki_usage_events e
  where e.system_scope=p_scope and e.entity_type=p_entity_type and e.metric_key=p_metric_key
    and (p_since is null or e.created_at >= p_since)
  group by e.entity_id order by sum(e.amount) desc limit greatest(1,least(50,p_limit));
end;
$$;
revoke all on function public.daki_top_usage(text,text,text,timestamptz,integer) from public, anon, authenticated;
grant execute on function public.daki_top_usage(text,text,text,timestamptz,integer) to service_role;

create or replace function public.daki_entity_usage(
  p_scope text, p_entity_type text, p_entity_id text, p_metric_key text
) returns bigint
language plpgsql stable security definer set search_path = public as $$
declare total bigint;
begin
  if p_scope not in ('bot', 'business') or p_entity_type not in ('user','group') then raise exception 'invalid scope or entity type'; end if;
  select coalesce(sum(metric_value),0)::bigint into total from public.daki_usage_counters
  where system_scope=p_scope and entity_type=p_entity_type and entity_id=p_entity_id and metric_key=p_metric_key;
  return total;
end;
$$;
revoke all on function public.daki_entity_usage(text,text,text,text) from public, anon, authenticated;
grant execute on function public.daki_entity_usage(text,text,text,text) to service_role;
