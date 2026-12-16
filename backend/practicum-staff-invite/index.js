// Staff invitation is separate from trainee invitation. It never assigns roles or activates accounts.
// Supabase Auth sends the invitation directly to the employee's institutional mailbox.
const page="https://sosayouth.github.io/BRIDGE/admin.html";
const origin=new URL(page).origin;
const headers={
  "access-control-allow-origin":origin,
  "access-control-allow-headers":"authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "access-control-allow-methods":"POST, OPTIONS",
  "cache-control":"no-store","vary":"Origin"
};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const emailPattern=/^[a-z0-9][a-z0-9._+%-]{0,63}@bwyf\.or\.kr$/;
const limit=()=>reply(429,{error:"요청이 많습니다. 잠시 후 직원 목록을 먼저 확인하세요."});
Deno.serve(async request=>{
  const from=request.headers.get("origin");
  if(from&&from!==origin)return reply(403,{error:"허용되지 않은 접속 주소입니다."});
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="POST")return reply(405,{error:"요청 방식을 확인하세요."});
  const authorization=request.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")||authorization.length<=7)return reply(401,{error:"직원 로그인이 필요합니다."});
  const api=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(!api||!anon)return reply(503,{error:"인증 서버 설정을 확인하세요."});
  try{
    const body=await request.json();
    const email=typeof body?.email==="string"?body.email.trim().toLowerCase():"";
    const name=typeof body?.name==="string"?body.name.trim():"";
    if(!emailPattern.test(email)||name.length>80||Object.keys(body||{}).some(k=>!["email","name"].includes(k)))
      return reply(400,{error:"기관 업무용 이메일과 이름을 확인하세요."});
    const userHeaders={apikey:anon,authorization,"content-type":"application/json"};
    const auth=await fetch(api+"/auth/v1/user",{headers:userHeaders});
    if(auth.status===429)return limit();
    if(!auth.ok)return reply(401,{error:"인증 상태를 다시 확인하세요."});
    const actor=await auth.json();
    if(!uuid.test(actor?.id||"")||!actor.email_confirmed_at)return reply(403,{error:"이메일 확인된 관리자만 이용할 수 있습니다."});
    const profileUrl=new URL(api+"/rest/v1/staff_profiles");
    profileUrl.search=new URLSearchParams({select:"user_id,role,status",user_id:"eq."+actor.id,limit:"2"});
    const check=await fetch(profileUrl.href,{headers:userHeaders});
    if(check.status===429)return limit();
    if(!check.ok)return reply(403,{error:"직원 등록 권한을 확인할 수 없습니다."});
    const profiles=await check.json();
    if(!Array.isArray(profiles)||profiles.length!==1||profiles[0].user_id!==actor.id||
      profiles[0].role!=="super_admin"||profiles[0].status!=="active")
      return reply(403,{error:"활성 최고관리자만 직원 계정을 추가할 수 있습니다."});
    const targetUrl=new URL(api+"/rest/v1/staff_profiles");
    targetUrl.search=new URLSearchParams({select:"user_id",email:"eq."+email,limit:"1"});
    const existing=await fetch(targetUrl.href,{headers:userHeaders});
    if(existing.status===429)return limit();
    if(!existing.ok)return reply(503,{error:"기존 계정을 확인할 수 없습니다."});
    const targets=await existing.json();
    if(!Array.isArray(targets))return reply(503,{error:"기존 계정을 확인할 수 없습니다."});
    if(targets.length)return reply(409,{error:"이미 등록된 계정입니다. 직원 목록의 수정 기능을 이용하세요."});
    const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!key)return reply(503,{error:"초대 서버 설정을 확인하세요."});
    const invite=new URL(api+"/auth/v1/invite");
    invite.searchParams.set("redirect_to",page);
    const sent=await fetch(invite.href,{method:"POST",headers:{apikey:key,authorization:"Bearer "+key,"content-type":"application/json"},
      body:JSON.stringify({email,data:{full_name:name}})});
    if(sent.status===429)return limit();
    if(!sent.ok)return reply(409,{error:"초대 결과를 확인하지 못했습니다. 직원 목록을 먼저 확인하고 담당자에게 문의하세요."});
    const value=await sent.json();
    const account=value?.user||value;
    if(!uuid.test(account?.id||"")||String(account.email||"").toLowerCase()!==email)
      return reply(502,{error:"초대 결과를 확인하지 못했습니다. 직원 목록을 먼저 확인하세요."});
    // Existing on_auth_user_created trigger creates an unapproved staff profile.
    // No role assignment, email confirmation, password reset, or activation here.
    return reply(200,{invited:true,user_id:account.id});
  }catch{
    return reply(503,{error:"처리 결과를 확인하지 못했습니다. 초대 재전송 전 직원 목록을 먼저 확인하세요."});
  }
});
