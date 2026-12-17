\set ON_ERROR_STOP on
begin;
do $$ begin
 if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create schema private;
create schema auth;
create table auth.users(id uuid primary key,email text,created_at timestamptz default now(),email_confirmed_at timestamptz);
create table public.institutions(id text primary key,is_active boolean);
create table public.staff_profiles(user_id uuid primary key,email text,institution_id text,role text,status text,created_at timestamptz default now());
create table public.audit_logs(actor_user_id uuid,action text,entity_type text,entity_id text,institution_id text);
insert into public.institutions values('sosa',true),('other',true);
insert into auth.users(id,email,email_confirmed_at) values
 ('00000000-0000-0000-0000-000000000001','manager@bwyf.or.kr',now()),
 ('00000000-0000-0000-0000-000000000002','new@bwyf.or.kr',null),
 ('00000000-0000-0000-0000-000000000003','other@bwyf.or.kr',now()),
 ('00000000-0000-0000-0000-000000000004','instructor@bwyf.or.kr',now()),
 ('00000000-0000-0000-0000-000000000005','unassigned@bwyf.or.kr',null);
insert into public.staff_profiles(user_id,email,institution_id,role,status) values
 ('00000000-0000-0000-0000-000000000001','manager@bwyf.or.kr','sosa','institution_admin','active'),
 ('00000000-0000-0000-0000-000000000002','new@bwyf.or.kr',null,'viewer','pending'),
 ('00000000-0000-0000-0000-000000000003','other@bwyf.or.kr','other','viewer','pending'),
 ('00000000-0000-0000-0000-000000000004','instructor@bwyf.or.kr','sosa','instructor','active'),
 ('00000000-0000-0000-0000-000000000005','unassigned@bwyf.or.kr',null,'viewer','pending');
\ir eorapshow_practicum_institution_staff_invite.sql
do $$ begin
 if has_function_privilege('anon','public.practicum_bind_institution_staff_invite(uuid,uuid,text)','execute')
 or has_function_privilege('authenticated','public.practicum_bind_institution_staff_invite(uuid,uuid,text)','execute')
 or has_function_privilege('authenticated','private.practicum_bind_institution_staff_invite(uuid,uuid,text)','execute')
 or not has_function_privilege('service_role','public.practicum_bind_institution_staff_invite(uuid,uuid,text)','execute')
 then raise exception 'invitation binding grants incorrect'; end if;
end $$;
set local role service_role;
select public.practicum_bind_institution_staff_invite('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','new@bwyf.or.kr');
do $$ begin
 begin
  perform public.practicum_bind_institution_staff_invite('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000003','other@bwyf.or.kr');
  raise exception 'cross-institution existing account changed';
 exception when insufficient_privilege then null; end;
 begin
  perform public.practicum_bind_institution_staff_invite('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000005','unassigned@bwyf.or.kr');
  raise exception 'instructor could bind staff';
 exception when insufficient_privilege then null; end;
 begin
  perform public.practicum_bind_institution_staff_invite('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000005','wrong@bwyf.or.kr');
  raise exception 'wrong email could bind staff';
 exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
 if not exists(select 1 from public.staff_profiles where user_id='00000000-0000-0000-0000-000000000002' and institution_id='sosa' and role='instructor' and status='pending')
 or not exists(select 1 from public.staff_profiles where user_id='00000000-0000-0000-0000-000000000003' and institution_id='other' and role='viewer' and status='pending')
 or not exists(select 1 from public.staff_profiles where user_id='00000000-0000-0000-0000-000000000005' and institution_id is null and role='viewer' and status='pending')
 or (select count(*) from public.audit_logs)<>1
 then raise exception 'staff binding or audit mutation unexpected'; end if;
end $$;
rollback;
