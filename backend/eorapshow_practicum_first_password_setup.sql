-- Trainee registration and one-time account setup for email and phone-only contacts.

-- Supabase Auth keeps an internal email identity for accounts that sign in by phone.
create function private.practicum_phone_alias(p_person uuid) returns text
language sql immutable strict set search_path = '' as $$
  select 'trainee-' || p_person::text || '@phone.eorapshow.invalid'
$$;

create function private.practicum_is_phone_alias(p_email text) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(split_part(lower(p_email),'@',2) = 'phone.eorapshow.invalid', false)
$$;

create function private.practicum_check_phone_contact(p_person uuid, p_email text, p_mobile text)
returns void language plpgsql set search_path = '' as $$
declare
  phone text := private.practicum_phone_key(p_mobile);
begin
  if phone is null then return; end if;
  perform pg_advisory_xact_lock(hashtextextended('practicum-roster:' || phone, 0));
  if exists (
    select 1 from private.practicum_members m
    join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id
    where m.person_id is distinct from p_person and m.revoked_at is null and p.role='trainee' and p.status<>'withdrawn'
      and m.mobile is not null and private.practicum_phone_key(m.mobile)=phone
      and m.email is distinct from p_email
      and (private.practicum_is_phone_alias(m.email) or private.practicum_is_phone_alias(p_email))
  ) then
    raise exception '이미 다른 실습생 계정에 연결된 휴대전화입니다. 등록된 연락처를 확인해 주세요.';
  end if;
end;
$$;

revoke execute on function private.practicum_phone_alias(uuid),
  private.practicum_is_phone_alias(text), private.practicum_check_phone_contact(uuid,text,text)
  from public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.practicum_normalize_roster_profile(p_profile jsonb)
 RETURNS TABLE(trainee_name text, recipient text, birth_date date, gender text, mobile text)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare
  birthday text:=nullif(trim(p_profile->>'birth_date'),'');
begin
  if jsonb_typeof(p_profile) is distinct from 'object'
    then raise exception '실습생 기본정보를 확인해 주세요.'; end if;
  trainee_name:=trim(coalesce(p_profile->>'name',''));

  recipient:=nullif(lower(trim(p_profile->>'email')), '');
  if char_length(trainee_name) not between 1 and 80 then raise exception '실습생의 성명을 확인해 주세요.'; end if;
  if recipient is not null and (length(recipient)>254
    or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
    or split_part(recipient,'@',2)='bwyf.or.kr' or private.practicum_is_phone_alias(recipient))
  then raise exception '실습생의 개인·학교 이메일을 확인해 주세요.'; end if;

  if birthday is not null then
    if birthday !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      then raise exception '생년월일은 연-월-일 형식으로 입력해 주세요.'; end if;
    begin
      birth_date:=birthday::date;
    exception when datetime_field_overflow or invalid_datetime_format then
      raise exception '생년월일을 확인해 주세요.';
    end;
    if birth_date>timezone('Asia/Seoul',now())::date
      then raise exception '생년월일은 오늘 이후로 입력할 수 없습니다.'; end if;
  end if;

  gender:=nullif(trim(p_profile->>'gender'),'');
  if gender is not null and gender not in ('male','female','other')
    then raise exception '성별 입력값을 확인해 주세요.'; end if;
  mobile:=nullif(regexp_replace(coalesce(p_profile->>'mobile',''),'[[:space:]().-]','','g'),'');
  if mobile ~ '^1[016789][0-9]{7,8}$' then mobile:='0'||mobile; end if;
  if mobile is not null and mobile !~ '^\+?[0-9]{7,15}$'
    then raise exception '휴대전화 연락처를 확인해 주세요.'; end if;
  if recipient is null and mobile is null then
    raise exception '개인·학교 이메일 또는 휴대전화 번호를 입력해 주세요.';
  end if;
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_register_roster(p_cohort uuid, p_reviewer uuid, p_rows jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  cohort public.cohorts%rowtype;
  entry jsonb;
  person uuid;
  contact record;
  phone text;
  added integer:=0;
  existing integer:=0;
begin
  select * into cohort from public.cohorts
    where id=p_cohort and private.practicum_manager(institution_id) for update;
  if not found then raise exception '명단을 등록할 권한이 없습니다.' using errcode='42501'; end if;
  if p_reviewer is not null and not private.practicum_valid_reviewer(cohort.institution_id,p_reviewer)
    then raise exception '이 차수의 실습지도자를 선택해 주세요.'; end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array'
    then raise exception '이름과 이메일 또는 휴대전화 번호가 있는 명단을 입력해 주세요.'; end if;
  if octet_length(p_rows::text)>240000 then raise exception '등록할 명단이 많습니다. 엑셀 파일을 나누어 등록해 주세요.'; end if;
  if jsonb_array_length(p_rows)=0 then raise exception '등록할 실습생을 입력해 주세요.'; end if;


  -- Lock the supplied phones in a consistent order across concurrent imports.
  for phone in
    select distinct private.practicum_phone_key(value->>'mobile') as key
    from jsonb_array_elements(p_rows)
    where private.practicum_phone_key(value->>'mobile') is not null
    order by key
  loop
    perform pg_advisory_xact_lock(hashtextextended('practicum-roster:' || phone, 0));
  end loop;

  for entry in select value from jsonb_array_elements(p_rows) loop
    select * into contact from private.practicum_normalize_roster_profile(entry);
    if exists(select 1 from private.practicum_members m where m.cohort_id=p_cohort and
      (m.email=contact.recipient or (contact.recipient is null and
       private.practicum_phone_key(m.mobile)=private.practicum_phone_key(contact.mobile)))) then
      existing:=existing+1;
      continue;
    end if;
    insert into public.people(institution_id,cohort_id,name,role,status,created_by)
    values(cohort.institution_id,p_cohort,contact.trainee_name,'trainee','planned',(select auth.uid()))
    returning id into person;
    contact.recipient:=coalesce(contact.recipient, private.practicum_phone_alias(person));
    perform private.practicum_check_phone_contact(person, contact.recipient, contact.mobile);
    insert into private.practicum_members(person_id,cohort_id,email,reviewer_id,birth_date,gender,mobile)
    values(person,p_cohort,contact.recipient,p_reviewer,contact.birth_date,contact.gender,contact.mobile);
    added:=added+1;
  end loop;
  if added>0 then
    perform private.practicum_log('create','practicum_roster',p_cohort::text,cohort.institution_id);
  end if;
  return jsonb_build_object('added',added,'existing',existing);
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_update_roster_profile(p_cohort uuid, p_person uuid, p_reviewer uuid, p_profile jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  org text;
  linked private.practicum_members%rowtype;
  contact record;
begin
  select institution_id into org from public.cohorts
    where id=p_cohort and private.practicum_manager(institution_id) for update;
  if not found then raise exception '이 차수 실습생의 기본정보를 변경할 권한이 없습니다.' using errcode='42501'; end if;
  perform 1 from public.people where id=p_person and cohort_id=p_cohort
    and institution_id=org and role='trainee' and status<>'withdrawn' for update;
  if not found then raise exception '이 차수의 실습생을 선택해 주세요.' using errcode='42501'; end if;

  select * into contact from private.practicum_normalize_roster_profile(p_profile);

  select * into linked from private.practicum_members where person_id=p_person for update;
  contact.recipient:=coalesce(contact.recipient, private.practicum_phone_alias(p_person));
  if linked.person_id is not null and (linked.cohort_id<>p_cohort or
    (linked.email<>contact.recipient and
      (linked.user_id is not null or linked.ticket_hash is not null or linked.revoked_at is not null))
  ) then raise exception '초대되었거나 연결된 실습생의 로그인 연락처를 확인해 주세요.'; end if;
  if exists(select 1 from private.practicum_members where cohort_id=p_cohort and email=contact.recipient and person_id<>p_person)
    then raise exception '이 차수에 이미 등록된 이메일입니다.'; end if;


  perform private.practicum_check_phone_contact(p_person, contact.recipient, contact.mobile);
  if linked.person_id is null then
    if p_reviewer is not null and not private.practicum_valid_reviewer(org,p_reviewer)
      then raise exception '이 차수의 실습지도자를 선택해 주세요.'; end if;
    insert into private.practicum_members(person_id,cohort_id,email,reviewer_id,birth_date,gender,mobile)
    values(p_person,p_cohort,contact.recipient,p_reviewer,contact.birth_date,contact.gender,contact.mobile);
  else
    update private.practicum_members set
      email=contact.recipient,birth_date=contact.birth_date,gender=contact.gender,mobile=contact.mobile
    where person_id=p_person;
  end if;
  update public.people set name=contact.trainee_name,updated_at=now() where id=p_person;
  perform private.practicum_log('update','practicum_roster_profile',p_person::text,org);
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_issue_invite(p_person uuid, p_email text, p_reviewer uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  learner public.people%rowtype;
  linked private.practicum_members%rowtype;
  recipient text := lower(trim(coalesce(p_email, '')));
  linked_user uuid;
  has_password boolean;
  ticket text;
begin
  select p.* into learner from public.people p join public.cohorts c
    on c.id=p.cohort_id and c.institution_id=p.institution_id
    where p.id=p_person and p.role='trainee' and p.status in ('planned','in_progress')
      and private.practicum_manager(c.institution_id)
    for update of c,p;
  if not found then raise exception '초대할 수 있는 실습생이 없습니다.' using errcode='42501'; end if;
  if p_reviewer is not null and not private.practicum_valid_reviewer(learner.institution_id,p_reviewer)
  then raise exception '해당 기관의 활성 지도자 또는 본인 관리자 계정을 선택해 주세요.'; end if;

  select * into linked from private.practicum_members where person_id=p_person for update;
  recipient:=coalesce(nullif(recipient,''), linked.email, '');
  if length(recipient)>254 or recipient !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
      or split_part(recipient,'@',2)='bwyf.or.kr'
      or (private.practicum_is_phone_alias(recipient) and
        (recipient is distinct from linked.email or linked.mobile is null))
  then raise exception '등록된 개인·학교 이메일 또는 휴대전화 번호를 확인해 주세요.'; end if;
  if linked.person_id is not null and
      (linked.cohort_id <> learner.cohort_id or (linked.user_id is not null and linked.email <> recipient)) then
    raise exception '이미 연결된 계정 또는 차수가 다릅니다. 기존 이력을 확인해 주세요.';
  end if;


  perform private.practicum_check_phone_contact(p_person, recipient, linked.mobile);
  select u.id, coalesce(u.encrypted_password,'') <> '' into linked_user, has_password
    from auth.users u where lower(u.email)=recipient and u.deleted_at is null;
  if linked_user is not null and (
    exists(select 1 from public.staff_profiles where user_id=linked_user)
    or not exists(select 1 from private.practicum_members where user_id=linked_user and email=recipient)
  ) then raise exception '이 주소의 기존 계정을 확인해야 합니다.'; end if;

  if linked_user is null then ticket := encode(extensions.gen_random_bytes(32),'hex'); end if;
  insert into private.practicum_members(person_id,cohort_id,email,reviewer_id,user_id,ticket_hash,ticket_expires_at,revoked_at)
  values(p_person,learner.cohort_id,recipient,coalesce(p_reviewer,linked.reviewer_id),linked_user,
    case when ticket is not null then extensions.digest(ticket,'sha256') end,
    case when ticket is not null then now()+interval '10 minutes' end,null)
  on conflict(person_id) do update set
    email=excluded.email, reviewer_id=excluded.reviewer_id, user_id=excluded.user_id,
    ticket_hash=excluded.ticket_hash, ticket_expires_at=excluded.ticket_expires_at, revoked_at=null;
  perform private.practicum_log('issue_invite','practicum_member',p_person::text,learner.institution_id);
  return jsonb_build_object('email',recipient,'existing',linked_user is not null,
    'setup',not coalesce(has_password,false),'ticket',ticket);
end;
$function$;

CREATE OR REPLACE FUNCTION private.practicum_roster_profile(p_cohort uuid, p_person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result jsonb;
begin
  select jsonb_build_object(
    'person_id',p.id,'name',p.name,'email',case when not private.practicum_is_phone_alias(m.email) then m.email end,'birth_date',m.birth_date,'gender',m.gender,'mobile',m.mobile,
    'has_member',m.person_id is not null,
    'email_locked',m.user_id is not null or m.ticket_hash is not null or m.revoked_at is not null
  ) into result
  from public.people p
  join public.cohorts c on c.id=p.cohort_id and c.institution_id=p.institution_id
  left join private.practicum_members m on m.person_id=p.id and m.cohort_id=c.id
  where c.id=p_cohort and p.id=p_person and p.role='trainee' and p.status<>'withdrawn'
    and private.practicum_manager(c.institution_id);
  if not found then raise exception '이 차수 실습생의 기본정보를 조회할 권한이 없습니다.' using errcode='42501'; end if;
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
    'today',timezone('Asia/Seoul',now())::date,
    'roster',(select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'practice_status',p.status,
      'email',case when manager and not private.practicum_is_phone_alias(m.email) then m.email end,
      'mobile',case when manager then m.mobile end,'reviewer_id',m.reviewer_id,
      'reviewer_name',nullif(s.display_name,''),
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
$function$;

notify pgrst, 'reload schema';
