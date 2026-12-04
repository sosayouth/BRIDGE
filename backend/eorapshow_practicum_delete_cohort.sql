-- Delete a cohort with no registered people or practice activity.
begin;

create or replace function private.practicum_delete_cohort(p_cohort uuid, p_name text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  institution text;
begin
  select c.institution_id into institution
    from public.cohorts c
    where c.id = p_cohort and c.name = p_name
      and (select auth.uid()) is not null
      and private.practicum_manager(c.institution_id)
    for update;

  if not found then
    raise exception '차수 또는 삭제 권한을 확인할 수 없습니다. 목록을 새로고침해 주세요.'
      using errcode = '42501';
  end if;

  if exists (select 1 from public.people p where p.cohort_id = p_cohort)
     or exists (select 1 from private.practicum_members m where m.cohort_id = p_cohort)
     or exists (select 1 from private.practicum_attendance a where a.cohort_id = p_cohort) then
    raise foreign_key_violation;
  end if;

  delete from private.practicum_attendance_schedule where cohort_id = p_cohort;
  delete from private.practicum_attendance_settings where cohort_id = p_cohort;
  delete from private.practicum_assignments where cohort_id = p_cohort;
  delete from private.practicum_days where cohort_id = p_cohort;
  delete from public.cohorts where id = p_cohort;

  perform private.practicum_log('delete', 'cohorts', p_cohort::text, institution);
  return true;
exception when foreign_key_violation then
  raise exception '이 차수에 명단이나 실습 기록이 연결되어 있습니다. 연결 기록을 확인해 주세요.'
    using errcode = '23503';
end;
$$;

create or replace function public.practicum_delete_cohort(p_cohort uuid, p_name text)
returns boolean
language sql
security invoker
set search_path = ''
as $$
  select private.practicum_delete_cohort(p_cohort, p_name)
$$;

revoke execute on function private.practicum_delete_cohort(uuid, text) from public, anon, authenticated;
revoke execute on function public.practicum_delete_cohort(uuid, text) from public, anon, authenticated;
grant execute on function public.practicum_delete_cohort(uuid, text), private.practicum_delete_cohort(uuid, text) to authenticated;

notify pgrst, 'reload schema';
commit;
