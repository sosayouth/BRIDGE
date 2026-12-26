CREATE OR REPLACE FUNCTION private.bridge_training_target_preview(p_person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare m private.practicum_members%rowtype; login_id text;
begin
 if (select auth.uid()) is null or not exists(
   select 1 from public.staff_profiles s join public.people p on p.id=p_person
   where s.user_id=(select auth.uid()) and s.status='active'
     and (s.role='super_admin' or (s.role='institution_admin' and s.institution_id=p.institution_id))
 ) then raise exception '본인 기관의 점검 계정만 초기화할 수 있습니다.' using errcode='42501'; end if;
 select x.* into m from private.practicum_members x join public.people p on p.id=x.person_id and p.cohort_id=x.cohort_id
 join public.cohorts c on c.id=x.cohort_id and c.institution_id=p.institution_id
 where x.person_id=p_person and p.role='trainee' and
 (split_part(x.email,'@',1),x.cohort_id,x.person_id) in (
 ('bwyf11','f00a01f5-2706-4523-a5bf-78662b317bc2'::uuid,'0900b817-f316-487d-aec0-f2503c70eac3'::uuid),
 ('bwyf22','3c51cbcc-2fb9-497f-8a79-f160acf3b1c4'::uuid,'5f218be5-a436-4965-a9fd-ae648a2c375c'::uuid),
 ('bwyf33','2852f304-4cc0-4427-8916-6861d4e55ce5'::uuid,'06a429c1-77d9-497c-8b72-8d7be3f81ab7'::uuid),
 ('bwyf44','f38b4264-bdc4-4b40-9459-48a4d67feb71'::uuid,'d79c9301-a29f-4960-a5f7-4c56428c4ce0'::uuid),
 ('bwyf55','7fd670db-a477-4102-9ed8-933bd271c61c'::uuid,'13c039ce-ef24-458a-8ee2-a730c0682cc8'::uuid))
 and split_part(x.email,'@',2)='training.eorapshow.invalid'
 and p.name='점검용 실습생 ('||split_part(x.email,'@',1)||')';
 if not found then raise exception '지정된 점검용 실습생이 아닙니다.' using errcode='42501'; end if;
 login_id:=split_part(m.email,'@',1);
 return jsonb_build_object('login_id',login_id,'person_id',m.person_id,'cohort_id',m.cohort_id,
 'access_stopped',m.revoked_at is not null,
 'auth_linked',m.user_id is not null,
 'auth_memberships',(select count(*) from private.practicum_members x where x.user_id=m.user_id),
 'staff_account',exists(select 1 from public.staff_profiles s where s.user_id=m.user_id),
 'documents',(select count(*) from private.practicum_work w where w.person_id=m.person_id),
 'submissions',(select count(*) from private.practicum_versions v join private.practicum_work w on w.id=v.work_id where w.person_id=m.person_id),
 'reviews',(select count(*) from private.practicum_reviews r join private.practicum_work w on w.id=r.work_id where w.person_id=m.person_id),
 'individual_assignments',(select count(*) from private.practicum_assignments a where a.person_id=m.person_id),
 'attendance',(select count(*) from private.practicum_attendance a where a.person_id=m.person_id),
 'corrections',(select count(*) from private.practicum_attendance_corrections a where a.person_id=m.person_id),
 'files',(select count(*) from storage.objects o where o.bucket_id='practicum-submissions' and split_part(o.name,'/',1)=m.person_id::text),
 'preview_only',true);
end $function$
;
revoke all on function private.bridge_training_target_preview(uuid) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION private.bridge_training_reset_preview(p_person uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare base jsonb; signature text;
begin
 base:=private.bridge_training_target_preview(p_person);
 if coalesce((base->>'staff_account')::boolean,false) or (base->>'auth_memberships')::int>1 then
   raise exception '직원 또는 여러 실습에 연결된 계정은 초기화할 수 없습니다.' using errcode='42501';
 end if;
 select md5(coalesce(string_agg(x.val, E'\n' order by x.val),'')) into signature from (
   select 'w:'||to_jsonb(w)::text val from private.practicum_work w where w.person_id=p_person
   union all select 'v:'||to_jsonb(v)::text from private.practicum_versions v join private.practicum_work w on w.id=v.work_id where w.person_id=p_person
   union all select 'r:'||to_jsonb(r)::text from private.practicum_reviews r join private.practicum_work w on w.id=r.work_id where w.person_id=p_person
   union all select 'h:'||to_jsonb(h)::text from private.bridge_review_reopen_history h join private.practicum_work w on w.id=h.work_id where w.person_id=p_person
   union all select 'a:'||to_jsonb(a)::text from private.practicum_attendance a where a.person_id=p_person
   union all select 'c:'||to_jsonb(c)::text from private.practicum_attendance_corrections c where c.person_id=p_person
   union all select 't:'||to_jsonb(t)::text from private.practicum_attendance_test t where t.person_id=p_person
   union all select 's:'||to_jsonb(s)::text from private.bridge_survey_responses s where s.person_id=p_person
   union all select 'g:'||to_jsonb(g)::text from private.bridge_suggestions g where g.person_id=p_person
   union all select 'f:'||o.name from storage.objects o where o.bucket_id='practicum-submissions' and split_part(o.name,'/',1)=p_person::text
 ) x;
 return jsonb_build_object('person_id',p_person,'cohort_id',base->>'cohort_id','login_id',base->>'login_id',
  'documents',base->'documents','submissions',base->'submissions','reviews',base->'reviews',
  'attendance',base->'attendance','corrections',base->'corrections','files',base->'files',
  'surveys',(select count(*) from private.bridge_survey_responses where person_id=p_person),
  'suggestions',(select count(*) from private.bridge_suggestions where person_id=p_person),
  'attendance_test',(select count(*) from private.practicum_attendance_test where person_id=p_person),
  'signature',signature);
end $function$
;
CREATE OR REPLACE FUNCTION private.bridge_training_reset(p_person uuid, p_expected jsonb, p_confirmation text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor uuid:=(select auth.uid()); sess text:=(select auth.jwt()->>'session_id'); impact jsonb; org text;
begin
 if actor is null or coalesce(private.current_role(),'') not in ('super_admin','institution_admin')
    or sess is null or sess !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then raise exception '관리자 로그인이 필요합니다.' using errcode='42501'; end if;
 if not exists(select 1 from auth.sessions s where s.id=sess::uuid and s.user_id=actor
   and (s.not_after is null or s.not_after>now()))
 then raise exception '로그인 세션을 다시 확인해 주세요.' using errcode='42501'; end if;
 impact:=private.bridge_training_reset_preview(p_person);
 select institution_id into org from public.people where id=p_person for update;
 perform 1 from private.practicum_members where person_id=p_person for update;
 perform 1 from private.practicum_work where person_id=p_person for update;
 perform 1 from private.practicum_versions v join private.practicum_work w on w.id=v.work_id where w.person_id=p_person for update of v;
 perform 1 from private.practicum_attendance where person_id=p_person for update;
 perform 1 from private.practicum_attendance_corrections where person_id=p_person for update;
 perform 1 from private.bridge_survey_responses where person_id=p_person for update;
 perform 1 from private.bridge_suggestions where person_id=p_person for update;
 impact:=private.bridge_training_reset_preview(p_person);
 if p_expected is distinct from impact then raise exception '기록이 변경되었습니다. 초기화 범위를 다시 조회해 주세요.' using errcode='40001'; end if;
 if p_confirmation is distinct from ('초기화 '||(impact->>'login_id')) then
   raise exception '확인 문구가 일치하지 않습니다.' using errcode='22023'; end if;
 if exists(select 1 from storage.objects o where o.bucket_id='practicum-submissions'
   and split_part(o.name,'/',1)=p_person::text and not exists(
     select 1 from private.practicum_work w where w.person_id=p_person and private.practicum_file_path(p_person,w.id,o.name)))
 then raise exception '소유 관계를 확인할 수 없는 첨부파일이 있어 초기화를 중지했습니다.' using errcode='42501'; end if;
 insert into private.practicum_cohort_file_cleanup(object_name)
 select o.name from storage.objects o where o.bucket_id='practicum-submissions' and split_part(o.name,'/',1)=p_person::text
 on conflict(object_name) do nothing;
 delete from private.bridge_review_reopen_history h using private.practicum_work w where h.work_id=w.id and w.person_id=p_person;
 delete from private.practicum_reviews r using private.practicum_work w where r.work_id=w.id and w.person_id=p_person;
 delete from private.practicum_versions v using private.practicum_work w where v.work_id=w.id and w.person_id=p_person;
 delete from private.practicum_work where person_id=p_person;
 delete from private.practicum_attendance_corrections where person_id=p_person;
 delete from private.practicum_attendance where person_id=p_person;
 delete from private.practicum_attendance_test where person_id=p_person;
 delete from private.bridge_survey_responses where person_id=p_person;
 delete from private.bridge_suggestions where person_id=p_person;
 perform private.practicum_log('reset_training_work','practicum_member',p_person::text,org);
 return jsonb_build_object('reset',true,'login_id',impact->>'login_id','files_queued',impact->'files');
end $function$
;
create or replace function private.bridge_can_clean_test_file(p_name text)
returns boolean language plpgsql stable security definer set search_path='' as $$
declare person uuid;
begin
 select p.id into person from public.people p where p.id::text=split_part(p_name,'/',1);
 if not found then return false; end if;
 perform private.bridge_training_target_preview(person);
 return exists(select 1 from private.practicum_cohort_file_cleanup q where q.object_name=p_name)
   and not exists(select 1 from private.practicum_work w where w.attachment_key=p_name)
   and not exists(select 1 from private.practicum_versions v where v.attachment_key=p_name);
 exception when insufficient_privilege then return false;
end $$;
revoke all on function private.bridge_can_clean_test_file(text) from public,anon;
grant execute on function private.bridge_can_clean_test_file(text) to authenticated;
CREATE OR REPLACE FUNCTION private.bridge_training_cleanup_batch(p_person uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 perform private.bridge_training_target_preview(p_person);
 delete from private.practicum_cohort_file_cleanup q
 where split_part(q.object_name,'/',1)=p_person::text
   and not exists(select 1 from storage.objects o where o.bucket_id='practicum-submissions' and o.name=q.object_name);
 return array(select q.object_name from private.practicum_cohort_file_cleanup q
  where split_part(q.object_name,'/',1)=p_person::text and private.bridge_can_clean_test_file(q.object_name)
  order by q.object_name limit 100);
end $function$
;
create policy bridge_test_cleanup_read on storage.objects for select to authenticated
 using (bucket_id='practicum-submissions' and private.bridge_can_clean_test_file(name));
create policy bridge_test_cleanup_delete on storage.objects for delete to authenticated
 using (bucket_id='practicum-submissions' and private.bridge_can_clean_test_file(name));
