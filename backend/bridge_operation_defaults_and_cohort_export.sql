-- Phase 3: institution defaults are opt-in; no existing cohort or attendance rows updated.
create table if not exists private.bridge_operation_defaults (
 institution_id text primary key references public.institutions(id),
 starts time not null, ends time not null, break_minutes integer not null,
 delay_days integer not null, cutoff time not null,
 updated_at timestamptz not null default clock_timestamp(),
 check (starts < ends and ends < time '24:00' and extract(second from starts)=0 and extract(second from ends)=0),
 check (break_minutes >= 0 and break_minutes < extract(epoch from (ends-starts))/60),
 check (delay_days between 0 and 30 and cutoff < time '24:00' and extract(second from cutoff)=0)
);
alter table private.bridge_operation_defaults enable row level security;
revoke all on private.bridge_operation_defaults from public,anon,authenticated,service_role;
create or replace function private.bridge_operation_defaults_impl(p_cohort uuid,p_settings jsonb,p_expected text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare org text; d private.bridge_operation_defaults%rowtype;
begin
 select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id);
 if not found then raise exception '기관 기본설정 권한이 없습니다.' using errcode='42501'; end if;
 if p_settings is not null then
  perform pg_advisory_xact_lock(hashtextextended('bridge-operation-defaults:'||org,0));
 end if;
 select * into d from private.bridge_operation_defaults where institution_id=org;
 if p_settings is not null then
  if d.updated_at::text is distinct from p_expected then raise exception '다른 관리자가 설정을 변경했습니다. 다시 불러오세요.' using errcode='40001'; end if;
  if jsonb_typeof(p_settings) is distinct from 'object'
    or not (p_settings ?& array['starts','ends','break_minutes','delay_days','cutoff'])
    or (select count(*) from jsonb_object_keys(p_settings))<>5
    or p_settings->>'starts' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or p_settings->>'ends' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or p_settings->>'cutoff' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    or jsonb_typeof(p_settings->'break_minutes') is distinct from 'number'
    or jsonb_typeof(p_settings->'delay_days') is distinct from 'number'
    or p_settings->>'break_minutes' !~ '^[0-9]{1,4}$'
    or p_settings->>'delay_days' !~ '^[0-9]{1,2}$'
  then raise exception '실습시간·휴게시간 및 일지 마감 기준을 확인하세요.' using errcode='22023'; end if;
  insert into private.bridge_operation_defaults(institution_id,starts,ends,break_minutes,delay_days,cutoff)
  values(org,(p_settings->>'starts')::time,(p_settings->>'ends')::time,(p_settings->>'break_minutes')::integer,(p_settings->>'delay_days')::integer,(p_settings->>'cutoff')::time)
  on conflict(institution_id) do update set starts=excluded.starts,ends=excluded.ends,break_minutes=excluded.break_minutes,delay_days=excluded.delay_days,cutoff=excluded.cutoff,updated_at=clock_timestamp()
  returning * into d;
  perform private.practicum_log('update','bridge_operation_defaults',org,org);
 end if;
 if d.institution_id is null then return jsonb_build_object('settings',null,'revision',null); end if;
 return jsonb_build_object('settings',jsonb_build_object('starts',to_char(d.starts,'HH24:MI'),'ends',to_char(d.ends,'HH24:MI'),'break_minutes',d.break_minutes,'delay_days',d.delay_days,'cutoff',to_char(d.cutoff,'HH24:MI')),'revision',d.updated_at::text);
end $$;
create or replace function public.bridge_operation_defaults(p_cohort uuid,p_settings jsonb,p_expected text)
returns jsonb language sql security invoker set search_path='' as $$ select private.bridge_operation_defaults_impl(p_cohort,p_settings,p_expected) $$;
revoke execute on function private.bridge_operation_defaults_impl(uuid,jsonb,text),public.bridge_operation_defaults(uuid,jsonb,text) from public,anon,authenticated,service_role;
grant execute on function private.bridge_operation_defaults_impl(uuid,jsonb,text),public.bridge_operation_defaults(uuid,jsonb,text) to authenticated;
-- Authorize and log only an export of already scoped, metadata-only rows (never grant document access).
create or replace function private.bridge_cohort_export_impl(p_cohort uuid,p_kind text)
returns void language plpgsql security definer set search_path='' as $$
declare org text;
begin
 select institution_id into org from public.cohorts where id=p_cohort and private.practicum_manager(institution_id);
 if not found then raise exception '자료 다운로드 권한이 없습니다.' using errcode='42501'; end if;
 if p_kind is null or p_kind not in ('roster','progress','attendance','closeout') then raise exception '다운로드 종류를 확인하세요.' using errcode='22023'; end if;
 perform private.practicum_log('export','practicum_'||p_kind,p_cohort::text,org);
end $$;
create or replace function public.bridge_cohort_export(p_cohort uuid,p_kind text)
returns void language sql security invoker set search_path='' as $$ select private.bridge_cohort_export_impl(p_cohort,p_kind) $$;
revoke execute on function private.bridge_cohort_export_impl(uuid,text),public.bridge_cohort_export(uuid,text) from public,anon,authenticated,service_role;
grant execute on function private.bridge_cohort_export_impl(uuid,text),public.bridge_cohort_export(uuid,text) to authenticated;
notify pgrst,'reload schema';
