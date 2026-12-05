-- Disposable schema supplement for executing the repository's actual purge SQL.
\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'bridge_auth_fixture' OR to_regclass('auth.sessions') IS NULL
 THEN RAISE EXCEPTION 'fixture-only purge schema'; END IF;
END $$;
CREATE TABLE private.practicum_assignments(id uuid PRIMARY KEY,cohort_id uuid NOT NULL REFERENCES public.cohorts(id));
CREATE TABLE private.practicum_attendance_schedule(cohort_id uuid NOT NULL REFERENCES public.cohorts(id));
CREATE TABLE private.practicum_attendance_settings(cohort_id uuid NOT NULL REFERENCES public.cohorts(id));
CREATE TABLE private.practicum_attendance_corrections(cohort_id uuid NOT NULL REFERENCES public.cohorts(id));
REVOKE ALL ON private.practicum_assignments,private.practicum_attendance_schedule,
 private.practicum_attendance_settings,private.practicum_attendance_corrections,storage.objects
 FROM PUBLIC,anon,authenticated;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
-- These dedicated cohorts are not used by any other suite.
INSERT INTO public.cohorts(id,institution_id,name) VALUES
 ('33333333-3333-4333-8333-333333333333','A','Fixture Purge Target'),
 ('44444444-4444-4444-8444-444444444444','B','Fixture Purge Unrelated');
INSERT INTO public.people(id,cohort_id,institution_id,name,role,status,created_by) VALUES
 ('33333333-3333-4333-8333-333333333334','33333333-3333-4333-8333-333333333333','A','Synthetic Target','trainee','planned','00000000-0000-0000-0000-000000000001'),
 ('44444444-4444-4444-8444-444444444445','44444444-4444-4444-8444-444444444444','B','Synthetic Unrelated','trainee','planned','00000000-0000-0000-0000-000000000001');
INSERT INTO private.practicum_members(person_id,cohort_id,email)
 SELECT id,cohort_id,'purge-'||id||'@test.invalid' FROM public.people
 WHERE cohort_id IN ('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444');
INSERT INTO private.practicum_days(cohort_id,practice_date,due_at)
 SELECT id,date '2027-01-05',timestamp '2027-01-05 18:00' FROM public.cohorts
 WHERE id IN ('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444');
INSERT INTO private.practicum_attendance(cohort_id,practice_date,person_id)
 SELECT cohort_id,date '2027-01-05',id FROM public.people
 WHERE cohort_id IN ('33333333-3333-4333-8333-333333333333','44444444-4444-4444-8444-444444444444');
INSERT INTO private.practicum_attendance_corrections SELECT cohort_id FROM private.practicum_attendance WHERE practice_date='2027-01-05';
INSERT INTO private.practicum_attendance_settings SELECT cohort_id FROM private.practicum_attendance WHERE practice_date='2027-01-05';
INSERT INTO private.practicum_attendance_schedule SELECT cohort_id FROM private.practicum_attendance WHERE practice_date='2027-01-05';
INSERT INTO private.practicum_assignments(id,cohort_id) VALUES
 ('33333333-3333-4333-8333-333333333336','33333333-3333-4333-8333-333333333333'),
 ('44444444-4444-4444-8444-444444444447','44444444-4444-4444-8444-444444444444');
INSERT INTO private.practicum_work(id,person_id,practice_date,attachment_key) VALUES
 ('33333333-3333-4333-8333-333333333335','33333333-3333-4333-8333-333333333334','2027-01-05','33333333-3333-4333-8333-333333333334/33333333-3333-4333-8333-333333333335/33333333-3333-4333-8333-333333333337.pdf'),
 ('44444444-4444-4444-8444-444444444446','44444444-4444-4444-8444-444444444445','2027-01-05','44444444-4444-4444-8444-444444444445/44444444-4444-4444-8444-444444444446/44444444-4444-4444-8444-444444444448.pdf');
INSERT INTO private.practicum_versions(work_id,version,body,due_at,attachment_key)
 SELECT id,1,'{}',timestamp '2027-01-05 18:00',attachment_key FROM private.practicum_work WHERE practice_date='2027-01-05';
INSERT INTO storage.objects(bucket_id,name)
 SELECT 'practicum-submissions',attachment_key FROM private.practicum_work WHERE practice_date='2027-01-05';
-- Original delete and purge SQL are installed by the workflow before this oracle is invoked.
CREATE FUNCTION public.bridge_fixture_purge_snapshot()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE target uuid:='33333333-3333-4333-8333-333333333333'; other uuid:='44444444-4444-4444-8444-444444444444';
BEGIN
 RETURN jsonb_build_object(
 'target_cohort',(SELECT count(*) FROM public.cohorts WHERE id=target),
 'other_cohort',(SELECT count(*) FROM public.cohorts WHERE id=other),
 'target_people',(SELECT count(*) FROM public.people WHERE cohort_id=target),
 'other_people',(SELECT count(*) FROM public.people WHERE cohort_id=other),
 'target_work',(SELECT count(*) FROM private.practicum_work WHERE id='33333333-3333-4333-8333-333333333335'),
 'other_work',(SELECT count(*) FROM private.practicum_work WHERE id='44444444-4444-4444-8444-444444444446'),
 'target_versions',(SELECT count(*) FROM private.practicum_versions WHERE work_id='33333333-3333-4333-8333-333333333335'),
 'other_versions',(SELECT count(*) FROM private.practicum_versions WHERE work_id='44444444-4444-4444-8444-444444444446'),
 'target_attendance',(SELECT count(*) FROM private.practicum_attendance WHERE cohort_id=target),
 'other_attendance',(SELECT count(*) FROM private.practicum_attendance WHERE cohort_id=other),
 'target_queue',(SELECT count(*) FROM private.practicum_cohort_file_cleanup WHERE object_name LIKE '33333333-3333-4333-8333-333333333334/%'),
 'other_queue',(SELECT count(*) FROM private.practicum_cohort_file_cleanup WHERE object_name LIKE '44444444-4444-4444-8444-444444444445/%'),
 'target_audit',(SELECT count(*) FROM private.fixture_workflow_audit WHERE id=target::text AND action='delete' AND entity='cohorts'),
 'other_audit',(SELECT count(*) FROM private.fixture_workflow_audit WHERE id=other::text AND action='delete' AND entity='cohorts'),
 'storage_objects',(SELECT count(*) FROM storage.objects WHERE name LIKE '33333333-3333-4333-8333-333333333334/%' OR name LIKE '44444444-4444-4444-8444-444444444445/%')
 );
END $$;
REVOKE ALL ON FUNCTION public.bridge_fixture_purge_snapshot() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bridge_fixture_purge_snapshot() TO service_role;
