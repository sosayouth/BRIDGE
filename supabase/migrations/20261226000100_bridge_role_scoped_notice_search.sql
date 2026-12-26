create or replace function public.bridge_notice_search(p_query text default '')
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r text; org text;
begin
 r:=private.current_role(); org:=private.current_institution();
 if (select auth.uid()) is null or r is null or r not in ('super_admin','foundation_admin','institution_admin') or (r='institution_admin' and org is null) then
   raise exception '공지 조회 권한이 없습니다.' using errcode='42501';
 end if;
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb)
 from (select p.id,p.institution_id,p.audience_all,p.title,p.body,p.file_name,p.created_at,p.updated_at
       from private.practicum_shared_posts p
       where p.kind='notice' and p.published and not private.bridge_admin_archived('post',p.id)
       and (r in ('super_admin','foundation_admin') or p.audience_all or p.institution_id=org)
       and (coalesce(trim(p_query),'')='' or strpos(lower(coalesce(p.title,'')||' '||coalesce(p.body,'')),lower(trim(p_query)))>0)
       order by p.created_at desc limit 500) x);
end $$;
revoke all on function public.bridge_notice_search(text) from public, anon;
grant execute on function public.bridge_notice_search(text) to authenticated;