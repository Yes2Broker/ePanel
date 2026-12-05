-- ===========================================================================
-- Closures v2: one "Full name" field and an editable "Lead creation date".
--   * closures.full_name, filled once from first + last name (just the first name when
--     the last name is empty or the same as the first, e.g. "Nilesh Nilesh"). Kept as
--     typed: no trimming or capitalising of the names themselves.
--   * ISD, email, next reminder, last visit, visit / call counts and "site visit done"
--     are no longer used by the panel. The columns stay (no data is deleted); the ones
--     that were required now have defaults or are optional.
--   * created_date is the "Lead creation date" (default today).
-- Run after closures.sql. Safe to re-run; deletes nothing.
-- ===========================================================================

alter table closures add column if not exists full_name text;

-- First + last -> full name (also for rows added later with only first / last name, e.g. imports).
create or replace function private.closure_full_name(p_first text, p_last text) returns text
language sql immutable as $$
  select case when coalesce(trim(p_last), '') = '' or lower(trim(p_last)) = lower(trim(coalesce(p_first, ''))) then p_first
              when coalesce(trim(p_first), '') = '' then p_last
              else p_first || ' ' || p_last end
$$;
update closures set full_name = private.closure_full_name(first_name, last_name) where full_name is null;

create or replace function private.closures_fill_name() returns trigger
language plpgsql set search_path = public, private as $$
begin
  if new.full_name is null or trim(new.full_name) = '' then new.full_name := private.closure_full_name(new.first_name, new.last_name); end if;
  return new;
end $$;
drop trigger if exists closures_fill_name on closures;
create trigger closures_fill_name before insert or update on closures for each row execute function private.closures_fill_name();

-- Old required columns: no longer needed for a save.
alter table closures alter column first_name drop not null;
alter table closures drop constraint if exists closures_first_name_check;
alter table closures alter column isd drop not null;
do $$
begin
  if exists (select 1 from closures where full_name is null or trim(full_name) = '') then
    raise notice 'Some closures have no name; full_name stays optional until they are fixed.';
  else
    alter table closures alter column full_name set not null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'closures_full_name_check') then
    alter table closures add constraint closures_full_name_check check (full_name is null or length(trim(full_name)) > 0) not valid;
  end if;
end $$;

create or replace function private.closure_json(c closures) returns jsonb
language sql stable set search_path = public, private as $$
  select jsonb_build_object(
    'id', c.id, 'fullName', c.full_name, 'mobile', c.mobile,
    'projectId', c.project_id, 'projectText', coalesce(c.project_text, ''),
    'project', coalesce((select name from lists_projects where id = c.project_id), c.project_text, ''),
    'propertyFor', c.property_for, 'property', coalesce(c.property, ''), 'propertyType', coalesce(c.property_type, ''),
    'locationId', c.location_id, 'location', coalesce((select name from list_items where id = c.location_id), ''),
    'closureDate', c.closure_date, 'sourceId', c.source_id, 'source', coalesce((select name from list_items where id = c.source_id), ''),
    'ownerId', c.owner_id, 'owner', private.person_label(c.owner_id, c.owner_name),
    'createdDate', c.created_date, 'visitedProjectsText', coalesce(c.visited_projects_text, ''),
    'remarks', coalesce(c.remarks, ''), 'imported', c.imported)
$$;

-- Add / edit one closure ("Closures - add/edit"). p: {id?, fullName, mobile, projectId, projectText, propertyFor,
-- property, propertyType, locationId, closureDate, sourceId, ownerId, createdDate, visitedProjectsText, remarks}
create or replace function public.closure_save(p_token text, p jsonb) returns uuid
language plpgsql volatile security definer set search_path = public, private as $$
declare
  me employees := private.session_employee(p_token);
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_old closures;
  v_name text := nullif(trim(coalesce(p ->> 'fullName', '')), '');
  v_mobile text := regexp_replace(coalesce(p ->> 'mobile', ''), '\D', '', 'g');
  v_pid uuid; v_loc uuid; v_src uuid;
  v_owner text := nullif(p ->> 'ownerId', '');
  v_date date; v_created date;
  v_for text := coalesce(nullif(p ->> 'propertyFor', ''), 'Buy');
begin
  if not private.closures_can(me, 'edit') then raise exception 'Only people with "Closures - add/edit" can do this.' using errcode = '42501'; end if;
  if v_id is not null then
    select * into v_old from closures where id = v_id;
    if not found then raise exception 'Closure not found.' using errcode = 'P0002'; end if;
  end if;
  if v_name is null then raise exception 'Enter the full name.' using errcode = '22023'; end if;
  if length(v_mobile) = 12 and v_mobile like '91%' then v_mobile := substr(v_mobile, 3); end if;
  if length(v_mobile) = 11 and v_mobile like '0%' then v_mobile := substr(v_mobile, 2); end if;
  if v_mobile !~ '^[0-9]{10}$' then raise exception 'Enter a 10-digit mobile number.' using errcode = '22023'; end if;
  if v_for not in ('Buy','Rent') then raise exception 'Choose Buy or Rent.' using errcode = '22023'; end if;
  begin v_date := (p ->> 'closureDate')::date; exception when others then v_date := null; end;
  if v_date is null then raise exception 'Pick the closure date.' using errcode = '22023'; end if;
  if v_date > private.today() then raise exception 'The closure date can''t be in the future.' using errcode = '22023'; end if;
  begin v_created := nullif(p ->> 'createdDate', '')::date; exception when others then v_created := null; end;
  v_created := coalesce(v_created, v_old.created_date, private.today());
  if v_created > private.today() then raise exception 'The lead creation date can''t be in the future.' using errcode = '22023'; end if;
  v_pid := (select id from lists_projects where id::text = nullif(p ->> 'projectId', ''));
  if v_pid is null and nullif(p ->> 'projectId', '') is not null then raise exception 'Pick the project from Lists.' using errcode = '22023'; end if;
  v_loc := (select id from list_items where kind = 'location' and id::text = nullif(p ->> 'locationId', ''));
  if v_loc is null and nullif(p ->> 'locationId', '') is not null then raise exception 'Pick the location from Lists.' using errcode = '22023'; end if;
  v_src := (select id from list_items where kind = 'source' and id::text = nullif(p ->> 'sourceId', ''));
  if v_src is null and nullif(p ->> 'sourceId', '') is not null then raise exception 'Pick the source from Lists.' using errcode = '22023'; end if;
  -- Owner: an active employee; an unchanged owner may stay even if inactive now.
  if v_owner is not null and not exists (select 1 from employees where id = v_owner and status = 'Active')
     and v_owner is distinct from v_old.owner_id then
    raise exception 'Choose an active employee as the owner.' using errcode = '22023';
  end if;
  if v_id is null then
    insert into closures (full_name, mobile, project_id, project_text, property_for, property, property_type, location_id, closure_date,
      source_id, owner_id, owner_name, created_date, visited_projects_text, remarks, created_by)
    values (v_name, v_mobile, v_pid, case when v_pid is null then nullif(trim(coalesce(p ->> 'projectText', '')), '') end, v_for,
      nullif(trim(coalesce(p ->> 'property', '')), ''), nullif(trim(coalesce(p ->> 'propertyType', '')), ''), v_loc, v_date,
      v_src, v_owner, (select name from employees where id = v_owner), v_created,
      nullif(trim(coalesce(p ->> 'visitedProjectsText', '')), ''), nullif(trim(coalesce(p ->> 'remarks', '')), ''), me.id)
    returning id into v_id;
  else
    -- The old fields (ISD, email, reminders, counts ...) are left as they are.
    update closures set full_name = v_name, mobile = v_mobile, project_id = v_pid,
      project_text = case when v_pid is null then nullif(trim(coalesce(p ->> 'projectText', '')), '') end,
      property_for = v_for, property = nullif(trim(coalesce(p ->> 'property', '')), ''), property_type = nullif(trim(coalesce(p ->> 'propertyType', '')), ''),
      location_id = v_loc, closure_date = v_date, source_id = v_src, owner_id = v_owner,
      owner_name = case when v_owner is distinct from owner_id then (select name from employees where id = v_owner) else owner_name end,
      created_date = v_created, visited_projects_text = nullif(trim(coalesce(p ->> 'visitedProjectsText', '')), ''),
      remarks = nullif(trim(coalesce(p ->> 'remarks', '')), ''), updated_by = me.id, updated_at = now()
    where id = v_id;
  end if;
  return v_id;
end $$;

revoke execute on all functions in schema private from public, anon, authenticated;
do $$
declare
  f record;
begin
  for f in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname in ('closure_save')
  loop
    execute format('revoke execute on function %s from public', f.sig);
    execute format('grant execute on function %s to anon, authenticated', f.sig);
  end loop;
end $$;
