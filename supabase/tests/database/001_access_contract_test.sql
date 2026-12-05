begin;

create extension if not exists pgtap with schema extensions;

select extensions.plan(27);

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

select extensions.ok(
  exists (select 1 from pg_tables where schemaname='private' and tablename='practicum_members') and not exists (select 1 from pg_tables where schemaname in ('public','private') and not rowsecurity),
  'all application tables have RLS'
);

select extensions.ok(
  not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='private' and c.relkind in ('r','p') and (has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'))),
  'private tables deny direct access to client roles'
);

select extensions.ok(
  not has_schema_privilege('anon','private','USAGE'),
  'anonymous role cannot use private schema'
);

select extensions.ok(
  not exists (select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname like 'practicum_%' and has_function_privilege('anon',p.oid,'EXECUTE')),
  'anonymous role cannot execute public practicum RPCs'
);

select extensions.ok(
  exists (select 1 from pg_policies where schemaname='public' and tablename='manual_chapters' and cmd='SELECT' and 'anon'=any(roles)) and not exists (select 1 from pg_policies where schemaname='public' and ('anon'=any(roles) or 'public'=any(roles)) and not (tablename='manual_chapters' and cmd='SELECT')),
  'anonymous policies are limited to manual read'
);

select extensions.ok(
  not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('people','staff_profiles','audit_logs','cohorts','manual_revisions','manual_editors') and has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  'sensitive public tables deny anonymous direct privileges'
);

select extensions.ok(
  not exists (select 1 from (values ('practicum_download','SELECT'),('practicum_upload','INSERT'),('practicum_cohort_cleanup_read','SELECT'),('practicum_cohort_cleanup_delete','DELETE')) as expected(name,command) where not exists (select 1 from pg_policies p where p.schemaname='storage' and p.tablename='objects' and p.policyname=expected.name and p.cmd=expected.command and p.roles=array['authenticated']::name[])),
  'required submission storage policies exist'
);

select extensions.ok(
  not exists (select 1 from pg_policies where schemaname='storage' and tablename='objects' and ('anon'=any(roles) or 'public'=any(roles))),
  'no anonymous storage policy on submissions'
);

select extensions.ok(
  exists (select 1 from pg_tables where schemaname='public' and tablename='audit_logs' and rowsecurity),
  'audit log table remains protected by RLS'
);

select extensions.ok(
  not has_table_privilege('anon','public.audit_logs','SELECT'),
  'audit log is not readable by anonymous role'
);

select extensions.ok(
  not has_table_privilege('anon','public.audit_logs','INSERT,UPDATE,DELETE,TRUNCATE') and not has_table_privilege('authenticated','public.audit_logs','INSERT,UPDATE,DELETE,TRUNCATE'),
  'audit log rejects direct client writes'
);

select extensions.ok(
  not exists (select 1 from pg_policies where schemaname='public' and tablename='audit_logs' and cmd in ('ALL','INSERT','UPDATE','DELETE') and ('anon'=any(roles) or 'authenticated'=any(roles) or 'public'=any(roles))),
  'audit log has no client write policy'
);

select extensions.ok(
  not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE'),('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(priv) where n.nspname='public' and c.relname in ('instructor_profiles','instructor_career_entries') and has_table_privilege('anon',c.oid,p.priv)),
  'instructor tables deny every anonymous privilege'
);

select extensions.ok(
  (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('SELECT'),('INSERT'),('UPDATE'),('DELETE')) p(priv) where n.nspname='public' and c.relname in ('instructor_profiles','instructor_career_entries') and has_table_privilege('authenticated',c.oid,p.priv))=8 and not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(priv) where n.nspname='public' and c.relname in ('instructor_profiles','instructor_career_entries') and has_table_privilege('authenticated',c.oid,p.priv)),
  'instructor staff CRUD preserved without elevated privileges'
);

select extensions.ok(
  not exists (select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace cross join (values ('TRUNCATE'),('REFERENCES'),('TRIGGER'),('MAINTAIN')) p(priv) where n.nspname in ('public','private') and c.relkind in ('r','p') and (has_table_privilege('anon',c.oid,p.priv) or has_table_privilege('authenticated',c.oid,p.priv))),
  'no broad table administration grants to client roles'
);

select * from extensions.finish();
rollback;
