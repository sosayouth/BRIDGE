-- Separate field-test ledger; never writes operational attendance, schedules, or diary records.
create table if not exists private.practicum_attendance_test (
  person_id uuid primary key references public.people(id) on delete cascade,
  enabled boolean not null default true,
  practice_date date,
  checked_in timestamptz,
  checked_out timestamptz,
  checkin_institution_id text references public.institutions(id),
  checkout_institution_id text references public.institutions(id)
);
alter table private.practicum_attendance_test enable row level security;
revoke all on private.practicum_attendance_test from public, anon, authenticated;

-- Enable specific test accounts privately via an authorized administrator; no default accounts.

create or replace function private.practicum_attendance_test_status(p_person uuid,p_tag uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  v_day date:=timezone('Asia/Seoul',statement_timestamp())::date;
  rec private.practicum_attendance_test;
  site text;
begin
  if not private.practicum_owner(p_person,false) then
    raise exception '본인 점검 기록만 조회할 수 있습니다.' using errcode='42501';
  end if;
  select * into rec from private.practicum_attendance_test where person_id=p_person and enabled;
  if not found then return null; end if;
  select i.name into site from private.practicum_attendance_tags t
    join public.institutions i on i.id=t.institution_id where t.tag=p_tag;
  return jsonb_build_object(
    'test_mode',true,'configured',true,'available',true,'enabled',true,'scheduled_day',true,
    'day',v_day,'is_today',true,'matched_tag',site is not null,'tag_institution',site,
    'can_record',private.practicum_owner(p_person,true),
    'can_check',site is not null and private.practicum_owner(p_person,true),
    'can_request',false,'starts',null,'ends',null,'break_minutes',0,
    'entry',jsonb_build_object('history','[]'::jsonb,'revision',0,
      'start_time',case when rec.practice_date=v_day then to_char(rec.checked_in at time zone 'Asia/Seoul','HH24:MI:SS') end,
      'end_time',case when rec.practice_date=v_day then to_char(rec.checked_out at time zone 'Asia/Seoul','HH24:MI:SS') end,
      'checkin_institution',case when rec.practice_date=v_day then (select i.name from public.institutions i where i.id=rec.checkin_institution_id) end,
      'checkout_institution',case when rec.practice_date=v_day then (select i.name from public.institutions i where i.id=rec.checkout_institution_id) end));
end $$;

create or replace function private.practicum_attendance_test_stamp(p_person uuid,p_tag uuid,p_day date,p_kind text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_now timestamptz:=statement_timestamp();
  v_day date:=timezone('Asia/Seoul',v_now)::date;
  rec private.practicum_attendance_test;
  site text;
begin
  if not private.practicum_owner(p_person,true) then raise exception '본인 점검 기록만 저장할 수 있습니다.' using errcode='42501'; end if;
  select * into rec from private.practicum_attendance_test where person_id=p_person and enabled for update;
  if not found then raise exception '점검 모드 권한이 없습니다.' using errcode='42501'; end if;
  if p_day is distinct from v_day or p_kind is null or p_kind not in ('in','out') then raise exception '오늘 날짜와 입실·퇴실 구분을 확인해 주세요.'; end if;
  select institution_id into site from private.practicum_attendance_tags where tag=p_tag;
  if not found then raise exception '등록된 실습기관 NFC 태그 또는 QR을 사용해 주세요.' using errcode='42501'; end if;
  if rec.practice_date is distinct from v_day then
    update private.practicum_attendance_test set practice_date=v_day,checked_in=null,checked_out=null,
      checkin_institution_id=null,checkout_institution_id=null where person_id=p_person returning * into rec;
  end if;
  if p_kind='in' and rec.checked_in is null then
    update private.practicum_attendance_test set checked_in=v_now,checkin_institution_id=site where person_id=p_person;
  elsif p_kind='out' and rec.checked_out is null then
    if rec.checked_in is null then raise exception '점검 입실을 먼저 기록해 주세요.'; end if;
    if v_now < rec.checked_in then raise exception '입실 시각을 확인해 주세요.'; end if;
    update private.practicum_attendance_test set checked_out=v_now,checkout_institution_id=site where person_id=p_person;
  end if;
  return private.practicum_attendance_test_status(p_person,p_tag);
end $$;

create or replace function private.practicum_attendance_test_reset(p_person uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not private.practicum_owner(p_person,true) then raise exception '본인 점검 기록만 초기화할 수 있습니다.' using errcode='42501'; end if;
  update private.practicum_attendance_test set practice_date=null,checked_in=null,checked_out=null,
    checkin_institution_id=null,checkout_institution_id=null where person_id=p_person and enabled;
  if not found then raise exception '점검 모드 권한이 없습니다.' using errcode='42501'; end if;
  return private.practicum_attendance_test_status(p_person,null);
end $$;

create or replace function public.practicum_attendance_test_status(p_person uuid,p_tag uuid) returns jsonb
language sql stable set search_path='' as $$ select private.practicum_attendance_test_status(p_person,p_tag) $$;
create or replace function public.practicum_attendance_test_stamp(p_person uuid,p_tag uuid,p_day date,p_kind text) returns jsonb
language sql set search_path='' as $$ select private.practicum_attendance_test_stamp(p_person,p_tag,p_day,p_kind) $$;
create or replace function public.practicum_attendance_test_reset(p_person uuid) returns jsonb
language sql set search_path='' as $$ select private.practicum_attendance_test_reset(p_person) $$;
revoke execute on function private.practicum_attendance_test_status(uuid,uuid), private.practicum_attendance_test_stamp(uuid,uuid,date,text), private.practicum_attendance_test_reset(uuid),
  public.practicum_attendance_test_status(uuid,uuid),public.practicum_attendance_test_stamp(uuid,uuid,date,text),public.practicum_attendance_test_reset(uuid) from public,anon,authenticated;
grant execute on function private.practicum_attendance_test_status(uuid,uuid), private.practicum_attendance_test_stamp(uuid,uuid,date,text), private.practicum_attendance_test_reset(uuid),
  public.practicum_attendance_test_status(uuid,uuid),public.practicum_attendance_test_stamp(uuid,uuid,date,text),public.practicum_attendance_test_reset(uuid) to authenticated;
notify pgrst,'reload schema';
