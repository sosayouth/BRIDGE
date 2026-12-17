\set ON_ERROR_STOP on
begin;
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema private;
create schema auth;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,encrypted_password text);
create table public.staff_profiles(user_id uuid primary key,email text,display_name text,institution_id text,role text,status text);
create table public.cohorts(id uuid primary key,institution_id text);
create table public.people(id uuid primary key,cohort_id uuid,institution_id text,role text,status text,name text);
create table public.audit_logs(actor_user_id uuid,action text,entity_type text,entity_id text,institution_id text);
create table private.practicum_members(person_id uuid primary key,cohort_id uuid,reviewer_id uuid,revoked_at timestamptz,email text,mobile text,user_id uuid,ticket_hash bytea);
create table private.practicum_templates(code text,title text);
create table private.practicum_days(cohort_id uuid,practice_date date,due_at timestamptz,cancelled boolean);
create table private.practicum_diary_deadlines(cohort_id uuid,delay_days int,cutoff time);
create table private.practicum_assignments(id uuid,template_code text,person_id uuid,cohort_id uuid,due_at timestamptz);
create function private.current_role() returns text language sql stable as $$ select role from public.staff_profiles where user_id=auth.uid() and status='active' $$;
create function private.current_institution() returns text language sql stable as $$ select institution_id from public.staff_profiles where user_id=auth.uid() and status='active' $$;
create function private.practicum_is_phone_alias(text) returns boolean language sql immutable as $$ select false $$;
create function private.practicum_items(uuid,uuid) returns jsonb language sql stable as $$ select '[]'::jsonb $$;
CREATE OR REPLACE FUNCTION private.practicum_valid_reviewer(p_institution text, p_reviewer uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.staff_profiles
    where user_id=p_reviewer and status='active'
      and ((institution_id=p_institution and role in ('institution_admin','instructor'))
        or (user_id=(select auth.uid()) and role in ('super_admin','foundation_admin'))));
$function$
;
CREATE OR REPLACE FUNCTION private.practicum_manager(p_institution text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select (select auth.uid()) is not null and coalesce(
    private.current_role() in ('super_admin','foundation_admin') or
    (private.current_role() = 'institution_admin' and private.current_institution() = p_institution), false)
$function$
;
CREATE OR REPLACE FUNCTION private.practicum_log(p_action text, p_entity text, p_id text, p_institution text)
 RETURNS void
 LANGUAGE sql
 SET search_path TO ''
AS $function$
  insert into public.audit_logs(actor_user_id, action, entity_type, entity_id, institution_id)
  values ((select auth.uid()), p_action, p_entity, p_id, p_institution);
$function$
;
insert into public.staff_profiles values
 ('00000000-0000-0000-0000-000000000001','manager@example.invalid','Manager','sosa','institution_admin','active'),
 ('00000000-0000-0000-0000-000000000002','primary@example.invalid','Primary','sosa','instructor','active'),
 ('00000000-0000-0000-0000-000000000003','co@example.invalid','Co','sosa','instructor','active'),
 ('00000000-0000-0000-0000-000000000004','other@example.invalid','Other','other','instructor','active'),
 ('00000000-0000-0000-0000-000000000005','pending@example.invalid','Pending','sosa','instructor','pending'),
 ('00000000-0000-0000-0000-000000000006','viewer@example.invalid','Viewer','sosa','viewer','active'),
 ('00000000-0000-0000-0000-000000000007','manager2@example.invalid','Other manager','other','institution_admin','active');
insert into public.cohorts values ('00000000-0000-0000-0000-000000000011','sosa'),('00000000-0000-0000-0000-000000000012','other');
insert into public.people values
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','sosa','trainee','in_progress','Learner'),
 ('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000012','other','trainee','in_progress','Other learner');
insert into private.practicum_members(person_id,cohort_id,reviewer_id,email) values
 ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000002','learner@example.invalid'),
 ('00000000-0000-0000-0000-000000000022','00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000004','otherlearner@example.invalid');
\ir eorapshow_practicum_co_reviewers.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[])','execute')
 or not has_function_privilege('authenticated','public.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[])','execute')
 or has_table_privilege('authenticated','private.practicum_co_reviewers','select')
 or has_table_privilege('authenticated','private.practicum_co_reviewers','insert')
 then raise exception 'co reviewer grant failure'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021',array['00000000-0000-0000-0000-000000000003']::uuid[],'00000000-0000-0000-0000-000000000002','{}');
do $$ declare d jsonb; target uuid;
begin
 d:=private.practicum_board('00000000-0000-0000-0000-000000000011');
 if (d->'roster'->0->'co_reviewers'->0->>'label') is distinct from 'Co' or (d->>'multi_reviewer_enabled') is distinct from 'true' then raise exception 'co board failure'; end if;
 foreach target in array array['00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005','00000000-0000-0000-0000-000000000006']::uuid[] loop
  begin
    perform public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021',array[target],'00000000-0000-0000-0000-000000000002',array['00000000-0000-0000-0000-000000000003']::uuid[]);
    raise exception 'invalid co reviewer assigned';
  exception when insufficient_privilege then null; end;
 end loop;
 begin
  perform public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021','{}','00000000-0000-0000-0000-000000000002','{}');
  raise exception 'stale co edit accepted';
 exception when sqlstate 'PT409' then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',true);
do $$ begin
 if not private.practicum_reviewer('00000000-0000-0000-0000-000000000021') then raise exception 'primary access lost'; end if;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
do $$ begin
 if not private.practicum_reviewer('00000000-0000-0000-0000-000000000021') or private.practicum_reviewer('00000000-0000-0000-0000-000000000022') then raise exception 'co access scope failure'; end if;
 if jsonb_array_length(private.practicum_board('00000000-0000-0000-0000-000000000011')->'roster')<>1 then raise exception 'co roster access failure'; end if;
 begin
  perform public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021','{}','00000000-0000-0000-0000-000000000002',array['00000000-0000-0000-0000-000000000003']::uuid[]);
  raise exception 'instructor changed assignment';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000007',true);
do $$ begin
 begin
  perform public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021','{}','00000000-0000-0000-0000-000000000002',array['00000000-0000-0000-0000-000000000003']::uuid[]);
  raise exception 'cross-institution manager changed assignment';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
update public.staff_profiles set status='pending' where user_id='00000000-0000-0000-0000-000000000003';
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',true);
do $$ begin
 if private.practicum_reviewer('00000000-0000-0000-0000-000000000021') then raise exception 'inactive co access'; end if;
end $$;
reset role;
update public.staff_profiles set status='active' where user_id='00000000-0000-0000-0000-000000000003';
update private.practicum_members set revoked_at=now() where person_id='00000000-0000-0000-0000-000000000021';
set local role authenticated;
do $$ begin
 if private.practicum_reviewer('00000000-0000-0000-0000-000000000021') then raise exception 'revoked learner access'; end if;
end $$;
reset role;
update private.practicum_members set revoked_at=null,reviewer_id='00000000-0000-0000-0000-000000000003' where person_id='00000000-0000-0000-0000-000000000021';
do $$ begin
 if (select count(*) from private.practicum_co_reviewers)<>0 then raise exception 'duplicate promotion'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
select public.practicum_assign_co_reviewers_checked('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000021',array['00000000-0000-0000-0000-000000000002']::uuid[],'00000000-0000-0000-0000-000000000003','{}');
reset role;
update private.practicum_members set reviewer_id=null where person_id='00000000-0000-0000-0000-000000000021';
do $$ begin
 if (select count(*) from private.practicum_co_reviewers)<>0 then raise exception 'primary removal did not clear co reviewers'; end if;
 if (select count(*) from public.audit_logs)<>2 then raise exception 'audit log mismatch'; end if;
end $$;
rollback;

