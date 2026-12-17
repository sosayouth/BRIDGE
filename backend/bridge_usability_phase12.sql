-- BRIDGE usability phase 1/2; no existing rows modified by this migration.
create or replace function private.bridge_staff_email_status_impl()
returns table(user_id uuid, verified boolean) language sql stable security definer set search_path='' as $$
  select p.user_id, coalesce(u.email_confirmed_at is not null,false)
  from public.staff_profiles p join auth.users u on u.id=p.user_id
  where (select auth.uid()) is not null and (
    private.current_role() in ('super_admin','foundation_admin')
    or (private.current_role()='institution_admin' and p.institution_id=private.current_institution())
  )
$$;
create or replace function public.bridge_staff_email_status()
returns table(user_id uuid, verified boolean) language sql stable security invoker set search_path='' as $$
  select * from private.bridge_staff_email_status_impl()
$$;
revoke execute on function private.bridge_staff_email_status_impl(),public.bridge_staff_email_status() from public,anon,authenticated,service_role;
grant execute on function private.bridge_staff_email_status_impl(),public.bridge_staff_email_status() to authenticated;

-- All-or-nothing bulk operations reuse existing scoped optimistic-concurrency checks.
create or replace function private.bridge_bulk_reviewers_impl(p_cohort uuid,p_reviewer uuid,p_rows jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare r record; n integer; org text;
begin
 select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id) for update;
 if not found then raise exception '지도자 지정 권한이 없습니다.' using errcode='42501'; end if;
 if p_reviewer is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception '지도자와 실습생을 선택하세요.'; end if;
 n:=jsonb_array_length(p_rows);
 if n not between 1 and 50 or (select count(distinct x.person_id) from jsonb_to_recordset(p_rows) x(person_id uuid))<>n then raise exception '1~50명의 서로 다른 실습생을 선택하세요.'; end if;
 for r in select * from jsonb_to_recordset(p_rows) x(person_id uuid,expected uuid) order by person_id loop
  if not exists(select 1 from private.practicum_members m join public.people p on p.id=m.person_id and p.cohort_id=m.cohort_id where m.cohort_id=p_cohort and m.person_id=r.person_id and p.institution_id=org and p.role='trainee' and p.status<>'withdrawn') then raise exception '등록된 실습생을 확인해 주세요.' using errcode='42501'; end if;
  if exists(select 1 from private.practicum_co_reviewers where person_id=r.person_id) then raise exception '공동 지도자가 지정된 실습생은 개별 관리하세요.'; end if;
  perform private.practicum_assign_reviewer_checked(p_cohort,r.person_id,p_reviewer,r.expected);
 end loop;
 return n;
end $$;
create or replace function public.bridge_bulk_reviewers(p_cohort uuid,p_reviewer uuid,p_rows jsonb)
returns integer language sql security invoker set search_path='' as $$ select private.bridge_bulk_reviewers_impl(p_cohort,p_reviewer,p_rows) $$;
revoke execute on function private.bridge_bulk_reviewers_impl(uuid,uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function private.bridge_bulk_reviewers_impl(uuid,uuid,jsonb) to authenticated;
create or replace function public.bridge_bulk_report_due(p_cohort uuid,p_due timestamptz,p_rows jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare r record; n integer;
begin
 if p_due is null or jsonb_typeof(p_rows) is distinct from 'array' then raise exception '제출기한과 보고서를 선택하세요.'; end if;
 n:=jsonb_array_length(p_rows);
 if n not between 1 and 50 or (select count(distinct x.assignment_id) from jsonb_to_recordset(p_rows) x(assignment_id uuid))<>n then raise exception '1~50개의 서로 다른 보고서를 선택하세요.'; end if;
 for r in select * from jsonb_to_recordset(p_rows) x(assignment_id uuid,expected_due timestamptz,expected_note text,expected_excluded boolean) order by assignment_id loop
  if r.expected_excluded is distinct from false then raise exception '사용 중인 배정만 변경할 수 있습니다.'; end if;
  perform public.practicum_report_assignment_edit(p_cohort,r.assignment_id,p_due,r.expected_note,false,r.expected_due,r.expected_note,false);
 end loop;
 return n;
end $$;
revoke execute on function public.bridge_bulk_reviewers(uuid,uuid,jsonb),public.bridge_bulk_report_due(uuid,timestamptz,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.bridge_bulk_reviewers(uuid,uuid,jsonb),public.bridge_bulk_report_due(uuid,timestamptz,jsonb) to authenticated;

-- Institution-scoped shared print defaults (printing only, never changes records).
create table if not exists private.bridge_print_defaults(
 institution_id text primary key references public.institutions(id),
 settings jsonb not null,
 updated_at timestamptz not null default now()
);
alter table private.bridge_print_defaults enable row level security;
revoke all on private.bridge_print_defaults from public,anon,authenticated,service_role;
create or replace function private.bridge_print_defaults_impl(p_org text,p_settings jsonb,p_expected text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare row_data private.bridge_print_defaults%rowtype; k text; v jsonb; title jsonb;
begin
 if not private.practicum_manager(p_org) or not exists(select 1 from public.institutions where id=p_org and is_active and id<>'foundation') then raise exception '기관 설정 권한이 없습니다.' using errcode='42501'; end if;
 if p_settings is not null then
  if jsonb_typeof(p_settings)<>'object' or (select count(*) from jsonb_object_keys(p_settings))<>2 then raise exception '출력 설정을 확인하세요.'; end if;
  foreach k in array array['diary','report'] loop
   v:=p_settings->k;
   if jsonb_typeof(v) is distinct from 'object' or jsonb_typeof(v->'showApproval') is distinct from 'boolean' or jsonb_typeof(v->'showReportFeedback') is distinct from 'boolean' or jsonb_typeof(v->'titles') is distinct from 'array' then raise exception '출력 설정을 확인하세요.'; end if;
   if jsonb_array_length(v->'titles') not between 1 and 5 then raise exception '결재라인은 1~5개입니다.'; end if;
   for title in select value from jsonb_array_elements(v->'titles') loop
    if jsonb_typeof(title)<>'string' or char_length(btrim(title#>>'{}')) not between 1 and 12 or (title#>>'{}') ~ '[[:cntrl:]]' then raise exception '결재자 명칭을 확인하세요.'; end if;
   end loop;
  end loop;
  perform pg_advisory_xact_lock(hashtextextended('bridge-print:'||p_org,0));
  select * into row_data from private.bridge_print_defaults where institution_id=p_org;
  if row_data.updated_at::text is distinct from p_expected then raise exception '다른 관리자가 설정을 저장했습니다. 새로고침하세요.' using errcode='40001'; end if;
  insert into private.bridge_print_defaults(institution_id,settings,updated_at) values(p_org,p_settings,clock_timestamp())
   on conflict(institution_id) do update set settings=excluded.settings,updated_at=excluded.updated_at;
  perform private.practicum_log('update','bridge_print_defaults',p_org,p_org);
 end if;
 select * into row_data from private.bridge_print_defaults where institution_id=p_org;
 return jsonb_build_object('settings',row_data.settings,'revision',row_data.updated_at::text);
end $$;
create or replace function public.bridge_print_defaults(p_org text,p_settings jsonb,p_expected text)
returns jsonb language sql security invoker set search_path='' as $$
 select private.bridge_print_defaults_impl(p_org,p_settings,p_expected)
$$;
revoke execute on function private.bridge_print_defaults_impl(text,jsonb,text),public.bridge_print_defaults(text,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.bridge_print_defaults_impl(text,jsonb,text),public.bridge_print_defaults(text,jsonb,text) to authenticated;

-- Clone only settings, into a new cohort of the same authorized institution.
create or replace function private.bridge_clone_cohort_impl(p_source uuid,p_name text,p_start date)
returns jsonb language plpgsql security definer set search_path='' as $$
declare source public.cohorts%rowtype; target uuid; shift integer; r record; cnt integer:=0; skipped integer:=0; days integer;
begin
 select * into source from public.cohorts where id=p_source and private.practicum_manager(institution_id) for update;
 if not found then raise exception '차수 복제 권한이 없습니다.' using errcode='42501'; end if;
 if p_start is null or source.start_date is null or source.end_date is null or char_length(btrim(coalesce(p_name,''))) not between 1 and 80 or source.end_date<source.start_date then raise exception '차수 이름과 시작일, 원본 기간을 확인하세요.'; end if;
 shift:=p_start-source.start_date;
 perform pg_advisory_xact_lock(hashtextextended('bridge-report:'||source.institution_id,0));
 insert into public.cohorts(institution_id,year,name,start_date,end_date,target_hours,created_by)
 values(source.institution_id,extract(year from p_start)::int,btrim(p_name),p_start,source.end_date+shift,source.target_hours,(select auth.uid())) returning id into target;
 insert into private.practicum_diary_deadlines(cohort_id,delay_days,cutoff)
 select target,delay_days,cutoff from private.practicum_diary_deadlines where cohort_id=p_source;
 insert into private.practicum_days(cohort_id,practice_date,due_at,cancelled)
 select target,practice_date+shift,due_at+make_interval(days=>shift),false from private.practicum_days where cohort_id=p_source and not cancelled;
 get diagnostics days=row_count;
 for r in select a.due_at,a.instructions,c.code,c.enabled from private.practicum_assignments a
 join private.practicum_templates t on t.code=a.template_code
 left join private.practicum_report_list(source.institution_id) c on c.family=coalesce(t.family_code,t.code)
 where a.cohort_id=p_source and a.person_id is null and not a.excluded order by a.id loop
  if r.code is null or not coalesce(r.enabled,false) then skipped:=skipped+1; continue; end if;
  perform private.practicum_assign(target,r.code,null,r.due_at+make_interval(days=>shift),r.instructions);
  cnt:=cnt+1;
 end loop;
 perform private.practicum_log('create','cohort',target::text,source.institution_id);
 return jsonb_build_object('id',target,'days',days,'reports',cnt,'skipped_reports',skipped);
end $$;
create or replace function public.bridge_clone_cohort(p_source uuid,p_name text,p_start date)
returns jsonb language sql security invoker set search_path='' as $$
 select private.bridge_clone_cohort_impl(p_source,p_name,p_start)
$$;
revoke execute on function private.bridge_clone_cohort_impl(uuid,text,date), public.bridge_clone_cohort(uuid,text,date) from public,anon,authenticated,service_role;
grant execute on function private.bridge_clone_cohort_impl(uuid,text,date), public.bridge_clone_cohort(uuid,text,date) to authenticated;
notify pgrst,'reload schema';
-- Audit staff exports without extending other export permissions.
create or replace function private.bridge_staff_export_log_impl(p_org text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if (select auth.uid()) is null or not coalesce(private.current_role() in ('super_admin','foundation_admin') or (private.current_role()='institution_admin' and p_org=private.current_institution()),false) then raise exception '내보내기 권한이 없습니다.' using errcode='42501'; end if;
 insert into public.audit_logs(actor_user_id,action,entity_type,entity_id,institution_id)
 values((select auth.uid()),'export','staff_profile','csv',p_org);
end $$;
create or replace function public.bridge_staff_export_log(p_org text)
returns void language sql security invoker set search_path='' as $$ select private.bridge_staff_export_log_impl(p_org) $$;
revoke execute on function private.bridge_staff_export_log_impl(text),public.bridge_staff_export_log(text) from public,anon,authenticated,service_role;
grant execute on function private.bridge_staff_export_log_impl(text),public.bridge_staff_export_log(text) to authenticated;
notify pgrst,'reload schema';
