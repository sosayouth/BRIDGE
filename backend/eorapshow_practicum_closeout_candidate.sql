-- 어랍쇼 실습 마감 행정조치 이력: 배포 전 검증 후보 (운영 Supabase에 적용하지 않음)
-- 사전 조건: public.people/cohorts, private.practicum_manager(), auth.uid().
-- 별도 운영 승인, 기존 스키마 일치 검사 및 롤백 계획 후에만 적용.
begin;

create table private.practicum_closeout_state (
  person_id uuid not null references public.people(id),
  stage text not null check(stage in (
    'discrepancy_reviewed','evaluation_sent','official_registered','certificate_issued'
  )),
  status text not null check(status in ('pending','recorded')),
  revision integer not null check(revision > 0),
  evidence_ref text,
  event_date date,
  note text not null,
  changed_by uuid not null,
  changed_at timestamptz not null default now(),
  primary key(person_id,stage),
  check(status <> 'recorded' or (evidence_ref is not null and event_date is not null))
);
create table private.practicum_closeout_events (
  id bigint generated always as identity primary key,
  person_id uuid not null references public.people(id),
  cohort_id uuid not null references public.cohorts(id),
  stage text not null check(stage in (
    'discrepancy_reviewed','evaluation_sent','official_registered','certificate_issued'
  )),
  status text not null check(status in ('pending','recorded')),
  revision integer not null check(revision > 0),
  evidence_ref text,
  event_date date,
  note text not null,
  actor_user_id uuid not null,
  occurred_at timestamptz not null default now()
);
create index practicum_closeout_events_person_idx
  on private.practicum_closeout_events(person_id,stage,id desc);
alter table private.practicum_closeout_state enable row level security;
alter table private.practicum_closeout_events enable row level security;
revoke all on private.practicum_closeout_state,private.practicum_closeout_events
  from public,anon,authenticated;
revoke all on sequence private.practicum_closeout_events_id_seq from public,anon,authenticated;

-- Read limited to an ACTIVE institution manager in the student's actual institution.
create function private.practicum_closeout_list(p_cohort uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  org text;
begin
  select c.institution_id into org from public.cohorts c where c.id=p_cohort;
  if org is null or not coalesce(private.practicum_manager(org),false) then
    raise exception '마감 이력을 조회할 권한이 없습니다.' using errcode='42501';
  end if;
  return jsonb_build_object(
    'items',(
      select coalesce(jsonb_agg(jsonb_build_object(
        'person_id',s.person_id,'stage',s.stage,'status',s.status,
        'revision',s.revision,'evidence_ref',s.evidence_ref,
        'event_date',s.event_date,'note',s.note,
        'changed_by',s.changed_by,'changed_at',s.changed_at
      ) order by s.person_id,s.stage),'[]'::jsonb)
      from private.practicum_closeout_state s
      join public.people p on p.id=s.person_id
      where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee'
    )
  );
end
$$;

-- Changing a stage is a recorded ADMINISTRATIVE event, not a qualification determination.
-- optimistic revision + per-student row lock prevents lost updates.
create function private.practicum_closeout_record(
  p_person uuid,p_stage text,p_status text,p_expected_revision integer,
  p_evidence_ref text,p_event_date date,p_note text
) returns jsonb language plpgsql security definer set search_path = ''
as $$
declare
  learner record;
  current_revision integer;
  next_revision integer;
  actor uuid := (select auth.uid());
  prior_stage text;
begin
  select p.id,p.cohort_id,p.institution_id,p.status into learner
  from public.people p
  join public.cohorts c on c.id=p.cohort_id and c.institution_id=p.institution_id
  where p.id=p_person and p.role='trainee' and p.status<>'withdrawn'
  for update of p;
  if learner.id is null or actor is null or
    not coalesce(private.practicum_manager(learner.institution_id),false) then
    raise exception '실습 마감기록을 변경할 권한이 없습니다.' using errcode='42501';
  end if;
  if p_stage is null or p_stage not in (
    'discrepancy_reviewed','evaluation_sent','official_registered','certificate_issued'
  ) or p_status is null or p_status not in ('pending','recorded') then
    raise exception '마감 단계 또는 처리상태가 올바르지 않습니다.' using errcode='22023';
  end if;
  if p_expected_revision is null or p_expected_revision<0 then
    raise exception '현재 기록 버전을 확인해야 합니다.' using errcode='PT422';
  end if;
  if p_note is null or length(trim(p_note)) not between 10 and 500 then
    raise exception '담당자 확인 내용은 10~500자로 입력해 주세요.' using errcode='22023';
  end if;
  if p_status='recorded' and (
    p_evidence_ref is null or p_evidence_ref !~ '^[A-Za-z0-9][A-Za-z0-9._-]{5,79}$'
    or p_event_date is null or p_event_date>timezone('Asia/Seoul',now())::date
  ) then
    raise exception '행정처리일과 내부 증빙번호를 확인해 주세요.' using errcode='22023';
  end if;
  if p_status='pending' and (p_evidence_ref is not null or p_event_date is not null) then
    raise exception '재검토 시에는 기존 행정처리일·증빙번호를 수정하지 않습니다.' using errcode='22023';
  end if;

  prior_stage := case p_stage
    when 'evaluation_sent' then 'discrepancy_reviewed'
    when 'official_registered' then 'evaluation_sent'
    when 'certificate_issued' then 'official_registered'
    else null end;
  if p_status='recorded' and prior_stage is not null and not exists (
    select 1 from private.practicum_closeout_state s
    where s.person_id=p_person and s.stage=prior_stage and s.status='recorded'
  ) then
    raise exception '앞 단계가 기록되기 전에는 다음 단계를 완료로 기록할 수 없습니다.'
      using errcode='PT422';
  end if;

  select s.revision into current_revision from private.practicum_closeout_state s
  where s.person_id=p_person and s.stage=p_stage for update;
  if coalesce(current_revision,0)<>p_expected_revision then
    raise exception '다른 담당자가 마감기록을 변경했습니다. 새로고침 후 확인해 주세요.'
      using errcode='PT422';
  end if;
  next_revision:=p_expected_revision+1;
  insert into private.practicum_closeout_state (
    person_id,stage,status,revision,evidence_ref,event_date,note,changed_by
  ) values (
    p_person,p_stage,p_status,next_revision,p_evidence_ref,p_event_date,trim(p_note),actor
  ) on conflict(person_id,stage) do update set
    status=excluded.status,revision=excluded.revision,
    evidence_ref=excluded.evidence_ref,event_date=excluded.event_date,
    note=excluded.note,changed_by=excluded.changed_by,changed_at=now();

  insert into private.practicum_closeout_events(
    person_id,cohort_id,stage,status,revision,evidence_ref,event_date,note,actor_user_id
  ) values (
    p_person,learner.cohort_id,p_stage,p_status,next_revision,
    p_evidence_ref,p_event_date,trim(p_note),actor
  );
  return jsonb_build_object(
    'person_id',p_person,'stage',p_stage,'status',p_status,'revision',next_revision,
    'evidence_ref',p_evidence_ref,'event_date',p_event_date
  );
end
$$;

create function private.practicum_closeout_history(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  org text;
begin
  select p.institution_id into org from public.people p
  join public.cohorts c on c.id=p.cohort_id and c.institution_id=p.institution_id
  where p.id=p_person and p.role='trainee';
  if org is null or not coalesce(private.practicum_manager(org),false) then
    raise exception '마감 이력을 조회할 권한이 없습니다.' using errcode='42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',e.id,'stage',e.stage,'status',e.status,'revision',e.revision,
      'evidence_ref',e.evidence_ref,'event_date',e.event_date,'note',e.note,
      'actor_user_id',e.actor_user_id,'occurred_at',e.occurred_at
    ) order by e.id desc)
    from (select * from private.practicum_closeout_events
      where person_id=p_person order by id desc limit 100) e
  ),'[]'::jsonb);
end
$$;

-- Exposed thin wrappers run as invoker and preserve the private function authorization.
create function public.practicum_closeout_list(p_cohort uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.practicum_closeout_list(p_cohort) $$;
create function public.practicum_closeout_record(
  p_person uuid,p_stage text,p_status text,p_expected_revision integer,
  p_evidence_ref text,p_event_date date,p_note text
) returns jsonb language sql security invoker set search_path = ''
as $$ select private.practicum_closeout_record(
  p_person,p_stage,p_status,p_expected_revision,p_evidence_ref,p_event_date,p_note) $$;
create function public.practicum_closeout_history(p_person uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select private.practicum_closeout_history(p_person) $$;

revoke execute on function
  private.practicum_closeout_list(uuid),
  private.practicum_closeout_record(uuid,text,text,integer,text,date,text),
  private.practicum_closeout_history(uuid),
  public.practicum_closeout_list(uuid),
  public.practicum_closeout_record(uuid,text,text,integer,text,date,text),
  public.practicum_closeout_history(uuid)
from public,anon,authenticated;
grant execute on function
  private.practicum_closeout_list(uuid),
  private.practicum_closeout_record(uuid,text,text,integer,text,date,text),
  private.practicum_closeout_history(uuid),
  public.practicum_closeout_list(uuid),
  public.practicum_closeout_record(uuid,text,text,integer,text,date,text),
  public.practicum_closeout_history(uuid)
to authenticated;

notify pgrst,'reload schema';
commit;
