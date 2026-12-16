\set ON_ERROR_STOP on
do $$ begin if current_database()<>'bridge_archive_fixture' then raise exception 'Disposable fixture only'; end if; end $$;
create role anon nologin;
create role authenticated nologin;
create schema private;
grant usage on schema private to authenticated;
create table public.cohorts(id uuid primary key,institution_id text);
create table public.people(id uuid primary key,cohort_id uuid,institution_id text,role text,status text,name text,updated_at timestamptz);
create table private.practicum_members(person_id uuid,cohort_id uuid);
create table private.practicum_work(id uuid,person_id uuid,practice_date date,assignment_id uuid,status text,submitted_version integer,draft jsonb);
create table private.practicum_versions(work_id uuid,version integer,body jsonb,submitted_at timestamptz,attachment_key text);
create table private.practicum_reviews(work_id uuid,version integer,feedback text,outcome text,reviewed_at timestamptz);
create table private.practicum_attendance(person_id uuid,cohort_id uuid,practice_date date,checked_in timestamptz,checked_out timestamptz,corrected_in time,corrected_out time);
create function private.practicum_manager(org text) returns boolean language sql stable as $$ select coalesce(current_setting('fixture.org',true)=org,false) $$;
create function private.practicum_context(uuid) returns table(title text,fields jsonb) language sql stable as $$ select 'Synthetic diary','[{"key":"text","label":"Content"}]'::jsonb $$;
insert into public.cohorts values ('00000000-0000-0000-0000-000000000010','A'),('00000000-0000-0000-0000-000000000020','B');
insert into public.people values
 ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','A','trainee','withdrawn','Archived',now()),
 ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000010','A','trainee','planned','Active',now()),
 ('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000020','B','trainee','withdrawn','Other',now());
insert into private.practicum_members values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010');
insert into private.practicum_work values ('00000000-0000-0000-0000-000000000101','00000000-0000-0000-0000-000000000001','2026-01-01',null,'changes',2,'{"text":"PRIVATE_DRAFT"}');
insert into private.practicum_versions values
 ('00000000-0000-0000-0000-000000000101',1,'{"text":"OLD_VERSION"}',now(),null),
 ('00000000-0000-0000-0000-000000000101',2,'{"text":"FINAL_VERSION"}',now(),'PRIVATE_STORAGE_KEY');
insert into private.practicum_reviews values ('00000000-0000-0000-0000-000000000101',2,'Synthetic feedback','changes',now());
insert into private.practicum_attendance values ('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000010','2026-01-01',now(),now(),null,null);
\ir ../backend/eorapshow_practicum_archive_readonly.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_archive_list(uuid)','EXECUTE') or has_function_privilege('anon','public.practicum_archive_records(uuid,uuid)','EXECUTE') then raise exception 'Anonymous exposure'; end if;
end $$;
set role authenticated;
select set_config('fixture.org','A',false);
do $$
declare rows jsonb; detail jsonb; denied boolean:=false;
begin
 rows:=public.practicum_archive_list('00000000-0000-0000-0000-000000000010');
 if jsonb_array_length(rows)<>1 or rows->0->>'name'<>'Archived' then raise exception 'Incorrect archive list'; end if;
 detail:=public.practicum_archive_records('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000001');
 if jsonb_array_length(detail->'documents')<>1 or detail->'documents'->0->'body'->>'text'<>'FINAL_VERSION' or jsonb_array_length(detail->'attendance')<>1 then raise exception 'Incorrect submitted detail'; end if;
 if detail::text ~ 'PRIVATE_DRAFT|OLD_VERSION|PRIVATE_STORAGE_KEY' then raise exception 'Private data leaked'; end if;
 begin perform public.practicum_archive_records('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000002'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Active record exposed'; end if;
 denied:=false;
 begin perform public.practicum_archive_list('00000000-0000-0000-0000-000000000020'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Cross institution list exposed'; end if;
 denied:=false;
 begin perform public.practicum_archive_records('00000000-0000-0000-0000-000000000010','00000000-0000-0000-0000-000000000003'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Cross institution detail exposed'; end if;
 perform set_config('fixture.org','none',false);
 denied:=false;
 begin perform public.practicum_archive_list('00000000-0000-0000-0000-000000000010'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Non-manager exposed'; end if;
end $$;
reset role;
