-- Candidate for reviewed deployment only. No Auth user or Storage object deletion.
-- First release is restricted to stopped synthetic learners with draft-only documents.
begin;
-- Durable internal handoff: the Auth identity is retained until a separately authorized cleanup.
create table if not exists private.practicum_training_auth_cleanup (
  person_id uuid primary key,
  auth_user_id uuid not null unique,
  login_email text not null,
  cohort_id uuid not null,
  requested_by uuid not null,
  requested_at timestamptz not null default now(),
  check (login_email in ('bwyf11@training.eorapshow.invalid','bwyf22@training.eorapshow.invalid','bwyf33@training.eorapshow.invalid','bwyf44@training.eorapshow.invalid','bwyf55@training.eorapshow.invalid'))
);
alter table private.practicum_training_auth_cleanup enable row level security;
revoke all on table private.practicum_training_auth_cleanup from public,anon,authenticated;
create or replace function private.practicum_training_person_purge(p_person uuid,p_expected jsonb,p_confirmation text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=(select auth.uid());
 session_text text:=(select auth.jwt()->>'session_id');
 session_uuid uuid;
 impact jsonb;
 cohort_id_value uuid;
 org text;
 auth_linked boolean;
 linked_user uuid;
 linked_email text;
 removed_documents integer;
begin
 if actor is null or (select auth.jwt()->>'aal') is distinct from 'aal2'
    or session_text is null or session_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
 then raise exception '최고관리자 추가 인증이 필요합니다.' using errcode='42501'; end if;
 session_uuid:=session_text::uuid;
 if not exists(select 1 from auth.sessions s where s.id=session_uuid and s.user_id=actor
    and s.aal::text='aal2' and (s.not_after is null or s.not_after>now()))
 then raise exception '유효한 추가 인증 세션이 필요합니다.' using errcode='42501'; end if;

 -- Existing preview independently checks active super-admin and all five exact target identities.
 impact:=private.practicum_training_cleanup_preview(p_person);
 cohort_id_value:=(impact->>'cohort_id')::uuid;
 select c.institution_id into org from public.cohorts c where c.id=cohort_id_value for update;
 if not found then raise exception '실습 차수를 확인할 수 없습니다.' using errcode='PT409'; end if;
 perform 1 from public.people p where p.id=p_person and p.cohort_id=cohort_id_value for update;
 if not found then raise exception '실습생 명단이 변경되었습니다.' using errcode='PT409'; end if;
 perform 1 from private.practicum_members m where m.person_id=p_person and m.cohort_id=cohort_id_value for update;
 if not found then raise exception '실습생 연결이 변경되었습니다.' using errcode='PT409'; end if;
 perform 1 from private.practicum_work w where w.person_id=p_person for update;

 impact:=private.practicum_training_cleanup_preview(p_person);
 if p_expected is distinct from impact then
    raise exception '정리 범위가 변경되었습니다. 다시 조회해 주세요.' using errcode='PT409';
 end if;
 if p_confirmation is distinct from ('삭제 '||(impact->>'login_id')) then
    raise exception '정리 대상 ID를 정확히 입력해 주세요.' using errcode='PT422';
 end if;
 if impact->>'access_stopped'<>'true'
    or impact->>'staff_account'='true'
    or (impact->>'auth_memberships')::integer>1
    or (impact->>'submissions')::integer<>0
    or (impact->>'reviews')::integer<>0
    or (impact->>'individual_assignments')::integer<>0
    or (impact->>'attendance')::integer<>0
    or (impact->>'corrections')::integer<>0
    or (impact->>'files')::integer<>0
    or exists(select 1 from private.practicum_work w where w.person_id=p_person
      and (w.status<>'draft' or w.submitted_version<>0 or w.attachment_key is not null))
 then raise exception '접근 중지된 점검용 계정 중 미제출·첨부 없는 기록만 자동 정리할 수 있습니다.' using errcode='PT409';
 end if;
 auth_linked:=(impact->>'auth_linked')::boolean;
 if auth_linked then
   select m.user_id,m.email into linked_user,linked_email from private.practicum_members m where m.person_id=p_person;
   if not exists(select 1 from auth.users u where u.id=linked_user and lower(u.email)=linked_email)
   then raise exception '인증 계정의 이메일이 일치하지 않습니다. 정리를 중지합니다.' using errcode='PT409'; end if;
   -- No direct Auth mutation: queue the exact identity atomically with roster removal.
   insert into private.practicum_training_auth_cleanup(person_id,auth_user_id,login_email,cohort_id,requested_by)
   values(p_person,linked_user,linked_email,cohort_id_value,actor);
 end if;
 delete from private.practicum_work where person_id=p_person;
 get diagnostics removed_documents=row_count;
 delete from private.practicum_members where person_id=p_person and cohort_id=cohort_id_value;
 if not found then raise exception '정리 대상 연결을 확인할 수 없습니다.' using errcode='PT409'; end if;
 delete from public.people where id=p_person and cohort_id=cohort_id_value and role='trainee';
 if not found then raise exception '정리 대상 명단을 확인할 수 없습니다.' using errcode='PT409'; end if;
 perform private.practicum_log('purge_training_person','practicum_member',p_person::text,org);
 return jsonb_build_object('removed',true,'login_id',impact->>'login_id',
  'documents_removed',removed_documents,'auth_user_removed',false,
  'auth_cleanup_pending',auth_linked,'cohort_preserved',true);
end $$;
create or replace function public.practicum_training_person_purge(p_person uuid,p_expected jsonb,p_confirmation text)
returns jsonb language sql volatile security invoker set search_path='' as $$
 select private.practicum_training_person_purge(p_person,p_expected,p_confirmation)
$$;
revoke all on function private.practicum_training_person_purge(uuid,jsonb,text),public.practicum_training_person_purge(uuid,jsonb,text) from public,anon,authenticated;
grant execute on function private.practicum_training_person_purge(uuid,jsonb,text),public.practicum_training_person_purge(uuid,jsonb,text) to authenticated;
-- Read-only reconciliation. Do not expose Auth UUIDs or account credentials.
create or replace function private.practicum_training_auth_cleanup_status()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if (select auth.uid()) is null or not exists(
   select 1 from public.staff_profiles s where s.user_id=(select auth.uid()) and s.role='super_admin' and s.status='active')
 then raise exception '최고관리자만 인증 정리 현황을 조회할 수 있습니다.' using errcode='42501'; end if;
 select coalesce(jsonb_agg(jsonb_build_object(
   'login_id',split_part(q.login_email,'@',1),
   'requested_at',q.requested_at,
   'status',case
    when exists(select 1 from public.people p where p.id=q.person_id)
      or exists(select 1 from private.practicum_members m where m.user_id=q.auth_user_id or m.person_id=q.person_id)
      or exists(select 1 from public.staff_profiles s where s.user_id=q.auth_user_id)
      or exists(select 1 from auth.users u where u.id=q.auth_user_id and lower(u.email) is distinct from q.login_email)
      or exists(select 1 from auth.users u where lower(u.email)=q.login_email and u.id<>q.auth_user_id)
    then 'check'
    when exists(select 1 from auth.users u where u.id=q.auth_user_id) then 'pending'
    else 'auth_absent' end
 ) order by q.requested_at desc),'[]'::jsonb) into result
 from private.practicum_training_auth_cleanup q;
 return result;
end $$;
create or replace function public.practicum_training_auth_cleanup_status()
returns jsonb language sql stable security invoker set search_path='' as $$
 select private.practicum_training_auth_cleanup_status()
$$;
revoke all on function private.practicum_training_auth_cleanup_status(),public.practicum_training_auth_cleanup_status() from public,anon,authenticated;
grant execute on function private.practicum_training_auth_cleanup_status(),public.practicum_training_auth_cleanup_status() to authenticated;
notify pgrst,'reload schema';
commit;
