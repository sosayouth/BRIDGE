-- REVIEW-ONLY rollback for a NEW EMPTY BRIDGE closeout deployment.
-- NEVER run automatically on a live project or if any records exist.
-- In ONE psql session, after independent change approval, execute:
--   SET bridge.closeout_rollback_approved TO 'YES';
--   \i backend/eorapshow_practicum_closeout_rollback_empty_only.sql
-- Any row in state/events causes a hard failure. A populated ledger needs a
-- separate preservation/export, retention and migration decision; DO NOT DROP.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $guard$
begin
  if coalesce(current_setting('bridge.closeout_rollback_approved',true),'') <> 'YES' then
    raise exception 'Explicit closeout rollback approval is required.' using errcode='42501';
  end if;
  if to_regclass('private.practicum_closeout_state') is null
      or to_regclass('private.practicum_closeout_events') is null then
    raise exception 'Closeout schema is missing or only partially installed; manual review required.'
      using errcode='PT422';
  end if;
end
$guard$;

-- Block concurrent writes between row-count check and DDL.
lock table private.practicum_closeout_state,private.practicum_closeout_events
  in access exclusive mode;
do $check$
begin
  if exists(select 1 from private.practicum_closeout_state limit 1)
     or exists(select 1 from private.practicum_closeout_events limit 1) then
    raise exception 'Rollback refused: closeout evidence or event records exist. Preserve records.'
      using errcode='PT422';
  end if;
end
$check$;

drop function public.practicum_closeout_list(uuid);
drop function public.practicum_closeout_record(uuid,text,text,integer,text,date,text);
drop function public.practicum_closeout_history(uuid);
drop function private.practicum_closeout_list(uuid);
drop function private.practicum_closeout_record(uuid,text,text,integer,text,date,text);
drop function private.practicum_closeout_history(uuid);
drop table private.practicum_closeout_events;
drop table private.practicum_closeout_state;
notify pgrst,'reload schema';
commit;
