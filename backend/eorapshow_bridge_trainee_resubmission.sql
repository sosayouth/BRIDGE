begin;
-- Preserve immutable versions, reviews and existing ownership checks. A draft does not change the latest submitted status.
CREATE OR REPLACE FUNCTION private.practicum_save(p_work uuid, p_revision integer, p_body jsonb, p_file_key text, p_file_name text, p_submit boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w private.practicum_work%rowtype; details record;
begin
  select * into w from private.practicum_work
    where id=p_work and private.practicum_owner(person_id,true) for update;
  if not found then raise exception '본인 실습 기록만 저장할 수 있습니다.' using errcode='42501'; end if;
  if w.status not in ('draft','changes','submitted','reviewed') or p_revision is distinct from w.revision then
    raise exception '다른 화면에서 이 기록이 변경됐습니다. 입력 내용을 복사한 뒤 새로고침해 주세요.' using errcode='40001';
  end if;
  select * into details from private.practicum_context(p_work);
  if p_submit and details.day is not null and details.day>timezone('Asia/Seoul',now())::date then
    raise exception '해당 실습일 전에는 임시저장만 가능합니다.' using errcode='PT422'; end if;
  if p_body is null or jsonb_typeof(p_body)<>'object' or octet_length(p_body::text)>240000 then
    raise exception '본문 입력량을 줄여 주세요.'; end if;
  if exists (select 1 from jsonb_each(p_body) f
    where jsonb_typeof(f.value)<>'string' or length(f.value #>> '{}')>24000
    or (not exists (select 1 from jsonb_array_elements(details.fields) t where t->>'key'=f.key)
       and not (details.day is not null and f.key in ('start_time','end_time','break_minutes'))))
  then raise exception '양식의 입력 항목과 길이를 확인해 주세요.'; end if;
  if details.day is not null then
    -- An older open editor omits time keys. Retain them unless the caller sends new values.
    p_body:=(select coalesce(jsonb_object_agg(f.key,f.value),'{}'::jsonb)
      from jsonb_each(w.draft) f where f.key in ('start_time','end_time','break_minutes')) || p_body;
    if p_submit and (coalesce(p_body->>'start_time','')<>'' or coalesce(p_body->>'end_time','')<>''
      or coalesce(p_body->>'break_minutes','') not in ('','0'))
      and private.practicum_diary_minutes(p_body) is null
    then raise exception '시작·종료 시각과 휴게시간을 확인해 주세요.'; end if;
  end if;
  if p_file_key is not null then
    if details.day is not null or not private.practicum_file_path(w.person_id,w.id,p_file_key)
      or p_file_name is null or length(trim(p_file_name)) not between 1 and 180
      or not exists(select 1 from storage.objects o where o.bucket_id='practicum-submissions' and o.name=p_file_key)
    then raise exception '보고서 PDF 첨부를 확인해 주세요.'; end if;
  else p_file_name:=null;
  end if;
  if p_submit and p_file_key is null and exists(select 1 from jsonb_array_elements(details.fields) t
    where (t->>'required')::boolean and coalesce(p_body->>(t->>'key'),'') !~ '[^[:space:]]')
  then raise exception '필수 항목을 작성한 뒤 제출해 주세요.'; end if;

  if p_submit then
    w.submitted_version:=w.submitted_version+1;
    insert into private.practicum_versions(work_id,version,body,attachment_key,attachment_name,due_at)
      values(p_work,w.submitted_version,p_body,p_file_key,p_file_name,details.due_at);
    perform private.practicum_log('submit','practicum_work',p_work::text,details.institution_id);
  end if;
  update private.practicum_work set draft=p_body,attachment_key=p_file_key,attachment_name=p_file_name,
    revision=w.revision+1,updated_at=now(),submitted_version=w.submitted_version,
    status=case when p_submit then 'submitted' else w.status end where id=p_work;
  return jsonb_build_object('revision',w.revision+1,'version',w.submitted_version,
    'status',case when p_submit then 'submitted' else w.status end,'saved_at',now());
end;
$function$;
CREATE OR REPLACE FUNCTION private.practicum_item(p_work uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w private.practicum_work%rowtype; owner boolean; details jsonb; versions jsonb;
begin
  select * into w from private.practicum_work where id=p_work;
  owner:=private.practicum_owner(w.person_id,false);
  if w.id is null or (not owner and (w.submitted_version=0 or not private.practicum_reviewer(w.person_id)))
  then raise exception '열람할 수 있는 제출물이 없습니다.' using errcode='42501'; end if;
  select to_jsonb(c) into details from private.practicum_context(p_work) c;
  select coalesce(jsonb_agg(jsonb_build_object('number',v.version,'body',v.body,
    'attachment_key',v.attachment_key,'attachment_name',v.attachment_name,
    'submitted_at',v.submitted_at,'due_at',v.due_at,'late',v.submitted_at>v.due_at,

    'minutes',case when w.practice_date is not null then private.practicum_diary_minutes(v.body) end,
    'feedback',r.feedback,'outcome',r.outcome,'reviewed_at',r.reviewed_at) order by v.version desc),'[]'::jsonb)
  into versions from private.practicum_versions v left join private.practicum_reviews r
    on r.work_id=v.work_id and r.version=v.version where v.work_id=p_work;

  return details || jsonb_build_object('id',w.id,'status',w.status,'version',w.submitted_version,
    'can_write',owner and w.status in ('draft','changes') and private.practicum_owner(w.person_id,true),
    'can_revise',owner and w.status in ('submitted','reviewed') and private.practicum_owner(w.person_id,true),
    'can_review',not owner and w.status='submitted', 'versions',versions)
    || case when owner then jsonb_build_object('draft',w.draft,'revision',w.revision,
      'attachment_key',w.attachment_key,'attachment_name',w.attachment_name) else '{}'::jsonb end;
end;
$function$;
CREATE OR REPLACE FUNCTION private.practicum_storage_access(p_name text, p_action text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists (
    select 1 from private.practicum_work w where w.id::text=split_part(p_name,'/',2)
      and private.practicum_file_path(w.person_id,w.id,p_name) and w.assignment_id is not null
      and case p_action
        when 'upload' then w.status in ('draft','changes','submitted','reviewed') and private.practicum_owner(w.person_id,true)
        when 'read' then
          (w.attachment_key=p_name and private.practicum_owner(w.person_id,false))
          or exists(select 1 from private.practicum_versions v where v.work_id=w.id and v.attachment_key=p_name
            and (private.practicum_owner(w.person_id,false) or private.practicum_reviewer(w.person_id)))
        else false end
  )
$function$;
notify pgrst,'reload schema';
commit;
