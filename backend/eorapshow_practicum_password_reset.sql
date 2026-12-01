-- Resolve a linked trainee account in the caller's management scope.
create function private.practicum_account_link_target(p_person uuid, p_cohort uuid, p_recovery boolean)
returns text
language plpgsql security definer set search_path = '' as $$
declare
  target record;
begin
  if p_recovery is null then raise exception '발급할 링크의 용도를 확인해 주세요.'; end if;

  select u.id as user_id, u.email, p.institution_id,
    u.email_confirmed_at is not null and nullif(u.encrypted_password, '') is not null as password_ready
  into target
  from public.people p
  join public.cohorts c on c.id=p.cohort_id and c.institution_id=p.institution_id
  join private.practicum_members m on m.person_id=p.id and m.cohort_id=c.id
  join auth.users u on u.id=m.user_id and lower(u.email)=m.email
  where p.id=p_person and (p_cohort is null or c.id=p_cohort)
    and p.role='trainee' and p.status<>'withdrawn' and m.revoked_at is null and u.deleted_at is null
    and private.practicum_manager(c.institution_id)
    and not exists (select 1 from public.staff_profiles s where s.user_id=u.id);

  if not found then
    raise exception '관리할 수 있는 실습생 계정을 선택해 주세요.' using errcode='42501';
  end if;

  -- An account link grants access to every current enrollment of that account.
  if exists (
    select 1
    from private.practicum_members m
    join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id
    join public.cohorts c on c.id=m.cohort_id and c.institution_id=p.institution_id
    where m.user_id=target.user_id and m.email=lower(target.email)
      and m.revoked_at is null and p.role='trainee' and p.status<>'withdrawn'
      and not private.practicum_manager(c.institution_id)
  ) then
    raise exception '여러 기관에 연결된 실습생입니다. 재단관리자에게 계정 링크 발급을 요청해 주세요.' using errcode='42501';
  end if;

  if p_recovery then
    if not target.password_ready then raise exception '개별 가입 링크에서 첫 비밀번호를 설정해 주세요.'; end if;
    perform private.practicum_log('request_password_reset','practicum_member',p_person::text,target.institution_id);
  end if;
  return target.email;
end;
$$;

create function public.practicum_account_link_target(p_person uuid, p_cohort uuid, p_recovery boolean)
returns text language sql security invoker set search_path = '' as $$
  select private.practicum_account_link_target(p_person, p_cohort, p_recovery)
$$;

revoke execute on function private.practicum_account_link_target(uuid,uuid,boolean),
  public.practicum_account_link_target(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function private.practicum_account_link_target(uuid,uuid,boolean),
  public.practicum_account_link_target(uuid,uuid,boolean) to authenticated;

notify pgrst, 'reload schema';
