-- READ-ONLY: preflight for BRIDGE closeout candidate, safe against hosted Supabase.
-- Outputs one row per invariant. ALL passed=true is required before considering release.
-- No user rows, JWTs, emails or credentials are queried or exposed.
with checks as (
  select 'people/cohorts target columns'::text check_id,
    (
      select count(*)=7 from (
        values
          ('people','id','uuid'),('people','cohort_id','uuid'),
          ('people','institution_id','text'),('people','role','text'),
          ('people','status','text'),('cohorts','id','uuid'),
          ('cohorts','institution_id','text')
      ) expected(tab,col,kind)
      join pg_catalog.pg_namespace ns on ns.nspname='public'
      join pg_catalog.pg_class t on t.relnamespace=ns.oid and t.relname=expected.tab and t.relkind='r'
      join pg_catalog.pg_attribute a on a.attrelid=t.oid and a.attname=expected.col
        and a.attnum>0 and not a.attisdropped
      where pg_catalog.format_type(a.atttypid,a.atttypmod)=expected.kind
    ) passed
  union all
  select 'staff profile authorization fields',
    (
      select count(*)=4 from (
        values ('user_id','uuid'),('institution_id','text'),
          ('role','text'),('status','text')
      ) expected(col,kind)
      join pg_catalog.pg_namespace ns on ns.nspname='public'
      join pg_catalog.pg_class t on t.relnamespace=ns.oid and t.relname='staff_profiles' and t.relkind='r'
      join pg_catalog.pg_attribute a on a.attrelid=t.oid and a.attname=expected.col
        and a.attnum>0 and not a.attisdropped
      where pg_catalog.format_type(a.atttypid,a.atttypmod)=expected.kind
    )
  union all
  select 'active institution manager SQL signature',
    exists (
      select 1 from pg_catalog.pg_proc p
      join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where n.nspname='private' and p.proname='practicum_manager'
        and pg_catalog.pg_get_function_identity_arguments(p.oid)='p_institution text'
        and p.prorettype='boolean'::regtype and p.prosecdef=true
        and p.provolatile='s'
        and array_to_string(p.proconfig,',') like '%search_path=%'
        and pg_catalog.pg_get_functiondef(p.oid) ilike '%private.current_role()%'
        and pg_catalog.pg_get_functiondef(p.oid) ilike '%private.current_institution()%'
    )
  union all
  select 'authenticated has private schema usage; anon denied',
    (select pg_catalog.has_schema_privilege('authenticated','private','USAGE')
      and not pg_catalog.has_schema_privilege('anon','private','USAGE'))
  union all
  select 'auth.uid() identity helper exists',
    to_regprocedure('auth.uid()') is not null
  union all
  select 'no existing closeout tables (refuse partial rollout)',
    not exists (
      select 1 from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
      where n.nspname='private' and c.relname in ('practicum_closeout_state','practicum_closeout_events')
    )
  union all
  select 'no existing closeout RPCs (refuse conflicting release)',
    not exists (
      select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
      where n.nspname in ('private','public')
        and p.proname in ('practicum_closeout_list','practicum_closeout_record','practicum_closeout_history')
    )
)
select check_id,passed,
  case when passed then 'PASS' else 'BLOCK: investigate before changing schema' end as decision
from checks order by check_id;
