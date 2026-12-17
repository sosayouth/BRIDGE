-- Keep the existing authorization and approval checks of manage_staff_impl.
-- Optional display name is saved in the same transaction, without touching auth.users.
create or replace function private.manage_staff_with_name_impl(
  p_user_id uuid, p_institution_id text, p_role text, p_status text, p_display_name text
) returns void language plpgsql security definer set search_path='' as $$
declare
  v_before public.staff_profiles%rowtype;
  v_name text := btrim(coalesce(p_display_name,''));
begin
  if (select auth.uid()) is null then raise exception '로그인이 필요합니다'; end if;
  if p_role is null or p_status is null then raise exception '역할 또는 상태가 올바르지 않습니다'; end if;
  if char_length(v_name)>80 or v_name ~ '[[:cntrl:]]' then
    raise exception '담당자 이름은 80자 이하의 한 줄로 입력하세요';
  end if;
  select * into v_before from public.staff_profiles where user_id=p_user_id for update;
  -- Existing checks: active actor, target scope, self-edit, valid roles/institution, verified email.
  perform private.manage_staff_impl(p_user_id,p_institution_id,p_role,p_status);
  update public.staff_profiles set display_name=v_name,
    approved_at=case when v_before.status=p_status and v_before.role=p_role
      and v_before.institution_id is not distinct from p_institution_id
      then v_before.approved_at else approved_at end,
    approved_by=case when v_before.status=p_status and v_before.role=p_role
      and v_before.institution_id is not distinct from p_institution_id
      then v_before.approved_by else approved_by end
  where user_id=p_user_id;
end $$;
revoke execute on function private.manage_staff_with_name_impl(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function private.manage_staff_with_name_impl(uuid,text,text,text,text) to authenticated,service_role;

create or replace function public.manage_staff_with_name(
  p_user_id uuid, p_institution_id text, p_role text, p_status text, p_display_name text
) returns void language sql security invoker set search_path='' as $$
  select private.manage_staff_with_name_impl(p_user_id,p_institution_id,p_role,p_status,p_display_name)
$$;
revoke execute on function public.manage_staff_with_name(uuid,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.manage_staff_with_name(uuid,text,text,text,text) to authenticated,service_role;
notify pgrst, 'reload schema';
