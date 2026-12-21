// Staff invitation is separate from trainee invitation. Institution administrators can create pending instructor accounts only in their own institution. Never activate here.
// Supabase Auth sends the invitation directly to the employee's institutional mailbox.
const page="https://sosayouth.github.io/BRIDGE/admin.html";
const setupPage="https://sosayouth.github.io/BRIDGE/staff-setup.html";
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
async function mailError(response){
  if(response.status===429)return reply(429,{error:"메일 발송 한도에 도달했습니다. 잠시 후 다시 시도하세요."});
  let code="";try{const data=await response.json();code=data.error_code||data.code||"";}catch{}
  if(code==="email_address_not_authorized")return reply(503,{error:"메일 서버에서 이 주소의 발송을 허용하지 않습니다. BRIDGE 전용 SMTP 설정을 확인하세요."});
  return reply(503,{error:"메일 발송 요청 실패 또는 결과 불명확. 직원 목록과 수신함을 먼저 확인하세요."});
}
async function generateStaffLink(api,serviceHeaders,email,name,expectedId){
  const endpoint=new URL(api+"/auth/v1/admin/generate_link");
  endpoint.searchParams.set("redirect_to",page);
  const result=await fetch(endpoint.href,{method:"POST",headers:serviceHeaders,body:JSON.stringify({type:"invite",email,...(name===undefined?{}:{data:{full_name:name}})})});
  if(result.status===429)return {ok:false,response:limit()};
  if(!result.ok)return {ok:false,response:reply(409,{error:"가입 링크 발급 실패. 기존 가입 여부와 직원 목록을 확인하세요."})};
  const value=await result.json(),account=value?.user||value,properties=value?.properties||value;
  const token=properties?.hashed_token;
  if(!uuid.test(account?.id||"")||(expectedId&&expectedId!==account.id)||String(account.email||"").toLowerCase()!==email||account.email_confirmed_at||typeof token!=="string"||! /^[a-f0-9]{56,64}$/i.test(token)||properties.verification_type!=="invite")
    return {ok:false,response:reply(502,{error:"가입 링크 발급 결과를 확인하지 못했습니다. 직원 목록을 확인하세요."})};
  const url=new URL(setupPage);url.hash=new URLSearchParams({token_hash:token}).toString();
  return {ok:true,account,url:url.href};
}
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
    const action=body?.action||"invite";
    const resend=["resend","recover","link_existing"].includes(action);
    const link=action==="link"||action==="link_existing";
    if(!["invite","resend","recover","link","link_existing"].includes(action)|| (resend ? (!uuid.test(body?.user_id||"")||Object.keys(body||{}).some(k=>!["action","user_id"].includes(k))) : (!emailPattern.test(email)||name.length>80||Object.keys(body||{}).some(k=>!["email","name","action"].includes(k)))))
      return reply(400,{error:"기관 업무용 이메일과 이름을 확인하세요."});
    const userHeaders={apikey:anon,authorization,"content-type":"application/json"};
    const auth=await fetch(api+"/auth/v1/user",{headers:userHeaders});
    if(auth.status===429)return limit();
    if(!auth.ok)return reply(401,{error:"인증 상태를 다시 확인하세요."});
    const actor=await auth.json();
    if(!uuid.test(actor?.id||"")||!actor.email_confirmed_at)return reply(403,{error:"이메일 확인된 관리자만 이용할 수 있습니다."});
    const profileUrl=new URL(api+"/rest/v1/staff_profiles");
    profileUrl.search=new URLSearchParams({select:"user_id,role,status,institution_id",user_id:"eq."+actor.id,limit:"2"});
    const check=await fetch(profileUrl.href,{headers:userHeaders});
    if(check.status===429)return limit();
    if(!check.ok)return reply(403,{error:"직원 등록 권한을 확인할 수 없습니다."});
    const profiles=await check.json();
    if(!Array.isArray(profiles)||profiles.length!==1||profiles[0].user_id!==actor.id||profiles[0].status!=="active")
      return reply(403,{error:"활성 관리자의 직원 등록 권한을 확인하세요."});
    const profile=profiles[0];
    const scoped=profile.role==="institution_admin"&&typeof profile.institution_id==="string"&&profile.institution_id&&profile.institution_id!=="foundation";
    if(profile.role!=="super_admin"&&!scoped)
      return reply(403,{error:"활성 최고관리자 또는 소속기관 관리자의 권한을 확인하세요."});
    const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!key)return reply(503,{error:"초대 서버 설정을 확인하세요."});
    const serviceHeaders={apikey:key,authorization:"Bearer "+key,"content-type":"application/json"};
    if(resend){
      const id=body.user_id;
      if(id===actor.id)return reply(403,{error:"본인 계정은 직접 인증·재설정 메뉴를 이용하세요."});
      const url=new URL(api+"/rest/v1/staff_profiles");
      url.search=new URLSearchParams({select:"user_id,email,role,status,institution_id",user_id:"eq."+id,limit:"2"});
      const found=await fetch(url.href,{headers:userHeaders});
      if(!found.ok)return reply(403,{error:"직원 계정 관리 권한을 확인하세요."});
      const rows=await found.json(),target=Array.isArray(rows)&&rows.length===1?rows[0]:null;
      if(!target||target.user_id!==id||!emailPattern.test(target.email||"")||
        (scoped&&(target.institution_id!==profile.institution_id||!["instructor","viewer"].includes(target.role)))||
        (action!=="recover"?target.status!=="pending":!["pending","active"].includes(target.status)))
        return reply(403,{error:"메일 발송 대상과 관리 권한을 확인하세요."});
      const user=await fetch(api+"/auth/v1/admin/users/"+id,{headers:serviceHeaders});
      if(!user.ok)return reply(503,{error:"대상 이메일 인증 상태를 확인할 수 없습니다."});
      const current=await user.json();
      if(current?.id!==id||String(current.email||"").toLowerCase()!==target.email||
        (action!=="recover"?!!current.email_confirmed_at:!current.email_confirmed_at))
        return reply(409,{error:"이메일 인증 상태가 변경되었습니다. 직원 목록을 새로고침하세요."});
      if(link){
        const issued=await generateStaffLink(api,serviceHeaders,target.email,undefined,id);
        if(!issued.ok)return issued.response;
        return reply(200,{invited:true,user_id:id,join_url:issued.url});
      }
      const endpoint=action==="recover"?"recover":current.invited_at?"invite":"resend";
      const mail=new URL(api+"/auth/v1/"+endpoint);
      mail.searchParams.set("redirect_to",page);
      const payload=endpoint==="resend"?{email:target.email,type:"signup"}:{email:target.email};
      const sent=await fetch(mail.href,{method:"POST",headers:endpoint==="invite"?serviceHeaders:{apikey:anon,"content-type":"application/json"},body:JSON.stringify(payload)});
      if(!sent.ok)return mailError(sent);
      if(endpoint==="invite"){
        const value=await sent.json(),account=value?.user||value;
        if(account?.id!==id||String(account.email||"").toLowerCase()!==target.email)
          return reply(502,{error:"재발송 결과를 확인할 수 없습니다. 직원 목록을 확인하세요."});
      }
      return reply(200,{requested:true,action});
    }
    const targetUrl=new URL(api+"/rest/v1/staff_profiles");
    targetUrl.search=new URLSearchParams({select:"user_id",email:"eq."+email,limit:"1"});
    const existing=await fetch(targetUrl.href,{headers:scoped?serviceHeaders:userHeaders});
    if(existing.status===429)return limit();
    if(!existing.ok)return reply(503,{error:"기존 계정을 확인할 수 없습니다."});
    const targets=await existing.json();
    if(!Array.isArray(targets))return reply(503,{error:"기존 계정을 확인할 수 없습니다."});
    if(targets.length)return reply(409,{error:scoped?"이미 등록된 계정입니다. 직원 목록을 확인하거나 최고관리자에게 문의하세요.":"이미 등록된 계정입니다. 직원 목록의 수정 기능을 이용하세요."});
    let issued=null,account;
    if(link){
      issued=await generateStaffLink(api,serviceHeaders,email,name);
      if(!issued.ok)return issued.response;
      account=issued.account;
    }else{
    const invite=new URL(api+"/auth/v1/invite");
    invite.searchParams.set("redirect_to",page);
    const sent=await fetch(invite.href,{method:"POST",headers:{apikey:key,authorization:"Bearer "+key,"content-type":"application/json"},
      body:JSON.stringify({email,data:{full_name:name}})});
    if(sent.status===429)return limit();
    if(!sent.ok)return mailError(sent);
    const value=await sent.json();
    account=value?.user||value;
    }
    if(!uuid.test(account?.id||"")||String(account.email||"").toLowerCase()!==email)
      return reply(502,{error:"초대 결과를 확인하지 못했습니다. 직원 목록을 먼저 확인하세요."});
    // Auth trigger creates an unapproved viewer. The service-only binding RPC
    // rechecks the actor's scope under row locks; never trust a requested role or institution.
    if(scoped){
      const bound=await fetch(api+"/rest/v1/rpc/practicum_bind_institution_staff_invite",{
        method:"POST",headers:serviceHeaders,body:JSON.stringify({p_actor:actor.id,p_target:account.id,p_email:email})
      });
      if(!bound.ok)return reply(409,{error:"계정 생성 이후 기관 연결을 확인하지 못했습니다. 재전송하지 말고 최고관리자에게 문의하세요."});
    }
    return reply(200,{invited:true,user_id:account.id,...(link?{join_url:issued.url}:{})});
  }catch{
    return reply(503,{error:"처리 결과를 확인하지 못했습니다. 초대 재전송 전 직원 목록을 먼저 확인하세요."});
  }
});
