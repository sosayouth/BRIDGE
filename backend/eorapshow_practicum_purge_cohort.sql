-- Super-admin deletion of cohorts with recorded activity and a retryable Storage cleanup queue.
begin;

create table private.practicum_cohort_file_cleanup (
  object_name text primary key
);
alter table private.practicum_cohort_file_cleanup enable row level security;
revoke all on private.practicum_cohort_file_cleanup from public, anon, authenticated;

create function private.practicum_can_purge_cohort()
returns boolean language sql stable set search_path = '' as $$
  select (select auth.uid()) is not null
    and coalesce(private.current_role() = 'super_admin', false)
$$;
revoke execute on function private.practicum_can_purge_cohort() from public, anon, authenticated;

create function private.practicum_cohort_file_keys(p_cohort uuid)
returns setof text language sql stable set search_path = '' as $$
  select o.name from private.practicum_members m
  join private.practicum_work w on w.person_id = m.person_id
  join storage.objects o on o.bucket_id = 'practicum-submissions'
    and o.name like m.person_id::text || '/' || w.id::text || '/%'
  where m.cohort_id = p_cohort
    and private.practicum_file_path(m.person_id, w.id, o.name)
$$;
revoke execute on function private.practicum_cohort_file_keys(uuid) from public, anon, authenticated;

create function private.practicum_cohort_purge_impact(p_cohort uuid)
returns jsonb language sql stable set search_path = '' as $$
  with work as (
    select w.id from private.practicum_work w
    join private.practicum_members m on m.person_id = w.person_id and m.cohort_id = p_cohort
  )
  select jsonb_build_object(
    'people', (select count(*) from public.people where cohort_id = p_cohort),
    'enrollments', (select count(*) from private.practicum_members where cohort_id = p_cohort),
    'attendance', (select count(*) from private.practicum_attendance where cohort_id = p_cohort),
    'attendance_requests', (select count(*) from private.practicum_attendance_corrections where cohort_id = p_cohort),
    'work_items', (select count(*) from work),
    'versions', (select count(*) from private.practicum_versions v join work w on w.id = v.work_id),
    'reviews', (select count(*) from private.practicum_reviews r join work w on w.id = r.work_id),
    'files', (select count(*) from private.practicum_cohort_file_keys(p_cohort))
  )
$$;
revoke execute on function private.practicum_cohort_purge_impact(uuid) from public, anon, authenticated;

create function private.practicum_cohort_purge_preview(p_cohort uuid, p_name text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.practicum_can_purge_cohort() or not exists (
    select 1 from public.cohorts c where c.id = p_cohort and c.name = p_name
  ) then
    raise exception '차수 또는 최고관리자 권한을 확인할 수 없습니다. 목록을 새로고침해 주세요.'
      using errcode = '42501';
  end if;
  return private.practicum_cohort_purge_impact(p_cohort);
end;
$$;

create function private.practicum_purge_cohort(p_cohort uuid, p_name text, p_expected_impact jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  work_ids uuid[];
begin
  if not private.practicum_can_purge_cohort() then
    raise exception '연결된 실습 기록의 삭제는 최고관리자 권한이 필요합니다.' using errcode = '42501';
  end if;

  perform 1 from public.cohorts c where c.id = p_cohort and c.name = p_name for update;
  if not found then
    raise exception '차수를 확인할 수 없습니다. 목록을 새로고침해 주세요.' using errcode = 'P0002';
  end if;

  perform 1 from public.people where cohort_id = p_cohort for update;
  perform 1 from private.practicum_members where cohort_id = p_cohort for update;
  perform 1 from private.practicum_assignments where cohort_id = p_cohort for update;
  perform 1 from private.practicum_days where cohort_id = p_cohort for update;
  perform 1 from private.practicum_attendance_schedule where cohort_id = p_cohort for update;
  perform 1 from private.practicum_attendance where cohort_id = p_cohort for update;

  select array(
    select w.id from private.practicum_work w
    join private.practicum_members m on m.person_id = w.person_id and m.cohort_id = p_cohort
    for update of w
  ) into work_ids;
  perform 1 from private.practicum_versions v where v.work_id = any(work_ids) for update;

  if p_expected_impact is distinct from private.practicum_cohort_purge_impact(p_cohort) then
    raise exception '차수의 기록이 변경되었습니다. 삭제 버튼을 다시 눌러 범위를 확인해 주세요.'
      using errcode = '40001';
  end if;

  if exists (
    select 1 from private.practicum_work w
    join private.practicum_assignments a on a.id = w.assignment_id
    where w.id = any(work_ids) and a.cohort_id <> p_cohort
  ) then
    raise foreign_key_violation;
  end if;

  insert into private.practicum_cohort_file_cleanup (object_name)
    select * from private.practicum_cohort_file_keys(p_cohort)
    on conflict (object_name) do nothing;

  delete from private.practicum_reviews where work_id = any(work_ids);
  delete from private.practicum_versions where work_id = any(work_ids);
  delete from private.practicum_work where id = any(work_ids);
  delete from private.practicum_attendance_corrections where cohort_id = p_cohort;
  delete from private.practicum_attendance where cohort_id = p_cohort;
  delete from private.practicum_assignments where cohort_id = p_cohort;
  delete from private.practicum_members where cohort_id = p_cohort;
  delete from public.people where cohort_id = p_cohort;

  return private.practicum_delete_cohort(p_cohort, p_name);
exception when foreign_key_violation then
  raise exception '다른 차수와 연결된 실습 기록이 있습니다. 차수 배정을 확인해 주세요.'
    using errcode = '23503';
end;
$$;

create function private.practicum_can_clean_cohort_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.practicum_can_purge_cohort()
    and exists (select 1 from private.practicum_cohort_file_cleanup q where q.object_name = p_name)
    and not exists (select 1 from private.practicum_work w where w.attachment_key = p_name)
    and not exists (select 1 from private.practicum_versions v where v.attachment_key = p_name)
$$;
revoke execute on function private.practicum_can_clean_cohort_file(text) from public, anon, authenticated;
grant execute on function private.practicum_can_clean_cohort_file(text) to authenticated;

create policy practicum_cohort_cleanup_read on storage.objects
  for select to authenticated
  using (bucket_id = 'practicum-submissions' and private.practicum_can_clean_cohort_file(name));
create policy practicum_cohort_cleanup_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'practicum-submissions' and private.practicum_can_clean_cohort_file(name));

create function private.practicum_cohort_cleanup_batch()
returns text[] language plpgsql security definer set search_path = '' as $$
begin
  if not private.practicum_can_purge_cohort() then
    raise exception '첨부파일 정리는 최고관리자 권한이 필요합니다.' using errcode = '42501';
  end if;

  delete from private.practicum_cohort_file_cleanup q
  where not exists (
    select 1 from storage.objects o where o.bucket_id = 'practicum-submissions' and o.name = q.object_name
  );

  return array(
    select q.object_name from private.practicum_cohort_file_cleanup q
    where private.practicum_can_clean_cohort_file(q.object_name)
    order by q.object_name limit 100
  );
end;
$$;

create function public.practicum_cohort_purge_preview(p_cohort uuid, p_name text)
returns jsonb language sql security invoker set search_path = '' as $$
  select private.practicum_cohort_purge_preview(p_cohort, p_name)
$$;

create function public.practicum_purge_cohort(p_cohort uuid, p_name text, p_expected_impact jsonb)
returns boolean language sql security invoker set search_path = '' as $$
  select private.practicum_purge_cohort(p_cohort, p_name, p_expected_impact)
$$;

create function public.practicum_cohort_cleanup_batch()
returns text[] language sql security invoker set search_path = '' as $$
  select private.practicum_cohort_cleanup_batch()
$$;

revoke execute on function private.practicum_cohort_purge_preview(uuid, text),
  public.practicum_cohort_purge_preview(uuid, text),
  private.practicum_purge_cohort(uuid, text, jsonb), public.practicum_purge_cohort(uuid, text, jsonb),
  private.practicum_cohort_cleanup_batch(), public.practicum_cohort_cleanup_batch()
  from public, anon, authenticated;
grant execute on function private.practicum_cohort_purge_preview(uuid, text),
  public.practicum_cohort_purge_preview(uuid, text),
  private.practicum_purge_cohort(uuid, text, jsonb), public.practicum_purge_cohort(uuid, text, jsonb),
  private.practicum_cohort_cleanup_batch(), public.practicum_cohort_cleanup_batch()
  to authenticated;

notify pgrst, 'reload schema';
commit;
