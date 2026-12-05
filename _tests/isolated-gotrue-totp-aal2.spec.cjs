"use strict";
// Genuine localhost GoTrue MFA TOTP enrollment -> AAL2 JWT -> PostgREST ->
// the ORIGINAL candidate private.practicum_high_risk_aal2_allowed() guard.
// Does not execute any permanent delete, hosted project API or user email.
const test=require("node:test");
const assert=require("node:assert/strict");
const {randomBytes,createHmac}=require("node:crypto");

const authUrl=process.env.BRIDGE_LOCAL_GOTRUE_URL;
const restUrl=process.env.BRIDGE_LOCAL_POSTGREST_URL;
const jwtSecret=process.env.BRIDGE_LOCAL_GOTRUE_JWT_SECRET;
if(!authUrl||!restUrl||!jwtSecret||jwtSecret.length<32)
  throw Error("Isolated GoTrue MFA/PostgREST fixture is required");
function loopback(value){
  const parsed=new URL(value);
  if(parsed.protocol!=="http:"||!["localhost","127.0.0.1","::1"].includes(parsed.hostname))
    throw Error("Refuse MFA testing against non-loopback endpoints");
  return parsed.origin;
}
const auth=loopback(authUrl),rest=loopback(restUrl);
function roleJwt(role,secret=jwtSecret){
  const e=object=>Buffer.from(JSON.stringify(object)).toString("base64url");
  const now=Math.floor(Date.now()/1000);
  const raw=e({alg:"HS256",typ:"JWT"})+"."+e({
    role,aud:"authenticated",iss:"supabase",iat:now,exp:now+1800
  });
  return raw+"."+createHmac("sha256",secret).update(raw).digest("base64url");
}
const service=roleJwt("service_role"),anon=roleJwt("anon");
function payload(token){
  const fields=token.split(".");
  assert.equal(fields.length,3);
  return JSON.parse(Buffer.from(fields[1],"base64url").toString("utf8"));
}
async function api(base,path,{method="POST",body,token,prefer}={}){
  const headers={"content-type":"application/json"};
  if(token)headers.authorization="Bearer "+token;
  if(prefer)headers.prefer=prefer;
  const response=await fetch(base+path,{
    method,headers,signal:AbortSignal.timeout(15000),
    ...(body===undefined?{}:{body:JSON.stringify(body)})
  });
  return {status:response.status,data:await response.json().catch(()=>null)};
}
function base32Bytes(text){
  const alphabet="ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits=0,value=0;
  const result=[];
  for(const char of text.toUpperCase().replace(/[\s=-]/g,"")){
    const code=alphabet.indexOf(char);
    if(code<0)throw Error("MFA fixture returned invalid TOTP secret encoding");
    value=(value<<5)|code;
    bits+=5;
    if(bits>=8){
      bits-=8;
      result.push((value>>bits)&255);
      value&=(1<<bits)-1;
    }
  }
  if(result.length<10)throw Error("MFA fixture TOTP seed too short");
  return Buffer.from(result);
}
function totp(secret,at=Date.now()){
  const counter=Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at/30000)));
  const hmac=createHmac("sha1",base32Bytes(secret)).update(counter).digest();
  const offset=hmac[hmac.length-1]&15;
  return String((hmac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,"0");
}
function checkGate(token){
  return api(rest,"/rpc/bridge_fixture_high_risk_gate",{body:{},token});
}
async function assertGate(token,allowed,scenario){
  const r=await checkGate(token);
  assert.equal(r.status,200,scenario+" response");
  assert.equal(r.data,allowed,scenario+" AAL2 gate decision");
}
async function changeStaff(id,values){
  const r=await api(rest,"/staff_profiles?user_id=eq."+id,{
    method:"PATCH",body:values,token:service,prefer:"return=minimal"
  });
  assert.equal(r.status,204,"fixture-only staff profile update");
}
async function expireSession(id){
  const r=await api(rest,"/rpc/bridge_fixture_expire_mfa_session",{
    body:{p_session:id},token:service
  });
  assert.equal(r.status,200);
  assert.equal(r.data,true);
}

test("real TOTP MFA yields an AAL2 JWT and enforces the genuine session+role SQL boundary",
  {timeout:90000},async()=>{
  assert.equal((await fetch(auth+"/health")).status,200);
  assert.equal((await fetch(rest+"/")).status,200);
  const suffix=randomBytes(8).toString("hex");
  const email="bridge-mfa-"+suffix+"@test.invalid";
  const password="SyntheticTotp"+randomBytes(12).toString("base64url")+"Aa1!";

  const created=await api(auth,"/admin/users",{
    body:{email,password,email_confirm:true},token:service
  });
  assert.ok([200,201].includes(created.status),"Synthetic local GoTrue Auth user created");
  assert.ok(created.data?.id);

  const login=await api(auth,"/token?grant_type=password",{
    body:{email,password},token:anon
  });
  assert.equal(login.status,200);
  const aal1=login.data?.access_token;
  assert.ok(aal1);
  assert.equal(payload(aal1).aal,"aal1");
  const userId=created.data.id;
  const staff=await api(rest,"/staff_profiles",{
    body:[{user_id:userId,institution_id:null,role:"super_admin",status:"active"}],
    token:service,prefer:"return=minimal"
  });
  assert.equal(staff.status,201,"Fixture super_admin setup");

  await assertGate(aal1,false,"AAL1 even for active super_admin");
  const deniedDirect=await api(rest,"/rpc/bridge_fixture_expire_mfa_session",{
    body:{p_session:payload(aal1).session_id},token:aal1
  });
  assert.ok([401,403].includes(deniedDirect.status),
    "Authenticated users may not call privileged synthetic session helper");

  const enrolled=await api(auth,"/factors",{
    body:{factor_type:"totp",friendly_name:"BRIDGE synthetic QA factor"},token:aal1
  });
  assert.ok([200,201].includes(enrolled.status),"Real GoTrue TOTP enrollment available");
  const factorId=enrolled.data?.id;
  const totpSecret=enrolled.data?.totp?.secret;
  assert.ok(factorId);
  assert.equal(typeof totpSecret,"string","GoTrue issues a real TOTP secret");
  assert.ok(totpSecret.length>=16);

  const invalid=await api(auth,"/factors/"+factorId+"/challenge",{
    body:{},token:aal1
  });
  assert.ok([200,201].includes(invalid.status));
  assert.ok(invalid.data?.id);
  const validCode=totp(totpSecret);
  const wrongCode=String((Number(validCode)+1)%1000000).padStart(6,"0");
  const wrong=await api(auth,"/factors/"+factorId+"/verify",{
    body:{challenge_id:invalid.data.id,code:wrongCode},token:aal1
  });
  assert.ok([400,401,403,422].includes(wrong.status),
    "Incorrect synthetic TOTP must not elevate AAL");

  const challenge=await api(auth,"/factors/"+factorId+"/challenge",{
    body:{},token:aal1
  });
  assert.ok([200,201].includes(challenge.status),"New real MFA challenge issued");
  const verified=await api(auth,"/factors/"+factorId+"/verify",{
    body:{challenge_id:challenge.data.id,code:totp(totpSecret)},token:aal1
  });
  assert.equal(verified.status,200,"Actual TOTP verification by local GoTrue");
  const aal2=verified.data?.access_token;
  assert.ok(aal2,"GoTrue returns a step-up session JWT");
  const claims=payload(aal2);
  assert.equal(claims.sub,userId);
  assert.equal(claims.aal,"aal2");
  assert.match(claims.session_id,/^[0-9a-f-]{36}$/);
  await assertGate(aal2,true,"Actual GoTrue AAL2 + active DB session + super_admin");
  await assertGate(aal1,false,"Original AAL1 token cannot piggyback on upgraded session");

  await changeStaff(userId,{role:"viewer"});
  await assertGate(aal2,false,"Real AAL2 cannot bypass demotion to viewer");
  await changeStaff(userId,{role:"super_admin",status:"inactive"});
  await assertGate(aal2,false,"Real AAL2 cannot bypass immediate staff suspension");
  await changeStaff(userId,{status:"active"});
  await assertGate(aal2,true,"Reactivated super_admin requires matching active AAL2 session");

  await expireSession(claims.session_id);
  await assertGate(aal2,false,"Expired underlying session blocks otherwise valid AAL2 JWT");
  const forged=await checkGate(roleJwt("authenticated","different-fixture-key-not-real-secret-2026"));
  assert.equal(forged.status,401,"PostgREST rejects wrongly signed JWT");
  const withoutToken=await checkGate();
  assert.ok([401,403].includes(withoutToken.status),"Anonymous role cannot invoke test gate");

  // Do not log credentials, factor secrets, token strings, or identifiers.
  console.log("PASS: genuine GoTrue TOTP verified AAL2, old AAL1, role demotion, session expiry and JWT boundary");
});


async function enrollTotp(token,name){
  const created=await api(auth,"/factors",{
    body:{factor_type:"totp",friendly_name:name},token
  });
  assert.ok([200,201].includes(created.status),"Real GoTrue accepts a distinct TOTP enrollment");
  assert.ok(created.data?.id);
  assert.ok(created.data?.totp?.secret);
  return {id:created.data.id,secret:created.data.totp.secret};
}
async function verifyTotp(token,factor) {
  const challenge=await api(auth,"/factors/"+factor.id+"/challenge",{
    body:{},token
  });
  assert.ok([200,201].includes(challenge.status),"Real GoTrue challenge succeeds");
  assert.ok(challenge.data?.id);
  const verified=await api(auth,"/factors/"+factor.id+"/verify",{
    body:{challenge_id:challenge.data.id,code:totp(factor.secret)},token
  });
  assert.equal(verified.status,200,"Real GoTrue verifies selected independent TOTP factor");
  assert.ok(verified.data?.access_token);
  return verified.data.access_token;
}
async function verifiedFactors(token){
  // GoTrue exposes the user's factors through GET /user. GET /factors is 405
  // on the pinned GoTrue v2.197.0 (enrollment uses POST /factors).
  const response=await api(auth,"/user",{method:"GET",token});
  assert.equal(response.status,200,"Real GoTrue authenticated user profile");
  assert.ok(Array.isArray(response.data?.factors),"Actual Auth response must list MFA factors");
  return response.data.factors.filter(f=>f.factor_type==="totp"&&f.status==="verified");
}
async function afterTotpStep(){
  // GoTrue may prohibit reusing a previously verified 30-second code.
  // Wait for the following counter so this recovery is a new genuine TOTP.
  const remaining=30000-(Date.now()%30000)+350;
  await new Promise(resolve=>setTimeout(resolve,remaining));
}

test("two actual GoTrue TOTP factors: recover through surviving factor after verified-factor removal",
  {timeout:120000},async()=>{
    const email="bridge-two-factor-"+randomBytes(8).toString("hex")+"@test.invalid";
    const password="FixtureDualTotp"+randomBytes(12).toString("base64url")+"Bb2!";
    const created=await api(auth,"/admin/users",{
      body:{email,password,email_confirm:true},token:service
    });
    assert.ok([200,201].includes(created.status));
    const uid=created.data?.id;
    assert.ok(uid);
    const initial=await api(auth,"/token?grant_type=password",{
      body:{email,password},token:anon
    });
    assert.equal(initial.status,200,"Local password first factor login");
    const initialAal1=initial.data.access_token;
    assert.equal(payload(initialAal1).aal,"aal1");
    const staff=await api(rest,"/staff_profiles",{
      body:[{user_id:uid,institution_id:null,role:"super_admin",status:"active"}],
      token:service,prefer:"return=minimal"
    });
    assert.equal(staff.status,201);
    await assertGate(initialAal1,false,"First-factor login cannot perform high-risk action");

    const first=await enrollTotp(initialAal1,"BRIDGE synthetic primary");
    const firstAal2=await verifyTotp(initialAal1,first);
    assert.equal(payload(firstAal2).aal,"aal2");
    await assertGate(firstAal2,true,"Verified primary factor establishes AAL2");

    // Second independent TOTP is enrolled only from an already step-up session.
    const second=await enrollTotp(firstAal2,"BRIDGE synthetic recovery");
    assert.notEqual(first.id,second.id,"Recovery factor has its own ID");
    assert.notEqual(first.secret,second.secret,"Recovery factor has a different seed");
    const bothAal2=await verifyTotp(firstAal2,second);
    assert.equal(payload(bothAal2).aal,"aal2");
    const both=await verifiedFactors(bothAal2);
    assert.deepEqual(new Set(both.map(f=>f.id)),new Set([first.id,second.id]));
    await assertGate(bothAal2,true,"AAL2 with two verified factors");

    const ordinaryLogin=await api(auth,"/token?grant_type=password",{
      body:{email,password},token:anon
    });
    assert.equal(ordinaryLogin.status,200,"Fresh password-only session for recovery drill");
    const recoveryAal1=ordinaryLogin.data.access_token;
    assert.equal(payload(recoveryAal1).aal,"aal1");
    await assertGate(recoveryAal1,false,"New AAL1 session cannot skip recovery factor verification");

    const badRemoval=await api(auth,"/factors/"+first.id,{
      method:"DELETE",token:recoveryAal1
    });
    assert.ok([400,401,403,422].includes(badRemoval.status),
      "AAL1 cannot remove an already verified second factor");
    assert.equal((await verifiedFactors(bothAal2)).length,2,
      "Denied AAL1 deletion must not remove any factor");

    const removal=await api(auth,"/factors/"+first.id,{
      method:"DELETE",token:bothAal2
    });
    assert.ok([200,204].includes(removal.status),
      "AAL2 session can remove lost primary factor after explicit selection");
    const remaining=await verifiedFactors(bothAal2);
    assert.deepEqual(remaining.map(x=>x.id),[second.id],
      "Exactly one independently verified recovery factor remains");

    const removedAttempt=await api(auth,"/factors/"+first.id+"/challenge",{
      body:{},token:recoveryAal1
    });
    assert.ok([400,401,403,404,422].includes(removedAttempt.status),
      "Removed factor can never be challenged again");

    // Step-up after fresh login must use the surviving second factor, not an old JWT.
    const newPasswordLogin=await api(auth,"/token?grant_type=password",{
      body:{email,password},token:anon
    });
    assert.equal(newPasswordLogin.status,200);
    const restoredAal1=newPasswordLogin.data.access_token;
    assert.equal(payload(restoredAal1).aal,"aal1");
    await assertGate(restoredAal1,false,"New password session still cannot cross AAL2 boundary");
    await afterTotpStep();
    const restoredAal2=await verifyTotp(restoredAal1,second);
    assert.equal(payload(restoredAal2).aal,"aal2");
    await assertGate(restoredAal2,true,
      "Surviving recovery factor restores AAL2 without ever using the lost primary");

    await changeStaff(uid,{status:"inactive"});
    await assertGate(restoredAal2,false,
      "Recovered AAL2 never bypasses staff suspension");
    console.log("PASS: two genuine factors, AAL1 removal refusal, lost-factor removal, recovery AAL2 and revocation");
});


test("total TOTP loss: privileged recovery, global logout and fresh enrollment remain fail-closed",
  {timeout:120000},async()=>{
    // This is a synthetic incident in the existing disposable loopback fixture.
    // It does not implement a production recovery endpoint or simulate human approvals.
    const email="bridge-total-loss-"+randomBytes(8).toString("hex")+"@test.invalid";
    const password="FixtureLoss"+randomBytes(12).toString("base64url")+"Cc3!";
    const created=await api(auth,"/admin/users",{body:{email,password,email_confirm:true},token:service});
    assert.ok([200,201].includes(created.status));
    const uid=created.data?.id;
    assert.ok(uid);
    const staff=await api(rest,"/staff_profiles",{body:[{user_id:uid,institution_id:null,role:"super_admin",status:"active"}],token:service,prefer:"return=minimal"});
    assert.equal(staff.status,201);
    async function login(){
      const r=await api(auth,"/token?grant_type=password",{body:{email,password},token:anon});
      assert.equal(r.status,200);
      assert.equal(payload(r.data.access_token).aal,"aal1");
      return r.data;
    }
    const initial=await login();
    const primary=await enrollTotp(initial.access_token,"synthetic lost primary");
    const primaryAal2=await verifyTotp(initial.access_token,primary);
    const backup=await enrollTotp(primaryAal2,"synthetic lost backup");
    const oldAal2=await verifyTotp(primaryAal2,backup);
    await assertGate(oldAal2,true,"Pre-incident AAL2");
    const lost=await login();
    await assertGate(lost.access_token,false,"Password alone cannot recover high-risk access");
    const adminPath="/admin/users/"+uid+"/factors";
    for(const factor of [primary,backup]){
      const denied=await api(auth,adminPath+"/"+factor.id,{method:"DELETE",token:lost.access_token});
      assert.ok([401,403].includes(denied.status),"AAL1 user cannot use administrative recovery");
    }
    assert.equal((await verifiedFactors(oldAal2)).length,2,"Denied admin calls preserve factors");
    // Incident containment precedes factor removal. Role state must also block old JWTs.
    await changeStaff(uid,{status:"inactive"});
    await assertGate(oldAal2,false,"Suspension blocks previously elevated token");
    const logout=await api(auth,"/logout?scope=global",{token:lost.access_token});
    assert.ok([200,204].includes(logout.status),"Actual GoTrue global logout");
    const refresh=await api(auth,"/token?grant_type=refresh_token",{body:{refresh_token:lost.refresh_token},token:anon});
    assert.ok([400,401,403].includes(refresh.status),"Revoked refresh token cannot renew session");
    for(const factor of [primary,backup]){
      const removed=await api(auth,adminPath+"/"+factor.id,{method:"DELETE",token:service});
      assert.ok([200,204].includes(removed.status),"Official admin factor removal succeeds in disposable Auth");
    }
    const list=await api(auth,adminPath,{method:"GET",token:service});
    assert.equal(list.status,200);
    assert.ok(Array.isArray(list.data),"Admin factor list is a JSON array");
    assert.equal(list.data.length,0,"Both lost factors removed");
    const fresh=await login();
    await assertGate(fresh.access_token,false,"Recovery login still AAL1");
    for(const factor of [primary,backup]){
      const rejected=await api(auth,"/factors/"+factor.id+"/challenge",{body:{},token:fresh.access_token});
      assert.ok([400,401,403,404,422].includes(rejected.status),"Lost factors cannot be challenged");
    }
    const replacement=await enrollTotp(fresh.access_token,"synthetic new primary");
    const replacementAal2=await verifyTotp(fresh.access_token,replacement);
    const spare=await enrollTotp(replacementAal2,"synthetic new backup");
    assert.notEqual(replacement.secret,spare.secret,"Replacement factors have independent seeds");
    const newAal2=await verifyTotp(replacementAal2,spare);
    assert.equal((await verifiedFactors(newAal2)).length,2);
    await assertGate(newAal2,false,"Re-enrollment alone cannot bypass suspension");
    // Simulates the final approved fixture role restoration, not human approval evidence.
    await changeStaff(uid,{status:"active"});
    await assertGate(oldAal2,false,"Revoked pre-incident session cannot revive after reactivation");
    await assertGate(newAal2,true,"Only newly verified active session restores high-risk gate");
    console.log("PASS: total factor loss, admin-only reset, global logout, fresh MFA and stale-session denial");
});

test("TOTP seed parsing and generated one-time code format are deterministic",()=>{
  assert.equal(totp("JBSWY3DPEHPK3PXP",0),"282760");
  assert.match(totp("JBSWY3DPEHPK3PXP"),/^\d{6}$/);
  assert.throws(()=>base32Bytes("<invalid>"),/invalid TOTP secret/);
});
