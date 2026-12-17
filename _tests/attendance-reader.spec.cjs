"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const vm=require("node:vm");
const base="https://sosayouth.github.io/BRIDGE/trainee.html";
const tag="77777777-7777-4777-8777-777777777777";

function fixture(){
  const data=new Map();
  const localStorage={
    getItem:key=>data.has(key)?data.get(key):null,
    setItem:(key,value)=>data.set(key,String(value)),
    removeItem:key=>data.delete(key)
  };
  const window={EorapPracticum:{}};
  const source=fs.readFileSync(path.resolve(__dirname,"..","practicum-attendance-reader.js"),"utf8");
  vm.runInNewContext(source,{window,location:{href:base},localStorage,URL,JSON,Date});
  return {reader:window.EorapAttendanceReader,localStorage,data};
}

test("official same-origin fixed QR and NFC addresses resolve to exactly one institution tag",()=>{
  const {reader}=fixture();
  assert.equal(reader.parseTag(base+"?attendance="+tag),tag);
  assert.equal(reader.parseTag(base+"?attendance="+tag.toUpperCase()),tag.toUpperCase());
  for(const url of [
    base,
    base+"?attendance=invalid",
    base+"?attendance="+tag+"&attendance="+tag,
    base+"?attendance="+tag+"&redirect=https://fake.invalid/",
    base+"?attendance="+tag+"#setup_token=not-allowed",
    base+"?attendance="+tag+"#reset_token=not-allowed",
    base+"?attendance="+tag+"#anything",
    base.replace("https:","http:")+"?attendance="+tag,
    base.replace("sosayouth.github.io","sosayouth.github.io.attacker.invalid")+"?attendance="+tag,
    base.replace("/BRIDGE/","/BRIDGE/sub/")+"?attendance="+tag,
    base.replace("trainee.html","admin.html")+"?attendance="+tag,
    "https://user:password@sosayouth.github.io/BRIDGE/trainee.html?attendance="+tag,
    "//sosayouth.github.io/BRIDGE/trainee.html?attendance="+tag,
    "data:text/plain,attendance="+tag
  ])assert.equal(reader.parseTag(url),null,"unexpected QR/NFC acceptance: "+url);
});

test("cross-device pending intent is person, day, action and expiration bound",()=>{
  const {reader,localStorage}=fixture();
  const key="eorapshow-attendance-pending",person="fixture-person-A",day="2026-12-05";
  const valid={id:"synthetic-intent",person,day,kind:"in",expires:Date.now()+60000};
  localStorage.setItem(key,JSON.stringify(valid));
  assert.equal(reader.pending(person,day).id,"synthetic-intent");
  assert.equal(reader.pending("fixture-person-B",day),null);
  assert.equal(reader.pending(person,"2026-12-06"),null);
  localStorage.setItem(key,JSON.stringify({...valid,kind:"delete"}));
  assert.equal(reader.pending(person,day),null);
  localStorage.setItem(key,JSON.stringify({...valid,expires:Date.now()-1,kind:"in"}));
  assert.equal(reader.pending(person,day),null);
  localStorage.setItem(key,"{malformed");
  assert.equal(reader.pending(person,day),null);
  localStorage.setItem(key,JSON.stringify({...valid,kind:"out"}));
  assert.equal(reader.pending(person,day).kind,"out");
  reader.clear("fixture-person-B");
  assert.equal(reader.pending(person,day).id,"synthetic-intent");
  reader.clear(person);
  assert.equal(localStorage.getItem(key),null);
});

test("remembered browser connection is a convenience hint, never inferred from an unknown person",()=>{
  const {reader,localStorage}=fixture();
  const key="eorapshow-attendance-phone:fixture-A";
  assert.equal(reader.isLinked("fixture-A"),false);
  localStorage.setItem(key,"true");
  assert.equal(reader.isLinked("fixture-A"),true);
  assert.equal(reader.isLinked("fixture-B"),false);
  localStorage.setItem(key,'"true"');
  assert.equal(reader.isLinked("fixture-A"),false,"Only JSON boolean true is the connection hint");
});

test("trainee page references hardened reader script revision",()=>{
  const html=fs.readFileSync(path.resolve(__dirname,"..","trainee.html"),"utf8");
  assert.match(html,/practicum-attendance-reader\.js\?v=5/);
});


test("normal session shows disabled entry and exit until tag authentication", async()=> {
  const make=(tag,text)=>({tag,text,children:[],classList:{add(){}},append(...items){this.children.push(...items)},replaceChildren(...items){this.children=items},hidden:false,isConnected:true});
  const el=(tag,text)=>make(tag,text);
  const layout=(cls,...items)=>{const node=make("div");node.append(...items);return node};
  const button=(label,handler)=>Object.assign(make("button",label),{handler,disabled:false});
  const status={configured:true,available:true,enabled:true,scheduled_day:true,can_record:true,can_check:false,entry:{start_time:null,end_time:null,history:[]},day:"2026-12-17"};
  const window={EorapPracticum:{el,layout,button,panel:()=>make("section"),message(){},rpc:async()=>status},EorapAttendanceReader:{parseTag:()=>null}};
  const source=fs.readFileSync(path.resolve(__dirname,"..","practicum-attendance.js"),"utf8");
  vm.runInNewContext(source,{window,location:{href:base},URLSearchParams,URL});
  const card=window.EorapPracticumAttendance.studentPanel({db:{},person:"fixture",todayView:true});
  await new Promise(resolve=>setImmediate(resolve));
  const all=node=>[node,...(node.children||[]).flatMap(all)];
  assert.equal(card.hidden,false);
  assert.equal(all(card).find(x=>x.text==="입실하기").disabled,true);
  assert.equal(all(card).find(x=>x.text==="퇴실하기").disabled,true);
  assert.ok(all(card).find(x=>x.text==="NFC·QR 인증"));
  status.available=false;status.scheduled_day=false;status.configured=false;status.can_record=false;
  const off=window.EorapPracticumAttendance.studentPanel({db:{},person:"fixture",todayView:true});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(off.hidden,false);
  assert.ok(all(off).find(x=>x.text==="오늘은 등록된 실습일이 아닙니다."));
  assert.equal(all(off).find(x=>x.text==="입실하기").disabled,true);
});

test("registered tag automatically opens exactly the appropriate confirmation and only test RPC is used in test mode",async()=>{
  const source=fs.readFileSync(path.resolve(__dirname,"..","practicum-attendance.js"),"utf8");
  async function exercise(start,end,testMode){
    const make=(tag,text)=>({tag,text,children:[],classList:{add(){}},append(...x){this.children.push(...x)},replaceChildren(...x){this.children=x},isConnected:true});
    const calls=[],prompt=[];
    const entry={start_time:start,end_time:end,history:[]};
    const good={configured:true,available:true,enabled:true,scheduled_day:true,can_record:true,can_check:true,matched_tag:true,day:"2026-12-17",tag_institution:"Fixture institute",entry,test_mode:testMode};
    const normal=testMode?{...good,test_mode:false,available:false,can_record:false,can_check:false,entry:{start_time:null,end_time:null,history:[]}}:good;
    const window={EorapPracticum:{el:make,layout:(c,...x)=>Object.assign(make("div"),{children:x}),button:(text,handler)=>Object.assign(make("button",text),{handler}),panel:()=>make("section"),message(){},rpc:async(db,name,args)=>{calls.push(name);return name==="attendance_status"?normal:good}},EorapAttendanceReader:{parseTag:()=>tag,pending:()=>null,isLinked:()=>false,open:x=>prompt.push(x)}};
    vm.runInNewContext(source,{window,location:{href:base+"?attendance="+tag,search:"?attendance="+tag},URLSearchParams,URL});
    window.EorapPracticumAttendance.studentPanel({db:{},person:"fixture",todayView:true});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(prompt.length,end?0:1);
    assert.equal(calls.some(x=>x.endsWith("_stamp")),false,"tag must not automatically save");
    if(!end){assert.equal(prompt[0].kind,start?"out":"in");assert.equal(prompt[0].arrivalTag,tag);assert.equal(prompt[0].testMode,testMode);await prompt[0].save(tag);assert.equal(calls.at(-1),testMode?"attendance_test_stamp":"attendance_stamp");}
  }
  await exercise(null,null,false);
  await exercise("09:00",null,false);
  await exercise("09:00","18:00",false);
  await exercise(null,null,true);
  await exercise("09:00:00",null,true);
});
