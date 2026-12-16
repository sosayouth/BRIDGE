-- Apply only to reviewed live function definitions; preserve permissions and all unrelated logic.
-- Future scheduled diaries: open and save drafts; no official submission before their day.
do $advance$
declare original text; revised text;
begin
  original:=pg_get_functiondef('private.practicum_open(uuid,date,uuid)'::regprocedure);
  if position('and not d.cancelled and d.practice_date<=timezone(''Asia/Seoul'',now())::date for share of d;' in original)=0 then raise exception 'Open function anchor drift'; end if;
  revised:=replace(original,'and not d.cancelled and d.practice_date<=timezone(''Asia/Seoul'',now())::date for share of d;','and not d.cancelled for share of d;');
  revised:=replace(revised,'아직 작성할 수 있는 실습일이 아닙니다.','등록되어 있고 취소되지 않은 실습일을 선택해 주세요.');
  execute revised;
  original:=pg_get_functiondef('private.practicum_save(uuid,integer,jsonb,text,text,boolean)'::regprocedure);
  if position('  select * into details from private.practicum_context(p_work);' in original)=0 or position('해당 실습일 전에는 임시저장만 가능합니다.' in original)>0 then raise exception 'Save function anchor drift'; end if;
  revised:=replace(original,'  select * into details from private.practicum_context(p_work);', $guard$  select * into details from private.practicum_context(p_work);
  if p_submit and details.day is not null and details.day>timezone('Asia/Seoul',now())::date then
    raise exception '해당 실습일 전에는 임시저장만 가능합니다.' using errcode='PT422'; end if;$guard$);
  execute revised;
end $advance$;
notify pgrst,'reload schema';
