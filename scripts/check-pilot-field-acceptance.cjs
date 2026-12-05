"use strict";
const fs=require("node:fs");
const path=require("node:path");
const ids=(prefix,n)=>Array.from({length:n},(_,i)=>prefix+"-"+String(i+1).padStart(2,"0"));
const statuses=new Set(["not_run","passed","failed","blocked"]);
const evidence=/^QA-[A-Z0-9]{4,24}(?:-[A-Z0-9]{2,12})?$/;
function exactKeys(v,keys,label){
  if(!v||typeof v!=="object"||Array.isArray(v)||Object.keys(v).sort().join(",")!==keys.slice().sort().join(","))
    throw Error(label+" missing or unexpected fields");
}
function flags(v,keys,label){
  exactKeys(v,keys,label);
  for(const k of keys)if(typeof v[k]!=="boolean")throw Error(label+" invalid flag");
  return keys.every(k=>v[k]);
}
function checkCases(rows,expected){
  if(!Array.isArray(rows)||rows.length!==expected.length)throw Error("Incorrect case count");
  const seen=new Set();
  for(const r of rows){
    exactKeys(r,["id","status","evidence_id"],"case");
    if(!expected.includes(r.id)||seen.has(r.id)||!statuses.has(r.status))throw Error("Invalid or duplicate case");
    seen.add(r.id);
    if(r.evidence_id!==null&&(typeof r.evidence_id!=="string"||!evidence.test(r.evidence_id)))throw Error("Redacted QA evidence ID required");
    if(r.status==="passed"&&!r.evidence_id)throw Error("Passed case requires evidence");
    if(r.status==="not_run"&&r.evidence_id!==null)throw Error("Unrun case cannot have evidence");
  }
  return {planned:expected.length,passed:rows.filter(r=>r.status==="passed").length,executed:rows.filter(r=>["passed","failed"].includes(r.status)).length,blocked:rows.filter(r=>r.status==="blocked").length};
}
function validatePilot(v,{strict=false}={}){
  exactKeys(v,["schema_version","system","environment","approvals","unresolved_critical","readiness","field"],"root");
  if(v.schema_version!==1||v.system!=="eorapshow-bridge")throw Error("Unsupported schema");
  const env=flags(v.environment,["separate_from_production","approved","recovery_verified","retention_approved"],"environment");
  const approved=flags(v.approvals,["operations","security"],"approvals");
  if(v.unresolved_critical!==null&&(!Number.isSafeInteger(v.unresolved_critical)||v.unresolved_critical<0))throw Error("Invalid critical defect count");
  const readiness=checkCases(v.readiness,ids("RY",10)),field=checkCases(v.field,ids("F",12));
  const ready=env&&approved&&v.unresolved_critical===0&&readiness.passed===10&&field.passed===12;
  if(strict&&!ready)throw Error("NOT READY: institution readiness, field tests, environment, critical defects and approvals incomplete");
  return {readiness,field,ready,auth_and_high_risk:"separate_gate"};
}
function loadTemplate(file=path.resolve(__dirname,"..","qa","pilot-field-acceptance-template.json")){
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
if(require.main===module){
  try{
    const result=validatePilot(loadTemplate(process.argv.slice(2).find(a=>a.endsWith(".json"))),{strict:process.argv.includes("--strict")});
    process.stdout.write(JSON.stringify(result)+"\n");
  }catch(error){process.stderr.write("Pilot field gate: "+error.message+"\n");process.exitCode=1;}
}
module.exports={validatePilot,loadTemplate};
