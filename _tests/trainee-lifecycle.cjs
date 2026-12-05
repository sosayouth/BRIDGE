const test=require("node:test");
const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {resolve}=require("node:path");
const {runInNewContext}=require("node:vm");

// This ledger is synthetic: no network, private account, token or database is accessed.
const personId="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const cohortId="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const email="trainee@synthetic.invalid";
function fixture(){
  const state={password:null,membership:true,staffAuthorized:true,updated:0,sequence:0};
  const links=new Map(),sessions=new Set(),calls=[];
  let handle;
  const env={
    SUPABASE_URL:"https://auth.synthetic.invalid",
    SUPABASE_ANON_KEY:"synthetic-anon",
    SUPABASE_SERVICE_ROLE_KEY:"synthetic-service"
  };
  const upstream=async(url,init)=>{
    const path=new URL(url).pathname;
    const body=JSON.parse(init.body||"{}");
    const bearer=init.headers?.authorization;
    calls.push({path,method:init.method});
    if(path==="/rest/v1/rpc/practicum_issue_invite"){
      if(!state.staffAuthorized||bearer!=="Bearer synthetic-staff")
        return {status:403,body:{message:"권한이 없습니다."}};
      return {status:200,body:{email,existing:false,ticket:"synthetic-ticket"}};
    }
    if(path==="/rest/v1/rpc/practicum_account_link_target"){
      if(!state.staffAuthorized||bearer!=="Bearer synthetic-staff")
        return {status:403,body:{message:"권한이 없습니다."}};
      return {status:200,body:email};
    }
    if(path==="/auth/v1/admin/generate_link"){
      assert.equal(init.headers.apikey,"synthetic-service");
      const hash="synthetic-hash-"+(++state.sequence);
      links.set(hash,{type:body.type,used:false,expired:false});
      return {status:200,body:{hashed_token:hash}};
    }
    if(path==="/auth/v1/verify"){
      const record=links.get(body.token_hash);
      if(!record||record.used||record.expired||record.type!==body.type)
        return {status:422,body:{message:"synthetic upstream detail"}};
      record.used=true;
      const access="synthetic-session-"+state.sequence;
      sessions.add(access);
      return {status:200,body:{access_token:access,refresh_token:"synthetic-refresh"}};
    }
    if(path==="/rest/v1/rpc/practicum_home"){
      const token=String(bearer||"").replace("Bearer ","");
      if(!sessions.has(token))return {status:401,body:[]};
      return {status:200,body:state.membership?[{id:"synthetic-cohort"}]:[]};
    }
    if(path==="/auth/v1/user"){
      const token=String(bearer||"").replace("Bearer ","");
      if(init.method!=="PUT"||!sessions.has(token))return {status:401,body:{}};
      state.password=body.password;
      state.updated++;
      return {status:200,body:{id:"synthetic-user"}};
    }
    throw Error("unexpected synthetic upstream: "+path);
  };
  const code=readFileSync(resolve(__dirname,"..","backend/practicum-invite/index.js"),"utf8");
  runInNewContext(code,{
    URL,URLSearchParams,Response,
    Deno:{env:{get:name=>env[name]},serve:fn=>{handle=fn;}},
    fetch:async(url,init)=>{
      const result=await upstream(url,init);
      return new Response(JSON.stringify(result.body),{status:result.status});
    }
  });
  const post=(body,{auth="Bearer synthetic-staff"}={})=>{
    const headers={origin:"https://sosayouth.github.io","content-type":"application/json"};
    if(auth)headers.authorization=auth;
    return handle(new Request("https://auth.synthetic.invalid/functions/v1/practicum-invite",{
      method:"POST",headers,body:JSON.stringify(body)
    }));
  };
  const extract=async(response,param)=>{
    assert.equal(response.status,200);
    assert.equal(response.headers.get("cache-control"),"no-store");
    const url=new URL((await response.json()).url);
    assert.equal(url.origin+url.pathname,"https://sosayouth.github.io/BRIDGE/trainee.html");
    assert.equal(url.search,"");
    const hash=new URLSearchParams(url.hash.slice(1));
    assert.equal(hash.get("type"),param==="reset_token"?"recovery":"invite");
    const token=hash.get(param);
    assert.ok(token);
    return token;
  };
  const activate=(hash,type,password)=>post({
    action:"activate",tokenHash:hash,type,password
  },{auth:null});
  return {state,links,calls,post,extract,activate};
}
test("one-use trainee invitation, activation, recovery and replay rejection",async()=>{
  const f=fixture();
  const token=await f.extract(await f.post({personId,email}),"setup_token");
  const created=await f.activate(token,"invite","SyntheticFirst2027!");
  assert.equal(created.status,200);
  assert.equal((await created.json()).refresh_token,"synthetic-refresh");
  assert.equal(f.state.password,"SyntheticFirst2027!");
  assert.equal(f.state.updated,1);

  const replay=await f.activate(token,"invite","SyntheticReplay2027!");
  assert.equal(replay.status,400);
  assert.equal((await replay.json()).access_token,undefined);
  assert.equal(f.state.password,"SyntheticFirst2027!");
  assert.equal(f.state.updated,1);

  const reset=await f.extract(await f.post({action:"reset",personId,cohortId}),"reset_token");
  const changed=await f.activate(reset,"recovery","SyntheticRecovered2027!");
  assert.equal(changed.status,200);
  assert.equal(f.state.password,"SyntheticRecovered2027!");
  assert.equal(f.state.updated,2);
  const resetReplay=await f.activate(reset,"recovery","SyntheticReuse2027!");
  assert.equal(resetReplay.status,400);
  assert.equal(f.state.updated,2);
});
test("expired recovery, wrong link type, and unassigned trainee never write passwords",async()=>{
  const f=fixture();
  const expired=await f.extract(await f.post({action:"reset",personId,cohortId}),"reset_token");
  f.links.get(expired).expired=true;
  assert.equal((await f.activate(expired,"recovery","SyntheticExpired2027!")).status,400);
  const next=await f.extract(await f.post({personId,email}),"setup_token");
  assert.equal((await f.activate(next,"recovery","SyntheticWrongType2027!")).status,400);
  f.state.membership=false;
  const denied=await f.activate(next,"invite","SyntheticNoCohort2027!");
  assert.equal(denied.status,403);
  const body=await denied.json();
  assert.equal(body.access_token,undefined);
  assert.equal(body.refresh_token,undefined);
  assert.equal(f.state.updated,0);
  assert.equal(f.calls.filter(call=>call.path==="/auth/v1/user").length,0);
  assert.equal((await f.activate(next,"invite","SyntheticReplay2027!")).status,400);
});
test("revoked synthetic staff cannot issue or recover a trainee link",async()=>{
  const f=fixture();
  f.state.staffAuthorized=false;
  assert.equal((await f.post({personId,email})).status,403);
  assert.equal((await f.post({action:"reset",personId,cohortId})).status,403);
  assert.equal(f.links.size,0);
  assert.equal(f.state.updated,0);
  assert.equal(f.calls.filter(call=>call.path==="/auth/v1/admin/generate_link").length,0);
});