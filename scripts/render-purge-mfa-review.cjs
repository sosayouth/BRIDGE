"use strict";
const fs=require("node:fs");
const path=require("node:path");

// REVIEW-ONLY: generates SQL text. It never connects to Supabase or applies a migration.
const sourcePath=path.resolve(__dirname,"..","backend","eorapshow_practicum_purge_cohort.sql");
const functionStart="create function private.practicum_purge_cohort(";
const firstLock="  perform 1 from public.cohorts c where c.id = p_cohort and c.name = p_name for update;";
const currentPermission=[
  "  if not private.practicum_can_purge_cohort() then",
  "    raise exception '연결된 실습 기록의 삭제는 최고관리자 권한이 필요합니다.' using errcode = '42501';",
  "  end if;"
].join("\n");
const extraGuard=[
  "  -- Supplemental AAL2; keep the existing live staff authorization.",
  "  if not private.practicum_high_risk_aal2_allowed() then",
  "    raise exception '최고관리자 추가 인증(AAL2)이 필요합니다.' using errcode = '42501';",
  "  end if;",
  ""
].join("\n");
function renderCandidate(source){
  const begin=source.indexOf(functionStart);
  if(begin<0||source.indexOf(functionStart,begin+functionStart.length)>=0)
    throw Error("Exact purge function signature must appear once");
  const rest=source.slice(begin);
  const end=rest.indexOf("\n$$;");
  if(end<0)throw Error("Purge SQL terminator not found");
  const original=rest.slice(0,end+"\n$$;".length);
  if(original.split(currentPermission).length!==2)
    throw Error("Existing business authorization differs from reviewed baseline");
  if(original.includes("private.practicum_high_risk_aal2_allowed()"))
    throw Error("AAL2 is already present; review the live function instead");
  if(original.split(firstLock).length!==2)
    throw Error("Expected first lock is missing or duplicated");
  if(original.indexOf(currentPermission)>original.indexOf(firstLock))
    throw Error("Existing business permission must precede any data lock");
  const revised=original
    .replace("create function private.","create or replace function private.")
    .replace(currentPermission+"\n\n"+firstLock,currentPermission+"\n\n"+extraGuard+"\n"+firstLock);
  const business=revised.indexOf("private.practicum_can_purge_cohort()");
  const aal2=revised.indexOf("private.practicum_high_risk_aal2_allowed()");
  const lock=revised.indexOf(firstLock);
  if(business<0||aal2<=business||lock<=aal2)
    throw Error("Both authorization checks must precede the first lock");
  if(!revised.includes("return private.practicum_delete_cohort(p_cohort, p_name);"))
    throw Error("Existing cohort deletion flow must be preserved");
  return [
    "-- REVIEW-ONLY SQL CANDIDATE. DO NOT APPLY TO OPERATING SUPABASE.",
    "-- Prerequisites: verified MFA devices/recovery, real GoTrue isolated acceptance,",
    "-- server-function drift review, backup, approval, and rollback drill.",
    "-- private.practicum_high_risk_aal2_allowed() must pass live-session/RLS tests.",
    revised.trimEnd(),""
  ].join("\n");
}
if(require.main===module)
  process.stdout.write(renderCandidate(fs.readFileSync(sourcePath,"utf8")));
module.exports={renderCandidate};
