"use strict";
// Offline structural summary only. Never runs a hosted operation or grants approval.
const fs=require("node:fs");
const path=require("node:path");
const pilot=require("./check-pilot-field-acceptance.cjs");
const auth=require("./check-auth-acceptance.cjs");
const statuses=new Set(["not_run","passed","failed","blocked"]);
const ids=Array.from({length:8},(_,i)=>"PG-"+String(i+1).padStart(2,"0"));
const evidence=/^QA-[A-Z0-9]{4,24}(?:-[A-Z0-9]{2,12})?$/;
function exact(o,keys){
  if(!o||typeof o!=="object"||Array.isArray(o)||Object.keys(o).sort().join(",")!==keys.slice().sort().join(","))
    throw Error("Unexpected high-risk acceptance fields");
}
function validateHighRisk(v){
  exact(v,["schema_version","system","approvals","cases"]);
  if(v.schema_version!==1||v.system!=="eorapshow-bridge")throw Error("Unsupported high-risk schema");
  exact(v.approvals,["operations","security","retention"]);
  if(Object.values(v.approvals).some(x=>typeof x!=="boolean"))throw Error("Invalid high-risk approval flag");
  if(!Array.isArray(v.cases)||v.cases.length!==8)throw Error("Exactly eight PG cases required");
  const seen=new Set();
  for(const r of v.cases){
    exact(r,["id","status","evidence_id"]);
    if(!ids.includes(r.id)||seen.has(r.id)||!statuses.has(r.status))throw Error("Invalid or duplicate PG case");
    seen.add(r.id);
    if(r.evidence_id!==null&&(typeof r.evidence_id!=="string"||!evidence.test(r.evidence_id)))throw Error("Invalid redacted evidence ID");
    if(r.status==="passed"&&!r.evidence_id)throw Error("Passed PG requires evidence");
    if(r.status==="not_run"&&r.evidence_id!==null)throw Error("Unrun PG cannot have evidence");
  }
  const passed=v.cases.filter(r=>r.status==="passed").length;
  return {planned:8,passed,blocked:v.cases.filter(r=>r.status==="blocked").length,
    structure_complete:passed===8&&Object.values(v.approvals).every(Boolean)};
}
function summarize({field,authEvidence,highRisk}){
  const p=pilot.validatePilot(field),a=auth.validateAcceptance(authEvidence),g=validateHighRisk(highRisk);
  return {
    scope:"one_institution_with_common_auth_and_high_risk_evidence",
    readiness:p.readiness,field:p.field,
    auth:{planned:a.case_count,passed:a.passed,structure_complete:a.ready},
    high_risk:g,
    field_structure_complete:p.ready,
    all_structures_complete:p.ready&&a.ready&&g.structure_complete,
    operational_authorization:false,
    evidence_verified:false,
    high_risk_activation_authorized:false
  };
}
function readJSON(filename){return JSON.parse(fs.readFileSync(filename,"utf8"));}
if(require.main===module){
  try{
    const args=process.argv.slice(2);
    if(args.length!==0&&args.length!==3)throw Error("Provide exactly three internal JSON files in field/auth/PG order, or no arguments for blank templates");
    const template=name=>path.resolve(__dirname,"..","qa",name);
    const result=summarize({field:readJSON(args[0]||template("pilot-field-acceptance-template.json")),
      authEvidence:readJSON(args[1]||template("auth-acceptance-template.json")),
      highRisk:readJSON(args[2]||template("high-risk-acceptance-template.json"))});
    process.stdout.write(JSON.stringify(result,null,2)+"\n");
  }catch{
    // Avoid printing arbitrary input content, filenames, or evidence references.
    process.stderr.write("Pilot acceptance summary: invalid or incomplete input structure.\n");
    process.exitCode=1;
  }
}
module.exports={validateHighRisk,summarize};
