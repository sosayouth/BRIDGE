-- BRIDGE: additive participation module; existing practicum tables are read only.
create table private.bridge_surveys (
 id uuid primary key default gen_random_uuid(),
 institution_id text, cohort_id uuid, title text not null,
 kind text not null check (kind in ('ot','specialty','visit','mid','final','custom')),
 questions jsonb not null, anonymous boolean not null default false,
 status text not null default 'draft' check (status in ('draft','published','closed')),
 opens_at timestamptz, closes_at timestamptz,
 created_at timestamptz not null default now()
);
create table private.bridge_survey_responses (
 survey_id uuid not null references private.bridge_surveys(id),
 person_id uuid not null, institution_id text not null, cohort_id uuid not null,
 answers jsonb not null, submitted_at timestamptz not null default now(),
 primary key(survey_id,person_id)
);
create table private.bridge_suggestions (
 id uuid primary key default gen_random_uuid(),
 actor_id uuid not null, person_id uuid, institution_id text,
 category text not null check(category in ('bug','idea','inconvenience','other')),
 title text not null, body text not null, status text not null default 'received'
 check(status in ('received','reviewing','planned','done','closed')),
 reply text not null default '', created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
alter table private.bridge_surveys enable row level security;
alter table private.bridge_survey_responses enable row level security;
alter table private.bridge_suggestions enable row level security;
revoke all on private.bridge_surveys,private.bridge_survey_responses,private.bridge_suggestions from public,anon,authenticated;
create index bridge_suggestions_actor_idx on private.bridge_suggestions(actor_id);
create index bridge_suggestions_org_idx on private.bridge_suggestions(institution_id);
CREATE OR REPLACE FUNCTION private.bridge_participation(p_action text, p_data jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
 actor uuid:=auth.uid(); role_name text:=private.current_role(); org text:=private.current_institution();
 person uuid:=nullif(p_data->>'person','')::uuid; member public.people%rowtype;
 s private.bridge_surveys%rowtype; item private.bridge_suggestions%rowtype;
 sid uuid:=nullif(p_data->>'id','')::uuid; cohort uuid; target_org text;
 qs jsonb; q jsonb; a jsonb; ans jsonb; opt jsonb; keyname text; typ text;
 n int; total int; stat jsonb; stats jsonb:='[]'; raw jsonb; counts jsonb; avgscore numeric;
 anon_mode boolean; newstatus text;
begin
 if actor is null then raise exception '로그인이 필요합니다.' using errcode='42501'; end if;
 if person is not null then
  if not private.practicum_owner(person,false) then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  select * into member from public.people where id=person;
 end if;
 if p_action='student_list' then
  if person is null then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(sv)||jsonb_build_object('answered',r.person_id is not null,'answers',r.answers,'available',sv.status='published' and (sv.opens_at is null or sv.opens_at<=now()) and (sv.closes_at is null or sv.closes_at>now())) order by sv.created_at desc)
   from private.bridge_surveys sv left join private.bridge_survey_responses r on r.survey_id=sv.id and r.person_id=person
   where sv.status<>'draft' and (sv.institution_id is null or sv.institution_id=member.institution_id) and (sv.cohort_id is null or sv.cohort_id=member.cohort_id)), '[]');
 elsif p_action='submit' then
  if person is null then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  select * into s from private.bridge_surveys where id=sid for share;
  if not found or s.status<>'published' or (s.opens_at is not null and s.opens_at>now()) or (s.closes_at is not null and s.closes_at<=now()) or (s.institution_id is not null and s.institution_id<>member.institution_id) or (s.cohort_id is not null and s.cohort_id<>member.cohort_id) then
   raise exception '현재 참여할 수 없는 설문입니다.' using errcode='42501'; end if;
  ans:=p_data->'answers';
  if jsonb_typeof(ans) is distinct from 'object' or length(ans::text)>40000 then raise exception '응답 형식을 확인해 주세요.'; end if;
  for keyname in select jsonb_object_keys(ans) loop
   if not exists(select 1 from jsonb_array_elements(s.questions) x where x->>'id'=keyname) then raise exception '등록되지 않은 문항입니다.'; end if;
  end loop;
  for q in select * from jsonb_array_elements(s.questions) loop
   a:=ans->(q->>'id'); typ:=q->>'type';
   if a is null or a='null' or a='""' or a='[]' then
    if (q->>'required')::boolean then raise exception '필수 문항을 작성해 주세요.'; end if;
    continue;
   end if;
   if typ='text' then
    if jsonb_typeof(a)<>'string' or length(a#>>'{}')>2000 then raise exception '응답은 2,000자 이내로 작성해 주세요.'; end if;
   elsif typ='scale' then
    if a not in ('1','2','3','4','5') then raise exception '1~5점을 선택해 주세요.'; end if;
   elsif typ='single' then
    if not (q->'options' @> jsonb_build_array(a)) then raise exception '선택 항목을 확인해 주세요.'; end if;
   elsif typ='rank' then
    if jsonb_typeof(a)<>'array' then raise exception '선호 순위를 확인해 주세요.'; end if;
    if jsonb_array_length(a)>3 or not (q->'options' @> a) or (select count(distinct x) from jsonb_array_elements(a) x)<>jsonb_array_length(a) then raise exception '중복 없이 최대 3개를 선택해 주세요.'; end if;
   end if;
  end loop;
  insert into private.bridge_survey_responses(survey_id,person_id,institution_id,cohort_id,answers)
   values(sid,person,member.institution_id,member.cohort_id,ans)
   on conflict(survey_id,person_id) do update set answers=excluded.answers,submitted_at=now();
  return jsonb_build_object('ok',true);
 elsif p_action='staff_list' then
  if role_name is null or role_name not in ('super_admin','foundation_admin','institution_admin') then raise exception '관리 권한이 없습니다.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(sv) order by sv.created_at desc) from private.bridge_surveys sv
   where private.practicum_manager(sv.institution_id)), '[]');
 elsif p_action='save_survey' then
  target_org:=nullif(p_data->>'institution','all'); cohort:=nullif(p_data->>'cohort','')::uuid;
  if not private.practicum_manager(target_org) then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
  if target_org is not null and not exists(select 1 from public.institutions where id=target_org) then raise exception '기관을 확인해 주세요.'; end if;
  if cohort is not null and not exists(select 1 from public.cohorts c where c.id=cohort and c.institution_id=target_org) then raise exception '차수를 확인해 주세요.'; end if;
  if length(trim(coalesce(p_data->>'title',''))) not between 1 and 120 then raise exception '제목을 확인해 주세요.'; end if;
  qs:=p_data->'questions'; anon_mode:=coalesce((p_data->>'anonymous')::boolean,false);
  if jsonb_typeof(qs) is distinct from 'array' then raise exception '문항을 확인해 주세요.'; end if;
  if jsonb_array_length(qs) not between 1 and 20 or length(qs::text)>30000 then raise exception '문항은 1~20개입니다.'; end if;
  for q in select * from jsonb_array_elements(qs) loop
   typ:=q->>'type';
   if coalesce(q->>'id','') !~ '^[a-zA-Z0-9_-]{1,32}$' or length(trim(coalesce(q->>'label',''))) not between 1 and 200 or typ is null or typ not in ('text','scale','single','rank') or jsonb_typeof(q->'required') is distinct from 'boolean' then raise exception '문항 형식을 확인해 주세요.'; end if;
   if typ in ('single','rank') then
    if jsonb_typeof(q->'options') is distinct from 'array' then raise exception '선택지를 입력해 주세요.'; end if;
    if jsonb_array_length(q->'options') not between 2 and 30 or (select count(distinct x) from jsonb_array_elements(q->'options') x)<>jsonb_array_length(q->'options') then raise exception '선택지는 중복 없이 2~30개입니다.'; end if;
    for opt in select * from jsonb_array_elements(q->'options') loop
     if jsonb_typeof(opt)<>'string' or length(trim(opt#>>'{}')) not between 1 and 100 then raise exception '선택지는 100자 이내입니다.'; end if;
    end loop;
   end if;
  end loop;
  if (select count(distinct x->>'id') from jsonb_array_elements(qs) x)<>jsonb_array_length(qs) then raise exception '문항 식별자가 중복되었습니다.'; end if;
  if nullif(p_data->>'opens','')::timestamptz>=nullif(p_data->>'closes','')::timestamptz then raise exception '설문 기간을 확인해 주세요.'; end if;
  if sid is null then
   insert into private.bridge_surveys(institution_id,cohort_id,title,kind,questions,anonymous,opens_at,closes_at)
    values(target_org,cohort,trim(p_data->>'title'),p_data->>'kind',qs,anon_mode,nullif(p_data->>'opens','')::timestamptz,nullif(p_data->>'closes','')::timestamptz) returning id into sid;
  else
   select * into s from private.bridge_surveys where id=sid for update;
   if not found or not private.practicum_manager(s.institution_id) or s.status<>'draft' then raise exception '작성 중인 설문만 수정할 수 있습니다.' using errcode='42501'; end if;
   update private.bridge_surveys set institution_id=target_org,cohort_id=cohort,title=trim(p_data->>'title'),kind=p_data->>'kind',questions=qs,anonymous=anon_mode,opens_at=nullif(p_data->>'opens','')::timestamptz,closes_at=nullif(p_data->>'closes','')::timestamptz where id=sid;
  end if;
  return jsonb_build_object('id',sid);
 elsif p_action in ('publish','close','results') then
  select * into s from private.bridge_surveys where id=sid for update;
  if not found or not private.practicum_manager(s.institution_id) then raise exception '설문 관리 권한이 없습니다.' using errcode='42501'; end if;
  if p_action='publish' then
   if s.status<>'draft' then raise exception '작성 중인 설문만 게시할 수 있습니다.'; end if;
   update private.bridge_surveys set status='published' where id=sid;
   return jsonb_build_object('ok',true);
  elsif p_action='close' then
   if s.status<>'published' then raise exception '게시 중인 설문만 종료할 수 있습니다.'; end if;
   update private.bridge_surveys set status='closed' where id=sid;
   return jsonb_build_object('ok',true);
  end if;
  select count(*) into n from private.bridge_survey_responses where survey_id=sid;
  select count(*) into total from public.people p where p.role='trainee' and p.status<>'withdrawn' and (s.institution_id is null or p.institution_id=s.institution_id) and (s.cohort_id is null or p.cohort_id=s.cohort_id);
  if s.anonymous and (n<5 or s.status<>'closed') then return jsonb_build_object('count',n,'total',total,'suppressed',true); end if;
  for q in select * from jsonb_array_elements(s.questions) loop
   keyname:=q->>'id'; typ:=q->>'type';
   stat:=jsonb_build_object('id',keyname,'label',q->>'label','type',typ);
   if typ='text' and s.anonymous then
    -- Per-question, alphabetically ordered text: no person, timestamp, or cross-question row association.
    select coalesce(jsonb_agg(v order by v),'[]'::jsonb) into counts
    from (select r.answers->>keyname as v from private.bridge_survey_responses r
      where r.survey_id=sid and jsonb_typeof(r.answers->keyname)='string' and length(trim(r.answers->>keyname))>0) t;
    stat:=stat||jsonb_build_object('texts',counts);
   elsif typ='scale' then
    select round(avg((answers->>keyname)::numeric),2) into avgscore from private.bridge_survey_responses where survey_id=sid and answers->keyname in ('1','2','3','4','5');
    stat:=stat||jsonb_build_object('average',avgscore);
    select coalesce(jsonb_agg(jsonb_build_object('option',v,'count',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and r.answers->>keyname=v::text)) order by v),'[]') into counts from generate_series(1,5) v;
    stat:=stat||jsonb_build_object('counts',counts);
   elsif typ in ('single','rank') then
    select coalesce(jsonb_agg(jsonb_build_object('option',v,'count',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and (r.answers->keyname=v or r.answers->keyname @> jsonb_build_array(v))), 'first',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and r.answers->keyname->0=v))),'[]') into counts from jsonb_array_elements(q->'options') v;
    stat:=stat||jsonb_build_object('counts',counts);
   end if;
   stats:=stats||jsonb_build_array(stat);
  end loop;
  if not s.anonymous then
   select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'institution',r.institution_id,'answers',r.answers,'submitted_at',r.submitted_at) order by r.submitted_at),'[]') into raw from private.bridge_survey_responses r left join public.people p on p.id=r.person_id where r.survey_id=sid;
  end if;
  return jsonb_build_object('count',n,'total',total,'stats',stats,'responses',coalesce(raw,'[]'));
 elsif p_action='suggestion_add' then
  if person is null and role_name is null then raise exception '이용 권한이 없습니다.' using errcode='42501'; end if;
  if length(trim(coalesce(p_data->>'title',''))) not between 1 and 120 or length(trim(coalesce(p_data->>'body',''))) not between 1 and 3000 then raise exception '제목과 내용을 확인해 주세요.'; end if;
  insert into private.bridge_suggestions(actor_id,person_id,institution_id,category,title,body) values(actor,person,case when person is not null then member.institution_id else org end,p_data->>'category',trim(p_data->>'title'),trim(p_data->>'body'));
  return jsonb_build_object('ok',true);
 elsif p_action='suggestion_list' then
  if person is null and role_name is null then raise exception '이용 권한이 없습니다.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(v)-'actor_id'-'person_id' order by v.created_at desc)
   from private.bridge_suggestions v where (v.actor_id=actor and v.person_id is not distinct from person) or (person is null and private.practicum_manager(v.institution_id))), '[]');
 elsif p_action='suggestion_update' then
  select * into item from private.bridge_suggestions where id=sid for update;
  if not found or not private.practicum_manager(item.institution_id) then raise exception '관리 권한이 없습니다.' using errcode='42501'; end if;
  newstatus:=p_data->>'status';
  if newstatus is null or newstatus not in ('received','reviewing','planned','done','closed') or length(coalesce(p_data->>'reply',''))>3000 then raise exception '처리 내용을 확인해 주세요.'; end if;
  update private.bridge_suggestions set status=newstatus,reply=coalesce(p_data->>'reply',''),updated_at=now() where id=sid;
  return jsonb_build_object('ok',true);
 end if;
 raise exception '지원하지 않는 기능입니다.';
end $function$
;
revoke all on function private.bridge_participation(text,jsonb) from public,anon,authenticated;
grant execute on function private.bridge_participation(text,jsonb) to authenticated;
create or replace function public.bridge_participation(p_action text,p_data jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path='' as $$ select private.bridge_participation(p_action,p_data) $$;
revoke all on function public.bridge_participation(text,jsonb) from public,anon,authenticated;
grant execute on function public.bridge_participation(text,jsonb) to authenticated;
