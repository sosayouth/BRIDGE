const {test}=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {runInNewContext}=require("node:vm");
const code=readFileSync("backend/practicum-training-auth-delete/index.js","utf8");
const actor="00000000-0000-0000-0000-000000000001", target="00000000-0000-0000-0000-000000000020";
const email="bwyf11@training.eorapshow.invalid", origin="https://sosayouth.github.io";
const permit={status:"authorized",login_id:"bwyf11",auth_user_id:target,email};
async function invoke(options={}){
 let handler, authorizations=0, deletes=0;
 const calls=[];
 const api="https://fixture.invalid";
 const env={SUPABASE_URL:api,SUPABASE_ANON_KEY:"mock-anon",SUPABASE_SERVICE_ROLE_KEY:"mock-service"};
 const json=(body,status=200)=>new Response(JSON.stringify(body),{status});
 const fetch=async(url,init={})=>{
  calls.push({url,method:init.method||"GET"});
  if(url===api+"/auth/v1/user")return json({id:actor,email_confirmed_at:"confirmed"},options.badToken?401:200);
  if(url.endsWith("/rpc/practicum_training_auth_delete_authorize")){
   authorizations++;
   assert.equal(init.headers.authorization,"Bearer mock-user");
   if(options.denied||(options.changed&&authorizations===2))return json({},403);
   return json(options.absent?{status:"auth_absent",login_id:"bwyf11"}:permit);
  }
  if(url===api+"/auth/v1/admin/users/"+target){
   assert.equal(init.headers.authorization,"Bearer mock-service");
   if(init.method==="DELETE"){deletes++;return json({},options.deleteError?500:200);}
   return json({id:target,email:options.mismatch?"other@example.invalid":email});
  }
  if(url.endsWith("/rpc/practicum_training_auth_cleanup_status"))return json([{login_id:"bwyf11",status:options.unconfirmed?"pending":"auth_absent"}]);
  throw new Error("Unexpected API request");
 };
 runInNewContext(code,{Deno:{serve:fn=>handler=fn,env:{get:k=>env[k]}},fetch,Response,URL,JSON});
 const response=await handler(new Request(api+"/edge",{method:"POST",headers:{origin:options.origin||origin,authorization:"Bearer mock-user","content-type":"application/json"},body:JSON.stringify(options.body||{login_id:"bwyf11",confirmation:"인증 삭제 bwyf11"})}));
 return {status:response.status,body:await response.json(),deletes,authorizations,calls};
}
test("exact queued target and confirmation; success requires post-delete reconciliation",async()=>{
 const r=await invoke();assert.equal(r.status,200);assert.equal(r.body.status,"auth_absent");assert.equal(r.deletes,1);assert.equal(r.authorizations,2);
 assert.deepEqual(Object.keys(r.body).sort(),["login_id","status"]);
});
test("reject invalid target, extra UUID, invalid token, foreign origin, and denied authorization",async()=>{
 for(const options of [{body:{login_id:"ordinary",confirmation:"인증 삭제 ordinary"}},{body:{login_id:"bwyf11",confirmation:"인증 삭제 bwyf11",auth_user_id:actor}},{badToken:true},{origin:"https://other.invalid"},{denied:true}]){
  const r=await invoke(options);assert.ok(r.status>=400);assert.equal(r.deletes,0);
 }
});
test("no deletion on changed identity or stale authorization; absent is idempotent",async()=>{
 for(const options of [{mismatch:true},{changed:true}]){const r=await invoke(options);assert.equal(r.status,409);assert.equal(r.deletes,0);}
 const r=await invoke({absent:true});assert.equal(r.status,200);assert.equal(r.deletes,0);
});
test("uncertain delete response or verification failure is never automatically retried",async()=>{
 for(const options of [{deleteError:true},{unconfirmed:true}]){const r=await invoke(options);assert.equal(r.status,409);assert.equal(r.deletes,1);}
});
