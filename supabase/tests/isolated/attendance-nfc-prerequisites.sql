\set ON_ERROR_STOP on
-- Disposable database guard. Do not deploy this file to hosted Supabase.
DO $$ BEGIN
  IF current_database()<>'bridge_attendance_fixture'
    THEN RAISE EXCEPTION 'ATTENDANCE FIXTURE DATABASE REQUIRED'; END IF;
END $$;
BEGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE SCHEMA auth;
CREATE SCHEMA private;
CREATE SCHEMA fixture;

CREATE TABLE auth.users (id uuid PRIMARY KEY);
CREATE TABLE public.institutions (id text PRIMARY KEY, name text NOT NULL);
CREATE TABLE public.cohorts (
  id uuid PRIMARY KEY, institution_id text NOT NULL REFERENCES public.institutions(id)
);
CREATE TABLE public.people (
  id uuid PRIMARY KEY, cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  institution_id text NOT NULL REFERENCES public.institutions(id),
  role text NOT NULL, status text NOT NULL
);
CREATE TABLE public.staff_profiles (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id),
  institution_id text, role text NOT NULL, status text NOT NULL
);
CREATE TABLE private.practicum_members (
  person_id uuid PRIMARY KEY REFERENCES public.people(id),
  user_id uuid NOT NULL REFERENCES auth.users(id),
  revoked_at timestamptz
);
CREATE TABLE private.practicum_days (
  cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  practice_date date NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(cohort_id,practice_date)
);

CREATE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT NULLIF(current_setting('fixture.user_id',true),'')::uuid
$$;
CREATE FUNCTION private.practicum_owner(p_person uuid,p_edit boolean DEFAULT false)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM private.practicum_members m
    JOIN public.people p ON p.id=m.person_id
    JOIN public.cohorts c ON c.id=p.cohort_id AND c.institution_id=p.institution_id
    WHERE m.person_id=p_person AND m.user_id=(SELECT auth.uid())
      AND m.revoked_at IS NULL AND p.role='trainee'
      AND p.status<>'withdrawn' AND (NOT p_edit OR p.status<>'completed')
  )
$$;
CREATE FUNCTION private.practicum_manager(p_institution text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.staff_profiles s
    WHERE s.user_id=(SELECT auth.uid()) AND s.status='active'
      AND (s.role IN ('super_admin','foundation_admin')
        OR (s.role='institution_admin' AND s.institution_id=p_institution))
  )
$$;

INSERT INTO auth.users(id) VALUES
 ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'),
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');
INSERT INTO public.institutions(id,name) VALUES ('A','Fixture institution A'),('B','Fixture institution B');
INSERT INTO public.cohorts(id,institution_id) VALUES
 ('33333333-3333-4333-8333-333333333333','A'),
 ('44444444-4444-4444-8444-444444444444','B');
INSERT INTO public.people(id,cohort_id,institution_id,role,status) VALUES
 ('55555555-5555-4555-8555-555555555555','33333333-3333-4333-8333-333333333333','A','trainee','in_progress'),
 ('66666666-6666-4666-8666-666666666666','44444444-4444-4444-8444-444444444444','B','trainee','in_progress');
INSERT INTO private.practicum_members(person_id,user_id) VALUES
 ('55555555-5555-4555-8555-555555555555','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 ('66666666-6666-4666-8666-666666666666','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
INSERT INTO public.staff_profiles(user_id,institution_id,role,status) VALUES
 ('11111111-1111-4111-8111-111111111111','A','institution_admin','active'),
 ('22222222-2222-4222-8222-222222222222','B','institution_admin','active');
INSERT INTO private.practicum_days(cohort_id,practice_date)
SELECT c.id, timezone('Asia/Seoul',statement_timestamp())::date + d.off
FROM public.cohorts c CROSS JOIN (VALUES(-1),(0),(1)) d(off);

CREATE FUNCTION fixture.assert(ok boolean, label text) RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  IF ok IS DISTINCT FROM true THEN RAISE EXCEPTION 'FAIL: %',label; END IF;
  RAISE NOTICE 'PASS: %',label;
END $$;
CREATE FUNCTION fixture.expect_error(command text,expected_state text,label text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE got_state text;
BEGIN
  BEGIN
    EXECUTE command;
  EXCEPTION WHEN OTHERS THEN
    GET STACKED DIAGNOSTICS got_state=RETURNED_SQLSTATE;
    IF expected_state IS NOT NULL AND got_state<>expected_state THEN
      RAISE EXCEPTION 'FAIL: %, expected SQLSTATE %, got %',label,expected_state,got_state;
    END IF;
    RAISE NOTICE 'PASS: % (state=%)',label,got_state;
    RETURN;
  END;
  RAISE EXCEPTION 'FAIL: % was unexpectedly allowed',label;
END $$;
COMMIT;
