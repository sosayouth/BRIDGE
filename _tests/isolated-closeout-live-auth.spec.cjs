"use strict";
// Genuine GoTrue email/password tokens -> genuine PostgREST JWT signature -> exact
// SQL candidate private.practicum_closeout_* RPCs on disposable PostgreSQL.
// This test never contacts a hosted project or sends email.
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHmac,randomBytes}=require("node:crypto");

const authSource=process.env.BRIDGE_LOCAL_GOTRUE_URL;
const restSource=process.env.BRIDGE_LOCAL_POSTGREST_URL;
const secret=process.env.BRIDGE_LOCAL_GOTRUE_JWT_SECRET;
function loopback(value){
  const url=new URL(value);
  if(url.protocol!=="http:"||!["127.0.0.1","localhost","::1"].includes(url.hostname))
    throw Error("Only disposable localhost endpoints are allowed");
  return url.origin;
}
if(!authSource||!restSource||!secret||secret.length<32)
  throw Error("Isolated GoTrue/PostgREST and test JWT key are required");
const auth=loopback(authSource),rest=loopback(restSource);

function serviceRoleToken(){
  const enc=object=>Buffer.from(JSON.stringify(object)).toString("base64url");
  const now=Math.floor(Date.now()/1000);
  const contents=enc({alg:"HS256",typ:"JWT"})+"."+enc({
    aud:"authenticated",role:"service_role",iss:"supabase",iat:now,exp:now+1800
  });
  return contents+"."+createHmac("sha256",secret).update(contents).digest("base64url");
}
const service=serviceRoleToken();
const unique=randomBytes(8).toString("hex");
const password="SyntheticCloseout"+randomBytes(12).toString("base64url")+"Ab1!";
const cohortA="11111111-1111-4111-8111-111111111111";
const cohortB="22222222-2222-4222-8222-222222222222";
const personA="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const personB="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const eventDate=new Date(Date.now()-86400000).toISOString().slice(0,10);

async function request(base,url,method="GET",body,token=undefined,prefer=undefined){
  const headers={"content-type":"application/json"};
  if(token)headers.authorization="Bearer "+token;
  if(prefer)headers.Prefer=prefer;
  const response=await fetch(base+url,{
    method,headers,signal:AbortSignal.timeout(15000),
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  const data=await response.json().catch(()=>null);
  return {status:response.status,data};
}
const authCall=(url,method,body,token=service)=>request(auth,url,method,body,token);
const restCall=(url,method,body,token,prefer)=>request(rest,url,method,body,token,prefer);
const rpc=(name,params,token)=>restCall("/rpc/"+name,"POST",params,token);
const list=(cohort,token)=>rpc("practicum_closeout_list",{p_cohort:cohort},token);
const history=(person,token)=>rpc("practicum_closeout_history",{p_person:person},token);
const record=(person,stage,status,revision,token,options={})=>rpc("practicum_closeout_record",{
  p_person:person,p_stage:stage,p_status:status,p_expected_revision:revision,
  p_evidence_ref:status==="recorded"?(options.evidence||"QA-CLOSEOUT-20261205"):null,
  p_event_date:status==="recorded"?(options.date||eventDate):null,
  p_note:options.note||"Independent synthetic administrator evidence for this stage"
},token);

async function createUser(kind){
  const email="bridge-closeout-"+kind+"-"+unique+"@test.invalid";
  const created=await authCall("/admin/users","POST",{
    email,password,email_confirm:true
  });
  assert.ok([200,201].includes(created.status),"GoTrue user creation "+kind+": "+created.status);
  assert.ok(created.data?.id,"GoTrue must return an actual Auth UUID");
  const login=await authCall("/token?grant_type=password","POST",{email,password});
  assert.equal(login.status,200,"Actual GoTrue login for "+kind);
  assert.ok(login.data?.access_token);
  return {id:created.data.id,token:login.data.access_token};
}
function denied(result,code,label){
  assert.equal(result.status,code,label+": HTTP "+result.status);
}

test("GoTrue-signed real-role closeout acceptance and append-only changes over PostgREST",{timeout:90000},async()=>{
  assert.equal((await fetch(auth+"/health")).status,200);
  assert.equal((await fetch(rest+"/")).status,200);
  const account={};
  for(const name of ["adminA","adminB","instructorA","viewerA","foundation","traineeA"]){
    account[name]=await createUser(name);
  }
  const profiles=[
    {key:"adminA",org:"A",role:"institution_admin"},
    {key:"adminB",org:"B",role:"institution_admin"},
    {key:"instructorA",org:"A",role:"instructor"},
    {key:"viewerA",org:"A",role:"viewer"},
    {key:"foundation",org:null,role:"foundation_admin"}
  ].map(({key,org,role})=>({
    user_id:account[key].id,institution_id:org,role,status:"active"
  }));
  const seeded=await restCall("/staff_profiles","POST",profiles,service,"return=minimal");
  assert.equal(seeded.status,201,"Synthetic staff mapping must be stored through real PostgREST");

  const a=account.adminA.token,b=account.adminB.token,
    instructor=account.instructorA.token,viewer=account.viewerA.token,
    foundation=account.foundation.token,trainee=account.traineeA.token;

  const initial=await list(cohortA,a);
  assert.equal(initial.status,200);
  assert.deepEqual(initial.data.items,[]);
  assert.equal((await list(cohortB,b)).status,200);
  assert.equal((await list(cohortA,foundation)).status,200);
  assert.equal((await list(cohortB,foundation)).status,200);

  denied(await list(cohortA,b),403,"Other institution manager cannot list A");
  denied(await history(personA,b),403,"Other institution manager cannot read history");
  denied(await list(cohortA,instructor),403,"Instructor is not final closeout administrator");
  denied(await list(cohortA,viewer),403,"Viewer cannot access administrative history");
  denied(await list(cohortA,trainee),403,"Trainee cannot access final closeout administration");
  const anonymous=await list(cohortA);
  assert.ok([401,403,404].includes(anonymous.status),"No anonymous access to closeout");

  denied(await record(personB,"discrepancy_reviewed","recorded",0,a),403,
    "A administrator cannot record B learner evidence");
  denied(await record(personA,"discrepancy_reviewed","recorded",0,b),403,
    "B administrator cannot record A learner evidence");
  denied(await record(personA,"discrepancy_reviewed","recorded",0,instructor),403,
    "Instructors cannot record final administrative closure");
  denied(await record(personA,"evaluation_sent","recorded",0,a),422,
    "Evaluation cannot be recorded before discrepancy review");
  denied(await record(personA,"discrepancy_reviewed","recorded",0,a,{
    evidence:"someone@test.invalid"
  }),400,"Email-like references must not be accepted as document evidence");

  const first=await record(personA,"discrepancy_reviewed","recorded",0,a);
  assert.equal(first.status,200);
  assert.equal(first.data.revision,1);
  denied(await record(personA,"discrepancy_reviewed","recorded",0,a),422,
    "A retry with stale revision cannot append duplicate evidence");
  assert.equal((await history(personA,a)).data.length,1);

  const chain=["evaluation_sent","official_registered","certificate_issued"];
  for(const stage of chain){
    const result=await record(personA,stage,"recorded",0,a);
    assert.equal(result.status,200,stage+" must be recorded in correct order");
    assert.equal(result.data.revision,1);
  }
  const four=await list(cohortA,a);
  assert.equal(four.status,200);
  assert.equal(four.data.items.length,4);
  assert.equal(four.data.items.every(i=>i.status==="recorded"),true);
  assert.equal((await history(personA,a)).data.length,4);
  assert.equal((await history(personA,foundation)).status,200);
  assert.equal((await list(cohortB,b)).data.items.length,0);

  const reopened=await record(personA,"discrepancy_reviewed","pending",1,a);
  assert.equal(reopened.status,200);
  assert.equal(reopened.data.revision,2);
  assert.equal(reopened.data.evidence_ref,null);
  denied(await record(personA,"evaluation_sent","recorded",1,a),422,
    "Reopened first stage blocks subsequent evidence re-recording");
  const fullHistory=await history(personA,a);
  assert.equal(fullHistory.status,200);
  assert.equal(fullHistory.data.length,5);
  assert.equal(fullHistory.data.filter(e=>e.stage==="discrepancy_reviewed").length,2);
  assert.equal(fullHistory.data.filter(e=>e.stage==="discrepancy_reviewed"&&e.status==="recorded").length,1,
    "Prior evidence must stay immutable after reopening");

  const foundationB=await record(personB,"discrepancy_reviewed","recorded",0,foundation);
  assert.equal(foundationB.status,200,"Foundation admin has multi-institution permission");
  denied(await history(personB,a),403,"A administrator cannot read foundation's B evidence");
  const ownB=await history(personB,b);
  assert.equal(ownB.status,200);
  assert.equal(ownB.data.length,1);

  // Reuse the very same real GoTrue JWT after active staff status was revoked in DB.
  const revoked=await restCall("/staff_profiles?user_id=eq."+account.adminA.id,
    "PATCH",{status:"inactive"},service,"return=minimal");
  assert.equal(revoked.status,204);
  denied(await list(cohortA,a),403,"Previously valid JWT cannot list after staff suspension");
  denied(await record(personA,"discrepancy_reviewed","recorded",2,a),403,
    "Previously valid JWT cannot mutate after staff suspension");
  denied(await history(personA,a),403,
    "Previously valid JWT cannot read immutable evidence after suspension");

  const recovered=await history(personA,foundation);
  assert.equal(recovered.status,200);
  assert.equal(recovered.data.length,5,"Foundation can audit prior actions after A staff revocation");

  console.log("PASS: actual GoTrue JWTs, PostgREST permissions, staged ledger, audit trail and live revocation");
});
