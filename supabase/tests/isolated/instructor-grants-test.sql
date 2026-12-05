\set ON_ERROR_STOP on
-- This test may only run in a disposable PostgreSQL service named bridge_fixture.
do $$begin
  if current_database() <> 'bridge_fixture' then raise exception 'isolated test database required'; end if;
end$$;
begin;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
create schema fixture;
grant usage on schema auth,private,fixture to authenticated;
grant usage on schema fixture to anon;

-- Synthetic identity and permission helpers. These are not production Auth functions.
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('fixture.user_id',true),'')::uuid
$$;
create function private.can_read(i text) returns boolean language sql stable as $$
  select coalesce(current_setting('fixture.staff_status',true)='active' and
    (current_setting('fixture.staff_role',true) in ('super_admin','foundation_admin') or
      (current_setting('fixture.staff_role',true) in ('institution_admin','instructor','viewer')
       and i=current_setting('fixture.institution',true))),false)
$$;
create function private.can_write(i text) returns boolean language sql stable as $$
  select private.can_read(i) and current_setting('fixture.staff_role',true) <> 'viewer'
$$;
create function fixture.require(ok boolean, label text) returns void language plpgsql as $$
begin
  if ok is not true then raise exception 'FAIL: %',label; end if;
  raise notice 'PASS: %',label;
end$$;

create table public.instructor_profiles (
  id integer primary key, institution_id text not null, name text not null, created_by uuid not null
);
create table public.instructor_career_entries (
  id integer primary key, profile_id integer not null references public.instructor_profiles(id),
  institution_id text not null, description text not null, created_by uuid not null
);
alter table public.instructor_profiles enable row level security;
alter table public.instructor_career_entries enable row level security;

-- Policy expressions transcribed from live pg_policies on 2026-12-05.
create policy instructor_profiles_read on public.instructor_profiles for select to authenticated
  using (private.can_read(institution_id));
create policy instructor_profiles_insert on public.instructor_profiles for insert to authenticated
  with check (private.can_write(institution_id) and created_by=(select auth.uid()));
create policy instructor_profiles_update on public.instructor_profiles for update to authenticated
  using (private.can_write(institution_id)) with check (private.can_write(institution_id));
create policy instructor_career_read on public.instructor_career_entries for select to authenticated
  using (private.can_read(institution_id));
create policy instructor_career_insert on public.instructor_career_entries for insert to authenticated
  with check (private.can_write(institution_id) and created_by=(select auth.uid())
    and exists(select 1 from public.instructor_profiles p where p.id=instructor_career_entries.profile_id and p.institution_id=instructor_career_entries.institution_id));
create policy instructor_career_update on public.instructor_career_entries for update to authenticated
  using (private.can_write(institution_id))
  with check (private.can_write(institution_id)
    and exists(select 1 from public.instructor_profiles p where p.id=instructor_career_entries.profile_id and p.institution_id=instructor_career_entries.institution_id));

insert into public.instructor_profiles values
 (1,'A','Synthetic A','00000000-0000-0000-0000-000000000001'),
 (2,'B','Synthetic B','00000000-0000-0000-0000-000000000002');
insert into public.instructor_career_entries values
 (1,1,'A','Synthetic experience A','00000000-0000-0000-0000-000000000001'),
 (2,2,'B','Synthetic experience B','00000000-0000-0000-0000-000000000002');
grant all privileges on table public.instructor_profiles, public.instructor_career_entries to anon,authenticated;

select fixture.require(has_table_privilege('anon','public.instructor_profiles','TRUNCATE'),'baseline grant replicated');
savepoint before_change;
\ir instructor-grants-candidate.sql

select fixture.require(not exists (
 select 1 from (values ('public.instructor_profiles'),('public.instructor_career_entries')) t(name)
 cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(name)
 where has_table_privilege('anon',t.name,p.name)
),'anon grants removed on both tables');
select fixture.require(not exists (
 select 1 from (values ('public.instructor_profiles'),('public.instructor_career_entries')) t(name)
 cross join (values ('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(name)
 where has_table_privilege('authenticated',t.name,p.name)
),'authenticated elevated grants removed');
select fixture.require(not exists (
 select 1 from (values ('public.instructor_profiles'),('public.instructor_career_entries')) t(name)
 cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(name)
 where not has_table_privilege('authenticated',t.name,p.name)
),'authenticated DML grants preserved');
select fixture.require((select count(*) from pg_policies where schemaname='public' and tablename in ('instructor_profiles','instructor_career_entries'))=6,'all six RLS policies preserved');

set local role anon;
do $$begin
  begin
    perform 1 from public.instructor_profiles;
    raise exception 'FAIL: anon select unexpectedly allowed';
  exception when insufficient_privilege then raise notice 'PASS: anon select denied'; end;
end$$;
reset role;

set local role authenticated;
select set_config('fixture.user_id','00000000-0000-0000-0000-000000000001',true);
select set_config('fixture.institution','A',true);
select set_config('fixture.staff_role','instructor',true);
select set_config('fixture.staff_status','active',true);
select fixture.require((select count(*) from public.instructor_profiles)=1,'instructor sees own institution only');
select fixture.require((select count(*) from public.instructor_career_entries)=1,'instructor sees own career records only');
insert into public.instructor_profiles values (3,'A','Synthetic C',auth.uid());
insert into public.instructor_career_entries values (3,3,'A','Synthetic experience C',auth.uid());
update public.instructor_profiles set name='Updated' where id=3;
update public.instructor_career_entries set description='Updated' where id=3;
select fixture.require((select name from public.instructor_profiles where id=3)='Updated','authorized profile insert and update');
select fixture.require((select description from public.instructor_career_entries where id=3)='Updated','authorized career insert and update');
do $$begin
  begin
    insert into public.instructor_profiles values (4,'B','Denied',auth.uid());
    raise exception 'FAIL: cross-institution insert allowed';
  exception when insufficient_privilege then raise notice 'PASS: cross-institution insert denied'; end;
  begin
    insert into public.instructor_career_entries values (4,2,'A','Denied mismatch',auth.uid());
    raise exception 'FAIL: cross-institution profile reference allowed';
  exception when insufficient_privilege then raise notice 'PASS: cross-institution reference denied'; end;
end$$;
with changed as (update public.instructor_profiles set name='Denied' where id=2 returning id)
select fixture.require((select count(*) from changed)=0,'cross-institution update denied');
with deleted as (delete from public.instructor_career_entries where id=3 returning id)
select fixture.require((select count(*) from deleted)=0,'delete blocked by absent RLS delete policy');
select set_config('fixture.staff_role','viewer',true);
select fixture.require((select count(*) from public.instructor_profiles)=2,'viewer can read own institution');
with changed as (update public.instructor_profiles set name='Denied' where id=3 returning id)
select fixture.require((select count(*) from changed)=0,'viewer cannot update');
select set_config('fixture.staff_status','rejected',true);
select fixture.require((select count(*) from public.instructor_profiles)=0,'inactive staff cannot read');
select set_config('fixture.staff_status','active',true);
select set_config('fixture.staff_role','foundation_admin',true);
select fixture.require((select count(*) from public.instructor_profiles)=3,'foundation administrator sees both institutions');
reset role;

rollback to savepoint before_change;
select fixture.require(has_table_privilege('anon','public.instructor_profiles','TRUNCATE') and has_table_privilege('authenticated','public.instructor_career_entries','MAINTAIN'),'rollback restores initial ACL');
select fixture.require((select count(*) from public.instructor_profiles)=2 and (select count(*) from public.instructor_career_entries)=2,'rollback restores fixture rows');
rollback;
