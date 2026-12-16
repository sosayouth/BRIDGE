begin;
-- Compare the administrator's last observed assignment before allowing changes.
create or replace function private.practicum_assign_reviewer_checked(p_cohort uuid,p_person uuid,p_reviewer uuid,p_expected_reviewer uuid)
returns void language plpgsql security definer set search_path='' as $$
declare org text; previous uuid;
begin
 select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id) for update;
 if not found then raise exception '실습지도자를 지정할 권한이 없습니다.' using errcode='42501'; end if;
 select m.reviewer_id into previous from private.practicum_members m join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id
 where m.person_id=p_person and m.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn'
 for update of m,p;
 if not found then raise exception '등록된 실습생을 확인해 주세요.' using errcode='42501'; end if;
 if previous is distinct from p_expected_reviewer then raise exception '지도자 배정이 변경되었습니다. 최신 명단을 확인해 주세요.' using errcode='PT409'; end if;
 if previous is not distinct from p_reviewer then return; end if;
 perform private.practicum_assign_reviewer(p_cohort,p_person,p_reviewer);
end $$;
create or replace function public.practicum_assign_reviewer_checked(p_cohort uuid,p_person uuid,p_reviewer uuid,p_expected_reviewer uuid)
returns void language sql security invoker set search_path='' as $$ select private.practicum_assign_reviewer_checked(p_cohort,p_person,p_reviewer,p_expected_reviewer) $$;
revoke all on function private.practicum_assign_reviewer_checked(uuid,uuid,uuid,uuid),public.practicum_assign_reviewer_checked(uuid,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function private.practicum_assign_reviewer_checked(uuid,uuid,uuid,uuid),public.practicum_assign_reviewer_checked(uuid,uuid,uuid,uuid) to authenticated;

-- Counts only, scoped to a cohort managed by the caller.
create or replace function private.practicum_integrity_summary(p_cohort uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
 select c.institution_id into org from public.cohorts c where c.id=p_cohort and private.practicum_manager(c.institution_id);
 if not found then raise exception '운영 통계를 확인할 권한이 없습니다.' using errcode='42501'; end if;
 select jsonb_build_object(
 'active_people',(select count(*) from public.people p where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn'),
 'archived_people',(select count(*) from public.people p where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status='withdrawn'),
 'training_people',(select count(*) from private.practicum_members m join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id where m.cohort_id=p_cohort and p.status<>'withdrawn' and p.role='trainee' and p.institution_id=org and m.email in ('bwyf11@training.eorapshow.invalid','bwyf22@training.eorapshow.invalid','bwyf33@training.eorapshow.invalid','bwyf44@training.eorapshow.invalid','bwyf55@training.eorapshow.invalid')),
 'reviewer_missing',(select count(*) from public.people p left join private.practicum_members m on m.person_id=p.id and m.cohort_id=p_cohort where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn' and m.reviewer_id is null),
 'reviewer_invalid',(select count(*) from private.practicum_members m join public.people p on p.id=m.person_id left join public.staff_profiles s on s.user_id=m.reviewer_id where m.cohort_id=p_cohort and p.status<>'withdrawn' and m.reviewer_id is not null and (s.user_id is null or s.status<>'active' or not (s.role in ('super_admin','foundation_admin') or (s.institution_id=org and s.role in ('institution_admin','instructor'))))),
 'link_errors',(select count(*) from private.practicum_members m left join public.people p on p.id=m.person_id where m.cohort_id=p_cohort and (p.id is null or p.cohort_id is distinct from p_cohort or p.institution_id is distinct from org or p.role<>'trainee')),
 'version_errors',(select count(*) from private.practicum_work w join private.practicum_members m on m.person_id=w.person_id where m.cohort_id=p_cohort and w.submitted_version>0 and not exists(select 1 from private.practicum_versions v where v.work_id=w.id and v.version=w.submitted_version))
 ) into result;
 return result;
end $$;
create or replace function public.practicum_integrity_summary(p_cohort uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.practicum_integrity_summary(p_cohort) $$;
revoke all on function private.practicum_integrity_summary(uuid),public.practicum_integrity_summary(uuid) from public,anon,authenticated;
grant execute on function private.practicum_integrity_summary(uuid),public.practicum_integrity_summary(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
