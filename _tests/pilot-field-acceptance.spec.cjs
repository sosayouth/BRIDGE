"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const {validatePilot,loadTemplate}=require("../scripts/check-pilot-field-acceptance.cjs");
test("public pilot template is valid but never ready",()=>{
  const v=loadTemplate(),r=validatePilot(v);
  assert.equal(r.readiness.planned,10);
  assert.equal(r.field.planned,12);
  assert.equal(r.field.passed,0);
  assert.equal(r.ready,false);
  assert.throws(()=>validatePilot(v,{strict:true}),/NOT READY/);
});
test("missing, duplicate, unredacted or falsely passed evidence is rejected",()=>{
  for(const mutate of [
    v=>v.field.pop(),v=>v.readiness[1].id=v.readiness[0].id,
    v=>v.field[0].status="passed",
    v=>v.field[0].evidence_id="QA-TEST",
    v=>{v.field[0].status="passed";v.field[0].evidence_id="person@example.invalid";},
    v=>v.approvals.person="synthetic",
    v=>v.unresolved_critical=-1
  ]){const v=loadTemplate();mutate(v);assert.throws(()=>validatePilot(v));}
});
test("all synthetic confirmation flags, unique cases and evidence required for strict structure",()=>{
  const v=loadTemplate();
  for(const group of [v.readiness,v.field])for(const r of group){r.status="passed";r.evidence_id="QA-TEST-"+r.id.replace("-","");}
  for(const obj of [v.environment,v.approvals])for(const k of Object.keys(obj))obj[k]=true;
  v.unresolved_critical=0;
  assert.equal(validatePilot(v,{strict:true}).ready,true);
  assert.equal(validatePilot(v).auth_and_high_risk,"separate_gate");
  for(const k of Object.keys(v.environment)){v.environment[k]=false;assert.throws(()=>validatePilot(v,{strict:true}));v.environment[k]=true;}
  v.unresolved_critical=1;assert.throws(()=>validatePilot(v,{strict:true}));v.unresolved_critical=0;
  v.field[0].status="blocked";assert.throws(()=>validatePilot(v,{strict:true}));
});
