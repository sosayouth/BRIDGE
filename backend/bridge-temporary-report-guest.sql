-- Temporary performance-report guest: production statistics denied; account credential provisioned separately.
ALTER TABLE private.practicum_observers ADD COLUMN IF NOT EXISTS expires_at timestamptz;
CREATE OR REPLACE FUNCTION private.practicum_observer_context()
 RETURNS TABLE(login_id text, institution_id text, scope_name text)
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select o.login_id, o.institution_id, case when o.login_id='guest' then '성과보고용 게스트 · 가상 자료' else coalesce(i.name, '재단 전체') end
  from private.practicum_observers o
  join auth.users u on u.id = o.user_id and u.deleted_at is null and u.email_confirmed_at is not null
  left join public.institutions i on i.id = o.institution_id
  where o.user_id = (select auth.uid()) and o.enabled and (o.expires_at is null or o.expires_at > statement_timestamp())
    and (o.institution_id is null or i.is_active)
$function$;

CREATE OR REPLACE FUNCTION public.practicum_observer_login_target(p_login text, p_digest text)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'registration_id', o.id,
    'email', private.practicum_observer_email(o.id),
    'user_id', o.user_id,
    'activate', coalesce(o.user_id is null and encode(o.activation_digest, 'hex') = p_digest, false)
  )
  from private.practicum_observers o
  where o.login_id = p_login and o.enabled and (o.expires_at is null or o.expires_at > statement_timestamp())
$function$;

CREATE OR REPLACE FUNCTION private.practicum_observer_overview(p_institution text, p_cohort uuid, p_from date, p_to date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with observer as materialized (
    select institution_id from private.practicum_observer_context() where login_id <> 'guest'
  ), clock as (
    select timezone('Asia/Seoul', statement_timestamp())::date as today
  ), institutions as materialized (
    select i.id, i.name, i.sort_order
    from public.institutions i cross join observer o
    where i.is_active and (o.institution_id is null or i.id = o.institution_id)
      and (i.id <> 'foundation' or exists (select 1 from public.cohorts c where c.institution_id = i.id))
  ), cohorts as materialized (
    select c.id, c.institution_id, c.year, c.name
    from public.cohorts c join institutions i on i.id = c.institution_id
  ), selected_institutions as (
    select i.* from institutions i
    where (p_institution is null or i.id = p_institution)
      and (p_cohort is null or exists (
        select 1 from cohorts c where c.id = p_cohort and c.institution_id = i.id
      ))
  ), learners as materialized (
    select p.id, p.cohort_id, p.institution_id
    from public.people p
    join cohorts c on c.id = p.cohort_id and c.institution_id = p.institution_id
    join selected_institutions i on i.id = p.institution_id
    where p.role = 'trainee' and p.status <> 'withdrawn'
      and (p_cohort is null or c.id = p_cohort)
  ), marks as (
    select p.institution_id,
      count(*) filter (where a.checked_in is not null or a.corrected_in is not null) as arrivals,
      count(*) filter (where a.checked_out is not null or a.corrected_out is not null) as departures
    from private.practicum_attendance a
    join learners p on p.id = a.person_id and p.cohort_id = a.cohort_id
    join private.practicum_days d on d.cohort_id = a.cohort_id and d.practice_date = a.practice_date and not d.cancelled
    cross join clock
    where a.practice_date between
      coalesce(p_from, case when p_to is null then clock.today else '-infinity'::date end)
      and coalesce(p_to, case when p_from is null then clock.today else 'infinity'::date end)
    group by p.institution_id
  ), corrections as (
    select p.institution_id, count(*) as pending
    from private.practicum_attendance_corrections r
    join learners p on p.id = r.person_id and p.cohort_id = r.cohort_id
    join private.practicum_days d on d.cohort_id = r.cohort_id and d.practice_date = r.practice_date and not d.cancelled
    where r.status = 'pending' and (p_from is null or r.practice_date >= p_from)
      and (p_to is null or r.practice_date <= p_to)
    group by p.institution_id
  ), submissions as (
    select p.institution_id,
      count(*) filter (where w.practice_date is not null) as diaries_submitted,
      count(*) filter (where w.practice_date is not null and w.status = 'submitted') as diaries_pending,
      count(*) filter (where w.practice_date is not null and w.status = 'changes') as diaries_changes,
      count(*) filter (where w.practice_date is not null and w.status = 'reviewed') as diaries_reviewed,
      count(*) filter (where w.assignment_id is not null) as reports_submitted,
      count(*) filter (where w.assignment_id is not null and w.status = 'submitted') as reports_pending,
      count(*) filter (where w.assignment_id is not null and w.status = 'changes') as reports_changes,
      count(*) filter (where w.assignment_id is not null and w.status = 'reviewed') as reports_reviewed
    from private.practicum_work w
    join learners p on p.id = w.person_id
    join private.practicum_versions v on v.work_id = w.id and v.version = w.submitted_version
    left join private.practicum_days d on d.cohort_id = p.cohort_id and d.practice_date = w.practice_date and not d.cancelled
    left join private.practicum_assignments a on a.cohort_id = p.cohort_id and a.id = w.assignment_id
      and (a.person_id is null or a.person_id = p.id)
    where (d.practice_date is not null or a.id is not null)
      and (p_from is null or timezone('Asia/Seoul', v.submitted_at)::date >= p_from)
      and (p_to is null or timezone('Asia/Seoul', v.submitted_at)::date <= p_to)
    group by p.institution_id
  )
  select jsonb_build_object(
    'today', clock.today,
    'as_of', statement_timestamp(),
    'institution_options', coalesce((
      select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name) order by i.sort_order,i.id)
      from institutions i
    ), '[]'::jsonb),
    'cohort_options', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'institution_id', c.institution_id, 'name', c.year || ' · ' || c.name)
        order by c.year desc, c.name, c.id)
      from cohorts c
    ), '[]'::jsonb),
    'institutions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', i.name,
        'arrivals', coalesce(m.arrivals, 0), 'departures', coalesce(m.departures, 0),
        'corrections_pending', coalesce(c.pending, 0),
        'diaries_submitted', coalesce(s.diaries_submitted, 0),
        'diaries_pending', coalesce(s.diaries_pending, 0),
        'diaries_changes', coalesce(s.diaries_changes, 0),
        'diaries_reviewed', coalesce(s.diaries_reviewed, 0),
        'reports_submitted', coalesce(s.reports_submitted, 0),
        'reports_pending', coalesce(s.reports_pending, 0),
        'reports_changes', coalesce(s.reports_changes, 0),
        'reports_reviewed', coalesce(s.reports_reviewed, 0)
      ) order by i.sort_order, i.id)
      from selected_institutions i
      left join marks m on m.institution_id = i.id
      left join corrections c on c.institution_id = i.id
      left join submissions s on s.institution_id = i.id
    ), '[]'::jsonb)
  ) from observer cross join clock
$function$;

CREATE OR REPLACE FUNCTION private.practicum_observer_snapshot()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with observer as materialized (
    select * from private.practicum_observer_context() where login_id <> 'guest'
  ), clock as (
    select timezone('Asia/Seoul', statement_timestamp())::date as today
  ), institutions as materialized (
    select i.id, i.name, i.sort_order
    from public.institutions i cross join observer o
    where i.is_active and (o.institution_id is null or i.id = o.institution_id)
      and (i.id <> 'foundation' or exists (select 1 from public.cohorts c where c.institution_id = i.id))
  ), learners as materialized (
    select p.id, p.cohort_id, p.institution_id
    from institutions i
    join public.cohorts c on c.institution_id = i.id
    join public.people p on p.cohort_id = c.id and p.institution_id = i.id
    where p.role = 'trainee' and p.status <> 'withdrawn'
  ), marks as (
    select p.institution_id,
      count(*) filter (where a.checked_in is not null or a.corrected_in is not null) as arrivals,
      count(*) filter (where a.checked_out is not null or a.corrected_out is not null) as departures
    from clock
    join private.practicum_attendance a on a.practice_date = clock.today
    join learners p on p.id = a.person_id and p.cohort_id = a.cohort_id
    join private.practicum_days d on d.cohort_id = p.cohort_id and d.practice_date = a.practice_date and not d.cancelled
    group by p.institution_id
  ), corrections as (
    select p.institution_id, count(*) as pending
    from private.practicum_attendance_corrections r
    join learners p on p.id = r.person_id and p.cohort_id = r.cohort_id
    join private.practicum_days d on d.cohort_id = p.cohort_id and d.practice_date = r.practice_date and not d.cancelled
    where r.status = 'pending'
    group by p.institution_id
  ), submissions as (
    select p.institution_id,
      count(*) filter (where w.practice_date is not null) as diaries_submitted,
      count(*) filter (where w.practice_date is not null and w.status = 'submitted') as diaries_pending,
      count(*) filter (where w.practice_date is not null and w.status = 'reviewed') as diaries_reviewed,
      count(*) filter (where w.assignment_id is not null) as reports_submitted,
      count(*) filter (where w.assignment_id is not null and w.status = 'submitted') as reports_pending,
      count(*) filter (where w.assignment_id is not null and w.status = 'reviewed') as reports_reviewed
    from private.practicum_work w
    join learners p on p.id = w.person_id
    left join private.practicum_days d on d.cohort_id = p.cohort_id and d.practice_date = w.practice_date and not d.cancelled
    left join private.practicum_assignments a on a.cohort_id = p.cohort_id and a.id = w.assignment_id
      and (a.person_id is null or a.person_id = p.id)
    where w.submitted_version > 0 and (d.practice_date is not null or a.id is not null)
    group by p.institution_id
  )
  select jsonb_build_object('today', clock.today, 'institutions', coalesce((
    select jsonb_agg(jsonb_build_object(
      'name', i.name,
      'arrivals', coalesce(m.arrivals, 0), 'departures', coalesce(m.departures, 0),
      'corrections_pending', coalesce(c.pending, 0),
      'diaries_submitted', coalesce(s.diaries_submitted, 0), 'diaries_pending', coalesce(s.diaries_pending, 0),
      'diaries_reviewed', coalesce(s.diaries_reviewed, 0),
      'reports_submitted', coalesce(s.reports_submitted, 0), 'reports_pending', coalesce(s.reports_pending, 0),
      'reports_reviewed', coalesce(s.reports_reviewed, 0)
    ) order by i.sort_order, i.id)
    from institutions i
    left join marks m on m.institution_id = i.id
    left join corrections c on c.institution_id = i.id
    left join submissions s on s.institution_id = i.id
  ), '[]'::jsonb))
  from observer cross join clock
$function$;
