-- Candidate: authorize ONLY an exact queued synthetic Auth identity.
-- No Auth or Storage mutation in SQL. A separate server-side Auth API call performs deletion.
begin;
create or replace function private.practicum_training_auth_delete_authorize(p_login_id text,p_confirmation text)
returns jsonb language plpgsql volatile security definer set search_path='' as $$
declare
 actor uuid:=(select auth.uid());
 session_text text:=(select auth.jwt()->>'session_id');
 q private.practicum_training_auth_cleanup%rowtype;
 ref record;
 linked boolean;
 org text;
begin
 if actor is null or not exists(select 1 from public.staff_profiles s where s.user_id=actor and s.role='super_admin' and s.status='active')
 or (select auth.jwt()->>'aal') is distinct from 'aal2'
 or session_text is null or session_text !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
  raise exception '활성 최고관리자와 추가 인증이 필요합니다.' using errcode='42501';
 end if;
 if not exists(select 1 from auth.sessions s where s.id=session_text::uuid and s.user_id=actor and s.aal::text='aal2' and (s.not_after is null or s.not_after>now())) then
  raise exception '유효한 추가 인증 세션이 필요합니다.' using errcode='42501';
 end if;
 if p_login_id is null or p_login_id not in ('bwyf11','bwyf22','bwyf33','bwyf44','bwyf55') or p_confirmation is distinct from ('인증 삭제 '||p_login_id) then
  raise exception '정확한 점검 계정 확인 문구가 필요합니다.' using errcode='PT422';
 end if;
 select * into q from private.practicum_training_auth_cleanup x
 where x.login_email=p_login_id||'@training.eorapshow.invalid'
 and (p_login_id,x.cohort_id,x.person_id) in (
 ('bwyf11','f00a01f5-2706-4523-a5bf-78662b317bc2'::uuid,'0900b817-f316-487d-aec0-f2503c70eac3'::uuid),
 ('bwyf22','3c51cbcc-2fb9-497f-8a79-f160acf3b1c4'::uuid,'5f218be5-a436-4965-a9fd-ae648a2c375c'::uuid),
 ('bwyf33','2852f304-4cc0-4427-8916-6861d4e55ce5'::uuid,'06a429c1-77d9-497c-8b72-8d7be3f81ab7'::uuid),
 ('bwyf44','f38b4264-bdc4-4b40-9459-48a4d67feb71'::uuid,'d79c9301-a29f-4960-a5f7-4c56428c4ce0'::uuid),
 ('bwyf55','7fd670db-a477-4102-9ed8-933bd271c61c'::uuid,'13c039ce-ef24-458a-8ee2-a730c0682cc8'::uuid))
 for update;
 if not found or q.auth_user_id=actor then raise exception '정리 대기 대상이 아닙니다.' using errcode='PT409'; end if;
 select institution_id into org from public.cohorts where id=q.cohort_id;
 if org is null then raise exception '기존 실습 차수를 확인해 주세요.' using errcode='PT409'; end if;
 if exists(select 1 from public.people p where p.id=q.person_id)
 or exists(select 1 from private.practicum_members m where m.person_id=q.person_id or m.user_id=q.auth_user_id or m.reviewer_id=q.auth_user_id or m.email=q.login_email)
 or exists(select 1 from private.practicum_reviews r where r.reviewer_id=q.auth_user_id)
 or exists(select 1 from auth.users u where u.id=q.auth_user_id and lower(u.email) is distinct from q.login_email)
 or exists(select 1 from auth.users u where lower(u.email)=q.login_email and u.id<>q.auth_user_id)
 or exists(select 1 from storage.objects o where o.owner=q.auth_user_id or o.owner_id=q.auth_user_id::text)
 then raise exception '다른 연결·저장 자료 또는 인증 정보 변경이 확인되어 정리를 중지합니다.' using errcode='PT409'; end if;
 -- Block any application FK referencing this Auth identity, including ON DELETE CASCADE or SET NULL.
 -- No relation or identifier values are accepted from the caller.
 for ref in
  select n.nspname,c.relname,co.conkey,co.confkey,a.attname,pa.attname as parent_column
  from pg_catalog.pg_constraint co
  join pg_catalog.pg_class c on c.oid=co.conrelid
  join pg_catalog.pg_namespace n on n.oid=c.relnamespace
  left join pg_catalog.pg_attribute a on a.attrelid=c.oid and a.attnum=co.conkey[1]
  left join pg_catalog.pg_attribute pa on pa.attrelid=co.confrelid and pa.attnum=co.confkey[1]
  where co.contype='f' and co.confrelid='auth.users'::regclass and n.nspname not in ('auth','storage')
 loop
  if cardinality(ref.conkey)<>1 or cardinality(ref.confkey)<>1 or ref.parent_column<>'id' or ref.attname is null then
   raise exception '추가 연결 구조 확인이 필요합니다.' using errcode='PT409';
  end if;
  execute format('select exists(select 1 from %I.%I where %I=$1)',ref.nspname,ref.relname,ref.attname) into linked using q.auth_user_id;
  if linked then raise exception '다른 운영 자료에 연결된 인증 계정입니다.' using errcode='PT409'; end if;
 end loop;
 if not exists(select 1 from auth.users u where u.id=q.auth_user_id) then return jsonb_build_object('status','auth_absent','login_id',p_login_id); end if;
 perform private.practicum_log('authorize_training_auth_delete','practicum_member',q.person_id::text,org);
 return jsonb_build_object('status','authorized','login_id',p_login_id,'auth_user_id',q.auth_user_id,'email',q.login_email);
end $$;
create or replace function public.practicum_training_auth_delete_authorize(p_login_id text,p_confirmation text)
returns jsonb language sql volatile security invoker set search_path='' as $$ select private.practicum_training_auth_delete_authorize(p_login_id,p_confirmation) $$;
revoke all on function private.practicum_training_auth_delete_authorize(text,text),public.practicum_training_auth_delete_authorize(text,text) from public,anon,authenticated;
grant execute on function private.practicum_training_auth_delete_authorize(text,text),public.practicum_training_auth_delete_authorize(text,text) to authenticated;
notify pgrst,'reload schema';
commit;
