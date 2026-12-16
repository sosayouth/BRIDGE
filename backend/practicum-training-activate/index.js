// One narrowly scoped provisioning operation for the five pre-registered synthetic test learners.
// Uses the normal trainee invitation trigger; never creates staff roles or changes existing passwords.
const origin="https://sosayouth.github.io";
const headers={"access-control-allow-origin":origin,"access-control-allow-headers":"authorization, apikey, x-client-info, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version","access-control-allow-methods":"POST, OPTIONS","cache-control":"no-store","vary":"Origin"};
const reply=(status,body)=>new Response(JSON.stringify(body),{status,headers:{...headers,"content-type":"application/json; charset=utf-8"}});
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const targets=[
  ["bwyf11","f00a01f5-2706-4523-a5bf-78662b317bc2","0900b817-f316-487d-aec0-f2503c70eac3"],
  ["bwyf22","3c51cbcc-2fb9-497f-8a79-f160acf3b1c4","5f218be5-a436-4965-a9fd-ae648a2c375c"],
  ["bwyf33","2852f304-4cc0-4427-8916-6861d4e55ce5","06a429c1-77d9-497c-8b72-8d7be3f81ab7"],
  ["bwyf44","f38b4264-bdc4-4b40-9459-48a4d67feb71","d79c9301-a29f-4960-a5f7-4c56428c4ce0"],
  ["bwyf55","7fd670db-a477-4102-9ed8-933bd271c61c","13c039ce-ef24-458a-8ee2-a730c0682cc8"]
];
Deno.serve(async request=>{
  if(request.headers.get("origin")!==origin)return reply(403,{error:"허용되지 않은 접속 주소입니다."});
  if(request.method==="OPTIONS")return new Response(null,{status:204,headers});
  if(request.method!=="POST")return reply(405,{error:"요청 방식을 확인하세요."});
  const authorization=request.headers.get("authorization");
  if(!authorization?.startsWith("Bearer ")||authorization.length<=7)return reply(401,{error:"최고관리자 로그인이 필요합니다."});
  const api=Deno.env.get("SUPABASE_URL"),anon=Deno.env.get("SUPABASE_ANON_KEY");
  if(!api||!anon)return reply(503,{error:"인증 서버 설정을 확인하세요."});
  const userHeaders={apikey:anon,authorization,"content-type":"application/json"};
  try{
    const body=await request.json(),password=body?.password;
    if(!body||Object.keys(body).length!==1||typeof password!=="string"||password.length<6||new TextEncoder().encode(password).length>72||!password.trim())
      return reply(400,{error:"점검용 임시 비밀번호를 확인하세요."});
    const verified=await fetch(api+"/auth/v1/user",{headers:userHeaders});
    if(!verified.ok)return reply(401,{error:"인증 상태를 확인하세요."});
    const actor=await verified.json();
    if(!uuid.test(actor?.id||"")||!actor.email_confirmed_at)return reply(403,{error:"이메일 확인된 최고관리자만 이용할 수 있습니다."});
    const profileUrl=new URL(api+"/rest/v1/staff_profiles");
    profileUrl.search=new URLSearchParams({select:"user_id,role,status",user_id:"eq."+actor.id,limit:"2"});
    const check=await fetch(profileUrl.href,{headers:userHeaders});
    if(!check.ok)return reply(403,{error:"관리 권한을 확인할 수 없습니다."});
    const profiles=await check.json();
    if(!Array.isArray(profiles)||profiles.length!==1||profiles[0].user_id!==actor.id||profiles[0].role!=="super_admin"||profiles[0].status!=="active")
      return reply(403,{error:"활성 최고관리자만 점검 계정을 연결할 수 있습니다."});
    const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if(!key)return reply(503,{error:"인증 서버 설정을 확인하세요."});
    const rpc=(name,payload)=>fetch(api+"/rest/v1/rpc/"+name,{method:"POST",headers:userHeaders,body:JSON.stringify(payload)});
    const results=[];
    for(const [id,cohort,person] of targets){
      const email=id+"@training.eorapshow.invalid";
      try{
        const board=await rpc("practicum_board",{p_cohort:cohort});
        if(!board.ok){results.push({id,status:"check"});continue;}
        const data=await board.json();
        const row=data?.can_manage&&Array.isArray(data.roster)&&data.roster.find(r=>r.id===person&&r.email===email&&r.name==="점검용 실습생 ("+id+")"&&["planned","in_progress"].includes(r.practice_status));
        if(!row){results.push({id,status:"check"});continue;}
        if(row.account==="active"){results.push({id,status:"existing"});continue;}
        if(!["registered","invited"].includes(row.account)){results.push({id,status:"check"});continue;}
        // Normal manager RPC issues a single-use invitation, checked by on_auth_user_created.
        const invitation=await rpc("practicum_issue_invite",{p_person:person,p_email:email,p_reviewer:row.reviewer_id||null});
        if(!invitation.ok){results.push({id,status:"check"});continue;}
        const ticket=await invitation.json();
        if(ticket?.email!==email||ticket.existing!==false||!/^[a-f0-9]{64}$/.test(ticket.ticket||"")){results.push({id,status:"check"});continue;}
        const created=await fetch(api+"/auth/v1/admin/users",{method:"POST",headers:{apikey:key,authorization:"Bearer "+key,"content-type":"application/json"},body:JSON.stringify({email,password,email_confirm:true,user_metadata:{eorapshow_invitation:ticket.ticket}})});
        // Never return tickets, passwords, Auth responses or tokens. An uncertain response is not retried automatically.
        if(!created.ok){results.push({id,status:"check"});continue;}
        const account=await created.json();
        if(!uuid.test(account?.id||"")||String(account.email||"").toLowerCase()!==email){results.push({id,status:"check"});continue;}
        const verifiedBoard=await rpc("practicum_board",{p_cohort:cohort});
        const verifiedData=verifiedBoard.ok?await verifiedBoard.json():null;
        const linked=verifiedData?.can_manage&&verifiedData.roster?.some(r=>r.id===person&&r.email===email&&r.account==="active");
        results.push({id,status:linked?"created":"check"});
      }catch{results.push({id,status:"check"});}
    }
    return reply(200,{results});
  }catch{return reply(503,{error:"처리 결과를 확인하지 못했습니다. 명단을 먼저 확인하세요."});}
});