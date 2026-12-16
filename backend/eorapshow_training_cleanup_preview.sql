-- Candidate only: read-only inventory for the five existing synthetic test accounts.
-- This function must never delete or modify a learner, authentication account, or file.
begin;
create or replace function private.practicum_training_cleanup_preview(p_person uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare m private.practicum_members%rowtype; login_id text;
begin
 if (select auth.uid()) is null or not exists(select 1 from public.staff_profiles s where s.user_id=(select auth.uid()) and s.role='super_admin' and s.status='active') then
   raise exception '최고관리자만 점검 계정 정리 범위를 조회할 수 있습니다.' using errcode='42501';
 end if;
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
end $$;
create or replace function public.practicum_training_cleanup_preview(p_person uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.practicum_training_cleanup_preview(p_person) $$;
revoke all on function private.practicum_training_cleanup_preview(uuid),public.practicum_training_cleanup_preview(uuid) from public,anon,authenticated;
grant execute on function private.practicum_training_cleanup_preview(uuid),public.practicum_training_cleanup_preview(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
