begin;
alter table private.practicum_shared_posts add column audience_all boolean not null default false;
alter table private.practicum_shared_posts add constraint practicum_shared_global_notice_check check(not audience_all or (institution_id='foundation' and kind='notice'));
create index practicum_shared_posts_global_idx on private.practicum_shared_posts(created_at desc) where audience_all;
create or replace function private.practicum_shared_scope(p_org text,p_person uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare org text;
begin
 if p_person is not null then
   select institution_id into org from public.people where id=p_person and private.practicum_owner(p_person,false);
   if org is null or p_org is not null then raise exception '본인 기관 자료만 조회할 수 있습니다.' using errcode='42501'; end if;
 else
   if p_org='all' then
     if (select auth.uid()) is null or not coalesce(private.current_role() in ('super_admin','foundation_admin'),false) then raise exception '전체 기관 공지는 재단관리자 이상만 관리할 수 있습니다.' using errcode='42501'; end if;
   elsif p_org is null or not coalesce(private.practicum_manager(p_org),false) then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
   org:=p_org;
 end if;
 return org;
end $$;
create or replace function private.practicum_shared_list(p_org text,p_person uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from
 (select id,kind,title,body,published,file_name,created_at,updated_at,audience_all from private.practicum_shared_posts
 where ((p_person is not null and published and (audience_all or institution_id=org)) or (p_person is null and ((org='all' and audience_all) or (org<>'all' and not audience_all and institution_id=org)))) order by created_at desc limit 200)x);
end $$;
create or replace function private.practicum_shared_file(p_org text,p_person uuid,p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 select jsonb_build_object('name',file_name,'type',file_type,'data',encode(file_data,'base64')) into result
 from private.practicum_shared_posts where id=p_id and file_data is not null and ((p_person is not null and published and (audience_all or institution_id=org)) or (p_person is null and ((org='all' and audience_all) or (org<>'all' and not audience_all and institution_id=org))));
 if not found then raise exception '열람할 수 없는 자료입니다.' using errcode='42501'; end if;
 return result;
end $$;
create or replace function private.practicum_shared_save(p_org text,p_id uuid,p_kind text,p_title text,p_body text,p_published boolean,p_file_name text,p_file_type text,p_file_data text,p_expected timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; bytes bytea; org text; storage_org text;
begin
 org:=private.practicum_shared_scope(p_org,null);
 storage_org:=case when org='all' then 'foundation' else org end;
 if org='all' and p_kind is distinct from 'notice' then raise exception '전체 기관에는 공지만 등록할 수 있습니다.'; end if;
 if p_kind not in ('notice','resource') or p_kind is null or length(trim(coalesce(p_title,''))) not between 1 and 120 or length(coalesce(p_body,''))>10000 or p_published is null then raise exception '제목과 내용을 확인해 주세요.'; end if;
 if p_file_data is not null then
  if length(p_file_data)>2796204 or length(coalesce(p_file_name,'')) not between 1 and 180 or p_file_type not in ('application/pdf','image/png','image/jpeg','text/plain') or p_file_type is null then raise exception '첨부파일 형식 또는 크기를 확인해 주세요.'; end if;
  bytes:=decode(p_file_data,'base64');
  if octet_length(bytes) not between 1 and 2097152 or
    (p_file_type='application/pdf' and substring(bytes from 1 for 5)<>decode('255044462d','hex')) or
    (p_file_type='image/png' and substring(bytes from 1 for 8)<>decode('89504e470d0a1a0a','hex')) or
    (p_file_type='image/jpeg' and substring(bytes from 1 for 3)<>decode('ffd8ff','hex')) then raise exception '첨부파일 내용을 확인해 주세요.'; end if;
 end if;
 if p_id is null then
  insert into private.practicum_shared_posts(institution_id,kind,title,body,published,file_name,file_type,file_data,audience_all)
  values(storage_org,p_kind,trim(p_title),coalesce(p_body,''),p_published,case when bytes is not null then p_file_name end,case when bytes is not null then p_file_type end,bytes,org='all') returning id into result;
 else
  update private.practicum_shared_posts set kind=p_kind,title=trim(p_title),body=coalesce(p_body,''),published=p_published,
    file_name=case when bytes is not null then p_file_name else file_name end,file_type=case when bytes is not null then p_file_type else file_type end,
    file_data=coalesce(bytes,file_data),updated_at=clock_timestamp()
  where id=p_id and institution_id=storage_org and audience_all=(org='all') and updated_at=p_expected returning id into result;
  if not found then raise exception '자료가 변경되었거나 수정 권한이 없습니다. 다시 조회해 주세요.' using errcode='42501'; end if;
 end if;
 perform private.practicum_log(case when p_id is null then 'create' else 'edit' end,case when org='all' then 'practicum_global_notice' else 'practicum_shared_post' end,result::text,storage_org);
 return result;
end $$;

notify pgrst,'reload schema';
commit;
