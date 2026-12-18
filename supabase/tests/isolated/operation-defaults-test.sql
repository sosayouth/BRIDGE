\set ON_ERROR_STOP on
-- Run ONLY against disposable fixture database.
do $$ begin if current_database()<>'bridge_operation_fixture' then raise exception 'OPERATION FIXTURE DATABASE REQUIRED'; end if; end $$;
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon nologin; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated nologin; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role nologin; end if;
end $$;
create schema private;
create schema auth;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.institutions(id text primary key);
create table public.cohorts(id uuid primary key,institution_id text references public.institutions(id));
create table public.staff_profiles(user_id uuid primary key,role text,status text,institution_id text);
create table public.audit_logs(actor_user_id uuid,action text,entity_type text,entity_id text,institution_id text);
create function private.practicum_manager(p_institution text) returns boolean language sql stable security definer set search_path='' as $$
 select (select auth.uid()) is not null and exists(select 1 from public.staff_profiles where user_id=(select auth.uid()) and status='active' and (role in ('super_admin','foundation_admin') or(role='institution_admin' and institution_id=p_institution)))
$$;
create function private.practicum_log(p_action text,p_entity text,p_id text,p_institution text) returns void language sql set search_path='' as $$ insert into public.audit_logs values((select auth.uid()),p_action,p_entity,p_id,p_institution) $$;
insert into public.institutions values('a'),('b');
insert into public.cohorts values('00000000-0000-0000-0000-000000000001','a'),('00000000-0000-0000-0000-000000000002','b'),('00000000-0000-0000-0000-000000000003','a');
insert into public.staff_profiles values('00000000-0000-0000-0000-000000000010','institution_admin','active','a'),('00000000-0000-0000-0000-000000000011','instructor','active','a');
\ir bridge_operation_defaults_and_cohort_export.sql
begin;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000010',true);
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001'; b uuid:='00000000-0000-0000-0000-000000000002'; same_org uuid:='00000000-0000-0000-0000-000000000003'; settings jsonb:='{"starts":"09:00","ends":"18:00","break_minutes":60,"delay_days":1,"cutoff":"18:00"}'; response jsonb; denied boolean;
begin
 if public.bridge_operation_defaults(a,null,null)->'settings' <> 'null'::jsonb then raise exception 'unexpected initial defaults'; end if;
 response:=public.bridge_operation_defaults(a,settings,null);
 if response->'settings' is distinct from settings or public.bridge_operation_defaults(same_org,null,null) is distinct from response then raise exception 'shared defaults mismatch'; end if;
 denied:=false; begin perform public.bridge_operation_defaults(a,settings,null); exception when serialization_failure then denied:=true; end; if not denied then raise exception 'stale write allowed'; end if;
 denied:=false; begin perform public.bridge_operation_defaults(a,jsonb_set(settings,'{break_minutes}','600'),response->>'revision'); exception when check_violation then denied:=true; end; if not denied then raise exception 'invalid duration allowed'; end if;
 denied:=false; begin perform public.bridge_operation_defaults(b,null,null); exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'cross-org read allowed'; end if;
 perform public.bridge_cohort_export(a,'progress');
 denied:=false; begin perform public.bridge_cohort_export(b,'progress'); exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'cross-org export allowed'; end if;
 denied:=false; begin perform public.bridge_cohort_export(a,'arbitrary'); exception when invalid_parameter_value then denied:=true; end; if not denied then raise exception 'invalid export kind allowed'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000011',true);
 denied:=false; begin perform public.bridge_cohort_export(a,'roster'); exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'instructor export allowed'; end if;
 denied:=false; begin perform public.bridge_operation_defaults(a,null,null); exception when insufficient_privilege then denied:=true; end; if not denied then raise exception 'instructor settings read allowed'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.audit_logs)<>2 then raise exception 'audit count mismatch'; end if;
 if has_function_privilege('anon','public.bridge_operation_defaults(uuid,jsonb,text)','execute') or has_function_privilege('anon','public.bridge_cohort_export(uuid,text)','execute') then raise exception 'anonymous execute exposed'; end if;
 if has_table_privilege('authenticated','private.bridge_operation_defaults','select') then raise exception 'direct table read exposed'; end if;
end $$;
rollback;
do $$ begin if exists(select 1 from private.bridge_operation_defaults) or exists(select 1 from public.audit_logs) then raise exception 'rollback failed'; end if; end $$;
