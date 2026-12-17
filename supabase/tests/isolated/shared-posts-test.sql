\set ON_ERROR_STOP on
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
end $$;
create schema private;
create schema auth;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table public.institutions(id text primary key);
create table public.people(id uuid primary key,institution_id text);
create function private.practicum_manager(org text) returns boolean language sql stable security definer as $$select auth.uid()='00000000-0000-0000-0000-000000000001' and org='a'$$;
create function private.practicum_owner(p uuid,b boolean) returns boolean language sql stable as $$select auth.uid()=p$$;
create function private.practicum_log(text,text,text,text) returns void language sql as $$select null::void$$;
insert into public.institutions values ('a'),('b');
insert into public.people values ('00000000-0000-0000-0000-000000000002','a'),('00000000-0000-0000-0000-000000000003','b');
\ir eorapshow_practicum_shared_posts.sql
do $$ begin
 if has_table_privilege('authenticated','private.practicum_shared_posts','select') or has_function_privilege('anon','public.practicum_shared_list(text,uuid)','execute') then raise exception 'privilege leakage'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ declare id uuid; row jsonb; begin
 id:=public.practicum_shared_save('a',null,'resource','Test','body',false,'test.txt','text/plain','VGVzdA==',null);
 row:=public.practicum_shared_list('a',null)->0;
 if row->>'title'<>'Test' or row ? 'file_data' then raise exception 'unexpected list'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000002'))<>0 then raise exception 'draft visible'; end if;
 begin
 perform public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000002',id);raise exception 'draft attachment visible';
 exception when insufficient_privilege then null; end;
 begin
 perform public.practicum_shared_save('a',null,'notice','Bad','bad',true,null,null,null,null);raise exception 'student can write';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
 perform public.practicum_shared_save('a',id,'resource','Published','body',true,null,null,null,(row->>'updated_at')::timestamptz);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 if public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000002')->0->>'title'<>'Published' or public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000002',id)->>'data'<>'VGVzdA==' then raise exception 'shared resource not accessible'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000003'))<>0 then raise exception 'cross-institution list'; end if;
 begin
 perform public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000003',id);raise exception 'cross-institution file';
 exception when insufficient_privilege then null; end;
 begin
 perform public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000002');raise exception 'impersonation';
 exception when insufficient_privilege then null; end;
end $$;
reset role;


-- Additive migration must preserve the existing institution post and enforce separate global publishing.
create function private.current_role() returns text language sql stable as $$
 select case auth.uid()
 when '00000000-0000-0000-0000-000000000001'::uuid then 'institution_admin'
 when '00000000-0000-0000-0000-000000000004'::uuid then 'super_admin'
 when '00000000-0000-0000-0000-000000000005'::uuid then 'foundation_admin'
 else null end
$$;
insert into public.institutions values ('foundation');
\ir eorapshow_practicum_global_notices.sql
do $$ begin
 if (select count(*) from private.practicum_shared_posts where not audience_all)<>1 then raise exception 'previous post not preserved'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 begin
 perform public.practicum_shared_save('all',null,'notice','Denied','',true,null,null,null,null);raise exception 'institution admin can publish globally';
 exception when insufficient_privilege then null; end;
 begin
 perform public.practicum_shared_list('all',null);raise exception 'institution admin can list global drafts';
 exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$ declare id uuid; draft uuid; row jsonb; begin
 id:=public.practicum_shared_save('all',null,'notice','Global','body',true,'notice.txt','text/plain','VGVzdA==',null);
 draft:=public.practicum_shared_save('all',null,'notice','Draft','body',false,null,null,null,null);
 if jsonb_array_length(public.practicum_shared_list('all',null))<>2 then raise exception 'global list missing'; end if;
 begin
 perform public.practicum_shared_save('all',null,'resource','Invalid','',true,null,null,null,null);raise exception 'global resource admitted';
 exception when raise_exception then if sqlerrm='global resource admitted' then raise; end if; end;
 select x into row from jsonb_array_elements(public.practicum_shared_list('all',null)) x where x->>'id'=id::text;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
 begin
 perform public.practicum_shared_save('a',id,'notice','Hijack','',true,null,null,null,(row->>'updated_at')::timestamptz);raise exception 'global post overwrite';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000002'))<>2 then raise exception 'own and global not shown'; end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000003'))<>1 or public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000003',id)->>'data'<>'VGVzdA==' then raise exception 'global visibility failure'; end if;
 begin
 perform public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000003',draft);raise exception 'draft readable';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
 perform public.practicum_shared_save('all',id,'notice','Global','body',false,null,null,null,(row->>'updated_at')::timestamptz);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000003'))<>0 then raise exception 'unpublished global visible'; end if;
end $$;
reset role;

-- Admin archive migration against the same existing posts, without deleting fixtures.
alter table public.people add column name text default 'fixture', add column updated_at timestamptz default now(), add column cohort_id uuid;
create table private.practicum_members(person_id uuid primary key);
create table public.monthly_metrics(id uuid primary key,institution_id text,month date,updated_at timestamptz default now());
create table public.instructor_profiles(id uuid primary key,institution_id text,name text,updated_at timestamptz default now());
create table public.instructor_career_entries(id uuid primary key,institution_id text,profile_id uuid,duty text,updated_at timestamptz default now());
alter table public.monthly_metrics enable row level security;
alter table public.instructor_profiles enable row level security;
alter table public.instructor_career_entries enable row level security;
alter table public.people enable row level security;
create policy fixture_select on public.monthly_metrics for select to authenticated using (true);
create policy fixture_select on public.instructor_profiles for select to authenticated using (true);
create policy fixture_select on public.instructor_career_entries for select to authenticated using (true);
create policy fixture_select on public.people for select to authenticated using (true);
grant select on public.monthly_metrics,public.instructor_profiles,public.instructor_career_entries,public.people to authenticated;
insert into public.monthly_metrics(id,institution_id,month) values('00000000-0000-0000-0000-000000000010','a','2027-01-01');
insert into public.instructor_profiles(id,institution_id,name) values('00000000-0000-0000-0000-000000000011','a','fixture');
insert into public.instructor_career_entries(id,institution_id,profile_id,duty) values('00000000-0000-0000-0000-000000000012','a','00000000-0000-0000-0000-000000000011','fixture');
insert into private.practicum_members values('00000000-0000-0000-0000-000000000002');
\ir eorapshow_bridge_admin_trash.sql
do $$ begin
 if has_table_privilege('authenticated','private.bridge_admin_trash','select') or has_function_privilege('anon','public.bridge_admin_archive(text,uuid,text,timestamptz)','execute') then raise exception 'archive privileges leaked';end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ declare row jsonb; ident uuid; stamp timestamptz; begin
 row:=public.practicum_shared_list('a',null)->0;ident:=(row->>'id')::uuid;
 perform public.bridge_admin_archive('post',ident,'fixture',(row->>'updated_at')::timestamptz);
 if jsonb_array_length(public.practicum_shared_list('a',null))<>0 or jsonb_array_length(public.bridge_admin_trash_list('a'))<>1 then raise exception 'archive list failed';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 if jsonb_array_length(public.practicum_shared_list(null,'00000000-0000-0000-0000-000000000002'))<>0 then raise exception 'archived post visible';end if;
 begin perform public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000002',ident);raise exception 'archived attachment visible';exception when insufficient_privilege then null;end;
 begin perform public.bridge_admin_restore('post',ident);raise exception 'student restores';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
 perform public.bridge_admin_restore('post',ident);
 row:=public.practicum_shared_list('a',null)->0;
 if row->>'title'<>'Published' then raise exception 'restore failed';end if;
 perform public.bridge_shared_attachment_remove('a',ident,(row->>'updated_at')::timestamptz);
 if public.practicum_shared_list('a',null)->0->>'file_name' is not null then raise exception 'attachment remains';end if;
 select updated_at into stamp from public.monthly_metrics where id='00000000-0000-0000-0000-000000000010';
 perform public.bridge_admin_archive('monthly','00000000-0000-0000-0000-000000000010','fixture',stamp);
 if exists(select 1 from public.monthly_metrics) then raise exception 'archived metric visible';end if;
 perform public.bridge_admin_restore('monthly','00000000-0000-0000-0000-000000000010');
 if not exists(select 1 from public.monthly_metrics) then raise exception 'metric missing';end if;
 select updated_at into stamp from public.instructor_profiles where id='00000000-0000-0000-0000-000000000011';
 perform public.bridge_admin_archive('instructor','00000000-0000-0000-0000-000000000011','fixture',stamp);
 if exists(select 1 from public.instructor_profiles) or exists(select 1 from public.instructor_career_entries) then raise exception 'archived instructor visible';end if;
 perform public.bridge_admin_restore('instructor','00000000-0000-0000-0000-000000000011');
 if not exists(select 1 from public.instructor_career_entries) then raise exception 'career missing';end if;
 select updated_at into stamp from public.people where id='00000000-0000-0000-0000-000000000002';
 begin perform public.bridge_admin_archive('person','00000000-0000-0000-0000-000000000002','fixture',stamp);raise exception 'linked person archived';exception when raise_exception then if sqlerrm='linked person archived' then raise;end if;end;
 begin perform public.bridge_admin_trash_list('b');raise exception 'cross-org trash';exception when insufficient_privilege then null;end;
end $$;
reset role;
do $$ begin
 if (select count(*) from private.practicum_shared_posts)<>3 or (select count(*) from private.bridge_shared_attachment_history)<>1 then raise exception 'original rows lost';end if;
end $$;

-- Reopening a reviewed work preserves prior outcome in the scoped audit history.
alter table public.people add column status text default 'in_progress';
alter table private.practicum_members add column cohort_id uuid;
create table public.cohorts(id uuid primary key,institution_id text,start_date date,end_date date);
create table private.practicum_work(id uuid primary key,person_id uuid,practice_date date,status text,submitted_version int,revision int,updated_at timestamptz);
create table private.practicum_reviews(work_id uuid,version int,reviewer_id uuid,outcome text,feedback text,reviewed_at timestamptz,primary key(work_id,version));
create table private.practicum_days(cohort_id uuid,practice_date date,due_at timestamptz,cancelled boolean default false,primary key(cohort_id,practice_date));
create table private.practicum_diary_deadlines(cohort_id uuid,delay_days int,cutoff time);
create table private.practicum_attendance(cohort_id uuid,practice_date date);
create table private.practicum_attendance_corrections(cohort_id uuid,practice_date date);
create function private.practicum_reviewer(p uuid) returns boolean language sql stable as $$select auth.uid()='00000000-0000-0000-0000-000000000001' and p='00000000-0000-0000-0000-000000000002'$$;
insert into public.cohorts values('00000000-0000-0000-0000-000000000020','a','2027-01-01','2027-01-31');
insert into private.practicum_work values('00000000-0000-0000-0000-000000000021','00000000-0000-0000-0000-000000000002',null,'reviewed',1,2,now());
insert into private.practicum_reviews values('00000000-0000-0000-0000-000000000021',1,'00000000-0000-0000-0000-000000000001','reviewed','prior feedback','2027-01-01 00:00:00+00');
insert into private.practicum_days values('00000000-0000-0000-0000-000000000020','2027-01-02',now(),false),('00000000-0000-0000-0000-000000000020','2027-01-03',now(),false);
insert into private.practicum_attendance values('00000000-0000-0000-0000-000000000020','2027-01-02');
\ir eorapshow_bridge_review_correction.sql
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ begin
 begin perform public.bridge_review_reopen('00000000-0000-0000-0000-000000000021',1,'2027-01-01 00:00:00+00','fixture');raise exception 'trainee reopened';exception when insufficient_privilege then null;end;
 begin perform public.bridge_review_history('00000000-0000-0000-0000-000000000021');raise exception 'trainee read history';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 perform public.bridge_review_reopen('00000000-0000-0000-0000-000000000021',1,'2027-01-01 00:00:00+00','fixture');
 if public.bridge_review_history('00000000-0000-0000-0000-000000000021')->0->'previous_review'->>'feedback'<>'prior feedback' then raise exception 'prior review lost';end if;
 begin perform private.practicum_set_days('00000000-0000-0000-0000-000000000020',array['2027-01-02'::date],null,true);raise exception 'attendance day cancelled';exception when raise_exception then if sqlerrm='attendance day cancelled' then raise;end if;end;
 perform private.practicum_set_days('00000000-0000-0000-0000-000000000020',array['2027-01-03'::date],null,true);
 perform private.practicum_set_days('00000000-0000-0000-0000-000000000020',array['2027-01-03'::date],null,false);
end $$;
reset role;
do $$ begin
 if (select status from private.practicum_work where id='00000000-0000-0000-0000-000000000021')<>'submitted' or (select submitted_version from private.practicum_work where id='00000000-0000-0000-0000-000000000021')<>1 or (select count(*) from private.bridge_review_reopen_history)<>1 then raise exception 'review reopen preservation failure'; end if;
 if exists(select 1 from private.practicum_days where cancelled) then raise exception 'cancelled date not restored';end if;
end $$;

-- Add Hancom attachment support without changing the existing audience/access rules.
\ir eorapshow_bridge_hangul_attachments.sql
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
do $$ declare hwp uuid; hwpx uuid; g uuid; file jsonb; hwpdata text:=encode(decode('d0cf11e0a1b11ae1','hex'),'base64'); zipdata text:=encode(decode('504b0304','hex')||convert_to('application/hwp+zip','UTF8'),'base64');begin
 hwp:=public.practicum_shared_save('a',null,'resource','한글','',true,'자료.HWP','application/x-hwp',hwpdata,null);
 hwpx:=public.practicum_shared_save('a',null,'resource','한글 XML','',true,'자료.hwpx','application/hwp+zip',zipdata,null);
 begin perform public.practicum_shared_save('a',null,'resource','invalid','',true,'fake.hwp','application/x-hwp','VGVzdA==',null);raise exception 'bad HWP signature accepted';exception when raise_exception then if sqlerrm='bad HWP signature accepted' then raise;end if;end;
 begin perform public.practicum_shared_save('a',null,'resource','invalid','',true,'fake.hwpx','application/hwp+zip',encode(decode('504b0304','hex'),'base64'),null);raise exception 'bad HWPX signature accepted';exception when raise_exception then if sqlerrm='bad HWPX signature accepted' then raise;end if;end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
 file:=public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000002',hwp);
 if file->>'data'<>hwpdata or file->>'type'<>'application/x-hwp' then raise exception 'HWP bytes changed';end if;
 file:=public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000002',hwpx);
 if file->>'data'<>zipdata then raise exception 'HWPX bytes changed';end if;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 begin perform public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000003',hwp);raise exception 'cross institution HWP access';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
 g:=public.practicum_shared_save('all',null,'notice','전체 한글','',true,'공통.hwpx','application/hwp+zip',zipdata,null);
 perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000003',false);
 if public.practicum_shared_file(null,'00000000-0000-0000-0000-000000000003',g)->>'type'<>'application/hwp+zip' then raise exception 'global HWPX not readable';end if;
end $$;
reset role;
