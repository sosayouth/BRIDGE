begin;
create table private.bridge_review_reopen_history(
 id bigint generated always as identity primary key,work_id uuid not null, version integer not null,
 previous_review jsonb not null, corrected_by uuid not null, reason text not null,
 corrected_at timestamptz not null default clock_timestamp()
);
alter table private.bridge_review_reopen_history enable row level security;
revoke all on private.bridge_review_reopen_history from public,anon,authenticated;
create function private.bridge_review_reopen(p_work uuid,p_version integer,p_expected timestamptz,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare w private.practicum_work%rowtype; r private.practicum_reviews%rowtype; org text;
begin
 select * into w from private.practicum_work where id=p_work and private.practicum_reviewer(person_id) for update;
 if not found then raise exception '배정된 지도자만 검토를 정정할 수 있습니다.' using errcode='42501';end if;
 if w.status<>'reviewed' or w.submitted_version is distinct from p_version then raise exception '검토 완료 상태가 변경되었습니다.' using errcode='40001';end if;
 select institution_id into org from public.people where id=w.person_id and status in ('planned','in_progress') for update;
 if not found then raise exception '종료 또는 중단된 실습생은 검토를 재개할 수 없습니다.';end if;
 select * into r from private.practicum_reviews where work_id=p_work and version=p_version for update;
 if not found or r.reviewed_at is distinct from p_expected then raise exception '검토 기록이 변경되었습니다.' using errcode='40001';end if;
 if length(trim(coalesce(p_reason,''))) not between 1 and 500 then raise exception '정정 사유를 500자 이내로 입력하세요.';end if;
 insert into private.bridge_review_reopen_history(work_id,version,previous_review,corrected_by,reason)
 values(p_work,p_version,to_jsonb(r),auth.uid(),trim(p_reason));
 -- Only the current review slot is reopened; the immutable submission and original review are preserved.
 delete from private.practicum_reviews where work_id=p_work and version=p_version;
 update private.practicum_work set status='submitted',revision=revision+1,updated_at=now() where id=p_work;
 perform private.practicum_log('reopen_review','practicum_work',p_work::text,org);
end $$;
create function private.bridge_review_history(p_work uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not exists(select 1 from private.practicum_work where id=p_work and private.practicum_reviewer(person_id)) then raise exception '배정된 지도자만 정정 이력을 열람할 수 있습니다.' using errcode='42501';end if;
 return (select coalesce(jsonb_agg(to_jsonb(h) order by corrected_at desc),'[]'::jsonb) from
 (select version,previous_review,reason,corrected_at from private.bridge_review_reopen_history where work_id=p_work order by corrected_at desc limit 100)h);
end $$;
create function public.bridge_review_reopen(p_work uuid,p_version integer,p_expected timestamptz,p_reason text) returns void language sql security invoker set search_path='' as $$select private.bridge_review_reopen(p_work,p_version,p_expected,p_reason)$$;
create function public.bridge_review_history(p_work uuid) returns jsonb language sql security invoker set search_path='' as $$select private.bridge_review_history(p_work)$$;
revoke all on function public.bridge_review_reopen(uuid,integer,timestamptz,text),private.bridge_review_reopen(uuid,integer,timestamptz,text),public.bridge_review_history(uuid),private.bridge_review_history(uuid) from public,anon,authenticated;
grant execute on function public.bridge_review_reopen(uuid,integer,timestamptz,text),private.bridge_review_reopen(uuid,integer,timestamptz,text),public.bridge_review_history(uuid),private.bridge_review_history(uuid) to authenticated;
CREATE OR REPLACE FUNCTION private.practicum_set_days(p_cohort uuid, p_dates date[], p_time time without time zone, p_cancel boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cohort public.cohorts%rowtype;
  deadline private.practicum_diary_deadlines%rowtype;
begin
  select * into cohort from public.cohorts where id=p_cohort and private.practicum_manager(institution_id) for update;
  if not found then raise exception '실습일 변경 권한이 없습니다.' using errcode='42501'; end if;
  if cardinality(p_dates) is null or cardinality(p_dates) not between 1 and 150
     or exists(select 1 from unnest(p_dates) as day(d) where d is null or
       (cohort.start_date is not null and d < cohort.start_date) or
       (cohort.end_date is not null and d > cohort.end_date))
  then raise exception '차수 기간에 해당하는 실습일을 입력해 주세요.'; end if;
  perform 1 from private.practicum_days where cohort_id=p_cohort and practice_date=any(p_dates) for update;
  if p_cancel then
    if exists(select 1 from private.practicum_attendance a where a.cohort_id=p_cohort and a.practice_date=any(p_dates))
       or exists(select 1 from private.practicum_attendance_corrections a where a.cohort_id=p_cohort and a.practice_date=any(p_dates))
    then raise exception '출결 또는 출결 정정 이력이 있는 날짜는 취소할 수 없습니다.'; end if;
    if exists(select 1 from private.practicum_work w join private.practicum_members m on m.person_id=w.person_id
      where m.cohort_id=p_cohort and w.practice_date=any(p_dates))
    then raise exception '작성 이력이 있는 날짜는 취소할 수 없습니다.'; end if;
    update private.practicum_days set cancelled=true where cohort_id=p_cohort and practice_date=any(p_dates);
  else
    select * into deadline from private.practicum_diary_deadlines where cohort_id=p_cohort;
    insert into private.practicum_days(cohort_id,practice_date,due_at)
    select p_cohort,d,((d+coalesce(deadline.delay_days,7))+coalesce(deadline.cutoff,p_time,time '18:00')) at time zone 'Asia/Seoul' from (select distinct unnest(p_dates) as d) days
    on conflict(cohort_id,practice_date) do update set due_at=excluded.due_at,cancelled=false;
  end if;
  perform private.practicum_log('update','practicum_days',p_cohort::text,cohort.institution_id);
end;
$function$;

notify pgrst,'reload schema';
commit;