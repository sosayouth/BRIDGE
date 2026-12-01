-- 어랍쇼 공동운영 대시보드에서 처리할 일의 차수·실습일별 건수를 조회한다.
create or replace function private.practicum_today_tasks(p_institution text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $function$
  with clock as (
    select date_trunc('minute', timezone('Asia/Seoul', statement_timestamp())) as local_now
  ), scoped_cohorts as materialized (
    select c.id, c.institution_id, c.name, clock.local_now,
      private.practicum_manager(c.institution_id) as can_manage
    from public.cohorts c
    cross join clock
    where (select auth.uid()) is not null
      and (p_institution is null or c.institution_id = p_institution)
      and (private.practicum_manager(c.institution_id)
        or (private.current_role() = 'instructor' and private.current_institution() = c.institution_id))
  ), roster as materialized (
    select c.id as cohort_id, c.local_now, c.can_manage, p.id as person_id
    from scoped_cohorts c
    join public.people p on p.cohort_id = c.id and p.institution_id = c.institution_id
    where p.role = 'trainee' and p.status <> 'withdrawn'
  ), attendance_today as (
    select c.id, c.local_now, plan.starts, plan.ends
    from scoped_cohorts c
    cross join lateral private.practicum_attendance_plan(c.id, c.local_now::date) plan
    where c.can_manage and plan.enabled
  ), task_groups as (
    select 'missing'::text as kind, p.cohort_id, t.local_now::date as day, count(*) as total
    from attendance_today t
    join roster p on p.cohort_id = t.id
    left join private.practicum_attendance a on a.cohort_id = t.id
      and a.practice_date = t.local_now::date and a.person_id = p.person_id
    where (t.local_now::time >= t.starts and a.checked_in is null and a.corrected_in is null)
      or (t.local_now::time >= t.ends and (a.checked_in is not null or a.corrected_in is not null)
        and a.checked_out is null and a.corrected_out is null)
    group by p.cohort_id, t.local_now::date

    union all
    select 'corrections', r.cohort_id, r.practice_date, count(*)
    from private.practicum_attendance_corrections r
    join roster p on p.cohort_id = r.cohort_id and p.person_id = r.person_id
    where p.can_manage and r.status = 'pending' and r.practice_date <= p.local_now::date
      and exists (select 1 from private.practicum_attendance_plan(r.cohort_id, r.practice_date))
    group by r.cohort_id, r.practice_date

    union all
    select 'diaries', p.cohort_id, null::date, count(*)
    from roster p
    join private.practicum_work w on w.person_id = p.person_id
    join private.practicum_days d on d.cohort_id = p.cohort_id and d.practice_date = w.practice_date
    where w.status = 'submitted' and w.submitted_version > 0 and not d.cancelled
      and w.practice_date <= p.local_now::date and private.practicum_reviewer(p.person_id)
    group by p.cohort_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'kind', t.kind, 'cohort_id', c.id, 'cohort_name', c.name,
    'institution_id', c.institution_id, 'day', t.day, 'total', t.total
  ) order by t.day desc nulls last, c.institution_id, c.name, c.id), '[]'::jsonb)
  from task_groups t join scoped_cohorts c on c.id = t.cohort_id
$function$;

create or replace function public.practicum_today_tasks(p_institution text)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $function$
  select private.practicum_today_tasks(p_institution)
$function$;

revoke execute on function private.practicum_today_tasks(text) from public, anon, authenticated;
revoke execute on function public.practicum_today_tasks(text) from public, anon, authenticated;
grant execute on function private.practicum_today_tasks(text) to authenticated;
grant execute on function public.practicum_today_tasks(text) to authenticated;

notify pgrst, 'reload schema';
