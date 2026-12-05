-- Prototype for explicit high-risk action authorization only.
-- Not installed into Supabase production and not called by existing RPCs.
-- Supabase verifies request JWTs before auth.uid()/auth.jwt() can be trusted.
create or replace function private.practicum_high_risk_aal2_allowed()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select coalesce((select auth.jwt()->>'aal')='aal2', false)
     and exists (
       select 1 from public.staff_profiles s
       where s.user_id = (select auth.uid())
         and s.role = 'super_admin'
         and s.status = 'active'
     )
$$;
revoke all on function private.practicum_high_risk_aal2_allowed() from public, anon, authenticated;
