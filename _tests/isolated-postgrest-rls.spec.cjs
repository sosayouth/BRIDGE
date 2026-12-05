"use strict";
// All credentials/tokens below are ephemeral and scoped to loopback-only containers.
// Verifies actual GoTrue-signed JWT enforcement by actual PostgREST and PostgreSQL RLS.
const test=require("node:test");
const assert=require("node:assert/strict");
const {createHmac,randomBytes}=require("node:crypto");
const {readFileSync}=require("node:fs");
const {resolve}=require("node:path");
const {runInNewContext}=require("node:vm");

const authUrl=process.env.BRIDGE_LOCAL_GOTRUE_URL;
const restUrl=process.env.BRIDGE_LOCAL_POSTGREST_URL;
const secret=process.env.BRIDGE_LOCAL_GOTRUE_JWT_SECRET;
if(!authUrl||!restUrl||!secret)throw Error("Disposable GoTrue and PostgREST URLs are required");
function loopback(value){
  const url=new URL(value);
  if(url.protocol!=="http:"||!["127.0.0.1","localhost","::1"].includes(url.hostname))
    throw Error("Network safety gate: only loopback endpoints permitted");
  return url.href.replace(/\/$/,"");
}
const auth=loopback(authUrl),rest=loopback(restUrl);
if(secret.length<32)throw Error("Fixture JWT key too short");

function jwt(role,key=secret){
  const enc=obj=>Buffer.from(JSON.stringify(obj)).toString("base64url");
  const now=Math.floor(Date.now()/1000);
  const plain=enc({alg:"HS256",typ:"JWT"})+"."+enc({
    role,aud:"authenticated",iss:"supabase",iat:now,exp:now+1800
  });
  return plain+"."+createHmac("sha256",key).update(plain).digest("base64url");
}
const anon=jwt("anon"),service=jwt("service_role");
const prefix=randomBytes(6).toString("hex");
const seedPassword="SyntheticRole"+randomBytes(12).toString("base64url")+"Ab1!";
const traineeEmail="eorapshow-trainee-"+prefix+"@test.invalid";
const traineePasswordA="SyntheticTrainee"+randomBytes(9).toString("base64url")+"Ab1!";
const traineePasswordB="SyntheticTrainee"+randomBytes(9).toString("base64url")+"Cd2!";
const personA="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const personB="cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const cohortA="11111111-1111-4111-8111-111111111111";

async function request(base,path,method="GET",body,token,extraHeaders={}){
  const headers={"content-type":"application/json",...extraHeaders};
  if(token)headers.authorization="Bearer "+token;
  const resp=await fetch(base+path,{
    method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  return {status:resp.status,ok:resp.ok,data:await resp.json().catch(()=>null)};
}
const authCall=(path,method,body,token=anon)=>request(auth,path,method,body,token);
const restCall=(path,method,body,token,headers)=>request(rest,path,method,body,token,headers);
const postRest=(path,body,token)=>restCall(path,"POST",body,token);
const listPeople=token=>restCall("/people?select=id,institution_id,name&order=institution_id.asc","GET",undefined,token);
const staffEmail=kind=>"eorapshow-"+kind+"-"+prefix+"@test.invalid";

let identities;
async function prepare(){
  if(identities)return identities;
  assert.equal((await fetch(auth+"/health")).status,200);
  assert.equal((await fetch(rest+"/")).status,200);
  const assignments=[
    ["instructorA","A","instructor"],
    ["adminA","A","institution_admin"],
    ["viewerA","A","viewer"],
    ["foundation",null,"foundation_admin"],
    ["instructorB","B","instructor"]
  ];
  const rows=[],tokens={};
  for(const [key,institution,role] of assignments){
    const email=staffEmail(key);
    const created=await authCall("/admin/users","POST",{
      email,password:seedPassword,email_confirm:true
    },service);
    assert.ok([200,201].includes(created.status),"Create synthetic GoTrue staff");
    assert.ok(created.data?.id,"Local GoTrue must return a real user UUID");
    const login=await authCall("/token?grant_type=password","POST",{
      email,password:seedPassword
    });
    assert.equal(login.status,200,"Synthetic staff must receive GoTrue signed JWT");
    assert.ok(login.data.access_token,"Missing staff JWT");
    tokens[key]=login.data.access_token;
    rows.push({user_id:created.data.id,institution_id:institution,role,status:"active"});
  }
  const saved=await restCall("/staff_profiles","POST",rows,service,{Prefer:"return=minimal"});
  assert.equal(saved.status,201,"Fixture-only service role seeds staff mapping");
  identities={rows,tokens};
  return identities;
}

function edgeHandler(){
  let handler;
  const source=readFileSync(resolve(__dirname,"..","backend","practicum-invite","index.js"),"utf8");
  const permitted=new Set([new URL(auth).host,new URL(rest).host]);
  runInNewContext(source,{
    URL,URLSearchParams,Request,Response,
    Deno:{
      env:{get(name){return {
        SUPABASE_URL:auth,
        SUPABASE_ANON_KEY:anon,
        SUPABASE_SERVICE_ROLE_KEY:service,
        PUBLIC_SITE_URL:"https://sosayouth.github.io/BRIDGE/"
      }[name];}},
      serve(fn){handler=fn;}
    },
    fetch:async (url,init={})=>{
      const parsed=new URL(url);
      if(parsed.protocol!=="http:"||!permitted.has(parsed.host))
        throw Error("Refusing outgoing call outside local fixtures");
      if(parsed.pathname.startsWith("/auth/v1/"))
        return fetch(auth+parsed.pathname.slice("/auth/v1".length)+parsed.search,init);
      if(parsed.pathname.startsWith("/rest/v1/"))
        return fetch(rest+parsed.pathname.slice("/rest/v1".length)+parsed.search,init);
      throw Error("Unexpected route from BRIDGE edge handler");
    }
  });
  return async(body,token=null)=>{
    const headers={"origin":"https://sosayouth.github.io","content-type":"application/json"};
    if(token)headers.authorization="Bearer "+token;
    const response=await handler(new Request(auth+"/functions/v1/practicum-invite",{
      method:"POST",headers,body:JSON.stringify(body)
    }));
    return {status:response.status,data:await response.json()};
  };
}
function extractLink(result,kind){
  assert.equal(result.status,200,"Only authorized staff can create link");
  assert.equal(typeof result.data.url,"string");
  const u=new URL(result.data.url);
  assert.equal(u.origin+u.pathname,"https://sosayouth.github.io/BRIDGE/trainee.html");
  assert.equal(u.search,"","One-time hash must never be placed in query");
  const fragment=new URLSearchParams(u.hash.slice(1));
  const type=fragment.get("type");
  if(kind)assert.equal(type,kind);
  const tokenHash=fragment.get(type==="recovery"?"reset_token":"setup_token");
  assert.ok(tokenHash);
  return {type,tokenHash};
}
async function login(email,password){
  return authCall("/token?grant_type=password","POST",{email,password});
}

test("real GoTrue staff JWTs enforce cross-institution RLS, viewer read-only and live role revocation",async()=>{
  const {tokens,rows}=await prepare();

  const instructorA=await listPeople(tokens.instructorA);
  assert.equal(instructorA.status,200);
  assert.deepEqual(instructorA.data.map(p=>p.institution_id),["A"]);

  const instructorB=await listPeople(tokens.instructorB);
  assert.deepEqual(instructorB.data.map(p=>p.institution_id),["B"]);
  const adminA=await listPeople(tokens.adminA);
  assert.deepEqual(adminA.data.map(p=>p.institution_id),["A"]);
  const viewerA=await listPeople(tokens.viewerA);
  assert.deepEqual(viewerA.data.map(p=>p.institution_id),["A"]);
  const foundation=await listPeople(tokens.foundation);
  assert.deepEqual(foundation.data.map(p=>p.institution_id),["A","B"]);

  // RLS SELECT restriction must also protect writes: status 200 with [] changes nothing.
  const crossWrite=await restCall("/people?id=eq."+personB,"PATCH",
    {name:"Cross-tenant forbidden"},tokens.instructorA,{Prefer:"return=representation"});
  assert.equal(crossWrite.status,200);
  assert.deepEqual(crossWrite.data,[]);
  const readB=await restCall("/people?id=eq."+personB+"&select=name","GET",undefined,service);
  assert.equal(readB.data[0].name,"Fixture Trainee B");

  const ownWrite=await restCall("/people?id=eq."+personA,"PATCH",
    {name:"Edited by fixture instructor"},tokens.instructorA,{Prefer:"return=representation"});
  assert.equal(ownWrite.status,200);
  assert.equal(ownWrite.data.length,1);

  const move=await restCall("/people?id=eq."+personA,"PATCH",
    {institution_id:"B"},tokens.instructorA,{Prefer:"return=representation"});
  assert.ok([401,403].includes(move.status),"WITH CHECK must block institution reassignment");

  const viewerWrite=await restCall("/people?id=eq."+personA,"PATCH",
    {name:"Viewer forbidden"},tokens.viewerA,{Prefer:"return=representation"});
  assert.equal(viewerWrite.status,200);
  assert.deepEqual(viewerWrite.data,[]);

  const anonRead=await listPeople(anon);
  assert.ok([401,403].includes(anonRead.status),"Anonymous role must lack DML grants");
  const forged=await listPeople(jwt("authenticated","invalid-isolated-test-signing-key"));
  assert.equal(forged.status,401,"Actual PostgREST must verify JWT signature");
  const unauth=await listPeople(undefined);
  assert.ok([401,403].includes(unauth.status));

  // Authentic JWT remains unchanged, but current DB role/status immediately applies.
  const changed=await restCall("/staff_profiles?user_id=eq."+rows[2].user_id,"PATCH",
    {status:"rejected"},service,{Prefer:"return=minimal"});
  assert.equal(changed.status,204);
  const after=await listPeople(tokens.viewerA);
  assert.equal(after.status,200);
  assert.deepEqual(after.data,[],"A revoked viewer sees nothing with an old valid JWT");
});

test("real GoTrue+PostgREST Edge invite, membership, password recovery and immediate trainee revocation",async()=>{
  const {tokens}=await prepare();
  const call=edgeHandler();
  const denied=await call({personId:personA,email:traineeEmail},tokens.instructorA);
  assert.equal(denied.status,403,"Instructors cannot issue new account links");
  const cross=await call({personId:personB,email:traineeEmail},tokens.adminA);
  assert.equal(cross.status,403,"Institution A admin cannot issue B invitation");

  const invited=extractLink(await call({personId:personA,email:traineeEmail},tokens.adminA),"invite");
  const activated=await call({action:"activate",tokenHash:invited.tokenHash,type:invited.type,
    password:traineePasswordA});
  assert.equal(activated.status,200,"Real GoTrue and real PostgREST cohort must both authorize");
  assert.ok(activated.data.access_token);
  const traineeToken=activated.data.access_token;
  const home=await postRest("/rpc/practicum_home",{},traineeToken);
  assert.equal(home.status,200);
  assert.equal(home.data.length,1);
  assert.equal(home.data[0].id,personA);
  const traineeDirect=await listPeople(traineeToken);
  assert.equal(traineeDirect.status,200);
  assert.deepEqual(traineeDirect.data,[],"Trainee cannot traverse staff RLS tables");
  assert.equal((await call({action:"activate",...invited,password:traineePasswordB})).status,400);

  const recovery=extractLink(await call({action:"reset",personId:personA,
    cohortId:cohortA},tokens.adminA),"recovery");
  const recovered=await call({action:"activate",tokenHash:recovery.tokenHash,type:"recovery",
    password:traineePasswordB});
  assert.equal(recovered.status,200);
  assert.equal((await login(traineeEmail,traineePasswordB)).status,200);
  assert.equal((await login(traineeEmail,traineePasswordA)).ok,false);
  assert.equal((await call({action:"activate",...recovery,password:traineePasswordA})).status,400);

  const revoked=await postRest("/rpc/fixture_revoke_person",{p_person:personA},service);
  assert.equal(revoked.status,200);
  assert.equal(revoked.data,true);
  const afterRevocation=await postRest("/rpc/practicum_home",{},traineeToken);
  assert.equal(afterRevocation.status,200);
  assert.deepEqual(afterRevocation.data,[],"Revocation must affect old valid JWT immediately");
  const resetAfter=await call({action:"reset",personId:personA,cohortId:cohortA},tokens.adminA);
  assert.equal(resetAfter.status,403,"Revoked trainee must not receive a new recovery link");
});

test("exactly authorized institution manager can issue links; foundation access is not tied to A only",async()=>{
  const {tokens}=await prepare();
  const own=await postRest("/rpc/practicum_issue_invite",{
    p_person:personB,p_email:"fixture-b-"+prefix+"@test.invalid",p_reviewer:null
  },tokens.foundation);
  assert.equal(own.status,200);
  assert.equal(own.data.existing,false);
  const other=await postRest("/rpc/practicum_issue_invite",{
    p_person:personB,p_email:"fixture-b-"+prefix+"@test.invalid",p_reviewer:null
  },tokens.adminA);
  assert.equal(other.status,403);
});
