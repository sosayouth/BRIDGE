-- Restore access without inventing a linked account or issuing a password reset.
create or replace function private.practicum_restore_access(p_cohort uuid,p_person uuid)
returns void language plpgsql security definer set search_path='' as $$
declare org text;
begin
  select c.institution_id into org
  from private.practicum_members m
  join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id
  join public.cohorts c on c.id=m.cohort_id and c.institution_id=p.institution_id
  where m.person_id=p_person and m.cohort_id=p_cohort
    and p.role='trainee' and p.status in ('planned','in_progress')
    and private.practicum_manager(c.institution_id)
  for update of c,p,m;
  if not found then raise exception '실습생 접근 재개 권한이 없습니다.' using errcode='42501'; end if;
  update private.practicum_members
  set revoked_at=null,ticket_hash=null,ticket_expires_at=null
  where person_id=p_person and cohort_id=p_cohort and revoked_at is not null;
  if not found then raise exception '접근 중지 상태의 실습생만 재개할 수 있습니다.' using errcode='PT409'; end if;
  perform private.practicum_log('restore_access','practicum_member',p_person::text,org);
end;
$$;
create or replace function public.practicum_restore_access(p_cohort uuid,p_person uuid)
returns void language sql security invoker set search_path='' as $$
  select private.practicum_restore_access(p_cohort,p_person);
$$;
revoke all on function private.practicum_restore_access(uuid,uuid) from public,anon,authenticated;
revoke all on function public.practicum_restore_access(uuid,uuid) from public,anon,authenticated;
grant execute on function private.practicum_restore_access(uuid,uuid) to authenticated;
grant execute on function public.practicum_restore_access(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
