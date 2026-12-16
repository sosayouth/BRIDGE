-- Candidate: protect registered trainee identity without deleting or relocating records.
-- Apply only after isolated database verification and release approval.
begin;
create or replace function private.practicum_preserve_person_link()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if (new.cohort_id is distinct from old.cohort_id or new.role is distinct from old.role)
    and exists (select 1 from private.practicum_members m where m.person_id=old.id)
  then
    raise exception '실습생 계정 또는 가입 정보가 연결된 경우 차수와 역할은 직접 변경할 수 없습니다. 기존 이력을 보존하고 별도 배정 절차를 이용해 주세요.' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function private.practicum_preserve_person_link() from public,anon,authenticated;
drop trigger if exists practicum_preserve_person_link on public.people;
create trigger practicum_preserve_person_link before update of cohort_id,role on public.people
for each row execute function private.practicum_preserve_person_link();
commit;
