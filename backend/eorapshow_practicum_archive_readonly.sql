-- Read-only archive for authorized managers. Never exposes unsubmitted draft text or storage keys.
begin;
create or replace function private.practicum_archive_list(p_cohort uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
  select c.institution_id into org from public.cohorts c where c.id=p_cohort and private.practicum_manager(c.institution_id);
  if not found then raise exception '보관 명단을 조회할 권한이 없습니다.' using errcode='42501'; end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'name',p.name,'status',p.status,'updated_at',p.updated_at,
    'diaries',(select count(*) from private.practicum_work w where w.person_id=p.id and w.practice_date is not null and w.submitted_version>0),
    'reports',(select count(*) from private.practicum_work w where w.person_id=p.id and w.assignment_id is not null and w.submitted_version>0),
    'attendance',(select count(*) from private.practicum_attendance a where a.person_id=p.id and a.cohort_id=p_cohort)
  ) order by p.name,p.id),'[]'::jsonb) into result
  from public.people p where p.cohort_id=p_cohort and p.institution_id=org and p.role='trainee' and p.status='withdrawn';
  return result;
end $$;
create or replace function private.practicum_archive_records(p_cohort uuid,p_person uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
  select c.institution_id into org from public.cohorts c join public.people p
    on p.cohort_id=c.id and p.institution_id=c.institution_id
    where c.id=p_cohort and p.id=p_person and p.role='trainee' and p.status='withdrawn'
      and private.practicum_manager(c.institution_id);
  if not found then raise exception '보관 자료를 조회할 권한이 없습니다.' using errcode='42501'; end if;
  select jsonb_build_object(
    'documents',(select coalesce(jsonb_agg(jsonb_build_object('day',w.practice_date,'title',ctx.title,
      'fields',ctx.fields,'status',w.status,'version',v.version,'body',v.body,'submitted_at',v.submitted_at,
      'feedback',r.feedback,'outcome',r.outcome,'reviewed_at',r.reviewed_at,'has_attachment',v.attachment_key is not null)
      order by w.practice_date nulls last,ctx.title,w.id),'[]'::jsonb)
      from private.practicum_work w join private.practicum_members m on m.person_id=w.person_id and m.cohort_id=p_cohort
      join private.practicum_versions v on v.work_id=w.id and v.version=w.submitted_version
      left join private.practicum_reviews r on r.work_id=v.work_id and r.version=v.version
      cross join lateral private.practicum_context(w.id) ctx
      where w.person_id=p_person),
    'attendance',(select coalesce(jsonb_agg(jsonb_build_object('day',a.practice_date,'checked_in',a.checked_in,
      'checked_out',a.checked_out,'corrected_in',a.corrected_in,'corrected_out',a.corrected_out)
      order by a.practice_date),'[]'::jsonb) from private.practicum_attendance a
      where a.person_id=p_person and a.cohort_id=p_cohort)
  ) into result;
  return result;
end $$;
create or replace function public.practicum_archive_list(p_cohort uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.practicum_archive_list(p_cohort) $$;
create or replace function public.practicum_archive_records(p_cohort uuid,p_person uuid)
returns jsonb language sql stable security invoker set search_path='' as $$ select private.practicum_archive_records(p_cohort,p_person) $$;
revoke all on function private.practicum_archive_list(uuid),private.practicum_archive_records(uuid,uuid),
 public.practicum_archive_list(uuid),public.practicum_archive_records(uuid,uuid) from public,anon,authenticated;
grant execute on function private.practicum_archive_list(uuid),private.practicum_archive_records(uuid,uuid),
 public.practicum_archive_list(uuid),public.practicum_archive_records(uuid,uuid) to authenticated;
notify pgrst,'reload schema';
commit;
