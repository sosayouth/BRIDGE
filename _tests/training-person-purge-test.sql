\set ON_ERROR_STOP on
-- Reuse only the disposable fixture; never run against production.
\ir training-cleanup-preview-test.sql
alter table private.practicum_work add column status text not null default 'draft', add column submitted_version integer not null default 0, add column attachment_key text;
create table auth.sessions(id uuid primary key,user_id uuid,aal text,not_after timestamptz);
create table auth.users(id uuid primary key,email text);
insert into auth.users values ('00000000-0000-0000-0000-000000000020','bwyf11@training.eorapshow.invalid');
create function auth.jwt() returns jsonb language sql stable as $$select coalesce(nullif(current_setting('fixture.jwt',true),''),'{}')::jsonb$$;
create table private.fixture_audit(action text,entity text,entity_id text,institution text);
create function private.practicum_log(text,text,text,text) returns void language sql as $$insert into private.fixture_audit values($1,$2,$3,$4)$$;
insert into auth.sessions values ('00000000-0000-0000-0000-000000000040','00000000-0000-0000-0000-000000000001','aal2',now()+interval '1 hour');
\ir ../backend/eorapshow_training_person_purge.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_training_person_purge(uuid,jsonb,text)','EXECUTE') then raise exception 'Anonymous purge allowed'; end if;
 if has_table_privilege('authenticated','private.practicum_training_auth_cleanup','SELECT') or has_table_privilege('authenticated','private.practicum_training_auth_cleanup','INSERT') then raise exception 'Cleanup handoff exposed'; end if;
end $$;
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
select set_config('fixture.jwt','{"aal":"aal1","session_id":"00000000-0000-0000-0000-000000000040"}',false);
do $$
declare id uuid:='0900b817-f316-487d-aec0-f2503c70eac3'; preview jsonb; denied boolean:=false;
begin
 preview:=public.practicum_training_cleanup_preview(id);
 begin perform public.practicum_training_person_purge(id,preview,'삭제 bwyf11'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'AAL1 purge allowed'; end if;
 perform set_config('fixture.jwt','{"aal":"aal2","session_id":"00000000-0000-0000-0000-000000000099"}',false);
 denied:=false;
 begin perform public.practicum_training_person_purge(id,preview,'삭제 bwyf11'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Missing live session allowed'; end if;
 perform set_config('fixture.jwt','{"aal":"aal2","session_id":"00000000-0000-0000-0000-000000000040"}',false);
 denied:=false;
 begin perform public.practicum_training_person_purge(id,preview,'삭제 bwyf11'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Active or shared account allowed'; end if;
end $$;
reset role;
-- Remove only synthetic fixture submission and file, detach mock shared membership, and revoke target.
delete from private.practicum_versions;
delete from storage.objects;
update private.practicum_members set user_id=null where person_id='00000000-0000-0000-0000-000000000010';
update private.practicum_members set revoked_at=now() where person_id='0900b817-f316-487d-aec0-f2503c70eac3';
set role authenticated;
do $$
declare id uuid:='0900b817-f316-487d-aec0-f2503c70eac3'; preview jsonb; result jsonb; denied boolean;
begin
 preview:=public.practicum_training_cleanup_preview(id);
 denied:=false;
 begin perform public.practicum_training_person_purge(id,preview||'{"documents":99}'::jsonb,'삭제 bwyf11'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Stale impact accepted'; end if;
 denied:=false;
 begin perform public.practicum_training_person_purge(id,preview,'삭제 bwyf44'); exception when sqlstate 'PT422' then denied:=true; end;
 if not denied then raise exception 'Wrong confirmation accepted'; end if;
 result:=public.practicum_training_person_purge(id,preview,'삭제 bwyf11');
 if result->>'removed'<>'true' or (result->>'documents_removed')::int<>1 or result->>'auth_user_removed'<>'false' or result->>'cohort_preserved'<>'true' then raise exception 'Unexpected result'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from public.people)<>2 or (select count(*) from private.practicum_members)<>2 or (select count(*) from private.practicum_work)<>0 or (select count(*) from public.cohorts)<>1 or (select count(*) from auth.sessions)<>1 or (select count(*) from private.fixture_audit)<>1 or (select count(*) from auth.users)<>1 or (select count(*) from private.practicum_training_auth_cleanup where auth_user_id='00000000-0000-0000-0000-000000000020' and login_email='bwyf11@training.eorapshow.invalid')<>1 then raise exception 'Purge affected unexpected records'; end if;
 raise notice 'PASS: AAL2, live session, stale preview and confirmation guards; only target draft and membership removed; cohort retained';
end $$;
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
do $$
declare rows jsonb; denied boolean:=false;
begin
 rows:=public.practicum_training_auth_cleanup_status();
 if jsonb_array_length(rows)<>1 or rows->0->>'login_id'<>'bwyf11' or rows->0->>'status'<>'pending' or rows->0 ? 'auth_user_id' then raise exception 'Incorrect reconciliation status'; end if;
 perform set_config('fixture.uid','00000000-0000-0000-0000-000000000002',false);
 begin perform public.practicum_training_auth_cleanup_status(); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Non-admin reconciliation exposed'; end if;
end $$;
reset role;
update auth.users set email='changed@example.invalid' where id='00000000-0000-0000-0000-000000000020';
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 if public.practicum_training_auth_cleanup_status()->0->>'status'<>'check' then raise exception 'Changed Auth identity not detected'; end if;
end $$;
reset role;
delete from auth.users where id='00000000-0000-0000-0000-000000000020';
set role authenticated;
do $$ begin
 if public.practicum_training_auth_cleanup_status()->0->>'status'<>'auth_absent' then raise exception 'Absent Auth identity not detected'; end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.practicum_training_auth_cleanup_status()','EXECUTE') then raise exception 'Anonymous reconciliation allowed'; end if;
 raise notice 'PASS: reconciliation distinguishes pending, identity mismatch and absent Auth without exposing identifiers';
end $$;
