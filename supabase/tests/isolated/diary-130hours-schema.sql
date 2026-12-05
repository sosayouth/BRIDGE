-- Synthetic 130-hour diary/work/review fixture. Only run after base RLS fixture.
\set ON_ERROR_STOP on
DO $$ BEGIN
  IF current_database() <> 'bridge_auth_fixture'
    OR to_regclass('private.practicum_members') IS NULL
  THEN RAISE EXCEPTION 'Disposable BRIDGE fixture is required'; END IF;
END $$;

ALTER TABLE public.cohorts ADD COLUMN target_hours integer NOT NULL DEFAULT 130 CHECK (target_hours>0);
ALTER TABLE private.practicum_members ADD COLUMN reviewer_id uuid REFERENCES public.staff_profiles(user_id);
CREATE TABLE private.practicum_templates(
  code text PRIMARY KEY,title text NOT NULL,
  fields jsonb NOT NULL CHECK(jsonb_typeof(fields)='array')
);
INSERT INTO private.practicum_templates(code,title,fields) VALUES
('diary','Fixture practice diary','[
 {"key":"goal","required":true},
 {"key":"activities","required":true},
 {"key":"learning","required":true},
 {"key":"next","required":true}
]'::jsonb);
CREATE TABLE private.practicum_days(
  cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  practice_date date NOT NULL,due_at timestamptz NOT NULL,
  cancelled boolean NOT NULL DEFAULT false,
  PRIMARY KEY(cohort_id,practice_date)
);
INSERT INTO private.practicum_days(cohort_id,practice_date,due_at)
SELECT '11111111-1111-4111-8111-111111111111'::uuid,
       date '2026-11-01'+n,
       (date '2026-11-01'+n)::timestamp+interval '18 hours'
FROM generate_series(0,16) n;
INSERT INTO private.practicum_days(cohort_id,practice_date,due_at)
SELECT '22222222-2222-4222-8222-222222222222'::uuid,
       date '2026-11-01'+n,
       (date '2026-11-01'+n)::timestamp+interval '18 hours'
FROM generate_series(0,16) n;

CREATE TABLE private.practicum_work(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES private.practicum_members(person_id),
  practice_date date,
  assignment_id uuid,
  status text NOT NULL DEFAULT 'draft'
    CHECK(status IN ('draft','submitted','changes','reviewed')),
  draft jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(draft)='object'),
  attachment_key text,attachment_name text,
  revision integer NOT NULL DEFAULT 0,
  submitted_version integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK(num_nonnulls(practice_date,assignment_id)=1),
  UNIQUE(person_id,practice_date),
  UNIQUE(person_id,assignment_id)
);
CREATE TABLE private.practicum_versions(
  work_id uuid NOT NULL REFERENCES private.practicum_work(id),
  version integer NOT NULL, body jsonb NOT NULL,
  attachment_key text,attachment_name text,
  submitted_at timestamptz NOT NULL DEFAULT now(),
  due_at timestamptz NOT NULL,
  PRIMARY KEY(work_id,version)
);
CREATE TABLE private.practicum_reviews(
  work_id uuid NOT NULL,version integer NOT NULL,
  reviewer_id uuid NOT NULL REFERENCES public.staff_profiles(user_id),
  outcome text NOT NULL CHECK(outcome IN ('changes','reviewed')),
  feedback text NOT NULL CHECK(length(feedback)<=4000),
  reviewed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(work_id,version),
  FOREIGN KEY(work_id,version) REFERENCES private.practicum_versions(work_id,version)
);
CREATE TABLE private.practicum_attendance(
  cohort_id uuid NOT NULL REFERENCES public.cohorts(id),
  practice_date date NOT NULL,person_id uuid NOT NULL REFERENCES public.people(id),
  checked_in timestamptz,checked_out timestamptz,
  corrected_in time,corrected_out time,revision integer NOT NULL DEFAULT 0,
  PRIMARY KEY(cohort_id,practice_date,person_id)
);
CREATE SCHEMA storage;
CREATE TABLE storage.objects(bucket_id text NOT NULL,name text NOT NULL);
CREATE TABLE private.fixture_workflow_audit(
  actor uuid,action text,entity text,id text,institution text,
  logged_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.practicum_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.practicum_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.practicum_work ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.practicum_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.practicum_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.practicum_attendance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.practicum_templates,private.practicum_days,
 private.practicum_work,private.practicum_versions,
 private.practicum_reviews,private.practicum_attendance,private.fixture_workflow_audit
 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.practicum_context(p_work uuid)
RETURNS TABLE(day date,fields jsonb,due_at timestamptz,institution_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT w.practice_date,t.fields,d.due_at,p.institution_id
 FROM private.practicum_work w
 JOIN public.people p ON p.id=w.person_id
 JOIN private.practicum_days d ON d.cohort_id=p.cohort_id
   AND d.practice_date=w.practice_date
 JOIN private.practicum_templates t ON t.code='diary'
 WHERE w.id=p_work
$$;
CREATE FUNCTION private.practicum_log(
  p_action text,p_entity text,p_id text,p_institution text
) RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path='' AS $$
 INSERT INTO private.fixture_workflow_audit(actor,action,entity,id,institution)
 VALUES ((SELECT auth.uid()),p_action,p_entity,p_id,p_institution)
$$;

-- The original production function bodies are loaded after this fixture,
-- generated by scripts/render-real-practicum-fixture.cjs.
