\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'bridge_closeout_fixture'
 THEN RAISE EXCEPTION 'Refusing non-fixture database'; END IF;
END $$;
begin;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
create schema fixture;
create table public.cohorts(
 id uuid primary key,institution_id text not null
);
create table public.people(
 id uuid primary key,
 cohort_id uuid not null references public.cohorts(id),
 institution_id text not null,
 role text not null,status text not null
);
create table public.staff_profiles(
 user_id uuid primary key,role text not null,
 institution_id text,status text not null
);
create function auth.uid() returns uuid language sql stable set search_path=''
as $$ select nullif(current_setting('fixture.user_id',true),'')::uuid $$;
-- Mirror production manager's current active role and institution lookups for preflight.
create function private.current_role() returns text
language sql stable security definer set search_path='' as $closeout$
 select role from public.staff_profiles
 where user_id=(select auth.uid()) and status='active' limit 1
$closeout$;
create function private.current_institution() returns text
language sql stable security definer set search_path='' as $closeout$
 select institution_id from public.staff_profiles
 where user_id=(select auth.uid()) and status='active' limit 1
$closeout$;
create function private.practicum_manager(p_institution text)
returns boolean language sql stable security definer set search_path='' as $closeout$
 select (select auth.uid()) is not null and coalesce(
   private.current_role() in ('super_admin','foundation_admin') or
   (private.current_role()='institution_admin'
    and private.current_institution()=p_institution),false)
$closeout$;
grant usage on schema private to authenticated;
insert into public.cohorts(id,institution_id) values
 ('11111111-1111-4111-8111-111111111111','A'),
 ('22222222-2222-4222-8222-222222222222','B');
insert into public.people(id,cohort_id,institution_id,role,status) values
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','A','trainee','in_progress'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','22222222-2222-4222-8222-222222222222','B','trainee','in_progress'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','11111111-1111-4111-8111-111111111111','A','trainee','withdrawn');
insert into public.staff_profiles(user_id,role,institution_id,status) values
 ('33333333-3333-4333-8333-333333333333','institution_admin','A','active'),
 ('44444444-4444-4444-8444-444444444444','institution_admin','B','active'),
 ('55555555-5555-4555-8555-555555555555','instructor','A','active'),
 ('66666666-6666-4666-8666-666666666666','institution_admin','A','inactive'),
 ('77777777-7777-4777-8777-777777777777','foundation_admin',null,'active');

create function fixture.assert(ok boolean,label text) returns void
language plpgsql as $$
begin
 if ok is distinct from true then raise exception 'FAIL: %',label; end if;
 raise notice 'PASS: %',label;
end $$;
create function fixture.expect_error(command text,expected_state text,label text)
returns void language plpgsql as $$
declare got text;
begin
 begin
   execute command;
 exception when others then
   get stacked diagnostics got=RETURNED_SQLSTATE;
   if got<>expected_state then
     raise exception 'FAIL: %, expected state %, got %',label,expected_state,got;
   end if;
   raise notice 'PASS: % (%).',label,got;
   return;
 end;
 raise exception 'FAIL: unexpected success: %',label;
end $$;
commit;
