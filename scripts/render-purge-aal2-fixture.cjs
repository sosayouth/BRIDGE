"use strict";
const fs=require("node:fs");
const path=require("node:path");
const {extractFunction}=require("./render-real-practicum-fixture.cjs");
const name="practicum_purge_cohort";
const anchor="  perform 1 from public.cohorts c where c.id = p_cohort and c.name = p_name for update;";
const guard="  if not private.practicum_high_risk_aal2_allowed() then\n    raise exception '추가 인증이 필요합니다.' using errcode = '42501';\n  end if;\n\n";
function candidate(source){
  const original=extractFunction(source,name);
  if(!/^create function private\.practicum_purge_cohort\(p_cohort uuid, p_name text, p_expected_impact jsonb\)/i.test(original))
    throw Error("Purge signature drift");
  if(original.includes("practicum_high_risk_aal2_allowed"))throw Error("Already modified");
  if(original.split(anchor).length!==2)throw Error("Purge lock anchor drift");
  const prefix=original.slice(0,original.indexOf(anchor));
  if(!/begin\s+if not private\.practicum_can_purge_cohort\(\) then\s+raise exception '[^']+' using errcode = '42501';\s+end if;\s*$/i.test(prefix))
    throw Error("Purge pre-lock business guard drift");
  return {original,body:original.replace(anchor,guard+anchor)};
}
function render(root=path.resolve(__dirname,"..")){
  const source=fs.readFileSync(path.join(root,"backend/eorapshow_practicum_purge_cohort.sql"),"utf8");
  const {body}=candidate(source);
  return [
    "-- Source-derived review candidate. Disposable Auth database ONLY; not a migration.",
    "\\set ON_ERROR_STOP on",
    "begin;",
    "do $$ begin if current_database() <> 'bridge_auth_fixture' then raise exception 'fixture-only purge candidate'; end if; if to_regprocedure('private.practicum_high_risk_aal2_allowed()') is null then raise exception 'missing AAL2 guard'; end if; end $$;",
    body.replace(/^create function/i,"create or replace function"),
    "revoke all on function private.practicum_purge_cohort(uuid,text,jsonb) from public, anon, authenticated;",
    "grant execute on function private.practicum_purge_cohort(uuid,text,jsonb) to authenticated;",
    "commit;"
  ].join("\n")+"\n";
}
if(require.main===module)process.stdout.write(render());
module.exports={candidate,render,anchor,guard};
