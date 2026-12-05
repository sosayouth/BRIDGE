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
  assert.match(html,/practicum-attendance-reader\.js\?v=2/);
});
