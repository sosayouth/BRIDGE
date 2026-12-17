\set ON_ERROR_STOP on
create schema private;
create schema auth;
create schema storage;
grant usage on schema private,auth to authenticated;
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create table private.fixture_people(id uuid primary key, owner_id uuid, completed boolean);
create table private.practicum_work(id uuid primary key,person_id uuid,assignment_id uuid,practice_date date,status text,revision int,submitted_version int,draft jsonb,attachment_key text,attachment_name text,updated_at timestamptz default now());
create table private.practicum_versions(work_id uuid,version int,body jsonb,attachment_key text,attachment_name text,submitted_at timestamptz default now(),due_at timestamptz,primary key(work_id,version));
create table private.practicum_reviews(work_id uuid,version int,feedback text,outcome text,reviewed_at timestamptz default now(),primary key(work_id,version));
create table storage.objects(bucket_id text,name text);
create function private.practicum_owner(p_person uuid,p_edit boolean) returns boolean language sql stable security definer set search_path='' as $$select exists(select 1 from private.fixture_people where id=p_person and owner_id=auth.uid() and (not p_edit or not completed))$$;
create function private.practicum_reviewer(p_person uuid) returns boolean language sql stable security definer set search_path='' as $$select auth.uid()='00000000-0000-0000-0000-000000000004'::uuid$$;
create function private.practicum_diary_minutes(jsonb) returns integer language sql immutable as $$select 480$$;
create function private.practicum_file_path(p_person uuid,p_work uuid,p_name text) returns boolean language sql immutable as $$select p_name like p_person::text||'/'||p_work::text||'/%'$$;
create function private.practicum_log(text,text,text,text) returns void language sql as $$select null::void$$;
create function private.practicum_context(p_work uuid) returns table(person_id uuid,day date,title text,fields jsonb,due_at timestamptz,institution_id text) language sql stable as $$select w.person_id,w.practice_date,'fixture','[{"key":"body","required":true}]'::jsonb,now()+interval '1 day','a' from private.practicum_work w where id=p_work$$;
insert into private.fixture_people values('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',false),('00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000005',true);
insert into private.practicum_work(id,person_id,assignment_id,practice_date,status,revision,submitted_version,draft) values
('00000000-0000-0000-0000-000000000011','00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000099',null,'reviewed',2,1,'{"body":"first"}'),
('00000000-0000-0000-0000-000000000012','00000000-0000-0000-0000-000000000001',null,current_date-1,'submitted',1,1,'{"body":"diary"}'),
('00000000-0000-0000-0000-000000000013','00000000-0000-0000-0000-000000000003',null,current_date-1,'reviewed',2,1,'{"body":"final"}');
insert into private.practicum_versions(work_id,version,body,due_at) select id,1,draft,now() from private.practicum_work;
insert into private.practicum_reviews(work_id,version,feedback,outcome) values('00000000-0000-0000-0000-000000000011',1,'prior','reviewed');
insert into storage.objects values('practicum-submissions','00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000011/new.pdf');
\ir eorapshow_bridge_trainee_resubmission.sql
revoke all on function private.practicum_save(uuid,integer,jsonb,text,text,boolean),private.practicum_item(uuid),private.practicum_storage_access(text,text) from public,anon;
grant execute on function private.practicum_save(uuid,integer,jsonb,text,text,boolean),private.practicum_item(uuid),private.practicum_storage_access(text,text) to authenticated;
set role authenticated;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
do $$ declare w uuid:='00000000-0000-0000-0000-000000000011'; d uuid:='00000000-0000-0000-0000-000000000012'; r jsonb; f text:='00000000-0000-0000-0000-000000000001/00000000-0000-0000-0000-000000000011/new.pdf';begin
 r:=private.practicum_item(w);
 if not (r->>'can_revise')::boolean or (r->>'can_write')::boolean then raise exception 'reviewed read mode failed';end if;
 if not private.practicum_storage_access(f,'upload') then raise exception 'revised PDF upload blocked';end if;
 r:=private.practicum_save(w,2,'{"body":"corrected"}',f,'new.pdf',false);
 if r->>'status'<>'reviewed' or (r->>'version')::int<>1 then raise exception 'draft changed approval';end if;
 r:=private.practicum_item(w);
 if r->'versions'->0->'body'->>'body'<>'first' or r->'versions'->0->>'feedback'<>'prior' then raise exception 'original changed';end if;
 r:=private.practicum_save(w,3,'{"body":"corrected"}',f,'new.pdf',true);
 if r->>'status'<>'submitted' or (r->>'version')::int<>2 then raise exception 'resubmit failed';end if;
 r:=private.practicum_item(w);
 if jsonb_array_length(r->'versions')<>2 or r->'versions'->1->>'feedback'<>'prior' then raise exception 'review history lost';end if;
 begin perform private.practicum_save(w,3,'{"body":"stale"}',null,null,true);raise exception 'stale write accepted';exception when serialization_failure then null;end;
 r:=private.practicum_save(d,1,'{"body":"diary revised"}',null,null,true);
 if (r->>'version')::int<>2 then raise exception 'diary revision failed';end if;
 begin perform private.practicum_save('00000000-0000-0000-0000-000000000013',2,'{"body":"other"}',null,null,true);raise exception 'foreign write accepted';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000005',false);
do $$ begin
 if (private.practicum_item('00000000-0000-0000-0000-000000000013')->>'can_revise')::boolean then raise exception 'completed editable';end if;
 begin perform private.practicum_save('00000000-0000-0000-0000-000000000013',2,'{"body":"other"}',null,null,true);raise exception 'completed writable';exception when insufficient_privilege then null;end;
end $$;
select set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000004',false);
do $$ begin
 if (private.practicum_item('00000000-0000-0000-0000-000000000011')->>'can_revise')::boolean then raise exception 'reviewer can revise';end if;
end $$;
reset role;
