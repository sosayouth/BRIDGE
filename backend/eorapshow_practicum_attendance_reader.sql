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

notify pgrst, 'reload schema';
