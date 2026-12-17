-- Preserve the current primary reviewer, add optional co-reviewer assignments.
-- Never expose membership rows through the API. All authorisation uses the existing scoped reviewer helper.
create table if not exists private.practicum_co_reviewers (
  person_id uuid not null references private.practicum_members(person_id) on delete cascade,
  reviewer_id uuid not null references public.staff_profiles(user_id) on delete cascade,
  primary key(person_id,reviewer_id)
);
alter table private.practicum_co_reviewers enable row level security;
revoke all on private.practicum_co_reviewers from public,anon,authenticated,service_role;
create index if not exists practicum_co_reviewers_staff_idx on private.practicum_co_reviewers(reviewer_id);

-- Legacy primary changes remain compatible; removal of primary revokes all co-reviewers.
create or replace function private.practicum_sync_co_reviewers()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if new.reviewer_id is distinct from old.reviewer_id then
    delete from private.practicum_co_reviewers where person_id=new.person_id
      and (new.reviewer_id is null or reviewer_id=new.reviewer_id);
  end if;
  return new;
end $$;
revoke all on function private.practicum_sync_co_reviewers() from public,anon,authenticated,service_role;
drop trigger if exists practicum_sync_co_reviewers on private.practicum_members;
create trigger practicum_sync_co_reviewers after update of reviewer_id on private.practicum_members
for each row execute function private.practicum_sync_co_reviewers();

CREATE OR REPLACE FUNCTION private.practicum_reviewer(p_person uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from private.practicum_members m
    join public.cohorts c on c.id = m.cohort_id
    join public.people p on p.id=m.person_id and p.cohort_id=c.id and p.institution_id=c.institution_id
      and p.role='trainee' and p.status<>'withdrawn'
    join public.staff_profiles s on s.user_id = (select auth.uid())
    where m.person_id = p_person and (m.reviewer_id=s.user_id or exists(select 1 from private.practicum_co_reviewers a where a.person_id=m.person_id and a.reviewer_id=s.user_id))
      and m.revoked_at is null and s.status = 'active'
      and (s.role in ('super_admin','foundation_admin')
        or (s.institution_id=c.institution_id and s.role in ('instructor','institution_admin')))
  )
$function$
;

-- Compare the current primary and current set to avoid silently overwriting a concurrent edit.
create or replace function private.practicum_assign_co_reviewers_checked(
  p_cohort uuid,p_person uuid,p_reviewers uuid[],p_expected_primary uuid,p_expected_reviewers uuid[]
) returns void language plpgsql security definer set search_path='' as $$
declare org text; primary_id uuid; current_ids uuid[]; requested_ids uuid[]; expected_ids uuid[];
begin
  select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id) for update;
  if not found then raise exception '공동 지도자를 지정할 권한이 없습니다.' using errcode='42501'; end if;
  select m.reviewer_id into primary_id from private.practicum_members m
    join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id
    where m.person_id=p_person and m.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn'
    for update of m,p;
  if not found then raise exception '등록된 실습생을 확인해 주세요.' using errcode='42501'; end if;
  if p_reviewers is null or p_expected_reviewers is null or cardinality(p_reviewers)>9 or cardinality(p_expected_reviewers)>9
    or array_position(p_reviewers,null) is not null or array_position(p_expected_reviewers,null) is not null
    then raise exception '공동 지도자 목록을 확인해 주세요.'; end if;
  select coalesce(array_agg(a.reviewer_id order by a.reviewer_id),'{}'::uuid[]) into current_ids
    from private.practicum_co_reviewers a where a.person_id=p_person;
  select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) into expected_ids from unnest(p_expected_reviewers) id;
  select coalesce(array_agg(distinct id order by id),'{}'::uuid[]) into requested_ids from unnest(p_reviewers) id;
  if cardinality(requested_ids)<>cardinality(p_reviewers) or cardinality(expected_ids)<>cardinality(p_expected_reviewers) then
    raise exception '같은 지도자를 중복 지정할 수 없습니다.';
  end if;
  if primary_id is distinct from p_expected_primary or current_ids is distinct from expected_ids then
    raise exception '지도자 배정이 변경되었습니다. 최신 명단을 확인해 주세요.' using errcode='PT409';
  end if;
  if cardinality(requested_ids)>0 and (primary_id is null or primary_id=any(requested_ids)) then
    raise exception '주지도자와 공동 지도자를 구분해 지정해 주세요.';
  end if;
  if exists(select 1 from unnest(requested_ids) i where not(i=any(current_ids)) and not private.practicum_valid_reviewer(org,i)) then
    raise exception '해당 기관의 활성 지도자를 선택해 주세요.' using errcode='42501';
  end if;
  if requested_ids=current_ids then return; end if;
  delete from private.practicum_co_reviewers where person_id=p_person and not(reviewer_id=any(requested_ids));
  insert into private.practicum_co_reviewers(person_id,reviewer_id)
    select p_person,id from unnest(requested_ids) id on conflict do nothing;
  perform private.practicum_log('update','practicum_reviewer',p_person::text,org);
end $$;
create or replace function public.practicum_assign_co_reviewers_checked(
  p_cohort uuid,p_person uuid,p_reviewers uuid[],p_expected_primary uuid,p_expected_reviewers uuid[]
) returns void language sql security invoker set search_path='' as $$
  select private.practicum_assign_co_reviewers_checked(p_cohort,p_person,p_reviewers,p_expected_primary,p_expected_reviewers)
$$;
revoke all on function private.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[]),
  public.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[]) from public,anon,authenticated,service_role;
grant execute on function private.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[]),
  public.practicum_assign_co_reviewers_checked(uuid,uuid,uuid[],uuid,uuid[]) to authenticated;

CREATE OR REPLACE FUNCTION private.practicum_board(p_cohort uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org text; manager boolean;
begin
  select institution_id into org from public.cohorts where id=p_cohort;
  manager:=private.practicum_manager(org);
  if org is null or (not manager and not exists(
    select 1 from private.practicum_members m where m.cohort_id=p_cohort and private.practicum_reviewer(m.person_id)
  )) then raise exception '이 차수에서 조회할 수 있는 배정 내역이 없습니다.' using errcode='42501'; end if;

  return jsonb_build_object(
    'can_manage',manager,
    'multi_reviewer_enabled',true,
    'today',timezone('Asia/Seoul',now())::date,
    'roster',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'practice_status',p.status,
      'email',case when manager and not private.practicum_is_phone_alias(m.email) then m.email end,
      'mobile',case when manager then m.mobile end,'reviewer_id',m.reviewer_id,
      'reviewer_name',nullif(s.display_name,''),
      'co_reviewers',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('id',a.reviewer_id,'label',coalesce(nullif(cs.display_name,''),cs.email,'기존 공동 지도자')) order by a.reviewer_id),'[]'::jsonb) from private.practicum_co_reviewers a join public.staff_profiles cs on cs.user_id=a.reviewer_id where a.person_id=m.person_id) else '[]'::jsonb end,
      'account',case when m.revoked_at is not null then 'revoked' when u.email_confirmed_at is not null and lower(u.email)=m.email
        and nullif(u.encrypted_password,'') is not null then 'active' when m.ticket_hash is not null or m.user_id is not null then 'invited'
        when m.email is not null then 'registered' else 'unlinked' end)
      order by p.name),'[]'::jsonb)
      from public.people p left join private.practicum_members m on m.person_id=p.id and m.cohort_id=p_cohort
      left join public.staff_profiles s on s.user_id=m.reviewer_id left join auth.users u on u.id=m.user_id
      where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn'
        and (manager or private.practicum_reviewer(p.id))),
    'reviewers',case when manager then (select coalesce(jsonb_agg(jsonb_build_object(
      'id',s.user_id,'label',coalesce(nullif(s.display_name,''),s.email)) order by coalesce(nullif(s.display_name,''),s.email)),'[]'::jsonb)
      from public.staff_profiles s where s.status='active' and
        ((s.institution_id=org and s.role in ('institution_admin','instructor'))
          or (s.user_id=(select auth.uid()) and s.role in ('super_admin','foundation_admin'))))
      else '[]'::jsonb end,
    'templates',case when manager then (select jsonb_agg(jsonb_build_object('code',f.code,'title',f.title) order by
      array_position(array['institution','community','policy','plan','midterm','final'],f.code))
      from private.practicum_templates f where f.code<>'diary') else '[]'::jsonb end,
    'days',case when manager then (select coalesce(jsonb_agg(jsonb_build_object(
      'day',d.practice_date,'due_at',d.due_at,'cancelled',d.cancelled) order by d.practice_date),'[]'::jsonb)
      from private.practicum_days d where d.cohort_id=p_cohort) else '[]'::jsonb end,
    'diary_deadline',case when manager then coalesce(
      (select jsonb_build_object('delay_days',d.delay_days,'cutoff',d.cutoff)
       from private.practicum_diary_deadlines d where d.cohort_id=p_cohort),
      jsonb_build_object('delay_days',7,'cutoff',time '18:00')) end,
    'assignments',case when manager then (
      select coalesce(jsonb_agg(jsonb_build_object('assignment_id',a.id,'title',f.title,
        'due_at',a.due_at,'person_name',p.name,'individual',a.person_id is not null)
        order by a.due_at,f.title,p.name),'[]'::jsonb)
      from private.practicum_assignments a
      join private.practicum_templates f on f.code=a.template_code
      left join public.people p on p.id=a.person_id
      where a.cohort_id=p_cohort) else '[]'::jsonb end,
    'items',private.practicum_items(p_cohort,null));
end;
$function$
;

