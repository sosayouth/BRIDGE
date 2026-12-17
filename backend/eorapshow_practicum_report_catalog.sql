-- BRIDGE only: additive institution catalog, immutable versions, no existing records deleted.
begin;
alter table private.practicum_templates add column institution_id text references public.institutions(id),
  add column family_code text;
alter table private.practicum_assignments add column excluded boolean not null default false;
create table private.practicum_report_catalog (
  institution_id text not null references public.institutions(id),
  family text not null,
  template_code text not null references private.practicum_templates(code),
  enabled boolean not null default true,
  sort_order integer not null check(sort_order between 1 and 10000),
  revision integer not null default 1 check(revision>0),
  primary key(institution_id,family)
);
alter table private.practicum_report_catalog enable row level security;
revoke all on private.practicum_report_catalog from public, anon, authenticated;
create function private.practicum_report_list(p_org text)
returns table(family text,code text,title text,fields jsonb,enabled boolean,sort_order integer,revision integer,is_default boolean)
language sql stable set search_path='' as $$
  select f.code,coalesce(c.template_code,f.code),v.title,v.fields,coalesce(c.enabled,true),
    coalesce(c.sort_order,coalesce(array_position(array['institution','community','policy','plan','midterm','final'],f.code),100)*10),
    coalesce(c.revision,0),true
  from private.practicum_templates f
  left join private.practicum_report_catalog c on c.institution_id=p_org and c.family=f.code
  join private.practicum_templates v on v.code=coalesce(c.template_code,f.code)
  where f.institution_id is null and f.code<>'diary'
  union all
  select c.family,v.code,v.title,v.fields,c.enabled,c.sort_order,c.revision,false
  from private.practicum_report_catalog c join private.practicum_templates v on v.code=c.template_code
  where c.institution_id=p_org and v.institution_id=p_org
    and not exists(select 1 from private.practicum_templates f where f.code=c.family and f.institution_id is null)
$$;
revoke all on function private.practicum_report_list(text) from public,anon,authenticated;
create function private.practicum_report_manage(p_cohort uuid,p_action text,p_family text,p_expected integer,p_title text,p_fields jsonb,p_position integer)
returns void language plpgsql security definer set search_path='' as $$
declare org text; old record; new_code text; new_family text; new_pos integer; new_enabled boolean;
begin
  select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id);
  if not found then raise exception '보고서 양식 관리 권한이 없습니다.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bridge-report:'||org,0));
  if p_action not in ('add','edit','exclude','restore','reorder') or p_action is null then raise exception '지원하지 않는 작업입니다.'; end if;
  if p_action='add' then
    if (select count(*) from private.practicum_report_list(org))>=100 then raise exception '양식은 최대 100개입니다.'; end if;
    new_family:='custom_'||replace(gen_random_uuid()::text,'-','');
    new_pos:=coalesce((select max(sort_order)+10 from private.practicum_report_list(org)),10);
    new_enabled:=true;
  else
    select * into old from private.practicum_report_list(org) where family=p_family;
    if not found or old.revision is distinct from p_expected then raise exception '양식이 변경되었습니다. 새로고침 후 다시 시도해 주세요.' using errcode='40001'; end if;
    new_family:=old.family; new_code:=old.code; new_pos:=old.sort_order; new_enabled:=old.enabled;
  end if;
  if p_action in ('add','edit') then
    if p_title is null or length(trim(p_title)) not between 1 and 120 or jsonb_typeof(p_fields) is distinct from 'array' then raise exception '제목과 작성 항목을 확인해 주세요.'; end if;
    if jsonb_array_length(p_fields) not between 1 and 20 or exists(
      select 1 from jsonb_array_elements(p_fields) x where jsonb_typeof(x) is distinct from 'object'
        or coalesce(x->>'key','') !~ '^[a-z][a-z0-9_]{0,39}$' or length(trim(coalesce(x->>'label',''))) not between 1 and 120
        or jsonb_typeof(x->'required') is distinct from 'boolean'
    ) or (select count(distinct x->>'key') from jsonb_array_elements(p_fields) x)<>jsonb_array_length(p_fields)
    then raise exception '작성 항목은 1~20개의 고유 항목이어야 합니다.'; end if;
    new_code:='report_'||replace(gen_random_uuid()::text,'-','');
    insert into private.practicum_templates(code,title,fields,institution_id,family_code)
    values(new_code,trim(p_title),(select jsonb_agg(jsonb_build_object('key',x->>'key','label',trim(x->>'label'),'required',x->'required') order by n) from jsonb_array_elements(p_fields) with ordinality as j(x,n)),org,new_family);
  elsif p_action='exclude' then new_enabled:=false;
  elsif p_action='restore' then
    new_enabled:=true;
    if old.is_default then new_code:=old.family; end if;
  elsif p_action='reorder' then
    if p_position is null or p_position not between 1 and 10000 then raise exception '순서를 확인해 주세요.'; end if;
    new_pos:=p_position;
  end if;
  insert into private.practicum_report_catalog(institution_id,family,template_code,enabled,sort_order)
    values(org,new_family,new_code,new_enabled,new_pos)
    on conflict(institution_id,family) do update set template_code=excluded.template_code,enabled=excluded.enabled,
      sort_order=excluded.sort_order,revision=practicum_report_catalog.revision+1;
  perform private.practicum_log(p_action,'practicum_report_catalog',new_family,org);
end
$$;
create function public.practicum_report_manage(p_cohort uuid,p_action text,p_family text,p_expected integer,p_title text,p_fields jsonb,p_position integer)
returns void language sql set search_path='' as $$ select private.practicum_report_manage(p_cohort,p_action,p_family,p_expected,p_title,p_fields,p_position) $$;
revoke all on function private.practicum_report_manage(uuid,text,text,integer,text,jsonb,integer),public.practicum_report_manage(uuid,text,text,integer,text,jsonb,integer) from public,anon,authenticated;
grant execute on function private.practicum_report_manage(uuid,text,text,integer,text,jsonb,integer),public.practicum_report_manage(uuid,text,text,integer,text,jsonb,integer) to authenticated;
create function private.practicum_report_assignment_edit(p_cohort uuid,p_assignment uuid,p_due timestamptz,p_note text,p_excluded boolean,p_expected_due timestamptz,p_expected_note text,p_expected_excluded boolean)
returns void language plpgsql security definer set search_path='' as $$
declare org text; old private.practicum_assignments%rowtype;
begin
  select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id);
  if not found then raise exception '보고서 배정 권한이 없습니다.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bridge-report:'||org,0));
  select * into old from private.practicum_assignments where id=p_assignment and cohort_id=p_cohort for update;
  if not found then raise exception '이 차수의 보고서가 아닙니다.' using errcode='42501'; end if;
  if old.due_at is distinct from p_expected_due or old.instructions is distinct from p_expected_note or old.excluded is distinct from p_expected_excluded then raise exception '다른 변경이 저장되었습니다. 다시 불러와 주세요.' using errcode='40001'; end if;
  if p_due is null or p_excluded is null or length(coalesce(p_note,''))>2000 then raise exception '제출기한과 작성 안내를 확인해 주세요.'; end if;
  if p_excluded and exists(select 1 from private.practicum_work w where w.assignment_id=old.id) then raise exception '작성 기록이 있는 배정은 이력 보존을 위해 제외할 수 없습니다.'; end if;
  update private.practicum_assignments set due_at=p_due,instructions=trim(coalesce(p_note,'')),excluded=p_excluded where id=old.id;
  perform private.practicum_log('edit','practicum_report',old.id::text,org);
end
$$;
create function public.practicum_report_assignment_edit(p_cohort uuid,p_assignment uuid,p_due timestamptz,p_note text,p_excluded boolean,p_expected_due timestamptz,p_expected_note text,p_expected_excluded boolean)
returns void language sql set search_path='' as $$ select private.practicum_report_assignment_edit(p_cohort,p_assignment,p_due,p_note,p_excluded,p_expected_due,p_expected_note,p_expected_excluded) $$;
revoke all on function private.practicum_report_assignment_edit(uuid,uuid,timestamptz,text,boolean,timestamptz,text,boolean),public.practicum_report_assignment_edit(uuid,uuid,timestamptz,text,boolean,timestamptz,text,boolean) from public,anon,authenticated;
grant execute on function private.practicum_report_assignment_edit(uuid,uuid,timestamptz,text,boolean,timestamptz,text,boolean),public.practicum_report_assignment_edit(uuid,uuid,timestamptz,text,boolean,timestamptz,text,boolean) to authenticated;
CREATE OR REPLACE FUNCTION private.practicum_assign(p_cohort uuid, p_template text, p_person uuid, p_due timestamp with time zone, p_note text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org text; result uuid; logical_family text;
begin
  select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id);
  if not found then raise exception '보고서 배정 권한이 없습니다.' using errcode='42501'; end if;
  perform pg_advisory_xact_lock(hashtextextended('bridge-report:'||org,0));
  select family into logical_family from private.practicum_report_list(org) where code=p_template and enabled;
  if logical_family is null
     or p_due is null or length(coalesce(p_note,''))>2000
     or (p_person is not null and not exists(select 1 from public.people where id=p_person and
           cohort_id=p_cohort and institution_id=org and role='trainee' and status<>'withdrawn'))
  then raise exception '보고서 양식, 실습생, 제출기한을 확인해 주세요.'; end if;
  select a.id into result from private.practicum_assignments a join private.practicum_templates f on f.code=a.template_code
    where a.cohort_id=p_cohort and a.person_id is not distinct from p_person and coalesce(f.family_code,f.code)=logical_family
    order by a.id limit 1 for update of a;
  if found then
    update private.practicum_assignments a set due_at=p_due,instructions=trim(coalesce(p_note,'')),excluded=false,
      template_code=case when exists(select 1 from private.practicum_work w where w.assignment_id=a.id) then a.template_code else p_template end
    where a.id=result;
  else
    insert into private.practicum_assignments(cohort_id,template_code,person_id,due_at,instructions)
    values(p_cohort,p_template,p_person,p_due,trim(coalesce(p_note,''))) returning id into result;
  end if;
  perform private.practicum_log('assign','practicum_report',result::text,org);
  return result;
end;
$function$;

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
    'templates',case when manager then (select coalesce(jsonb_agg(jsonb_build_object('code',f.code,'title',f.title) order by f.sort_order,f.family),'[]'::jsonb) from private.practicum_report_list(org) f where f.enabled) else '[]'::jsonb end,
    'report_catalog',case when manager then (select coalesce(jsonb_agg(to_jsonb(f) order by f.sort_order,f.family),'[]'::jsonb) from private.practicum_report_list(org) f) else '[]'::jsonb end,
    'days',case when manager then (select coalesce(jsonb_agg(jsonb_build_object(
      'day',d.practice_date,'due_at',d.due_at,'cancelled',d.cancelled) order by d.practice_date),'[]'::jsonb)
      from private.practicum_days d where d.cohort_id=p_cohort) else '[]'::jsonb end,
    'diary_deadline',case when manager then coalesce(
      (select jsonb_build_object('delay_days',d.delay_days,'cutoff',d.cutoff)
       from private.practicum_diary_deadlines d where d.cohort_id=p_cohort),
      jsonb_build_object('delay_days',7,'cutoff',time '18:00')) end,
    'assignments',case when manager then (
      select coalesce(jsonb_agg(jsonb_build_object('assignment_id',a.id,'title',f.title,
        'due_at',a.due_at,'person_name',p.name,'individual',a.person_id is not null,'instructions',a.instructions,'excluded',a.excluded,'has_work',exists(select 1 from private.practicum_work w where w.assignment_id=a.id))
        order by a.due_at,f.title,p.name),'[]'::jsonb)
      from private.practicum_assignments a
      join private.practicum_templates f on f.code=a.template_code
      left join public.people p on p.id=a.person_id
      where a.cohort_id=p_cohort) else '[]'::jsonb end,
    'items',private.practicum_items(p_cohort,null));
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_items(p_cohort uuid, p_learner uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  with learners as (
    select p.id, p.name from public.people p join public.cohorts c
      on c.id=p.cohort_id and c.institution_id=p.institution_id
    where c.id=p_cohort and p.role='trainee' and p.status<>'withdrawn'
      and ((p_learner is not null and p.id=p_learner and private.practicum_owner(p.id,false))
        or (p_learner is null and
          (private.practicum_manager(c.institution_id) or private.practicum_reviewer(p.id))))
  ), tasks as (
    select l.id as person_id, l.name as person_name, d.practice_date as day, null::uuid as assignment_id,
      'diary' as template, d.due_at, '' as instructions, false as individual
    from learners l join private.practicum_days d on d.cohort_id=p_cohort and not d.cancelled
    union all
    select l.id, l.name, null::date, a.id, a.template_code, a.due_at, a.instructions, a.person_id is not null
    from learners l join private.practicum_assignments a
      on a.cohort_id=p_cohort and not a.excluded and (a.person_id is null or a.person_id=l.id)
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'person_id',t.person_id, 'person_name',t.person_name, 'day',t.day, 'assignment_id',t.assignment_id,
    'template',t.template, 'title',f.title, 'due_at',t.due_at, 'instructions',t.instructions, 'individual',t.individual,
    'work_id',w.id, 'status',coalesce(w.status,'missing'), 'version',coalesce(w.submitted_version,0),

    'submitted_at',v.submitted_at, 'late',v.submitted_at>v.due_at,
    'minutes',case when t.day is not null and v.version is not null then private.practicum_diary_minutes(v.body) end,
    'can_review',case when p_learner is null and w.submitted_version>0 then private.practicum_reviewer(t.person_id) else false end
  ) order by t.due_at,t.person_name,t.template,t.individual),'[]'::jsonb)
  from tasks t join private.practicum_templates f on f.code=t.template
  left join private.practicum_work w on w.person_id=t.person_id and
    (w.practice_date=t.day or w.assignment_id=t.assignment_id)
  left join private.practicum_versions v on v.work_id=w.id and v.version=w.submitted_version
$function$;

CREATE OR REPLACE FUNCTION private.practicum_open(p_person uuid, p_day date, p_assignment uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cohort uuid; work_id uuid;
begin
  select m.cohort_id into cohort from private.practicum_members m
    where m.person_id=p_person and private.practicum_owner(p_person,true)
    for share of m;
  if not found then raise exception '본인 실습 기록만 작성할 수 있습니다.' using errcode='42501'; end if;
  if num_nonnulls(p_day,p_assignment)<>1 then raise exception '작성할 실습일 또는 보고서를 선택해 주세요.'; end if;
  if p_day is not null then
    perform 1 from private.practicum_days d where d.cohort_id=cohort and d.practice_date=p_day
      and not d.cancelled for share of d;
    if not found then raise exception '등록되어 있고 취소되지 않은 실습일을 선택해 주세요.'; end if;
  else
    perform 1 from private.practicum_assignments a where a.id=p_assignment and a.cohort_id=cohort
      and not a.excluded and (a.person_id is null or a.person_id=p_person) for share of a;
    if not found then raise exception '본인에게 배정된 보고서를 선택해 주세요.' using errcode='42501'; end if;
  end if;
  insert into private.practicum_work(person_id,practice_date,assignment_id) values(p_person,p_day,p_assignment)
    on conflict do nothing;
  select id into work_id from private.practicum_work w where w.person_id=p_person and
    (w.practice_date=p_day or w.assignment_id=p_assignment);
  return private.practicum_item(work_id);
end;
$function$;
notify pgrst, 'reload schema';
commit;

