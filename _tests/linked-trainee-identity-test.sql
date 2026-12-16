\set ON_ERROR_STOP on
-- This script is deliberately limited to a disposable fixture database.
do $$ begin
  if current_database() <> 'bridge_link_fixture' then
    raise exception 'Refusing to run outside disposable fixture database';
  end if;
end $$;
create role anon nologin;
create role authenticated nologin;
create schema private;
create table public.people (id uuid primary key, cohort_id uuid, role text not null, name text not null, status text not null);
create table private.practicum_members (person_id uuid primary key references public.people(id), cohort_id uuid);
grant select,update on public.people to authenticated;
insert into public.people values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','trainee','Synthetic linked','planned'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','trainee','Synthetic unlinked','planned');
insert into private.practicum_members values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010');
\ir ../backend/eorapshow_practicum_preserve_person_link.sql
do $$ begin
  if has_function_privilege('authenticated','private.practicum_preserve_person_link()','EXECUTE') or
     has_function_privilege('anon','private.practicum_preserve_person_link()','EXECUTE') then
    raise exception 'Unexpected direct execute permission';
  end if;
end $$;
set role authenticated;
do $$
declare blocked boolean;
begin
  blocked:=false;
  begin
    update public.people set cohort_id=null where id='00000000-0000-0000-0000-000000000001';
  exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Linked cohort change allowed'; end if;
  blocked:=false;
  begin
    update public.people set role='staff' where id='00000000-0000-0000-0000-000000000001';
  exception when check_violation then blocked:=true; end;
  if not blocked then raise exception 'Linked role change allowed'; end if;
  update public.people set name='Synthetic revised', status='withdrawn',cohort_id=cohort_id,role=role
    where id='00000000-0000-0000-0000-000000000001';
  if not exists(select 1 from public.people where id='00000000-0000-0000-0000-000000000001' and name='Synthetic revised' and status='withdrawn' and role='trainee' and cohort_id='00000000-0000-0000-0000-000000000010') then
    raise exception 'Allowed linked changes failed';
  end if;
  update public.people set role='staff',cohort_id=null where id='00000000-0000-0000-0000-000000000002';
  if not exists(select 1 from public.people where id='00000000-0000-0000-0000-000000000002' and role='staff' and cohort_id is null) then
    raise exception 'Unlinked correction failed';
  end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from private.practicum_members)<>1 or (select count(*) from public.people)<>2 then
    raise exception 'Fixture records unexpectedly changed';
  end if;
  raise notice 'PASS: linked cohort and role protected; ordinary edits and unlinked correction preserved; no record deleted';
end $$;
