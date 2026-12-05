-- Only in disposable GitHub Actions PostgreSQL "bridge_auth_fixture".
-- We install the ORIGINAL AAL2 candidate unchanged, not in hosted Supabase.
\set ON_ERROR_STOP on
DO $fixture_guard$ BEGIN
  IF current_database() <> 'bridge_auth_fixture' OR to_regclass('auth.sessions') IS NULL
    THEN RAISE EXCEPTION 'MFA fixture is not a disposable GoTrue Auth database';
  END IF;
END $fixture_guard$;

-- PostgREST already checks the real JWT signature, expiry and role before
-- the request.jwt.claims GUC can be used. Never copy this trust boundary
-- into an unauthenticated non-PostgREST service.
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $auth_jwt$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb,
      '{}'::jsonb)
$auth_jwt$;

\ir high-risk-aal2-candidate.sql

-- Read-only probe: DO NOT run actual irreversible practicum purge in this test.
CREATE OR REPLACE FUNCTION public.bridge_fixture_high_risk_gate()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $gate$ SELECT private.practicum_high_risk_aal2_allowed() $gate$;

-- Deliberately fixture-only control to expire a synthetic GoTrue session.
-- It must not be included in any live or production migration.
CREATE OR REPLACE FUNCTION public.bridge_fixture_expire_mfa_session(p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $expire$
BEGIN
  UPDATE auth.sessions SET not_after = now() - interval '1 minute'
    WHERE id = p_session;
  RETURN FOUND;
END
$expire$;

REVOKE ALL ON FUNCTION public.bridge_fixture_high_risk_gate() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bridge_fixture_high_risk_gate() TO authenticated;
REVOKE ALL ON FUNCTION public.bridge_fixture_expire_mfa_session(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.bridge_fixture_expire_mfa_session(uuid) TO service_role;

DO $check$
BEGIN
  IF has_function_privilege('anon','public.bridge_fixture_high_risk_gate()','EXECUTE')
    OR has_function_privilege('authenticated',
      'private.practicum_high_risk_aal2_allowed()','EXECUTE')
    OR has_function_privilege('authenticated',
      'public.bridge_fixture_expire_mfa_session(uuid)','EXECUTE') THEN
      RAISE EXCEPTION 'MFA fixture privilege boundary violated';
  END IF;
END
$check$;
