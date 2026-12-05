\set ON_ERROR_STOP on
-- Disposable restored database only. Read-only workload, no external Auth or Storage.
DO $$ BEGIN
  IF current_database() <> 'bridge_attendance_restored'
    THEN RAISE EXCEPTION 'RESTORED FIXTURE DATABASE REQUIRED'; END IF;
END $$;
BEGIN READ ONLY;
-- Derive the corrected date from the committed fixture, not the current date.
SELECT set_config('fixture.user_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
SELECT fixture.assert(
  (SELECT count(*)=1 FROM private.practicum_attendance
   WHERE person_id='55555555-5555-4555-8555-555555555555' AND revision=5),
  'exactly one restored final correction entry');
SELECT fixture.assert(
  (SELECT (entry->>'revision')::integer=5
    AND entry->>'start_time'='08:45' AND entry->>'end_time'='18:15'
    AND entry->>'raw_start' IS NULL AND entry->>'raw_end' IS NULL
    AND jsonb_array_length(entry->'history')=3
   FROM private.practicum_attendance a
   CROSS JOIN LATERAL (SELECT private.practicum_attendance_status(
     a.person_id,a.practice_date,'77777777-7777-4777-8777-777777777777')->'entry' AS entry) x
   WHERE a.person_id='55555555-5555-4555-8555-555555555555' AND a.revision=5),
  'restored original status function returns final effective times and preserved history');
SELECT fixture.assert(
  (SELECT count(*)=2 FROM private.practicum_attendance_corrections WHERE status='approved'),
  'restored approved and manual decisions preserved');
SELECT fixture.assert(
  (SELECT count(*)=1 FROM private.practicum_attendance_corrections WHERE status='rejected'),
  'restored rejected decision preserved');
SELECT fixture.assert(
  (SELECT bool_and(NOT has_table_privilege('anon',c.oid,'SELECT')
                   AND NOT has_table_privilege('authenticated',c.oid,'SELECT')
                   AND c.relrowsecurity)
   FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='private' AND c.relkind='r' AND c.relname LIKE 'practicum_attendance%'),
  'restored attendance tables retain RLS and deny direct learner access');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_status(
    '66666666-6666-4666-8666-666666666666',current_date,'77777777-7777-4777-8777-777777777777')
$cmd$,'42501','restored status refuses different learner');
SELECT set_config('fixture.user_id','11111111-1111-4111-8111-111111111111',true);
SELECT fixture.assert(private.practicum_attendance_manager('33333333-3333-4333-8333-333333333333')='A',
  'restored manager retains own institution scope');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_manager('44444444-4444-4444-8444-444444444444')
$cmd$,'42501','restored manager refuses other institution');
ROLLBACK;
