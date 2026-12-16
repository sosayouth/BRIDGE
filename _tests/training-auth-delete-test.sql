\set ON_ERROR_STOP on
\ir training-person-purge-test.sql
-- The prior fixture has removed only its mock Auth identity and retained the queue.
alter table private.practicum_members add column reviewer_id uuid;
alter table private.practicum_reviews add column reviewer_id uuid;
alter table storage.objects add column owner uuid, add column owner_id text;
create table public.fixture_external_reference(id uuid primary key,owner_id uuid references auth.users(id) on delete cascade);
insert into auth.users values ('00000000-0000-0000-0000-000000000020','bwyf11@training.eorapshow.invalid');
\ir ../backend/eorapshow_training_auth_delete_authorize.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_training_auth_delete_authorize(text,text)','EXECUTE') then raise exception 'Anonymous authorize'; end if;
end $$;
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
select set_config('fixture.jwt','{"aal":"aal2","session_id":"00000000-0000-0000-0000-000000000040"}',false);
do $$
declare denied boolean:=false;
begin
 begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Duplicate email membership accepted'; end if;
end $$;
reset role;
update private.practicum_members set email='mock-other@example.invalid' where person_id='00000000-0000-0000-0000-000000000011';
insert into public.fixture_external_reference values ('00000000-0000-0000-0000-000000000050','00000000-0000-0000-0000-000000000020');
set role authenticated;
do $$
declare denied boolean:=false;
begin
 begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Other application reference accepted'; end if;
end $$;
reset role;
delete from public.fixture_external_reference;
insert into storage.objects(bucket_id,name,owner_id) values ('another-service','mock-file','00000000-0000-0000-0000-000000000020');
set role authenticated;
do $$
declare denied boolean:=false;
begin
 begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Other application storage accepted'; end if;
end $$;
reset role;
delete from storage.objects;
set role authenticated;
do $$
declare denied boolean; d jsonb;
begin
 perform set_config('fixture.jwt','{"aal":"aal1","session_id":"00000000-0000-0000-0000-000000000040"}',false);
 denied:=false; begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'AAL1 accepted'; end if;
 perform set_config('fixture.jwt','{"aal":"aal2","session_id":"00000000-0000-0000-0000-000000000099"}',false);
 denied:=false; begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Invalid session accepted'; end if;
 perform set_config('fixture.jwt','{"aal":"aal2","session_id":"00000000-0000-0000-0000-000000000040"}',false);
 denied:=false; begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf44'); exception when sqlstate 'PT422' then denied:=true; end;
 if not denied then raise exception 'Incorrect confirmation accepted'; end if;
 denied:=false; begin perform public.practicum_training_auth_delete_authorize('bwyf22','인증 삭제 bwyf22'); exception when sqlstate 'PT409' then denied:=true; end;
 if not denied then raise exception 'Unqueued target accepted'; end if;
 d:=public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11');
 if d->>'status'<>'authorized' or d->>'auth_user_id'<>'00000000-0000-0000-0000-000000000020' or d->>'email'<>'bwyf11@training.eorapshow.invalid' then raise exception 'Wrong permit %',d; end if;
 perform set_config('fixture.uid','00000000-0000-0000-0000-000000000002',false);
 denied:=false; begin perform public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11'); exception when insufficient_privilege then denied:=true; end;
 if not denied then raise exception 'Non-superadmin accepted'; end if;
end $$;
reset role;
do $$ begin
 if (select count(*) from auth.users)<>1 or (select count(*) from public.people)<>2 or (select count(*) from private.practicum_training_auth_cleanup)<>1 then raise exception 'Authorization mutated target or unrelated records'; end if;
end $$;
delete from auth.users where id='00000000-0000-0000-0000-000000000020';
set role authenticated;
select set_config('fixture.uid','00000000-0000-0000-0000-000000000001',false);
do $$ begin
 if public.practicum_training_auth_delete_authorize('bwyf11','인증 삭제 bwyf11')->>'status'<>'auth_absent' then raise exception 'Absent identity not detected'; end if;
end $$;
reset role;
