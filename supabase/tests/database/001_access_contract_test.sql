begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(12);

select extensions.ok(
  coalesce((select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='people'), false),
  'public.people has RLS enabled'
);
select extensions.ok(
  coalesce((select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='staff_profiles'), false),
  'public.staff_profiles has RLS enabled'
);
select extensions.ok(
  coalesce((select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname='cohorts'), false),
  'public.cohorts has RLS enabled'
);
select extensions.ok(
  coalesce((select relrowsecurity from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relname='practicum_members'), false),
  'private.practicum_members has RLS enabled'
);
select extensions.ok(
  not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname in ('public','private') and p.prosecdef
      and (p.proconfig is null or not exists (
        select 1 from unnest(p.proconfig) setting where setting like 'search_path=%'
      ))
  ),
  'all security definer functions have a fixed search_path'
);
select extensions.ok(
  not exists (
    select 1 from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid=p.pronamespace
    where n.nspname='private' and p.prosecdef
      and pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE')
  ),
  'anonymous role cannot execute private security definer functions'
);
select extensions.ok(
  exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='practicum_issue_invite'),
  'invite permission function exists'
);
select extensions.ok(
  exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='practicum_delete_cohort'),
  'empty cohort deletion function exists'
);
select extensions.ok(
  exists (select 1 from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace where n.nspname='private' and p.proname='practicum_purge_cohort'),
  'super administrator cohort purge function exists'
);
select extensions.ok(
  exists (select 1 from storage.buckets where id='practicum-submissions' and not public),
  'submission bucket is private'
);
select extensions.ok(
  exists (select 1 from storage.buckets where id='practicum-submissions' and file_size_limit=10485760),
  'submission bucket limits files to 10 MB'
);
select extensions.ok(
  exists (select 1 from storage.buckets where id='practicum-submissions' and 'application/pdf'=any(allowed_mime_types)),
  'submission bucket accepts PDF files'
);

select * from extensions.finish();
rollback;
