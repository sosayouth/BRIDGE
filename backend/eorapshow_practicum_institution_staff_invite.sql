-- Only the authenticated server-side invitation handler (service_role) may
-- bind a newly invited, pending, otherwise unassigned account to an institution.
-- No assignment or activation can be requested directly by a browser.
create or replace function private.practicum_bind_institution_staff_invite(
  p_actor uuid, p_target uuid, p_email text
) returns void language plpgsql security definer set search_path='' as $$
declare
  a public.staff_profiles%rowtype;
  t public.staff_profiles%rowtype;
begin
  if p_actor is null or p_target is null or p_actor=p_target or p_email is null
    then raise exception '직원 초대 범위를 확인하세요.' using errcode='42501'; end if;
  select * into a from public.staff_profiles where user_id=p_actor for update;
  if not found or a.status<>'active' or a.role<>'institution_admin'
    or a.institution_id is null or a.institution_id='foundation'
    or not exists(select 1 from public.institutions where id=a.institution_id and is_active)
    or not exists(select 1 from auth.users where id=p_actor and email_confirmed_at is not null)
  then raise exception '활성 기관관리자 권한을 확인하세요.' using errcode='42501'; end if;
  select * into t from public.staff_profiles where user_id=p_target for update;
  if not found or t.role<>'viewer' or t.status<>'pending' or t.institution_id is not null
    or t.email<>lower(trim(p_email)) or t.email !~ '^[a-z0-9][a-z0-9._+%-]{0,63}@bwyf[.]or[.]kr$'
    or t.created_at < now()-interval '10 minutes'
    or not exists(select 1 from auth.users where id=p_target and lower(email)=t.email
      and created_at >= now()-interval '10 minutes')
  then raise exception '신규 승인대기 직원 계정을 확인하세요.' using errcode='42501'; end if;
  update public.staff_profiles set institution_id=a.institution_id, role='instructor'
    where user_id=p_target;
  insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,institution_id)
    values(p_actor,'manage','staff_profile',p_target::text,a.institution_id);
end $$;
revoke execute on function private.practicum_bind_institution_staff_invite(uuid,uuid,text) from public,anon,authenticated;
revoke execute on function private.practicum_bind_institution_staff_invite(uuid,uuid,text) from service_role;

create or replace function public.practicum_bind_institution_staff_invite(
  p_actor uuid, p_target uuid, p_email text
) returns void language sql security definer set search_path='' as $$
  select private.practicum_bind_institution_staff_invite(p_actor,p_target,p_email)
$$;
revoke execute on function public.practicum_bind_institution_staff_invite(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.practicum_bind_institution_staff_invite(uuid,uuid,text) to service_role;
