-- Individual practicum attendance uses the existing trainee identity and practice-day schedule.
create table private.practicum_attendance_tags (
  institution_id text primary key references public.institutions(id),
  tag uuid not null unique default gen_random_uuid()
);

create table private.practicum_attendance_settings (
  cohort_id uuid primary key references public.cohorts(id),
  active_from date,
  enabled boolean not null,
  starts time not null,
  ends time not null,
  break_minutes integer not null,
  check (ends > starts and break_minutes between 0 and extract(epoch from (ends - starts)) / 60)
);

-- The first attendance activity preserves the day's hours as they were scheduled.
create table private.practicum_attendance_schedule (
  cohort_id uuid not null,
  practice_date date not null,
  starts time not null,
  ends time not null,
  break_minutes integer not null,
  primary key (cohort_id, practice_date),
  foreign key (cohort_id, practice_date) references private.practicum_days(cohort_id, practice_date),
  check (ends > starts and break_minutes between 0 and extract(epoch from (ends - starts)) / 60)
);

create table private.practicum_attendance (
  cohort_id uuid not null,
  practice_date date not null,
  person_id uuid not null references public.people(id),
  checked_in timestamptz,
  checked_out timestamptz,
  checkin_institution_id text references public.institutions(id),
  checkout_institution_id text references public.institutions(id),
  corrected_in time,
  corrected_out time,
  revision integer not null default 0,
  primary key (cohort_id, practice_date, person_id),
  foreign key (cohort_id, practice_date) references private.practicum_attendance_schedule(cohort_id, practice_date)
);

create index practicum_attendance_person_idx on private.practicum_attendance(person_id);

create table private.practicum_attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  cohort_id uuid not null,
  practice_date date not null,
  person_id uuid not null,
  before_in time,
  before_out time,
  requested_in time,
  requested_out time,
  reason text not null check (length(btrim(reason)) between 1 and 500),
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  status text not null check (status in ('pending', 'approved', 'rejected')),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  note text check (length(note) <= 500),
  foreign key (cohort_id, practice_date, person_id)
    references private.practicum_attendance(cohort_id, practice_date, person_id),
  check (requested_in is not null or requested_out is not null)
);

create index practicum_attendance_corrections_day_idx
  on private.practicum_attendance_corrections(cohort_id, practice_date, person_id, requested_at desc);
create index practicum_attendance_corrections_submitter_idx
  on private.practicum_attendance_corrections(requested_by);
create index practicum_attendance_corrections_decider_idx
  on private.practicum_attendance_corrections(decided_by);
create unique index practicum_attendance_one_pending_idx
  on private.practicum_attendance_corrections(cohort_id, practice_date, person_id)
  where status = 'pending';

alter table private.practicum_attendance_tags enable row level security;
alter table private.practicum_attendance_settings enable row level security;
alter table private.practicum_attendance_schedule enable row level security;
alter table private.practicum_attendance enable row level security;
alter table private.practicum_attendance_corrections enable row level security;
revoke all on private.practicum_attendance_tags, private.practicum_attendance_settings,
  private.practicum_attendance_schedule, private.practicum_attendance,
  private.practicum_attendance_corrections from public, anon, authenticated;

create function private.practicum_attendance_manager(p_cohort uuid) returns text
language plpgsql stable set search_path = '' as $$
declare
  institution text;
begin
  select c.institution_id into institution
  from public.cohorts c
  where c.id = p_cohort and private.practicum_manager(c.institution_id);
  if not found then
    raise exception '이 차수의 출석을 관리할 권한이 없습니다.' using errcode = '42501';
  end if;
  return institution;
end;
$$;

create function private.practicum_attendance_plan(p_cohort uuid, p_day date)
returns table (starts time, ends time, break_minutes integer, enabled boolean)
language sql stable set search_path = '' as $$
  select coalesce(d.starts, s.starts), coalesce(d.ends, s.ends),
    coalesce(d.break_minutes, s.break_minutes), s.enabled
  from private.practicum_attendance_settings s
  join private.practicum_days p on p.cohort_id = s.cohort_id and p.practice_date = p_day
  left join private.practicum_attendance_schedule d on d.cohort_id = p.cohort_id and d.practice_date = p.practice_date
  where s.cohort_id = p_cohort and p_day >= s.active_from and not p.cancelled
$$;

-- Keep the original server timestamps and the effective time used for the diary.
create function private.practicum_attendance_row(p_cohort uuid, p_person uuid, p_day date)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 set search_path = ''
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

create function private.practicum_attendance_minutes(p_person uuid, p_day date)
returns integer language sql stable set search_path = '' as $$
  select private.practicum_diary_minutes(v.body)
  from private.practicum_work w
  join private.practicum_versions v on v.work_id = w.id and v.version = w.submitted_version
  where w.person_id = p_person and w.practice_date = p_day and w.status = 'reviewed'
$$;

-- Caller must have checked the identity and venue before creating/locking an entry.
create function private.practicum_attendance_lock(p_cohort uuid, p_person uuid, p_day date)
returns private.practicum_attendance language plpgsql set search_path = '' as $$
declare
  entry private.practicum_attendance;
begin
  perform 1 from private.practicum_days d
  where d.cohort_id = p_cohort and d.practice_date = p_day and not d.cancelled for share;
  if not found then raise exception '등록된 실습일을 확인해 주세요.'; end if;

  insert into private.practicum_attendance_schedule(cohort_id, practice_date, starts, ends, break_minutes)
  select p_cohort, p_day, p.starts, p.ends, p.break_minutes
  from private.practicum_attendance_plan(p_cohort, p_day) p
  on conflict (cohort_id, practice_date) do nothing;

  if not exists (select 1 from private.practicum_attendance_schedule s
    where s.cohort_id = p_cohort and s.practice_date = p_day) then
    raise exception '이 날짜의 출석 설정을 확인해 주세요.';
  end if;

  insert into private.practicum_attendance(cohort_id, practice_date, person_id)
  values (p_cohort, p_day, p_person) on conflict (cohort_id, practice_date, person_id) do nothing;

  select * into strict entry from private.practicum_attendance d
  where d.cohort_id = p_cohort and d.practice_date = p_day and d.person_id = p_person
  for update;
  return entry;
end;
$$;

create function private.practicum_attendance_status(p_person uuid, p_day date, p_tag uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 set search_path = ''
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

create function private.practicum_attendance_stamp(p_person uuid, p_tag uuid, p_day date, p_kind text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 set search_path = ''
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

create function private.practicum_attendance_adjust(
  p_person uuid, p_day date, p_revision integer, p_action text,
  p_start time, p_end time, p_reason text, p_request uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  local_now timestamp := timezone('Asia/Seoul', statement_timestamp());
  learner public.people;
  entry private.practicum_attendance;
  correction private.practicum_attendance_corrections;
  actor uuid := auth.uid();
  previous_in time;
  previous_out time;
  edit_in time := p_start;
  edit_out time := p_end;
  next_in time;
  next_out time;
  explanation text := btrim(coalesce(p_reason, ''));
begin
  if p_action is null or p_action not in ('request', 'manual', 'approve', 'reject') then
    raise exception '처리 종류를 확인해 주세요.';
  end if;
  select p.* into learner from public.people p
  join public.cohorts c on c.id = p.cohort_id and c.institution_id = p.institution_id
  where p.id = p_person and p.role = 'trainee' and p.status <> 'withdrawn';
  if not found or actor is null or learner.cohort_id is null then
    raise exception '이 출석 기록을 정정할 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_action = 'request' then
    if not private.practicum_owner(p_person, true) then
      raise exception '본인 출석 기록만 정정을 요청할 수 있습니다.' using errcode = '42501';
    end if;
  elsif not private.practicum_manager(learner.institution_id) then
    raise exception '출석 기록을 정정할 권한이 없습니다.' using errcode = '42501';
  end if;
  if p_day is null or p_day > local_now::date or not exists (
    select 1 from private.practicum_attendance_plan(learner.cohort_id, p_day)
  ) then raise exception '정정할 실습일을 확인해 주세요.'; end if;

  entry := private.practicum_attendance_lock(learner.cohort_id, p_person, p_day);
  if p_action = 'request' and entry.revision = 0 and not exists (
    select 1 from private.practicum_attendance_settings s where s.cohort_id = learner.cohort_id and s.enabled
  ) then raise exception '이 날짜의 출석 사용 여부를 담당자에게 확인해 주세요.'; end if;
  if entry.revision is distinct from p_revision then
    raise exception '출석 기록이 바뀌었습니다. 최신 기록을 다시 불러온 뒤 처리해 주세요.';
  end if;
  select * into correction from private.practicum_attendance_corrections r
  where r.cohort_id = learner.cohort_id and r.practice_date = p_day
    and r.person_id = p_person and r.status = 'pending';

  if p_action in ('approve', 'reject') then
    if correction.id is null or correction.id is distinct from p_request then
      raise exception '처리 대기 중인 정정 요청을 확인해 주세요.';
    end if;
    edit_in := correction.requested_in;
    edit_out := correction.requested_out;
  elsif correction.id is not null then
    raise exception '처리 대기 중인 정정 요청이 있습니다.';
  end if;
  if length(explanation) > 500
    or (p_action in ('request', 'manual', 'reject') and explanation = '') then
    raise exception '사유를 1~500자로 입력해 주세요.';
  end if;
  previous_in := coalesce(entry.corrected_in, (entry.checked_in at time zone 'Asia/Seoul')::time);
  previous_out := coalesce(entry.corrected_out, (entry.checked_out at time zone 'Asia/Seoul')::time);
  next_in := coalesce(edit_in, previous_in);
  next_out := coalesce(edit_out, previous_out);
  if p_action <> 'reject' then
    if (edit_in is null and edit_out is null) or edit_in >= time '24:00' or edit_out >= time '24:00'
      or extract(second from edit_in) <> 0 or extract(second from edit_out) <> 0
      or (next_out is not null and (next_in is null or to_char(next_out, 'HH24:MI') <= to_char(next_in, 'HH24:MI')))
      or (p_day = local_now::date and (edit_in > local_now::time or edit_out > local_now::time)) then
      raise exception '정정 시각을 확인해 주세요. 종료는 출석 시각 뒤여야 하며 미래 시각은 입력할 수 없습니다.';
    end if;
  end if;

  if p_action in ('approve', 'reject') then
    update private.practicum_attendance_corrections
    set status = case p_action when 'approve' then 'approved' else 'rejected' end,
      decided_by = actor, decided_at = now(), note = nullif(explanation, '')
    where id = correction.id;
  else
    insert into private.practicum_attendance_corrections(
      cohort_id, practice_date, person_id, before_in, before_out, requested_in, requested_out, reason,
      requested_by, status, decided_by, decided_at
    ) values (
      learner.cohort_id, p_day, p_person, previous_in, previous_out, edit_in, edit_out, explanation, actor,
      case p_action when 'request' then 'pending' else 'approved' end,
      case p_action when 'manual' then actor end, case p_action when 'manual' then now() end
    );
  end if;

  update private.practicum_attendance
  set revision = revision + 1,
    corrected_in = case when p_action in ('manual', 'approve') then coalesce(edit_in, corrected_in) else corrected_in end,
    corrected_out = case when p_action in ('manual', 'approve') then coalesce(edit_out, corrected_out) else corrected_out end
  where cohort_id = learner.cohort_id and practice_date = p_day and person_id = p_person;
  return private.practicum_attendance_row(learner.cohort_id, p_person, p_day);
end;
$$;

create function private.practicum_attendance_manage(p_cohort uuid, p_day date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  institution text := private.practicum_attendance_manager(p_cohort);
  local_now timestamp := timezone('Asia/Seoul', statement_timestamp());
  setting private.practicum_attendance_settings;
  chosen date;
  plan record;
  has_plan boolean;
begin
  select * into setting from private.practicum_attendance_settings s where s.cohort_id = p_cohort;
  select coalesce(max(d.practice_date) filter (where d.practice_date = p_day),
    max(d.practice_date) filter (where d.practice_date <= local_now::date), min(d.practice_date))
    into chosen from private.practicum_days d where d.cohort_id = p_cohort and not d.cancelled
      and (setting.active_from is null or d.practice_date >= setting.active_from);
  select * into plan from private.practicum_attendance_plan(p_cohort, chosen);
  has_plan := found;

  return jsonb_build_object(
    'today', local_now::date, 'day', chosen, 'enabled', coalesce(setting.enabled, false), 'active_from', setting.active_from,
    'local_time', to_char(local_now, 'HH24:MI'), 'available', has_plan,
    'starts', to_char(coalesce(setting.starts, time '09:00'), 'HH24:MI'),
    'ends', to_char(coalesce(setting.ends, time '18:00'), 'HH24:MI'), 'break_minutes', coalesce(setting.break_minutes, 60),
    'day_starts', to_char(plan.starts, 'HH24:MI'), 'day_ends', to_char(plan.ends, 'HH24:MI'),
    'day_break_minutes', plan.break_minutes,
    'tag', (select a.tag from private.practicum_attendance_tags a where a.institution_id = institution),
    'days', coalesce((select jsonb_agg(d.practice_date order by d.practice_date)
      from private.practicum_days d where d.cohort_id = p_cohort and not d.cancelled
      and (setting.active_from is null or d.practice_date >= setting.active_from)), '[]'::jsonb),
    'rows', case when has_plan then coalesce((select jsonb_agg(
      private.practicum_attendance_row(p_cohort, p.id, chosen) || jsonb_build_object(
        'id', p.id, 'name', p.name, 'minutes', private.practicum_attendance_minutes(p.id, chosen)
      ) order by p.name, p.id)
      from public.people p where p.cohort_id = p_cohort and p.institution_id = institution
        and p.role = 'trainee' and p.status <> 'withdrawn'), '[]'::jsonb) else '[]'::jsonb end
  );
end;
$$;

create function private.practicum_attendance_save_schedule(
  p_cohort uuid, p_day date, p_start time, p_end time, p_break integer, p_enabled boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  institution text := private.practicum_attendance_manager(p_cohort);
  today date := timezone('Asia/Seoul', statement_timestamp())::date;
begin
  if p_start is null or p_end is null or p_end <= p_start
    or p_end >= time '24:00' or extract(second from p_start) <> 0 or extract(second from p_end) <> 0
    or p_break is null or p_break < 0 or p_break > extract(epoch from (p_end - p_start)) / 60 then
    raise exception '시작·종료 시각과 휴게시간을 확인해 주세요.';
  end if;

  if p_day is null then
    if p_enabled is null then raise exception '출석 사용 여부를 선택해 주세요.'; end if;
    if p_enabled then
      insert into private.practicum_attendance_tags(institution_id)
      values (institution) on conflict (institution_id) do nothing;
    end if;
    insert into private.practicum_attendance_settings(cohort_id, active_from, enabled, starts, ends, break_minutes)
    values (p_cohort, case when p_enabled then today end, p_enabled, p_start, p_end, p_break)
    on conflict (cohort_id) do update set enabled = excluded.enabled, starts = excluded.starts,
      ends = excluded.ends, break_minutes = excluded.break_minutes,
      active_from = coalesce(private.practicum_attendance_settings.active_from, excluded.active_from);
  else
    if not exists (select 1 from private.practicum_attendance_plan(p_cohort, p_day)) then
      raise exception '출석을 설정할 실습일을 확인해 주세요.';
    end if;
    insert into private.practicum_attendance_schedule(cohort_id, practice_date, starts, ends, break_minutes)
    values (p_cohort, p_day, p_start, p_end, p_break)
    on conflict (cohort_id, practice_date) do update set starts = excluded.starts,
      ends = excluded.ends, break_minutes = excluded.break_minutes;
  end if;
  return private.practicum_attendance_manage(p_cohort, p_day);
end;
$$;

create function private.practicum_attendance_report(p_cohort uuid, p_person uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  institution text := private.practicum_attendance_manager(p_cohort);
  today date := timezone('Asia/Seoul', statement_timestamp())::date;
  student_name text;
  rows jsonb;
begin
  select p.name into student_name from public.people p where p.id = p_person and p.cohort_id = p_cohort
    and p.institution_id = institution and p.role = 'trainee' and p.status <> 'withdrawn';
  if not found then raise exception '선택한 차수의 실습생을 확인해 주세요.' using errcode = '42501'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'day', d.practice_date, 'starts', to_char(p.starts, 'HH24:MI'), 'ends', to_char(p.ends, 'HH24:MI'),
    'entry', private.practicum_attendance_row(p_cohort, p_person, d.practice_date),
    'minutes', private.practicum_attendance_minutes(p_person, d.practice_date)
  ) order by d.practice_date), '[]'::jsonb) into rows
  from private.practicum_days d
  cross join lateral private.practicum_attendance_plan(p_cohort, d.practice_date) p
  where d.cohort_id = p_cohort and d.practice_date <= today;

  return jsonb_build_object('name', student_name, 'today', today,
    'institution', (select i.name from public.institutions i where i.id = institution), 'rows', rows);
end;
$$;

revoke execute on function private.practicum_attendance_manager(uuid) from public, anon, authenticated;
revoke execute on function private.practicum_attendance_plan(uuid, date) from public, anon, authenticated;
revoke execute on function private.practicum_attendance_row(uuid, uuid, date) from public, anon, authenticated;
revoke execute on function private.practicum_attendance_minutes(uuid, date) from public, anon, authenticated;
revoke execute on function private.practicum_attendance_lock(uuid, uuid, date) from public, anon, authenticated;

create function public.practicum_attendance_status(p_person uuid, p_day date, p_tag uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.practicum_attendance_status(p_person, p_day, p_tag)
$$;
revoke execute on function public.practicum_attendance_status(uuid, date, uuid), private.practicum_attendance_status(uuid, date, uuid) from public, anon, authenticated;
grant execute on function public.practicum_attendance_status(uuid, date, uuid), private.practicum_attendance_status(uuid, date, uuid) to authenticated;

create function public.practicum_attendance_stamp(p_person uuid, p_tag uuid, p_day date, p_kind text) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.practicum_attendance_stamp(p_person, p_tag, p_day, p_kind)
$$;
revoke execute on function public.practicum_attendance_stamp(uuid, uuid, date, text), private.practicum_attendance_stamp(uuid, uuid, date, text) from public, anon, authenticated;
grant execute on function public.practicum_attendance_stamp(uuid, uuid, date, text), private.practicum_attendance_stamp(uuid, uuid, date, text) to authenticated;

create function public.practicum_attendance_adjust(p_person uuid, p_day date, p_revision integer, p_action text, p_start time, p_end time, p_reason text, p_request uuid) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.practicum_attendance_adjust(p_person, p_day, p_revision, p_action, p_start, p_end, p_reason, p_request)
$$;
revoke execute on function public.practicum_attendance_adjust(uuid, date, integer, text, time, time, text, uuid), private.practicum_attendance_adjust(uuid, date, integer, text, time, time, text, uuid) from public, anon, authenticated;
grant execute on function public.practicum_attendance_adjust(uuid, date, integer, text, time, time, text, uuid), private.practicum_attendance_adjust(uuid, date, integer, text, time, time, text, uuid) to authenticated;

create function public.practicum_attendance_manage(p_cohort uuid, p_day date) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.practicum_attendance_manage(p_cohort, p_day)
$$;
revoke execute on function public.practicum_attendance_manage(uuid, date), private.practicum_attendance_manage(uuid, date) from public, anon, authenticated;
grant execute on function public.practicum_attendance_manage(uuid, date), private.practicum_attendance_manage(uuid, date) to authenticated;

create function public.practicum_attendance_save_schedule(p_cohort uuid, p_day date, p_start time, p_end time, p_break integer, p_enabled boolean) returns jsonb
language sql security invoker set search_path = '' as $$
  select private.practicum_attendance_save_schedule(p_cohort, p_day, p_start, p_end, p_break, p_enabled)
$$;
revoke execute on function public.practicum_attendance_save_schedule(uuid, date, time, time, integer, boolean), private.practicum_attendance_save_schedule(uuid, date, time, time, integer, boolean) from public, anon, authenticated;
grant execute on function public.practicum_attendance_save_schedule(uuid, date, time, time, integer, boolean), private.practicum_attendance_save_schedule(uuid, date, time, time, integer, boolean) to authenticated;

create function public.practicum_attendance_report(p_cohort uuid, p_person uuid) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select private.practicum_attendance_report(p_cohort, p_person)
$$;
revoke execute on function public.practicum_attendance_report(uuid, uuid), private.practicum_attendance_report(uuid, uuid) from public, anon, authenticated;
grant execute on function public.practicum_attendance_report(uuid, uuid), private.practicum_attendance_report(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
