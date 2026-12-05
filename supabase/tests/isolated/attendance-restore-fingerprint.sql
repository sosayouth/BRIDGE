\set ON_ERROR_STOP on
-- Read-only fingerprints of committed synthetic attendance fixture, before/after restore.
DO $$ BEGIN
  IF current_database() NOT IN ('bridge_attendance_fixture','bridge_attendance_restored')
    THEN RAISE EXCEPTION 'DISPOSABLE ATTENDANCE DATABASE REQUIRED'; END IF;
  IF (SELECT count(*) FROM private.practicum_attendance) < 2 OR
     (SELECT count(*) FROM private.practicum_attendance_corrections) < 3
    THEN RAISE EXCEPTION 'COMMITTED SYNTHETIC ATTENDANCE HISTORY REQUIRED'; END IF;
END $$;
SET search_path = pg_catalog;
SET timezone = 'UTC';
-- Count and canonical ordered row hashes for all fixture tables. No row contents printed.
SELECT format('SELECT %L || ''|'' || count(*)::text || ''|'' || md5(coalesce(string_agg(to_jsonb(t)::text, chr(10) ORDER BY to_jsonb(t)::text), '''')) FROM %I.%I t;',
  n.nspname||'.'||c.relname,n.nspname,c.relname)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('auth','public','private','fixture') AND c.relkind='r'
ORDER BY n.nspname,c.relname
\gexec
SELECT 'table-permission|'||n.nspname||'.'||c.relname||'|'||c.relrowsecurity||'|'||c.relforcerowsecurity||'|'||
  pg_get_userbyid(c.relowner)||'|'||coalesce((
    SELECT string_agg(concat_ws(':',a.grantor,a.grantee,a.privilege_type,a.is_grantable), ',' ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable)
    FROM aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
  ),'')
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('auth','public','private','fixture') AND c.relkind='r'
ORDER BY n.nspname,c.relname;
SELECT 'constraint|'||n.nspname||'.'||c.relname||'|'||k.conname||'|'||md5(pg_get_constraintdef(k.oid))
FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname IN ('auth','public','private','fixture') ORDER BY n.nspname,c.relname,k.conname;
SELECT 'function|'||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')|'||
  md5(pg_get_functiondef(p.oid))||'|'||pg_get_userbyid(p.proowner)||'|'||coalesce((
    SELECT string_agg(concat_ws(':',a.grantor,a.grantee,a.privilege_type,a.is_grantable), ',' ORDER BY a.grantor,a.grantee,a.privilege_type,a.is_grantable)
    FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
  ),'')
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname IN ('auth','public','private','fixture') AND p.prokind='f'
ORDER BY n.nspname,p.proname,pg_get_function_identity_arguments(p.oid);
SELECT 'policy|'||schemaname||'.'||tablename||'|'||policyname||'|'||md5(to_jsonb(p)::text)
FROM pg_policies p WHERE schemaname IN ('auth','public','private','fixture')
ORDER BY schemaname,tablename,policyname;
