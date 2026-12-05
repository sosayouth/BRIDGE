"use strict";
/*
 * Explicitly opt-in smoke for an approved, completely separate Supabase QA project.
 * Zero data writes: only Auth health and denied anonymous RPC, with no real identities.
 * Not a substitute for human-observed E2E-01..08.
 */
const PRODUCTION_REF="yopweozdrvhfiiqohkwe";
const REF=/^[a-z0-9]{20}$/;
const cohort="11111111-1111-4111-8111-111111111111"; // synthetic UUID, NOT a real pupil
const allowedResults=new Set([401,403]);

function validateTarget({url,ref,approved,anonKey}){
  if(approved!==true)throw Error("BLOCK: no explicit isolated QA run approval");
  if(typeof ref!=="string"||!REF.test(ref))throw Error("BLOCK: invalid staging project ref");
  if(ref===PRODUCTION_REF)throw Error("BLOCK: the production Supabase project is forbidden");
  if(typeof url!=="string")throw Error("BLOCK: missing isolated QA API URL");
  let parsed;
  try { parsed=new URL(url); }catch {throw Error("BLOCK: invalid isolated QA URL");}
  if(parsed.protocol!=="https:"||parsed.hostname!==ref+".supabase.co"||
    parsed.username||parsed.password||parsed.port||parsed.pathname!=="/"||
    parsed.search||parsed.hash)
    throw Error("BLOCK: staging API hostname must be exactly the isolated project endpoint");
  if(typeof anonKey!=="string"||anonKey.length<20)
    throw Error("BLOCK: isolated project's publishable/anon key is not configured");
  if(anonKey.includes("\n")||anonKey.includes("\r"))
    throw Error("BLOCK: newline in QA key");
  // Prevent accidental privileged smoke even when a secret is misconfigured.
  if(anonKey.startsWith("sb_secret_"))
    throw Error("BLOCK: service-role or secret API keys are forbidden");
  if(anonKey.startsWith("eyJ")) {
    try {
      const parts=anonKey.split(".");
      if(parts.length!==3||JSON.parse(Buffer.from(parts[1],"base64url")).role!=="anon")
        throw Error("not-anon");
    }catch {
      throw Error("BLOCK: only a legacy anon JWT can be used as an Auth bearer");
    }
  } else if(!anonKey.startsWith("sb_publishable_"))
    throw Error("BLOCK: only a publishable or legacy anon key is allowed");
  return Object.freeze({origin:parsed.origin,ref});
}
async function request(origin,path,{method="GET",key,body}={}){
  const headers={"apikey":key,"accept":"application/json"};
  if(key.startsWith("eyJ"))headers.authorization="Bearer "+key;
  if(body!==undefined)headers["content-type"]="application/json";
  let res;
  try {
    res=await fetch(origin+path,{
      method,headers,redirect:"manual",signal:AbortSignal.timeout(10000),
      ...(body===undefined?{}:{body:JSON.stringify(body)})
    });
  }catch {
    throw Error("BLOCK: isolated QA service is unreachable");
  }
  // No error body, URL, JWT, key, account data, or headers are logged.
  return {status:res.status,redirect:res.status>=300&&res.status<400};
}
async function runSmoke(options){
  const target=validateTarget(options);
  const health=await request(target.origin,"/auth/v1/health",{key:options.anonKey});
  if(health.redirect||health.status!==200)
    throw Error("BLOCK: isolated Auth health endpoint is not ready");
  const result=await request(target.origin,"/rest/v1/rpc/practicum_closeout_list",{
    method:"POST",key:options.anonKey,body:{p_cohort:cohort}
  });
  if(result.redirect||!allowedResults.has(result.status))
    throw Error("BLOCK: anonymous closeout RPC was not denied as expected, or RPC is missing");
  return Object.freeze({
    staging_ref:target.ref,auth_health:"passed",anonymous_closeout:"denied",
    live_e2e_cases_completed:0,release_ready:false
  });
}
if(require.main===module){
  const args={
    url:process.env.BRIDGE_STAGING_URL,
    ref:process.env.BRIDGE_STAGING_PROJECT_REF,
    anonKey:process.env.BRIDGE_STAGING_ANON_KEY,
    approved:process.env.BRIDGE_STAGING_APPROVED==="true"
  };
  runSmoke(args).then(result=>{
    process.stdout.write(JSON.stringify(result)+"\n");
  }).catch(error=>{
    // Guard failures never echo secrets, URLs, response data or user information.
    process.stderr.write("Isolated QA boundary gate: "+error.message+"\n");
    process.exitCode=1;
  });
}
module.exports={PRODUCTION_REF,validateTarget,runSmoke};
