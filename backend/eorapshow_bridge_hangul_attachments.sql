begin;
-- Preserve existing constraints and document bytes; allow HWP/HWPX with bounded size.
alter table private.practicum_shared_posts drop constraint practicum_shared_posts_check;
alter table private.practicum_shared_posts add constraint practicum_shared_posts_check check (
 (file_name is null and file_data is null and file_type is null) or
 (file_name is not null and file_data is not null and file_type is not null and file_type in ('application/pdf','image/png','image/jpeg','text/plain','application/x-hwp','application/hwp+zip') and octet_length(file_data) between 1 and 2097152)
);
CREATE OR REPLACE FUNCTION private.practicum_shared_save(p_org text, p_id uuid, p_kind text, p_title text, p_body text, p_published boolean, p_file_name text, p_file_type text, p_file_data text, p_expected timestamp with time zone)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare result uuid; bytes bytea; org text; storage_org text;
begin
 org:=private.practicum_shared_scope(p_org,null);
 storage_org:=case when org='all' then 'foundation' else org end;
 if org='all' and p_kind is distinct from 'notice' then raise exception '전체 기관에는 공지만 등록할 수 있습니다.'; end if;
 if p_kind not in ('notice','resource') or p_kind is null or length(trim(coalesce(p_title,''))) not between 1 and 120 or length(coalesce(p_body,''))>10000 or p_published is null then raise exception '제목과 내용을 확인해 주세요.'; end if;
 if p_file_data is not null then
  if length(p_file_data)>2796204 or length(coalesce(p_file_name,'')) not between 1 and 180 or p_file_type not in ('application/pdf','image/png','image/jpeg','text/plain','application/x-hwp','application/hwp+zip') or p_file_type is null then raise exception '첨부파일 형식 또는 크기를 확인해 주세요.'; end if;
  bytes:=decode(p_file_data,'base64');
  if octet_length(bytes) not between 1 and 2097152 or
    (p_file_type='application/pdf' and substring(bytes from 1 for 5)<>decode('255044462d','hex')) or
    (p_file_type='image/png' and substring(bytes from 1 for 8)<>decode('89504e470d0a1a0a','hex')) or
    (p_file_type='image/jpeg' and substring(bytes from 1 for 3)<>decode('ffd8ff','hex')) or
    (p_file_type='application/x-hwp' and (lower(right(p_file_name,4))<>'.hwp' or substring(bytes from 1 for 8)<>decode('d0cf11e0a1b11ae1','hex'))) or
    (p_file_type='application/hwp+zip' and (lower(right(p_file_name,5))<>'.hwpx' or substring(bytes from 1 for 4)<>decode('504b0304','hex') or position(convert_to('application/hwp+zip','UTF8') in bytes)=0)) then raise exception '첨부파일 내용을 확인해 주세요.'; end if;
 end if;
 if p_id is null then
  insert into private.practicum_shared_posts(institution_id,kind,title,body,published,file_name,file_type,file_data,audience_all)
  values(storage_org,p_kind,trim(p_title),coalesce(p_body,''),p_published,case when bytes is not null then p_file_name end,case when bytes is not null then p_file_type end,bytes,org='all') returning id into result;
 else
  update private.practicum_shared_posts set kind=p_kind,title=trim(p_title),body=coalesce(p_body,''),published=p_published,
    file_name=case when bytes is not null then p_file_name else file_name end,file_type=case when bytes is not null then p_file_type else file_type end,
    file_data=coalesce(bytes,file_data),updated_at=clock_timestamp()
  where id=p_id and institution_id=storage_org and audience_all=(org='all') and updated_at=p_expected and not private.bridge_admin_archived('post',id) returning id into result;
  if not found then raise exception '자료가 변경되었거나 수정 권한이 없습니다. 다시 조회해 주세요.' using errcode='42501'; end if;
 end if;
 perform private.practicum_log(case when p_id is null then 'create' else 'edit' end,case when org='all' then 'practicum_global_notice' else 'practicum_shared_post' end,result::text,storage_org);
 return result;
end $function$;

notify pgrst,'reload schema';
commit;
