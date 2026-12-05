"use strict";
// One-use credential/rehabilitation checks against a REAL local GoTrue container.
// No cloud credentials, external mailboxes, real users or hosted Supabase APIs.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHmac, randomBytes } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { resolve } = require("node:path");
const { runInNewContext } = require("node:vm");

const authBase = process.env.BRIDGE_LOCAL_GOTRUE_URL;
const jwtSecret = process.env.BRIDGE_LOCAL_GOTRUE_JWT_SECRET;
if (!authBase || !jwtSecret) throw new Error("Local GoTrue test environment is required");
const local = new URL(authBase);
if (!["127.0.0.1", "localhost", "::1"].includes(local.hostname) || local.protocol !== "http:")
  throw new Error("Refusing Auth E2E against a non-loopback endpoint");
if (jwtSecret.length < 32) throw new Error("Fixture JWT secret must be 32 characters or longer");
const base = local.href.replace(/\/$/, "");
const email = "eorapshow-" + randomBytes(8).toString("hex") + "@test.invalid";
const personId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cohortId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const passwordA = "Synthetic-" + randomBytes(12).toString("base64url") + "Aa1!";
const passwordB = "Synthetic-" + randomBytes(12).toString("base64url") + "Bb2!";

function signedFixtureJwt(role) {
  const encoded = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const payload = {
    aud:"authenticated", iss:"supabase", role,
    iat:Math.floor(Date.now()/1000), exp:Math.floor(Date.now()/1000)+3600
  };
  const raw = encoded({typ:"JWT",alg:"HS256"}) + "." + encoded(payload);
  return raw + "." + createHmac("sha256",jwtSecret).update(raw).digest("base64url");
}
const anon = signedFixtureJwt("anon");
const serviceRole = signedFixtureJwt("service_role");

async function authRequest(path, method="POST", body, token=anon) {
  const headers = {"content-type":"application/json","apikey":anon,"authorization":"Bearer "+token};
  const response = await fetch(base + path,{
    method, headers, ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  const data = await response.json().catch(()=>null);
  return {status:response.status,ok:response.ok,data};
}
function decodePayload(jwt) {
  const parts = jwt.split(".");
  assert.equal(parts.length,3,"JWT envelope must have three segments");
  return JSON.parse(Buffer.from(parts[1],"base64url").toString("utf8"));
}
function makeBridgeHandler() {
  let handler;
  let linked = true;
  let staffAllowed = true;
  let generated = 0;
  let membershipQueries = 0;
  const source=readFileSync(resolve(__dirname,"..","backend","practicum-invite","index.js"),"utf8");
  runInNewContext(source,{
    URL,URLSearchParams,Request,Response,
    Deno:{
      env:{get(name){
        return {
          SUPABASE_URL:base,
          SUPABASE_ANON_KEY:anon,
          SUPABASE_SERVICE_ROLE_KEY:serviceRole,
          PUBLIC_SITE_URL:"https://sosayouth.github.io/BRIDGE/"
        }[name];
      }},
      serve(fn){handler=fn;}
    },
    fetch:async (url,init={})=>{
      const pathname=new URL(url).pathname;
      if(pathname.startsWith("/auth/v1/")) {
        const routed = base + pathname.slice("/auth/v1".length);
        return fetch(routed,init);
      }
      // Only database business RPCs are simulated; Auth endpoints are genuine GoTrue.
      if(pathname==="/rest/v1/rpc/practicum_issue_invite") {
        if(!staffAllowed||init.headers.authorization!=="Bearer synthetic-staff")
          return Response.json({message:"권한이 없습니다."},{status:403});
        return Response.json({email,existing:false,ticket:"synthetic-ticket"});
      }
      if(pathname==="/rest/v1/rpc/practicum_account_link_target") {
        if(!staffAllowed||init.headers.authorization!=="Bearer synthetic-staff")
          return Response.json({message:"권한이 없습니다."},{status:403});
        return Response.json(email);
      }
      if(pathname==="/rest/v1/rpc/practicum_home") {
        membershipQueries++;
        const realUser=await fetch(base+"/user",{
          headers:{"apikey":anon,"authorization":init.headers.authorization}
        });
        if(!realUser.ok) return Response.json([],{status:401});
        return Response.json(linked?[{id:"synthetic-cohort"}]:[]);
      }
      throw new Error("Unrecognized isolated backend endpoint: "+pathname);
    }
  });
  function invoke(body,auth="Bearer synthetic-staff") {
    const headers={"origin":"https://sosayouth.github.io","content-type":"application/json"};
    if(auth) headers.authorization=auth;
    return handler(new Request(base+"/functions/v1/practicum-invite",{
      method:"POST",headers,body:JSON.stringify(body)
    }));
  }
  async function issue(body) {
    const res=await invoke(body);
    assert.equal(res.status,200,"Local Auth link issuance must succeed");
    const json=await res.json();
    assert.equal(typeof json.url,"string");
    const url=new URL(json.url);
    assert.equal(url.origin+url.pathname,"https://sosayouth.github.io/BRIDGE/trainee.html");
    assert.equal(url.search,"");
    const hash=new URLSearchParams(url.hash.slice(1));
    const type=hash.get("type");
    const tokenHash=hash.get(type==="recovery"?"reset_token":"setup_token");
    assert.ok(tokenHash,"Only a locally generated token hash should be used");
    generated++;
    return {type,tokenHash};
  }
  async function activate({type,tokenHash},password) {
    const res=await invoke({action:"activate",tokenHash,type,password},null);
    return {status:res.status,data:await res.json()};
  }
  return {
    issue,activate,invoke,
    setLinked(value){linked=value;},
    setStaffAllowed(value){staffAllowed=value;},
    stats(){return {generated,membershipQueries};}
  };
}
async function passwordLogin(password) {
  return authRequest("/token?grant_type=password","POST",{email,password});
}

test("real local GoTrue invite activation, one-time replay, recovery and account login",async()=>{
  const ready=await fetch(base+"/health");
  assert.equal(ready.status,200,"GoTrue container must be healthy");
  const bridge=makeBridgeHandler();
  const invite=await bridge.issue({personId,email});
  assert.equal(invite.type,"invite");
  const created=await bridge.activate(invite,passwordA);
  assert.equal(created.status,200,"First-time invite should set a password");
  assert.ok(created.data.access_token&&created.data.refresh_token);
  const claim=decodePayload(created.data.access_token);
  assert.equal(claim.aal,"aal1","First login should not be mistaken for MFA AAL2");
  assert.ok(claim.sub,"Auth must mint a user-bound JWT");

  const replay=await bridge.activate(invite,passwordB);
  assert.equal(replay.status,400,"Consumed invite hash must be rejected by real GoTrue");
  assert.equal(replay.data.access_token,undefined);
  const firstLogin=await passwordLogin(passwordA);
  assert.equal(firstLogin.status,200,"The first password must authenticate the local account");
  assert.equal(decodePayload(firstLogin.data.access_token).sub,claim.sub);

  const reset=await bridge.issue({action:"reset",personId,cohortId});
  assert.equal(reset.type,"recovery");
  const updated=await bridge.activate(reset,passwordB);
  assert.equal(updated.status,200,"Recovery should update only the local account");
  const secondLogin=await passwordLogin(passwordB);
  assert.equal(secondLogin.status,200);
  assert.equal(decodePayload(secondLogin.data.access_token).sub,claim.sub);
  const oldLogin=await passwordLogin(passwordA);
  assert.equal(oldLogin.ok,false,"Previous password must stop working after recovery");
  assert.equal((await bridge.activate(reset,passwordA)).status,400,"Recovery hash must be one-use");

  const invalid=await bridge.activate({type:"recovery",tokenHash:"not-a-real-token"},passwordA);
  assert.equal(invalid.status,400,"An unknown recovery hash must be refused");
  assert.ok(bridge.stats().membershipQueries>=2);
  console.log("PASS: local GoTrue invite/verify/recovery/password login; no production services");
});

test("real local GoTrue link cannot update password when cohort membership is missing",async()=>{
  const bridge=makeBridgeHandler();
  bridge.setLinked(false);
  const reset=await bridge.issue({action:"reset",personId,cohortId});
  const result=await bridge.activate(reset,passwordA);
  assert.equal(result.status,403,"Business membership gate must deny activation");
  assert.equal(result.data.access_token,undefined);
  assert.equal(result.data.refresh_token,undefined);
  assert.equal((await passwordLogin(passwordB)).status,200,"Prior password is unchanged");
  assert.equal((await passwordLogin(passwordA)).ok,false);
  assert.equal((await bridge.activate(reset,passwordA)).status,400,"Consumed link cannot be retried");
});

test("role revocation blocks synthetic staff RPC before any real GoTrue link generation",async()=>{
  const bridge=makeBridgeHandler();
  bridge.setStaffAllowed(false);
  for(const request of [
    {personId,email},
    {action:"reset",personId,cohortId}
  ]) {
    const response=await bridge.invoke(request);
    assert.equal(response.status,403);
  }
  assert.equal(bridge.stats().generated,0);
});
