\set ON_ERROR_STOP on
do $$begin if current_database()<>'bridge_fixture' then raise exception 'disposable DB only'; end if; end$$;
begin;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
create schema fixture;
grant usage on schema auth,fixture to authenticated;
grant usage on schema fixture to anon;
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub','')::uuid
$$;
create table public.staff_profiles(user_id uuid primary key,role text not null,status text not null);
alter table public.staff_profiles enable row level security;
insert into public.staff_profiles values
 ('00000000-0000-0000-0000-000000000001','super_admin','active'),
 ('00000000-0000-0000-0000-000000000002','viewer','active'),
 ('00000000-0000-0000-0000-000000000003','super_admin','rejected');
create function fixture.require(v boolean, label text) returns void language plpgsql as $$
begin if v is not true then raise exception 'FAIL: %',label; end if; raise notice 'PASS: %',label; end$$;
\ir high-risk-aal2-candidate.sql
create function public.practicum_purge_test_gate() returns boolean
language sql stable security definer set search_path = ''
as $$select private.practicum_high_risk_aal2_allowed()$$;
revoke all on function public.practicum_purge_test_gate() from public;
grant execute on function public.practicum_purge_test_gate() to authenticated;
select fixture.require(not has_schema_privilege('anon','private','USAGE'),'private schema not exposed to anonymous user');
select fixture.require(not has_function_privilege('anon','private.practicum_high_risk_aal2_allowed()','EXECUTE'),'anonymous cannot execute internal MFA guard');
select fixture.require(not has_function_privilege('anon','public.practicum_purge_test_gate()','EXECUTE'),'anonymous cannot call privileged action');
select fixture.require(has_function_privilege('authenticated','public.practicum_purge_test_gate()','EXECUTE'),'authenticated may reach gated entry');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal1"}',true);
select fixture.require(not public.practicum_purge_test_gate(),'active administrator with aal1 is rejected');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2"}',true);
select fixture.require(public.practicum_purge_test_gate(),'active administrator with aal2 is accepted');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000001"}',true);
select fixture.require(not public.practicum_purge_test_gate(),'missing aal claim is denied');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000002","aal":"aal2"}',true);
select fixture.require(not public.practicum_purge_test_gate(),'viewer aal2 cannot perform privileged action');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000003","aal":"aal2"}',true);
select fixture.require(not public.practicum_purge_test_gate(),'inactive super administrator aal2 is rejected');
select set_config('request.jwt.claims','{"sub":"00000000-0000-0000-0000-000000000004","aal":"aal2"}',true);
select fixture.require(not public.practicum_purge_test_gate(),'unknown identity with aal2 is rejected');
select set_config('request.jwt.claims','{}',true);
select fixture.require(not public.practicum_purge_test_gate(),'missing identity is rejected');
reset role;
rollback;
