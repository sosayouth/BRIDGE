-- Separate integration simulation: extends high-risk-aal2-test.sql before its ROLLBACK.
-- Disposable fixture database only. NOT a production migration or a literal copy
-- of private.practicum_purge_cohort; it covers its existing business and impact gates.
do $guard$
begin
  if current_database() <> 'bridge_fixture' then
    raise exception 'purge compatibility test is restricted to bridge_fixture';
  end if;
end
$guard$;

-- The prior test deliberately demoted this user; restore only the synthetic row.
update public.staff_profiles
set role = 'super_admin', status = 'active'
where user_id = '00000000-0000-0000-0000-000000000001';

create table fixture.purge_cohorts (
  id text primary key,
  name text not null,
  expected_impact jsonb not null
);
create table fixture.purge_audit (
  id text not null,
  operation text not null
);
insert into fixture.purge_cohorts values
  ('synthetic-purge-a', 'Synthetic 2027 Winter', '{"people":2,"work_items":3}'::jsonb),
  ('synthetic-purge-b', 'Synthetic 2027 Summer', '{"people":1,"work_items":1}'::jsonb);
grant select on fixture.purge_cohorts, fixture.purge_audit to authenticated;

-- Mimic the existing private.practicum_can_purge_cohort() business gate
-- independently from the new MFA guard. No real practicum data is represented.
create function fixture.business_purge_allowed()
returns boolean language sql stable set search_path = ''
as $body$
  select coalesce(current_setting('fixture.business_allowed', true) = 'true', false)
$body$;

-- The representative control flow preserves: existing permission -> MFA session
-- -> named cohort lock -> expected impact check -> mutation -> audit.
create function public.practicum_purge_compat_fixture(
  p_cohort text,
  p_name text,
  p_expected_impact jsonb
)
returns boolean language plpgsql security definer set search_path = ''
as $body$
begin
  if not fixture.business_purge_allowed() then
    raise exception 'existing manager authorization denied' using errcode = '42501';
  end if;
  if not private.practicum_high_risk_aal2_allowed() then
    raise exception 'additional authentication required' using errcode = '42501';
  end if;

  perform 1 from fixture.purge_cohorts c
    where c.id = p_cohort and c.name = p_name for update;
  if not found then
    raise exception 'cohort name mismatch' using errcode = 'P0002';
  end if;

  if p_expected_impact is distinct from
    (select c.expected_impact from fixture.purge_cohorts c where c.id=p_cohort)
  then
    raise exception 'cohort impact has changed' using errcode = '40001';
  end if;

  delete from fixture.purge_cohorts where id=p_cohort;
  insert into fixture.purge_audit(id,operation) values (p_cohort,'purge');
  return true;
end
$body$;
revoke all on function public.practicum_purge_compat_fixture(text,text,jsonb) from public;
grant execute on function public.practicum_purge_compat_fixture(text,text,jsonb)
  to authenticated;

-- Test wrapper catches expected failures so the transaction can continue.
create function fixture.expected_purge_denial(
  p_cohort text, p_name text, p_impact jsonb, p_code text
)
returns boolean language plpgsql set search_path = ''
as $body$
begin
  perform public.practicum_purge_compat_fixture(p_cohort,p_name,p_impact);
  return false;
exception when others then
  return sqlstate = p_code;
end
$body$;

select fixture.require(
  not has_function_privilege('anon',
    'public.practicum_purge_compat_fixture(text,text,jsonb)','EXECUTE'),
  'anonymous cannot execute high-risk purge compatibility entry');
select fixture.require(
  has_function_privilege('authenticated',
    'public.practicum_purge_compat_fixture(text,text,jsonb)','EXECUTE'),
  'signed-in role reaches purge entry only through server checks');

set local role authenticated;
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select set_config('fixture.business_allowed','false',true);

select fixture.require(
  fixture.expected_purge_denial('synthetic-purge-a','Synthetic 2027 Winter',
    '{"people":2,"work_items":3}'::jsonb, '42501'),
  'AAL2 does not override existing manager authorization');
select fixture.require(
  (select count(*) from fixture.purge_cohorts)=2,
  'denial by existing business guard leaves both cohorts unchanged');

select set_config('fixture.business_allowed','true',true);
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal1","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(
  fixture.expected_purge_denial('synthetic-purge-a','Synthetic 2027 Winter',
    '{"people":2,"work_items":3}'::jsonb, '42501'),
  'business-authorized AAL1 is denied before any destructive action');

select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000011"}',true);
select fixture.require(
  fixture.expected_purge_denial('synthetic-purge-a','Wrong cohort name',
    '{"people":2,"work_items":3}'::jsonb, 'P0002'),
  'valid AAL2 session cannot bypass cohort name matching');
select fixture.require(
  fixture.expected_purge_denial('synthetic-purge-a','Synthetic 2027 Winter',
    '{"people":99,"work_items":3}'::jsonb, '40001'),
  'valid AAL2 session cannot bypass stale expected-impact confirmation');
select fixture.require(
  (select count(*) from fixture.purge_audit)=0,
  'denied requests leave no audit or destructive side effects');

select fixture.require(
  public.practicum_purge_compat_fixture('synthetic-purge-a',
    'Synthetic 2027 Winter','{"people":2,"work_items":3}'::jsonb),
  'current AAL2, business authorization, cohort name and impact permit deletion');
select fixture.require(
  not exists(select 1 from fixture.purge_cohorts where id='synthetic-purge-a'),
  'authorized delete removes exactly the selected synthetic cohort');
select fixture.require(
  exists(select 1 from fixture.purge_cohorts where id='synthetic-purge-b'),
  'authorized delete preserves the unrelated synthetic cohort');
select fixture.require(
  (select count(*) from fixture.purge_audit)=1,
  'exactly one audit entry exists for an authorized synthetic delete');

-- Even valid business permission and confirmed impact cannot reuse a revoked session.
select set_config('request.jwt.claims',
 '{"sub":"00000000-0000-0000-0000-000000000001","aal":"aal2","session_id":"10000000-0000-0000-0000-000000000066"}',true);
select fixture.require(
  fixture.expected_purge_denial('synthetic-purge-b','Synthetic 2027 Summer',
    '{"people":1,"work_items":1}'::jsonb, '42501'),
  'revoked AAL2 session denied before a second synthetic delete');
select fixture.require(
  (select count(*) from fixture.purge_cohorts)=1
  and (select count(*) from fixture.purge_audit)=1,
  'revoked-session rejection preserves cohort and audit counts');

reset role;
-- The parent test ROLLBACK removes these temporary tables and functions.
