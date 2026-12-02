-- 어랍쇼 옵저버 등록 및 기관별 운영 현황 조회
create table if not exists private.practicum_observers (
  id uuid primary key default gen_random_uuid(),
  login_id text not null unique check (login_id ~ '^[a-z0-9][a-z0-9_-]{2,31}$'),
  institution_id text references public.institutions(id),
  user_id uuid unique references auth.users(id) on delete set null,
  activation_digest bytea check (octet_length(activation_digest) = 32),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  check (user_id is null or activation_digest is null)
);

alter table private.practicum_observers enable row level security;
revoke all on table private.practicum_observers from public, anon, authenticated, service_role;

create or replace function private.practicum_observer_email(p_id uuid)
returns text language sql immutable strict set search_path = ''
as $function$
  select 'observer-' || p_id::text || '@observer.eorapshow.invalid'
$function$;

revoke execute on function private.practicum_observer_email(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.on_auth_user_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ticket text := new.raw_user_meta_data->>'eorapshow_invitation';
begin
  if lower(split_part(new.email, '@', 2)) = 'observer.eorapshow.invalid' then
    update private.practicum_observers o
    set user_id = new.id, activation_digest = null
    where o.id::text = new.raw_app_meta_data->>'eorapshow_observer_registration'
      and private.practicum_observer_email(o.id) = lower(new.email)
      and o.enabled and o.user_id is null and o.activation_digest is not null;
    if not found then raise exception '등록된 옵저버 계정을 확인해 주세요.'; end if;
    return new;
  end if;
  if new.email is not null and lower(split_part(new.email,'@',2)) = 'bwyf.or.kr' then
    insert into public.staff_profiles(user_id,email,display_name)
    values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name',''))
    on conflict (user_id) do nothing;
    return new;
  end if;
  if ticket is null or ticket !~ '^[a-f0-9]{64}$' then
    raise exception '실습생 등록은 기관 담당자가 발급한 초대 링크에서 가능합니다.';
  end if;
  update private.practicum_members m
  set user_id=new.id, ticket_hash=null, ticket_expires_at=null
  from public.people p, public.cohorts c
  where p.id=m.person_id and p.cohort_id=m.cohort_id and p.role='trainee'
    and p.status in ('planned','in_progress') and c.id=m.cohort_id and c.institution_id=p.institution_id
    and m.email=lower(new.email) and m.ticket_hash=extensions.digest(ticket,'sha256')
    and m.ticket_expires_at>now() and m.revoked_at is null and m.user_id is null;
  if not found then raise exception '유효한 실습생 초대가 없습니다.'; end if;
  return new;
end;
$function$;

create or replace function public.practicum_observer_login_target(p_login text, p_digest text)
returns jsonb language sql stable security definer set search_path = ''
as $function$
  select jsonb_build_object(
    'registration_id', o.id,
    'email', private.practicum_observer_email(o.id),
    'user_id', o.user_id,
    'activate', coalesce(o.user_id is null and encode(o.activation_digest, 'hex') = p_digest, false)
  )
  from private.practicum_observers o
  where o.login_id = p_login and o.enabled
$function$;

revoke execute on function public.practicum_observer_login_target(text, text) from public, anon, authenticated, service_role;
grant execute on function public.practicum_observer_login_target(text, text) to service_role;

create or replace function private.practicum_observer_context()
returns table (login_id text, institution_id text, scope_name text)
language sql stable set search_path = ''
as $function$
  select o.login_id, o.institution_id, coalesce(i.name, '재단 전체')
  from private.practicum_observers o
  join auth.users u on u.id = o.user_id and u.deleted_at is null and u.email_confirmed_at is not null
  left join public.institutions i on i.id = o.institution_id
  where o.user_id = (select auth.uid()) and o.enabled
    and (o.institution_id is null or i.is_active)
$function$;

revoke execute on function private.practicum_observer_context() from public, anon, authenticated, service_role;

create or replace function private.practicum_observer_access()
returns jsonb language sql stable security definer set search_path = ''
as $function$
  select jsonb_build_object('login_id', o.login_id, 'scope_name', o.scope_name)
  from private.practicum_observer_context() o
$function$;

create or replace function public.practicum_observer_access()
returns jsonb language sql stable security invoker set search_path = ''
as $function$
  select private.practicum_observer_access()
$function$;

create or replace function private.practicum_observer_snapshot()
returns jsonb language sql stable security definer set search_path = ''
as $function$
  with observer as materialized (
    select * from private.practicum_observer_context()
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

create or replace function public.practicum_observer_snapshot()
returns jsonb language sql stable security invoker set search_path = ''
as $function$
  select private.practicum_observer_snapshot()
$function$;

revoke execute on function private.practicum_observer_access() from public, anon, authenticated, service_role;
revoke execute on function public.practicum_observer_access() from public, anon, authenticated, service_role;
revoke execute on function private.practicum_observer_snapshot() from public, anon, authenticated, service_role;
revoke execute on function public.practicum_observer_snapshot() from public, anon, authenticated, service_role;
grant execute on function private.practicum_observer_access() to authenticated;
grant execute on function public.practicum_observer_access() to authenticated;
grant execute on function private.practicum_observer_snapshot() to authenticated;
grant execute on function public.practicum_observer_snapshot() to authenticated;

notify pgrst, 'reload schema';
