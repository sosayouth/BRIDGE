"use strict";
const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs/promises");
const os=require("node:os");
const path=require("node:path");
const crypto=require("node:crypto");
// Local synthetic file fixtures only. Not a hosted Storage backup or import tool.
const sha=bytes=>crypto.createHash("sha256").update(bytes).digest("hex");
const fixtures=[
  {key:"synthetic-cohort/student-a/report-v1.bin",body:Buffer.from("Synthetic attachment version 1\n"),version:1},
  {key:"synthetic-cohort/student-a/report-v2.bin",body:Buffer.from([0,255,128,10,20,42,0,64]),version:2},
  {key:"synthetic-cohort/student-b/report-v1.bin",body:Buffer.from("Different synthetic learner\n"),version:1}
];
async function manifest(root){
  const entries=[];
  async function visit(folder){
    for(const entry of await fs.readdir(folder,{withFileTypes:true})){
      const location=path.join(folder,entry.name);
      if(entry.isDirectory())await visit(location);
      else{
        assert.ok(entry.isFile(),"non-regular fixture entry");
        const bytes=await fs.readFile(location);
        entries.push({key:path.relative(root,location).split(path.sep).join("/"),size:bytes.length,sha256:sha(bytes)});
      }
    }
  }
  await visit(root);
  return entries.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:0);
}
async function verify(root,expected){assert.deepEqual(await manifest(root),expected);}
async function rehearsal(run){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),"bridge-attachment-fixture-"));
  try{
    const source=path.join(root,"source"),backup=path.join(root,"backup"),restored=path.join(root,"restored");
    for(const fixture of fixtures){
      const target=path.join(source,fixture.key);
      await fs.mkdir(path.dirname(target),{recursive:true});
      await fs.writeFile(target,fixture.body);
    }
    const expected=fixtures.map(f=>({key:f.key,size:f.body.length,sha256:sha(f.body)})).sort((a,b)=>a.key<b.key?-1:1);
    await verify(source,expected);
    await fs.cp(source,backup,{recursive:true,errorOnExist:true,force:false});
    await fs.writeFile(path.join(root,"manifest.json"),JSON.stringify(expected));
    const saved=JSON.parse(await fs.readFile(path.join(root,"manifest.json"),"utf8"));
    await verify(backup,saved);
    await fs.cp(backup,restored,{recursive:true,errorOnExist:true,force:false});
    await run({restored,saved});
  }finally{await fs.rm(root,{recursive:true,force:true});}
}
test("synthetic attachment versions restore with exact byte hashes and metadata keys",async()=>{
  await rehearsal(async({restored,saved})=>{
    await verify(restored,saved);
    for(const f of fixtures)assert.deepEqual(await fs.readFile(path.join(restored,f.key)),f.body);
    assert.equal(new Set(saved.map(x=>x.sha256)).size,3);
  });
});
test("synthetic attachment verification rejects missing, modified and unexpected files",async()=>{
  await rehearsal(async({restored,saved})=>{
    const target=path.join(restored,fixtures[0].key);
    await fs.unlink(target);
    await assert.rejects(()=>verify(restored,saved),{name:"AssertionError"});
    await fs.writeFile(target,fixtures[0].body);
    await verify(restored,saved);
    const changed=Buffer.from(fixtures[0].body);changed[0]^=1;
    await fs.writeFile(target,changed);
    await assert.rejects(()=>verify(restored,saved),{name:"AssertionError"});
    await fs.writeFile(target,fixtures[0].body);
    await fs.writeFile(path.join(restored,"unexpected.bin"),"extra");
    await assert.rejects(()=>verify(restored,saved),{name:"AssertionError"});
  });
});

// Independent synthetic record references: this checks correspondence, not a hosted DB.
function verifyReferences(records,entries){
  const keys=new Set(entries.map(e=>e.key));
  assert.equal(keys.size,entries.length,"duplicate file manifest key");
  const references=new Set(),versions=new Set();
  for(const row of records){
    assert.ok(typeof row.person==="string"&&row.person.length>0);
    assert.ok(Number.isSafeInteger(row.version)&&row.version>0);
    const id=JSON.stringify([row.person,row.version]);
    assert.ok(!versions.has(id),"duplicate record version");
    versions.add(id);
    assert.ok(typeof row.attachment==="string"&&row.attachment.startsWith("synthetic-cohort/"+row.person+"/"),"cross-learner file reference");
    assert.ok(keys.has(row.attachment),"missing referenced file");
    references.add(row.attachment);
  }
  assert.equal(references.size,keys.size,"unreferenced restored file");
}
const recordFixture=[
  {person:"student-a",version:1,attachment:"synthetic-cohort/student-a/report-v1.bin"},
  {person:"student-a",version:2,attachment:"synthetic-cohort/student-a/report-v2.bin"},
  {person:"student-b",version:1,attachment:"synthetic-cohort/student-b/report-v1.bin"}
];
test("restored synthetic version references match all recovered attachment paths",async()=>{
  await rehearsal(async({restored,saved})=>{
    await verify(restored,saved);
    const entries=await manifest(restored);
    verifyReferences(recordFixture,entries);
    assert.throws(()=>verifyReferences(recordFixture.slice(0,2),entries),/unreferenced/);
    assert.throws(()=>verifyReferences(recordFixture,entries.slice(0,2)),/missing referenced/);
    assert.throws(()=>verifyReferences([...recordFixture,recordFixture[0]],entries),/duplicate record version/);
    const other=recordFixture.map(x=>({...x}));
    other[0].attachment=recordFixture[2].attachment;
    assert.throws(()=>verifyReferences(other,entries),/cross-learner/);
  });
});
