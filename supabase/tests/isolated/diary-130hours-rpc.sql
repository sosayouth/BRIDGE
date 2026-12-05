-- Disposable-only public wrappers after extracting the original workflow functions.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'bridge_auth_fixture'
 OR to_regprocedure('private.practicum_save(uuid,integer,jsonb,text,text,boolean)') IS NULL
 OR to_regprocedure('private.practicum_review(uuid,integer,text,text)') IS NULL
 OR to_regprocedure('private.practicum_attendance_minutes(uuid,date)') IS NULL
 THEN RAISE EXCEPTION 'Original BRIDGE SQL functions must be installed in disposable fixture first'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.practicum_open(
  p_person uuid,p_day date,p_assignment uuid
) RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT private.practicum_open(p_person,p_day,p_assignment)
$$;
CREATE OR REPLACE FUNCTION public.practicum_save(
  p_work uuid,p_revision integer,p_body jsonb,
  p_file_key text,p_file_name text,p_submit boolean
) RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT private.practicum_save(p_work,p_revision,p_body,p_file_key,p_file_name,p_submit)
$$;
CREATE OR REPLACE FUNCTION public.practicum_review(
  p_work uuid,p_version integer,p_outcome text,p_feedback text
) RETURNS jsonb LANGUAGE sql SET search_path='' AS $$
 SELECT private.practicum_review(p_work,p_version,p_outcome,p_feedback)
$$;

-- Synthetic-only configuration, restricted to disposable service_role.
CREATE OR REPLACE FUNCTION public.fixture_assign_reviewer(p_person uuid,p_reviewer uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  UPDATE private.practicum_members m SET reviewer_id=p_reviewer
  WHERE m.person_id=p_person
    AND EXISTS(
      SELECT 1 FROM public.staff_profiles s
      JOIN public.people p ON p.id=m.person_id
      WHERE s.user_id=p_reviewer AND s.status='active'
        AND s.institution_id=p.institution_id
        AND s.role IN ('instructor','institution_admin')
    );
  RETURN FOUND;
END
$$;

-- Presence is deliberately NOT the same as a reviewed diary.
-- This fixture helper does not execute the production NFC/QR stamp RPC.
CREATE OR REPLACE FUNCTION public.fixture_seed_presence(p_person uuid,p_day date)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cohort uuid;
BEGIN
  SELECT p.cohort_id INTO cohort FROM public.people p
  JOIN private.practicum_days d ON d.cohort_id=p.cohort_id
    AND d.practice_date=p_day AND NOT d.cancelled
  WHERE p.id=p_person;
  IF cohort IS NULL THEN RETURN false; END IF;
  INSERT INTO private.practicum_attendance(
    cohort_id,practice_date,person_id,checked_in,checked_out,revision
  ) VALUES (
    cohort,p_day,p_person,
    (p_day+time '09:00') AT TIME ZONE 'Asia/Seoul',
    (p_day+time '18:00') AT TIME ZONE 'Asia/Seoul',1
  ) ON CONFLICT(cohort_id,practice_date,person_id) DO NOTHING;
  RETURN true;
END
$$;

-- A fixture-only reporting RPC, using the original live-reviewed attendance-minute function.
-- This is a test oracle, not an operational decision/certificate of completion.
CREATE OR REPLACE FUNCTION public.fixture_confirmed_hours(p_person uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  org text;target integer;actual integer;days integer;outliers integer;
BEGIN
  SELECT c.institution_id,c.target_hours INTO org,target
  FROM public.people p JOIN public.cohorts c ON c.id=p.cohort_id
  AND c.institution_id=p.institution_id WHERE p.id=p_person;
  IF org IS NULL OR NOT(
    private.practicum_owner(p_person,false)
    OR private.practicum_reviewer(p_person)
    OR private.practicum_manager(org)
  ) THEN RAISE EXCEPTION 'Fixture progress read denied' USING errcode='42501'; END IF;

  WITH day_minutes AS (
    SELECT private.practicum_attendance_minutes(p_person,d.practice_date) AS minutes
    FROM private.practicum_days d JOIN public.people p ON p.cohort_id=d.cohort_id
    WHERE p.id=p_person AND NOT d.cancelled
  )
  SELECT coalesce(sum(greatest(minutes,0)),0)::integer,
    count(*) FILTER(WHERE minutes>0)::integer,
    count(*) FILTER(WHERE minutes>0 AND (minutes<240 OR minutes>480))::integer
  INTO actual,days,outliers FROM day_minutes;

  RETURN jsonb_build_object(
    'target_minutes',target*60,
    'confirmed_minutes',actual,
    'confirmed_days',days,
    'out_of_range_days',outliers,
    'meets_numeric_fixture_standard',
      (actual>=target*60 AND days>=15 AND outliers=0)
  );
END $$;

REVOKE ALL ON FUNCTION public.practicum_open(uuid,date,uuid),
 public.practicum_save(uuid,integer,jsonb,text,text,boolean),
 public.practicum_review(uuid,integer,text,text),
 public.fixture_assign_reviewer(uuid,uuid),
 public.fixture_seed_presence(uuid,date),
 public.fixture_confirmed_hours(uuid)
 FROM PUBLIC,anon,authenticated;
REVOKE ALL ON FUNCTION private.practicum_reviewer(uuid),
 private.practicum_diary_minutes(jsonb),
 private.practicum_file_path(uuid,uuid,text),
 private.practicum_item(uuid),
 private.practicum_open(uuid,date,uuid),
 private.practicum_save(uuid,integer,jsonb,text,text,boolean),
 private.practicum_review(uuid,integer,text,text),
 private.practicum_attendance_minutes(uuid,date)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION private.practicum_reviewer(uuid),
 private.practicum_item(uuid),
 private.practicum_open(uuid,date,uuid),
 private.practicum_save(uuid,integer,jsonb,text,text,boolean),
 private.practicum_review(uuid,integer,text,text)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.practicum_open(uuid,date,uuid),
 public.practicum_save(uuid,integer,jsonb,text,text,boolean),
 public.practicum_review(uuid,integer,text,text),
 public.fixture_confirmed_hours(uuid)
 TO authenticated;
GRANT EXECUTE ON FUNCTION public.fixture_assign_reviewer(uuid,uuid),
 public.fixture_seed_presence(uuid,date)
 TO service_role;

-- Existing impersonated worker cannot directly access private submission rows.
DO $$
BEGIN
 IF has_table_privilege('authenticated','private.practicum_versions','SELECT')
 OR has_table_privilege('anon','private.practicum_work','SELECT')
 OR has_function_privilege('anon','public.practicum_save(uuid,integer,jsonb,text,text,boolean)','EXECUTE')
 OR has_function_privilege('authenticated','public.fixture_assign_reviewer(uuid,uuid)','EXECUTE')
 THEN RAISE EXCEPTION 'Disposable workflow least-privilege gate violated'; END IF;
END $$;
