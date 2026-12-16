\set ON_ERROR_STOP on
do $$ begin if current_database()<>'bridge_reviewer_fixture' then raise exception 'Disposable fixture only'; end if; end $$;
create role anon nologin;
create role authenticated nologin;
create schema private;
grant usage on schema private to authenticated;
create table public.cohorts(id uuid primary key,institution_id text);
create table public.people(id uuid primary key,cohort_id uuid,institution_id text,role text,status text);
create table public.staff_profiles(user_id uuid primary key,role text,status text,institution_id text);
create table private.practicum_members(person_id uuid primary key,cohort_id uuid,reviewer_id uuid,email text);
create table private.practicum_work(id uuid,person_id uuid,submitted_version integer);
create table private.practicum_versions(work_id uuid,version integer);
create function private.practicum_manager(org text) returns boolean language sql stable as $$ select coalesce(current_setting('fixture.org',true)=org,false) $$;
create function private.practicum_assign_reviewer(c uuid,p uuid,r uuid) returns void language plpgsql as $$ begin
 if r is not null and not exists(select 1 from public.staff_profiles s join public.cohorts x on x.id=c where s.user_id=r and s.status='active' and s.institution_id=x.institution_id) then raise exception 'Invalid reviewer' using errcode='42501'; end if;
 update private.practicum_members set reviewer_id=r where person_id=p and cohort_id=c;
end $$;
insert into public.cohorts values ('00000000-0000-0000-0000-000000000010','A'),('00000000-0000-0000-0000-000000000020','B');
insert into public.people values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','A','trainee','planned'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','A','trainee','planned'),
 ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000010','A','trainee','withdrawn');
insert into public.staff_profiles values
 ('00000000-0000-0000-0000-000000000031','instructor','active','A'),
 ('00000000-0000-0000-0000-000000000032','instructor','active','B');
insert into private.practicum_members values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010',null,'bwyf11@training.eorapshow.invalid'),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000032','ordinary@example.invalid');
insert into private.practicum_work values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000001',1);
\ir ../backend/eorapshow_practicum_reviewer_integrity.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_integrity_summary(uuid)','EXECUTE') or has_function_privilege('anon','public.practicum_assign_reviewer_checked(uuid,uuid,uuid,uuid)','EXECUTE') then raise exception 'Anonymous access'; end if;
end $$;
set role authenticated;
select set_config('fixture.org','A',false);
do $$
declare c uuid:='00000000-0000-0000-0000-000000000010'; p uuid:='00000000-0000-0000-0000-000000000001'; r uuid:='00000000-0000-0000-0000-000000000031'; d jsonb; denied boolean:=false;
begin
 d:=public.practicum_integrity_summary(c);
 if (d->>'active_people')::int<>2 or (d->>'archived_people')::int<>1 or (d->>'training_people')::int<>1 or (d->>'reviewer_missing')::int<>1 or (d->>'reviewer_invalid')::int<>1 or (d->>'version_errors')::int<>1 or (d->>'link_errors')::int<>0 then raise exception 'Unexpected summary %',d; end if;
 perform public.practicum_assign_reviewer_checked(c,p,r,null);
 begin perform public.practicum_assign_reviewer_checked(c,p,null,null); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Stale assignment accepted'; end if;
 denied:=false;
 begin perform public.practicum_assign_reviewer_checked(c,p,'00000000-0000-0000-0000-000000000032',r); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Invalid reviewer accepted'; end if;
 d:=public.practicum_integrity_summary(c);
 if (d->>'reviewer_missing')::int<>0 then raise exception 'Assignment not reflected'; end if;
 perform public.practicum_assign_reviewer_checked(c,p,null,r);
 perform set_config('fixture.org','B',false);
 denied:=false;
 begin perform public.practicum_integrity_summary(c); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Cross-institution summary exposed'; end if;
 denied:=false;
 begin perform public.practicum_assign_reviewer_checked(c,p,r,null); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Cross-institution assignment allowed'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.people)<>3 or (select count(*) from private.practicum_work)<>1 then raise exception 'Record loss'; end if;
 raise notice 'PASS: checked reviewer transitions, stale assignment denial, scoped statistics and preserved records';
end $$;
