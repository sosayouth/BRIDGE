\set ON_ERROR_STOP on
do $$ begin if current_database()<>'bridge_training_fixture' then raise exception 'Disposable fixture only'; end if; end $$;
create role anon nologin;
create role authenticated nologin;
create schema private;
create schema auth;
create schema storage;
grant usage on schema private to authenticated;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('fixture.uid',true),'')::uuid $$;
create table public.staff_profiles(user_id uuid,role text,status text);
create table public.cohorts(id uuid,institution_id text);
create table public.people(id uuid,cohort_id uuid,institution_id text,role text,name text);
create table private.practicum_members(person_id uuid,cohort_id uuid,email text,user_id uuid,revoked_at timestamptz);
create table private.practicum_work(id uuid,person_id uuid);
create table private.practicum_versions(work_id uuid);
create table private.practicum_reviews(work_id uuid);
create table private.practicum_assignments(person_id uuid);
create table private.practicum_attendance(person_id uuid);
create table private.practicum_attendance_corrections(person_id uuid);
create table storage.objects(bucket_id text,name text);
insert into public.staff_profiles values
 ('00000000-0000-0000-0000-000000000001','super_admin','active'),
 ('00000000-0000-0000-0000-000000000002','institution_admin','active'),
 ('00000000-0000-0000-0000-000000000003','super_admin','inactive');
insert into public.cohorts values ('f00a01f5-2706-4523-a5bf-78662b317bc2','fixture');
insert into public.people values
 ('0900b817-f316-487d-aec0-f2503c70eac3','f00a01f5-2706-4523-a5bf-78662b317bc2','fixture','trainee','점검용 실습생 (bwyf11)'),
 ('00000000-0000-0000-0000-000000000010','f00a01f5-2706-4523-a5bf-78662b317bc2','fixture','trainee','Synthetic ordinary'),
 ('00000000-0000-0000-0000-000000000011','f00a01f5-2706-4523-a5bf-78662b317bc2','fixture','trainee','점검용 실습생 (bwyf11)');
insert into private.practicum_members values
 ('0900b817-f316-487d-aec0-f2503c70eac3','f00a01f5-2706-4523-a5bf-78662b317bc2','bwyf11@training.eorapshow.invalid','00000000-0000-0000-0000-000000000020',null),
 ('00000000-0000-0000-0000-000000000010','f00a01f5-2706-4523-a5bf-78662b317bc2','ordinary@example.invalid','00000000-0000-0000-0000-000000000020',null),
 ('00000000-0000-0000-0000-000000000011','f00a01f5-2706-4523-a5bf-78662b317bc2','bwyf11@training.eorapshow.invalid',null,null);
insert into private.practicum_work values ('00000000-0000-0000-0000-000000000030','0900b817-f316-487d-aec0-f2503c70eac3');
insert into private.practicum_versions values ('00000000-0000-0000-0000-000000000030');
insert into storage.objects values ('practicum-submissions','0900b817-f316-487d-aec0-f2503c70eac3/synthetic.pdf');
\ir ../backend/eorapshow_training_cleanup_preview.sql
do $$ begin if has_function_privilege('anon','public.practicum_training_cleanup_preview(uuid)','EXECUTE') then raise exception 'Anonymous preview allowed'; end if; end $$;
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
do $$
declare d jsonb; denied boolean; target uuid; actor uuid;
begin
 d:=public.practicum_training_cleanup_preview('0900b817-f316-487d-aec0-f2503c70eac3');
 if d->>'preview_only'<>'true' or d->>'login_id'<>'bwyf11' or (d->>'documents')::int<>1 or (d->>'submissions')::int<>1 or (d->>'files')::int<>1 or (d->>'auth_memberships')::int<>2 then raise exception 'Unexpected cleanup preview counts'; end if;
 foreach target in array array['00000000-0000-0000-0000-000000000010'::uuid,'00000000-0000-0000-0000-000000000011'::uuid] loop
  denied:=false;
  begin perform public.practicum_training_cleanup_preview(target); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-target preview allowed'; end if;
 end loop;
 foreach actor in array array['00000000-0000-0000-0000-000000000002'::uuid,'00000000-0000-0000-0000-000000000003'::uuid,'00000000-0000-0000-0000-000000000020'::uuid] loop
  perform set_config('fixture.uid',actor::text,false); denied:=false;
  begin perform public.practicum_training_cleanup_preview('0900b817-f316-487d-aec0-f2503c70eac3'); exception when insufficient_privilege then denied:=true; end;
  if not denied then raise exception 'Non-superadmin preview allowed'; end if;
 end loop;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.people)<>3 or (select count(*) from private.practicum_members)<>3 or (select count(*) from private.practicum_work)<>1 or (select count(*) from storage.objects)<>1 then raise exception 'Preview modified records'; end if;
 raise notice 'PASS: preview limited to exact synthetic target and active superadmin, shared auth counted, records preserved';
end $$;
