\set ON_ERROR_STOP on
DO $$ BEGIN
 IF current_database()<>'bridge_closeout_fixture'
 OR to_regclass('private.practicum_closeout_state') IS NULL
 THEN RAISE EXCEPTION 'Original closeout candidate missing from isolated fixture'; END IF;
END $$;
begin;
select set_config('fixture.user_id','33333333-3333-4333-8333-333333333333',true);

select fixture.assert(
 (public.practicum_closeout_list('11111111-1111-4111-8111-111111111111')->'items')='[]'::jsonb,
 'active institution A administrator initially sees empty ledger'
);
select fixture.expect_error($cmd$
  select public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','evaluation_sent','recorded',0,
    'QA-EVAL-000001',current_date,'Evaluate before discrepancy verification'
  )
$cmd$,'PT422','cannot mark evaluation submitted before discrepancy review');
select fixture.expect_error($cmd$
  select public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','recorded',0,
    'email@example.org',current_date,'Sensitive reference must not be accepted'
  )
$cmd$,'22023','reject email as evidence reference');
select fixture.expect_error($cmd$
  select public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','recorded',0,
    'QA-CHECK-000001',timezone('Asia/Seoul',now())::date+1,'Future handling must not be accepted'
  )
$cmd$,'22023','reject future processing date');
select fixture.expect_error($cmd$
  select public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','recorded',0,
    'QA-CHECK-000001',current_date,'short'
  )
$cmd$,'22023','reject missing manager evidence detail');
select fixture.assert(
 (public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','recorded',0,
    'QA-CHECK-000001',current_date,'Daily attendance and reviewed diaries were crosschecked'
  )->>'revision')='1',
 'first verified discrepancy review writes revision one'
);
select fixture.assert(
 (select count(*)=1 from private.practicum_closeout_events
   where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 'first stage creates exactly one append-only event'
);
select fixture.expect_error($cmd$
  select public.practicum_closeout_record(
    'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','recorded',0,
    'QA-CHECK-000001',current_date,'Stale retry must be rejected'
  )
$cmd$,'PT422','same expected revision cannot overwrite another manager save');
select fixture.assert(
 (select count(*)=1 from private.practicum_closeout_events
   where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 'failed duplicate save does not insert a second event'
);

select public.practicum_closeout_record(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','evaluation_sent','recorded',0,
 'QA-EVAL-000001',current_date,'Evaluation sent through the approved outside process'
);
select public.practicum_closeout_record(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','official_registered','recorded',0,
 'QA-REGISTER-000001',current_date,'External training record was separately registered'
);
select public.practicum_closeout_record(
 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','certificate_issued','recorded',0,
 'QA-CERT-000001',current_date,'Certificate issuance was independently verified'
);
select fixture.assert(
 (select count(*)=4 from private.practicum_closeout_state
 where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' and status='recorded'),
 'all four stages are distinct evidence-bearing administrative records'
);
select fixture.assert(
 jsonb_array_length(public.practicum_closeout_history('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))=4,
 'history exposes four audit records only to the same institution manager'
);

select fixture.assert(
 not has_table_privilege('authenticated','private.practicum_closeout_events','SELECT')
 and not has_table_privilege('authenticated','private.practicum_closeout_events','UPDATE')
 and not has_table_privilege('anon','private.practicum_closeout_state','INSERT')
 and not has_function_privilege('anon','public.practicum_closeout_list(uuid)','EXECUTE')
 and not has_function_privilege('anon','public.practicum_closeout_record(uuid,text,text,integer,text,date,text)','EXECUTE'),
 'event table and public RPCs deny anonymous or table-level write access'
);

select set_config('fixture.user_id','44444444-4444-4444-8444-444444444444',true);
select fixture.expect_error($cmd$
 select public.practicum_closeout_list('11111111-1111-4111-8111-111111111111')
$cmd$,'42501','other institution manager cannot list A closeout records');
select fixture.expect_error($cmd$
 select public.practicum_closeout_history('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
$cmd$,'42501','other institution manager cannot read student event history');
select fixture.expect_error($cmd$
 select public.practicum_closeout_record(
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','pending',1,
   null,null,'A manager from B cannot reopen A closeout actions'
 )
$cmd$,'42501','other institution manager cannot change closeout records');
select fixture.assert(
 (public.practicum_closeout_list('22222222-2222-4222-8222-222222222222')->'items')='[]'::jsonb,
 'active B manager may view own institution ledger'
);

select set_config('fixture.user_id','55555555-5555-4555-8555-555555555555',true);
select fixture.expect_error($cmd$
 select public.practicum_closeout_record(
   'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','pending',1,
   null,null,'Instructor cannot perform manager-only final closeout'
 )
$cmd$,'42501','instructor cannot record final administrator approvals');
select set_config('fixture.user_id','66666666-6666-4666-8666-666666666666',true);
select fixture.expect_error($cmd$
 select public.practicum_closeout_list('11111111-1111-4111-8111-111111111111')
$cmd$,'42501','inactive institution manager is denied');

select set_config('fixture.user_id','33333333-3333-4333-8333-333333333333',true);
select fixture.expect_error($cmd$
 select public.practicum_closeout_record(
   'cccccccc-cccc-4ccc-8ccc-cccccccccccc','discrepancy_reviewed','recorded',0,
   'QA-CHECK-000001',current_date,'Withdrawn learner cannot be processed'
 )
$cmd$,'42501','withdrawn learner cannot be administratively closed out');
select fixture.assert(
 (public.practicum_closeout_record(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','discrepancy_reviewed','pending',1,
  null,null,'New attendance correction requires another manual verification'
 )->>'revision')='2',
 'reopening an already recorded stage preserves historical event and advances revision'
);
select fixture.assert(
 (select count(*)=5 from private.practicum_closeout_events where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 'reopening preserves five immutable event snapshots'
);
select fixture.assert(
 (select count(*)=1 from private.practicum_closeout_state
  where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    and stage='discrepancy_reviewed' and status='pending'
    and evidence_ref is null and event_date is null),
 'reopened stage never retains stale completion evidence in the current state'
);
select fixture.expect_error($cmd$
 select public.practicum_closeout_record(
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','evaluation_sent','recorded',1,
  'QA-EVAL-000002',current_date,'No new evaluation record while prerequisite reopens'
 )
$cmd$,'PT422','reopened prerequisite prevents next stage being re-recorded');
select fixture.assert(
 (select count(*)=5 from private.practicum_closeout_events where person_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'),
 'failed stage re-record does not append any audit event'
);

select set_config('fixture.user_id','77777777-7777-4777-8777-777777777777',true);
select fixture.assert(
 jsonb_array_length(public.practicum_closeout_history('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'))=5,
 'active foundation administrator may review both institutions'
);
select fixture.assert(
 (public.practicum_closeout_list('22222222-2222-4222-8222-222222222222')->'items')='[]'::jsonb,
 'foundation administrator may review B institution'
);
rollback;
