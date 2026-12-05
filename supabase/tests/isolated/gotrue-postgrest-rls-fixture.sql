-- ONLY for the disposable GitHub Actions database "bridge_auth_fixture".
-- Synthetic institutions/people; never install in hosted Supabase.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'bridge_auth_fixture'
    THEN RAISE EXCEPTION 'Refusing to seed non-fixture database';
  END IF;
  IF to_regclass('auth.users') IS NULL
    THEN RAISE EXCEPTION 'GoTrue schema must be initialized first';
  END IF;
END $$;

CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD 'bridge-fixture-only';
GRANT anon, authenticated, service_role TO authenticator;
CREATE SCHEMA private;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA auth, private TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;

-- The real GoTrue JWT is verified by PostgREST before this database setting exists.
-- This fixture is not a replacement for signature/expiry checking.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT NULLIF(NULLIF(current_setting('request.jwt.claims',true),'')::jsonb->>'sub','')::uuid
$$;
GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated;

CREATE TABLE public.institutions(
  id text PRIMARY KEY, name text NOT NULL
);
CREATE TABLE public.cohorts(
  id uuid PRIMARY KEY,
  institution_id text NOT NULL REFERENCES public.institutions(id),
  name text NOT NULL, start_date date, end_date date,
  created_by uuid
);
CREATE TABLE public.people(
  id uuid PRIMARY KEY,
  cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  institution_id text NOT NULL REFERENCES public.institutions(id),
  name text NOT NULL, role text NOT NULL,
  status text NOT NULL, created_by uuid NOT NULL
);
CREATE TABLE public.staff_profiles(
  user_id uuid PRIMARY KEY,
  institution_id text, role text NOT NULL, status text NOT NULL
);
CREATE TABLE private.practicum_members(
  person_id uuid PRIMARY KEY REFERENCES public.people(id),
  cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  email text NOT NULL,
  user_id uuid,
  revoked_at timestamptz
);

-- Two entirely synthetic institutions and cohorts; no production records.
INSERT INTO public.institutions(id,name) VALUES ('A','Fixture Academy A'),('B','Fixture Academy B');
INSERT INTO public.cohorts(id,institution_id,name,start_date,end_date)
VALUES
 ('11111111-1111-4111-8111-111111111111','A','Fixture A Winter','2027-01-01','2027-03-01'),
 ('22222222-2222-4222-8222-222222222222','B','Fixture B Winter','2027-01-01','2027-03-01');
INSERT INTO public.people(id,cohort_id,institution_id,name,role,status,created_by)
VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','11111111-1111-4111-8111-111111111111','A','Fixture Trainee A','trainee','planned','00000000-0000-0000-0000-000000000001'),
 ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','22222222-2222-4222-8222-222222222222','B','Fixture Trainee B','trainee','planned','00000000-0000-0000-0000-000000000002');

CREATE OR REPLACE FUNCTION private.current_role() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT role FROM public.staff_profiles
  WHERE user_id=(SELECT auth.uid()) AND status='active' LIMIT 1 $$;
CREATE OR REPLACE FUNCTION private.current_institution() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT institution_id FROM public.staff_profiles
  WHERE user_id=(SELECT auth.uid()) AND status='active' LIMIT 1 $$;
-- Based on the production policy helper semantics reviewed on 2026-12-05.
CREATE OR REPLACE FUNCTION private.can_read(p_institution text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT coalesce(
  (SELECT role IN ('super_admin','foundation_admin') OR
       (institution_id=p_institution AND role IN ('institution_admin','instructor','viewer'))
   FROM public.staff_profiles
   WHERE user_id=(SELECT auth.uid()) AND status='active'),false) $$;
CREATE OR REPLACE FUNCTION private.can_write(p_institution text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT coalesce(
  (SELECT role IN ('super_admin','foundation_admin') OR
       (institution_id=p_institution AND role IN ('institution_admin','instructor'))
   FROM public.staff_profiles
   WHERE user_id=(SELECT auth.uid()) AND status='active'),false) $$;
CREATE OR REPLACE FUNCTION private.practicum_manager(p_institution text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT (SELECT auth.uid()) IS NOT NULL AND coalesce(
  private.current_role() IN ('super_admin','foundation_admin') OR
  (private.current_role()='institution_admin'
    AND private.current_institution()=p_institution),false) $$;

-- RLS policy names and predicates aligned to the actual policy metadata.
ALTER TABLE public.cohorts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.people ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.institutions ENABLE ROW LEVEL SECURITY;
CREATE POLICY institutions_read ON public.institutions FOR SELECT TO authenticated USING(true);
CREATE POLICY cohorts_read ON public.cohorts FOR SELECT TO authenticated USING(private.can_read(institution_id));
CREATE POLICY cohorts_insert ON public.cohorts FOR INSERT TO authenticated
  WITH CHECK (private.can_write(institution_id) AND created_by=(SELECT auth.uid()));
CREATE POLICY cohorts_update ON public.cohorts FOR UPDATE TO authenticated
  USING(private.can_write(institution_id)) WITH CHECK(private.can_write(institution_id));
CREATE POLICY people_read ON public.people FOR SELECT TO authenticated USING(private.can_read(institution_id));
CREATE POLICY people_insert ON public.people FOR INSERT TO authenticated
  WITH CHECK(private.can_write(institution_id) AND created_by=(SELECT auth.uid()));
CREATE POLICY people_update ON public.people FOR UPDATE TO authenticated
  USING(private.can_write(institution_id)) WITH CHECK(private.can_write(institution_id));
CREATE POLICY staff_read ON public.staff_profiles FOR SELECT TO authenticated
  USING(user_id=(SELECT auth.uid())
    OR private.current_role() IN ('super_admin','foundation_admin')
    OR (private.current_role()='institution_admin'
        AND institution_id=private.current_institution()));

CREATE OR REPLACE FUNCTION private.practicum_owner(p_person uuid,p_edit boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT EXISTS(
  SELECT 1 FROM private.practicum_members m
  JOIN public.people p ON p.id=m.person_id AND p.cohort_id=m.cohort_id
  JOIN public.cohorts c ON c.id=m.cohort_id AND c.institution_id=p.institution_id
  JOIN auth.users u ON u.id=m.user_id AND lower(u.email)=m.email
  WHERE m.person_id=p_person AND m.user_id=(SELECT auth.uid())
    AND u.email_confirmed_at IS NOT NULL AND m.revoked_at IS NULL
    AND p.role='trainee' AND p.status<>'withdrawn'
    AND (NOT p_edit OR p.status<>'completed')
) $$;

-- Reduced business RPC implementation with the exact public argument contract.
-- GoTrue endpoints are real; this fixture does NOT claim production RPC equivalence.
CREATE OR REPLACE FUNCTION private.practicum_issue_invite(
  p_person uuid,p_email text,p_reviewer uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE learner record; recipient text:=lower(trim(coalesce(p_email,'')));
BEGIN
  SELECT p.id,p.cohort_id,p.institution_id
    INTO learner FROM public.people p JOIN public.cohorts c
    ON c.id=p.cohort_id AND c.institution_id=p.institution_id
    WHERE p.id=p_person AND p.role='trainee'
      AND p.status IN ('planned','in_progress')
      AND private.practicum_manager(c.institution_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No permission for target cohort'
      USING errcode='42501';
  END IF;
  IF p_reviewer IS NOT NULL THEN
    RAISE EXCEPTION 'Fixture does not handle reviewer assignment' USING errcode='42501';
  END IF;
  IF recipient NOT LIKE '%@test.invalid' THEN
    RAISE EXCEPTION 'Fixture email namespace only' USING errcode='22023';
  END IF;
  INSERT INTO private.practicum_members(person_id,cohort_id,email)
  VALUES (p_person,learner.cohort_id,recipient)
  ON CONFLICT(person_id) DO UPDATE SET
    email=EXCLUDED.email,cohort_id=EXCLUDED.cohort_id,
    revoked_at=NULL;
  RETURN jsonb_build_object('email',recipient,'existing',false,'ticket','fixture-only');
END
$$;

CREATE OR REPLACE FUNCTION private.practicum_account_link_target(
  p_person uuid,p_cohort uuid,p_recovery boolean)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE target record;
BEGIN
  SELECT m.email,u.encrypted_password,u.email_confirmed_at INTO target
  FROM private.practicum_members m
  JOIN public.people p ON p.id=m.person_id AND p.cohort_id=m.cohort_id
  JOIN public.cohorts c ON c.id=m.cohort_id AND c.institution_id=p.institution_id
  JOIN auth.users u ON u.id=m.user_id AND lower(u.email)=m.email
  WHERE p.id=p_person AND (p_cohort IS NULL OR c.id=p_cohort)
    AND p.role='trainee' AND p.status<>'withdrawn' AND m.revoked_at IS NULL
    AND private.practicum_manager(c.institution_id);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'No authorized trainee account' USING errcode='42501';
  END IF;
  IF p_recovery AND (target.encrypted_password IS NULL OR
      target.email_confirmed_at IS NULL) THEN
    RAISE EXCEPTION 'Account password not initialized' USING errcode='42501';
  END IF;
  RETURN target.email;
END
$$;
CREATE OR REPLACE FUNCTION private.practicum_home()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$
 SELECT coalesce(jsonb_agg(jsonb_build_object(
   'id',p.id,'name',p.name,'cohort',c.name,
   'institution',i.name,'start_date',c.start_date,'end_date',c.end_date)
   ORDER BY c.start_date DESC NULLS LAST,c.name),'[]'::jsonb)
 FROM private.practicum_members m
 JOIN public.people p ON p.id=m.person_id
 JOIN public.cohorts c ON c.id=m.cohort_id
 JOIN public.institutions i ON i.id=c.institution_id
 WHERE m.user_id=(SELECT auth.uid())
   AND private.practicum_owner(p.id,false)
$$;

CREATE OR REPLACE FUNCTION public.practicum_issue_invite(
  p_person uuid,p_email text,p_reviewer uuid)
RETURNS jsonb LANGUAGE sql SET search_path = ''
AS $$ SELECT private.practicum_issue_invite(p_person,p_email,p_reviewer) $$;
CREATE OR REPLACE FUNCTION public.practicum_account_link_target(
  p_person uuid,p_cohort uuid,p_recovery boolean)
RETURNS text LANGUAGE sql SET search_path = ''
AS $$ SELECT private.practicum_account_link_target(p_person,p_cohort,p_recovery) $$;
CREATE OR REPLACE FUNCTION public.practicum_home()
RETURNS jsonb LANGUAGE sql STABLE SET search_path = ''
AS $$ SELECT private.practicum_home() $$;

-- GoTrue creates the user at admin generate_link. Link synthetic membership
-- to the REAL Auth UID, without processing private customer data.
CREATE OR REPLACE FUNCTION private.link_fixture_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE private.practicum_members SET user_id=NEW.id
    WHERE user_id IS NULL AND email=lower(NEW.email);
  RETURN NEW;
END
$$;
CREATE TRIGGER bridge_fixture_link_user
AFTER INSERT ON auth.users FOR EACH ROW
EXECUTE FUNCTION private.link_fixture_user();

-- Test only: service_role may mark a membership revoked.
CREATE OR REPLACE FUNCTION public.fixture_revoke_person(p_person uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
BEGIN
  UPDATE private.practicum_members SET revoked_at=now()
    WHERE person_id=p_person;
  RETURN FOUND;
END
$$;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC, anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA private FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.institutions TO authenticated;
GRANT SELECT,INSERT,UPDATE ON public.cohorts,public.people TO authenticated;
GRANT SELECT ON public.staff_profiles TO authenticated;
GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT EXECUTE ON FUNCTION private.can_read(text),private.can_write(text),
  private.current_role(),private.current_institution(),private.practicum_manager(text),
  private.practicum_owner(uuid,boolean),
  private.practicum_home(),private.practicum_issue_invite(uuid,text,uuid),
  private.practicum_account_link_target(uuid,uuid,boolean)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.practicum_home(),
  public.practicum_issue_invite(uuid,text,uuid),
  public.practicum_account_link_target(uuid,uuid,boolean)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.fixture_revoke_person(uuid) TO service_role;

-- Verify role/function exposure before launching PostgREST.
DO $$
BEGIN
  IF has_table_privilege('anon','public.people','SELECT')
    OR has_function_privilege('anon','public.practicum_home()','EXECUTE')
    OR has_function_privilege('authenticated','public.fixture_revoke_person(uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Fixture least-privilege contract violated';
  END IF;
END $$;
