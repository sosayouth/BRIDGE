-- Survey operations phase 3/4. Additive, private tables, existing manager gate preserved.
ALTER TABLE private.bridge_surveys ADD COLUMN IF NOT EXISTS target_institutions text[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS target_cohorts uuid[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS allow_revision boolean NOT NULL DEFAULT true,
 ADD COLUMN IF NOT EXISTS archived_at timestamptz, ADD COLUMN IF NOT EXISTS deleted_at timestamptz;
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
 anon_mode boolean; newstatus text; scale_max int; rank_max int; template_mode boolean; survey_description text; target_orgs text[]; target_rounds uuid[]; revision_allowed boolean; missing jsonb; answered int;
begin
 if actor is null then raise exception '로그인이 필요합니다.' using errcode='42501'; end if;
 if person is not null then
  if not private.practicum_owner(person,false) then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  select * into member from public.people where id=person;
 end if;
 if p_action='student_list' then
  if person is null then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(sv)||jsonb_build_object('answered',r.person_id is not null,'answers',r.answers,'available',sv.status='published' and (sv.allow_revision or r.person_id is null) and (sv.opens_at is null or sv.opens_at<=now()) and (sv.closes_at is null or sv.closes_at>now())) order by sv.created_at desc)
   from private.bridge_surveys sv left join private.bridge_survey_responses r on r.survey_id=sv.id and r.person_id=person
   where not sv.is_template and sv.deleted_at is null and sv.status<>'draft' and (sv.institution_id is null or sv.institution_id=member.institution_id) and (sv.cohort_id is null or sv.cohort_id=member.cohort_id) and (cardinality(sv.target_institutions)=0 or member.institution_id=any(sv.target_institutions)) and (cardinality(sv.target_cohorts)=0 or member.cohort_id=any(sv.target_cohorts))), '[]');
 elsif p_action='submit' then
  if person is null then raise exception '실습생 권한이 없습니다.' using errcode='42501'; end if;
  select * into s from private.bridge_surveys where id=sid for share;
  if not found or s.is_template or s.deleted_at is not null or s.status<>'published' or (s.opens_at is not null and s.opens_at>now()) or (s.closes_at is not null and s.closes_at<=now()) or not ((s.institution_id is null or s.institution_id=member.institution_id) and (s.cohort_id is null or s.cohort_id=member.cohort_id) and (cardinality(s.target_institutions)=0 or member.institution_id=any(s.target_institutions)) and (cardinality(s.target_cohorts)=0 or member.cohort_id=any(s.target_cohorts))) then
   raise exception '현재 참여할 수 없는 설문입니다.' using errcode='42501'; end if;
  ans:=p_data->'answers';
  if jsonb_typeof(ans) is distinct from 'object' or length(ans::text)>100000 then raise exception '응답 형식을 확인해 주세요.'; end if;
  for keyname in select jsonb_object_keys(ans) loop
   if not exists(select 1 from jsonb_array_elements(s.questions) x where x->>'id'=keyname and x->>'type'<>'section') then raise exception '등록되지 않은 문항입니다.'; end if;
  end loop;
  for q in select * from jsonb_array_elements(s.questions) loop
   a:=ans->(q->>'id'); typ:=q->>'type';
   if typ='section' then continue; end if;
   if a is null or a='null' or a='""' or a='[]' then
    if (q->>'required')::boolean then raise exception '필수 문항을 작성해 주세요.'; end if;
    continue;
   end if;
   if typ in ('text','short') then
    if jsonb_typeof(a) is distinct from 'string' or length(a#>>'{}')>(case when typ='short' then 300 else 2000 end) then raise exception '응답 길이를 확인해 주세요.'; end if;
    if (q->>'required')::boolean and length(trim(a#>>'{}'))=0 then raise exception '필수 문항을 작성해 주세요.'; end if;
   elsif typ='scale' then
    scale_max:=coalesce((q->>'scale_max')::int,5);
    if jsonb_typeof(a) is distinct from 'number' or not exists(select 1 from generate_series(1,scale_max) v where to_jsonb(v)=a) then raise exception '척도 범위를 확인해 주세요.'; end if;
   elsif typ='single' then
    if not (q->'options' @> jsonb_build_array(a)) then raise exception '선택 항목을 확인해 주세요.'; end if;
   elsif typ in ('rank','multi') then
    if jsonb_typeof(a) is distinct from 'array' then raise exception '선택 형식을 확인해 주세요.'; end if;
    rank_max:=case when typ='rank' then coalesce((q->>'rank_max')::int,3) else jsonb_array_length(q->'options') end;
    if jsonb_array_length(a)>rank_max or not (q->'options' @> a) or (select count(distinct x) from jsonb_array_elements(a) x)<>jsonb_array_length(a) then raise exception '선택 개수와 중복 여부를 확인해 주세요.'; end if;
   end if;
  end loop;
  insert into private.bridge_survey_responses(survey_id,person_id,institution_id,cohort_id,answers)
   values(sid,person,member.institution_id,member.cohort_id,ans)
   on conflict(survey_id,person_id) do update set answers=excluded.answers,submitted_at=now() where s.allow_revision;
  if not found then raise exception '이 설문은 제출 후 응답 수정이 제한됩니다.'; end if;
  return jsonb_build_object('ok',true);
 elsif p_action='staff_list' then
  if role_name is null or role_name not in ('super_admin','foundation_admin','institution_admin') then raise exception '관리 권한이 없습니다.' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(to_jsonb(sv)||jsonb_build_object('response_count',(select count(*) from private.bridge_survey_responses rr where rr.survey_id=sv.id),'target_count',(select count(*) from public.people pp where pp.role='trainee' and pp.status<>'withdrawn' and (sv.institution_id is null or sv.institution_id=pp.institution_id) and (sv.cohort_id is null or sv.cohort_id=pp.cohort_id) and (cardinality(sv.target_institutions)=0 or pp.institution_id=any(sv.target_institutions)) and (cardinality(sv.target_cohorts)=0 or pp.cohort_id=any(sv.target_cohorts)))) order by sv.created_at desc) from private.bridge_surveys sv
   where private.practicum_manager(sv.institution_id)), '[]');
 elsif p_action='save_survey' then
  target_org:=nullif(p_data->>'institution','all'); cohort:=nullif(p_data->>'cohort','')::uuid;
  if not private.practicum_manager(target_org) then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
  if target_org is not null and not exists(select 1 from public.institutions where id=target_org) then raise exception '기관을 확인해 주세요.'; end if;
  if cohort is not null and not exists(select 1 from public.cohorts c where c.id=cohort and c.institution_id=target_org) then raise exception '차수를 확인해 주세요.'; end if;
  if jsonb_typeof(coalesce(p_data->'target_institutions','[]'::jsonb))<>'array' or jsonb_typeof(coalesce(p_data->'target_cohorts','[]'::jsonb))<>'array' then raise exception '설문 대상 형식을 확인해 주세요.'; end if;
  target_orgs:=array(select distinct jsonb_array_elements_text(coalesce(p_data->'target_institutions','[]'::jsonb)));
  target_rounds:=array(select distinct jsonb_array_elements_text(coalesce(p_data->'target_cohorts','[]'::jsonb))::uuid);
  if cardinality(target_orgs)>30 or cardinality(target_rounds)>100 then raise exception '대상 기관·차수 선택 개수를 확인해 주세요.'; end if;
  if exists(select 1 from unnest(target_orgs) x where (target_org is not null and x<>target_org) or not exists(select 1 from public.institutions i where i.id=x and i.is_active)) then raise exception '선택한 기관의 관리 권한 또는 상태를 확인해 주세요.' using errcode='42501'; end if;
  if exists(select 1 from unnest(target_rounds) x where not exists(select 1 from public.cohorts c where c.id=x and (target_org is null or c.institution_id=target_org) and (cardinality(target_orgs)=0 or c.institution_id=any(target_orgs)))) then raise exception '선택 차수는 대상 기관에 속해야 합니다.' using errcode='42501'; end if;
  if cardinality(target_rounds)>0 then cohort:=null; end if;
  revision_allowed:=coalesce((p_data->>'allow_revision')::boolean,true);
  if length(trim(coalesce(p_data->>'title',''))) not between 1 and 120 then raise exception '제목을 확인해 주세요.'; end if;
  qs:=p_data->'questions'; anon_mode:=coalesce((p_data->>'anonymous')::boolean,false);
  survey_description:=trim(coalesce(p_data->>'description','')); template_mode:=coalesce((p_data->>'is_template')::boolean,false);
  if length(survey_description)>2000 then raise exception '설문 안내는 2,000자 이내입니다.'; end if;
  if template_mode then cohort:=null; target_orgs:='{}';target_rounds:='{}'; end if;
  if jsonb_typeof(qs) is distinct from 'array' then raise exception '문항을 확인해 주세요.'; end if;
  if jsonb_array_length(qs) not between 1 and 40 or length(qs::text)>80000 then raise exception '문항은 구역 포함 1~40개입니다.'; end if;
  for q in select * from jsonb_array_elements(qs) loop
   typ:=q->>'type';
   if coalesce(q->>'id','') !~ '^[a-zA-Z0-9_-]{1,32}$' or length(trim(coalesce(q->>'label',''))) not between 1 and 200 or typ is null or typ not in ('text','short','scale','single','rank','multi','section') or jsonb_typeof(q->'required') is distinct from 'boolean' then raise exception '문항 형식을 확인해 주세요.'; end if;
   if length(coalesce(q->>'description',''))>1000 then raise exception '문항 설명은 1,000자 이내입니다.'; end if;
   if typ='section' and (q->>'required')::boolean then raise exception '구역은 필수 응답으로 설정할 수 없습니다.'; end if;
   if typ='scale' and (coalesce(q->>'scale_max','5') not in ('3','5','7','10') or length(coalesce(q->>'min_label',''))>60 or length(coalesce(q->>'max_label',''))>60) then raise exception '척도 설정을 확인해 주세요.'; end if;
   if typ='rank' and coalesce(q->>'rank_max','3') !~ '^(10|[1-9])$' then raise exception '선호 순위는 1~10개입니다.'; end if;
   if typ in ('single','rank','multi') then
    if jsonb_typeof(q->'options') is distinct from 'array' then raise exception '선택지를 입력해 주세요.'; end if;
    if jsonb_array_length(q->'options') not between 2 and 30 or (select count(distinct x) from jsonb_array_elements(q->'options') x)<>jsonb_array_length(q->'options') then raise exception '선택지는 중복 없이 2~30개입니다.'; end if;
    for opt in select * from jsonb_array_elements(q->'options') loop
     if jsonb_typeof(opt)<>'string' or length(trim(opt#>>'{}')) not between 1 and 100 then raise exception '선택지는 100자 이내입니다.'; end if;
    end loop;
   end if;
  end loop;
  if not exists(select 1 from jsonb_array_elements(qs) x where x->>'type'<>'section') then raise exception '응답 문항을 하나 이상 추가해 주세요.'; end if;
  if (select count(distinct x->>'id') from jsonb_array_elements(qs) x)<>jsonb_array_length(qs) then raise exception '문항 식별자가 중복되었습니다.'; end if;
  if nullif(p_data->>'opens','')::timestamptz>=nullif(p_data->>'closes','')::timestamptz then raise exception '설문 기간을 확인해 주세요.'; end if;
  if sid is null then
   insert into private.bridge_surveys(institution_id,cohort_id,title,kind,questions,anonymous,description,is_template,target_institutions,target_cohorts,allow_revision,opens_at,closes_at)
    values(target_org,cohort,trim(p_data->>'title'),p_data->>'kind',qs,anon_mode,survey_description,template_mode,target_orgs,target_rounds,revision_allowed,nullif(p_data->>'opens','')::timestamptz,nullif(p_data->>'closes','')::timestamptz) returning id into sid;
  else
   select * into s from private.bridge_surveys where id=sid for update;
   if not found or not private.practicum_manager(s.institution_id) or s.status<>'draft' or s.deleted_at is not null then raise exception '작성 중인 설문만 수정할 수 있습니다.' using errcode='42501'; end if;
   update private.bridge_surveys set institution_id=target_org,cohort_id=cohort,title=trim(p_data->>'title'),kind=p_data->>'kind',questions=qs,anonymous=anon_mode,description=survey_description,is_template=template_mode,target_institutions=target_orgs,target_cohorts=target_rounds,allow_revision=revision_allowed,opens_at=nullif(p_data->>'opens','')::timestamptz,closes_at=nullif(p_data->>'closes','')::timestamptz where id=sid;
  end if;
  return jsonb_build_object('id',sid);
 elsif p_action in ('publish','close','results','archive','unarchive','delete_draft','restore_draft') then
  select * into s from private.bridge_surveys where id=sid for update;
  if not found or not private.practicum_manager(s.institution_id) then raise exception '설문 관리 권한이 없습니다.' using errcode='42501'; end if;
  if p_action='delete_draft' then
   if s.status<>'draft' or s.deleted_at is not null or exists(select 1 from private.bridge_survey_responses where survey_id=sid) then raise exception '응답이 없는 초안만 삭제할 수 있습니다.'; end if;
   update private.bridge_surveys set deleted_at=now() where id=sid; return jsonb_build_object('ok',true);
  elsif p_action='restore_draft' then
   if s.status<>'draft' or s.deleted_at is null then raise exception '휴지통에 있는 초안만 복구할 수 있습니다.'; end if;
   update private.bridge_surveys set deleted_at=null where id=sid; return jsonb_build_object('ok',true);
  elsif p_action='archive' then
   if s.status<>'closed' or s.deleted_at is not null then raise exception '종료 설문만 보관할 수 있습니다.'; end if;
   update private.bridge_surveys set archived_at=now() where id=sid; return jsonb_build_object('ok',true);
  elsif p_action='unarchive' then
   if s.status<>'closed' or s.archived_at is null then raise exception '보관된 설문만 복구할 수 있습니다.'; end if;
   update private.bridge_surveys set archived_at=null where id=sid; return jsonb_build_object('ok',true);
  end if;
  if s.deleted_at is not null then raise exception '휴지통의 설문입니다.'; end if;
  if p_action='publish' then
   if s.status<>'draft' or s.is_template then raise exception '작성 중인 일반 설문만 게시할 수 있습니다.'; end if;
   update private.bridge_surveys set status='published' where id=sid;
   return jsonb_build_object('ok',true);
  elsif p_action='close' then
   if s.status<>'published' then raise exception '게시 중인 설문만 종료할 수 있습니다.'; end if;
   update private.bridge_surveys set status='closed' where id=sid;
   return jsonb_build_object('ok',true);
  end if;
  select count(*) into n from private.bridge_survey_responses where survey_id=sid;
  select count(*) into total from public.people p where p.role='trainee' and p.status<>'withdrawn' and (s.institution_id is null or s.institution_id=p.institution_id) and (s.cohort_id is null or s.cohort_id=p.cohort_id) and (cardinality(s.target_institutions)=0 or p.institution_id=any(s.target_institutions)) and (cardinality(s.target_cohorts)=0 or p.cohort_id=any(s.target_cohorts));
  if s.anonymous and (n<5 or s.status<>'closed') then return jsonb_build_object('count',n,'total',total,'suppressed',true); end if;
  for q in select * from jsonb_array_elements(s.questions) loop
   keyname:=q->>'id'; typ:=q->>'type';
   if typ='section' then continue; end if;
   select count(*) into answered from private.bridge_survey_responses rr where rr.survey_id=sid and rr.answers->keyname is not null and rr.answers->keyname not in ('null','""','[]');
   stat:=jsonb_build_object('id',keyname,'label',q->>'label','type',typ,'answered',answered);
   if typ in ('text','short') and s.anonymous then
    -- Per-question, alphabetically ordered text: no person, timestamp, or cross-question row association.
    select coalesce(jsonb_agg(v order by v),'[]'::jsonb) into counts
    from (select r.answers->>keyname as v from private.bridge_survey_responses r
      where r.survey_id=sid and jsonb_typeof(r.answers->keyname)='string' and length(trim(r.answers->>keyname))>0) t;
    stat:=stat||jsonb_build_object('texts',counts);
   elsif typ='scale' then
    scale_max:=coalesce((q->>'scale_max')::int,5);
    select round(avg((answers->>keyname)::numeric),2) into avgscore from private.bridge_survey_responses where survey_id=sid and jsonb_typeof(answers->keyname)='number';
    stat:=stat||jsonb_build_object('average',avgscore,'scale_max',scale_max);
    select coalesce(jsonb_agg(jsonb_build_object('option',v,'count',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and r.answers->>keyname=v::text)) order by v),'[]') into counts from generate_series(1,scale_max) v;
    stat:=stat||jsonb_build_object('counts',counts);
   elsif typ in ('single','rank','multi') then
    rank_max:=case when typ='rank' then least(coalesce((q->>'rank_max')::int,3),jsonb_array_length(q->'options')) else 0 end;
    select coalesce(jsonb_agg(jsonb_build_object('option',v,'count',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and (r.answers->keyname=v or r.answers->keyname @> jsonb_build_array(v))), 'first',(select count(*) from private.bridge_survey_responses r where r.survey_id=sid and r.answers->keyname->0=v),'rank_counts',(select coalesce(jsonb_agg((select count(*) from private.bridge_survey_responses r where r.survey_id=sid and r.answers->keyname->pos=v) order by pos),'[]') from generate_series(0,rank_max-1) pos))),'[]') into counts from jsonb_array_elements(q->'options') v;
    stat:=stat||jsonb_build_object('counts',counts,'rank_max',rank_max);
   end if;
   stats:=stats||jsonb_build_array(stat);
  end loop;
  if not s.anonymous then
   select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'institution',r.institution_id,'answers',r.answers,'submitted_at',r.submitted_at) order by r.submitted_at),'[]') into raw from private.bridge_survey_responses r left join public.people p on p.id=r.person_id where r.survey_id=sid;
   select coalesce(jsonb_agg(jsonb_build_object('name',p.name,'institution',p.institution_id) order by p.name),'[]') into missing from public.people p where p.role='trainee' and p.status<>'withdrawn' and (s.institution_id is null or s.institution_id=p.institution_id) and (s.cohort_id is null or s.cohort_id=p.cohort_id) and (cardinality(s.target_institutions)=0 or p.institution_id=any(s.target_institutions)) and (cardinality(s.target_cohorts)=0 or p.cohort_id=any(s.target_cohorts)) and not exists(select 1 from private.bridge_survey_responses rr where rr.survey_id=sid and rr.person_id=p.id);
  end if;
  return jsonb_build_object('count',n,'total',total,'stats',stats,'responses',coalesce(raw,'[]'))||case when s.anonymous then '{}'::jsonb else jsonb_build_object('missing',coalesce(missing,'[]')) end;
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