"use strict";
const fs=require("node:fs");
const path=require("node:path");

const requiredIds=Array.from({length:8},(_,i)=>"E2E-"+String(i+1).padStart(2,"0"));
const allowedStatuses=new Set(["not_run","passed","failed","blocked"]);
const evidencePattern=/^QA-[A-Z0-9]{4,24}(?:-[A-Z0-9]{2,12})?$/;
function exactKeys(value,expected,label){
  if(!value||typeof value!=="object"||Array.isArray(value))
    throw Error(label+" must be an object");
  const actual=Object.keys(value).sort().join(",");
  if(actual!==expected.slice().sort().join(","))
    throw Error(label+" has missing or unexpected fields");
}
function validateAcceptance(data,{strict=false}={}){
  exactKeys(data,["schema_version","system","environment","approvals","cases"],"root");
  if(data.schema_version!==1||data.system!=="eorapshow-bridge")
    throw Error("Unsupported acceptance schema");
  exactKeys(data.environment,["type","separate_from_production","approved",
    "destruction_plan_approved","recovery_drill_passed"],"environment");
  if(data.environment.type!=="isolated-auth")
    throw Error("Only isolated Auth acceptance is supported");
  for(const flag of ["separate_from_production","approved",
    "destruction_plan_approved","recovery_drill_passed"])
    if(typeof data.environment[flag]!=="boolean")
      throw Error("Invalid environment approval flag");
  exactKeys(data.approvals,["operations","security"],"approvals");
  for(const flag of ["operations","security"])
    if(typeof data.approvals[flag]!=="boolean")
      throw Error("Invalid approval flag");
  if(!Array.isArray(data.cases)||data.cases.length!==8)
    throw Error("Exactly eight acceptance cases required");
  const ids=[];
  for(const item of data.cases){
    exactKeys(item,["id","role","purpose","status","evidence_id"],"case");
    if(typeof item.id!=="string"||typeof item.role!=="string"||
       typeof item.purpose!=="string"||!allowedStatuses.has(item.status))
      throw Error("Malformed acceptance case");
    if(item.purpose.length<10||item.purpose.length>180)
      throw Error("Invalid acceptance case purpose");
    if(item.evidence_id!==null&&
       (typeof item.evidence_id!=="string"||!evidencePattern.test(item.evidence_id)))
      throw Error("Evidence reference must be a redacted QA ID, never credentials or PII");
    if(item.status==="passed"&&!item.evidence_id)
      throw Error("Passed case requires a redacted evidence ID");
    if(item.status==="not_run"&&item.evidence_id!==null)
      throw Error("Unrun case cannot have evidence");
    ids.push(item.id);
  }
  if(ids.slice().sort().join(",")!==requiredIds.join(","))
    throw Error("Acceptance case IDs must be exactly E2E-01..E2E-08");
  const complete=data.cases.every(item=>item.status==="passed")&&
    data.environment.separate_from_production&&data.environment.approved&&
    data.environment.destruction_plan_approved&&data.environment.recovery_drill_passed&&
    data.approvals.operations&&data.approvals.security;
  if(strict&&!complete)
    throw Error("NOT READY: operator approval, isolated project and all eight real-account acceptance cases required");
  return {case_count:data.cases.length,passed:data.cases.filter(x=>x.status==="passed").length,ready:complete};
}
function loadTemplate(file=path.resolve(__dirname,"..","qa","auth-acceptance-template.json")){
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
if(require.main===module){
  try{
    const strict=process.argv.includes("--strict");
    const explicit=process.argv.find(arg=>arg.endsWith(".json"));
    const result=validateAcceptance(loadTemplate(explicit||undefined),{strict});
    process.stdout.write(JSON.stringify(result)+"\n");
  }catch(error){
    process.stderr.write("Auth acceptance gate: "+error.message+"\n");
    process.exitCode=1;
  }
}
module.exports={validateAcceptance,loadTemplate};
