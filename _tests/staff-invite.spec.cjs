const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {resolve}=require("node:path");
const {runInNewContext}=require("node:vm");
const read=p=>readFileSync(resolve(__dirname,"..",p),"utf8");
const actor="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const target="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const email="staff@bwyf.or.kr";
const ok=[
  {id:actor,email_confirmed_at:"2026-12-17T00:00:00Z"},
  [{user_id:actor,role:"super_admin",status:"active"}],[],
  {id:target,email}
];
function harness(responses=[]){
  let handler;const calls=[];
  runInNewContext(read("backend/practicum-staff-invite/index.js"),{
    Deno:{env:{get:key=>({SUPABASE_URL:"https://mock.invalid",SUPABASE_ANON_KEY:"mock-public",SUPABASE_SERVICE_ROLE_KEY:"mock-private"})[key]},serve:fn=>handler=fn},
    URL,URLSearchParams,Response,fetch:async(url,init={})=>{
      calls.push({url:String(url),init});
      const next=responses.shift();assert.ok(next!==undefined,"unexpected upstream request");
      return new Response(JSON.stringify(next.body??next),{status:next.status??200});
    }
  });
  const post=(body={email,name:"합성 직원"},{origin="https://sosayouth.github.io",auth="Bearer synthetic-staff",method="POST"}={})=>
    handler(new Request("https://edge.invalid",{method,headers:{origin,...(auth?{authorization:auth}:{}),"content-type":"application/json"},...(method==="POST"?{body:JSON.stringify(body)}:{})}));
  return {calls,post};
}
test("staff invite uses verified superadmin then direct institutional mail; never activates a user",async()=>{
  const h=harness([...ok]);
  const r=await h.post();
  assert.equal(r.status,200);
  assert.deepEqual(await r.json(),{invited:true,user_id:target});
  assert.equal(h.calls.length,4);
  assert.match(h.calls[0].url,/\/auth\/v1\/user$/);
  assert.match(h.calls[1].url,/staff_profiles/);
  assert.match(h.calls[2].url,/staff_profiles/);
  const last=h.calls[3];assert.equal(new URL(last.url).pathname,"/auth/v1/invite");
  assert.equal(new URL(last.url).searchParams.get("redirect_to"),"https://sosayouth.github.io/BRIDGE/admin.html");
  assert.equal(last.init.headers.authorization,"Bearer mock-private");
  assert.deepEqual(JSON.parse(last.init.body),{email,data:{full_name:"합성 직원"}});
  for(const call of h.calls.slice(0,3))assert.equal(call.init.headers.authorization,"Bearer synthetic-staff");
});
test("staff invite rejects wrong origin, missing auth, wrong domain and supplied privilege fields",async()=>{
  const h=harness();
  assert.equal((await h.post(undefined,{origin:"https://other.invalid"})).status,403);
  assert.equal((await h.post(undefined,{auth:null})).status,401);
  assert.equal((await h.post({email:"other@example.invalid"})).status,400);
  assert.equal((await h.post({email,role:"super_admin"})).status,400);
  assert.equal(h.calls.length,0);
});
test("staff invite rejects unconfirmed, pending or unapproved-role callers before service access",async()=>{
  for(const [response,profiles] of [[{id:actor},ok[1]],[ok[0],[{user_id:actor,role:"foundation_admin",status:"active"}]],[ok[0],[{user_id:actor,role:"super_admin",status:"pending"}]]]){
    const h=harness([response,profiles]);assert.equal((await h.post()).status,403);assert.ok(h.calls.length<=2);
  }
});
test("staff invite refuses existing accounts and uncertain delivery without automatic resend",async()=>{
  const duplicate=harness([ok[0],ok[1],[{user_id:target}]]);
  assert.equal((await duplicate.post()).status,409);assert.equal(duplicate.calls.length,3);
  const failed=harness([ok[0],ok[1],[],{status:429,body:{error:"private diagnostic"}}]);
  const response=await failed.post();assert.equal(response.status,429);assert.equal(failed.calls.length,4);
  assert.doesNotMatch(JSON.stringify(await response.json()),/private diagnostic|mock-private/);
});
test("staff account UI exposes invite to active superadmin and scoped institution admin, keeps approval separate and preserves self-password setup",()=>{
  const s=read("admin.js");
  assert.match(s,/직원 계정 추가 및 수정/);
  assert.match(s,/allowAdd=canInviteStaff\(\)/);
  assert.match(s,/state\.profile\.role==="institution_admin"&&state\.profile\.institution_id/);
  assert.match(s,/functions\.invoke\("practicum-staff-invite"/);
  assert.match(s,/if\(type==="staff"&&!canModifyStaff\(record\)\)return/);
  assert.match(s,/checked\.data\?\.user\?\.id!==owner\.id/);
  assert.ok(Number((read("admin.html").match(/admin\.js\?v=1\.(\d+)"/)||[])[1])>=23,"administrator asset version must be 1.23 or later");
  assert.match(read("admin.html"),/id="pending-password"/);
});


test("institution manager invitation binds only a fresh pending instructor through a service-only RPC",async()=>{
  const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}];
  const h=harness([ok[0],profile,[],{id:target,email},{body:null}]);
  const response=await h.post();
  assert.equal(response.status,200);
  assert.equal(h.calls.length,5);
  assert.match(h.calls[4].url,/practicum_bind_institution_staff_invite$/);
  assert.equal(h.calls[4].init.headers.authorization,"Bearer mock-private");
  assert.deepEqual(JSON.parse(h.calls[4].init.body),{p_actor:actor,p_target:target,p_email:email});
  assert.equal(h.calls[2].init.headers.authorization,"Bearer mock-private");
  assert.deepEqual(JSON.parse(h.calls[3].init.body),{email,data:{full_name:"합성 직원"}});
});
test("institution manager invitation refuses other requested scopes, duplicate accounts and incomplete binding",async()=>{
  const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}];
  for(const extra of [{institution_id:"other"},{role:"super_admin"},{status:"active"}]){
    const denied=harness();assert.equal((await denied.post({email,...extra})).status,400);assert.equal(denied.calls.length,0);
  }
  for (const institution_id of [null,"foundation",""]){
    const denied=harness([ok[0],[{...profile[0],institution_id}]]);
    assert.equal((await denied.post()).status,403);assert.equal(denied.calls.length,2);
  }
  const existing=harness([ok[0],profile,[{user_id:target}]]);
  assert.equal((await existing.post()).status,409);assert.equal(existing.calls.length,3);
  const partial=harness([ok[0],profile,[],{id:target,email},{status:403,body:{error:"private detail"}}]);
  const response=await partial.post();
  assert.equal(response.status,409);
  assert.match(JSON.stringify(await response.json()),/재전송하지 말고/);
  assert.equal(partial.calls.length,5);
});


test("staff edit offers optional existing display name and saves atomically with the scoped RPC",()=>{
  const source=read("admin.js");
  assert.match(source,/field\("담당자 이름\(선택\)","text",record\.display_name\|\|"","display_name",false\)/);
  assert.match(source,/name\.querySelector\("input"\)\.maxLength=80/);
  assert.match(source,/rpc\("manage_staff_with_name",\{/);
  assert.match(source,/p_display_name:formValue\(form,"display_name"\)\.trim\(\)/);
  assert.match(source,/rpc\("manage_staff",\{p_user_id:p\.user_id/);
  const sql=read("backend/eorapshow_staff_display_name.sql");
  assert.match(sql,/perform private\.manage_staff_impl\(p_user_id,p_institution_id,p_role,p_status\)/);
  assert.match(sql,/revoke execute on function public\.manage_staff_with_name\(uuid,text,text,text,text\) from public,anon,authenticated,service_role/);
  assert.match(sql,/security invoker set search_path='' /);
});


test("phase 1/2 usability keeps scoped APIs, adds controls and uses server defaults",()=>{
  const admin=read("admin.js"),review=read("practicum-review.js"),ui=read("practicum-ui.js"),trainee=read("trainee.js"),sql=read("backend/bridge_usability_phase12.sql");
  assert.match(admin,/bridge_staff_email_status/);assert.match(admin,/이름·이메일 검색/);assert.match(admin,/bridge_staff_export_log/);
  assert.match(admin,/initialTab:"individual",initialLearner:p.id/);
  assert.match(review,/실습생 개인 관리/);assert.match(review,/이전 문서/);assert.match(review,/다음 문서/);
  assert.match(review,/bridge_bulk_reviewers/);assert.match(review,/bridge_bulk_report_due/);assert.match(review,/bridge_clone_cohort/);assert.match(review,/bridge_print_defaults/);
  assert.match(ui,/normalizePrintSettings\(defaults\?\.\[kind\]\)/);
  assert.match(trainee,/문서 검색/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/private\.practicum_assign_reviewer_checked/);
  assert.match(sql,/public\.practicum_report_assignment_edit/);
  assert.match(sql,/a\.person_id is null and not a\.excluded/);
  assert.match(sql,/not cancelled/);
  assert.doesNotMatch(sql,/insert into (?:auth\.users|public\.people|private\.practicum_members|private\.practicum_work|private\.practicum_attendance)\b/i);
});

test("pending invited staff can receive a new invite without reassigning or activating the account",async()=>{
  const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}];
  const row={user_id:target,email,role:"instructor",status:"pending",institution_id:"sosa"};
  const h=harness([ok[0],profile,[row],{id:target,email,invited_at:"2026-12-17T01:00:00Z"},{id:target,email}]);
  const r=await h.post({action:"resend",user_id:target});
  assert.equal(r.status,200);assert.deepEqual(await r.json(),{requested:true,action:"resend"});
  assert.equal(h.calls.length,5);assert.equal(new URL(h.calls[4].url).pathname,"/auth/v1/invite");
  assert.deepEqual(JSON.parse(h.calls[4].init.body),{email});
  assert.equal(h.calls[4].init.headers.authorization,"Bearer mock-private");
});
test("unconfirmed signup resends confirmation; confirmed accounts receive recovery, never a new invitation",async()=>{
  const row={user_id:target,email,role:"instructor",status:"pending",institution_id:"sosa"};
  for(const [action,auth,endpoint,payload] of [
    ["resend",{id:target,email},"resend",{email,type:"signup"}],
    ["recover",{id:target,email,email_confirmed_at:"2026-12-17T00:00:00Z"},"recover",{email}]
  ]){
    const h=harness([ok[0],ok[1],[row],auth,{}]);
    assert.equal((await h.post({action,user_id:target})).status,200);
    assert.equal(new URL(h.calls[4].url).pathname,"/auth/v1/"+endpoint);
    assert.deepEqual(JSON.parse(h.calls[4].init.body),payload);
    assert.equal(h.calls[4].init.headers.apikey,"mock-public");
  }
});
test("staff mail actions reject out-of-scope accounts, confirmed resend and injected recipient",async()=>{
  const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}];
  const row={user_id:target,email,role:"instructor",status:"pending",institution_id:"sosa"};
  const denied=harness([ok[0],profile,[{...row,institution_id:"other"}]]);
  assert.equal((await denied.post({action:"resend",user_id:target})).status,403);
  assert.equal(denied.calls.length,3);
  const stale=harness([ok[0],profile,[row],{id:target,email,email_confirmed_at:"2026-12-17T00:00:00Z"}]);
  assert.equal((await stale.post({action:"resend",user_id:target})).status,409);assert.equal(stale.calls.length,4);
  const injected=harness();assert.equal((await injected.post({action:"resend",user_id:target,email})).status,400);
  assert.equal(injected.calls.length,0);
});
test("mail-service authorization error produces a clear SMTP message without leaking internal diagnostics",async()=>{
  const row={user_id:target,email,role:"instructor",status:"pending",institution_id:"sosa"};
  const h=harness([ok[0],ok[1],[row],{id:target,email},{status:403,body:{error_code:"email_address_not_authorized",msg:"private"}}]);
  const r=await h.post({action:"resend",user_id:target});
  assert.equal(r.status,503);assert.match((await r.json()).error,/SMTP/);
});


test("staff mail request history is separate from verification and delivery",()=>{
 const s=read("admin.js");
 assert.match(s,/rpc\("bridge_staff_mail_history"\)/);
 assert.match(s,/메일 발송 요청","이메일 인증/);
 assert.match(s,/발송 요청 기록은 실제 수신 여부를 보장하지 않습니다/);
 assert.match(s,/mailBlocked=true/);
 const sql=read("backend/bridge_staff_mail_request_history.sql");
 assert.match(sql,/private\.bridge_staff_email_status_impl\(\)/);
 assert.match(sql,/revoke all on function public\.bridge_staff_mail_history\(\) from public, anon/);
});
test("staff recovery link does not open normal administration before password setup",()=>{
 const s=read("admin.js");
 assert.match(s,/if\(staffRecoveryActive\)return;/);
 assert.match(s,/scope:"local"/);
 assert.match(s,/변경 후 다시 로그인/);
 assert.match(s,/session\.data\?\.session\?\.access_token===recoveryToken/);
});


test("staff mail request status uses text-labeled colored badges without changing CSV values to DOM nodes",()=>{
 const s=read("admin.js"),h=read("admin.html");
 assert.match(s,/mailBadge\(p\),label\(p\)/);
 assert.match(s,/mailLabel\(p\),label\(p\)/);
 assert.match(s,/tone:"success",title:"요청 기록 있음"/);
 assert.match(s,/tone:"warning",title:"발송 기록 없음"/);
 for(const tone of ["success","warning","failure","neutral"])assert.match(h,new RegExp("\\.staff-mail-"+tone+"\\{"));
});

const tokenHash="a".repeat(56);
const generated={id:target,email,hashed_token:tokenHash,verification_type:"invite"};
test("new link uses generate_link without mail and binds pending scoped staff before returning token",async()=>{
 const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}];
 const h=harness([ok[0],profile,[],generated,{body:null}]);const r=await h.post({action:"link",email,name:"합성 직원"});
 assert.equal(r.status,200);const link=new URL((await r.json()).join_url);assert.equal(link.pathname,"/BRIDGE/staff-setup.html");assert.equal(link.hash,"#token_hash="+tokenHash);
 assert.equal(new URL(h.calls[3].url).pathname,"/auth/v1/admin/generate_link");assert.equal(JSON.parse(h.calls[3].init.body).type,"invite");assert.match(h.calls[4].url,/practicum_bind_institution_staff_invite$/);
 const fail=harness([ok[0],profile,[],generated,{status:403,body:{error:"private"}}]);const f=await fail.post({action:"link",email});assert.equal(f.status,409);assert.doesNotMatch(JSON.stringify(await f.json()),new RegExp(tokenHash));
});
test("existing staff link cannot target another institution or confirmed staff",async()=>{
 const profile=[{user_id:actor,role:"institution_admin",status:"active",institution_id:"sosa"}],row={user_id:target,email,role:"instructor",status:"pending",institution_id:"sosa"};
 const denied=harness([ok[0],profile,[{...row,institution_id:"other"}]]);assert.equal((await denied.post({action:"link_existing",user_id:target})).status,403);
 const confirmed=harness([ok[0],profile,[row],{id:target,email,email_confirmed_at:"2026-12-17"}]);assert.equal((await confirmed.post({action:"link_existing",user_id:target})).status,409);
 const h=harness([ok[0],profile,[row],{id:target,email},generated]);assert.equal((await h.post({action:"link_existing",user_id:target})).status,200);
});
test("staff link UI prompts explicit password setup and keeps Auth session isolated",()=>{
 const a=read("admin.js"),s=read("staff-setup.js");assert.match(a,/가입 링크 발급하기/);assert.match(a,/action:"link_existing"/);assert.match(s,/persistSession:false/);assert.match(s,/verifyOtp\(\{token_hash:token,type:"invite"\}\)/);assert.match(s,/updateUser\(\{password:value\}\)/);assert.match(s,/staff_profiles/);
});