
create or replace function private.bridge_training_reset_preview(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base jsonb; signature text;
begin
 base:=private.practicum_training_cleanup_preview(p_person);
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
end $$;
revoke all on function private.bridge_training_reset_preview(uuid) from public,anon;
grant execute on function private.bridge_training_reset_preview(uuid) to authenticated;
create or replace function public.bridge_training_reset_preview(p_person uuid)
returns jsonb language sql stable set search_path='' as $$
 select private.bridge_training_reset_preview(p_person)
$$;
revoke all on function public.bridge_training_reset_preview(uuid) from public,anon;
grant execute on function public.bridge_training_reset_preview(uuid) to authenticated;

create or replace function private.bridge_training_reset(p_person uuid,p_expected jsonb,p_confirmation text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid:=(select auth.uid()); sess text:=(select auth.jwt()->>'session_id'); impact jsonb; org text;
begin
 if actor is null or private.current_role() is distinct from 'super_admin'
    or (select auth.jwt()->>'aal') is distinct from 'aal2'
    or sess is null or sess !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then raise exception '최고관리자 추가 인증이 필요합니다.' using errcode='42501'; end if;
 if not exists(select 1 from auth.sessions s where s.id=sess::uuid and s.user_id=actor
   and s.aal::text='aal2' and (s.not_after is null or s.not_after>now()))
 then raise exception '유효한 추가 인증이 필요합니다.' using errcode='42501'; end if;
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
end $$;
revoke all on function private.bridge_training_reset(uuid,jsonb,text) from public,anon;
grant execute on function private.bridge_training_reset(uuid,jsonb,text) to authenticated;
create or replace function public.bridge_training_reset(p_person uuid,p_expected jsonb,p_confirmation text)
returns jsonb language sql set search_path='' as $$
 select private.bridge_training_reset(p_person,p_expected,p_confirmation)
$$;
revoke all on function public.bridge_training_reset(uuid,jsonb,text) from public,anon;
grant execute on function public.bridge_training_reset(uuid,jsonb,text) to authenticated;
