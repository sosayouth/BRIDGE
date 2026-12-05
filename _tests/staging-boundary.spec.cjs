"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {PRODUCTION_REF,validateTarget,runSmoke}=require("../scripts/check-staging-boundary.cjs");
const ref="abcdefghijklmnopqrst";
const allowed={
  url:"https://"+ref+".supabase.co/",
  ref,approved:true,anonKey:"sb_publishable_qa_synthetic_test_123456789"
};
const fixture=(changed={})=>({...allowed,...changed});
const fail=(changed,pattern)=>assert.throws(()=>validateTarget(fixture(changed)),pattern);

test("approved separate staging project ref and exact Supabase hostname accepted",()=>{
  assert.equal(PRODUCTION_REF,"yopweozdrvhfiiqohkwe");
  assert.deepEqual(validateTarget(allowed),{origin:"https://"+ref+".supabase.co",ref});
});
test("real production project ref is refused with both matching and mismatching URLs",()=>{
  fail({ref:PRODUCTION_REF,url:"https://"+PRODUCTION_REF+".supabase.co/"},/production.*forbidden/);
  fail({ref:PRODUCTION_REF},/production.*forbidden/);
  fail({url:"https://"+PRODUCTION_REF+".supabase.co/"},/must be exactly/);
});
test("staging gate refuses inactive approval, missing secrets and ambiguous project refs",()=>{
  fail({approved:false},/no explicit/);
  fail({ref:null},/invalid staging/);
  fail({ref:"NOT-VALID"},/invalid staging/);
  fail({anonKey:undefined},/key is not configured/);
  fail({anonKey:"12345"},/key is not configured/);
  fail({anonKey:allowed.anonKey+"\nunsafe"},/newline/);
  fail({anonKey:"sb_secret_synthetic_not_for_browser_123456789"},/service-role or secret/);
  fail({anonKey:"malformed-anon-key-synthetic-not-real"},/only a publishable/);
  const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
  const tokenFor=role=>encode({alg:"HS256"})+"."+encode({role})+"."+encode({fixture:true});
  fail({anonKey:tokenFor("service_role")},/only a legacy anon JWT/);
  assert.equal(validateTarget(fixture({anonKey:tokenFor("anon")})).ref,ref);
});
test("only exact https Supabase project root allowed; no redirects, alternate host or credentials",()=>{
  const bad=[
    "http://"+ref+".supabase.co/",
    "https://"+ref+".supabase.co.evil.invalid/",
    "https://user:pass@"+ref+".supabase.co/",
    "https://"+ref+".supabase.co:7777/",
    "https://"+ref+".supabase.co/rest/v1",
    "https://"+ref+".supabase.co/?ref=other",
    "https://"+ref+".supabase.co/#session",
    "https://127.0.0.1:54321/",
    "https://sosayouth.github.io/BRIDGE/",
    "https://www."+ref+".supabase.co/"
  ];
  for(const url of bad)fail({url},/hostname must be exactly/);
});
test("anonymous boundary smoke does not write, issue logins, or certify completion",async()=>{
  const original=global.fetch;
  const called=[];
  global.fetch=async (url,opts)=>{
    called.push({url,method:opts.method,headers:opts.headers,body:opts.body,
      redirect:opts.redirect});
    return {
      status:called.length===1?200:403
    };
  };
  try {
    const result=await runSmoke(allowed);
    assert.deepEqual(result,{
      staging_ref:ref,auth_health:"passed",anonymous_closeout:"denied",
      live_e2e_cases_completed:0,release_ready:false
    });
    assert.equal(called.length,2);
    assert.equal(called[0].url,"https://"+ref+".supabase.co/auth/v1/health");
    assert.equal(called[0].method,"GET");
    assert.equal(called[1].url,"https://"+ref+".supabase.co/rest/v1/rpc/practicum_closeout_list");
    assert.equal(called[1].method,"POST");
    assert.equal(called[1].redirect,"manual");
    assert.deepEqual(JSON.parse(called[1].body),{
      p_cohort:"11111111-1111-4111-8111-111111111111"
    });
    assert.equal(called[1].headers.apikey,allowed.anonKey);
    assert.equal(Object.prototype.hasOwnProperty.call(called[1].headers,"authorization"),false,
      "publishable key should not be used as a bearer JWT");
    for(const call of called){
      assert.ok(!/issue|activate|reset|generate_link|\/token/.test(call.url));
    }
  }finally{global.fetch=original;}
});
test("successful / failing / redirected closeout response fail closed",async()=>{
  const original=global.fetch;
  try {
    for(const deniedStatus of [200,204,302,404,500]){
      let call=0;
      global.fetch=async()=>{
        call+=1;
        return {status:call===1?200:deniedStatus};
      };
      await assert.rejects(runSmoke(allowed),/anonymous closeout RPC was not denied/);
    }
    global.fetch=async()=>({status:403});
    await assert.rejects(runSmoke(allowed),/Auth health endpoint is not ready/);
  }finally{global.fetch=original;}
});
test("a real staging project cannot be considered ready solely from live-anonymous smoke",()=>{
  const script=fs.readFileSync(path.resolve(__dirname,"..","scripts","check-staging-boundary.cjs"),"utf8");
  const workflow=fs.readFileSync(path.resolve(__dirname,"..",".github","workflows","bridge-staging-acceptance.yml"),"utf8");
  assert.match(script,/release_ready:false/);
  assert.match(script,/live_e2e_cases_completed:0/);
  assert.match(workflow,/workflow_dispatch:/);
  assert.match(workflow,/environment: bridge-qa-approval/);
  assert.match(workflow,/approval_confirmed == true/);
  assert.match(workflow,/vars\.BRIDGE_STAGING_URL/);
  assert.match(workflow,/secrets\.BRIDGE_STAGING_ANON_KEY/);
  assert.match(workflow,/node scripts\/check-auth-acceptance\.cjs qa\/auth-acceptance-template\.json/);
  assert.doesNotMatch(workflow,/^\s+push:|^\s+schedule:/m);
  assert.doesNotMatch(workflow,/service_role|SUPABASE_SERVICE_ROLE_KEY|apply_migration|migrate\s+up/);
});
