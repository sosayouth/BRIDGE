const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const crypto=require("node:crypto");
const path=require("node:path");
const source=fs.readFileSync(path.join(__dirname,"..","bridge-participation.js"),"utf8");
class Node{
 constructor(tag,text="",cls=""){this.tag=tag;this.textContent=text??"";this.className=cls;this.children=[];this.value="";this.events={};this.hidden=false;this.disabled=false;this.checked=false;this.attrs={};}
 append(...nodes){for(const n of nodes){if(n.parent)n.remove();n.parent=this;this.children.push(n);}}
 prepend(n){if(n.parent)n.remove();n.parent=this;this.children.unshift(n);}
 remove(){if(this.parent){const i=this.parent.children.indexOf(this);if(i>=0)this.parent.children.splice(i,1);this.parent=null;}}
 replaceChildren(...nodes){for(const n of this.children)n.parent=null;this.children=[];this.append(...nodes);}
 addEventListener(name,fn){this.events[name]=fn;}
 setAttribute(k,v){this.attrs[k]=v;}
 matches(s){return s.split(",").includes(this.tag);}
 scrollIntoView(){}
 async click(){if(!this.disabled)await this.events.click?.({currentTarget:this});}
 change(v){this.value=v;this.events.change?.({currentTarget:this});}
}
const el=(t,v,c)=>new Node(t,v,c);
const layout=(c,...nodes)=>{const n=el("div","",c);n.append(...nodes);return n;};
const button=(v,fn)=>{const n=el("button",v);n.addEventListener("click",fn);return n;};
const field=(v,n)=>{const x=el("label",v);x.append(n);return x;};
const input=(type,v="")=>{const n=el("input");n.type=type;n.value=v;return n;};
const select=(opts,v="")=>{const n=el("select");n.options=opts;n.value=v;return n;};
function nodes(n,p){const a=p(n)?[n]:[];return a.concat(...n.children.map(c=>nodes(c,p)));}
function find(n,p){const hit=nodes(n,p)[0];assert.ok(hit,"element missing");return hit;}
const btn=(n,t)=>find(n,x=>x.tag==="button"&&x.textContent===t);
const label=(n,t)=>find(n,x=>x.tag==="label"&&x.textContent===t).children[0];
const flush=()=>new Promise(resolve=>setImmediate(resolve));
function context(db,capture){const window={EorapPracticum:{el,layout,button,field,input,select,panel:layout}};vm.runInNewContext(source,{window,crypto:crypto.webcrypto,confirm:()=>true,queueMicrotask, setTimeout,URL:capture?{createObjectURL(blob){capture(blob);return "blob:test";},revokeObjectURL(){}}:URL,Blob,console});return window.BridgeParticipation;}
test("builder can add, duplicate, reorder, preview and save reusable templates",async()=>{
 let payload;const db={rpc:async(fn,{p_action,p_data})=>{if(p_action==="staff_list")return {data:[]};if(p_action==="save_survey"){payload=p_data;return {data:{id:"survey"}};}throw Error(p_action);}};
 const bridge=context(db),root=bridge.staffSurvey(db,"sosa",[]);await flush();await btn(root,"새 설문 만들기").click();
 const row=nodes(root,n=>n.className==="bridge-part-card").find(n=>nodes(n,x=>x.tag==="label"&&x.textContent==="응답 유형").length&&n.children.some(x=>x.className==="bridge-part-toolbar"));
 assert.ok(row);
 label(row,"응답 유형").change("multi");const opt=nodes(row,n=>n.tag==="input"&&n.maxLength===100);assert.equal(opt.length,2);opt[0].value="A";opt[1].value="B";await btn(row,"복제").click();
 const qrows=nodes(root,n=>n.className==="bridge-part-card"&&n.children.some(x=>x.className==="bridge-part-toolbar"));assert.equal(qrows.length,4);
 await btn(qrows[1],"↓ 아래로").click();await btn(root,"+ 구역 추가").click();const sections=nodes(root,n=>n.className==="bridge-part-card"&&n.children.some(x=>x.className==="bridge-part-toolbar"));label(sections[4],"질문 / 구역 제목").value="마무리";
 await btn(root,"실습생 화면 미리보기").click();assert.ok(find(root,n=>n.textContent==="이 화면은 미리보기이며 응답이 저장되지 않습니다."));
 await btn(root,"별도 템플릿으로 저장").click();assert.ok(payload);assert.equal(payload.is_template,true);assert.equal(payload.id,null);assert.equal(payload.questions.filter(q=>q.type==="multi").length,2);assert.equal(payload.questions.filter(q=>q.type==="section").length,1);assert.equal(new Set(payload.questions.map(q=>q.id)).size,5);
});
test("student multi and scale control submit correct JSON; section omitted",async()=>{
 let payload;const db={rpc:async(fn,{p_action,p_data})=>{if(p_action==="student_list")return {data:[{id:"survey",title:"QA",kind:"custom",available:true,questions:[{id:"s",type:"section",label:"구역"},{id:"m",type:"multi",label:"복수",options:["A","B"],required:true},{id:"v",type:"scale",label:"척도",scale_max:7,required:true}]}]};if(p_action==="submit"){payload=p_data;return {data:{ok:true}};}throw Error(p_action);}};
 const root=context(db).studentSurvey(db,"person");await flush();label(root,"A").checked=true;const scale=find(root,n=>n.tag==="select");scale.value="7";await btn(root,"응답 제출").click();assert.ok(payload);assert.equal(JSON.stringify(payload.answers),JSON.stringify({m:["A"],v:7}));assert.ok(!("s" in payload.answers));
});

test("rank CSV expands all configured places into individual columns, including blanks",async()=>{
 let blob;const q={id:"r",type:"rank",label:"특성화 선호도",rank_max:4,options:["A","B","C","D"]};
 const surveys=[{id:"s",title:"선호도",kind:"specialty",status:"closed",institution_id:"sosa",questions:[q]}];
 const db={rpc:async(fn,{p_action})=>{if(p_action==="staff_list")return {data:surveys};if(p_action==="results")return {data:{count:2,total:2,stats:[],responses:[{name:"응답1",institution:"sosa",submitted_at:"2026-12-18",answers:{r:["A","B","C","D"]}},{name:"응답2",institution:"sosa",submitted_at:"2026-12-18",answers:{r:["D","A"]}}]}};throw Error(p_action);}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();await btn(root,"응답 CSV 저장").click();
 const csv=await blob.text();
 assert.ok(csv.includes('"이름","기관","제출 시각","1순위","2순위","3순위","4순위"'));
 assert.ok(csv.includes('"응답1","sosa","2026-12-18","A","B","C","D"'));
 assert.ok(csv.includes('"응답2","sosa","2026-12-18","D","A","",""'));
});
test("mixed surveys disambiguate multiple rank columns and retain non-rank values",async()=>{
 let blob;const q=(id,label)=>({id,type:"rank",label,options:["A","B","C"]});
 const surveys=[{id:"s",title:"복합 조사",kind:"custom",status:"closed",institution_id:"sosa",questions:[q("r1","교육"),{id:"m",type:"multi",label:"분야",options:["X","Y"]},q("r2","방문")]}];
 const db={rpc:async(fn,{p_action})=>{if(p_action==="staff_list")return {data:surveys};if(p_action==="results")return {data:{count:1,total:1,stats:[],responses:[{name:"응답1",institution:"sosa",submitted_at:"2026-12-18",answers:{r1:["A"],m:["X","Y"],r2:["C","B"]}}]}};throw Error(p_action);}};
 const root=context(db,b=>blob=b).staffSurvey(db,"sosa",[]);await flush();await btn(root,"결과 조회·새로고침").click();await btn(root,"응답 CSV 저장").click();
 const csv=await blob.text();
 assert.ok(csv.includes('"교육 - 1순위","교육 - 2순위","교육 - 3순위","분야","방문 - 1순위","방문 - 2순위","방문 - 3순위"'));
 assert.ok(csv.includes('"A","","","X → Y","C","B",""'));
});
