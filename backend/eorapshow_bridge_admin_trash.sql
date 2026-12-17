begin;
-- Reversible administrative removal; the original rows are never deleted.
create table private.bridge_admin_trash(
 kind text not null check(kind in ('post','monthly','instructor','career','person')),
 id uuid not null, institution_id text not null, label text not null,
 global_notice boolean not null default false, reason text not null,
 archived_at timestamptz not null default clock_timestamp(), archived_by uuid not null,
 primary key(kind,id)
);
alter table private.bridge_admin_trash enable row level security;
revoke all on private.bridge_admin_trash from public,anon,authenticated;
create function private.bridge_admin_archived(p_kind text,p_id uuid) returns boolean
 language sql stable security definer set search_path='' as $$
 select exists(select 1 from private.bridge_admin_trash where kind=p_kind and id=p_id)
$$;
revoke all on function private.bridge_admin_archived(text,uuid) from public,anon,authenticated;
grant execute on function private.bridge_admin_archived(text,uuid) to authenticated;
create policy bridge_admin_visible on public.monthly_metrics as restrictive for select to authenticated using (not private.bridge_admin_archived('monthly',id));
create policy bridge_admin_editable on public.monthly_metrics as restrictive for update to authenticated using (not private.bridge_admin_archived('monthly',id)) with check (not private.bridge_admin_archived('monthly',id));

create policy bridge_admin_visible on public.instructor_profiles as restrictive for select to authenticated using (not private.bridge_admin_archived('instructor',id));
create policy bridge_admin_editable on public.instructor_profiles as restrictive for update to authenticated using (not private.bridge_admin_archived('instructor',id)) with check (not private.bridge_admin_archived('instructor',id));

create policy bridge_admin_visible on public.instructor_career_entries as restrictive for select to authenticated using (not private.bridge_admin_archived('career',id) and not private.bridge_admin_archived('instructor',profile_id));
create policy bridge_admin_editable on public.instructor_career_entries as restrictive for update to authenticated using (not private.bridge_admin_archived('career',id) and not private.bridge_admin_archived('instructor',profile_id)) with check (not private.bridge_admin_archived('career',id) and not private.bridge_admin_archived('instructor',profile_id));
create policy bridge_admin_insertable on public.instructor_career_entries as restrictive for insert to authenticated with check (not private.bridge_admin_archived('career',id) and not private.bridge_admin_archived('instructor',profile_id));
create policy bridge_admin_visible on public.people as restrictive for select to authenticated using (not private.bridge_admin_archived('person',id));
create policy bridge_admin_editable on public.people as restrictive for update to authenticated using (not private.bridge_admin_archived('person',id)) with check (not private.bridge_admin_archived('person',id));

create function private.bridge_admin_scope(p_org text,p_global boolean) returns void language plpgsql stable security definer set search_path='' as $$
begin
 if (select auth.uid()) is null then raise exception '관리 권한이 없습니다.' using errcode='42501'; end if;
 if p_global then perform private.practicum_shared_scope('all',null);
 elsif not coalesce(private.practicum_manager(p_org),false) then raise exception '기관 관리 권한이 없습니다.' using errcode='42501'; end if;
end $$;
create function private.bridge_admin_archive(p_kind text,p_id uuid,p_reason text,p_expected timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare org text; title text; global_post boolean:=false; stamp timestamptz; linked uuid; parent uuid;
begin
 if length(trim(coalesce(p_reason,''))) not between 1 and 250 then raise exception '삭제 사유를 입력하세요 (250자 이내).'; end if;
 case p_kind
 when 'post' then select institution_id, p.title,audience_all,updated_at into org,title,global_post,stamp from private.practicum_shared_posts p where id=p_id for update;
 when 'monthly' then select institution_id,month::text,updated_at into org,title,stamp from public.monthly_metrics where id=p_id for update;
 when 'instructor' then select institution_id,name,updated_at into org,title,stamp from public.instructor_profiles where id=p_id for update;
 when 'career' then select institution_id,duty,updated_at,profile_id into org,title,stamp,parent from public.instructor_career_entries where id=p_id for update;
 when 'person' then select institution_id,name,updated_at,cohort_id into org,title,stamp,linked from public.people where id=p_id for update;
 else raise exception '지원하지 않는 항목입니다.';
 end case;
 if org is null then raise exception '대상을 확인할 수 없습니다.' using errcode='42501';end if;
 perform private.bridge_admin_scope(org,global_post);
 if stamp is distinct from p_expected or private.bridge_admin_archived(p_kind,p_id) then raise exception '이미 변경된 자료입니다. 다시 조회하세요.';end if;
 if p_kind='person' and (linked is not null or exists(select 1 from private.practicum_members where person_id=p_id)) then raise exception '차수 또는 계정 연결 이력이 있는 명단은 삭제할 수 없습니다.';end if;
 if p_kind='career' and private.bridge_admin_archived('instructor',parent) then raise exception '담당자부터 복원하세요.';end if;
 insert into private.bridge_admin_trash(kind,id,institution_id,label,global_notice,reason,archived_by)
 values(p_kind,p_id,org,title,global_post,trim(p_reason),auth.uid());
 perform private.practicum_log('archive','bridge_admin_'||p_kind,p_id::text,org);
end $$;
create function private.bridge_admin_restore(p_kind text,p_id uuid) returns void language plpgsql security definer set search_path='' as $$
declare item private.bridge_admin_trash%rowtype;
begin
 select * into item from private.bridge_admin_trash where kind=p_kind and id=p_id for update;
 if not found then raise exception '복원할 수 없는 항목입니다.' using errcode='42501'; end if;
 perform private.bridge_admin_scope(item.institution_id,item.global_notice);
 if p_kind='career' and exists(select 1 from public.instructor_career_entries c where c.id=p_id and private.bridge_admin_archived('instructor',c.profile_id)) then raise exception '담당자를 먼저 복원하세요.';end if;
 delete from private.bridge_admin_trash where kind=p_kind and id=p_id;
 perform private.practicum_log('restore','bridge_admin_'||p_kind,p_id::text,item.institution_id);
end $$;
create function private.bridge_admin_trash_list(p_org text) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 perform private.bridge_admin_scope(p_org,p_org='all');
 return (select coalesce(jsonb_agg(to_jsonb(t) order by archived_at desc),'[]'::jsonb) from
 (select kind,id,institution_id,label,reason,archived_at,global_notice from private.bridge_admin_trash
 where p_org='all' or (institution_id=p_org and not global_notice) order by archived_at desc limit 500)t);
end $$;
-- Attachment removal retains a private audit copy; the learner endpoint can no longer return it.
create table private.bridge_shared_attachment_history(
 id bigint generated always as identity primary key, post_id uuid not null,
 file_name text not null,file_type text not null,file_data bytea not null,
 removed_at timestamptz not null default clock_timestamp(),removed_by uuid not null
);
alter table private.bridge_shared_attachment_history enable row level security;
revoke all on private.bridge_shared_attachment_history from public,anon,authenticated;
create function private.bridge_shared_attachment_remove(p_org text,p_id uuid,p_expected timestamptz) returns void language plpgsql security definer set search_path='' as $$
declare org text; item private.practicum_shared_posts%rowtype;
begin
 org:=private.practicum_shared_scope(p_org,null);
 select * into item from private.practicum_shared_posts where id=p_id and institution_id=case when org='all' then 'foundation' else org end and audience_all=(org='all') for update;
 if not found or item.updated_at is distinct from p_expected or item.file_data is null or private.bridge_admin_archived('post',p_id) then raise exception '첨부가 변경되었거나 관리 권한이 없습니다.' using errcode='42501';end if;
 insert into private.bridge_shared_attachment_history(post_id,file_name,file_type,file_data,removed_by) values(p_id,item.file_name,item.file_type,item.file_data,auth.uid());
 update private.practicum_shared_posts set file_name=null,file_type=null,file_data=null,updated_at=clock_timestamp() where id=p_id;
 perform private.practicum_log('remove_attachment','practicum_shared_post',p_id::text,item.institution_id);
end $$;
create or replace function private.practicum_shared_list(p_org text,p_person uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 return (select coalesce(jsonb_agg(to_jsonb(x) order by x.created_at desc),'[]'::jsonb) from
 (select id,kind,title,body,published,file_name,created_at,updated_at,audience_all from private.practicum_shared_posts
 where not private.bridge_admin_archived('post',id) and ((p_person is not null and published and (audience_all or institution_id=org)) or (p_person is null and ((org='all' and audience_all) or (org<>'all' and not audience_all and institution_id=org)))) order by created_at desc limit 200)x);
end $$;
create or replace function private.practicum_shared_file(p_org text,p_person uuid,p_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org text; result jsonb;
begin
 org:=private.practicum_shared_scope(p_org,p_person);
 select jsonb_build_object('name',file_name,'type',file_type,'data',encode(file_data,'base64')) into result
 from private.practicum_shared_posts where id=p_id and not private.bridge_admin_archived('post',id) and file_data is not null and ((p_person is not null and published and (audience_all or institution_id=org)) or (p_person is null and ((org='all' and audience_all) or (org<>'all' and not audience_all and institution_id=org))));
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
  where id=p_id and institution_id=storage_org and audience_all=(org='all') and updated_at=p_expected and not private.bridge_admin_archived('post',id) returning id into result;
  if not found then raise exception '자료가 변경되었거나 수정 권한이 없습니다. 다시 조회해 주세요.' using errcode='42501'; end if;
 end if;
 perform private.practicum_log(case when p_id is null then 'create' else 'edit' end,case when org='all' then 'practicum_global_notice' else 'practicum_shared_post' end,result::text,storage_org);
 return result;
end $$;


create function public.bridge_admin_archive(p_kind text,p_id uuid,p_reason text,p_expected timestamptz) returns void language sql security invoker set search_path='' as $$select private.bridge_admin_archive(p_kind,p_id,p_reason,p_expected)$$;
revoke all on function public.bridge_admin_archive(text,uuid,text,timestamptz),private.bridge_admin_archive(text,uuid,text,timestamptz) from public,anon,authenticated;
grant execute on function public.bridge_admin_archive(text,uuid,text,timestamptz),private.bridge_admin_archive(text,uuid,text,timestamptz) to authenticated;
create function public.bridge_admin_restore(p_kind text,p_id uuid) returns void language sql security invoker set search_path='' as $$select private.bridge_admin_restore(p_kind,p_id)$$;
revoke all on function public.bridge_admin_restore(text,uuid),private.bridge_admin_restore(text,uuid) from public,anon,authenticated;
grant execute on function public.bridge_admin_restore(text,uuid),private.bridge_admin_restore(text,uuid) to authenticated;
create function public.bridge_admin_trash_list(p_org text) returns jsonb language sql security invoker set search_path='' as $$select private.bridge_admin_trash_list(p_org)$$;
revoke all on function public.bridge_admin_trash_list(text),private.bridge_admin_trash_list(text) from public,anon,authenticated;
grant execute on function public.bridge_admin_trash_list(text),private.bridge_admin_trash_list(text) to authenticated;
create function public.bridge_shared_attachment_remove(p_org text,p_id uuid,p_expected timestamptz) returns void language sql security invoker set search_path='' as $$select private.bridge_shared_attachment_remove(p_org,p_id,p_expected)$$;
revoke all on function public.bridge_shared_attachment_remove(text,uuid,timestamptz),private.bridge_shared_attachment_remove(text,uuid,timestamptz) from public,anon,authenticated;
grant execute on function public.bridge_shared_attachment_remove(text,uuid,timestamptz),private.bridge_shared_attachment_remove(text,uuid,timestamptz) to authenticated;
revoke all on function private.bridge_admin_scope(text,boolean) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
