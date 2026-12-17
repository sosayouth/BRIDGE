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
