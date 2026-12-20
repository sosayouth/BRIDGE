-- Scoped mail request history. Timestamps are request records, not proof of delivery.
begin;
create or replace function private.bridge_staff_mail_history_impl()
returns table(user_id uuid, requested_at timestamptz)
language sql stable security definer set search_path to ''
as $$
  select visible.user_id, greatest(u.confirmation_sent_at,u.invited_at)
  from private.bridge_staff_email_status_impl() visible
  join auth.users u on u.id=visible.user_id
$$;
revoke all on function private.bridge_staff_mail_history_impl() from public, anon;
grant execute on function private.bridge_staff_mail_history_impl() to authenticated;
create or replace function public.bridge_staff_mail_history()
returns table(user_id uuid, requested_at timestamptz)
language sql stable set search_path to ''
as $$
  select * from private.bridge_staff_mail_history_impl()
$$;
revoke all on function public.bridge_staff_mail_history() from public, anon;
grant execute on function public.bridge_staff_mail_history() to authenticated;
commit;
