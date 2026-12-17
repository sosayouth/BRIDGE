\set ON_ERROR_STOP on
-- Runs original repository private.practicum_attendance_* functions on disposable DB only.
DO $$ BEGIN IF current_database()<>'bridge_attendance_fixture'
  THEN RAISE EXCEPTION 'ATTENDANCE FIXTURE DATABASE REQUIRED'; END IF; END $$;
BEGIN;
INSERT INTO private.practicum_attendance_tags(institution_id,tag) VALUES
 ('A','77777777-7777-4777-8777-777777777777'),
 ('B','88888888-8888-4888-8888-888888888888');
INSERT INTO private.practicum_attendance_settings(
 cohort_id,active_from,enabled,starts,ends,break_minutes
) VALUES
 ('33333333-3333-4333-8333-333333333333',
  timezone('Asia/Seoul',statement_timestamp())::date - 2,true,'09:00','18:00',60),
 ('44444444-4444-4444-8444-444444444444',
  timezone('Asia/Seoul',statement_timestamp())::date - 2,true,'09:00','18:00',60);

-- Explicit fixture identities. No cloud token, user email or real student is involved.
SELECT set_config('fixture.user_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);

SELECT fixture.assert(
  (private.practicum_attendance_status(
    '55555555-5555-4555-8555-555555555555',
    timezone('Asia/Seoul',statement_timestamp())::date,
    '77777777-7777-4777-8777-777777777777')->>'can_check')='true',
  'own institution QR/NFC tag permits current-day check in'
);
SELECT fixture.assert(
 (private.practicum_attendance_status('55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date,'88888888-8888-4888-8888-888888888888')->>'can_check')='true',
 'registered other institution tag permits joint training');
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_stamp('55555555-5555-4555-8555-555555555555',
 '99999999-9999-4999-8999-999999999999',timezone('Asia/Seoul',statement_timestamp())::date,'in')
$cmd$,'42501','unregistered tag rejected');
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_stamp('55555555-5555-4555-8555-555555555555',
 NULL,timezone('Asia/Seoul',statement_timestamp())::date,'in')
$cmd$,'42501','missing tag rejected');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_stamp(
    '66666666-6666-4666-8666-666666666666',
    '77777777-7777-4777-8777-777777777777',
    timezone('Asia/Seoul',statement_timestamp())::date,'in')
$cmd$,'42501','cannot record attendance for a different trainee');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_stamp(
    '55555555-5555-4555-8555-555555555555',
    '77777777-7777-4777-8777-777777777777',
    timezone('Asia/Seoul',statement_timestamp())::date - 1,'in')
$cmd$,NULL,'old QR cannot backdate a check in');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_stamp(
    '55555555-5555-4555-8555-555555555555',
    '77777777-7777-4777-8777-777777777777',
    timezone('Asia/Seoul',statement_timestamp())::date,'invalid')
$cmd$,NULL,'unsupported stamp kind rejected');
SELECT fixture.expect_error($cmd$
  SELECT private.practicum_attendance_stamp(
    '55555555-5555-4555-8555-555555555555',
    '77777777-7777-4777-8777-777777777777',
    timezone('Asia/Seoul',statement_timestamp())::date,'out')
$cmd$,NULL,'check out before check in rejected');

SELECT private.practicum_attendance_stamp(
 '55555555-5555-4555-8555-555555555555',
 '88888888-8888-4888-8888-888888888888',
 timezone('Asia/Seoul',statement_timestamp())::date,'in');
SELECT fixture.assert(
 (SELECT a.revision=1 AND a.checked_in IS NOT NULL AND a.checked_out IS NULL AND a.checkin_institution_id='B'
  FROM private.practicum_attendance a
  WHERE person_id='55555555-5555-4555-8555-555555555555'
    AND practice_date=timezone('Asia/Seoul',statement_timestamp())::date),
 'first NFC/QR check-in writes exactly one server-timestamp event'
);
-- Repeat scanning an immutable printed QR must not advance the raw attendance revision.
SELECT private.practicum_attendance_stamp(
 '55555555-5555-4555-8555-555555555555',
 '77777777-7777-4777-8777-777777777777',
 timezone('Asia/Seoul',statement_timestamp())::date,'in');
SELECT fixture.assert(
 (SELECT a.revision=1 AND a.checkin_institution_id='B' FROM private.practicum_attendance a
  WHERE person_id='55555555-5555-4555-8555-555555555555'
    AND practice_date=timezone('Asia/Seoul',statement_timestamp())::date),
 'duplicate NFC/QR scan is idempotent'
);

-- Attendance corrections must be processed against a historical scheduled day.
-- A trainee can request but cannot approve; only the active same-institution manager approves.
SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,0,'request',
 '09:00','18:00','Test-only missing badge scan',NULL);
SELECT fixture.assert(
 (SELECT count(*)=1 FROM private.practicum_attendance_corrections
  WHERE person_id='55555555-5555-4555-8555-555555555555' AND status='pending'),
 'valid trainee correction request is pending, not automatically approved'
);
SELECT fixture.assert(
 (SELECT a.revision=1 AND a.corrected_in IS NULL AND a.corrected_out IS NULL
  FROM private.practicum_attendance a
  WHERE a.person_id='55555555-5555-4555-8555-555555555555'
  AND a.practice_date=timezone('Asia/Seoul',statement_timestamp())::date - 1),
 'pending correction does not change effective attendance'
);
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,1,'request',
 '09:15','17:45','Duplicate request',NULL)
$cmd$,NULL,'second pending request rejected');
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,1,'approve',
 NULL,NULL,NULL,
 (SELECT id FROM private.practicum_attendance_corrections WHERE status='pending'))
$cmd$,'42501','trainee cannot approve own correction');

SELECT set_config('fixture.user_id','22222222-2222-4222-8222-222222222222',true);
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,1,'approve',
 NULL,NULL,NULL,
 (SELECT id FROM private.practicum_attendance_corrections WHERE status='pending'))
$cmd$,'42501','different institution manager cannot approve correction');

SELECT set_config('fixture.user_id','11111111-1111-4111-8111-111111111111',true);
SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,1,'approve',
 NULL,NULL,NULL,
 (SELECT id FROM private.practicum_attendance_corrections WHERE status='pending'));
SELECT fixture.assert(
 (SELECT a.revision=2 AND a.corrected_in='09:00'::time
  AND a.corrected_out='18:00'::time AND a.checked_in IS NULL AND a.checked_out IS NULL
  FROM private.practicum_attendance a
  WHERE a.person_id='55555555-5555-4555-8555-555555555555'
    AND a.practice_date=timezone('Asia/Seoul',statement_timestamp())::date - 1),
 'manager approval applies corrected effective times without changing raw stamps'
);
SELECT fixture.assert(
 (SELECT count(*)=1 FROM private.practicum_attendance_corrections
  WHERE status='approved' AND decided_by='11111111-1111-4111-8111-111111111111'),
 'approval retains a decision audit record'
);
SELECT fixture.expect_error($cmd$
 SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,1,'manual',
 '09:30','17:30','Stale revision',NULL)
$cmd$,NULL,'stale revision cannot overwrite a completed correction');
-- A second request can be rejected without overwriting last approved times.
SELECT set_config('fixture.user_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',true);
SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,2,'request',
 '09:30','17:30','Unverified second request',NULL);
SELECT set_config('fixture.user_id','11111111-1111-4111-8111-111111111111',true);
SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,3,'reject',
 NULL,NULL,'Insufficient supporting evidence',
 (SELECT id FROM private.practicum_attendance_corrections WHERE status='pending'));
SELECT fixture.assert(
 (SELECT a.revision=4 AND a.corrected_in='09:00'::time
  AND a.corrected_out='18:00'::time
  FROM private.practicum_attendance a
  WHERE a.person_id='55555555-5555-4555-8555-555555555555'
    AND a.practice_date=timezone('Asia/Seoul',statement_timestamp())::date - 1),
 'rejected correction leaves previously approved effective times unchanged'
);
SELECT fixture.assert(
 (SELECT count(*)=1 FROM private.practicum_attendance_corrections WHERE status='rejected'),
 'rejected request retains decision history'
);
SELECT private.practicum_attendance_adjust(
 '55555555-5555-4555-8555-555555555555',
 timezone('Asia/Seoul',statement_timestamp())::date - 1,4,'manual',
 '08:45','18:15','Manager checked the signed attendance sheet',NULL);
SELECT fixture.assert(
 (SELECT a.revision=5 AND a.corrected_in='08:45'::time AND a.corrected_out='18:15'::time
  FROM private.practicum_attendance a
  WHERE a.person_id='55555555-5555-4555-8555-555555555555'
    AND a.practice_date=timezone('Asia/Seoul',statement_timestamp())::date - 1),
 'manager manual correction is versioned and applied with audit trail'
);
SELECT fixture.assert(
 (SELECT count(*)=3 FROM private.practicum_attendance_corrections
  WHERE person_id='55555555-5555-4555-8555-555555555555'
    AND status IN ('approved','rejected')),
 'all approved rejected and manual correction decisions remain auditable'
);
ROLLBACK;
