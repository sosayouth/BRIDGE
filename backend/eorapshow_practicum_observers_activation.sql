-- Supabase Auth adds admin-supplied app metadata and confirms email after inserting auth.users.
-- Validate and link the observer at transaction end, after both updates have been applied.
create or replace function private.practicum_bind_observer_after_creation()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update private.practicum_observers o
  set user_id = u.id, activation_digest = null
  from auth.users u
  where u.id = new.id
    and u.deleted_at is null and u.email_confirmed_at is not null
    and o.id::text = u.raw_app_meta_data->>'eorapshow_observer_registration'
    and private.practicum_observer_email(o.id) = lower(u.email)
    and o.enabled and o.user_id is null and o.activation_digest is not null;
  if not found then raise exception '등록된 옵저버 계정을 확인해 주세요.'; end if;
  return null;
end;
$function$;

revoke execute on function private.practicum_bind_observer_after_creation() from public, anon, authenticated, service_role;

create constraint trigger practicum_observer_bind_after_creation
after insert on auth.users
deferrable initially deferred
for each row
when (lower(split_part(new.email, '@', 2)) = 'observer.eorapshow.invalid')
execute function private.practicum_bind_observer_after_creation();

CREATE OR REPLACE FUNCTION public.on_auth_user_created()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  ticket text := new.raw_user_meta_data->>'eorapshow_invitation';
begin
  if lower(split_part(new.email, '@', 2)) = 'observer.eorapshow.invalid' then
    return new;
  end if;
  if new.email is not null and lower(split_part(new.email,'@',2)) = 'bwyf.or.kr' then
    insert into public.staff_profiles(user_id,email,display_name)
    values (new.id, lower(new.email), coalesce(new.raw_user_meta_data->>'full_name',''))
    on conflict (user_id) do nothing;
    return new;
  end if;
  if ticket is null or ticket !~ '^[a-f0-9]{64}$' then
    raise exception '실습생 등록은 기관 담당자가 발급한 초대 링크에서 가능합니다.';
  end if;
  update private.practicum_members m
  set user_id=new.id, ticket_hash=null, ticket_expires_at=null
  from public.people p, public.cohorts c
  where p.id=m.person_id and p.cohort_id=m.cohort_id and p.role='trainee'
    and p.status in ('planned','in_progress') and c.id=m.cohort_id and c.institution_id=p.institution_id
    and m.email=lower(new.email) and m.ticket_hash=extensions.digest(ticket,'sha256')
    and m.ticket_expires_at>now() and m.revoked_at is null and m.user_id is null;
  if not found then raise exception '유효한 실습생 초대가 없습니다.'; end if;
  return new;
end;
$function$;
