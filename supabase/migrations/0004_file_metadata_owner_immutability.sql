-- Prevent a file ID from being reassigned to another owner or system on upsert.
-- Safe for existing rows; no records are deleted or rewritten.
create or replace function public.daki_prevent_file_owner_reassignment()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if old.system_scope is distinct from new.system_scope
     or old.file_id is distinct from new.file_id
     or old.owner_type is distinct from new.owner_type
     or old.owner_id is distinct from new.owner_id then
    raise exception 'DAKI file ownership is immutable for an existing file_id';
  end if;
  return new;
end;
$$;

drop trigger if exists daki_file_metadata_owner_immutable on public.daki_file_metadata;
create trigger daki_file_metadata_owner_immutable
before update on public.daki_file_metadata
for each row execute function public.daki_prevent_file_owner_reassignment();
