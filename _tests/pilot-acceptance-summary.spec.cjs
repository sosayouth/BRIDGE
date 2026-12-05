"use strict";
const test=require("node:test"),assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path");
const {summarize,validateHighRisk}=require("../scripts/check-pilot-acceptance-summary.cjs");
const load=name=>JSON.parse(fs.readFileSync(path.resolve(__dirname,"..","qa",name),"utf8"));
const blank=()=>({field:load("pilot-field-acceptance-template.json"),authEvidence:load("auth-acceptance-template.json"),highRisk:load("high-risk-acceptance-template.json")});
function fillCases(rows){for(const r of rows){r.status="passed";r.evidence_id="QA-TEST-"+r.id.replace("-","");}}
function fillFlags(o){for(const k of Object.keys(o))if(typeof o[k]==="boolean")o[k]=true;}
test("all public templates remain not authorized with zero actual case passes",()=>{
  const r=summarize(blank());
  assert.deepEqual([r.readiness.passed,r.field.passed,r.auth.passed,r.high_risk.passed],[0,0,0,0]);
  assert.equal(r.all_structures_complete,false);
  assert.equal(r.operational_authorization,false);
  assert.equal(r.evidence_verified,false);
});
test("field and authentication structure completion cannot authorize high-risk activation",()=>{
  const v=blank();fillCases(v.field.readiness);fillCases(v.field.field);
  fillFlags(v.field.environment);fillFlags(v.field.approvals);v.field.unresolved_critical=0;
  fillCases(v.authEvidence.cases);fillFlags(v.authEvidence.environment);fillFlags(v.authEvidence.approvals);
  const r=summarize(v);
  assert.equal(r.field_structure_complete,true);assert.equal(r.auth.structure_complete,true);
  assert.equal(r.high_risk.structure_complete,false);assert.equal(r.all_structures_complete,false);
  assert.equal(r.high_risk_activation_authorized,false);
});
test("all synthetic filled structures still never grant operational approval",()=>{
  const v=blank();fillCases(v.field.readiness);fillCases(v.field.field);
  fillFlags(v.field.environment);fillFlags(v.field.approvals);v.field.unresolved_critical=0;
  fillCases(v.authEvidence.cases);fillFlags(v.authEvidence.environment);fillFlags(v.authEvidence.approvals);
  fillCases(v.highRisk.cases);fillFlags(v.highRisk.approvals);
  const r=summarize(v);
  assert.equal(r.all_structures_complete,true);assert.equal(r.operational_authorization,false);
  assert.equal(r.evidence_verified,false);assert.equal(r.high_risk_activation_authorized,false);
  v.highRisk.approvals.retention=false;assert.equal(summarize(v).all_structures_complete,false);
});
test("malformed PG rows, missing evidence and arbitrary input fields are refused",()=>{
  for(const mutate of [
    v=>v.cases.pop(),v=>v.cases[1].id=v.cases[0].id,
    v=>v.cases[0].status="passed",v=>v.cases[0].evidence_id="QA-TEST",
    v=>{v.cases[0].status="passed";v.cases[0].evidence_id="not-a-redacted-id";},
    v=>v.cases[0].notes="unexpected",v=>v.approvals.retention="true"
  ]){const v=blank().highRisk;mutate(v);assert.throws(()=>validateHighRisk(v));}
});
