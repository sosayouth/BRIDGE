-- Registered institution tags are shared for joint training; student ownership/date/role remain enforced.
alter table private.practicum_attendance add column if not exists checkin_institution_id text references public.institutions(id), add column if not exists checkout_institution_id text references public.institutions(id);

CREATE OR REPLACE FUNCTION private.practicum_attendance_row(p_cohort uuid, p_person uuid, p_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
  select jsonb_build_object(
    'revision', coalesce(a.revision, 0),
    'checkin_institution', (select i.name from public.institutions i where i.id=a.checkin_institution_id),
    'checkout_institution', (select i.name from public.institutions i where i.id=a.checkout_institution_id),
    'raw_start', to_char(a.checked_in at time zone 'Asia/Seoul', 'HH24:MI'),
    'raw_end', to_char(a.checked_out at time zone 'Asia/Seoul', 'HH24:MI'),
    'start_time', to_char(coalesce(a.corrected_in, (a.checked_in at time zone 'Asia/Seoul')::time), 'HH24:MI'),
    'end_time', to_char(coalesce(a.corrected_out, (a.checked_out at time zone 'Asia/Seoul')::time), 'HH24:MI'),
    'history', coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'status', r.status, 'reason', r.reason, 'note', r.note,
      'before_start', to_char(r.before_in, 'HH24:MI'), 'before_end', to_char(r.before_out, 'HH24:MI'),
      'start_time', to_char(r.requested_in, 'HH24:MI'), 'end_time', to_char(r.requested_out, 'HH24:MI'),
      'requested_at', r.requested_at, 'decided_at', r.decided_at
    ) order by r.requested_at desc, r.id)
    from private.practicum_attendance_corrections r
    where r.cohort_id = p_cohort and r.practice_date = p_day and r.person_id = p_person), '[]'::jsonb)
  )
  from (select 1) as base
  left join private.practicum_attendance a on a.cohort_id = p_cohort
    and a.practice_date = p_day and a.person_id = p_person
$function$;

CREATE OR REPLACE FUNCTION private.practicum_attendance_status(p_person uuid, p_day date, p_tag uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  local_now timestamp := timezone('Asia/Seoul', statement_timestamp());
  chosen date := coalesce(p_day, local_now::date);
  learner public.people;
  plan record;
  has_plan boolean;
  setting private.practicum_attendance_settings;
  matches_tag boolean;
  may_write boolean;
  may_record boolean;
  entry jsonb;
begin
  if not private.practicum_owner(p_person, false) then
    raise exception '본인 실습 출석만 조회할 수 있습니다.' using errcode = '42501';
  end if;
  select * into strict learner from public.people where id = p_person;
  select * into setting from private.practicum_attendance_settings s where s.cohort_id = learner.cohort_id;
  select * into plan from private.practicum_attendance_plan(learner.cohort_id, chosen);
  has_plan := found;
  select exists (select 1 from private.practicum_attendance_tags a
    where a.tag = p_tag) into matches_tag;
  may_write := private.practicum_owner(p_person, true);
  may_record := has_plan and coalesce(setting.enabled, false) and chosen = local_now::date and may_write;
  entry := private.practicum_attendance_row(learner.cohort_id, p_person, chosen);
  return jsonb_build_object(
    'configured', coalesce(setting.enabled, false) or has_plan, 'available', has_plan, 'day', chosen,
    'matched_tag', matches_tag,
    'home_tag', exists(select 1 from private.practicum_attendance_tags a where a.tag=p_tag and a.institution_id=learner.institution_id),
    'tag_institution', (select i.name from private.practicum_attendance_tags a join public.institutions i on i.id=a.institution_id where a.tag=p_tag),
    'enabled', coalesce(setting.enabled,false),
    'scheduled_day', exists(select 1 from private.practicum_days d where d.cohort_id=learner.cohort_id and d.practice_date=chosen and not d.cancelled), 'is_today', chosen = local_now::date,
    'can_record', may_record,
    'can_check', may_record and matches_tag,
    'can_request', has_plan and chosen <= local_now::date and may_write
      and (coalesce(setting.enabled, false) or (entry->>'revision')::integer > 0),
    'starts', to_char(plan.starts, 'HH24:MI'), 'ends', to_char(plan.ends, 'HH24:MI'), 'break_minutes', plan.break_minutes,
    'is_before_end', has_plan and chosen = local_now::date and local_now::time < plan.ends,
    'entry', entry
  );
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_attendance_stamp(p_person uuid, p_tag uuid, p_day date, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  recorded_at timestamptz := statement_timestamp();
  local_now timestamp := timezone('Asia/Seoul', recorded_at);
  learner public.people;
  entry private.practicum_attendance;
  tag_institution text;
  effective_in time;
  effective_out time;
begin
  if p_kind is null or p_kind not in ('in', 'out') then raise exception '입실 또는 퇴실를 선택해 주세요.'; end if;
  if not private.practicum_owner(p_person, true) then
    raise exception '본인 실습 입실·퇴실만 기록할 수 있습니다.' using errcode = '42501';
  end if;
  if p_day is distinct from local_now::date then raise exception '실습일이 바뀌었습니다. 화면을 새로고침해 주세요.'; end if;

  select * into strict learner from public.people where id = p_person;
  select a.institution_id into tag_institution from private.practicum_attendance_tags a where a.tag = p_tag;
  if not found then
    raise exception '등록된 실습기관 NFC 태그 또는 QR을 사용해 주세요.' using errcode = '42501';
  end if;
  if not exists (select 1 from private.practicum_attendance_plan(learner.cohort_id, p_day) p where p.enabled) then
    raise exception '오늘 입실·퇴실을 기록할 수 있는 실습일이 아닙니다.';
  end if;

  entry := private.practicum_attendance_lock(learner.cohort_id, p_person, p_day);
  effective_in := coalesce(entry.corrected_in, (entry.checked_in at time zone 'Asia/Seoul')::time);
  effective_out := coalesce(entry.corrected_out, (entry.checked_out at time zone 'Asia/Seoul')::time);

  if p_kind = 'in' and effective_in is null then
    update private.practicum_attendance set checked_in = recorded_at, checkin_institution_id = tag_institution, revision = revision + 1
    where cohort_id = learner.cohort_id and practice_date = p_day and person_id = p_person;
  elsif p_kind = 'out' and effective_out is null then
    if effective_in is null then raise exception '입실을 먼저 기록하거나 담당자에게 확인을 요청해 주세요.'; end if;
    if to_char(local_now, 'HH24:MI') <= to_char(effective_in, 'HH24:MI') then
      raise exception '입실 시각이 지난 뒤 퇴실를 기록해 주세요.';
    end if;
    update private.practicum_attendance set checked_out = recorded_at, checkout_institution_id = tag_institution, revision = revision + 1
    where cohort_id = learner.cohort_id and practice_date = p_day and person_id = p_person;
  end if;
  return private.practicum_attendance_status(p_person, p_day, p_tag);
end;
$function$;
