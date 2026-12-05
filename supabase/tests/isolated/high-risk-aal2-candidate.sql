-- Prototype for an explicit high-risk action authorization boundary.
-- CI disposable PostgreSQL only; DO NOT run as a production migration.
-- Host APIs must verify the JWT signature/expiry before auth.jwt() can be trusted.
-- AAL2 alone is insufficient: verify live session membership and the staff role.
create or replace function private.practicum_high_risk_aal2_allowed()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'aal') = 'aal2', false)
     and exists (
       select 1 from auth.sessions sess
       where sess.id = (
         case when coalesce((select auth.jwt()->>'session_id'), '') ~*
             '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
           then (select auth.jwt()->>'session_id')::uuid
           else null::uuid
         end
       )
         and sess.user_id = (select auth.uid())
         and sess.aal::text = 'aal2'
         and (sess.not_after is null or sess.not_after > now())
     )
     and exists (
       select 1 from public.staff_profiles s
       where s.user_id = (select auth.uid())
         and s.role = 'super_admin'
         and s.status = 'active'
     )
$$;
revoke all on function private.practicum_high_risk_aal2_allowed() from public, anon, authenticated;
