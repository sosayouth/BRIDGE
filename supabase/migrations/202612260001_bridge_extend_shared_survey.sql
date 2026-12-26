create or replace function public.bridge_extend_shared_survey(p_id uuid, p_cohorts uuid[])
returns jsonb language plpgsql security definer set search_path = '' as $$
declare s private.bridge_surveys%rowtype; new_orgs text[]; merged_rounds uuid[];
begin
 if auth.uid() is null or coalesce(private.current_role() not in ('super_admin','foundation_admin'),true) then
  raise exception '전체 기관 설문 관리 권한이 없습니다.' using errcode='42501';
 end if;
 if coalesce(cardinality(p_cohorts),0) not between 1 and 100 then raise exception '참여 차수를 선택해 주세요.'; end if;
 select * into s from private.bridge_surveys where id=p_id for update;
 if not found or s.institution_id is not null or s.cohort_id is not null or s.is_template or s.deleted_at is not null or s.archived_at is not null or s.status not in ('draft','published') then
  raise exception '전체 기관의 초안 또는 게시 설문만 참여 대상을 추가할 수 있습니다.';
 end if;
 if coalesce(cardinality(s.target_institutions),0)=0 or coalesce(cardinality(s.target_cohorts),0)=0 then
  raise exception '이미 전체 기관 또는 전체 차수를 대상으로 하는 설문입니다.';
 end if;
 if exists(select 1 from unnest(p_cohorts) x where not exists(select 1 from public.cohorts c join public.institutions i on i.id=c.institution_id where c.id=x and i.is_active)) then
  raise exception '유효한 기관의 차수를 선택해 주세요.';
 end if;
 select array_agg(distinct x) into merged_rounds from unnest(s.target_cohorts||p_cohorts) x;
 if cardinality(merged_rounds)>100 then raise exception '대상 차수는 최대 100개입니다.'; end if;
 select array_agg(distinct x) into new_orgs from (
  select unnest(s.target_institutions) as x
  union all select c.institution_id from public.cohorts c where c.id=any(p_cohorts)
 ) a;
 update private.bridge_surveys set target_institutions=new_orgs,target_cohorts=merged_rounds where id=p_id;
 return jsonb_build_object('ok',true,'target_cohorts',merged_rounds);
end $$;
revoke all on function public.bridge_extend_shared_survey(uuid,uuid[]) from public,anon;
grant execute on function public.bridge_extend_shared_survey(uuid,uuid[]) to authenticated;