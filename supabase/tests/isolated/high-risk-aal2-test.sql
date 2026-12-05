\set ON_ERROR_STOP on
-- Disposable PostgreSQL fixture guard: never execute against production.
do $$begin
  if current_database() <> 'bridge_fixture' then
    raise exception 'isolated MFA tests must run only in bridge_fixture';
  end if;
end$$;
begin;
create role anon nologin;
create role authenticated nologin;
create schema auth;
create schema private;
create schema fixture;
grant usage on schema auth, fixture to authenticated;
grant usage on schema fixture to anon;

-- This simulates Supabase's *already verified* JWT claim mapping only.
-- It does not issue or verify signed tokens.
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt()->>'sub','')::uuid
$$;
create table auth.sessions (
  id uuid primary key,
  user_id uuid not null,
  aal text,
  not_after timestamptz
);
create table public.staff_profiles (
  user_id uuid primary key,
  role text not null,
  status text not null
);
alter table public.staff_profiles enable row level security;
insert into public.staff_profiles values
 ('00000000-0000-0000-0000-000000000001','super_admin','active'),
 ('00000000-0000-0000-0000-000000000002','viewer','active'),
 ('00000000-0000-0000-0000-000000000003','super_admin','rejected');
-- Session suffix 11: authorized, 22: viewer, 33: rejected administrator,
-- 44: active admin on AAL1, 55: expired, 66: temporary revocation fixture.
insert into auth.sessions values
 ('10000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','aal2',null),
 ('10000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000002','aal2',null),
 ('10000000-0000-0000-0000-000000000033','00000000-0000-0000-0000-000000000003','aal2',null),
 ('10000000-0000-0000-0000-000000000044','00000000-0000-0000-0000-000000000001','aal1',null),
 ('10000000-0000-0000-0000-000000000055','00000000-0000-0000-0000-000000000001','aal2',now()-interval '1 minute'),
 ('10000000-0000-0000-0000-000000000066','00000000-0000-0000-0000-000000000001','aal2',now()+interval '1 hour');

create function fixture.require(v boolean,label text)
returns void language plpgsql as $$
begin
  if v is not true then raise exception 'FAIL: %',label; end if;
  raise notice 'PASS: %',label;
end$$;

\ir high-risk-aal2-candidate.sql

-- An example high-risk RPC entry, still not installed in production.
create function public.practicum_purge_test_gate()
returns boolean language sql stable security definer set search_path = ''
as $$ select private.practicum_high_risk_aal2_allowed() $$;
revoke all on function public.practicum_purge_test_gate() from public;
grant execute on function public.practicum_purge_test_gate() to authenticated;

-- Synthetic irreversible action integration test: only disposable fixture rows.
create table fixture.high_risk_records(id text primary key);
insert into fixture.high_risk_records values('synthetic-a'),('synthetic-b');
create function public.practicum_purge_fixture(p_record text)
returns boolean language plpgsql security definer set search_path = ''
as $fixture_body$
begin
  if not private.practicum_high_risk_aal2_allowed() then return false; end if;
  delete from fixture.high_risk_records where id=p_record;
  return found;
end
$fixture_body$;
revoke all on function public.practicum_purge_fixture(text) from public;
grant execute on function public.practicum_purge_fixture(text) to authenticated;

select fixture.require(
  not has_schema_privilege('anon','private','USAGE'),
  'internal schema is not usable by anon');
select fixture.require(
  not has_function_privilege('anon','private.practicum_high_risk_aal2_allowed()','EXECUTE'),
  'anonymous cannot invoke internal MFA guard');
select fixture.require(
  not has_function_privilege('authenticated','private.practicum_high_risk_aal2_allowed()','EXECUTE'),
  'authenticated cannot invoke internal MFA guard directly');
select fixture.require(
  not has_function_privilege('anon','public.practicum_purge_test_gate()','EXECUTE'),
  'anonymous cannot invoke high-risk public gate');
select fixture.require(
  has_function_privilege('authenticated','public.practicum_purge_test_gate()','EXECUTE'),
  'authenticated can reach high-risk public RPC with MFA checks');

set local role authenticated;

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal1","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'AAL1 JWT rejected even if the database session is AAL2');
select fixture.require(not public.practicum_purge_fixture('synthetic-a'),
 'AAL1 request cannot perform a destructive synthetic high-risk action');
reset role;
select fixture.require((select count(*) from fixture.high_risk_records where id='synthetic-a')=1,
 'AAL1 rejected action left the synthetic row unchanged');
set local role authenticated;

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(public.practicum_purge_test_gate(),
 'active super admin with AAL2 JWT and live matching AAL2 session is admitted');
select fixture.require(public.practicum_purge_fixture('synthetic-a'),
 'AAL2 active administrator may purge a synthetic fixture row');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'missing AAL claim is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'missing session_id claim is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"malformed-id"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'malformed session_id fails closed without SQL exception');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000099"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'unknown session_id is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000022"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'session owned by another user is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000044"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'AAL2 JWT with live AAL1 database session is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000055"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'expired session not_after is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000002","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000022"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'viewer with matching AAL2 session is rejected');
select fixture.require(not public.practicum_purge_fixture('synthetic-b'),
 'AAL2 viewer cannot purge a synthetic fixture row');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000003","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000033"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'inactive super admin with matching AAL2 session is rejected');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000004","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000099"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'unrecognized staff user is rejected');

select set_config('request.jwt.claims','{}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'missing user and session are rejected');

-- Simulate revocation only in synthetic data; never touch production sessions.
reset role;
delete from auth.sessions
where id='10000000-0000-0000-0000-000000000066';
set local role authenticated;
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000066"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'revoked session is rejected even if synthetic JWT still claims AAL2');
reset role;

-- Simulate real-time staff authorization revocation without invalidating JWT.
update public.staff_profiles
set status='rejected'
where user_id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(not public.practicum_purge_test_gate(),
 'fresh staff revocation denies an otherwise valid live AAL2 session');
reset role;
update public.staff_profiles
set status='active',role='viewer'
where user_id='00000000-0000-0000-0000-000000000001';
set local role authenticated;
select fixture.require(not public.practicum_purge_test_gate(),
 'fresh staff role demotion denies an otherwise valid live AAL2 session');
reset role;

select fixture.require((select count(*) from auth.sessions)=5,
 'revocation test affects only isolated fixture rows');
select fixture.require(
  (select count(*) from fixture.high_risk_records)=1
  and exists(select 1 from fixture.high_risk_records where id='synthetic-b'),
  'only explicitly authorized synthetic mutation changed data');
\ir purge-compatibility-test.sql
rollback;
