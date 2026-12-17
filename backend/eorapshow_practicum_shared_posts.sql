begin;
create table private.practicum_shared_posts (
 id uuid primary key default gen_random_uuid(), institution_id text not null references public.institutions(id),
 kind text not null check(kind in ('notice','resource')), title text not null check(length(title) between 1 and 120),
 body text not null check(length(body)<=10000), published boolean not null default false,
 file_name text, file_data bytea, file_type text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 check ((file_name is null and file_data is null and file_type is null) or
 (file_name is not null and file_data is not null and file_type in ('application/pdf','image/png','image/jpeg','text/plain') and octet_length(file_data) between 1 and 2097152))
);
create index practicum_shared_posts_org_idx on private.practicum_shared_posts(institution_id,created_at desc);
alter table private.practicum_shared_posts enable row level security;
revoke all on private.practicum_shared_posts from public,anon,authenticated;
create function private.practicum_shared_scope(p_org text,p_person uuid) returns text language plpgsql stable security definer set search_path='' as $$
declare org text;
begin
 if p_person is not null then
   select institution_id into org from public.people where id=p_person and private.practicum_owner(p_person,false);
   if org is null or p_org is not null then raise exception '본인 기관 자료만 조회할 수 있습니다.' using errcode='42501'; end if;
 else
   if p_org is null or not private.practicum_manager(p_org) then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
   org:=p_org;
 end if;
 return org;
end $$;
create function private.practicum_shared_list(p_org text,p_person uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from
 (select id,kind,title,body,published,file_name,created_at,updated_at from private.practicum_shared_posts
 where institution_id=org and (p_person is null or published) order by created_at desc limit 200)x);
end $$;
create function private.practicum_shared_file(p_org text,p_person uuid,p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 select jsonb_build_object('name',file_name,'type',file_type,'data',encode(file_data,'base64')) into result
 from private.practicum_shared_posts where id=p_id and institution_id=org and file_data is not null and (p_person is null or published);
 if not found then raise exception '열람할 수 없는 자료입니다.' using errcode='42501'; end if;
 return result;
end $$;
create function private.practicum_shared_save(p_org text,p_id uuid,p_kind text,p_title text,p_body text,p_published boolean,p_file_name text,p_file_type text,p_file_data text,p_expected timestamptz)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid; bytes bytea;
begin
 if not private.practicum_manager(p_org) or p_org is null then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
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
  insert into private.practicum_shared_posts(institution_id,kind,title,body,published,file_name,file_type,file_data)
  values(p_org,p_kind,trim(p_title),coalesce(p_body,''),p_published,case when bytes is not null then p_file_name end,case when bytes is not null then p_file_type end,bytes) returning id into result;
 else
  update private.practicum_shared_posts set kind=p_kind,title=trim(p_title),body=coalesce(p_body,''),published=p_published,
    file_name=case when bytes is not null then p_file_name else file_name end,file_type=case when bytes is not null then p_file_type else file_type end,
    file_data=coalesce(bytes,file_data),updated_at=clock_timestamp()
  where id=p_id and institution_id=p_org and updated_at=p_expected returning id into result;
  if not found then raise exception '자료가 변경되었거나 수정 권한이 없습니다. 다시 조회해 주세요.' using errcode='42501'; end if;
 end if;
 perform private.practicum_log(case when p_id is null then 'create' else 'edit' end,'practicum_shared_post',result::text,p_org);
 return result;
end $$;
create function public.practicum_shared_list(p_org text,p_person uuid) returns jsonb language sql stable set search_path='' as $$select private.practicum_shared_list(p_org,p_person)$$;
create function public.practicum_shared_file(p_org text,p_person uuid,p_id uuid) returns jsonb language sql stable set search_path='' as $$select private.practicum_shared_file(p_org,p_person,p_id)$$;
create function public.practicum_shared_save(p_org text,p_id uuid,p_kind text,p_title text,p_body text,p_published boolean,p_file_name text,p_file_type text,p_file_data text,p_expected timestamptz) returns uuid language sql set search_path='' as $$select private.practicum_shared_save(p_org,p_id,p_kind,p_title,p_body,p_published,p_file_name,p_file_type,p_file_data,p_expected)$$;
revoke all on function private.practicum_shared_scope(text,uuid) from public,anon,authenticated;
revoke all on function private.practicum_shared_list(text,uuid),private.practicum_shared_file(text,uuid,uuid),private.practicum_shared_save(text,uuid,text,text,text,boolean,text,text,text,timestamptz),public.practicum_shared_list(text,uuid),public.practicum_shared_file(text,uuid,uuid),public.practicum_shared_save(text,uuid,text,text,text,boolean,text,text,text,timestamptz) from public,anon,authenticated;
grant execute on function private.practicum_shared_list(text,uuid),private.practicum_shared_file(text,uuid,uuid),private.practicum_shared_save(text,uuid,text,text,text,boolean,text,text,text,timestamptz),public.practicum_shared_list(text,uuid),public.practicum_shared_file(text,uuid,uuid),public.practicum_shared_save(text,uuid,text,text,text,boolean,text,text,text,timestamptz) to authenticated;
notify pgrst,'reload schema';
commit;
