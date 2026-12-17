\set ON_ERROR_STOP on
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema private;
create schema auth;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,encrypted_password text);
create table public.institutions(id text primary key);
create table public.cohorts(id uuid primary key,institution_id text);
create table public.people(id uuid primary key,cohort_id uuid,institution_id text,role text,status text,name text);
create table public.staff_profiles(user_id uuid primary key,email text,display_name text,institution_id text,role text,status text);
create table private.practicum_members(person_id uuid primary key,cohort_id uuid,reviewer_id uuid,revoked_at timestamptz,email text,mobile text,user_id uuid,ticket_hash bytea);
create table private.practicum_co_reviewers(person_id uuid,reviewer_id uuid);
create table private.practicum_templates(code text primary key,title text,fields jsonb);
create table private.practicum_days(cohort_id uuid,practice_date date,due_at timestamptz,cancelled boolean);
create table private.practicum_diary_deadlines(cohort_id uuid,delay_days int,cutoff time);
create table private.practicum_assignments(id uuid primary key default gen_random_uuid(),cohort_id uuid,template_code text references private.practicum_templates(code),person_id uuid,due_at timestamptz,instructions text default '',unique nulls not distinct(cohort_id,template_code,person_id));
create table private.practicum_work(id uuid primary key default gen_random_uuid(),person_id uuid,practice_date date,assignment_id uuid references private.practicum_assignments(id),status text default 'draft',submitted_version int default 0,unique(person_id,assignment_id));
create table private.practicum_versions(work_id uuid,version int,submitted_at timestamptz,due_at timestamptz,body jsonb);
create function private.practicum_manager(org text) returns boolean language sql stable security definer as $$select exists(select 1 from public.staff_profiles where user_id=auth.uid() and institution_id=org and role='institution_admin')$$;
create function private.practicum_reviewer(uuid) returns boolean language sql stable as $$select false$$;
create function private.practicum_owner(p uuid,b boolean) returns boolean language sql stable as $$select auth.uid()=p$$;
create function private.practicum_is_phone_alias(text) returns boolean language sql as $$select false$$;
create function private.practicum_diary_minutes(jsonb) returns integer language sql as $$select 0$$;
create function private.practicum_item(uuid) returns jsonb language sql as $$select jsonb_build_object('id',$1)$$;
create function private.practicum_log(text,text,text,text) returns void language sql as $$select null::void$$;
create function private.practicum_items(uuid,uuid) returns jsonb language sql stable as $$select '[]'::jsonb$$;
insert into public.institutions values ('a'),('b');
insert into public.cohorts values ('00000000-0000-0000-0000-000000000011','a'),('00000000-0000-0000-0000-000000000012','b');
insert into public.staff_profiles values ('00000000-0000-0000-0000-000000000001','a','A','a','institution_admin','active'),('00000000-0000-0000-0000-000000000002','b','B','b','institution_admin','active'),('00000000-0000-0000-0000-000000000003','c','C','a','instructor','active');
insert into public.people values ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011','a','trainee','active','Learner');
insert into private.practicum_members(person_id,cohort_id) values ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000011');
insert into private.practicum_templates values ('diary','Diary','[]'),('institution','Original','[{"key":"overview","label":"Original field","required":true}]'),('final','Final','[{"key":"summary","label":"Summary","required":true}]');
insert into private.practicum_assignments(id,cohort_id,template_code,due_at) values ('00000000-0000-0000-0000-000000000031','00000000-0000-0000-0000-000000000011','institution','2027-02-01');
insert into private.practicum_work(person_id,assignment_id,status,submitted_version) values ('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000031','submitted',1);
insert into private.practicum_versions select id,1,'2027-01-25','2027-02-01','{"overview":"preserved"}' from private.practicum_work;
\ir eorapshow_practicum_report_catalog.sql
grant execute on function private.practicum_board(uuid),private.practicum_assign(uuid,text,uuid,timestamptz,text),private.practicum_open(uuid,date,uuid),private.practicum_items(uuid,uuid) to authenticated;
do $$ begin
 if has_table_privilege('authenticated','private.practicum_report_catalog','select') or has_function_privilege('anon','public.practicum_report_manage(uuid,text,text,integer,text,jsonb,integer)','execute') or has_function_privilege('authenticated','private.practicum_report_list(text)','execute') then raise exception 'grant leakage'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ declare c uuid:='00000000-0000-0000-0000-000000000011'; a uuid:='00000000-0000-0000-0000-000000000031'; newcode text; newfamily text; newa uuid; b jsonb; f jsonb:='[{"key":"new_field","label":"Edited field","required":true}]';
begin
 perform public.practicum_report_manage(c,'edit','institution',0,'Edited',f,null);
 b:=private.practicum_board(c);
 newcode:=b->'report_catalog'->0->>'code';
 if newcode='institution' or b->'assignments'->0->>'title'<>'Original' then raise exception 'immutable version failure'; end if;
 if private.practicum_assign(c,newcode,null,'2027-02-05','updated')<>a then raise exception 'duplicate assignment'; end if;
 if private.practicum_board(c)->'assignments'->0->>'title'<>'Original' then raise exception 'existing work overwritten'; end if;
 begin
  perform public.practicum_report_assignment_edit(c,a,'2027-02-05','updated',true,'2027-02-05','updated',false);
  raise exception 'excluded submitted assignment';
 exception when raise_exception then if sqlerrm='excluded submitted assignment' then raise; end if; end;
 perform public.practicum_report_assignment_edit(c,a,'2027-02-10','direct edit',false,'2027-02-05','updated',false);
 perform public.practicum_report_manage(c,'exclude','institution',1,null,null,null);
 if exists(select 1 from jsonb_array_elements(private.practicum_board(c)->'templates') x where x->>'code'=newcode) then raise exception 'excluded still available'; end if;
 perform public.practicum_report_manage(c,'restore','institution',2,null,null,null);
 perform public.practicum_report_manage(c,'add',null,null,'Custom',f,null);
 select x->>'family',x->>'code' into newfamily,newcode from jsonb_array_elements(private.practicum_board(c)->'report_catalog') x where x->>'title'='Custom';
 perform public.practicum_report_manage(c,'reorder',newfamily,1,null,null,1);
 if private.practicum_board(c)->'report_catalog'->0->>'title'<>'Custom' then raise exception 'order failure'; end if;
 newa:=private.practicum_assign(c,newcode,null,'2027-02-06','');
 perform public.practicum_report_assignment_edit(c,newa,'2027-02-06','',true,'2027-02-06','',false);
 if exists(select 1 from jsonb_array_elements(private.practicum_board(c)->'items') x where x->>'assignment_id'=newa::text) then raise exception 'excluded task visible'; end if;
 perform public.practicum_report_assignment_edit(c,newa,'2027-02-06','',false,'2027-02-06','',true);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 if exists(select 1 from jsonb_array_elements(private.practicum_board('00000000-0000-0000-0000-000000000012')->'templates') x where x->>'code'=newcode) then raise exception 'cross institution catalog'; end if;
 begin
  perform public.practicum_report_manage(c,'add',null,null,'Unauthorized',f,null); raise exception 'cross institution edit accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform private.practicum_assign('00000000-0000-0000-0000-000000000012',newcode,null,'2027-02-06',''); raise exception 'cross institution template accepted';
 exception when raise_exception then if sqlerrm='cross institution template accepted' then raise; end if; end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 begin
  perform public.practicum_report_manage(c,'add',null,null,'Unauthorized',f,null); raise exception 'instructor edit accepted';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if (select count(*) from private.practicum_work)<>1 or (select body->>'overview' from private.practicum_versions)<>'preserved' or (select template_code from private.practicum_assignments where id='00000000-0000-0000-0000-000000000031')<>'institution' then raise exception 'existing history changed'; end if;
end $$;
