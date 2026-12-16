// Only exact queued synthetic Auth identities may be deleted; no bulk operation.
const origin="https://sosayouth.github.io";
const headers={"access-control-allow-origin":origin,"access-control-allow-headers":"authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version","access-control-allow-methods":"POST, OPTIONS","cache-control":"no-store","vary":"Origin"};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const allowed=/^bwyf(?:11|22|33|44|55)$/;
Deno.serve(async request=>{
 if(request.headers.get("origin")!==origin)return reply(403,{error:"허용되지 않은 접속 주소입니다."});
 if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
 if(request.method!=="POST")return reply(405,{error:"요청 방식을 확인하세요."});
 const authorization=request.headers.get("authorization");
 if(!authorization?.startsWith("Bearer ")||authorization.length<=7)return reply(401,{error:"최고관리자 로그인이 필요합니다."});
 const api=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!api||!anon||!key)return reply(503,{error:"인증 서버 설정을 확인하세요."});
 const userHeaders={apikey:anon,authorization,"content-type":"application/json"};
 const adminHeaders={apikey:key,authorization:"Bearer "+key,"content-type":"application/json"};
 try{
  const body=await request.json();
  const id=body?.login_id,confirmation=body?.confirmation;
  if(!body||Object.keys(body).length!==2||typeof id!=="string"||!allowed.test(id)||confirmation!=="인증 삭제 "+id)
   return reply(400,{error:"정확한 점검 계정 확인 문구가 필요합니다."});
  const verified=await fetch(api+"/auth/v1/user",{headers:userHeaders});
  if(!verified.ok)return reply(401,{error:"인증 상태를 확인하세요."});
  const actor=await verified.json();
  if(!uuid.test(actor?.id||"")||!actor.email_confirmed_at)return reply(403,{error:"확인된 최고관리자만 이용할 수 있습니다."});
  const rpc=(name,payload)=>fetch(api+"/rest/v1/rpc/"+name,{method:"POST",headers:userHeaders,body:JSON.stringify(payload)});
  // Database verifies current staff status, live AAL2 session, queued identity and references.
  const authorize=()=>rpc("practicum_training_auth_delete_authorize",{p_login_id:id,p_confirmation:confirmation});
  const permit=await authorize();
  if(!permit.ok)return reply(403,{error:"정리 조건을 충족하지 않았습니다. 후속 정리 현황을 확인하세요."});
  const target=await permit.json();
  if(target?.login_id===id&&target.status==="auth_absent")return reply(200,{login_id:id,status:"auth_absent"});
  const email=id+"@training.eorapshow.invalid";
  if(target?.status!=="authorized"||target.login_id!==id||target.email!==email||!uuid.test(target.auth_user_id||"")||target.auth_user_id===actor.id)
   return reply(409,{error:"정리 대상 인증 정보를 확인할 수 없습니다."});
  const url=api+"/auth/v1/admin/users/"+target.auth_user_id;
  const lookup=await fetch(url,{headers:adminHeaders});
  if(!lookup.ok)return reply(409,{error:"인증 상태가 변경되었습니다. 현황을 다시 조회하세요."});
  const account=await lookup.json();
  if(account?.id!==target.auth_user_id||String(account.email||"").toLowerCase()!==email)
   return reply(409,{error:"인증 계정이 일치하지 않습니다."});
  // Recheck immediately before the irreversible API call. Never accept a caller-supplied Auth UUID.
  const again=await authorize();
  if(!again.ok)return reply(409,{error:"정리 조건이 변경되었습니다."});
  const latest=await again.json();
  if(latest?.status!=="authorized"||latest.login_id!==id||latest.auth_user_id!==target.auth_user_id||latest.email!==email)
   return reply(409,{error:"정리 조건이 변경되었습니다."});
  const removed=await fetch(url,{method:"DELETE",headers:adminHeaders,body:JSON.stringify({should_soft_delete:false})});
  if(!removed.ok)return reply(409,{error:"삭제 결과를 확정하지 못했습니다. 후속 정리 현황을 먼저 확인하세요."});
  const after=await rpc("practicum_training_auth_cleanup_status",{});
  const data=after.ok?await after.json():null;
  if(!Array.isArray(data)||!data.some(row=>row.login_id===id&&row.status==="auth_absent"))
   return reply(409,{error:"삭제 응답은 확인했으나 최종 상태는 확인되지 않았습니다. 다시 삭제하지 말고 현황을 조회하세요."});
  return reply(200,{login_id:id,status:"auth_absent"});
 }catch{return reply(503,{error:"결과를 확인하지 못했습니다. 후속 정리 현황을 조회하세요."});}
});
